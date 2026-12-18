'use strict';
// Read-only adapter contract.
const Observations = (() => {
  function validate(d) {
    const check = (b) => {
      if (!b) throw Error('Invalid Relay observation window or source metadata.');
    };
    const name = (x) => typeof x === 'string' && x.length > 0 && x.length <= 128 && !/[\x00-\x1f]/.test(x);
    const slug = (x) => name(x) && /^[a-zA-Z0-9_-]+$/.test(x);
    check(
      d?.format === 'relay.snapshot.v2' &&
        d.synthetic === false &&
        slug(d.id) &&
        name(d.zone) &&
        ['all', 'quiet', 'events', 'metrics'].includes(d.group),
    );
    const span = d.end - d.start;
    const rolling = d.alignment === 'scrape';
    check(d.alignment === undefined || (rolling && d.window === 'minute' && d.group === 'metrics'));
    check(
      [d.start, d.end].every(
        (t) => Number.isSafeInteger(t) && t >= 1e12 && t < 4e12 && (rolling || t % 60000 === 0),
      ),
    );
    check(d.window === 'minute' ? span === 60000 : d.window === 'day' && span >= 82800000 && span <= 90000000);
    check(
      JSON.stringify(d.schema) ===
        JSON.stringify(['timestamp_ms', 'source', 'metric', 'value', 'quality', 'detail', 'timestamp_ns']),
    );
    check(
      Array.isArray(d.sources) &&
        d.sources.length > 0 &&
        d.sources.length <= 128 &&
        Array.isArray(d.records) &&
        d.records.length <= 150000,
    );
    const fields = new Map(),
      counts = new Map();
    for (const s of d.sources) {
      check(
        slug(s.id) &&
          !counts.has(s.id) &&
          name(s.label) &&
          name(s.host) &&
          name(s.kind) &&
          s.offset_ms === null,
      );
      check(
        ['Observed', 'No events', 'Partial', 'Offline', 'Truncated'].includes(s.state) &&
          s.received === (s.state === 'Offline' ? 0 : span),
      );
      check(['Partial', 'Offline', 'Truncated'].includes(s.state) ? name(s.error) : s.error === '');
      check(
        ['Prometheus', 'Loki'].includes(s.backend) &&
          Array.isArray(s.metrics) &&
          s.metrics.length > 0 &&
          s.metrics.length <= 128,
      );
      counts.set(s.id, 0);
      let expected = null;
      for (const m of s.metrics) {
        const key = s.id + '.' + m.key;
        check(slug(m.key) && !fields.has(key) && name(m.unit) && name(m.label) && name(m.native));
        check(
          m.card === undefined ||
            (s.backend === 'Prometheus' &&
              ['idle', 'cpu', 'netBytes', 'network', 'gpu', 'available', 'total', 'memory'].includes(m.card)),
        );
        check(Number.isSafeInteger(m.ms) && m.ms >= 0 && m.ms <= 86400000);
        if (s.backend === 'Loki')
          check(
            m.expected === null &&
              (d.window === 'day' ? m.mode === 'count' && m.ms === 60000 : m.mode === 'event' && m.ms === 0),
          );
        else {
          check(m.mode === 'sample' && m.expected === (m.ms ? Math.floor(span / m.ms) : null));
          if (m.expected !== null) expected = (expected ?? 0) + m.expected;
        }
        fields.set(key, m);
      }
      check(s.expected === expected);
    }
    let last = '';
    for (const r of d.records) {
      check(
        Array.isArray(r) &&
          r.length === 7 &&
          Number.isSafeInteger(r[0]) &&
          r[0] >= d.start &&
          r[0] < d.end &&
          slug(r[1]) &&
          slug(r[2]),
      );
      check(
        Number.isFinite(r[3]) &&
          Math.abs(r[3]) < 1e14 &&
          typeof r[6] === 'string' &&
          /^\d{19}$/.test(r[6]) &&
          Number(r[6].slice(0, -6)) === r[0] &&
          last <= r[6],
      );
      const m = fields.get(r[1] + '.' + r[2]);
      check(m && r[4] === (m.mode === 'count' ? 'aggregate' : 'observed') && typeof r[5] === 'string');
      if (m.mode === 'event') check(r[3] === 1 && /^stream [0-9a-f]{12}$/.test(r[5]));
      else {
        check(r[6].endsWith('000000'));
        check(
          m.mode === 'count'
            ? r[0] % 60000 === 0 && Number.isSafeInteger(r[3]) && r[3] >= 0 && r[5] === '1 min total'
            : r[5] === '',
        );
      }
      last = r[6];
      counts.set(r[1], counts.get(r[1]) + 1);
    }
    for (const s of d.sources)
      check(counts.get(s.id) === s.count && (!['Offline', 'No events'].includes(s.state) || s.count === 0));
    check(d.status === (d.sources.some((s) => s.error) ? 'Partial' : 'Observed'));
    return d;
  }
  function groupEvents(d, width = 5000, from = d.start, to = d.end, includeTotals = false) {
    if (!Number.isSafeInteger(width) || width < 1) throw Error('Invalid bucket width.');
    const events = new Set(
      d.sources.flatMap((s) =>
        s.metrics
          .filter((m) => (m.mode ? m.mode === 'event' || (includeTotals && m.mode === 'count') : !m.ms))
          .map((m) => s.id + '.' + m.key),
      ),
    );
    const groups = new Map();
    for (const r of d.records) {
      if (r[0] < from || r[0] >= to || !events.has(r[1] + '.' + r[2])) continue;
      const bucket = Math.floor(r[0] / width) * width,
        key = bucket + '.' + r[1] + '.' + r[2];
      if (!groups.has(key)) groups.set(key, { bucket, source: r[1], metric: r[2], members: [] });
      groups.get(key).members.push(r);
    }
    return [...groups.values()];
  }
  return { validate, groupEvents };
})();
if (typeof module !== 'undefined') module.exports = Observations;
