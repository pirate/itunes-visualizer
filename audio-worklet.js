/** Collect the native visualizer's 512-frame stereo PCM input blocks. */
class StereoPCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(1024);
    this.frames = 0;
    this.generation = 0;
    this.port.onmessage = ({ data }) => {
      // Source changes must never combine the end of one track or microphone
      // capture with the beginning of another in the same native FFT block.
      this.generation = data.generation;
      this.frames = 0;
    };
  }

  process(inputs, outputs) {
    const channels = inputs[0];
    if (!channels.length) { this.frames = 0; return true; }
    const left = channels[0], right = channels[1] ?? left;
    const output = outputs[0];
    output[0].set(left);
    output[1].set(right);
    for (let index = 0; index < left.length; index++) {
      this.samples[this.frames * 2] = left[index];
      this.samples[this.frames * 2 + 1] = right[index];
      if (++this.frames === 512) {
        this.port.postMessage({ generation: this.generation, samples: this.samples }, [this.samples.buffer]);
        this.samples = new Float32Array(1024);
        this.frames = 0;
      }
    }
    return true;
  }
}
registerProcessor('stereo-pcm', StereoPCM);
