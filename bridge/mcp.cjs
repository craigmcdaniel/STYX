'use strict';
// MCP stdio (2025-06-18). Read-only tool surface, no dynamic host, query, file or command arguments.
const { groups } = require('./collector.cjs');
const tools = [
  {
    name: 'relay_sources',
    description: 'Read configured telemetry target health and matching log jobs.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'relay_minute',
    description:
      'Read one completed minute and return counts and coverage per source. No event text or raw series.',
    inputSchema: {
      type: 'object',
      properties: {
        group: { type: 'string', enum: groups },
        end: { type: 'integer', description: 'UTC epoch milliseconds at a completed minute in the last day' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
];
function session(collector) {
  let ready = false;
  return async (req) => {
    if (!req || req.jsonrpc !== '2.0' || !req.method)
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
    if (!('id' in req)) return;
    const reply = (result) => ({ jsonrpc: '2.0', id: req.id, result }),
      fail = (code, message) => ({ jsonrpc: '2.0', id: req.id, error: { code, message } });
    if (req.method === 'initialize') {
      ready = true;
      return reply({
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'relay-reader', version: require('../package.json').version },
      });
    }
    if (req.method === 'ping') return reply({});
    if (!ready) return fail(-32600, 'Initialize first');
    if (req.method === 'tools/list') return reply({ tools });
    if (req.method !== 'tools/call') return fail(-32601, 'Unknown method');
    const tool = tools.find((t) => t.name === req.params?.name),
      args = req.params?.arguments ?? {};
    if (
      !tool ||
      typeof args !== 'object' ||
      Array.isArray(args) ||
      Object.keys(args).some((k) => !Object.hasOwn(tool.inputSchema.properties, k))
    )
      return fail(-32602, 'Invalid tool or inputs');
    try {
      let output;
      if (tool.name === 'relay_sources') output = await collector.discover();
      else {
        const { start, end, status, sources } = await collector.capture(args);
        output = {
          start,
          end,
          status,
          sources: sources.map(({ label, backend, state, count, error }) => ({
            label,
            backend,
            state,
            count,
            error,
          })),
        };
      }
      return reply({ content: [{ type: 'text', text: JSON.stringify(output) }] });
    } catch {
      return reply({
        isError: true,
        content: [{ type: 'text', text: 'Read failed. Check the window and source availability.' }],
      });
    }
  };
}
async function listen(collector) {
  const receive = session(collector);
  for await (const line of require('node:readline').createInterface({ input: process.stdin })) {
    let reply;
    try {
      reply = await receive(JSON.parse(line));
    } catch {
      reply = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
    }
    if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
  }
}
module.exports = { session, listen };
