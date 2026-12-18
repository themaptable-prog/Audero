# Extending Audero

All paths here are relative to the web root. Standard ES modules run directly in the browser. A file change needs only a page refresh. Keep a downloaded project while changing the data model.

## Component map

| Area | Responsibility |
| --- | --- |
| config.js | Enabled editors, optional packs and startup defaults |
| app.js | Public editor API, operation routing, history and selection |
| core/model.js | Templates, layer and block constructors, validation defaults |
| core/history.js | Undo/redo of JSON state. Decoded sound buffers are not copied |
| core/lanes.js | Overlap placement and repeat lane assignment |
| core/repeats.js | Deterministic repeat expansion used by playback and export |
| ui/ | Timeline, inspector, transport, commands, library, icons and shared styling |
| features/ | Dialog modules with independent styles and helper modules |
| audio/presets.js | Editable factory recipes |
| audio/synth.js | Oscillators, sample voices and note scheduling |
| audio/engine.js | Transport, metronome, live and offline audio graphs |
| audio/score.js | Conversion of musical positions into scheduled events |
| audio/effects.js | Effects controls and Web Audio processors |
| audio/stretch.js | Pitch and time processing for recordings |
| features/project-file.js | Versioned archive format and validation |
| features/recovery.js | Browser-local persistence of recent projects |
| audio/wav.js, audio/mp3.js, audio/midi.js | Independent exporters |
| vendor/mp3/ | Replaceable local MP3 worker, rebuild information and licences |

## Add or replace an editor

Add a module to features/ and a stylesheet using the same base name. Register an item in the addons object of config.js using the example below. It will appear in the project menu automatically. A toolbar can also launch it with `app.open("meter")`.

```js
export const addons = {
  meter: { title: "Layer count", icon: "layers", load: () => import("./features/meter.js") }
}
```

```js
export function open(app) {
  const {el, close} = app.dialog('Layer count', {width: 360})
  el.textContent = String(app.project.tracks.length)
}
```

Use namespaced CSS selectors. A dialog can return resources in the onClose callback. Stop audio nodes, remove input listeners and stop any capture tracks on close. The shared app.dialog returns an empty body element and a close function. app.confirm(message, true) provides two-stage confirmation. Never prompt for device access on initialisation.

Removing a registration disables the editor. The main menus and workspace hide controls for disabled modules. Check any custom integrations for links to them. The files module is also the persistence provider. Preserve it or provide another implementation of restore, autosave and flush before depending on local recovery. Shared helpers such as project-file, synth, score and effects should remain when consumers import them. To change an instrument add a recipe with a stable unique ID in audio/presets.js. A saved project carries its own recipes.

## Data and time

A project contains a version, ID, name, tempo, snap interval, tracks, patterns, sounds, assets, repeats and master effects. Each layer owns its effects and list of blocks. Blocks contain start and length in quarter-note beats, resize mode, temporary lane, effects and a reference to a sound, pattern or audio asset. Beats start at zero. Recording trim points use seconds. A pattern note can override the pattern's instrument, enabling drum kits. Keep new fields serialisable. Use app.commit(label, project => { ... }) for mutations and app.insert(block, trackId, beat, initialiseProject) to commit optional source creation and placement together.

Treat entries of app.buffers, keyed by source ID, as immutable AudioBuffers. The archive holds decoded audio planes once per asset, so further cuts use no extra PCM. Do not store temporary playback nodes, object URLs, file handles or secrets in project JSON.

A repeat is half-open. Count includes the first pass. On a backward jump only strictly contained intervals are reset. A crossing interval keeps its remaining budget. A selection previews the chosen source range linearly. Repeats are applied to full playback and can be included in exports. Keep the loop preview switch independent of saved repeats.

When changing the archive schema, add a version migration before validation and tests for old files. Extend the suite under tests/ and exercise nested paths on a static server before releasing.
