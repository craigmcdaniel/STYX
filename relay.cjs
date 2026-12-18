'use strict';
// A foreground local reader. No service installation or remote writes.
const fs = require('node:fs');
const { profile } = require('./bridge/collector.cjs');
const { createServer } = require('./bridge/server.cjs');
const { parseArgs } = require('node:util');
function config(args) {
  const host = args.host || '127.0.0.1';
  if (!/^[A-Za-z0-9.-]+$/.test(host)) throw Error('Expected a hostname.');
  return {
    promURL: process.env.RELAY_PROM_URL || 'http://' + host + ':9090',
    lokiURL: process.env.RELAY_LOKI_URL || 'http://' + host + ':3100',
    promToken: process.env.RELAY_PROM_TOKEN,
    lokiToken: process.env.RELAY_LOKI_TOKEN,
  };
}
async function main() {
  const { values: a } = parseArgs({
    options: {
      host: { type: 'string' },
      site: { type: 'string' },
      day: { type: 'string' },
      once: { type: 'string' },
      group: { type: 'string' },
      check: { type: 'boolean' },
      stdio: { type: 'boolean' },
    },
  });
  const collector = profile(config(a));
  if (a.check) return console.log(JSON.stringify(await collector.discover(), null, 2));
  if (a.once) {
    const data = await collector.capture({ group: a.group || 'all', day: a.day });
    fs.writeFileSync(a.once, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    return console.log(data.status, data.records.length, 'rows, ending', new Date(data.end).toISOString());
  }
  if (a.stdio) return require('./bridge/mcp.cjs').listen(collector);
  const registry = require('./bridge/provider-registry.cjs').createRegistry({
    file: process.env.STYX_REGISTRY_FILE || require('node:path').join(require('node:os').homedir(), '.styx', 'providers.json'),
    host: a.host || '127.0.0.1',
  });
  const { server, key, origin } = createServer(collector, { site: a.site, registry });
  server.on('error', (e) => {
    console.error('Could not listen on loopback:', e.code);
    process.exitCode = 1;
  });
  server.listen(8787, '127.0.0.1', () => {
    console.log('Relay · read only · open ' + origin + ' and choose Sources.');
    console.log('Pairing key for this process (8 hours): ' + key);
    console.log(a.site ? 'Also permitted: ' + a.site : 'Local access only.');
    console.log('Keep this window open. Ctrl+C stops the reader.');
  });
}
main().catch((e) => {
  console.error('Relay:', e.message);
  process.exitCode = 1;
});
