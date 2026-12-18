// Original monoline icons, on a shared 24-unit grid.
const paths = {
  play: 'M6 4 20 12 6 20Z',
  stop: 'M5 5H19V19H5Z',
  pause: 'M7 5V19M17 5V19',
  volume: 'M3 9H7L12 4V20L7 15H3ZM16 8Q20 12 16 16M19 5Q26 12 19 19',
  mic: 'M9 5a3 3 0 1 1 6 0v7a3 3 0 1 1-6 0ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6',
  upload: 'M12 15V3M7 8l5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5',
  download: 'M12 3V15M7 10l5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  export: 'M13 3h8v8M21 3 10 14M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  plus: 'M12 5V19M5 12H19',
  minus: 'M5 12H19',
  x: 'M6 6L18 18M18 6 6 18',
  check: 'M4 12l5 5L20 6',
  copy: 'M10 9h9q2 0 2 2v8q0 2-2 2h-9q-2 0-2-2v-8q0-2 2-2ZM4 15q-1 0-1-2V5q0-2 2-2h8q2 0 2 2',
  trash: 'M3 6h18M5 6l1 14q0 1 2 1h8q2 0 2-1l1-14M9 6V3h6v3M10 10v7M14 10v7',
  edit: 'M15 5l4 4M3 21l5-1L21 7q1-1 0-2l-2-2q-1-1-2 0L4 16Z',
  settings:
    'M10 2h4l1 3 2 1 3-.5 2 3-2 2v3l2 2-2 3-3-.5-2 1-1 3h-4l-1-3-2-1-3 .5-2-3 2-2v-3l-2-2 2-3 3 .5 2-1Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  sliders: 'M5 3v5m0 4v9M3 8h4v4H3ZM12 3v10m0 4v4M10 13h4v4h-4ZM19 3v4m0 4v10M17 7h4v4h-4Z',
  music:
    'M9 17V6l12-3v13M9 10l12-3M9 17a3.5 2.8 0 1 1-7 0 3.5 2.8 0 1 1 7 0M21 16a3.5 2.8 0 1 1-7 0 3.5 2.8 0 1 1 7 0',
  piano: 'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6Q2 4 4 4ZM7 4v9h3V4m-1.5 9v7M14 4v9h3V4m-1.5 9v7',
  drum: 'M3 12a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0M3 12v6a9 3.5 0 0 0 18 0v-6M7 15v5M17 15v5M3 3l8 8M21 2l-6 8',
  waveform: 'M2 10v4M6 6v12M10 2v20M14 8v8M18 4v16M22 9v6',
  sparkles: 'M10 3q1 8 9 10-8 1-9 9-1-8-8-9 7-2 8-10ZM19 1v6m-3-3h6M19 17v4m-2-2h4',
  headphones: 'M3 16v-5a9 9 0 0 1 18 0v5M3 13h5v8H5q-2 0-2-2ZM21 13h-5v8h3q2 0 2-2Z',
  scissors: 'M10 6a4 4 0 1 1-8 0 4 4 0 1 1 8 0M10 18a4 4 0 1 1-8 0 4 4 0 1 1 8 0M9 9l12 12M9 15 21 3',
  repeat: 'M3 10V8q0-3 3-3h14l-3-3m3 3-3 3M21 14v2q0 3-3 3H4l3-3m-3 3 3 3',
  'chevron-down': 'M6 9l6 6 6-6',
  'chevron-right': 'M9 6l6 6-6 6',
  'chevron-left': 'M15 6l-6 6 6 6',
  save: 'M5 3h11l5 5v11q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM8 3v6h8V3M8 21v-7h8v7',
  folder: 'M2 7q0-2 2-2h5l3 3h8q2 0 2 2v8q0 2-2 2H4q-2 0-2-2ZM2 11h20',
  undo: 'M4 5v7h7M4 12Q8 4 16 7q6 2 4 9-1 3-6 4',
  redo: 'M20 5v7h-7M20 12Q16 4 8 7 2 9 4 16q1 3 6 4',
  'zoom-in': 'M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0M7 11h8m-4-4v8',
  'zoom-out': 'M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0M7 11h8',
  shuffle: 'M3 5h2c6 0 8 14 13 14h3l-3-3m3 3-3 3M3 19h2q2 0 5-4M14 9q2-4 5-4h2l-3-3m3 3-3 3',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM7 10V7a5 5 0 0 1 10 0v3M12 14v3',
  unlock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM7 10V7a5 5 0 0 1 10 0M12 14v3',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 2',
  star: 'M12 2l3 6.6 7 .6-5 5 1.7 7L12 18l-6.7 3.2L7 14 2 9.2l7-.6Z',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  more: 'M4 12h.1M12 12h.1M20 12h.1',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 4.7 2.5Q12 13 12 14M12 17h.1',
  'arrow-left': 'M20 12H4l7-7M4 12l7 7',
  'arrow-right': 'M4 12h16l-7-7m7 7-7 7',
  refresh: 'M20 3v6h-6M20 9a8.5 8.5 0 1 0 0 7',
  move: 'M3 12h18M12 3v18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3',
  grip: 'M9 5h.1M9 12h.1M9 19h.1M15 5h.1M15 12h.1M15 19h.1',
  link: 'M9 14a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M15 10a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2',
  unlink: 'M3 3l18 18M9 6l4-3a5 5 0 0 1 7 7l-3 3M7 11l-3 3a5 5 0 0 0 7 7l3-3',
  activity: 'M2 12h5l3-9 4 18 3-9h5',
  radio:
    'M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M7 7a7 7 0 0 0 0 10M17 7a7 7 0 0 1 0 10M4 4a11 11 0 0 0 0 16M20 4a11 11 0 0 1 0 16',
  layers: 'M12 3l10 5-10 5L2 8ZM2 12l10 5 10-5M2 16l10 5 10-5',
  library: 'M4 4v16M9 4v16M14 6l5-1 3 14-5 1Z',
  grid: 'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
  magnet: 'M3 4h5v10a4 4 0 1 0 8 0V4h5v10a9 9 0 0 1-18 0ZM3 9h5m8 0h5',
  fit: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 12h8',
  skip: 'M5 5v14M19 5 9 12l10 7Z',
  metro: 'M9 3h5l6 18H3ZM11 16l8-13M7 16h9',
  cloud: 'M7 19a5 5 0 1 1-1-10A7 7 0 0 1 19 10a4.5 4.5 0 1 1-1 9ZM9 13l2 2 4-4',
  guitar:
    'M14 10 20 3l2 2-7 7M11 8q-4-2-5 3-6 2-3 7t9 2l1-3q5-1 3-5ZM11 13a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 1 1 3.2 0',
  bell: 'M3 18h18q-3-2-3-8a6 6 0 0 0-12 0q0 6-3 8M10 21h4M12 2v2',
  waves: 'M2 7Q7 3 12 7T22 7M2 12Q7 8 12 12T22 12M2 17Q7 13 12 17T22 17',
  tape: 'M2 6h20v13H2ZM10 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M19 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M8 14.5h8',
  paste: 'M9 5H5q-1 0-1 1v14q0 1 1 1h14q1 0 1-1V6q0-1-1-1h-4M9 3h6v5H9Z',
};
export function icon(name, size = 18) {
  return (
    '<svg aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="' +
    (['play', 'stop', 'skip'].includes(name) ? 'currentColor' : 'none') +
    '" stroke="currentColor" stroke-width="' +
    (['more', 'grip', 'pause'].includes(name) ? 3.4 : 1.8) +
    '" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    (paths[name] || paths.waveform) +
    '"/></svg>'
  );
}
