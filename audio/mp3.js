import { pcm16 } from './wav.js';

// The local, replaceable LAME worker receives planar samples. Only one chunk
// is in flight at a time so large bounces do not queue dozens of copies.
export async function mp3(buffer, bitrate = 192000, progress = () => {}) {
  const worker = new Worker(new URL('../vendor/mp3/encoder.worker.js', import.meta.url));
  let nextId = 0;
  function request(type, data) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timeout = setTimeout(() => reject(new Error('MP3 encoder timed out. Try WAV.')), 30000);
      worker.onmessage = ({ data: response }) => {
        if (response.id !== id) return;
        clearTimeout(timeout);
        if (response.success) resolve(response.data);
        else reject(response.error || new Error('MP3 encoding failed.'));
      };
      worker.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('Could not start the MP3 encoder. Try WAV.'));
      };
      worker.postMessage({ id, command: { type, data } }, data?.audioData ? [data.audioData] : []);
    });
  }
  try {
    const { numberOfChannels, sampleRate, length } = buffer;
    await request('init', { numberOfChannels, sampleRate, bitrate });
    const planes = Array.from({ length: numberOfChannels }, (_, c) => buffer.getChannelData(c));
    const parts = [];
    for (let start = 0; start < length; start += 46080) {
      const numberOfFrames = Math.min(46080, length - start);
      const data = new Int16Array(numberOfChannels * numberOfFrames);
      for (let c = 0; c < numberOfChannels; c++)
        for (let i = 0; i < numberOfFrames; i++) data[c * numberOfFrames + i] = pcm16(planes[c][start + i]);
      const { encodedData } = await request('encode', { numberOfFrames, audioData: data.buffer });
      parts.push(encodedData);
      progress((start + numberOfFrames) / length);
    }
    parts.push((await request('flush')).flushedData);
    return new Blob(parts, { type: 'audio/mpeg' });
  } finally {
    worker.terminate();
  }
}
