'use strict';
const Explorer = (() => {
  const colors = ['#50dbaf', '#73b6ff', '#73ecaa', '#b597ff', '#f4ce73', '#f091d7', '#73dfea', '#a5db77'];
  let data,
    fields,
    chosen,
    rows,
    start,
    end,
    point,
    page = 0,
    cache,
    loading = false;
  const isEvent = (m) => (m.mode ? m.mode === 'event' : !m.ms);
  const kind = (d) => (d.synthetic ? 'Synthetic' : d.imported ? 'Imported observation' : 'Observed');
  const precise = (r) =>
    r[6] && r[4] === 'observed' && r[5] ? stamp(r[0]).slice(0, 9) + r[6].slice(-9) : stamp(r[0]);
  let replay = null;
  function stopReplay() {
    clearInterval(replay);
    replay = null;
    if ($('playback')) $('playback').textContent = 'Replay';
  }
  const index = (r) => r[1] + '.' + r[2];
  const read = (k) => fields.get(k);
  const duration = () => data.end - data.start;
  const utc = (ms) => new Date(ms).toISOString().slice(11, 19);
  const count = (n) => n.toLocaleString('en-US');
  function sync() {
    $('snapshots').innerHTML = opts(
      sim.archive.map((d) => [
        d.id,
        new Date(d.start).toISOString().slice(5, 19).replace('T', ' ') +
          ' · ' +
          kind(d) +
          ' · ' +
          (d.end - d.start >= 82800000 ? 'Day' : d.status),
      ]),
      data.id,
    );
    if (!sim.archive.includes(data)) {
      Sources.pause();
      show(sim.archive[0]);
    }
  }
  function show(next, keep = false) {
    stopReplay();
    const old = keep ? chosen : undefined;
    const d = next || sim.archive[0];
    data = d;
    modeBadge(d.synthetic ? 'Simulation' : d.imported ? 'Imported' : 'Observed', !d.synthetic);
    start = 0;
    end = duration();
    point = null;
    page = 0;
    cache = null;
    fields = new Map();
    chosen = [];
    for (const s of d.sources) for (const m of s.metrics) fields.set(s.id + '.' + m.key, { s, m, points: [] });
    for (const r of d.records) read(index(r)).points.push(r);
    for (const k of ['prom.gpu', 'demo-a-net.throughput', 'appliance-1.power', 'message-broker.message'])
      if (fields.has(k)) chosen.push(k);
    if (!d.synthetic) {
      const options = [...fields.keys()].filter((k) => read(k).points.length);
      for (const unit of ['W', '°C', 'fps', 'event', 'events/min']) {
        const key =
          options.find((k) => read(k).m.unit === unit && read(k).s.host === 'message-broker-payload') ||
          options.find((k) => read(k).m.unit === unit);
        if (key) chosen.push(key);
      }
      if (!chosen.length) chosen = options.slice(0, 4);
    }
    if (chosen.length === 0) chosen = [...fields.keys()].slice(0, 4);
    if (old) chosen = old.filter((k) => fields.has(k));
    const missing = d.sources.reduce(
      (t, s) => t + (s.expected == null ? 0 : Math.max(0, s.expected - s.count)),
      0,
    );
    const hosts = [...new Set(d.sources.map((s) => s.host))];
    $('analysis').innerHTML = `
  <div class="exhead"><div class="row"><h2>Snapshot explorer</h2>${select('snapshots', 'Choose snapshot', [], '')}</div>
    <div class="row"><button id="import" class="button">${icon('upload', 18)}Import</button><input id="file" type="file" hidden accept=".json,application/json">
    <button id="export" class="button primary">${icon('download', 18)}Export</button></div>
  </div>
  <div class="summary"><span class="${!['Partial', 'Cancelled'].includes(d.status) ? 'good' : 'WARN'}">${d.status}</span><span>${elapsed(duration())} window</span>
  <span>${count(d.records.length)} records</span><span>${fields.size} fields</span><button class="text" id="quality">${d.sources.length} sources · ${d.synthetic ? missing + ' missing samples' : d.sources.filter((s) => s.error).length + ' flagged'}</button><span class="subtle">${kind(d)} · UTC</span></div>
  <div class="timebar"><span class="mono" id="utcSpan"></span><span class="good" id="watchState"></span><button id="toggleWatch" class="smallbutton" hidden>Pause</button><button id="playback" class="smallbutton">Replay</button><button id="toDashboard" class="smallbutton">Show on monitor</button><button id="newRead" class="smallbutton">${icon('clock', 15)}Time window</button></div>
  <div class="exgrid">
    <aside class="card catalog">
     <div class="panelbar"><div class="heading">${icon('layers')}<h2>Metric catalog</h2></div><button class="text" id="clear">Clear</button></div>
     <div class="fieldtools">
      <input type="search" id="metricsearch" aria-label="Search metrics" placeholder="Search metrics or devices">
      ${select('host', 'Host or device', [['', 'All hosts'], ...hosts.map((h) => [h, h])], '')}
      ${select('source', 'Source or sensor', [['', 'All sources'], ...d.sources.map((s) => [s.id, s.label])], '')}
     </div><div id="choices"></div>
    </aside>
    <div class="visuals">
     <section class="card charts">
      <div class="panelbar"><div class="heading">${icon('chart')}<h2>Timeline</h2><span id="viewtime" class="mono"></span></div>
       <div class="row"><button class="smallbutton" id="zoom">Zoom in</button><button class="smallbutton" id="reset">Reset</button></div>
      </div>
      <div id="chartstack" tabindex="0" aria-label="Shared cursor. Use left and right keys or drag to zoom."></div>
      <div id="axis"></div>
      <div class="rangeline"><span id="starttext"></span><input id="from" aria-label="Range start" type="range" min="0" max="${end}" step="100" value="0"><input id="to" aria-label="Range end" type="range" min="0" max="${end}" step="100" value="${end}"><span id="endtext"></span></div>
      <div class="hint">Drag to zoom or tap to pin the shared cursor. Dots mark observed samples. Gaps stay empty.</div>
     </section>
     <section class="card" id="eventBox">
       <div class="panelbar"><div class="heading">${icon('radio')}<h2>Event groups</h2><small id="eventsTotal"></small></div>${select('bins', 'UTC bucket size', [], '')}</div>
       <div class="hint" id="eventNote"></div><div id="eventGrid"></div>
     </section>
     <section class="card raw">
       <div class="panelbar"><div class="heading">${icon('list')}<h2>Raw records</h2><span id="rcount"></span></div>
       <div class="row"><button id="querydb" class="smallbutton">DuckDB</button><button id="compare" class="smallbutton">Correlation</button><button id="csv" class="smallbutton">${icon('download', 15)}CSV</button></div></div>
       <div id="rawdata"></div>
       <div class="row rawfooter"><span id="rangeinfo"></span><div class="pages"><button class="tool" aria-label="Previous records" id="backraw">${icon('left')}</button><button class="tool" aria-label="Next records" id="nextraw">${icon('right')}</button></div></div>
     </section>
    </div>
  </div>`;
    sync();
    Sources.watchUI(d);
    $('analysis').onpointerdown = (e) => {
      if (e.target.closest('#toggleWatch')) return;
      if (Sources.following()) Sources.pause();
      if (!e.target.closest('#playback')) stopReplay();
    };
    $('analysis').onkeydown = (e) => {
      if (!e.target.closest('#toggleWatch') && Sources.following()) Sources.pause();
    };
    $('toDashboard').onclick = () =>
      Monitor.history(
        d,
        data.start + start,
        data.start + (pinned && point != null ? Math.min(end, point + 1) : end),
      );
    $('newRead').onclick = () => navigate('sourcesNav');
    $('playback').onclick = () => {
      if (replay) {
        stopReplay();
        return;
      }
      Sources.pause();
      const width = end - start < duration() ? end - start : Math.max(1000, Math.floor(duration() / 12));
      if (end === duration()) range(0, width);
      $('playback').textContent = 'Pause replay';
      replay = setInterval(() => {
        const right = Math.min(duration(), end + Math.max(250, Math.floor(width / 4)));
        range(right - width, right);
        if (right >= duration()) stopReplay();
      }, 800);
    };
    $('snapshots').onchange = (e) => show(sim.archive.find((s) => s.id === e.target.value));
    $('metricsearch').oninput = catalogView;
    $('host').onchange = () => {
      $('source').value = '';
      for (const o of $('source').options)
        o.disabled =
          !!o.value && !!$('host').value && d.sources.find((s) => s.id === o.value).host !== $('host').value;
      catalogView();
    };
    $('source').onchange = catalogView;
    $('clear').onclick = () => {
      chosen = [];
      catalogView();
      redraw();
    };
    $('choices').onchange = (e) => {
      const k = e.target.value;
      if (e.target.checked) {
        if (chosen.length >= 8) {
          e.target.checked = false;
          notify('Overlay up to eight fields at once. Clear one to compare another.');
          return;
        }
        chosen.push(k);
      } else chosen = chosen.filter((x) => x !== k);
      redraw();
    };
    $('quality').onclick = () =>
      modal(
        'Source quality',
        'layers',
        `<p class="mono">${esc(d.id)}</p><p>${new Date(d.start).toISOString()}<br>${new Date(d.end).toISOString()}</p>
  <p>${d.synthetic ? 'Counts include periodic observations only. Clock offsets are simulated.' : 'Source counts include returned rows. Expected sample counts use current scrape settings. Clock offsets are unknown. Day log values are minute totals. Gaps may reflect source availability or retention.'}</p>` +
          d.sources
            .map(
              (s) =>
                `<div class="sourceitem"><span>${esc(s.label)}<small>${esc(s.backend || 'Simulator')} · ${esc(s.host)} · ${s.offset_ms == null ? 'Offset unknown' : s.offset_ms + ' ms'} · ${s.received / 1000}s</small><small>${esc(s.error)}</small></span><span class="${s.error || (s.expected != null && s.count < s.expected) ? 'WARN' : 'good'}">${s.state}${s.expected ? ' · ' + s.count + '/' + s.expected : !d.synthetic ? ' · ' + s.count + ' rows' : ''}</span></div>`,
            )
            .join(''),
      );
    $('import').onclick = () => $('file').click();
    $('file').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        if (f.size > 24000000) throw Error('Choose a Relay JSON file under 24 MB.');
        const d = Snapshot.validate(JSON.parse(await f.text()));
        if (Sources.demoOnly && !d.synthetic) throw Error('Demo mode accepts synthetic JSON only.');
        if (!d.synthetic) Object.defineProperty(d, 'imported', { value: true, enumerable: false });
        const known = sim.archive.find((x) => x.id === d.id);
        if (known && JSON.stringify(known) !== JSON.stringify(d))
          throw Error('Another snapshot already uses this ID.');
        show(sim.remember(d));
        notify(known ? 'Snapshot already loaded' : 'Imported ' + kind(d).toLowerCase() + ' snapshot');
      } catch (err) {
        notify(
          err instanceof SyntaxError ? 'Import a Relay JSON export. DuckDB files open in DuckDB.' : err.message,
        );
      }
      e.target.value = '';
    };
    $('export').onclick = exportModal;
    $('csv').onclick = csv;
    $('compare').onclick = compare;
    $('querydb').onclick = queryDb;
    $('from').oninput = (e) => range(Math.min(+e.target.value, end - 500), end);
    $('to').oninput = (e) => range(start, Math.max(+e.target.value, start + 500));
    $('reset').onclick = () => range(0, duration());
    $('zoom').onclick = () => {
      const mid = point != null ? point : (start + end) / 2,
        w = Math.max(500, Math.round((end - start) / 2)),
        l = Math.max(0, Math.min(duration() - w, Math.round(mid - w / 2)));
      range(l, l + w);
    };
    $('nextraw').onclick = () => {
      page++;
      raw();
    };
    $('backraw').onclick = () => {
      page--;
      raw();
    };
    bindCursor();
    catalogView();
    redraw();
  }
  function catalogView() {
    const q = $('metricsearch').value.trim().toLowerCase(),
      host = $('host').value,
      source = $('source').value;
    let html = '',
      last = '';
    for (const [k, { s, m, points }] of fields) {
      if (
        (host && s.host !== host) ||
        (source && source !== s.id) ||
        !(k + ' ' + m.label + ' ' + (m.native || '') + ' ' + s.label + ' ' + s.host + ' ' + m.unit)
          .toLowerCase()
          .includes(q)
      )
        continue;
      if (last !== s.id) {
        html += `<h3>${esc(s.label)} <small>${esc(s.host)}</small></h3>`;
        last = s.id;
      }
      html += `<label class="field" title="${m.ms ? m.ms + ' ms' : isEvent(m) ? 'Event stream' : 'Unknown cadence'} · ${points.length} records"><input type="checkbox" value="${esc(k)}" ${chosen.includes(k) ? 'checked' : ''}><span>${esc(m.label)}</span><small class="${s.error || (m.expected != null && points.length < m.expected) ? 'WARN' : ''}">${s.error || (m.expected != null && points.length < m.expected) ? '! ' : ''}${esc(m.unit)}</small></label>`;
    }
    $('choices').innerHTML = html || '<p class="empty">No matching measurements</p>';
    $('clear').textContent = chosen.length ? 'Clear (' + chosen.length + ')' : 'Clear';
  }
  const inView = (r) => r[0] >= data.start + start && r[0] < data.start + end;
  const x = (t) => (100 * (t - start)) / (end - start);
  const snap = (t) => Math.max(start, Math.min(end - 1, Math.round(t)));
  let pinned = false;
  function range(a, b) {
    start = a;
    end = b;
    point = null;
    pinned = false;
    redraw();
  }
  function redraw() {
    page = 0;
    point = null;
    pinned = false;
    $('clear').textContent = chosen.length ? 'Clear (' + chosen.length + ')' : 'Clear';
    $('from').value = start;
    $('to').value = end;
    $('reset').disabled = start === 0 && end === duration();
    $('zoom').disabled = end - start <= 500;
    $('starttext').textContent = '+' + (start / 1000).toFixed(1) + 's';
    $('endtext').textContent = '+' + (end / 1000).toFixed(1) + 's';
    $('axis').innerHTML = Array.from(
      { length: 5 },
      (_, i) =>
        '<span>' +
        stamp(data.start + start + Math.round(((end - start) * i) / 4)).slice(0, end - start < 8000 ? 12 : 8) +
        '</span>',
    ).join('');
    $('utcSpan').textContent =
      new Date(data.start + start).toISOString().slice(0, 19).replace('T', ' ') +
      ' – ' +
      (new Date(data.start + end).toISOString().slice(0, 10) ===
      new Date(data.start + start).toISOString().slice(0, 10)
        ? utc(data.start + end)
        : new Date(data.start + end).toISOString().slice(0, 19).replace('T', ' ')) +
      ' UTC';
    eventMatrix(data, data.start + start, data.start + end, range);
    const groups = new Map();
    for (const k of chosen) {
      const { m } = read(k);
      if (!groups.has(m.unit)) groups.set(m.unit, []);
      groups.get(m.unit).push(k);
    }
    let html = '';
    for (const [unit, keys] of groups) {
      let min = Number.MAX_VALUE,
        max = -Number.MAX_VALUE;
      for (const k of keys)
        for (const r of read(k).points)
          if (inView(r)) {
            min = Math.min(min, r[3]);
            max = Math.max(max, r[3]);
          }
      const events = isEvent(read(keys[0]).m);
      if (unit === '%') {
        min = 0;
        max = 100;
      } else if (min === Number.MAX_VALUE) {
        min = 0;
        max = 1;
      } else if (min === max) {
        min -= 1;
        max += 1;
      }
      const labels = keys
        .map((k) => {
          const { s, m } = read(k);
          return `<button class="legend" style="--c:${colors[chosen.indexOf(k)]}" data-remove="${esc(k)}" title="Remove · ${esc(s.label)} · ${m.ms ? m.ms + ' ms' : isEvent(m) ? 'events' : 'unknown cadence'}">${esc(m.label)} <small>${esc(s.host)}</small><b id="val${chosen.indexOf(k)}"></b>${icon('x', 13)}</button>`;
        })
        .join('');
      const plot = keys
        .map((k) => {
          const { m, points, s } = read(k),
            c = colors[chosen.indexOf(k)];
          let line = '',
            dots = '',
            prev = null;
          for (const r of points) {
            if (!inView(r)) continue;
            const xx = (x(r[0] - data.start) * 10).toFixed(2),
              y = (58 - (52 * (r[3] - min)) / (max - min)).toFixed(2);
            if (!isEvent(m)) {
              line += (m.ms && prev != null && r[0] - prev === m.ms ? 'L' : 'M') + xx + ',' + y;
              prev = r[0];
              dots += `M${xx} ${y}h.01`;
            } else dots += `M${xx} 9v47`;
          }
          const lost =
            s.received < end
              ? `<rect x="${Math.max(0, x(s.received) * 10)}" width="${1000 - Math.max(0, x(s.received) * 10)}" height="64" fill="#50dc9118" stroke="none"/>`
              : '';
          return `<g stroke="${c}" fill="none">${lost}${line ? `<path d="${line}" stroke-width="1.65" vector-effect="non-scaling-stroke"/>` : ''}<path d="${dots}" stroke-linecap="round" stroke-width="${points.length > 1000 ? 1.8 : 3.5}" vector-effect="non-scaling-stroke"/></g>`;
        })
        .join('');
      html += `<div class="lane"><div class="legendrow">${labels}</div><div class="graphrow"><div class="yscale"><span>${events ? '' : +max.toFixed(2)}</span><b>${esc(unit)}</b><span>${events ? '' : +min.toFixed(2)}</span></div><div class="plot ${events ? 'events' : ''}"><svg viewBox="0 0 1000 64" preserveAspectRatio="none" aria-hidden="true">${plot}</svg><div class="cross" hidden></div></div></div></div>`;
    }
    $('viewtime').textContent = ((end - start) / 1000).toFixed(1) + 's';
    $('chartstack').innerHTML =
      html || '<p class="empty">Select a measurement in the catalog to plot it here.</p>';
    all('[data-remove]').forEach(
      (b) =>
        (b.onclick = () => {
          chosen = chosen.filter((k) => k !== b.dataset.remove);
          catalogView();
          redraw();
        }),
    );
    rows = data.records.filter((r) => chosen.includes(index(r)) && inView(r));
    $('rcount').textContent = count(rows.length);
    $('csv').disabled = !rows.length;
    raw();
  }
  function cursorAt(t) {
    point = t;
    $('viewtime').textContent =
      t == null ? ((end - start) / 1000).toFixed(1) + 's' : stamp(data.start + t) + ' UTC';
    all('.cross').forEach((el) => {
      el.hidden = t == null;
      el.style.left = x(t) + '%';
    });
    chosen.forEach((k, i) => {
      const { m, points } = read(k),
        r = points.find((r) => r[0] === data.start + t);
      $('val' + i).textContent = t == null ? '' : r ? (!isEvent(m) ? r[3] + ' ' + m.unit : 'Event') : '—';
    });
  }
  function bindCursor() {
    const stack = $('chartstack');
    let down;
    const coord = (e) => {
      const rect = stack.querySelector('.plot').getBoundingClientRect();
      return snap(start + ((end - start) * (e.clientX - rect.left)) / rect.width);
    };
    const nearest = (t) =>
      rows.length
        ? rows.reduce((a, b) =>
            Math.abs(a[0] - data.start - t) <= Math.abs(b[0] - data.start - t) ? a : b,
          )[0] - data.start
        : t;
    stack.onpointerdown = (e) => {
      if (!e.target.closest('.plot')) return;
      down = coord(e);
      stack.setPointerCapture(e.pointerId);
    };
    stack.onpointermove = (e) => {
      if (
        !stack.querySelector('.plot') ||
        (pinned && down == null) ||
        (!e.target.closest('.plot') && down == null)
      )
        return;
      cursorAt(nearest(coord(e)));
    };
    stack.onpointerup = (e) => {
      if (down == null) return;
      const t = coord(e);
      if (Math.abs(t - down) > Math.max(500, (end - start) * 0.035))
        range(Math.min(t, down), Math.max(t, down));
      else {
        const n = nearest(t);
        pinned = !(pinned && point === n);
        cursorAt(pinned ? n : null);
      }
      down = null;
    };
    stack.onpointercancel = () => (down = null);
    stack.onpointerleave = () => {
      if (!pinned) cursorAt(null);
    };
    stack.onkeydown = (e) => {
      if (e.key === 'Escape') {
        pinned = false;
        cursorAt(null);
      }
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || !rows.length) return;
      e.preventDefault();
      pinned = true;
      const sorted = [...new Set(rows.map((r) => r[0] - data.start))],
        idx = sorted.indexOf(point);
      cursorAt(sorted[Math.min(sorted.length - 1, Math.max(0, idx + (e.key === 'ArrowRight' ? 1 : -1)))]);
    };
  }
  function raw() {
    const part = rows.slice(page * 12, page * 12 + 12);
    $('rawdata').innerHTML = part.length
      ? '<table><thead><tr><th>UTC</th><th>Source</th><th>Measurement</th><th>Observation</th><th>Interval</th></tr></thead><tbody>' +
        part
          .map((r) => {
            const { s, m } = read(index(r));
            return `<tr><td><button class="text" data-ts="${r[0]}">${precise(r)}</button></td><td>${esc(s.label)}</td><td>${esc(m.label)}</td><td>${esc((isEvent(m) && r[5]) || r[3] + ' ' + m.unit)}</td><td>${m.ms ? m.ms + ' ms' : isEvent(m) ? 'Event' : 'Unknown'}</td></tr>`;
          })
          .join('') +
        '</tbody></table>'
      : '<p class="empty">No measurements in this selection</p>';
    all('[data-ts]').forEach(
      (b) =>
        (b.onclick = () => {
          pinned = true;
          cursorAt(+b.dataset.ts - data.start);
          $('chartstack').scrollIntoView({ block: 'nearest' });
        }),
    );
    $('rangeinfo').textContent = rows.length
      ? `${page * 12 + 1}–${page * 12 + part.length} of ${rows.length} ${kind(data).toLowerCase()} records`
      : '';
    $('backraw').disabled = page === 0;
    $('nextraw').disabled = (page + 1) * 12 >= rows.length;
  }
  function compare() {
    const keys = chosen.filter((k) => !isEvent(read(k).m) && read(k).m.mode !== 'count');
    let out = '';
    for (let i = 0; i < keys.length; i++)
      for (let j = i + 1; j < keys.length; j++) {
        const a = read(keys[i]),
          b = read(keys[j]);
        const bx = new Map(b.points.map((r) => [r[0], r[3]]));
        const xy = a.points.filter((r) => inView(r) && bx.has(r[0])).map((r) => [r[3], bx.get(r[0])]);
        const n = xy.length,
          mean = (i) => xy.reduce((v, p) => v + p[i], 0) / n,
          ax = mean(0),
          ay = mean(1);
        let xx = 0,
          yy = 0,
          c = 0;
        for (const [x, y] of xy) {
          xx += (x - ax) ** 2;
          yy += (y - ay) ** 2;
          c += (x - ax) * (y - ay);
        }
        out += `<div class="setting"><span>${esc(a.m.label + ' · ' + a.s.host)}<br>${esc(b.m.label + ' · ' + b.s.host)}<small>${n} exact timestamp pairs</small></span><b class="mono">${n >= 3 && xx > 0 && yy > 0 ? (c / Math.sqrt(xx * yy)).toFixed(3) : 'N/A'}</b></div>`;
      }
    modal(
      'Correlation',
      'chart',
      '<p>Pearson r uses exact UTC matches in the visible range. Event streams are excluded. Correlation does not establish causation.</p>' +
        (out || 'Choose at least two periodic measurements.'),
    );
  }
  function csv() {
    const cell = (v) =>
      '"' +
      String(v)
        .replace(/^[=+\-@\t\r]/, (x) => (typeof v === 'string' ? "'" + x : x))
        .replaceAll('"', '""') +
      '"';
    const body = rows.map((r) => {
      const { m, s } = read(index(r));
      return [
        data.id,
        new Date(r[0]).toISOString(),
        s.host,
        s.id,
        m.key,
        r[3],
        m.unit,
        m.ms,
        r[4],
        r[5],
        r[6] || String(BigInt(r[0]) * 1000000n),
        s.backend || 'Simulator',
        m.native || m.key,
      ]
        .map(cell)
        .join(',');
    });
    save(
      data.id + '-selection.csv',
      [
        'snapshot_id,timestamp_utc,host,source,metric,value,unit,interval_ms,quality,detail,timestamp_ns,backend,native_name',
        ...body,
      ].join('\r\n'),
      'text/csv',
    );
  }
  async function queryDb() {
    if (loading) return notify('DuckDB is already building a snapshot.');
    if (!rows.length) return notify('Choose fields and a time range with records.');
    const target = data,
      keys = chosen.slice(),
      n = rows.length;
    const from = data.start + start,
      to = data.start + end;
    modal(
      'DuckDB summary',
      'database',
      '<p>Running a local query on the selected fields and UTC range…</p>',
      'query',
    );
    loading = true;
    try {
      const db = await Warehouse.build(target, { keys, from, to });
      if (data !== target) return;
      cache = db;
      if (view !== 'query') return;
      if (db.stats.reduce((total, x) => total + x[1], 0) !== n)
        throw Error('Query count differs from selection');
      const values = new Map(db.stats.map((x) => [x[0], x.slice(1)]));
      $('dialogbody').innerHTML =
        '<p>' +
        stamp(from) +
        ' to ' +
        stamp(to) +
        ' UTC · ' +
        n +
        ' ' +
        kind(target).toLowerCase() +
        ' records</p>' +
        keys
          .map((k) => {
            const { m, s } = read(k),
              v = values.get(k);
            return (
              '<div class="sourceitem"><span>' +
              esc(m.label) +
              '<small>' +
              esc(s.host) +
              ' · ' +
              (v?.[0] || 0) +
              ' records</small><small>' +
              (v && !isEvent(m)
                ? 'Min ' + v[1] + ' · Mean ' + v[2] + ' · Max ' + v[3] + ' ' + esc(m.unit)
                : !v
                  ? 'No samples'
                  : 'Event stream') +
              '</small></span></div>'
            );
          })
          .join('') +
        '<div class="row end"><button id="resultdb" class="smallbutton">Download full database</button></div>';
      $('resultdb').onclick = () => save(target.id + '.duckdb', db.file, 'application/octet-stream');
    } catch (err) {
      if (view === 'query')
        $('dialogbody').textContent =
          'DuckDB unavailable. Export JSON and use the local converter. ' + err.message.slice(0, 160);
    } finally {
      loading = false;
      if (view === 'export') exportModal();
    }
  }
  function exportModal() {
    modal(
      'Export snapshot',
      'download',
      `<p class="mono">${esc(data.id)}</p><p>Full ${kind(data).toLowerCase()} snapshot · ${count(data.records.length)} records. Export JSON to reopen it in Relay.</p>
  <div class="setting">Relay JSON <button class="smallbutton" id="json">Download JSON</button></div>
  <div class="setting">Selected range <button class="smallbutton" id="selectedcsv" ${rows.length ? '' : 'disabled'}>Download CSV</button></div>
  <div class="setting">DuckDB database <button class="smallbutton primary" id="db" ${loading ? 'disabled' : ''}>${loading ? 'Building…' : cache ? 'Download DuckDB' : 'Build DuckDB'}</button></div>
  <div id="sqlstatus"></div>`,
      'export',
    );
    $('json').onclick = () => save(data.id + '.json', JSON.stringify(data), 'application/json');
    $('selectedcsv').onclick = csv;
    $('db').onclick = async () => {
      if (cache) return save(data.id + '.duckdb', cache.file, 'application/octet-stream');
      if (loading) return;
      const target = data;
      loading = true;
      $('db').disabled = true;
      $('db').textContent = 'Building…';
      $('sqlstatus').textContent = 'Building and reopening the database in a local DuckDB-Wasm worker…';
      try {
        const built = await Warehouse.build(target);
        if (data === target) cache = built;
      } catch (e) {
        if ($('sqlstatus'))
          $('sqlstatus').textContent =
            'DuckDB unavailable. Use Relay JSON or the local converter. ' + e.message.slice(0, 160);
      } finally {
        loading = false;
        if ($('db')) {
          $('db').disabled = false;
          $('db').textContent = cache ? 'Download DuckDB' : 'Build DuckDB';
          if (cache) summary();
        }
      }
    };
    function summary() {
      $('sqlstatus').innerHTML =
        `<p class="good">Verified ${count(data.records.length)} rows after reopening the file. ${(cache.file.length / 1048576).toFixed(2)} MB</p><small>DuckDB query · rows per source</small>` +
        cache.counts.map(([s, n]) => `<div class="sourceitem"><span>${esc(s)}</span>${n}</div>`).join('');
    }
    if (cache) summary();
  }
  return { show, sync, stopReplay, current: () => data };
})();
