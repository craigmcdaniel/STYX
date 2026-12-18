'use strict';
const icon = (() => {
  const paths = {
    grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    chart: 'M3 3v18h18M7 15l4-5 4 3 6-8',
    scan: 'M3 8V5q0-2 2-2h3m8 0h3q2 0 2 2v3m0 8v3q0 2-2 2h-3M8 21H5q-2 0-2-2v-3M3 12h4l2-4 4 8 3-6 2 2h3',
    upload: 'M4 15v5h16v-5M12 3v12M7 8l5-5 5 5',
    radar: 'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 9-9',
    package: 'M12 2l10 5v10l-10 5-10-5V7zM2 7l10 5 10-5m-10 5v10M7 4.5l10 5',

    flask: 'M9 3h6M10 3v7L4 20q-.6 1 1 1h14q1.6 0 1-1l-6-10V3M8 14h8',
    settings:
      'M9 4l1-2h4l1 2 2 1 2-.3 2 3.5-1.5 1.7v4.2l1.5 1.7-2 3.5-2-.3-2 1-1 2h-4l-1-2-2-1-2 .3-2-3.5 1.5-1.7V9.9L3 8.2l2-3.5 2 .3z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
    fullscreen: 'M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5',
    small: 'M8 4v5H3m18 0h-5V4m0 16v-5h5M3 15h5v5',
    cpu: 'M6 5h12q1 0 1 1v12q0 1-1 1H6q-1 0-1-1V6q0-1 1-1M9 2v3m6-3v3m7 4h-3m3 6h-3M9 19v3m6-3v3M2 9h3m-3 6h3M9 9h6v6H9z',
    memory: 'M2 6h20v4a2 2 0 0 0 0 4v2H2v-2a2 2 0 0 0 0-4zM5 16v3m3-3v3m4-3v3m4-3v3m3-3v3M8 10v2m4-2v2m4-2v2',
    gpu: 'M2 3v18m0-15h18q2 0 2 2v8H2m4 0v3h9v-3M11.5 11A2.5 2.5 0 1 1 6.5 11a2.5 2.5 0 1 1 5 0M16 10h2m-2 3h2',
    network: 'M2 12h4l4-9 4 18 4-9h4',
    layers: 'M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
    search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
    filter: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 0-4 0 2 2 0 1 0 4 0m6 10a2 2 0 1 0-4 0 2 2 0 1 0 4 0',
    book: 'M12 6Q6 3 2 5v14q4-2 10 1 6-3 10-1V5q-4-2-10 1v14',
    camera: 'M9 4h6l2 3h3a2 2 0 0 1 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2h3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    gauge: 'M4 19a10 10 0 1 1 16 0H4M12 14l5-5M6 13h1m1-5 1 1m3-3v1m5 6h1',
    file: 'M5 2h10l5 5v15H5zM14 2v6h6M9 17v-3m3 3v-6m3 6v-4',
    database: 'M20 6a8 3 0 1 1-16 0 8 3 0 1 1 16 0v12a8 3 0 0 1-16 0V6m0 6a8 3 0 0 0 16 0',
    home: 'M2 11L12 2l10 9m-18-2v12h6v-7h4v7h6V9',
    radio:
      'M9 12a3 3 0 1 1 6 0 3 3 0 1 1-6 0M7 7a7 7 0 0 0 0 10M17 7a7 7 0 0 1 0 10M4 4a11 11 0 0 0 0 16M20 4a11 11 0 0 1 0 16',
    play: 'M6 4q0-1 1-.5l13 8q.8.5 0 1l-13 8q-1 .5-1-.5z',
    square: 'M5 5h14v14H5z',
    server:
      'M4 3h16q1 0 1 1v5q0 1-1 1H4q-1 0-1-1V4q0-1 1-1M4 14h16q1 0 1 1v5q0 1-1 1H4q-1 0-1-1v-5q0-1 1-1M7 6.5h.5m-.5 11h.5',
    dag: 'M9.5 5a2.5 2.5 0 1 1 5 0 2.5 2.5 0 1 1-5 0M2 19a2.5 2.5 0 1 1 5 0 2.5 2.5 0 1 1-5 0m15 0a2.5 2.5 0 1 1 5 0 2.5 2.5 0 1 1-5 0M12 7.5V12m-7.5 4.5V13a1 1 0 0 1 1-1h13a1 1 0 0 1 1 1v3.5',
    clock: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M12 6v6l4 2',
    monitor: 'M3 3h18q1 0 1 1v12q0 1-1 1H3q-1 0-1-1V4q0-1 1-1M8 21h8m-4-4v4',
    bolt: 'M13 2 3 14h8l-1 8 11-13h-9z',
    hook: 'M16.5 7.5a4.6 4.6 0 1 0-8 2l-3 6m1.4-5a5 5 0 1 0 3.7 6.4H18M14.2 19a4.8 4.8 0 1 0 2.3-7L12 6',
    terminal: 'M4 5l7 7-7 7m9 0h7',
    cmd: 'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2m3 5 3 3-3 3m6 0h4',
    result: 'M5 3h10l5 5v12q0 2-2 2H6q-2 0-2-2V5q0-2 1-2m9 0v6h6M8 14l3 3 5-5',
    history: 'M3 5v5h5m-5 0a9 9 0 1 1 1 7m8-10v6l4 2',
    left: 'M15 6l-6 6 6 6',
    right: 'M9 6l6 6-6 6',
    down: 'M6 9l6 6 6-6',
    up: 'M6 15l6-6 6 6',
    refresh: 'M21 5v6h-6M3 19v-6h6m12-2a9 9 0 0 0-17-3m-1 5a9 9 0 0 0 17 3',
    check: 'M5 12l4 4 10-10',
    x: 'M6 6l12 12M6 18 18 6',
    user: 'M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    list: 'M8 6h13M8 12h13M8 18h13M3 6h.4M3 12h.4M3 18h.4',
    copy: 'M9 8h10q2 0 2 2v9q0 2-2 2H10q-2 0-2-2V9q0-1 1-1M4 16q-1 0-1-2V5q0-2 2-2h9q2 0 2 1',
    expand: 'M14 4h6v6m0-6-6 6M4 14v6h6m-6 0 6-6',
    shrink: 'M20 10h-6V4m0 6 6-6M10 20v-6H4m6 0-6 6',
    enter: 'M20 5v10H4m5-5-5 5 5 5',
    download: 'M4 15v5h16v-5m-8-12v12m-5-5 5 5 5-5',
  };
  return (key, size = 20) =>
    '<svg aria-hidden="true" focusable="false" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="' +
    (['play', 'square'].includes(key) ? 'currentColor' : 'none') +
    '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    paths[key] +
    '"/></svg>';
})();
