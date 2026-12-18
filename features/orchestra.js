// Optional local CC0 sound pack. The project embeds its own PCM once installed,
// so exported projects remain playable if this feature is later disabled.
import { sampleDefaults } from '../audio/presets.js';

// Each entry specifies its source recording's MIDI note and playing register.
const pack = [
  ['piano', 'Upright piano', 61, 0],
  ['harp', 'Concert harp', 62, 0],
  ['violin', 'Solo violin', 60, 0],
  ['pizzicato', 'Violin pizzicato', 60, 0],
  ['cello', 'Cello section', 57, -1],
  ['flute', 'Concert flute', 64, 0],
  ['trumpet', 'Short trumpet', 60, 0],
  ['marimba', 'Marimba', 72, 1],
  ['glockenspiel', 'Glockenspiel', 84, 1],
].map(([file, name, root, octave]) => ({
  file,
  name,
  root,
  octave,
  id: 'vsco1-' + file,
  assetId: 'vsco1-' + file + '-pcm',
}));

export async function install(app) {
  const project = app.project,
    buffers = app.buffers;
  const present = (entry) => project.sounds.some((s) => s.id === entry.id);
  const requested = pack.filter((entry) => !present(entry));
  if (!requested.length) return 0;
  const context = app.context();
  // Decode the complete set before changing the project or its history.
  const decoded = await Promise.all(
    requested.map(async (entry) => {
      const { file, assetId, name } = entry;
      let buffer = buffers.get(assetId);
      if (!buffer) {
        const url = new URL('../assets/orchestra/' + file + '.wav', import.meta.url);
        const response = await fetch(url);
        if (!response.ok) throw Error('Could not load ' + name + '. Check the Orchestra sound pack.');
        buffer = await context.decodeAudioData(await response.arrayBuffer());
      }
      return { entry, buffer };
    })
  );
  if (project !== app.project || buffers !== app.buffers)
    throw Error('Project changed. Add the Orchestra pack again.');
  const pending = decoded.filter(({ entry }) => !present(entry));
  if (!pending.length) return 0;
  app.commit('Add Orchestra pack', (p) => {
    for (const { entry, buffer } of pending) {
      const { id, name, root, octave, assetId } = entry;
      if (!buffers.has(assetId)) buffers.set(assetId, buffer);
      if (!p.assets.some((a) => a.id === assetId)) {
        p.assets.push({ id: assetId, name, duration: buffer.duration });
      }
      p.sounds.push({
        ...sampleDefaults,
        id,
        name,
        assetId,
        root,
        octave,
        category: 'Orchestra',
        color: '#ffcd89',
        trimStart: 0,
        trimEnd: buffer.duration,
      });
    }
  });
  return pending.length;
}
