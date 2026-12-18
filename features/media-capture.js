// No microphone access happens here. The same PCM path handles video and live input.
const worklets = new WeakMap();

async function processor(context, channels, receive) {
  if (context.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    try {
      if (!worklets.has(context)) {
        const url = new URL('./media-worklet.js', import.meta.url);
        worklets.set(context, context.audioWorklet.addModule(url.href));
      }
      await worklets.get(context);
      const node = new AudioWorkletNode(context, 'audero-sample-capture', {
        channelCount: channels,
        channelCountMode: 'explicit',
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { channels },
      });
      let finish;
      node.port.onmessage = ({ data }) => (data ? receive(data) : finish?.());
      return {
        node,
        start: () => node.port.postMessage('start'),
        end: () =>
          new Promise((resolve) => {
            finish = resolve;
            node.port.postMessage('stop');
            // A suspended audio thread can no longer acknowledge the final chunk.
            setTimeout(resolve, 350);
          }),
        dispose: () => {
          node.port.postMessage('stop');
          node.port.close();
        },
      };
    } catch {
      // Older browsers or embedded pages may disallow worklet modules.
    }
  }
  if (!context.createScriptProcessor) throw Error('Audio capture is unavailable in this browser.');
  const node = context.createScriptProcessor(2048, channels, 1);
  let enabled = false;
  node.onaudioprocess = ({ inputBuffer }) => {
    if (enabled) receive(Array.from({ length: channels }, (_, i) => inputBuffer.getChannelData(i).slice()));
  };
  return {
    node,
    start: () => {
      enabled = true;
    },
    end: () => {
      enabled = false;
    },
    dispose: () => {
      enabled = false;
      node.onaudioprocess = null;
    },
  };
}

export async function capture(context, source, channels = 1) {
  let frames = 0,
    closed = false;
  const chunks = [];
  const writer = await processor(context, channels, (chunk) => {
    if (closed) return;
    chunks.push(chunk);
    frames += chunk[0].length;
  });
  // The processor writes silence to the output. A second mute avoids mic feedback.
  const silence = context.createGain();
  silence.gain.value = 0;
  source.connect(writer.node).connect(silence).connect(context.destination);
  function dispose() {
    if (closed) return;
    closed = true;
    source.disconnect(writer.node);
    writer.dispose();
    writer.node.disconnect();
    silence.disconnect();
    chunks.length = 0;
  }
  return {
    start: writer.start,
    dispose,
    async finish() {
      if (closed) return;
      try {
        await writer.end();
        if (closed) return;
        if (!frames) throw Error('No audio was captured. Please try again.');
        const buffer = context.createBuffer(channels, frames, context.sampleRate);
        let offset = 0;
        for (const chunk of chunks) {
          chunk.forEach((data, i) => buffer.copyToChannel(data, i, offset));
          offset += chunk[0].length;
        }
        return buffer;
      } finally {
        dispose();
      }
    },
  };
}

export function monitor(input, canvas) {
  const analyser = input.context.createAnalyser();
  analyser.fftSize = 1024;
  input.connect(analyser);
  const data = new Float32Array(analyser.fftSize),
    g = canvas.getContext('2d');
  let frame;
  function draw() {
    analyser.getFloatTimeDomainData(data);
    const { width, height } = canvas;
    g.clearRect(0, 0, width, height);
    g.lineWidth = 3;
    g.strokeStyle = getComputedStyle(canvas).color;
    g.beginPath();
    data.forEach((value, index) => g.lineTo((index * width) / data.length, ((1 - value) * height) / 2));
    g.stroke();
    frame = requestAnimationFrame(draw);
  }
  draw();
  return () => {
    cancelAnimationFrame(frame);
    input.disconnect(analyser);
  };
}
