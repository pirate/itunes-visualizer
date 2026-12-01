/** Supply microphone PCM to G-Force 5.9.8's original AudioSource implementation. */
export async function createGForceAudio(runtime) {
  const rt = runtime, source = rt.allocate(0x240), capture = rt.allocate(0x190);
  const u32 = (pointer, value) => { const offset = rt.offset(pointer, 4); rt.view.setUint32(offset, value, true); };
  const u64 = (pointer, value) => { const offset = rt.offset(pointer, 8); rt.view.setBigUint64(offset, value, true); };
  rt.bytes.fill(0, rt.offset(source), rt.offset(source) + 0x240);
  rt.bytes.fill(0, rt.offset(capture), rt.offset(capture) + 0x190);
  await rt.callAsync(0x100188640n, [source]);
  // The native OS-audio reader distinguishes device capture from its built-in
  // synthetic sources with source+0x138 > 2. Only the host-owned capture buffer
  // is supplied here; 0x188d30 retains the original PCM selection, windowing,
  // downsampling and spectral evaluator at 0x19d634.
  u64(source + 0x60n, capture);
  u32(source + 0x138n, 3);
  let buffer = 0n, capacity = 0, length = 0, rate = 0, disposed = false;

  function push(samples, sampleRate, channels = 2) {
    if (disposed) throw new Error('G-Force audio has been disposed');
    if (!(samples instanceof Float32Array) || ![1, 2].includes(channels) || samples.length % channels) {
      throw new Error('G-Force audio requires mono or interleaved stereo Float32 PCM');
    }
    if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 384000) throw new Error('Invalid PCM sample rate');
    if (sampleRate !== rate) {
      if (buffer) rt.free(buffer);
      // The original capture reader caps its analysis window at one quarter
      // second. Keep that entire history rather than resampling it to the
      // requested waveform length (normally 255 samples).
      rate = sampleRate; capacity = Math.ceil(rate / 4); length = 0;
      buffer = rt.allocate(capacity * 4);
      u64(capture + 0x150n, buffer);
      u32(capture + 0x10n, rate);
    }
    const frames = samples.length / channels, incoming = Math.min(frames, capacity);
    const retained = Math.min(length, capacity - incoming);
    const offset = rt.offset(buffer);
    const data = new Float32Array(rt.bytes.buffer, rt.bytes.byteOffset + offset, capacity);
    data.copyWithin(0, length - retained, length);
    for (let i = 0; i < incoming; i++) {
      const index = (frames - incoming + i) * channels;
      data[retained + i] = channels === 1 ? samples[index]
        : Math.fround(Math.fround(samples[index] + samples[index + 1]) * 0.5);
    }
    length = retained + incoming;
    // Present the chronological history as a contiguous capture ring ending
    // at its write position. The original reader handles short startup buffers.
    u32(capture + 0x17cn, length);
    u32(capture + 0x180n, length);
  }

  push(new Float32Array(0), 44100, 1);
  return {
    push,
    async fill(request) {
      if (disposed) throw new Error('G-Force audio has been disposed');
      // GetS supplies its own capacities and current FFT parameters. Preserve
      // those settings and let the original function populate both arrays and
      // produced counts. This nested call must preserve the invoking engine.
      const offset = rt.offset(request, 64);
      if (rt.view.getUint32(offset, true) < 64) throw new Error('Invalid GetS audio request');
      return rt.callNestedAsync(0x100188d30n, [source, request], 100000000);
    },
    async dispose() {
      if (disposed) return;
      // Capture storage belongs to the browser adapter. Detach it before the
      // original destructor releases its own FFT tables and sample buffers.
      u64(source + 0x60n, 0n);
      await rt.callAsync(0x1001884acn, [source]);
      rt.free(buffer); rt.free(capture); rt.free(source);
      disposed = true;
    },
  };
}
