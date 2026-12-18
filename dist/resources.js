'use strict';
const CardModel = (() => {
  const keys = ['cpu', 'memory', 'gpu', 'network'];
  const units = {
    cpu: '%',
    memory: 'GB',
    gpu: '%',
    network: 'Mbps',
    netBytes: 'bytes',
    total: 'bytes',
    available: 'bytes',
    idle: 's',
  };
  const demo = {
    'prom.cpu': 'cpu',
    'prom.memory': 'memory',
    'prom.gpu': 'gpu',
    'demo-a-net.throughput': 'network',
  };
  const legacy = {
    'demo-a.windows_net_bytes_total': 'netBytes',
    'demo-a-gpu.accelerator_usage_percent': 'gpu',
    'demo-a.windows_memory_available_bytes': 'available',
    'demo-a.windows_memory_physical_total_bytes': 'total',
  };
  function calculate(d, until = d.end) {
    const map = new Map(),
      groups = {};
    for (const s of d.sources)
      for (const m of s.metrics) {
        const id = s.id + '.' + m.key;
        const role = d.synthetic
          ? s.host === 'DEMO-A' && demo[id]
          : s.backend === 'Prometheus' && m.mode === 'sample' && (m.card || legacy[s.host + '.' + m.native]);
        if (!role || !Object.hasOwn(units, role) || units[role] !== m.unit) continue;
        const item = { s, m, values: new Map() };
        (groups[role] ??= []).push(item);
        map.set(id, item);
      }
    for (const [t, src, key, v] of d.records) {
      if (t >= until) break;
      const values = map.get(src + '.' + key)?.values;
      if (values) values.set(t, values.has(t) ? NaN : v);
    }
    return keys.map((key) => {
      const direct = groups[key];
      const roles = direct
        ? [key]
        : { cpu: ['idle'], memory: ['total', 'available'], network: ['netBytes'], gpu: ['gpu'] }[key];
      const inputs = roles.flatMap((role) => groups[role] || []);
      const ms = Math.max(0, ...inputs.map((x) => x.m.ms));
      const out = {
        key,
        ms,
        unit: units[key],
        points: [],
        reason: '',
        fields: [...new Set(inputs.map((x) => x.s.host + ' · ' + (x.m.native || x.m.key)))],
        detail: '',
      };
      const missing = (reason) => ({ ...out, reason, points: [] });
      if (roles.some((r) => !groups[r])) return missing('Field absent from snapshot');
      const bad = inputs.find((x) => x.s.state === 'Offline' || x.s.state === 'Truncated' || !x.values.size);
      if (bad) return missing(bad.s.error || 'No samples in range');
      if ((direct && direct.length !== 1) || (!direct && key === 'memory' && inputs.length !== 2))
        return missing('Ambiguous source selection');
      const rate = !direct && (key === 'cpu' || key === 'network');
      out.detail = direct
        ? 'Direct sample'
        : key === 'cpu'
          ? 'Busy time across ' + inputs.length + ' logical CPUs'
          : key === 'network'
            ? 'Combined traffic across ' + inputs.length + ' adapters'
            : 'Physical total minus available memory';
      const times = [...new Set(inputs.flatMap((x) => [...x.values.keys()]))].sort((a, b) => a - b);
      let prev,
        issue = '';
      for (const t of times) {
        const vs = inputs.map((x) => x.values.get(t));
        const prior = prev;
        prev = { t, vs };
        issue = '';
        if (!vs.every((x) => Number.isFinite(x) && x >= 0)) {
          issue = 'Missing or misaligned samples';
          prev = null;
          continue;
        }
        let val;
        if (direct) val = vs[0];
        else if (key === 'memory') val = (vs[0] - vs[1]) / 1e9;
        else {
          if (!prior) {
            issue = 'Needs two consecutive samples';
            continue;
          }
          const dt = t - prior.t;
          if (ms && dt > 1.6 * ms) {
            issue = 'Gap between samples';
            continue;
          }
          const deltas = vs.map((v, i) => v - prior.vs[i]);
          if (deltas.some((v) => v < 0)) {
            issue = 'Counter reset';
            continue;
          }
          const delta = deltas.reduce((a, b) => a + b, 0) / (dt / 1000);
          val = key === 'cpu' ? 100 * (1 - delta / inputs.length) : (delta * 8) / 1e6;
        }
        if (!Number.isFinite(val) || val < 0 || (out.unit === '%' && val > 100)) {
          issue = 'Out-of-range reading';
          continue;
        }
        out.points.push([t, val]);
      }
      out.reason = issue;
      return out;
    });
  }
  function status(card, mode, now) {
    const last = card.points.at(-1),
      at = last?.[0],
      age = last ? now - at : null;
    let reason = card.reason;
    if (!reason && !last) reason = 'No reading';
    if (!reason && age < -5000) reason = 'Check clock synchronization';
    if (!reason && age > Math.max(30000, 2 * (card.ms || 45000))) reason = 'Stale sample';
    return { ...card, at, age, reason, value: reason ? null : last[1], status: reason ? 'Unavailable' : mode };
  }
  function merge(current, history) {
    return current.map((card, i) => {
      const latest = card.points.at(-1);
      if (!latest || card.reason) return card;
      const stored = history[i];
      if (!stored || stored.detail !== card.detail || stored.fields.join() !== card.fields.join()) return card;
      const points = new Map([...stored.points, ...card.points]);
      return {
        ...card,
        points: [...points]
          .filter(([t]) => t <= latest[0] && t > latest[0] - 900000)
          .sort((a, b) => a[0] - b[0]),
      };
    });
  }
  return { calculate, status, merge, keys };
})();
if (typeof module !== 'undefined') module.exports = CardModel;
