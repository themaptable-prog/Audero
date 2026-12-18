// Group render quanta into larger messages before sending PCM to the editor.
class SampleCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.channels = options.processorOptions.channels;
    this.allocate();
    this.recording = false;
    this.done = false;
    this.port.onmessage = ({ data }) => {
      if (data === 'start') this.recording = true;
      if (data === 'stop') {
        this.flush();
        this.port.postMessage(null);
        this.done = true;
      }
    };
  }
  allocate() {
    this.data = Array.from({ length: this.channels }, () => new Float32Array(4096));
    this.index = 0;
  }
  flush() {
    if (!this.index) return;
    const chunk = this.data.map((channel) => channel.subarray(0, this.index));
    this.port.postMessage(
      chunk,
      chunk.map((channel) => channel.buffer)
    );
    this.allocate();
  }
  process([input]) {
    if (this.done) return false;
    if (!this.recording || !input.length) return true;
    const n = input[0].length;
    for (let i = 0; i < n; ) {
      const size = Math.min(n - i, this.data[0].length - this.index);
      for (let c = 0; c < this.channels; c++) {
        const source = input[c] || input[0];
        this.data[c].set(source.subarray(i, i + size), this.index);
      }
      i += size;
      this.index += size;
      if (this.index === this.data[0].length) this.flush();
    }
    return true;
  }
}
registerProcessor('audero-sample-capture', SampleCapture);
