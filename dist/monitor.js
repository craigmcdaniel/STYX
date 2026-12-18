'use strict';
const Monitor = (() => {
  let mode = 'Offline',
    dataset = null,
    history = [],
    low = 0,
    high = 0,
    reason = 'Reader not paired',
    generation = 0,
    timer = null,
    activePage = '',
    nextPoll = 0;
  const ready = () => activePage === 'monitorNav' || activePage === 'ops';
  const demoJobs = () => mode === 'Demo';
  const iso = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
  const short = (t) => new Date(t).toISOString().slice(11, 19);
  const idleRows = () =>
    resources.map(([key, , , a, b, unit]) => ({ key, unit, points: [], fields: [], reason, detail: '' }));
  const showValue = (v, k) =>
    v == null ? '—' : v !== 0 && v < 0.01 ? '<0.01' : v.toFixed(k === 'network' && v < 10 ? 2 : 1);
  function plot(row, i, full = false) {
    const points = row.points.filter(([t]) => t >= low && t < high);
    if (!points.length) return '';
    const w = full ? 800 : 190,
      h = full ? 64 : 60,
      ceiling = row.unit === '%' ? 100 : points.reduce((a, p) => Math.max(a, p[1] * 1.1), 0.01);
    let last = null,
      line = '',
      dots = '',
      x,
      y;
    for (const [t, v] of points) {
      x = (4 + ((w - 8) * (t - low)) / Math.max(1, high - low)).toFixed(2);
      y = (h - 6 - ((h - 12) * v) / ceiling).toFixed(2);
      line += (last !== null && row.ms > 0 && t - last < 1.6 * row.ms ? 'L' : 'M') + x + ' ' + y;
      dots += 'M' + x + ' ' + y + 'h.01';
      last = t;
    }
    const col = resources[i][2];
    return `<svg class="${full ? 'trendLine' : 'spark'}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
     <path d="${line}" fill="none" stroke="${col}" stroke-width="1.8" vector-effect="non-scaling-stroke"/>
     <path d="${dots}" fill="none" stroke="${col}" stroke-width="${points.length > 300 ? 2 : 4}" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
     <circle cx="${x}" cy="${y}" r="4" fill="${col}"/></svg>`;
  }
  function render() {
    if (!ready()) return;
    const live = mode === 'Live',
      simulated = mode === 'Demo' || dataset?.synthetic;
    const now = Date.now(),
      reference = live ? now : high - 1;
    const rows = (history.length ? history : idleRows()).map((row) =>
      CardModel.status(row, simulated ? 'Simulated' : mode, reference),
    );
    const fresh = rows.filter((r) => !r.reason).length;
    const label =
      mode === 'Offline'
        ? Sources.paired()
          ? 'Paired'
          : 'Disconnected'
        : live
          ? fresh
            ? 'Live'
            : 'Unavailable'
          : simulated
            ? 'Simulated'
            : 'Historical';
    const onJobs = activePage === 'ops';
    modeBadge(onJobs ? 'Demo jobs' : label, !onJobs && live && fresh > 0);
    if (onJobs && demoJobs()) {
      $('metrics').setAttribute('aria-label', 'Simulated DEMO-A resources');
      demoMetrics();
      return;
    }
    const target = onJobs ? $('metrics') : $('monitorCards');
    target.setAttribute('aria-label', label + ' DEMO-A resources');
    const age = (r) =>
      r.at ? (live ? Math.max(0, Math.floor(r.age / 1000)) + 's ago' : short(r.at) + ' UTC') : '';
    target.innerHTML = rows
      .map((r, i) => {
        const [key, name, color] = resources[i];
        const sub = r.reason ? (r.reason === 'Stale sample' ? 'Stale' : 'Unavailable') : r.status;
        const tag = r.reason ? 'offTag' : simulated ? 'demoTag' : live ? 'good' : 'pastTag';
        return `<button class="metric resource" style="--c:${color}" data-reading="${i}" title="${esc(r.reason || r.detail)}">
       <span class="reading"><span class="label">${icon(key)}${name}</span><strong>${showValue(r.value, key)}${r.value === null ? '' : '<span>' + esc(r.unit) + '</span>'}</strong>
       <small class="metricFlag ${tag}">${sub}${r.at ? ' · ' + age(r) : ''}</small></span>${r.reason ? '' : plot(r, i)}</button>`;
      })
      .join('');
    target.querySelectorAll('[data-reading]').forEach(
      (el) =>
        (el.onclick = () => {
          const r = rows[+el.dataset.reading];
          modal(
            resources[+el.dataset.reading][1],
            r.key,
            `<p>DEMO-A · ${r.status}${r.at ? '<br>' + iso(r.at) : ''}</p>
     <p>${esc(r.reason || r.detail)}${!r.reason ? '<br>' + showValue(r.value, r.key) + ' ' + esc(r.unit) : ''}</p>
     <p class="mono">${r.fields.map(esc).join('<br>')}</p><p>${r.ms ? 'Source interval ' + r.ms / 1000 + 's. ' : ''}${r.key === 'network' ? 'Adapter totals can include virtual interfaces. ' : ''}${r.key === 'cpu' ? 'Idle counters need two aligned scrapes. ' : ''}</p>
     <button class="smallbutton" id="inspectSource">${onJobs ? 'View monitor' : 'Manage sources'}</button>`,
          );
          $('inspectSource').onclick = () => {
            $('dialog').close();
            navigate(onJobs ? 'monitorNav' : 'sourcesNav');
          };
        }),
    );
    if (onJobs) return;
    $('monTitle').textContent = live
      ? 'Resource monitor'
      : mode === 'Demo'
        ? 'Demo snapshot'
        : dataset
          ? 'Historical snapshot'
          : 'Resource monitor';
    $('monStatus').textContent = live
      ? (reason || 'Prometheus · ' + fresh + ' of 4 readings available') +
        (nextPoll ? '  ·  Next check ' + short(nextPoll) + ' UTC' : '')
      : dataset
        ? (simulated ? 'Synthetic snapshot' : 'Saved readings') + '  ·  ' + iso(low) + ' – ' + iso(high)
        : Sources.paired()
          ? 'Paired with the local reader. Live reads are off.'
          : 'No reader connected. Live readings require a local connection.';
    $('setupReader').hidden = live || !!dataset || Sources.paired();
    $('monitorAction').textContent = live
      ? 'Stop monitoring'
      : Sources.paired()
        ? 'Start live monitor'
        : Sources.isolated
          ? 'Demo jobs'
          : 'Pair reader';
    $('freezeView').hidden = !live || !dataset;
    $('openMetrics').hidden = !dataset;
    $('openMetrics').textContent = live ? 'Explore minute' : 'Open in Explorer';
    $('trends').hidden = !dataset;
    if (dataset) {
      $('trendPeriod').textContent = short(low) + ' – ' + short(high) + ' UTC';
      $('lanes').innerHTML = rows
        .map(
          (r, i) =>
            `<div class="trend"><div><b>${resources[i][1]}</b><small>${r.reason ? 'Unavailable' : showValue(r.value, r.key) + ' ' + esc(r.unit)}</small></div><div class="trace">${r.reason ? '<small>' + esc(r.reason) + '</small>' : plot(r, i, true)}</div></div>`,
        )
        .join('');
    }
    $('signalDetail').innerHTML = rows
      .map(
        (
          r,
          i,
        ) => `<div class="signal"><span style="color:${resources[i][2]}">${icon(r.key, 17)}${resources[i][1]}</span>
   <span>${esc(r.reason || r.detail)}<small>${esc(r.fields.join(' · ') || (i === 2 ? 'demo-a-gpu' : 'demo-a'))}</small></span><span>${r.at ? iso(r.at) : 'No sample'}</span></div>`,
      )
      .join('');
    $('monNote').textContent = live
      ? 'Read-only · 45s checks while visible. The chart keeps up to 15 minutes in memory. Freeze saves the latest raw minute in this tab.'
      : dataset
        ? 'Read-only · This window is fixed. Select any resource for its calculation and source.'
        : 'No simulated jobs or demo readings run in this view.';
  }
  function clear() {
    generation++;
    clearTimeout(timer);
    nextPoll = 0;
    if (mode === 'Live') Sources.pause();
  }
  function disconnect() {
    clear();
    dataset = null;
    history = [];
    mode = 'Offline';
    reason = 'Reader not paired';
    render();
  }
  function archive(d, from = d.start, until = d.end) {
    clear();
    dataset = sim.remember(d);
    mode = d.synthetic ? 'Demo' : 'Historical';
    low = from;
    high = until;
    reason = '';
    history = CardModel.calculate(dataset, high).map((r) => {
      const points = r.points.filter(([t]) => t >= low);
      return { ...r, points, reason: points.length ? r.reason : r.reason || 'No samples in selected range' };
    });
    navigate('monitorNav');
  }
  function freeze() {
    if (dataset) archive(dataset);
    else disconnect();
  }
  async function poll() {
    if (mode !== 'Live' || !ready() || document.hidden) return;
    const ticket = ++generation;
    nextPoll = 0;
    try {
      const d = Observations.validate(await Sources.resources());
      if (ticket !== generation) return;
      if (
        d.alignment !== 'scrape' ||
        d.group !== 'metrics' ||
        d.sources.some((s) => s.backend !== 'Prometheus')
      )
        throw Error('Use the current reader package.');
      const rows = CardModel.calculate(d);
      const readyRows = CardModel.merge(rows, history);
      dataset = d;
      history = readyRows;
      high = d.end;
      low = Math.min(d.start, ...history.map((r) => r.points[0]?.[0] ?? d.start));
      reason = '';
    } catch (e) {
      if (ticket !== generation) return;
      history = [];
      dataset = null;
      reason = e.message || 'Reader unavailable';
    }
    if (!Sources.paired()) {
      mode = 'Offline';
      render();
      notify('Pair the reader again from Sources.');
      return;
    }
    nextPoll = Date.now() + 45000;
    timer = setTimeout(poll, 45000);
    render();
  }
  function start() {
    if (!Sources.paired()) {
      pair();
      return;
    }
    clear();
    history = [];
    dataset = null;
    mode = 'Live';
    reason = 'Checking Prometheus…';
    navigate('monitorNav');
  }
  function pair() {
    navigate('sourcesNav');
    $('originMode').value = 'reader';
    Sources.refresh();
    if (Sources.allowed) $('pairInput').focus();
    else $('pairNote').scrollIntoView({ block: 'center' });
  }
  function page(id) {
    const was = ready();
    activePage = id;
    if (!ready()) {
      if (was && mode === 'Live') clear();
      return;
    }
    render();
    if (mode === 'Live') {
      clear();
      poll();
    }
  }
  $('monitorNav').onclick = () => navigate('monitorNav');
  $('monitorAction').onclick = () => {
    if (mode === 'Live') freeze();
    else if (Sources.paired()) start();
    else if (Sources.isolated) navigate('ops');
    else pair();
  };
  $('openPair').onclick = pair;
  $('moreSources').onclick = () => navigate('sourcesNav');
  $('getReader').onclick = () => $('deploy').click();
  $('freezeView').onclick = freeze;
  $('openMetrics').onclick = () => {
    if (dataset) {
      const d = dataset;
      if (mode === 'Live') freeze();
      navigate('explore', d);
    }
  };
  $('loadRecord').onclick = () => $('browseFile').click();
  $('tryDemo').onclick = () => archive(Windows.demo(Math.floor(Date.now() / 60000) * 60000));
  document.addEventListener('visibilitychange', () => {
    if (mode === 'Live') {
      clear();
      if (!document.hidden) poll();
    }
  });
  setInterval(() => {
    if (mode === 'Live' && ready() && !document.hidden) {
      if (history.some((r) => r.points.length && !r.reason && CardModel.status(r, mode, Date.now()).reason)) {
        render();
        return;
      }
      if (!document.activeElement?.closest?.('[data-reading]')) render();
    }
  }, 5000);
  return { page, start, history: archive, disconnect, demoJobs };
})();
if (Sources.isolated) Monitor.history(Windows.demo(Math.floor(Date.now() / 60000) * 60000));
if (new URLSearchParams(location.search).get('view') === 'providers') navigate('providersNav');
else if (new URLSearchParams(location.search).get('view') !== 'monitor') navigate('ops');
else if (!Sources.isolated) navigate('monitorNav');
