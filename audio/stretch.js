// Streaming waveform similarity overlap-add for independently shifting recorded
// pitch and tempo. Work in the source's sample coordinates, with a shared lag
// across channels to keep the stereo image intact. Never mutate an asset.
export function* warpedChunks(ctx, audio, { first, last, offset, duration, speed, pitch, reverse, loop }) {
  const inputRate = audio.sampleRate,
    outputRate = ctx.sampleRate;
  const data = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) =>
    audio.getChannelData(i)
  );
  const length = last - first;
  if (length <= 0 || duration <= 0) return;
  const target = Math.ceil(duration * outputRate);
  const advance = (speed * inputRate) / outputRate;
  const step = (pitch * inputRate) / outputRate;
  const base = offset * inputRate;
  // A narrow crossfade for short recordings, up to 22ms for sustained sounds.
  const hop = Math.max(1, Math.min(Math.round(outputRate * 0.022), Math.floor(length / (2 * step))));
  const window = Float32Array.from({ length: hop }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / hop));
  const blockSize = Math.max(hop, Math.floor((outputRate * 0.2) / hop) * hop);
  const start = reverse ? last - 1 : first,
    sign = reverse ? -1 : 1;
  const wrap = (pos) => pos - Math.floor(pos / length) * length;
  // Always interpolate inside the selected region, even at a loop boundary.
  function read(channel, position) {
    const pos = loop ? wrap(position) : Math.max(0, Math.min(position, length - 1));
    const i = Math.floor(pos),
      j = i + 1 < length ? i + 1 : loop ? 0 : i;
    const a = data[channel][start + sign * i],
      b = data[channel][start + sign * j];
    return a + (b - a) * (pos - i);
  }

  // Prefer the closest lag matching the previous window. An error penalty for
  // large deviations prevents drift on sustained notes and near-silent input.
  function align(predicted, previous) {
    const radius = Math.min(Math.round(inputRate * 0.008), Math.floor(hop * step * 0.75));
    if (!radius) return predicted;
    const stride = Math.max(1, Math.round(inputRate / 7000));
    const samples = Math.max(1, Math.floor(hop / 32));
    const min = loop ? -radius : Math.max(-radius, -Math.floor(predicted));
    const max = loop ? radius : Math.min(radius, Math.floor(length - 1 - 2 * hop * step - predicted));
    const ref = [];
    let power = 0;
    for (let i = 0; i < hop; i += samples) {
      const v = read(0, previous + i * step);
      ref.push(v);
      power += v * v;
    }
    if (power < 1e-8) return predicted;
    let error = Infinity,
      best = 0;
    function tryLag(delta) {
      let diff = power * 0.035 * (delta / radius) ** 2;
      const test = predicted + delta;
      for (let j = 0; j < ref.length && diff < error; j++) {
        const v = read(0, test + j * samples * step) - ref[j];
        diff += v * v;
      }
      if (diff < error) {
        best = delta;
        error = diff;
      }
    }
    tryLag(0);
    for (let d = min; d <= max; d += stride) tryLag(d);
    const coarse = best;
    for (let d = Math.max(min, coarse - stride + 1); d <= Math.min(max, coarse + stride - 1); d++)
      tryLag(d);
    return predicted + best;
  }

  let prior = null;
  const sameSpeed = Math.abs(advance - step) < 1e-8;
  for (let n = 0; n < target; n += blockSize) {
    // Starting a native source elsewhere can detach an AudioBuffer's channel
    // views between yields. Reacquire those views instead of copying the file.
    for (let ch = 0; ch < data.length; ch++) {
      if (data[ch].length === 0) data[ch] = audio.getChannelData(ch);
    }
    const count = Math.min(target - n, blockSize);
    const buffer = ctx.createBuffer(data.length, count, outputRate);
    const planes = data.map((_, channel) => buffer.getChannelData(channel));
    if (sameSpeed || hop < 4) {
      for (let ch = 0; ch < data.length; ch++)
        for (let i = 0; i < count; i++) {
          planes[ch][i] = read(ch, base + (n + i) * advance);
        }
    } else {
      for (let j = 0; j < count; j += hop) {
        const position = base + (n + j) * advance;
        const predicted = loop
          ? wrap(position)
          : Math.max(0, Math.min(position, length - 1 - 2 * hop * step));
        const aligned = prior === null ? predicted : align(predicted, prior);
        const size = Math.min(hop, count - j);
        for (let ch = 0; ch < data.length; ch++)
          for (let i = 0; i < size; i++) {
            const v = read(ch, aligned + i * step);
            const prev = prior === null ? v : read(ch, prior + i * step);
            planes[ch][i + j] = prev + window[i] * (v - prev);
          }
        prior = aligned + hop * step;
      }
    }
    yield { offset: n / outputRate, buffer };
  }
}
