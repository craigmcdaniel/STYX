'use strict';
/* Snapshot v1. All times are integer UTC milliseconds. The end is exclusive. */
const Snapshot = ((options) => {
  const discover = () =>
    options.inventory.map(([id, label, host, kind, metrics]) => ({
      id,
      label,
      host,
      kind,
      metrics: metrics.map(([key, label, unit, ms, base = 0, amp = 0]) => ({
        key,
        label,
        unit,
        ms,
        base,
        amp,
      })),
    }));
  const defaults = () => ({
    duration: options.duration,
    speed: options.speed,
    include: null,
    failure: '',
    fault: 'drop',
  });
  const phases = [
    'Discover sources',
    'Reserve UTC window',
    'Check clocks & availability',
    'Collect in parallel',
    'Close streams',
    'Normalize records',
    'Package dataset',
    'Check completeness',
    'Ready to explore',
  ];
  function setup(input, now, id) {
    const p = { ...defaults(), ...input };
    if (!Number.isInteger(p.duration) || p.duration < 5 || p.duration > 300 || ![1, 10].includes(p.speed))
      throw Error('Choose 5â€“300 seconds and 1Ã— or 10Ã— replay.');
    const sources = discover().filter((s) => !p.include || p.include.includes(s.id));
    if (
      !sources.length ||
      (p.failure && !sources.some((s) => s.id === p.failure)) ||
      !['drop', 'offline'].includes(p.fault)
    )
      throw Error('Check source selection and failure settings.');
    const ms = p.duration * 1000,
      length = ms / p.speed,
      t = now + 2400;
    return {
      id: 'SNP-' + new Date(now).toISOString().replace(/\D/g, '').slice(0, 17) + '-' + id,
      p,
      sources,
      start: t,
      stop: t + ms,
      duration: ms,
      dates: [
        now,
        now + 800,
        now + 1600,
        t,
        t + length,
        t + length + 550,
        t + length + 1100,
        t + length + 1650,
        t + length + 2400,
      ],
    };
  }
  function progress(c, now) {
    const time = Math.min(now, c.cancelled ?? Infinity);
    const index = Math.max(
      0,
      c.dates.findLastIndex((d) => time >= d),
    );
    const elapsed = Math.max(0, Math.min(c.duration, Math.floor((time - c.start) * c.p.speed)));
    return { index, elapsed, percent: Math.floor((elapsed / c.duration) * 100), label: phases[index] };
  }
  function inspect(c, source, now) {
    const { elapsed, index } = progress(c, now);
    const fault = source.id === c.p.failure;
    const down = fault && c.p.fault === 'offline';
    const limit = down ? 0 : fault ? c.duration / 2 : c.duration;
    const failed = index >= 2 && (down || (fault && elapsed >= limit));
    const state = failed
      ? down
        ? 'Offline'
        : 'Dropped'
      : c.cancelled != null && elapsed < c.duration
        ? 'Cancelled'
        : index === 0
          ? 'Discovering'
          : index < 3
            ? 'Ready'
            : index < 4
              ? 'Collecting'
              : 'Complete';
    return {
      state,
      received: Math.min(elapsed, limit),
      error: failed
        ? down
          ? 'Unavailable at validation'
          : 'Stream lost at midpoint'
        : state === 'Cancelled'
          ? 'Cancelled by operator'
          : '',
    };
  }
  const events = {
    flow: ['TCP flow, 18 packets', 'UDP flow, 9 packets', 'TCP flow, 52 packets'],
    packet: ['UDP payload, 256 bytes', 'TCP payload, 1024 bytes'],
    state: ['Sensor state active', 'Sensor state idle'],
    message: ['Appliance reading', 'Sensor reading', 'Service heartbeat'],
    run: ['Workflow started', 'Workflow completed'],
    entry: ['Exporter sample received', 'Report queued'],
    motion: ['Motion in zone A', 'Object in zone A'],
    alert: ['Alert raised in zone A', 'Alert closed'],
  };
  function materialize(c) {
    const finish = c.cancelled ?? c.dates[8],
      records = [];
    const seed = c.start % 901;
    const sources = c.sources.map((s, i) => {
      const { state, received, error } = inspect(c, s, finish);
      let expected = 0,
        count = 0;
      const metrics = s.metrics.map(({ base, amp, ...m }, j) => {
        const step = m.ms;
        const samples = step ? Math.ceil(c.duration / step) : null;
        if (step) expected += samples;
        const first = step ? 0 : ((i * 641 + seed) % 2700) + 200;
        for (let t = first, k = 0; t < received; k++) {
          const u = t / 1000,
            f = (u / c.duration) * 1000;
          const v = seed * 0.07 + i * 7.6 + j * 2.2;
          const noise = Math.sin(u * 8.72 + v) * 0.1 + Math.sin(u * 16.2 + v) * 0.086;
          const wave =
            0.42 * Math.sin(u * 0.39 + v) +
            0.28 * Math.cos(u * 0.82 + v) +
            0.18 * Math.sin(u * 2.13 + v * 0.2) +
            noise;
          let val = base + amp * wave,
            detail = '';
          if (s.id === 'appliance-1' && m.key === 'power')
            val =
              5 + (f > 0.26 && f < 0.74 ? 141 + 16 * Math.cos(u * 0.32) + (f < 0.31 ? 55 : 0) : 0) + 3 * noise;
          if (!step) {
            const messages = events[m.key] || ['Sample event'];
            detail = messages[k % messages.length];
            val = 1;
          }
          records.push([c.start + t, s.id, m.key, Number(val.toFixed(2)), 'synthetic', detail]);
          if (step) count++;
          t += step || ((k * 883 + i * 514 + seed) % 5200) + (s.id === 'message-broker' ? 1654 : 4342);
        }
        return { ...m, expected: samples };
      });
      return {
        ...s,
        metrics,
        state,
        received,
        error,
        expected,
        count,
        offset_ms: state === 'Offline' ? null : ((i * 7 + seed) % 19) - 9,
      };
    });
    records.sort((a, b) => a[0] - b[0]);
    const partial = sources.some((s) => s.error || s.count < s.expected);
    return {
      format: 'relay.snapshot.v1',
      synthetic: true,
      id: c.id,
      start: c.start,
      end: c.stop,
      status: c.cancelled != null ? 'Cancelled' : partial ? 'Partial' : 'Complete',
      sources,
      records,
      schema: ['timestamp_ms', 'source', 'metric', 'value', 'quality', 'detail'],
    };
  }
  function validate(d) {
    if (d?.format === 'relay.snapshot.v2')
      return (typeof module !== 'undefined' ? require('./observations.js') : Observations).validate(d);
    const assert = (x) => {
      if (!x)
        throw Error(
          'Expected a valid synthetic Relay v1 JSON snapshot. Check the schema, source IDs, counts and time window.',
        );
    };
    const name = (x) => typeof x === 'string' && x.length > 0 && x.length <= 100 && !/[\x00-\x1f]/.test(x);
    const slug = (x) => name(x) && /^[a-zA-Z0-9_-]+$/.test(x);
    assert(
      d?.synthetic === true &&
        d.format === 'relay.snapshot.v1' &&
        slug(d.id) &&
        Number.isSafeInteger(d.start) &&
        Number.isSafeInteger(d.end) &&
        d.start > 0 &&
        d.start < 4e12 &&
        d.end > d.start &&
        d.end - d.start <= 86400000,
    );
    assert(
      ['Cancelled', 'Partial', 'Complete'].includes(d.status) &&
        Array.isArray(d.sources) &&
        d.sources.length > 0 &&
        d.sources.length <= 128 &&
        Array.isArray(d.records) &&
        d.records.length <= 150000,
    );
    assert(
      JSON.stringify(d.schema) ===
        JSON.stringify(['timestamp_ms', 'source', 'metric', 'value', 'quality', 'detail']),
    );
    const fields = new Map(),
      seen = new Set();
    for (const s of d.sources) {
      assert(
        slug(s.id) &&
          s.backend === undefined &&
          !seen.has(s.id) &&
          name(s.label) &&
          name(s.host) &&
          name(s.kind) &&
          ['Complete', 'Cancelled', 'Offline', 'Dropped'].includes(s.state) &&
          (s.error === '' || name(s.error)) &&
          Array.isArray(s.metrics) &&
          s.metrics.length > 0 &&
          s.metrics.length <= 150,
      );
      assert(
        Number.isSafeInteger(s.received) &&
          s.received >= 0 &&
          s.received <= d.end - d.start &&
          (s.offset_ms === null || Number.isSafeInteger(s.offset_ms)),
      );
      seen.add(s.id);
      for (const m of s.metrics) {
        const key = s.id + '.' + m.key;
        assert(
          slug(m.key) &&
            m.mode === undefined &&
            m.native === undefined &&
            name(m.unit) &&
            name(m.label) &&
            Number.isSafeInteger(m.ms) &&
            m.ms >= 0 &&
            m.ms <= 86400000 &&
            !fields.has(key) &&
            m.expected === (m.ms ? Math.ceil((d.end - d.start) / m.ms) : null),
        );
        fields.set(key, { m, s, n: 0, last: -1 });
      }
    }
    let last = -1;
    for (const r of d.records) {
      assert(
        Array.isArray(r) &&
          r.length === 6 &&
          Number.isSafeInteger(r[0]) &&
          r[0] >= last &&
          r[0] >= d.start &&
          r[0] < d.end &&
          slug(r[1]) &&
          slug(r[2]) &&
          Number.isFinite(r[3]) &&
          Math.abs(r[3]) < 1e14 &&
          r[4] === 'synthetic' &&
          (r[5] === '' || name(r[5])),
      );
      const field = fields.get(r[1] + '.' + r[2]);
      assert(
        field &&
          r[0] < d.start + field.s.received &&
          (!field.m.ms || r[0] - field.last >= field.m.ms || field.last < 0),
      );
      field.n++;
      field.last = r[0];
      last = r[0];
    }
    let partial = false;
    for (const s of d.sources) {
      let count = 0,
        expected = 0;
      for (const m of s.metrics)
        if (m.ms) {
          count += fields.get(s.id + '.' + m.key).n;
          expected += m.expected;
        }
      assert(count === s.count && expected === s.expected && Boolean(s.error) === (s.state !== 'Complete'));
      partial ||= count < expected || !!s.error || s.received < d.end - d.start;
    }
    assert(d.status === 'Cancelled' || d.status === (partial ? 'Partial' : 'Complete'));
    return d;
  }
  return { discover, defaults, setup, progress, inspect, materialize, validate, phases };
})(typeof module !== 'undefined' ? require('./config.js') : CONFIG);
if (typeof module !== 'undefined') module.exports = Snapshot;
