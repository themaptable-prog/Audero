// Browser-independent, interleaved little-endian PCM, also used for recordings.
export function pcm16(value) {
  return Math.max(-32768, Math.min(32767, Math.round(value * 32768)));
}

export function wav(buffer) {
  const { numberOfChannels: channels, length, sampleRate } = buffer;
  const size = length * channels * 2;
  if (size > 0xffffffff - 36)
    throw new Error('This mix is too long for standard WAV. Export a smaller range.');
  const header = new DataView(new ArrayBuffer(44));
  const str = (at, s) => {
    for (let i = 0; i < s.length; i++) header.setUint8(at + i, s.charCodeAt(i));
  };
  const u16 = (at, n) => header.setUint16(at, n, true);
  const u32 = (at, n) => header.setUint32(at, n, true);
  str(0, 'RIFF');
  u32(4, 36 + size);
  str(8, 'WAVE');
  str(12, 'fmt ');
  u32(16, 16);
  u16(20, 1);
  u16(22, channels);
  u32(24, sampleRate);
  u32(28, sampleRate * channels * 2);
  u16(32, channels * 2);
  u16(34, 16);
  str(36, 'data');
  u32(40, size);
  const parts = [header];
  const planes = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  for (let base = 0; base < length; base += 65536) {
    const frames = Math.min(65536, length - base);
    const data = new DataView(new ArrayBuffer(frames * channels * 2));
    for (let c = 0; c < channels; c++) {
      const plane = planes[c];
      for (let n = 0; n < frames; n++) data.setInt16(2 * (n * channels + c), pcm16(plane[base + n]), true);
    }
    parts.push(data);
  }
  return new Blob(parts, { type: 'audio/wav' });
}
