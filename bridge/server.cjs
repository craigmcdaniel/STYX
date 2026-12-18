'use strict';
const http = require('node:http'),
  fs = require('node:fs'),
  path = require('node:path');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const root = path.join(__dirname, '../dist');
const origin = 'http://127.0.0.1:8787';
const types = {
  '.js': 'text/javascript',
  '.html': 'text/html',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain',
  '.zip': 'application/zip',
};
function createServer(collector, { site = '', key = randomBytes(24).toString('hex'), registry = null } = {}) {
  if (site && (new URL(site).origin !== site || !site.startsWith('https://')))
    throw Error('Use one exact HTTPS site origin.');
  const origins = new Set([origin, ...(site ? [site] : [])]);
  const expires = Date.now() + 8 * 3600000;
  let busy = false;
  async function handle(req, res) {
    const send = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    const url = new URL(req.url, origin);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    if (req.headers.host !== new URL(origin).host || url.origin !== origin)
      return send(403, { error: 'Invalid local host' });
    if(url.pathname==='/styx/oauth/callback'){
      if(!registry||req.method!=='GET'||Date.now()>expires)return send(403,{error:'Authorization unavailable'});
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
      try{await registry.finishOAuth(url.searchParams.get('code'),url.searchParams.get('state'));res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});res.end('STYX remote discovery complete. Return to the provider registry and click Refresh.');}
      catch{res.writeHead(400,{'Content-Type':'text/plain; charset=utf-8'});res.end('Authorization was not completed. Return to STYX and retry.');}
      return;
    }
    if (url.pathname === '/styx/providers') {
      if (!registry || req.headers.origin && req.headers.origin !== origin)
        return send(403, {error:'Local provider management only'});
      const auth=Buffer.from(req.headers.authorization || ''), expected=Buffer.from('Bearer '+key);
      if(auth.length!==expected.length || !timingSafeEqual(auth,expected) || Date.now()>expires)
        return send(401,{error:'Pair with the current reader key'});
      if(req.method==='GET') return send(200,{providers:registry.list(),history:registry.history()});
      if(req.method!=='POST' || req.headers.origin!==origin || req.headers['content-type']!=='application/json')
        return send(405,{error:'Local JSON action required'});
      try{
        let raw='', size=0;
        for await(const chunk of req){size+=chunk.length;if(size>16384){return send(413,{error:'Request too large'});}raw+=chunk;}
        const body=JSON.parse(raw);
        const result=await registry.act(body.action,body.payload);
        return send(200,Array.isArray(result)?{providers:result}:result);
      }catch(e){return send(400,{error:e.code?'Provider registry operation failed':e.message});}
    }
    if (url.pathname.startsWith('/relay/')) {
      const from = req.headers.origin;
      if (from && !origins.has(from)) return send(403, { error: 'Origin blocked' });
      if (from) {
        res.setHeader('Access-Control-Allow-Origin', from);
        res.setHeader('Vary', 'Origin');
      }
      if (req.method === 'OPTIONS' && from) {
        res.setHeader('Access-Control-Allow-Methods', 'GET');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization');
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
        res.writeHead(204);
        res.end();
        return;
      }
      const auth = Buffer.from(req.headers.authorization || ''),
        expected = Buffer.from('Bearer ' + key);
      if (auth.length !== expected.length || !timingSafeEqual(auth, expected) || Date.now() > expires)
        return send(401, { error: 'Pair again with the current Relay key.' });
      if (req.method !== 'GET') return send(405, { error: 'Read only' });
      const check = url.pathname === '/relay/status',
        day = url.pathname === '/relay/day',
        live = url.pathname === '/relay/resources';
      if (!check && !day && !live && url.pathname !== '/relay/minute')
        return send(404, { error: 'Unknown read' });
      const names = [...url.searchParams.keys()];
      if (
        (day && !url.searchParams.get('day')) ||
        names.some((k) => check || live || ![day ? 'day' : 'end', 'group'].includes(k)) ||
        new Set(names).size !== names.length
      )
        return send(400, { error: 'Unsupported parameters' });
      if (busy) return send(409, { error: 'A read is already running.' });
      const abort = new AbortController();
      res.once('close', () => abort.abort());
      busy = true;
      try {
        const fields = Object.fromEntries(url.searchParams);
        if (fields.end != null) fields.end = Number(fields.end);
        const result = check
          ? await collector.discover(abort.signal)
          : live
            ? await collector.resources(abort.signal)
            : await collector.capture(fields, abort.signal);
        send(200, result);
      } catch (e) {
        if (!res.destroyed)
          send(422, {
            error: /^(Choose a completed|All selected sources|Snapshot exceeds)/.test(e.message)
              ? e.message
              : 'Could not read this window. Check the configured sources.',
          });
      } finally {
        busy = false;
      }
      return;
    }
    if (req.method !== 'GET') return send(405, { error: 'Read only' });
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (
      !/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/.test(file) ||
      file.includes('..') ||
      !types[path.extname(file)]
    )
      return send(404, { error: 'Unknown resource' });
    const data = await fs.promises.readFile(path.join(root, file)).catch(() => null);
    if (!data) return send(404, { error: 'Unknown resource' });
    res.writeHead(200, { 'Content-Type': types[path.extname(file)], 'Cache-Control': 'no-cache' });
    res.end(data);
  }
  const server = http.createServer((req, res) =>
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }),
  );
  if(registry){const timer=setTimeout(()=>registry.close(),8*3600000);timer.unref();server.on('close',()=>{clearTimeout(timer);registry.close();});}
  return { server, key, origin, expires };
}
module.exports = { createServer };
