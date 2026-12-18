'use strict';
const Windows = (() => {
  const Snap = typeof module !== 'undefined' ? require('./snapshot.js') : Snapshot;
  const minute = 60000,
    day = 1440 * minute;
  function demo(end, wide = false, group = 'all') {
    const span = wide ? day : minute,
      start = end - span;
    const c = Snap.setup({ duration: 60 }, start - 2400, 1);
    const d = Snap.materialize(c);
    d.id = 'DEMO-' + start + '-' + (wide ? 'day' : 'minute') + '-' + group;
    d.end = end;
    d.records = [];
    const samples = {
      'prom.gpu': [
        '%',
        (t) => Math.min(99, 34 + 12 * Math.sin(t / 7) + 9 * Math.sin(t / 173) + (t % 900 > 725 ? 42 : 0)),
      ],
      'prom.cpu': ['%', (t) => 30 + 11 * Math.sin(t / 17) + 5 * Math.cos(t / 111)],
      'prom.memory': ['GB', (t) => 14 + 1.5 * Math.cos(t / 125) + 0.2 * Math.cos(t / 5)],
      'demo-b.cpu': ['%', (t) => 24 + 9 * Math.cos(t / 6) + 7 * Math.sin(t / 71)],
      'demo-a-net.throughput': ['Mbps', (t) => 95 + 48 * Math.sin(t / 12) + 15 * Math.sin(t / 331)],
      'appliance-1.power': [
        'W',
        (t) => (t % 1800 < 580 ? 147 + 9 * Math.cos(t / 21) + (t % 1800 < 40 ? 47 : 0) : 5 + Math.sin(t / 11)),
      ],
      'sensor-1.temp': ['°C', (t) => 21 + 2 * Math.cos(t / 2700) + 0.15 * Math.sin(t / 20)],
    };
    const events = {
      'message-broker.message': ['Power update', 'State reported', 'Broker heartbeat'],
      'logs.entry': ['Exporter sample', 'Report queued'],
      'dagu.run': ['Bookkeeper started', 'Bookkeeper completed'],
      'vision-service.motion': ['Motion · Zone 1', 'Object detected'],
    };
    for (const s of d.sources) {
      s.received = span;
      s.count = s.expected = 0;
      s.metrics = s.metrics.filter((m) => {
        const k = s.id + '.' + m.key;
        if (samples[k] && group !== 'events') {
          m.ms = wide ? 60000 : m.ms;
          m.expected = Math.ceil(span / m.ms);
          s.expected += m.expected;
          s.count += m.expected;
          for (let at = start; at < end; at += m.ms)
            d.records.push([at, s.id, m.key, +samples[k][1](at / 1000).toFixed(2), 'synthetic', '']);
          return true;
        }
        if (!events[k] || group === 'metrics' || (group === 'quiet' && s.id === 'message-broker')) return false;
        for (let t = start; t < end; t += minute) {
          const n = Math.floor(t / minute);
          const num =
            s.id === 'message-broker'
              ? (wide ? 6 : 84) + (n % 7)
              : s.id === 'workflow-engine'
                ? n % 60 === 0
                  ? 2
                  : 0
                : s.id === 'logs'
                  ? 4
                  : 1;
          for (let i = 0; i < num; i++) {
            const ms =
              s.id === 'workflow-engine' ? 2000 + i * 3300 : (n * 113 + i * 3451 + Math.floor(i / 5) * 4307) % 60000;
            d.records.push([t + ms, s.id, m.key, 1, 'synthetic', events[k][i % events[k].length]]);
          }
        }
        return true;
      });
    }
    d.sources = d.sources.filter((s) => s.metrics.length);
    d.records.sort((a, b) => a[0] - b[0]);
    return Snap.validate(d);
  }
  function plan(kind, date, ago, group, now = Date.now()) {
    const last = Math.floor(now / minute) * minute;
    if (!['all', 'quiet', 'metrics', 'events'].includes(group)) throw Error('Choose a source group.');
    const q = new URLSearchParams({ group });
    let end = last,
      wide = false;
    if (kind === 'date' || kind === 'last24') {
      wide = true;
      if (kind === 'date') {
        end = Date.parse(date + 'T00:00:00Z') + day;
        if (!Number.isFinite(end) || end > now || end < now - 31 * day)
          throw Error('Select a completed date in the last 31 days.');
      }
      q.set('day', kind === 'last24' ? kind : date);
    } else if (kind === 'ago') {
      if (!Number.isInteger(ago) || ago < 1 || ago > 1439) throw Error('Choose 1–1439 minutes back.');
      end -= ago * minute;
      q.set('end', end);
    } else if (kind !== 'minute') throw Error('Choose a time window.');
    return { path: (wide ? 'day' : 'minute') + '?' + q, end, wide, group };
  }
  return { demo, plan };
})();
if (typeof module !== 'undefined') module.exports = Windows;
