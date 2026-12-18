// Editors are independent plugins. Remove a key to turn a workspace off.
// Each module receives the same app API. Loading happens on first use.
export const editors = {
  sound: () => import('./features/sound.js'),
  pattern: () => import('./features/pattern.js'),
  media: () => import('./features/media.js'),
  effects: () => import('./features/effects.js'),
  repeats: () => import('./features/repeats.js'),
  files: () => import('./features/files.js'),
};
export const packs = {
  orchestra: { name: 'Orchestra', load: () => import('./features/orchestra.js') },
};
// Custom editors registered here are listed in the project menu automatically.
// Example: meter: {title:'Levels',icon:'activity',load:()=>import('./features/meter.js')}
export const addons = {};
export const startup = { template: 'bloom', simple: false, soundBeats: 1 };
