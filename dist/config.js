'use strict';
// Simulation settings. The optional reader uses a separate server-side policy.
const CONFIG = {
  mode: 'simulation',
  zone: 'America/New_York',
  duration: 60,
  speed: 1,
  keep: 12,
  // Each adapter advertises [source, displayName, host, kind, signals].
  // Each signal is [key, label, unit, interval in ms (0 = irregular), baseline, amplitude].
  inventory: [
    [
      'demo-a-net',
      'DEMO-A network',
      'DEMO-A',
      'network',
      [
        ['throughput', 'Network throughput', 'Mbps', 1000, 66, 22],
        ['packets', 'Packet rate', 'pps', 1000, 780, 260],
        ['flow', 'Flow summary', 'event', 0],
      ],
    ],
    [
      'demo-b-net',
      'DEMO-B network',
      'DEMO-B',
      'network',
      [
        ['throughput', 'Network throughput', 'Mbps', 1000, 79, 53],
        ['packet', 'Packet metadata', 'event', 0],
      ],
    ],
    [
      'prom',
      'Metrics exporter',
      'DEMO-A',
      'exporter',
      [
        ['gpu', 'GPU utilization', '%', 1000, 44, 23],
        ['cpu', 'CPU utilization', '%', 1000, 26, 14],
        ['memory', 'Memory used', 'GB', 2000, 11, 2],
        ['temperature', 'GPU temperature', '°C', 2000, 54, 9],
        ['power', 'System power', 'W', 2000, 210, 45],
      ],
    ],
    [
      'demo-b',
      'DEMO-B telemetry',
      'DEMO-B',
      'telemetry',
      [
        ['cpu', 'CPU utilization', '%', 1000, 25, 16],
        ['memory', 'Memory used', 'GB', 2000, 9, 2],
        ['storage', 'Storage used', '%', 5000, 53, 0.4],
        ['temperature', 'CPU temperature', '°C', 2000, 55, 6],
        ['power', 'System power', 'W', 5000, 48, 9],
      ],
    ],
    [
      'exporters',
      'Metrics exporters',
      'DEMO-C',
      'exporter',
      [
        ['disk', 'Storage I/O', 'MB/s', 2000, 39, 26],
        ['cpu', 'CPU utilization', '%', 2000, 34, 18],
        ['temp', 'CPU temperature', '°C', 5000, 58, 12],
      ],
    ],
    [
      'appliance-1',
      'Appliance telemetry',
      'ROOM-A',
      'appliance',
      [
        ['power', 'Appliance power', 'W', 2000, 45, 18],
        ['voltage', 'Outlet voltage', 'V', 5000, 121, 1],
      ],
    ],
    [
      'sensor-1',
      'Room sensor',
      'ROOM-B',
      'sensor',
      [
        ['temp', 'Room temperature', '°C', 5000, 21, 0.3],
        ['light', 'Light level', 'lx', 5000, 58, 17],
        ['state', 'Entity change', 'event', 0],
      ],
    ],
    ['message-broker', 'Message broker', 'DEMO-C', 'automation', [['message', 'Message events', 'event', 0]]],
    ['workflow-engine', 'Workflow engine', 'DEMO-A', 'workflow', [['run', 'Workflow runs', 'event', 0]]],
    ['logs', 'Service logs', 'DEMO-B', 'log', [['entry', 'Application logs', 'event', 0]]],
    ['vision-service', 'Vision service', 'DEMO-A', 'camera', [['motion', 'Detection metadata', 'event', 0]]],
    ['alert-service', 'Alert service', 'DEMO-C', 'camera', [['alert', 'Alert metadata', 'event', 0]]],
  ],
};
if (typeof module !== 'undefined') module.exports = CONFIG;
