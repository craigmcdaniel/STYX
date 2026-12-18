'use strict';
const Sources = (() => {
  const demoOnly = new URLSearchParams(location.search).has('demo');
  const isolated = Boolean(window.packageBytes) || demoOnly;
  const reader = 'http://127.0.0.1:8787';
  const allowed = !isolated && (location.origin === reader || location.protocol === 'https:');
  const datestr = (t) => new Date(t).toISOString().slice(0, 10);
  const id = 'sourcesNav';
  let key = '',
    inventory = null,
    inflight = null,
    timer = null,
    followPlan = null,
    lastRead = null,
    token = 0,
    following = false;
  const real = () => $('originMode').value === 'reader';
  $('sourcesPanel').innerHTML = `
 <div class="exhead"><h2>Sources</h2><button id="deploy" class="button">${icon('package', 17)}Deploy package</button></div>
 <div class="srcgrid">
 <section class="card srcbox">
 <div class="heading">${icon('clock')}<h2>Read a time window</h2></div>
 <div class="srcfields">
 <label>Data source${select(
   'originMode',
   'Data source',
   [
     ['demo', 'Synthetic demo'],
     ['reader', 'Local reader'],
   ],
   'demo',
 )}</label>
 <label>Window${select(
   'winKind',
   'Window',
   [
     ['minute', 'Latest complete minute'],
     ['ago', 'Earlier minute'],
     ['last24', 'Last 24 hours'],
     ['date', 'Calendar day'],
   ],
   'minute',
 )}</label>
 <label id="chooseAgo" hidden>Minutes back<input type="number" id="ago" min="1" max="1439" value="15"></label>
 <label id="chooseDay" hidden>Completed date<input type="date" id="windowDate" max="${datestr(Date.now() - 86400000)}" value="${datestr(Date.now() - 86400000)}"></label>
 <label class="span2">Include${select(
   'readGroup',
   'Source group',
   [
     ['all', 'Metrics and events'],
     ['quiet', 'Metrics and events without MQTT'],
     ['metrics', 'Metrics only'],
     ['events', 'Events only'],
   ],
   'all',
 )}</label>
 </div>
 <p id="notice"></p>
 <div class="srcactions"><button class="button primary" id="openWindow">Open snapshot</button><button class="button" id="followWindow">${icon('refresh', 16)}Follow minutes</button><button class="button stop" id="cancelRead" hidden>Cancel</button></div>
 <div id="sourceMsg" role="status"></div>
 </section>
 <section class="card srcbox">
 <div class="heading">${icon('radio')}<h2>Local reader</h2><span id="pairedState"></span></div>
 <p>Read Prometheus samples and Loki event metadata from your computer. Job actions stay simulated.</p>
 <div id="pairIntro"><code id="launchLine"></code><p id="pairNote"></p>
 <div class="srcactions" id="keyRow"><input type="password" id="pairInput" placeholder="Temporary pairing key" aria-label="Temporary pairing key" maxlength="48" autocomplete="off" spellcheck="false">
 <button class="button" id="pair">Pair reader</button></div></div>
 <div id="inventory"></div><button class="smallbutton primary" id="startMonitor" hidden>Start live monitor</button> <button class="smallbutton" id="disconnect" hidden>Disconnect</button>
 </section>
 </div>
 <div class="card saved"><div class="panelbar"><div class="heading">${icon('history')}<h2>Session snapshots</h2></div><button class="smallbutton" id="browseFile">${icon('upload', 16)}Import JSON</button></div>
 <div id="savedRows"></div></div><p class="footnote">Export copies you want to keep. This tab retains the latest ${CONFIG.keep} snapshots until reload.</p>`;
  $('launchLine').textContent =
    'node relay.cjs --host demo-b' + (location.protocol === 'https:' ? ' --site ' + location.origin : '');
  $('pairNote').textContent = allowed
    ? 'Install dependencies with npm ci --ignore-scripts in the kit first. Use Node.js 22+. The key stays in this tab and expires after eight hours. Pairing reads source health.'
    : 'Start the extracted package with Node.js 22+. Open the loopback link printed in its terminal to pair. You can import a saved JSON file here without a connection.';
  $('keyRow').hidden = !allowed;
  if (demoOnly) {
    $('originMode').querySelector('[value=reader]').disabled = true;
    $('launchLine').hidden = true;
    $('pairNote').textContent = 'Demo only. Pairing and observed imports are disabled in this tab.';
  }
  if (!allowed && !demoOnly) $('originMode').querySelector('[value=reader]').disabled = true;
  const msg = (t) => {
    $('sourceMsg').textContent = t;
  };
  function refresh() {
    const wide = ['date', 'last24'].includes($('winKind').value);
    $('chooseDay').hidden = $('winKind').value !== 'date';
    $('chooseAgo').hidden = $('winKind').value !== 'ago';
    $('followWindow').hidden = $('winKind').value !== 'minute';
    $('notice').textContent = real()
      ? !key
        ? 'Pair a reader first or switch to the synthetic demo.'
        : wide
          ? 'Native metrics and per-minute Loki totals. Calendar days use ' +
            inventory.zone +
            '. A day can take longer to read.'
          : 'Native sample times and masked event metadata. Follow checks once per minute until paused.'
      : wide
        ? 'Synthetic day in UTC. Zoom in or play back the selected window.'
        : 'Synthetic samples and events. Follow opens a new completed window every minute.';
    $('pairedState').textContent = key ? 'Paired' : 'Disconnected';
    $('pairedState').className = key ? 'good' : 'subtle';
    $('pairIntro').hidden = !!key;
    $('disconnect').hidden = !key;
    $('startMonitor').hidden = !key;
    $('startMonitor').disabled = !!inflight;
    $('cancelRead').hidden = !inflight;
    for (const x of ['pair', 'winKind', 'originMode', 'readGroup', 'windowDate', 'ago', 'pairInput'])
      $(x).disabled = !!inflight;
    $('openWindow').disabled = $('followWindow').disabled = !!inflight || (real() && !key);
    $('savedRows').innerHTML = sim.archive
      .map(
        (d, i) =>
          `<button class="snaprow" data-saved="${i}"><span>${new Date(d.start).toISOString().slice(0, 19).replace('T', ' ')} UTC</span><span class="${d.synthetic ? 'demoTag' : 'good'}">${d.synthetic ? 'Synthetic' : 'Observed'}</span><span>${elapsed(d.end - d.start)}</span><span>${d.records.length.toLocaleString()} records</span><span>${esc(d.status)} ${icon('right', 14)}</span></button>`,
      )
      .join('');
    all('[data-saved]').forEach(
      (b) =>
        (b.onclick = () => {
          pause();
          navigate('explore', sim.archive[+b.dataset.saved]);
        }),
    );
    if (!$('sourcesPanel').hidden) modeBadge(key ? 'Paired' : demoOnly ? 'Demo' : 'Offline', !!key);
  }
  function pause() {
    clearTimeout(timer);
    timer = null;
    following = false;
    token++;
    inflight?.abort();
    inflight = null;
    if ($('watchState')) $('watchState').textContent = 'Paused';
    if ($('toggleWatch')) $('toggleWatch').textContent = 'Resume';
    refresh();
  }
  async function get(path, secret) {
    if (!allowed || !secret) throw Error('Open the reader on loopback to pair.');
    const c = (inflight = new AbortController());
    refresh();
    const limit = setTimeout(() => c.abort(), 35000);
    try {
      const res = await fetch(reader + '/relay/' + path, {
        signal: c.signal,
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: { Authorization: 'Bearer ' + secret },
      });
      const body = await res.json();
      if (res.status === 401 && key === secret && path !== 'status') {
        key = '';
        inventory = null;
        $('inventory').innerHTML = '';
        $('pairInput').value = '';
        throw Error('Session expired. Restart the reader and pair again from Sources.');
      }
      if (!res.ok) throw Error(body.error || 'Reader unavailable');
      return body;
    } catch (e) {
      throw Error(
        e.name === 'AbortError'
          ? 'Read stopped or timed out.'
          : e instanceof TypeError
            ? 'No reader response. Open the loopback link in the reader terminal and pair there.'
            : e.message,
      );
    } finally {
      clearTimeout(limit);
      if (inflight === c) inflight = null;
    }
  }
  $('pair').onclick = async () => {
    const secret = $('pairInput').value.trim();
    $('pairInput').value = '';
    if (!/^[a-f0-9]{48}$/.test(secret)) return msg('Paste the 48-character key from the local reader.');
    const seq = ++token;
    msg('Checking configured sources…');
    try {
      const info = await get('status', secret);
      if (seq !== token) return;
      if (!Array.isArray(info.prometheus) || !Array.isArray(info.loki) || !Array.isArray(info.errors))
        throw Error('Unexpected reader response');
      inventory = info;
      key = secret;
      $('originMode').value = 'reader';
      $('inventory').innerHTML =
        `<p>Prometheus · ${info.prometheus.filter((s) => s.state === 'up').length} of ${info.prometheus.length} configured jobs up<br>Loki · ${info.loki.length} matching log jobs</p><details><summary>Source health</summary>${info.prometheus.map((s) => `<div class="sourceitem">${esc(s.job)}<span>${esc(s.state)}</span></div>`).join('')}<p>${esc(info.loki.join(' · '))}</p></details><p class="WARN">${esc(info.errors.filter(Boolean).join(' · '))}</p>`;
      msg('Paired. Start the live monitor or open a snapshot.');
    } catch (e) {
      if (seq === token) msg(e.message);
    } finally {
      refresh();
    }
  };
  $('startMonitor').onclick = () => Monitor.start();
  $('disconnect').onclick = () => {
    Monitor.disconnect();
    key = '';
    inventory = null;
    followPlan = null;
    lastRead = null;
    $('inventory').innerHTML = '';
    $('originMode').value = 'demo';
    pause();
    msg('Disconnected. Loaded snapshots remain available until reload.');
  };
  $('cancelRead').onclick = () => {
    pause();
    msg('Read cancelled.');
  };
  $('sourcesNav').onclick = () => navigate(id);
  $('browseFile').onclick = () => {
    pause();
    navigate('explore');
    $('import').click();
  };
  for (const k of ['winKind', 'originMode', 'readGroup'])
    $(k).onchange = () => {
      msg('');
      refresh();
    };
  function watchUI(d) {
    const b = $('toggleWatch');
    b.hidden = !followPlan || lastRead !== d;
    $('watchState').hidden = b.hidden;
    if (b.hidden) return;
    $('watchState').textContent = following ? 'Following · 1 min' : 'Paused';
    b.textContent = following ? 'Pause' : 'Resume';
    b.onclick = () => {
      if (following) pause();
      else read(true, true);
    };
  }
  async function read(watch, again = false) {
    const seq = ++token;
    clearTimeout(timer);
    try {
      const { kind, date, ago, group, paired } = again
        ? followPlan
        : {
            kind: $('winKind').value,
            date: $('windowDate').value,
            ago: +$('ago').value,
            group: $('readGroup').value,
            paired: real(),
          };
      const p = Windows.plan(kind, date, ago, group);
      if (watch && p.wide) throw Error('Follow supports minute windows.');
      if (!again) followPlan = watch ? { kind, date, ago, group, paired } : null;
      following = watch;
      if (again && $('watchState')) $('watchState').textContent = 'Refreshing…';
      msg('Opening window…');
      const d = paired ? Observations.validate(await get(p.path, key)) : Windows.demo(p.end, p.wide, p.group);
      if (seq !== token) return;
      if (paired && ((d.window === 'day') !== p.wide || d.group !== group))
        throw Error('Reader returned a different window.');
      const same = again && lastRead?.end === d.end;
      const collision = sim.archive.find((x) => x.id === d.id);
      if (collision && JSON.stringify(collision) !== JSON.stringify(d))
        throw Error('Snapshot ID already in use. Export and reload before trying again.');
      lastRead = same ? lastRead : sim.remember(d);
      msg('');
      if (!again) navigate('explore', lastRead);
      else if (!same) Explorer.show(lastRead, true);
      else watchUI(lastRead);
      if (watch) timer = setTimeout(() => read(true, true), 60000 - ((Date.now() + 55000) % 60000));
    } catch (e) {
      if (seq !== token) return;
      pause();
      msg(e.message);
      notify(e.message);
    } finally {
      refresh();
    }
  }
  $('openWindow').onclick = () => read(false);
  $('followWindow').onclick = () => read(true);
  $('deploy').onclick = () => {
    modal(
      'Deploy STYX',
      'package',
      `<p>STYX 1.5.5-preview.1 · Portable source, static app, local reader, Docker configuration, test fixtures and documentation.</p>
   ${window.packageBytes ? '<button class="button primary" id="saveKit">Download ZIP</button>' : document.querySelector('meta[name=release]') ? '<a class="button primary releaseLink" href="./STYX-Workbench-1.5.5-preview.1.zip" download>Download ZIP</a>' : '<p>This is the unpacked application. Run <code>python tools/package.py</code> at its root to rebuild both downloads.</p>'}
   <hr><p>On DEMO-A, extract the ZIP, run <code>npm ci --ignore-scripts</code> in its folder, then open <code>Start-Relay.cmd</code> with Node.js 22+ installed. Pair in the local browser tab using the temporary key printed in the terminal.</p>
   <p>For real MCP management, use Providers on the local reader. For hosted telemetry only, use the command under Sources to authorize this origin. If the browser blocks loopback, use the local UI.</p><p>The reader starts on loopback. It queries configured sources only on request. Use Ctrl+C to stop it.</p>`,
    );
    if ($('saveKit'))
      $('saveKit').onclick = () => save('STYX-Workbench-1.5.5-preview.1.zip', window.packageBytes(), 'application/zip');
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && following) pause();
  });
  window.addEventListener('pagehide', () => {
    pause();
    key = '';
    Monitor.disconnect();
    inventory = null;
    $('inventory').innerHTML = '';
    $('originMode').value = 'demo';
    refresh();
  });
  if (!isolated && location.origin === reader) {
    const link = document.createElement('a');
    link.href = './providers/index.html';
    link.className = 'button';
    link.textContent = 'STYX providers';
    $('deploy').before(link);
  }
  refresh();
  return {
    pause,
    refresh,
    watchUI,
    following: () => following,
    paired: () => !!key,
    resources: () => get('resources', key),
    isolated,
    allowed,
    demoOnly,
  };
})();
