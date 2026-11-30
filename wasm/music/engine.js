/** Host calls into the installed Music image's original Classic visualizer. */
const initialized = new WeakSet();

export class MusicEngine {
  constructor(runtime, objc, dispatch, host) {
    this.runtime = runtime;
    this.objc = objc;
    this.dispatch = dispatch;
    this.host = host;
    this.object = 0n;
    this.pending = Promise.resolve();
    this.timestamp = 0;
  }

  enqueue(action) {
    // AudioWorklet messages, keyboard events, and animation callbacks can arrive
    // while an original Metal method awaits a WebGPU result. Their guest CPU
    // registers and input buffers must never be shared by concurrent calls.
    const operation = this.pending.then(async () => {
      // AppKit provides an autorelease pool around each native event. Keep its
      // lifetime through original dispatch completions: their retained GPU and
      // callback objects must survive until the guest finishes using them.
      const pool = this.objc.pushAutoreleasePool();
      try {
        const result = await action();
        await this.dispatch.drain();
        return result;
      } finally {
        await this.objc.popAutoreleasePool(pool);
      }
    });
    this.pending = operation.catch(() => {});
    return operation;
  }

  async virtual(slot, args = [], setup, maximum = 10000000) {
    if (!this.object) throw new Error('Classic visualizer is not initialized');
    const runtime = this.runtime;
    const vtable = runtime.view.getBigUint64(runtime.offset(this.object, 8), true);
    const address = runtime.view.getBigUint64(runtime.offset(vtable + BigInt(slot * 8), 8), true);
    return runtime.callAsync(address, [this.object, ...args], maximum, setup);
  }

  async initializeView(width, height) {
    const runtime = this.runtime, view = this.host.view;
    if (this.objc.get(view).type !== 'VisualizerMetalClientView') {
      throw new Error('Classic requires its original VisualizerMetalClientView');
    }
    // This original NSView initializer chooses its Metal device and constructs
    // every overlay layer, including FPSLayer and the keyboard-help text layer.
    // Their native types and constraints matter: original keyboard callbacks
    // locate those layers themselves, so a generic MTKView cannot substitute.
    const result = await runtime.callAsync(0x100e63344n, [view, this.objc.selector('initWithFrame:')], 10000000, () => {
      [0, 0, width, height].forEach((value, index) => runtime.writeFloat(value, index, true));
    });
    if (result !== view) throw new Error('Original visualizer view initialization failed');
  }

  init({ width, height, scale = 1 }) {
    return this.enqueue(async () => {
      if (this.object) throw new Error('Classic visualizer is already initialized');
      if (![width, height, scale].every(value => Number.isFinite(value) && value > 0)) {
        throw new Error('Invalid visualizer dimensions or backing scale');
      }
      const runtime = this.runtime;
      if (!initialized.has(runtime)) {
        // These original module initializers establish the Mach time conversion
        // and register the original WaveShape/FlowField/ColorMap factories.
        await runtime.callAsync(0x1008e74b4n);
        await runtime.callAsync(0x100cff404n);
        // The shared localization service registers a shutdown callback. Music
        // initializes that registry and its mutex during application startup;
        // skipping those original calls leaves a valid string map but produces
        // an IsLockValid assertion when its destructor is registered.
        await runtime.callAsync(0x1017562b8n);
        const service = await runtime.callAsync(0x101755838n);
        if (service !== 0n) throw new Error(`Original shared service initialization failed: ${BigInt.asIntN(32, service)}`);
        initialized.add(runtime);
      }
      // Music's application startup loads LocalizableStringsMap.plist and
      // resolves its numeric IDs through the bundle's original string table.
      // TForce's help builder depends on this shared service, so execute its
      // real initializer before entering the visualizer factory.
      const localization = await runtime.callAsync(0x101757d70n, [0n]);
      if (localization !== 0n) throw new Error(`Original localization initialization failed: ${BigInt.asIntN(32, localization)}`);
      await this.initializeView(width, height);
      this.delegate = runtime.allocate(16);
      this.commands = runtime.allocate(16);
      this.rect = runtime.allocate(32);
      this.text = runtime.allocate(512);
      this.audioManager = runtime.allocate(40);
      this.pcm = runtime.allocate(4096);
      this.visualData = runtime.allocate(2050);
      for (const [pointer, size] of [[this.rect, 32], [this.audioManager, 40], [this.visualData, 2050]]) {
        const offset = runtime.offset(pointer, size);
        runtime.bytes.fill(0, offset, offset + size);
      }
      // Original MTKViewPlatformVisualizerDelegate and VisLayerCommandReceiver
      // contain only their vtable and the receiving NSView. Preserve their real
      // methods so keyboard callbacks and renderer construction remain native.
      runtime.view.setBigUint64(runtime.offset(this.delegate), 0x102021c08n, true);
      runtime.view.setBigUint64(runtime.offset(this.delegate) + 8, this.host.view, true);
      runtime.view.setBigUint64(runtime.offset(this.commands), 0x102021c48n, true);
      runtime.view.setBigUint64(runtime.offset(this.commands) + 8, this.host.view, true);
      runtime.view.setFloat64(runtime.offset(this.rect) + 16, width, true);
      runtime.view.setFloat64(runtime.offset(this.rect) + 24, height, true);
      // Native drawInMTKView: passes its logical CGRect and window backing scale
      // through T_VisualPlugInObj to this factory. d0 is backingScaleFactor;
      // d1 is the initial clock value (zero), not a display refresh rate. The
      // base constructor stores them at +0x28 and +0x8a0 respectively.
      // Original bitmap resampling at 0x100cfe738 visits every backing pixel.
      // Retina initialization exceeds the normal per-frame instruction budget.
      this.object = await runtime.callAsync(0x100ce4a90n, [this.rect, 0n, this.delegate, 0n], 100000000, () => {
        runtime.writeFloat(scale, 0, true);
        runtime.writeFloat(0, 1, true);
      });
      if (!this.object) throw new Error('Original Classic factory failed');
      // Music's visualizer manager keeps the active PlatformVisualizer at
      // +0x70. Native help/config commands retrieve its original strings through
      // vtable slots 33/32. Register this browser-hosted instance there; running
      // Music's manager constructor would instead enumerate AppKit plug-ins and
      // access the desktop application's global window and playback services.
      this.manager = runtime.allocate(0x140);
      runtime.bytes.fill(0, runtime.offset(this.manager), runtime.offset(this.manager) + 0x140);
      runtime.view.setBigUint64(runtime.offset(this.manager) + 0x70, this.object, true);
      runtime.view.setBigUint64(runtime.offset(0x1021e9b90n), this.manager, true);
      runtime.view.setBigInt64(runtime.offset(0x1021e9b98n), -1n, true);
      return this.object;
    });
  }

  tick({ rate = 0, time = 0 } = {}) {
    return this.enqueue(async () => {
      if (!this.object) throw new Error('Classic visualizer is not initialized');
      if (![0, 1, 2].includes(rate) || !Number.isFinite(time) || time < 0) throw new Error('Invalid frame timing');
      const runtime = this.runtime;
      // drawInMTKView: first asks PlatformVisualizer to update its own elapsed
      // time, FPS filter, and frame limiter. A zero time requests the Mach clock.
      const due = await runtime.callAsync(0x100e8e8f4n, [this.object, rate], 10000000, () => runtime.writeFloat(time, 0, true));
      if (!due) return false;
      await this.virtual(4, [rate]);
      // TForce itself creates MetalDrawPhase, encodes all original passes, and
      // flushes/presents it. Dispatch completion blocks must run before reuse.
      return true;
    });
  }

  resize(width, height) {
    return this.enqueue(async () => {
      if (![width, height].every(value => Number.isFinite(value) && value > 0)) throw new Error('Invalid visualizer dimensions');
      // AppKit updates the view and root layer before notifying the engine;
      // native resource rebuilding can query that new logical frame immediately.
      this.host.resize(width, height);
      await this.virtual(2, [], () => {
        this.runtime.writeFloat(width, 0, true);
        this.runtime.writeFloat(height, 1, true);
      }, 100000000);
    });
  }

  audio(interleaved, { milliseconds = 0 } = {}) {
    if (!(interleaved instanceof Float32Array) || interleaved.length !== 1024 || !interleaved.every(Number.isFinite)) {
      return Promise.reject(new Error('Audio input must contain 512 finite stereo float32 frames'));
    }
    if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > 0xffffffff) return Promise.reject(new Error('Invalid audio playback time'));
    const samples = interleaved.slice();
    return this.enqueue(async () => {
      if (!this.object) throw new Error('Classic visualizer is not initialized');
      const runtime = this.runtime;
      const offset = runtime.offset(this.pcm, 4096);
      for (let index = 0; index < samples.length; index++) runtime.view.setFloat32(offset + index * 4, samples[index], true);
      const dataOffset = runtime.offset(this.visualData, 2050);
      runtime.bytes[dataOffset] = 2;
      runtime.bytes[dataOffset + 1025] = 2;
      // Execute the original SIMD PCM-to-waveform converter and complete FFT
      // producer. Windowing, scaling, packing, and byte quantization belong to
      // Music/Accelerate and are never reproduced by the browser host.
      await runtime.callAsync(0x1016c5f18n, [this.pcm, this.visualData + 1n, this.visualData + 513n]);
      await runtime.callAsync(0x100e5fc24n, [this.audioManager, 0, this.visualData, this.pcm, 2]);
      await runtime.callAsync(0x100e5fc24n, [this.audioManager, 1, this.visualData, this.pcm + 4n, 2]);
      this.timestamp = (this.timestamp + 1) >>> 0 || 1;
      // This is precisely the input transfer performed by Music's
      // sendVisualData:withTimeStampID:atTime: at 0x100e63ff0..0x100e6401c.
      // Only the public audio payload, its new-data flag, timestamp, and current
      // playback milliseconds are supplied; slot 23 processes them natively.
      const destination = runtime.offset(this.object + 0x90n, 2050);
      runtime.bytes.copyWithin(destination, dataOffset, dataOffset + 2050);
      runtime.bytes[runtime.offset(this.object + 0x892n, 1)] = 1;
      runtime.view.setUint32(runtime.offset(this.object + 0x894n, 4), this.timestamp, true);
      runtime.view.setUint32(runtime.offset(this.object + 0x898n, 4), milliseconds, true);
      await this.virtual(23, [this.timestamp]);
      return this.timestamp;
    });
  }

  key(text) {
    return this.enqueue(async () => {
      if (!this.object) throw new Error('Classic visualizer is not initialized');
      if (typeof text !== 'string' || text.length < 1 || text.length > 255) return false;
      const runtime = this.runtime;
      const offset = runtime.offset(this.text, text.length * 2);
      for (let index = 0; index < text.length; index++) runtime.view.setUint16(offset + index * 2, text.charCodeAt(index), true);
      // sendTextInput: supplies UTF-16 length/data, zero modifiers, and the
      // original command receiver. The engine performs its own case conversion
      // and dispatch; unsupported keys are returned as unhandled.
      const handled = await this.virtual(6, [text.length, this.text, 0, this.commands]);
      return handled !== 0n;
    });
  }

  overlays(layer) {
    return this.enqueue(async () => {
      if (!layer) throw new Error('A native layer host is required');
      // Keep the two original post-frame methods separate until the CoreText
      // and CALayer OS interfaces are installed by the browser host.
      await this.virtual(10, [layer]);
      await this.virtual(11, [layer]);
    });
  }
}
