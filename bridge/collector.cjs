'use strict';
// The browser selects a bounded window or fixed resource read. Queries and destinations are local operator policy.
const { createHash, randomUUID } = require('node:crypto');
const Snapshot = require('../dist/observations.js');
const defaults = require('./sources.json');
const groups = ['all', 'quiet', 'metrics', 'events'];
const LOKI_PAGE = 1000;
function endpoint(address) {
  const base = new URL(address);
  if (
    !['http:', 'https:'].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  )
    throw Error('Invalid service base URL.');
  return base.href.replace(/\/$/, '');
}
function service(base, token) {
  const host = endpoint(base);
  if (
    token &&
    new URL(host).protocol === 'http:' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(new URL(host).hostname)
  )
    throw Error('Use HTTPS or a loopback tunnel for bearer tokens.');
  return async (path, args = {}, signal) => {
    const u = new URL(host + path);
    for (const [k, v] of Object.entries(args)) u.searchParams.set(k, String(v));
    const timeout = AbortSignal.timeout(10000);
    const r = await fetch(u, {
      method: 'GET',
      redirect: 'error',
      headers: { Accept: 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    if (!r.ok) {
      await r.body?.cancel();
      throw Error('HTTP ' + r.status);
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of r.body) {
      size += chunk.length;
      if (size > 16000000) throw Error('Response size limit');
      chunks.push(chunk);
    }
    const z = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (z.status !== 'success' || !z.data) throw Error('Source unavailable');
    return z.data;
  };
}
function inventoryCheck(policy) {
  const good = (x) => typeof x === 'string' && /^[a-zA-Z0-9_.:-]{1,64}$/.test(x);
  if (
    !policy.metrics.length ||
    !policy.streams.length ||
    policy.metrics.length > 48 ||
    policy.streams.length > 10 ||
    !policy.metrics.every(([j, m]) => good(j) && /^[a-zA-Z_:][a-zA-Z0-9_:]{0,72}$/.test(m)) ||
    !policy.streams.every(
      ([j, , , limit]) => good(j) && Number.isInteger(limit) && limit > 0 && limit <= 5000,
    ) ||
    new Set(policy.streams.map((s) => s[0])).size !== policy.streams.length
  )
    throw Error('Invalid local inventory.');
}
function interval(s) {
  const match = /^(\d+)(ms|s|m)$/.exec(s || '');
  return match ? Number(match[1]) * { ms: 1, s: 1000, m: 60000 }[match[2]] : 0;
}
function warning(e) {
  if (/^HTTP \d+$/.test(e.message)) return e.message;
  return e.name === 'TimeoutError' ? 'Read timeout' : 'Read unavailable';
}
function channel(id, label, host, kind, backend) {
  return {
    id,
    label,
    host,
    kind,
    backend,
    metrics: [],
    state: 'Observed',
    received: 60000,
    count: 0,
    expected: null,
    offset_ms: null,
    error: '',
  };
}
function issue(s, state, reason) {
  s.state = state;
  s.error = reason;
  s.received = state === 'Offline' ? 0 : 60000;
}
function profile(config = {}) {
  const policy = config.policy || defaults;
  inventoryCheck(policy);
  const prom = config.prom || service(config.promURL, config.promToken);
  const loki = config.loki || service(config.lokiURL, config.lokiToken);
  const jobs = [...new Set(policy.metrics.map((x) => x[0]))],
    streamNames = policy.streams.map((x) => x[0]);
  async function targets(signal, withTimes = false) {
    const reply = await prom('/api/v1/targets', { state: 'active' }, signal);
    return jobs.map((job) => {
      const found = reply.activeTargets.filter((t) => t.labels?.job === job);
      const intervals = [...new Set(found.map((t) => interval(t.scrapeInterval)))];
      return {
        job,
        ...(withTimes ? { instances: found.length, scrape: Date.parse(found[0]?.lastScrape) } : {}),
        state: found.length ? (found.every((t) => t.health === 'up') ? 'up' : 'down') : 'unknown',
        ms: intervals.length === 1 ? intervals[0] : 0,
      };
    });
  }
  async function discover(signal) {
    const [p, l] = await Promise.allSettled([
      targets(signal),
      loki('/loki/api/v1/label/job/values', {}, signal),
    ]);
    return {
      prometheus: p.status === 'fulfilled' ? p.value : [],
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      loki: l.status === 'fulfilled' ? streamNames.filter((k) => l.value.includes(k)) : [],
      errors: [p, l].map((r) => (r.status === 'rejected' ? warning(r.reason) : '')),
    };
  }
  async function readMetrics(start, end, signal, liveMeta) {
    const selected = policy.metrics.filter((row) => !liveMeta || row[5]);
    if (!selected.length) throw Error('No resource policy');
    const match = (items) => [...new Set(items)].map((x) => x.replaceAll('.', '[.]')).join('|');
    const span = end - start;
    const selector =
      '{__name__=~"' +
      match(selected.map((x) => x[1])) +
      '",job=~"' +
      match(selected.map((x) => x[0])) +
      (selected.some((x) => x[5] === 'idle') ? '",mode=~"idle|"}[' : '"}[') +
      span / 1000 +
      's]';
    const [meta, response] = await Promise.allSettled([
      liveMeta || targets(signal),
      prom('/api/v1/query', { query: selector, time: ((end - 1) / 1000).toFixed(3) }, signal),
    ]);
    const ok =
      response.status === 'fulfilled' &&
      response.value.resultType === 'matrix' &&
      Array.isArray(response.value.result);
    const result = ok ? response.value.result : [];
    const sources = [],
      records = [];
    for (const [i, [job, field, label, unit, kind, card]] of policy.metrics.entries()) {
      if (liveMeta && !card) continue;
      const target = meta.status === 'fulfilled' && meta.value.find((t) => t.job === job);
      const blocked = liveMeta && (target?.state !== 'up' || target?.instances !== 1);
      const series = blocked
        ? []
        : result.filter(
            (x) =>
              x.metric?.__name__ === field &&
              x.metric.job === job &&
              (card !== 'idle' || x.metric.mode === 'idle'),
          );
      // Only a short stable alias survives. Upstream IP, device identifiers and other labels stay local.
      const s = channel('p' + i, label, job, kind, 'Prometheus');
      const ms = target?.ms || 0;
      const expected = ms ? Math.floor(span / ms) : null;
      const ordered = series
        .map((item) => [
          createHash('sha256')
            .update(JSON.stringify(Object.entries(item.metric).sort()))
            .digest('hex')
            .slice(0, 10),
          item,
        ])
        .sort((a, b) => a[0].localeCompare(b[0]));
      if (!ordered.length) ordered.push(['missing', {}]);
      for (const [key, item] of ordered.slice(0, 128)) {
        const m = {
          key: 'm' + key,
          label: label + (ordered.length > 1 ? ' · ' + key.slice(0, 5) : ''),
          ms,
          unit,
          expected,
          native: field,
          ...(card ? { card } : {}),
          mode: 'sample',
        };
        s.metrics.push(m);
        let seen = 0;
        for (const [time, raw] of item.values || []) {
          const at = Math.round(Number(time) * 1000),
            v = Number(raw);
          if (
            !Number.isSafeInteger(at) ||
            at < start ||
            at >= end ||
            !Number.isFinite(v) ||
            Math.abs(v) >= 1e14
          ) {
            issue(s, 'Partial', 'Invalid or non-finite sample excluded');
            continue;
          }
          records.push([at, s.id, m.key, v, 'observed', '', String(BigInt(at) * 1000000n)]);
          seen++;
        }
        s.count += seen;
        if (expected !== null && seen < expected)
          issue(s, 'Partial', 'Fewer readings than the current scrape cadence suggests');
      }
      s.expected = expected === null ? null : expected * s.metrics.length;
      if (ordered.length > 128) issue(s, 'Partial', 'Series limit reached');
      if (!s.count)
        issue(
          s,
          'Offline',
          blocked
            ? target?.state === 'down'
              ? 'Target currently down'
              : target?.instances > 1
                ? 'Multiple targets for job'
                : 'Target unavailable'
            : !ok
              ? response.status === 'rejected'
                ? warning(response.reason)
                : 'Unexpected response'
              : target?.state === 'down'
                ? 'No readings · target currently down'
                : 'No samples in this window',
        );
      sources.push(s);
    }
    return { sources, records };
  }
  async function stream([job, label, kind, limit], i, start, end, signal) {
    const s = channel('l' + i, label, job, kind, 'Loki');
    s.metrics.push({ key: 'events', label, ms: 0, unit: 'event', expected: null, native: job, mode: 'event' });
    const records = [];
    const query = '{job="' + job + '"} | line_format "event"';
    let reads = 0;
    async function page(a, b) {
      if (s.error) return;
      if (++reads > 18 || records.length >= limit) {
        issue(s, 'Truncated', 'Per-stream read limit reached');
        return;
      }
      const take = Math.min(LOKI_PAGE, limit - records.length);
      const out = await loki(
        '/loki/api/v1/query_range',
        { query, start: a.toString(), end: b.toString(), limit: take, direction: 'forward' },
        signal,
      );
      if (out.resultType !== 'streams' || !Array.isArray(out.result)) throw Error('Unexpected result');
      const times = out.result
        .flatMap((v) => {
          if (v.stream?.job !== job) return [];
          const alias = createHash('sha256')
            .update(JSON.stringify(Object.entries(v.stream).sort()))
            .digest('hex')
            .slice(0, 12);
          return v.values.map((pair) => [BigInt(pair[0]), alias]);
        })
        .filter(([t]) => t >= a && t < b)
        .sort((a, b) => Number(a[0] - b[0]));
      // Bisect half-open windows. A full page cannot silently crowd out another job.
      if (
        times.length >= take &&
        b - a > 1000000n &&
        take === LOKI_PAGE &&
        records.length + take < limit &&
        reads < 16
      ) {
        const mid = (a + b) / 2n;
        await page(a, mid);
        await page(mid, b);
        return;
      }
      for (const [t, alias] of times.slice(0, take))
        records.push([Number(t / 1000000n), s.id, 'events', 1, 'observed', 'stream ' + alias, t.toString()]);
      if (times.length >= take) issue(s, 'Truncated', 'Result limit reached · count is a lower bound');
    }
    try {
      await page(BigInt(start) * 1000000n, BigInt(end) * 1000000n);
    } catch (err) {
      issue(s, records.length ? 'Partial' : 'Offline', warning(err));
    }
    s.count = records.length;
    if (!s.count && !s.error) s.state = 'No events';
    return { sources: [s], records };
  }
  async function totals([job, label, kind], i, start, end, signal) {
    const s = channel('l' + i, label, job, kind, 'Loki');
    s.metrics.push({
      key: 'counts',
      label,
      ms: 60000,
      unit: 'events/min',
      expected: null,
      native: job,
      mode: 'count',
    });
    const records = [];
    try {
      const query = '{job="' + job + '"}';
      const out = await loki(
        '/loki/api/v1/query_range',
        {
          query: 'sum(count_over_time(' + query + '[1m]))',
          start: String(BigInt(start + 60000) * 1000000n),
          end: String(BigInt(end) * 1000000n),
          step: '60',
        },
        signal,
      );
      if (out.resultType !== 'matrix' || !Array.isArray(out.result) || out.result.length > 1)
        throw Error('Expected counts');
      for (const [time, val] of out.result[0]?.values || []) {
        const at = Math.round(time * 1000) - 60000;
        if (at < start || at >= end || at % 60000 || !Number.isSafeInteger(+val) || +val < 0) {
          issue(s, 'Partial', 'Invalid count excluded');
          continue;
        }
        records.push([at, s.id, 'counts', +val, 'aggregate', '1 min total', String(BigInt(at) * 1000000n)]);
      }
      if (!records.length) s.state = 'No events';
    } catch (e) {
      issue(s, 'Offline', warning(e));
    }
    s.count = records.length;
    return { sources: [s], records };
  }
  async function capture(
    { end = Math.floor(Date.now() / 60000) * 60000, group = 'all', day = '' } = {},
    signal,
  ) {
    let start = end - 60000;
    if (day) {
      if (day === 'last24') {
        end = Math.floor(Date.now() / 60000) * 60000;
        start = end - 86400000;
      } else {
        if (typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day)) throw Error('Choose a completed day.');
        const date = new Date(day + 'T00:00:00');
        start = +date;
        if (!Number.isFinite(start) || date.getDate() !== Number(day.slice(-2)))
          throw Error('Choose a completed day.');
        date.setDate(date.getDate() + 1);
        end = +date;
      }
      if (
        end > Date.now() ||
        start < Date.now() - 32 * 86400000 ||
        !groups.includes(group) ||
        end - start > 90000000 ||
        end - start < 82800000
      )
        throw Error('Choose a completed day in the past 31 days.');
    } else if (
      !Number.isSafeInteger(end) ||
      end % 60000 ||
      end > Date.now() ||
      start < Date.now() - 86400000 - 60000 ||
      !groups.includes(group)
    )
      throw Error('Choose a completed minute within the last 24 hours.');
    const tasks = [];
    if (group !== 'events') tasks.push(readMetrics(start, end, signal));
    if (group !== 'metrics')
      policy.streams.forEach((row, i) => {
        if (group !== 'quiet' || row[2] !== 'automation')
          tasks.push((day ? totals : stream)(row, i, start, end, signal));
      });
    const results = await Promise.all(tasks);
    signal?.throwIfAborted();
    return assemble(results, start, end, group, day);
  }
  async function resources(signal) {
    const meta = await targets(signal, true);
    const anchor = meta.find((x) => x.job === policy.metrics.find((row) => row[5] === 'idle')?.[0]);
    const now = Date.now();
    // A scrape-anchored minute fits two 45 s counter samples without querying an extra window.
    const end =
      anchor?.state === 'up' && Number.isFinite(anchor.scrape) && anchor.scrape > now - 90000
        ? Math.min(now, anchor.scrape + 1000)
        : now;
    const start = end - 60000;
    const data = await readMetrics(start, end, signal, meta);
    signal?.throwIfAborted();
    return assemble([data], start, end, 'metrics', '', true);
  }
  function assemble(results, start, end, group, day, rolling = false) {
    const sources = results.flatMap((x) => x.sources),
      records = results.flatMap((x) => x.records).sort((a, b) => a[0] - b[0] || a[6].localeCompare(b[6]));
    for (const s of sources) if (s.state !== 'Offline') s.received = end - start;
    if (!rolling && !records.length && sources.every((s) => s.state === 'Offline'))
      throw Error('All selected sources unavailable.');
    const d = {
      id: 'OBS-' + start + '-' + randomUUID().slice(0, 8),
      format: 'relay.snapshot.v2',
      synthetic: false,
      start,
      end,
      group,
      ...(rolling ? { alignment: 'scrape' } : {}),
      window: day ? 'day' : 'minute',
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      status: sources.some((s) => s.error) ? 'Partial' : 'Observed',
      sources,
      records,
      schema: ['timestamp_ms', 'source', 'metric', 'value', 'quality', 'detail', 'timestamp_ns'],
    };
    if (records.length > 150000 || Buffer.byteLength(JSON.stringify(d)) > 24000000)
      throw Error('Snapshot exceeds 150k rows or 24 MB. Choose a smaller source group.');
    return Snapshot.validate(d);
  }
  return { capture, discover, resources };
}
module.exports = { profile, groups, service };
