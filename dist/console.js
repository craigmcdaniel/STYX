'use strict';
const $ = (id) => document.getElementById(id);
const all = (q) => [...document.querySelectorAll(q)];
const esc = (t) =>
  String(t).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const sim = Relay.createSimulator(),
  { catalog, last, getRuns } = sim;
const active = Relay.active,
  state = (j) => Relay.jobState(last(j)),
  params = (j) => sim.parameters[j.id];
const stamp = (t) => new Date(t).toISOString().slice(11, 23);
if (CONFIG.mode !== 'simulation') throw Error('Relay only supports simulation');
let current = catalog[0],
  zone = CONFIG.zone,
  page = 0,
  filter = 'All',
  pane = 'terminal',
  picked = null,
  wall = false,
  timeout,
  view = '',
  historyKey = '',
  stepKey = '',
  listKey = '';
const time = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: zone, hour12: false });
const day = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: zone, month: 'short', day: 'numeric' });
const when = (t) => (day(Date.now()) === day(t) ? 'Today' : day(t)) + ', ' + time(t);
const elapsed = (ms) =>
  ms >= 3600000
    ? Math.floor(ms / 3600000) + 'h ' + Math.floor((ms % 3600000) / 60000) + 'm'
    : ms >= 60000
      ? Math.floor(ms / 60000) + 'm ' + Math.floor((ms % 60000) / 1000) + 's'
      : (Math.max(0, ms) / 1000).toFixed(ms < 10000 ? 2 : 1) + 's';
const statusLabel = (s) => `<span class="status ${s.toLowerCase()}">${s}</span>`;
const badge = (s) =>
  `<span class="badge ${s.toLowerCase()}">${icon({ Success: 'check', Failed: 'x', Stopped: 'square', Partial: 'clock' }[s] || 'refresh', 14)}${s}</span>`;
const opts = (list, selected) =>
  list
    .map(
      ([v, n]) =>
        `<option value="${esc(v)}" ${String(selected) === String(v) ? 'selected' : ''}>${esc(n)}</option>`,
    )
    .join('');
const select = (id, name, list, selected) =>
  `<label class="select"><select id="${id}" aria-label="${esc(name)}">${opts(list, selected)}</select>${icon('down', 15)}</label>`;
const notify = (t) => {
  clearTimeout(timeout);
  $('toast').textContent = t;
  $('toast').hidden = false;
  timeout = setTimeout(() => ($('toast').hidden = true), 3600);
};
function save(name, data, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function modal(title, glyph, html, id = '') {
  view = id;
  $('dialogheading').innerHTML = icon(glyph) + `<h2 id="dialogtitle">${esc(title)}</h2>`;
  $('dialogbody').innerHTML = html;
  if (!$('dialog').open) $('dialog').showModal();
  $('dialog').scrollTop = 0;
}
function setIcon(id, key, title) {
  const el = $(id);
  el.innerHTML = icon(key);
  el.title = title;
  el.setAttribute('aria-label', title);
}
all('[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
$('close').onclick = () => $('dialog').close();
$('dialog').onclose = () => (view = '');
$('dialog').onclick = (e) => {
  if (e.target === $('dialog') && e.clientX < $('dialog').getBoundingClientRect().left) $('dialog').close();
};
function clock() {
  const now = new Date();
  $('clock').textContent = time(now);
  $('zone').textContent = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' })
    .formatToParts(now)
    .find((p) => p.type === 'timeZoneName').value;
}
const resources = [
  ['cpu', 'CPU usage', '#52e396', 32, 19, '%'],
  ['memory', 'Memory', '#ab90ff', 14.6, 3.5, 'GB'],
  ['gpu', 'GPU usage', '#50dcb0', 46, 31, '%'],
  ['network', 'Network', '#5eafff', 83, 56, 'Mbps'],
];
let seed = 427;
function noise() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
const waves = resources.map((_, i) => Array.from({ length: 52 }, (_, j) => sample(j, i)));
let cursor = 52;
function sample(j, i) {
  const base =
    Math.sin(0.25 * j + 5 * i) * 0.24 + Math.sin(0.62 * j + 3 * i) * 0.18 + Math.sin(0.076 * j + i) * 0.13;
  return Math.min(
    1,
    Math.max(
      -0.93,
      base + (noise() - 0.5) * 0.64 + (noise() > 0.91 ? 0.45 : 0) + (active(last(catalog[0])) ? 0.19 : 0),
    ),
  );
}
function demoMetrics() {
  $('metrics').innerHTML = resources
    .map(([key, name, color, base, amp, unit], i) => {
      const points = waves[i].map((n, k) => [k * 3.6 + 2, 37 - 28 * n]);
      const [x, y] = points.at(-1),
        d = 'M' + points.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' L');
      return `<div class="metric" style="--c:${color}" title="Simulated DEMO-A · ${name}"><div><div class="label">${icon(key)}${name}</div><strong>${(base + amp * waves[i].at(-1)).toFixed(i === 1 ? 1 : 0)}<span>${unit}</span></strong><small class="metricFlag demoTag">Simulated · DEMO-A</small></div>
 <svg class="spark" viewBox="0 0 196 74" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="f${i}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".36"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path d="${d} L${x} 74 H2Z" fill="url(#f${i})"/><path d="${d}" stroke="${color}" fill="none" stroke-linejoin="round" stroke-width="1.9" vector-effect="non-scaling-stroke"/><circle cx="${x}" cy="${y}" r="7.5" fill="${color}" opacity=".15"/><circle cx="${x}" cy="${y}" r="3.6" fill="${color}"/></svg></div>`;
    })
    .join('');
}
function jobs() {
  const q = $('query').value.toLowerCase();
  const list = catalog.filter(
    (j) =>
      (filter === 'All' || (filter === 'Active' ? active(last(j)) : state(j) === filter)) &&
      (j.name + ' ' + j.host + ' ' + j.id).toLowerCase().includes(q),
  );
  const key = list.map((j) => j.id + state(j)).join() + current.id;
  if (listKey === key) return;
  listKey = key;
  const focused = document.activeElement?.dataset?.job;
  $('count').textContent = list.length;
  $('joblist').innerHTML =
    list
      .map(
        (j) =>
          `<button class="job" data-job="${j.id}" aria-pressed="${current === j}"><span class="tile" style="--c:${j.color}">${icon(j.glyph, 21)}</span><span class="jmeta"><span class="jobname">${j.name}</span><span class="host">${j.id === 'snapshot' ? 'MULTI-SOURCE' : j.host}</span></span>${statusLabel(state(j))}</button>`,
      )
      .join('') || '<p class="empty">No matching jobs</p>';
  if (focused)
    all('.job')
      .find((b) => b.dataset.job === focused)
      ?.focus({ preventScroll: true });
  if (innerWidth <= 800) {
    const el = all('.job').find((b) => b.dataset.job === current.id);
    if (el) $('joblist').scrollLeft = el.offsetLeft - $('joblist').offsetLeft - 10;
  }
}
function choose(j) {
  current = j;
  page = 0;
  picked = null;
  $('status').value = 'All';
  $('hooktype').value = active(last(j)) ? 'stop' : 'start';
  if (!all('.job').some((b) => b.dataset.job === j.id)) {
    $('query').value = '';
    filter = 'All';
    jobFilters();
  }
  refresh();
}
function jobFilters() {
  $('filters').innerHTML = ['All', 'Active', 'Idle', 'Failed']
    .map((k) => `<button data-filter="${k}" aria-pressed="${k === filter}">${k}</button>`)
    .join('');
  jobs();
}
$('filters').onclick = (e) => {
  if (e.target.dataset.filter) {
    filter = e.target.dataset.filter;
    jobFilters();
  }
};
$('joblist').onclick = (e) => {
  const b = e.target.closest('.job');
  if (b) choose(Relay.find(b.dataset.job));
};
for (const [button, part] of [
  ['search', 'query'],
  ['filter', 'filters'],
])
  $(button).onclick = () => {
    $(part).hidden = !$(part).hidden;
    $(button).setAttribute('aria-expanded', !$(part).hidden);
    $('jobtools').hidden = $('filters').hidden && $('query').hidden;
    if (part === 'query') {
      if ($(part).hidden) $(part).value = '';
      else $(part).focus();
    } else if ($(part).hidden) filter = 'All';
    jobFilters();
  };
$('query').oninput = jobs;
function steps(j) {
  return j.id === 'snapshot'
    ? [
        ['radar', 'Discover', 'Find sources using the current inclusion policy.'],
        ['clock', 'Synchronize', 'Reserve one UTC window and check clock offsets.'],
        ['network', 'Capture', 'Collect every selected channel in parallel at its native interval.'],
        ['layers', 'Normalize', 'Preserve units, source IDs, timestamps and event detail.'],
        [
          'database',
          'Package',
          'Check completeness and prepare a portable dataset. Open Explorer to export DuckDB.',
        ],
      ]
    : [
        ['bolt', 'Trigger', j.cadence],
        ['hook', 'Webhook', 'Preview a request locally. No traffic leaves this console.'],
        ['dag', 'Dagu', 'Simulate workflow routing to ' + j.host + '.'],
        ['cmd', j.tool, j.description],
        ['result', 'Result', j.result],
      ];
}
function workflow() {
  const j = current,
    r = last(j),
    on = active(r),
    snap = !!r.capture,
    p = on && snap ? r.capture.p : params(j);
  const phase = on ? Relay.stage(r, Date.now()) : -1;
  const key = [j.id, r.id, state(j), phase, wall, JSON.stringify(p)].join('|');
  if (stepKey !== key) {
    stepKey = key;
    $('jobname').textContent = j.name;
    $('state').innerHTML = statusLabel(state(j));
    const meta = snap
      ? [
          ['clock', p.duration + ' seconds'],
          ['layers', (p.include?.length || Snapshot.discover().length) + ' sources'],
          ['dag', p.speed === 10 ? '10× replay' : 'On demand'],
        ]
      : [
          ['server', j.host],
          ['dag', 'Dagu'],
          ['clock', j.cadence],
        ];
    $('metadata').innerHTML = meta.map(([k, t]) => `<span>${icon(k, 16)}${t}</span>`).join('');
    $('start').disabled = on;
    $('stop').disabled = !on || r.status === 'Stopping';
    $('configure').disabled = on;
    const colors = ['#73ecaa', '#74b5ff', '#b59aff', '#4ed6c0', '#88b2ff'];
    $('pipeline').innerHTML = steps(j)
      .map(
        ([k, n], i) =>
          `<button data-step="${i}" class="step ${i < phase ? 'done' : i === phase ? 'current' : ''}" style="--c:${colors[i]}"><span class="node">${icon(k, 26)}</span>${n}</button>`,
      )
      .join('');
  }
  $('progress').hidden = !(on && snap);
  if (on && snap) {
    const c = r.capture,
      pr = Snapshot.progress(c, Date.now());
    const affected = c.sources.filter((s) => Snapshot.inspect(c, s, Date.now()).error).length;
    if (!$('track'))
      $('progress').innerHTML = '<div class="track"><b id="track"></b></div><button id="showlive"></button>';
    $('track').style.width = pr.percent + '%';
    $('showlive').innerHTML =
      `<span>${r.status === 'Stopping' ? 'Cancelling' : pr.label} · ${pr.percent}%</span><span>${affected ? affected + ' interrupted · ' : ''}Source status</span>`;
  }
}
$('progress').onclick = () => sourceDialog(last(current));
$('pipeline').onclick = (e) => {
  const b = e.target.closest('[data-step]');
  if (!b) return;
  const [glyph, title, info] = steps(current)[+b.dataset.step],
    r = last(current);
  if (r.capture && active(r)) return sourceDialog(r);
  modal(
    title,
    glyph,
    `<p>${info}</p><p>${current.name} · Simulation</p><button id="more" class="smallbutton">${r.capture ? 'View sources' : 'View execution log'}</button>`,
  );
  $('more').onclick = () => {
    if (r.capture) sourceDialog(r);
    else {
      $('dialog').close();
      showLog(r);
    }
  };
};
function sourceDialog(r) {
  modal('Capture status', 'scan', '<div id="live"></div>', 'live');
  view = r;
  renderLive(r);
}
function renderLive(r) {
  const c = r.capture,
    pr = Snapshot.progress(c, Date.now());
  $('live').innerHTML =
    `<p class="mono">${c.id}</p><p>${new Date(c.start).toISOString()}<br>${new Date(c.stop).toISOString()}<br>${active(r) ? pr.label : r.status} · ${pr.percent}% · ${c.p.speed}×</p>` +
    c.sources
      .map((s) => {
        const x = Snapshot.inspect(c, s, Date.now());
        return `<div class="sourceitem"><span>${esc(s.label)}<small>${x.error || esc(s.host)}</small></span><span class="${x.error ? 'error' : 'good'}">${x.state} · ${Math.floor(x.received / 1000)}s</span></div>`;
      })
      .join('');
}
function history() {
  const mode = $('status').value;
  const list = getRuns(current).filter((r) => mode === 'All' || r.status === mode);
  const size = innerHeight > 1000 && innerWidth > 800 ? 6 : innerHeight > 880 && innerWidth > 800 ? 5 : 4;
  page = Math.min(page, Math.max(0, Math.ceil(list.length / size) - 1));
  $('previous').disabled = page === 0;
  $('next').disabled = (page + 1) * size >= list.length;
  const rows = list.slice(page * size, (page + 1) * size);
  const key = zone + day(Date.now()) + rows.map((r) => r.id + r.status).join();
  if (historyKey !== key) {
    historyKey = key;
    $('rows').innerHTML =
      rows
        .map(
          (r) =>
            `<button data-run="${r.id}" class="tablerow" title="Inspect run #${r.id}"><span class="runid">#${r.id}</span>${badge(r.status)}<span class="trigger">${icon({ Manual: 'user', Schedule: 'clock', Terminal: 'terminal', Webhook: 'hook' }[r.trigger], 15)}${r.trigger}</span><span>${when(r.start)}</span><span class="elapsed" id="duration${r.id}">${elapsed((r.end ?? Date.now()) - r.start)}</span>${icon('right', 16)}</button>`,
        )
        .join('') || '<p class="empty">No runs with this status</p>';
  }
  for (const r of rows) if (active(r)) $('duration' + r.id).textContent = elapsed(Date.now() - r.start);
}
$('previous').onclick = () => {
  page--;
  history();
};
$('next').onclick = () => {
  page++;
  history();
};
$('status').onchange = () => {
  page = 0;
  history();
};
$('rows').onclick = (e) => {
  const id = e.target.closest('[data-run]')?.dataset.run;
  if (id) showLog(getRuns(current).find((r) => r.id === +id));
};
function refresh() {
  $('targetName').textContent = 'Target  /  ' + current.id;
  jobs();
  workflow();
  history();
  updatePane();
}
function dispatch(j, action, from) {
  if (wall && action !== 'info') return { ok: false, message: 'Exit display mode to run jobs.' };
  const response = sim.dispatch(j, action, from, Date.now(), last(j).id);
  if (response.run) {
    picked = null;
    $('status').value = 'All';
    page = 0;
    refresh();
  }
  return response;
}
function control(action, from = 'Manual') {
  const r = dispatch(current, action, from);
  if (r.run) {
    expand(false);
    tab('log');
    if (r.run.capture && action === 'start' && innerWidth < 801)
      $('jobname').scrollIntoView({ block: 'center' });
  }
  if (!r.run || action === 'info') notify(r.message);
}
$('start').onclick = () => control('start');
$('stop').onclick = () => control('stop');
$('testhook').onclick = () => control($('hooktype').value, 'Webhook');
$('hooktype').onchange = () => updatePane();
function configure() {
  const j = current,
    p = params(j),
    snap = j.id === 'snapshot',
    sources = Snapshot.discover();
  const input = (label, val, id) =>
    `<label class="setting">${label}<input id="${id}" type="number" required min="5" max="300" step="1" value="${val}"></label>`;
  modal(
    snap ? 'Configure snapshot' : j.name,
    'filter',
    `<form id="configform"><p>${j.description}</p>` +
      (snap
        ? input('Capture duration (seconds)', p.duration, 'seconds') +
          `<div class="setting">Simulation speed ${select(
            'speed',
            'Simulation speed',
            [
              [1, '1× real time'],
              [10, '10× accelerated'],
            ],
            p.speed,
          )}</div>
 <div class="setting"><span>Include every source<small>Discover new sources at start</small></span><input aria-label="Include every source" type="checkbox" id="every" ${p.include ? '' : 'checked'}></div>
 <div class="sourcegrid">${sources.map((s) => `<label><input type="checkbox" class="include" value="${s.id}" ${!p.include || p.include.includes(s.id) ? 'checked' : ''}>${esc(s.label)}</label>`).join('')}</div>
 <div class="setting">Simulate failure ${select('failure', 'Failure source', [['', 'None'], ...sources.map((s) => [s.id, s.label])], p.failure)}</div>
 <div class="setting" id="faultrow">Failure mode ${select(
   'fault',
   'Failure mode',
   [
     ['drop', 'Drop halfway'],
     ['offline', 'Unavailable'],
   ],
   p.fault,
 )}</div>`
        : input(
            j.hours === 0 ? 'Startup cycle (seconds)' : 'Simulated run time (seconds)',
            p.seconds,
            'seconds',
          )) +
      `<div class="error" id="configerror"></div><div class="row end"><button type="button" id="cancelconfig" class="smallbutton">Cancel</button><button class="button primary">Save settings</button></div></form>`,
  );
  if (snap) {
    const included = () => all('.include:checked').map((b) => b.value);
    const change = () => {
      for (const o of $('failure').options) o.disabled = !!o.value && !included().includes(o.value);
      if ($('failure').selectedOptions[0]?.disabled) $('failure').value = '';
      $('faultrow').hidden = !$('failure').value;
    };
    $('every').onchange = () => {
      all('.include').forEach((b) => (b.checked = $('every').checked));
      change();
    };
    all('.include').forEach(
      (b) =>
        (b.onchange = () => {
          $('every').checked = false;
          change();
        }),
    );
    $('failure').onchange = change;
    change();
  }
  $('cancelconfig').onclick = () => $('dialog').close();
  $('configform').onsubmit = (e) => {
    e.preventDefault();
    if (snap) {
      const config = {
        duration: +$('seconds').value,
        speed: +$('speed').value,
        include: $('every').checked ? null : all('.include:checked').map((b) => b.value),
        failure: $('failure').value,
        fault: $('fault').value,
      };
      try {
        Snapshot.setup(config, Date.now(), 'check');
      } catch (err) {
        $('configerror').textContent = err.message;
        return;
      }
      sim.parameters[j.id] = config;
    } else p.seconds = +$('seconds').value;
    $('dialog').close();
    refresh();
    notify('Simulation settings saved for ' + j.name);
  };
}
$('configure').onclick = configure;

let previousLog = '',
  commands = [],
  pos = 0;
function updatePane() {
  if (pane === 'webhook') {
    $('payload').textContent = JSON.stringify(sim.request(current, $('hooktype').value), null, 2);
    return;
  }
  if (pane !== 'log') return;
  const r = picked || last(current);
  const data = sim.archive.find((d) => d.id === r.dataset);
  const lines = sim.logs(r);
  const key = [r.id, r.status, lines.length, lines.at(-1).at, !!data, last(current).id, zone].join();
  if (previousLog === key) return;
  previousLog = key;
  $('logtitle').innerHTML =
    `${r.job.name} · #${r.id} · ${r.status} ${data ? '<button class="text" id="openData">Open in Explorer</button>' : ''}`;
  if (data) $('openData').onclick = () => navigate('explore', data);
  $('follow').hidden = !picked || picked === last(current);
  const div = $('lines'),
    bottom = div.scrollHeight - div.scrollTop - div.clientHeight < 40;
  div.innerHTML = lines
    .map(
      (l) =>
        `<div class="line"><time>${time(l.at)}.${stamp(l.at).slice(-3)}</time><span class="${l.kind}">${l.kind}</span><span>${esc(l.line)}</span></div>`,
    )
    .join('');
  if (bottom) div.scrollTop = div.scrollHeight;
}
function expand(on) {
  $('dock').classList.toggle('expanded', on);
  if (on) collapse(false);
  setIcon('expand', on ? 'shrink' : 'expand', on ? 'Restore panel' : 'Expand panel');
}
function collapse(on) {
  $('dock').classList.toggle('collapsed', on);
  if (on) expand(false);
  setIcon('collapse', on ? 'up' : 'down', on ? 'Show panel' : 'Collapse panel');
}
function tab(name) {
  if (wall && name !== 'log') return;
  pane = name;
  collapse(false);
  all('[data-tab]').forEach((b) => {
    const active = b.dataset.tab === pane;
    $(b.dataset.tab).hidden = !active;
    b.setAttribute('aria-pressed', active);
  });
  updatePane();
}
function showLog(r) {
  picked = r;
  tab('log');
  expand(true);
  $('lines').scrollTop = 0;
  $('lines').focus({ preventScroll: true });
}
$('follow').onclick = () => {
  picked = null;
  updatePane();
};
$('collapse').onclick = () => collapse(!$('dock').classList.contains('collapsed'));
$('expand').onclick = () => expand(!$('dock').classList.contains('expanded'));
all('[data-tab]').forEach(
  (b) =>
    (b.onclick = () => {
      tab(b.dataset.tab);
      if (pane === 'terminal') $('command').focus();
      if (pane === 'webhook') expand(true);
    }),
);
function logText() {
  return sim
    .logs(picked || last(current))
    .map((l) => new Date(l.at).toISOString() + ' ' + l.kind + ' ' + l.line)
    .join('\n');
}
$('download').onclick = () => save('Relay-' + (picked || last(current)).id + '.log', logText());
$('copy').onclick = async () => {
  const value =
    pane === 'terminal' ? $('termout').innerText : pane === 'log' ? logText() : $('payload').textContent;
  try {
    await navigator.clipboard.writeText(value);
    notify('Copied to clipboard');
  } catch {
    modal('Copy text', 'copy', '<pre style="white-space:pre-wrap;user-select:all">' + esc(value) + '</pre>');
  }
};
document.addEventListener('keydown', (e) => {
  if ($('dialog').open) return;
  if (e.key === 'Escape') expand(false);
  if (e.key === '/' && !wall && !$('work').hidden && !['INPUT', 'SELECT'].includes(e.target.tagName)) {
    e.preventDefault();
    tab('terminal');
    $('command').focus();
  }
});
function write(t, cls = '') {
  const box = $('termout'),
    line = document.createElement('div');
  line.textContent = t;
  line.className = cls;
  box.append(line);
  if (box.children.length > 100) box.firstChild.remove();
  box.scrollTop = box.scrollHeight;
}
function runCommand(value) {
  const raw = value.trim();
  if (!raw || wall) return;
  commands.push(raw);
  if (commands.length > 100) commands.shift();
  pos = commands.length;
  const [verb, ...args] = raw
    .toLowerCase()
    .replace(/^get info\b/i, 'info')
    .split(/\s+/);
  const j = args.length ? Relay.find(args.join(' ')) : current;
  write('styx ❯ ' + raw, 'orange');
  if (verb === 'providers') return navigate('providersNav');
  if (verb === 'commands') return openCommands();
  if (verb === 'monitor') return navigate('monitorNav');
  if (verb === 'clear') {
    $('termout').replaceChildren();
    return;
  }
  if (verb === 'help') {
    expand(true);
    return write(
      'commands  ·  providers  ·  jobs  ·  monitor  ·  sources  ·  connect  ·  explore  ·  clear\nuse <job>  ·  status [job]  ·  get info [job]  ·  configure [job]\nstart [job]  ·  stop [job]  ·  logs [job]  ·  history [job]  ·  preview [job]\nOmit the job to use the selection. Only simulated commands are available.',
    );
  }
  if (verb === 'jobs') {
    expand(true);
    return write(catalog.map((j) => j.id.padEnd(14) + state(j).padEnd(12) + j.name).join('\n'));
  }
  if (verb === 'sources') {
    expand(true);
    return write(
      Snapshot.discover()
        .map((s) => s.id.padEnd(14) + s.host.padEnd(17) + s.label)
        .join('\n'),
    );
  }
  if (verb === 'bears' || raw.toLowerCase() === 'da bears') return write('Da Bears. 🐻', 'orange');
  if (verb === 'connect') return navigate('sourcesNav');
  if (verb === 'explore') return navigate('explore');
  if (
    !j ||
    !['run', 'start', 'stop', 'logs', 'history', 'use', 'info', 'status', 'preview', 'configure'].includes(verb)
  )
    return write('Unknown command or job. Try help or jobs.', 'error');
  if (j !== current) choose(j);
  if (verb === 'configure')
    return active(last(j)) ? write('Stop the active run before editing settings.') : configure();
  if (verb === 'logs') return showLog(last(j));
  if (verb === 'preview') {
    tab('webhook');
    expand(true);
    return;
  }
  if (verb === 'history') {
    expand(true);
    return write(
      getRuns(j)
        .slice(0, 10)
        .map((r) => '#' + r.id + '   ' + r.status.padEnd(10) + when(r.start) + '   ' + r.trigger)
        .join('\n'),
    );
  }
  if (['use', 'status', 'info'].includes(verb)) {
    const r = last(j);
    let message = dispatch(j, 'info', 'Terminal').message;
    if (r.capture && active(r))
      message +=
        '\n' +
        Snapshot.progress(r.capture, Date.now()).label +
        ' · ' +
        Snapshot.progress(r.capture, Date.now()).percent +
        '%';
    return write(message);
  }
  const result = dispatch(j, verb === 'run' ? 'start' : verb, 'Terminal');
  write(result.message, result.ok ? 'good' : 'error');
}
$('prompt').onsubmit = (e) => {
  e.preventDefault();
  const v = $('command').value;
  $('command').value = '';
  runCommand(v);
};
$('command').onkeydown = (e) => {
  if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  pos = Math.max(0, Math.min(commands.length, pos + (e.key === 'ArrowUp' ? -1 : 1)));
  e.target.value = commands[pos] || '';
};
function display(readonly) {
  wall = readonly;
  expand(false);
  document.querySelector('.controls').hidden = readonly;
  document.querySelector('.readonly').hidden = !readonly;
  $('wallExit').hidden = !readonly;
  $('terminalTab').hidden = readonly;
  $('webhookTab').hidden = readonly;
  document.body.classList.toggle('wall', wall);
  picked = null;
  tab(wall ? 'log' : 'terminal');
  refresh();
}
$('wallExit').onclick = () => display(false);
$('settings').onclick = () => {
  modal(
    'Display settings',
    'settings',
    `<label class="setting"><span>Read-only display<small>Hide job controls and the terminal</small></span><input type="checkbox" id="display" ${wall ? 'checked' : ''}></label>
 <div class="setting">Clock ${select(
   'tz',
   'Clock time zone',
   [
     [CONFIG.zone, 'Eastern'],
     ['UTC', 'UTC'],
     ['local', 'Device time'],
   ],
   zone,
 )}</div>
 <label class="setting"><span>Run simulated schedules<small>While this page is open</small></span><input id="sched" type="checkbox" ${sim.schedules ? 'checked' : ''}></label>
 <hr><p>Session history resets on reload. Export snapshots from Explorer to keep a copy.</p><div class="row end"><button id="apply" class="button primary">Apply</button></div>`,
  );
  $('apply').onclick = () => {
    zone = $('tz').value === 'local' ? Intl.DateTimeFormat().resolvedOptions().timeZone : $('tz').value;
    sim.setSchedules($('sched').checked);
    clock();
    display($('display').checked);
    $('dialog').close();
  };
};
$('simulation').onclick = () => {
  modal(
    'Data and controls',
    'layers',
    '<p>Use Monitor for live readings or saved windows. Workspace jobs, terminal commands, execution history and webhook previews are always simulated. Each card shows its own data source.</p><p>Sources can pair with a local reader for explicit, read-only Prometheus and Loki queries. Imports stay in this browser tab. No Dagu, Commander or Room sensor actions run here.</p><button class="button" id="seeSources">Open Sources</button> <button class="button primary" id="goMonitor">Monitor</button>',
  );
  $('goMonitor').onclick = () => {
    $('dialog').close();
    navigate('monitorNav');
  };
  $('seeSources').onclick = () => {
    $('dialog').close();
    navigate('sourcesNav');
  };
};
function modeBadge(name, live = false) {
  const b = $('simulation');
  b.innerHTML =
    icon(
      live
        ? 'radio'
        : ['Historical', 'Imported'].includes(name)
          ? 'history'
          : ['Disconnected', 'Unavailable', 'Offline'].includes(name)
            ? 'monitor'
            : 'flask',
      16,
    ) +
    '<span>' +
    esc(name) +
    '</span>';
  b.classList.toggle('paired', live);
  b.setAttribute('aria-label', name + ' · data and controls');
}
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    notify('Full screen unavailable here. Use your browser’s full screen control.');
  }
};
document.onfullscreenchange = () =>
  setIcon(
    'fullscreen',
    document.fullscreenElement ? 'small' : 'fullscreen',
    document.fullscreenElement ? 'Exit full screen' : 'Enter full screen',
  );
function navigate(id, data) {
  expand(false);
  $('workflowView').hidden=id!=='workflowsNav';
  $('workflowsNav').setAttribute('aria-pressed',id==='workflowsNav');
  const providersOpen=id==='providersNav';
  $('providersNav').setAttribute('aria-pressed',providersOpen);
  $('providerView').hidden=!providersOpen;
  if(providersOpen){
    const local=location.hostname==='127.0.0.1'&&location.port==='8787'&&!Sources.isolated;
    modeBadge('Simulation');
    $('providerMode').textContent=local?'Sample catalog below · Live registry opens separately':'Simulation · Live MCP requires the local reader';
    $('localRegistry').hidden=!local;
    mountProviderDemo($('providerHost'));
  }
  $('ops').setAttribute('aria-pressed', id === 'ops');
  $('monitorNav').setAttribute('aria-pressed', id === 'monitorNav');
  $('monitor').hidden = id !== 'monitorNav';
  $('explore').setAttribute('aria-pressed', id === 'explore');
  $('work').hidden = id !== 'ops';
  $('analysis').hidden = id !== 'explore';
  $('sourcesNav').setAttribute('aria-pressed', id === 'sourcesNav');
  $('sourcesPanel').hidden = id !== 'sourcesNav';
  if (id !== 'explore') {
    Explorer.stopReplay();
    Sources.pause();
  }
  Monitor.page(id);
  if (id === 'sourcesNav') Sources.refresh();
  if (id === 'explore') Explorer.show(data);
  else if (id === 'ops') refresh();
  window.scrollTo(0, 0);
}
$('providerDownload').onclick=()=>$('deploy').click();
$('providersNav').onclick=()=>navigate('providersNav');
$('ops').onclick = () => navigate('ops');
$('explore').onclick = () => {
  Sources.pause();
  navigate('explore', sim.archive.includes(Explorer.current()) ? Explorer.current() : undefined);
};
$('termout').innerHTML =
  '<span class="good">STYX 1.5.5-preview.1 · Simulator ready.</span> Type <b>help</b> for commands or <b>jobs</b> to list workflows.';
refresh();
demoMetrics();
clock();
setInterval(() => {
  if ($('work').hidden || !Monitor.demoJobs()) return;
  waves.forEach((w, i) => {
    w.shift();
    w.push(sample(cursor, i));
  });
  cursor++;
  demoMetrics();
}, 2400);
setInterval(clock, 1000);
setInterval(() => {
  const changes = sim.tick();
  changes.forEach((r) => {
    if ($('work').hidden && $('analysis').hidden) return;
    if (r.trigger === 'Terminal') write('#' + r.id + ' · ' + r.job.name + ' · ' + r.status);
    if (r.capture && !active(r)) {
      if (!$('analysis').hidden) Explorer.sync();
      notify('Snapshot #' + r.id + ' · ' + r.status + (r.dataset ? ' · Available in Explorer' : ''));
    }
  });
  if (!$('work').hidden) refresh();
  if (view?.capture && $('dialog').open) renderLive(view);
}, 320);

// Local command catalog. All actions use the existing simulated dispatcher.
function openCommands() {
  if (wall) return;
  const items = [
    ['get info','Inspect the selected job'],['configure','Edit parameters'],['status','Read current state'],
    ['logs','Open execution log'],['history','List recent runs'],['preview','Preview webhook'],
    ['start','Prepare a simulated start'],['stop','Prepare a simulated stop'],
    ...catalog.map(j=>['use '+j.id,j.name+' · '+j.host]),
    ['providers','Open MCP providers and journal'],['monitor','Open resource monitor'],['connect','Open Sources'],['explore','Explore snapshots']
  ];
  modal('Workspace commands','terminal','<input id="findAction" type="search" aria-label="Search commands and jobs" placeholder="Search commands, jobs or hosts" autocomplete="off"><p>Local simulator · '+esc(current.name)+' · No remote execution</p><div id="actionList"></div>');
  const input=$('findAction');
  input.oninput=()=>{
    const hits=items.filter(row=>row.join(' ').toLowerCase().includes(input.value.trim().toLowerCase()));
    $('actionList').innerHTML=hits.map(([cmd,label])=>'<button data-action="'+esc(cmd)+'"><code>'+esc(cmd)+'</code><span>'+esc(label)+'</span></button>').join('')||'<p>No matches</p>';
    all('#actionList button').forEach(b=>b.onclick=()=>{
      $('dialog').close();
      const cmd=b.dataset.action;
      tab('terminal');
      if (cmd==='start'||cmd==='stop') {
        $('command').value=cmd+' '+current.id;
        $('command').focus();
      } else runCommand(cmd);
    });
  };
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('actionList').querySelector('button')?.click()}};
  input.oninput();
  input.focus();
}
$('palette').onclick=openCommands;
all('[data-quick]').forEach(b=>b.onclick=()=>runCommand(b.dataset.quick));
$('openMonitor').onclick=()=>navigate('monitorNav');
$('hideStrip').onclick=()=>{
  const hide=!$('metrics').hidden;
  $('metrics').hidden=hide;
  $('hideStrip').textContent=hide?'Show readings':'Hide';
  $('hideStrip').setAttribute('aria-expanded',String(!hide));
};
