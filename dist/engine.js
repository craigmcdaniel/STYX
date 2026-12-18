'use strict';
/* The UI knows job IDs and run IDs. This adapter owns every simulated effect.
   No HTTP implementation, credentials, shell, worker or connector is present. */
const Relay = (() => {
  const Snap = typeof module !== 'undefined' ? require('./snapshot.js') : Snapshot;
  const HOUR = 3600000;
  const catalog = [
    [
      'snapshot',
      'Environment Snapshot',
      'All sources',
      'scan',
      '#52e396',
      null,
      'Osiris',
      'Capture a synchronized slice of the environment.',
      'Dataset ready',
    ],
    [
      'bookkeeper',
      'DERP Bookkeeper',
      'DEMO-A',
      'book',
      '#75b5ff',
      1,
      'Commander',
      'Read instructions and get job information. No journal writes.',
      'Instructions loaded · read_instructions · read only',
    ],
    [
      'afterburner',
      'Afterburner',
      'DEMO-A',
      'gauge',
      '#b399ff',
      0,
      'Commander',
      'Sample GPU utilization and temperatures.',
      'GPU metrics stream active',
    ],
    [
      'grafana',
      'Grafana Snapshot',
      'DEMO-B',
      'camera',
      '#e79af2',
      4,
      'Grafana',
      'Capture a sample dashboard summary.',
      'Snapshot prepared · 12 panels',
    ],
    [
      'stillframe',
      'Stillframe Report',
      'DEMO-B',
      'file',
      '#49d9bf',
      4,
      'Stillframe',
      'Summarize the last four hours of system health.',
      'Generated a sample four-hour report',
    ],
    [
      'mqtt',
      'MQTT Bridge',
      'DEMO-C',
      'radio',
      '#73ecaa',
      0,
      'Room sensor',
      'Watch sample MQTT state changes.',
      'Listening for simulated state changes',
    ],
    [
      'osiris',
      'Osiris Ingest',
      'DEMO-A',
      'database',
      '#8c9bff',
      null,
      'Osiris',
      'Validate a batch of synthetic events.',
      'Validated 600 synthetic events',
    ],
    [
      'home',
      'HA State Check',
      'DEMO-C',
      'home',
      '#5fc6ee',
      2,
      'Room sensor',
      'Read simulated Room sensor entity states.',
      'Read 14 sample entities',
    ],
  ].map(([id, name, host, glyph, color, hours, tool, description, result]) => ({
    id,
    name,
    host,
    glyph,
    color,
    hours,
    tool,
    description,
    result,
    cadence:
      hours === null
        ? 'On demand'
        : hours === 0
          ? 'Continuous'
          : hours === 1
            ? 'Every hour'
            : 'Every ' + hours + ' hours',
  }));
  const active = (r) => !!r && ['Running', 'Queued', 'Stopping'].includes(r.status);
  const find = (key) => catalog.find((j) => j.id === key || j.name.toLowerCase() === key);
  const stage = (run, now) => {
    if (run.capture) return [0, 1, 1, 2, 2, 3, 4, 4, 5][Snap.progress(run.capture, now).index];
    if (run.status === 'Success') return 5;
    if (run.status === 'Failed') return 3;
    if (run.stopStage != null) return run.stopStage;
    const pct = (now - run.start) / run.length;
    return pct < 0.08 ? 0 : pct < 0.2 ? 1 : pct < 0.36 ? 2 : run.long || pct < 0.88 ? 3 : 4;
  };
  const jobState = (r) => (active(r) || r.status === 'Failed' ? r.status : 'Idle');
  function createSimulator(initial = Date.now()) {
    let counter = 3810;
    let schedules = true;
    const byJob = new Map(catalog.map((j) => [j.id, []]));
    const getRuns = (job) => byJob.get(job.id);
    const last = (job) => getRuns(job)[0];
    const slot = (job, now) => Math.floor(now / (job.hours * HOUR)) * job.hours * HOUR;
    const next = new Map();
    const past = [];
    const archive = [];
    const keep = typeof module !== 'undefined' ? require('./config.js').keep : CONFIG.keep;
    const parameters = Object.fromEntries(
      catalog.map((job) => [job.id, job.id === 'snapshot' ? Snap.defaults() : { seconds: 12 }]),
    );
    function remember(data) {
      const existing = archive.find((x) => x.id === data.id);
      if (existing) return existing;
      archive.unshift(data);
      if (archive.length > keep) archive.pop();
      return data;
    }
    function finish(r) {
      const data = Snap.validate(Snap.materialize(r.capture));
      if (data.status !== 'Cancelled' || data.records.length) {
        remember(data);
        r.dataset = data.id;
      }
      r.status =
        data.status === 'Cancelled'
          ? 'Stopped'
          : data.status === 'Complete'
            ? 'Success'
            : data.records.length
              ? 'Partial'
              : 'Failed';
      r.end = r.capture.cancelled != null ? r.stopAt + 1200 : r.capture.dates[8];
    }
    for (const [i, job] of catalog.entries()) {
      if (job.id === 'snapshot') {
        for (let n = 0; n < 8; n++) {
          const start = initial - ((n + 1) * 1651000 + n * n * 1304000);
          const capture = Snap.setup(
            { failure: n === 2 ? 'appliance-1' : '', duration: n === 1 ? 30 : 60 },
            start,
            'demo' + n,
          );
          const run = {
            job,
            start,
            capture,
            trigger: ['Manual', 'Terminal', 'Manual', 'Webhook'][n % 4],
            length: capture.dates[8] - start,
          };
          if (n === 4) {
            capture.cancelled = start + 24000;
            run.stopAt = capture.cancelled;
            run.stopSource = 'Manual';
          }
          past.push(run);
        }
        continue;
      }
      if (job.hours) next.set(job.id, slot(job, initial) + job.hours * HOUR);
      const interval = (job.hours || i + 2) * HOUR;
      const latest = job.hours ? slot(job, initial) : initial - (job.hours === 0 ? (i + 1) * 1741000 : 975000);
      for (let n = 0; n < 15; n++) {
        const long = job.hours === 0;
        const bad = n === 3 || n === 10 || (!n && job.id === 'osiris');
        const stopped = n === 6 || n === 13 || (long && n > 0 && !bad);
        const status = !n && long ? 'Running' : bad ? 'Failed' : stopped ? 'Stopped' : 'Success';
        const trigger = n === 2 || n === 9 || long ? 'Manual' : n === 5 || !job.hours ? 'Webhook' : 'Schedule';
        const start = latest - n * interval + (n === 2 || n === 9 ? 1025000 : 0);
        const length = long ? (n === 0 ? 12000 : interval * 0.56) : 1280 + ((n * 839 + i * 67) % 1970);
        const end = status === 'Running' ? null : start + length;
        past.push({ job, id: 0, start, end, length, status, trigger, long, stopStage: stopped ? 3 : null });
      }
    }
    past
      .sort((a, b) => a.start - b.start)
      .forEach((r) => {
        r.id = ++counter;
        if (r.capture) finish(r);
        if (r.end != null && r.end > initial) {
          r.end = null;
          r.status = 'Running';
        }
        getRuns(r.job).unshift(r);
      });
    const request = (job, action, trigger = 'Webhook') => ({
      version: 1,
      simulation: true,
      action,
      job: job.id,
      ...(action === 'stop' ? { run_id: last(job).id } : {}),
      source: trigger,
      ...(action === 'start' ? { parameters: parameters[job.id] } : {}),
      orchestrator: 'dagu',
      target: job.host,
      operation:
        action === 'info'
          ? 'get_info'
          : action === 'stop'
            ? 'cancel'
            : job.id === 'bookkeeper'
              ? 'read_instructions'
              : job.id,
    });
    function dispatch(job, action, source, now = Date.now(), targetRun) {
      if (!catalog.includes(job) || !['start', 'stop', 'info'].includes(action))
        throw Error('Unknown simulated action.');
      const previous = last(job);
      if (action === 'info')
        return {
          ok: true,
          message:
            job.name +
            ' · ' +
            job.host +
            ' · ' +
            jobState(previous) +
            ' · ' +
            job.cadence +
            '\n' +
            job.description,
        };
      if (action === 'start') {
        if (active(previous)) return { ok: false, message: 'Run #' + previous.id + ' is already active.' };
        const conf = parameters[job.id];
        const run = {
          job,
          id: ++counter,
          status: 'Queued',
          trigger: source,
          start: now,
          end: null,
          long: job.hours === 0,
          length: conf.seconds * 1000,
        };
        if (job.id === 'snapshot') {
          run.capture = Snap.setup(conf, now, run.id);
          run.length = run.capture.dates[8] - now;
        }
        const list = getRuns(job);
        list.unshift(run);
        if (list.length > 80) list.pop();
        return { ok: true, message: job.name + ' · queued #' + run.id, run };
      }
      if (targetRun !== previous.id)
        return { ok: false, message: 'The selected run has changed. Review the new run first.' };
      if (!active(previous) || previous.status === 'Stopping')
        return { ok: false, message: 'No stoppable run for ' + job.name + '.' };
      previous.stopStage = stage(previous, now);
      previous.stopAt = now;
      if (previous.capture) previous.capture.cancelled = now;
      previous.stopSource = source;
      previous.status = 'Stopping';
      return { ok: true, message: job.name + ' · stopping #' + previous.id, run: previous };
    }
    function tick(now = Date.now()) {
      const events = [];
      for (const job of catalog) {
        const r = last(job);
        const old = r.status;
        if (r.status === 'Stopping') {
          if (now >= r.stopAt + 1200) {
            if (r.capture) finish(r);
            else {
              r.end = r.stopAt + 1200;
              r.status = 'Stopped';
            }
          }
        } else if (active(r)) {
          if (r.capture) {
            if (now >= r.capture.dates[8]) finish(r);
            else if (now >= r.capture.dates[1]) r.status = 'Running';
          } else if (!r.long && now >= r.start + r.length) {
            r.status = 'Success';
            r.end = r.start + r.length;
          } else if (now >= r.start + r.length * 0.08) r.status = 'Running';
        }
        if (old !== r.status) events.push(r);
        if (job.hours && now >= next.get(job.id)) {
          const when = slot(job, now);
          next.set(job.id, when + job.hours * HOUR);
          if (schedules && !active(r) && r.end <= when && now - when < 60000) {
            events.push(dispatch(job, 'start', 'Schedule', when).run);
          }
        }
      }
      return events;
    }
    function logs(r, now = Date.now()) {
      const j = r.job;
      const lines = [];
      const add = (ms, kind, line) => lines.push({ at: Math.round(ms), kind, line });
      add(r.start, 'INFO', j.name + ' #' + r.id + ' · ' + r.trigger + ' · simulation');
      if (r.capture) {
        const c = r.capture;
        const { index } = Snap.progress(c, now);
        const issues = c.sources.map((s) => [s, Snap.inspect(c, s, now)]).filter(([, row]) => row.error);
        const detail = [
          c.sources.length + ' selected',
          c.id + ' · ' + new Date(c.start).toISOString() + ' to ' + new Date(c.stop).toISOString(),
          'UTC · simulated clock offsets within ±9 ms',
          c.p.duration + ' s · ' + c.p.speed + '× replay',
          'Native intervals preserved',
          'Osiris · synthetic source IDs retained',
          'Relay JSON v1 · in memory',
          issues.length + ' interrupted source(s)',
          'Open in Explorer',
        ];
        for (let i = 0; i <= index; i++) add(c.dates[i], 'INFO', Snap.phases[i] + ' · ' + detail[i]);
        for (const [s, x] of issues)
          add(
            x.state === 'Offline'
              ? c.dates[2]
              : x.state === 'Cancelled'
                ? c.cancelled
                : c.start + x.received / c.p.speed,
            'WARN',
            s.label + ' · ' + x.error,
          );
        if (c.cancelled != null) add(c.cancelled, 'WARN', 'Stop requested · ' + r.stopSource);
        if (r.end != null)
          add(
            r.end,
            r.status === 'Success' ? 'OK' : 'WARN',
            r.status + (r.dataset ? ' · ' + r.dataset : ' · no records'),
          );
        return lines.sort((a, b) => a.at - b.at);
      }
      const phase = stage(r, now);
      const steps = [
        [0.08, 'Webhook preview accepted locally · no request sent'],
        [0.2, 'Dagu queued ' + j.id + ' on ' + j.host],
        [0.36, j.tool + ' · ' + j.description],
        [0.88, j.result],
      ];
      for (let i = 0; i < Math.min(phase, 4); i++) add(r.start + steps[i][0] * r.length, 'INFO', steps[i][1]);
      if (r.long && phase === 3 && r.status === 'Running')
        add(Math.max(r.start + r.length * 0.36, now - (now % 5000)), 'INFO', j.result);
      if (r.status === 'Failed')
        add(r.end, 'ERROR', 'Simulated timeout waiting for ' + j.tool + '. Start a new run to retry.');
      if (r.status === 'Success') add(r.end, 'OK', 'Run complete · exit code 0');
      if (r.stopAt != null) add(r.stopAt, 'WARN', 'Stop requested · ' + r.stopSource);
      if (r.status === 'Stopped') add(r.end, 'WARN', 'Run stopped · no output saved');
      return lines;
    }
    return {
      catalog,
      archive,
      remember,
      parameters,
      getRuns,
      last,
      request,
      dispatch,
      tick,
      logs,
      next,
      setSchedules: (v) => {
        schedules = v;
      },
      get schedules() {
        return schedules;
      },
    };
  }
  return { catalog, find, active, stage, jobState, createSimulator };
})();
if (typeof module !== 'undefined') module.exports = Relay;
