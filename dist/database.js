'use strict';
// Only fixed statements and typed values. No user SQL, URLs or extension downloads.
const Warehouse = (() => {
  const literal = (v) =>
    v == null
      ? 'NULL'
      : typeof v === 'number' && Number.isFinite(v)
        ? String(v)
        : "'" + String(v).replaceAll("'", "''") + "'";
  function* statements(d) {
    const sources = [],
      signals = [];
    for (const s of d.sources) {
      sources.push([
        s.id,
        s.label,
        s.host,
        s.kind,
        s.state,
        s.received,
        s.expected,
        s.count,
        s.offset_ms,
        s.error,
        s.backend || 'Simulator',
      ]);
      for (const m of s.metrics)
        signals.push([
          s.id,
          m.key,
          m.label,
          m.unit,
          m.ms,
          m.expected,
          m.native || m.key,
          d.synthetic ? null : m.card || null,
          m.mode || (m.ms ? 'sample' : 'event'),
        ]);
    }
    const tables = {
      snapshot: [
        'id VARCHAR, schema_version VARCHAR, synthetic BOOLEAN, start_ms BIGINT, end_ms BIGINT, status VARCHAR',
        [[d.id, d.format, String(d.synthetic), d.start, d.end, d.status]],
      ],
      sources: [
        'source_id VARCHAR, label VARCHAR, host VARCHAR, kind VARCHAR, status VARCHAR, received_ms BIGINT, expected_samples BIGINT, observed_samples BIGINT, offset_ms BIGINT, error VARCHAR, backend VARCHAR',
        sources,
      ],
      metrics: [
        'source_id VARCHAR, metric VARCHAR, label VARCHAR, unit VARCHAR, interval_ms BIGINT, expected BIGINT, native_name VARCHAR, card_role VARCHAR, sample_kind VARCHAR',
        signals,
      ],
      records: [
        'ts_ms BIGINT, source_id VARCHAR, metric VARCHAR, reading DOUBLE, quality VARCHAR, detail VARCHAR, timestamp_ns BIGINT',
        d.records.map((r) => [...r.slice(0, 6), r[6] ?? String(BigInt(r[0]) * 1000000n)]),
      ],
    };
    yield 'BEGIN TRANSACTION';
    for (const [name, [cols, rows]] of Object.entries(tables)) {
      yield 'CREATE TABLE ' + name + ' (' + cols + ')';
      for (let i = 0; i < rows.length; i += 500)
        yield 'INSERT INTO ' +
          name +
          ' VALUES ' +
          rows
            .slice(i, i + 500)
            .map((row) => '(' + row.map(literal).join(',') + ')')
            .join(',');
    }
    yield 'CREATE VIEW measurements AS SELECT snapshot.id AS snapshot_id,epoch_ms(ts_ms) AS timestamp_utc,records.*,sources.host,sources.kind,metrics.label,metrics.unit,metrics.interval_ms,sources.backend,metrics.native_name,metrics.card_role,metrics.sample_kind FROM records JOIN sources USING(source_id) JOIN metrics USING(source_id,metric) CROSS JOIN snapshot';
    yield "CREATE VIEW network_metadata AS SELECT * FROM measurements WHERE kind='network' AND sample_kind=\'event\'";
    yield "CREATE VIEW home_events AS SELECT * FROM measurements WHERE kind IN ('sensor','appliance','automation') AND sample_kind=\'event\'";
    yield "CREATE VIEW infrastructure_events AS SELECT * FROM measurements WHERE kind IN ('workflow','log','camera') AND sample_kind=\'event\'";
    yield "CREATE VIEW event_groups_5s AS SELECT snapshot_id,source_id,metric,floor(ts_ms/5000)::BIGINT*5000 AS bucket_ms,count(*) AS event_count,min(timestamp_ns) AS first_ns,max(timestamp_ns) AS last_ns FROM measurements WHERE sample_kind='event' GROUP BY ALL";
    yield "CREATE VIEW minute_totals AS SELECT * FROM measurements WHERE sample_kind='count'";
    yield 'COMMIT';
  }
  let loaded;
  async function load() {
    if (window.duckBytes) return;
    if (window.unpackDuck) return window.unpackDuck();
    if (!loaded)
      loaded = new Promise((ok, no) => {
        const tag = document.createElement('script');
        tag.src = './vendor/engine.js';
        tag.onload = ok;
        tag.onerror = () => {
          loaded = null;
          no(Error('Missing offline DuckDB bundle'));
        };
        document.head.append(tag);
      });
    await loaded;
  }
  async function unpack(src) {
    const bytes = Uint8Array.from(atob(src), (c) => c.charCodeAt(0));
    const data = await new Response(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer();
    return data;
  }
  async function build(data, selection) {
    Snapshot.validate(data);
    await load();
    const [source, binary] = await Promise.all(duckBytes.map(unpack));
    // A file-origin worker can fail to fetch a blob created in the parent.
    // Feed only the embedded module to the isolated worker, without network fallback.
    const offline = location.protocol === 'file:';
    const bootstrap = offline ? `
      self.addEventListener('message', function receive(event) {
        event.stopImmediatePropagation();
        const { url, binary, port, filename } = event.data;
        // File origins have no OPFS in Edge. Keep this worker's DB and WAL in RAM.
        const files = new Map();
        const directory = {
          async getFileHandle(name) {
            if (name !== filename && name !== filename + '.wal') throw Error('Unexpected file');
            if (!files.has(name)) files.set(name, new Uint8Array());
            const handle = {
              getSize: () => files.get(name).length,
              flush() {}, close() {},
              truncate(size) {
                const data = new Uint8Array(size);
                data.set(files.get(name).subarray(0, size));
                files.set(name, data);
              },
              write(bytes, {at = 0} = {}) {
                if (at + bytes.length > this.getSize()) this.truncate(at + bytes.length);
                files.get(name).set(bytes, at);
                return bytes.length;
              },
              read(bytes, {at = 0} = {}) {
                const data = files.get(name).subarray(at, at + bytes.length);
                bytes.set(data);
                return data.length;
              }
            };
            return {async createSyncAccessHandle() {return handle;}};
          }
        };
        navigator.storage.getDirectory = async () => directory;
        port.onmessage = () => port.postMessage(files.get(filename));
        self.fetch = async request => {
          if ((request.url || request) !== url) throw Error('Unexpected offline request');
          return new Response(binary, {headers: {'Content-Type': 'application/wasm',
            'Content-Length': String(binary.byteLength)}});
        };
      }, {once:true, capture:true});
    ` : '';
    const js = URL.createObjectURL(new Blob([bootstrap, source], {type:'text/javascript'}));
    const wasm = URL.createObjectURL(new Blob([binary], {type:'application/wasm'}));
    const channel = offline ? new MessageChannel() : null;
    let worker,
      timeout,
      at = 'worker',
      root;
    const filename = 'relay-' + globalThis.styxRandomUUID() + '.duckdb';
    try {
      worker = new Worker(js);
      if (offline) worker.postMessage({url: wasm, binary, filename, port:channel.port2}, [binary,channel.port2]);
      const db = new DuckLib.AsyncDuckDB(new DuckLib.VoidLogger(), worker);
      async function run() {
        at = 'instantiate';
        await db.instantiate(wasm);
        at = 'private browser storage';
        if (!offline) root = await navigator.storage.getDirectory();
        at = 'open';
        await db.open({ path: 'opfs://' + filename, accessMode: DuckLib.DuckDBAccessMode.READ_WRITE });
        const con = await db.connect();
        for (const sql of statements(data)) {
          at = sql.slice(0, 24);
          await con.query(sql);
        }
        at = 'checkpoint';
        await con.query('CHECKPOINT');
        await con.close();
        await db.flushFiles();
        at = 'release';
        await db.open({ path: ':memory:' });
        at = 'copy';
        let file;
        if (offline) {
          file = await new Promise(resolve => {
            channel.port1.onmessage = e => resolve(e.data);
            channel.port1.postMessage('copy');
          });
        } else {
          const handle = await root.getFileHandle(filename);
          file = new Uint8Array(await (await handle.getFile()).arrayBuffer());
        }
        if (String.fromCharCode(...file.slice(8, 12)) !== 'DUCK') throw Error('Database header check failed');
        at = 'reopen';
        await db.registerFileBuffer('check.duckdb', file.slice());
        const verify = await db.connect();
        at = 'attach';
        await verify.query("ATTACH 'check.duckdb' AS verified (READ_ONLY)");
        at = 'count';
        const summary = await verify.query(
          'SELECT source_id, count(*)::INTEGER AS n FROM verified.measurements GROUP BY 1 ORDER BY 1',
        );
        const counts = summary.toArray().map((x) => [x.source_id, x.n]);
        if (counts.reduce((n, x) => n + x[1], 0) !== data.records.length)
          throw Error('Observation count mismatch');
        let stats = [];
        if (selection) {
          const { from, to, keys } = selection;
          if (
            !Number.isSafeInteger(from) ||
            !Number.isSafeInteger(to) ||
            !Array.isArray(keys) ||
            !keys.length ||
            !keys.every((k) => /^[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+$/.test(k))
          )
            throw Error('Invalid selection');
          at = 'summary';
          const sql =
            "SELECT source_id || '.' || metric AS field, count(*)::INTEGER AS samples, min(reading) AS lo, round(avg(reading),2) AS mean_value, max(reading) AS hi FROM verified.measurements WHERE ts_ms >= " +
            from +
            ' AND ts_ms < ' +
            to +
            " AND (source_id || '.' || metric) IN (" +
            keys.map(literal).join(',') +
            ') GROUP BY 1 ORDER BY 1';
          stats = (await verify.query(sql))
            .toArray()
            .map((row) => [row.field, row.samples, row.lo, row.mean_value, row.hi]);
        }
        await verify.close();
        return { file, counts, stats };
      }
      return await Promise.race([
        run(),
        new Promise((_, fail) => {
          timeout = setTimeout(() => fail(Error('DuckDB initialization timed out')), 120000);
          worker.onerror = () => fail(Error('Browser worker unavailable'));
        }),
      ]);
    } catch (err) {
      throw Error(at + ' ' + (err.message || String(err)));
    } finally {
      clearTimeout(timeout);
      channel?.port1.close();
      worker?.terminate();
      URL.revokeObjectURL(js);
      URL.revokeObjectURL(wasm);
      if (root) for (const ext of ['', '.wal']) await root.removeEntry(filename + ext).catch(() => {});
    }
  }
  return { build, statements };
})();
if (typeof module !== 'undefined') module.exports = Warehouse;
