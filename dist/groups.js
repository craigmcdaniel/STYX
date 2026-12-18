'use strict';
function eventMatrix(d, from, to, focus) {
  const types = d.sources.flatMap((s) =>
    s.metrics
      .filter((m) => m.mode === 'count' || (m.mode ? m.mode === 'event' : !m.ms))
      .map((m) => ({ s, m, k: s.id + '.' + m.key })),
  );
  $('eventBox').hidden = !types.length;
  if (!types.length) return;
  const totals = types.some((x) => x.m.mode === 'count');
  const selector = $('bins'),
    span = to - from;
  const widths = totals
    ? [60000, 300000, 900000, 3600000, 7200000]
    : [1000, 5000, 10000, 30000, 60000, 300000, 900000, 3600000, 7200000];
  const label = (w) => (w >= 3600000 ? w / 3600000 + 'h' : w >= 60000 ? w / 60000 + 'm' : w / 1000 + 's');
  const allowed = widths.filter((w) => span / w <= 100);
  const best = allowed.find((w) => span / w <= 14) || allowed.at(-1);
  const width = allowed.includes(+selector.value) ? +selector.value : best;
  selector.innerHTML = opts(
    [['auto', 'Auto · ' + label(best)], ...allowed.map((w) => [w, label(w)])],
    width === best ? 'auto' : width,
  );
  selector.onchange = () => eventMatrix(d, from, to, focus);
  const buckets = new Map(),
    idx = new Map(types.map((e, i) => [e.k, i]));
  for (let t = Math.floor(from / width) * width; t < to; t += width) buckets.set(t, new Map());
  const groups = Observations.groupEvents(d, width, from, to, true);
  let sum = 0;
  for (const g of groups) {
    const column = idx.get(g.source + '.' + g.metric);
    g.count = totals ? g.members.reduce((n, r) => n + r[3], 0) : g.members.length;
    buckets.get(g.bucket).set(column, g);
    sum += g.count;
  }
  $('eventsTotal').textContent =
    sum.toLocaleString() + ' events' + (types.some((t) => t.s.error) ? ' · partial' : '');
  $('eventNote').textContent = totals
    ? 'All log jobs · values sum returned minute totals by bucket start. Select a cell to inspect those totals.'
    : 'All event sources · select a count for original timestamps. Select a UTC time to zoom. Dashes mean no record returned.';
  const fmt = (t) => new Date(t).toISOString().slice(11, width >= 60000 ? 16 : 19);
  const peaks = types.map((_, i) => Math.max(1, ...[...buckets.values()].map((b) => b.get(i)?.count || 0)));
  const list = [...buckets.entries()];
  $('eventGrid').innerHTML =
    `<table><thead><tr><th>UTC</th>${types.map(({ s, m }) => `<th title="${esc(s.host + ' · ' + m.label)}">${esc(s.label)}${s.error ? ' !' : ''}</th>`).join('')}</tr></thead><tbody>${list
      .map(
        ([ts, b], i) =>
          `<tr><td><button class="text" data-bucket="${i}">${fmt(ts)}</button></td>${types
            .map((v, j) => {
              const g = b.get(j);
              return g
                ? `<td><button data-cell="${i},${j}" aria-label="${esc(v.s.label)} · ${fmt(ts)} · ${g.count} events" style="--level:${((g.count / peaks[j]) * 100).toFixed(1)}%">${g.count.toLocaleString()}</button></td>`
                : '<td>—</td>';
            })
            .join('')}</tr>`,
      )
      .join('')}</tbody></table>`;
  const zoom = (ts) => focus(Math.max(ts, from) - d.start, Math.min(to, ts + width) - d.start);
  all('[data-bucket]').forEach((el) => (el.onclick = () => zoom(list[+el.dataset.bucket][0])));
  all('[data-cell]').forEach(
    (el) =>
      (el.onclick = () => {
        const [i, j] = el.dataset.cell.split(',').map(Number);
        const g = list[i][1].get(j),
          { s, m } = types[j];
        let offset = 0;
        function draw() {
          const a = new Date(Math.max(from, g.bucket)).toISOString(),
            b = new Date(Math.min(to, g.bucket + width)).toISOString();
          modal(
            'Event group',
            'list',
            `<p>${esc(s.label)} · ${esc(s.host)} · ${esc(m.native || m.key)}<br>${a} to ${b}<br>${g.count.toLocaleString()} events${totals ? ' · per-minute totals' : ''} ${esc(s.error)}</p>
     <div class="srcactions"><button class="smallbutton" id="focusEvents">Zoom here</button><button id="eprev" class="smallbutton" ${offset === 0 ? 'disabled' : ''}>Previous</button><button id="enext" class="smallbutton" ${offset + 40 >= g.members.length ? 'disabled' : ''}>Next</button></div>
     ${g.members
       .slice(offset, offset + 40)
       .map(
         (r) =>
           `<div class="sourceitem"><span class="mono">${r[6] && !totals ? stamp(r[0]).slice(0, 9) + r[6].slice(-9) : stamp(r[0])}</span><span>${totals ? r[3] + ' events' : esc(r[5])}</span></div>`,
       )
       .join('')}`,
          );
          $('focusEvents').onclick = () => {
            $('dialog').close();
            zoom(g.bucket);
          };
          $('eprev').onclick = () => {
            offset -= 40;
            draw();
          };
          $('enext').onclick = () => {
            offset += 40;
            draw();
          };
        }
        draw();
      }),
  );
}
