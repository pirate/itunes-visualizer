import { MusicRuntime } from '../music/runtime.js';
import { loadMath } from '../music/native_math.js';
import { ObjCRuntime } from '../music/objc.js';
import { installGForceHost, bindFunction } from './runtime.js';
import { GForceFileSystem, openGForceStorage } from './filesystem.js';
import { installThreads } from './threads.js';
import { installWebGL } from './webgl.js';
import { installColorizer } from './colorizer.js';
import { installPixels } from './pixels.js';
import { installMatrixOperations } from './matrix.js';
import { installFieldOperations } from './field.js';
import { installRemap } from './remap.js';
import { installPalette } from './palette.js';
import { installGraphicsQualityDefault } from './quality.js';
import { createGForceAudio } from './audio.js';
import { createGForceEvents } from './events.js';

/** Load the original 5.9.8 bundle and attach its OpenGL renderer to WebGL. */
export async function createVisualizer(canvas, {baseURL = new URL('./', import.meta.url), width = canvas.width, height = canvas.height, scale = 1, storage, fullscreen} = {}) {
  const base = new URL(baseURL, import.meta.url);
  const revision = new URL(import.meta.url).searchParams.get('v');
  const read = async name => {
    const url = new URL(name, base);
    if (revision) url.searchParams.set('v', revision);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Cannot load ${name}: HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  };
  const text = async name => new TextDecoder().decode(await read(name));
  const fontSet = globalThis.document?.fonts ?? globalThis.fonts;
  if (!fontSet) throw new Error('Browser font loading is unavailable');
  // The font does not depend on the executable snapshot. Fetch and decode it
  // with the other assets instead of adding another cold network round trip.
  const [wasm, image, imports, resources, manifest, standaloneOptions, standaloneParameters, face] = await Promise.all([
    read('../music/music.wasm'), read('G-Force.arm64.bin.gz'), text('G-Force.arm64.imports.tsv.gz'),
    text('resources.json.gz').then(JSON.parse), text('manifest.json').then(JSON.parse),
    text('Standalone.options.txt.gz'), read('Standalone.parameters.bin.gz'),
    (async () => {
      // ReplayWeb.page rewrites FontFace sources as CSS. A URL source keeps
      // the original font loadable in both direct and archived playback.
      const url = new URL('SFNS.woff2', base);
      if (revision) url.searchParams.set('v', revision);
      const font = new FontFace('.AppleSystemUIFont', `url("${url}")`, {weight: '1 1000'});
      return font.load();
    })(),
  ]);
  // Preserve the native glyphs and variable weight/optical-size axes on hosts
  // whose system-ui font is different from AppKit's original SFNS face.
  fontSet.add(face);
  const {instance} = await WebAssembly.instantiate(wasm);
  const runtime = new MusicRuntime(instance.exports, image, imports), objc = new ObjCRuntime(runtime);
  const filesystem = new GForceFileSystem(runtime, resources, objc);
  storage ??= await openGForceStorage();
  await storage.restore(filesystem);
  installGForceHost(runtime, objc, {hostUUID: storage.hostUUID});
  installGraphicsQualityDefault(runtime);
  const math = await loadMath(runtime, new URL('../music/math/', base), wasm, url => read(new URL(url.pathname + '.gz', url)));
  const threads = installThreads(runtime, {objc});
  const pixels = await installPixels(runtime);
  const matrix = installMatrixOperations(runtime, math, bindFunction);
  const field = installFieldOperations(runtime, math);
  const remap = await installRemap(runtime);
  const palette = await installPalette(runtime);
  canvas.width = width; canvas.height = height;
  const renderer = installWebGL(runtime, canvas);
  const colorizer = await installColorizer(runtime, renderer, filesystem);
  if (!(scale >= 1 && Number.isFinite(scale))) throw new Error('Invalid backing scale');
  const context = objc.object('NSOpenGLContext', {view: 0n});
  const view = scale === 1 ? 0n : installView(runtime, objc, renderer, width, height, scale);
  // Attach flag 0x10 tells the original engine that the host owns the context.
  // WebGL already keeps that canvas context current for every supplied GL call.
  const currentContexts = new Map();
  // NSOpenGL's current context belongs to a pthread. The original guard saves
  // and restores it around rendering; a process-wide value would lose that
  // distinction when a filesystem or flow-field worker runs between frames.
  objc.on('NSOpenGLContext.class', 'currentContext', () => currentContexts.get(runtime.currentThreadID) ?? 0n);
  objc.on('NSOpenGLContext.class', 'clearCurrentContext', () => { currentContexts.delete(runtime.currentThreadID); return 0; });
  objc.on('NSOpenGLContext', 'makeCurrentContext', record => { currentContexts.set(runtime.currentThreadID, record.pointer); return 0; });
  objc.on('NSOpenGLContext', 'CGLContextObj', record => record.pointer);
  objc.on('NSOpenGLContext', 'flushBuffer', () => { renderer.gl.flush(); return 0; });
  objc.on('NSOpenGLContext', 'setValues:forParameter:', (record, [values, parameter]) => {
    // Original 0x161b98 sets NSOpenGLContextParameterSwapInterval (222).
    // Browser presentation already follows requestAnimationFrame; preserve the
    // context's requested interval while WebGL owns the actual buffer swap.
    if (parameter !== 222n) throw new Error(`Unsupported NSOpenGL context parameter ${parameter}`);
    record.value.swapInterval = runtime.view.getInt32(runtime.offset(values, 4), true);
  });

  const rt = runtime, pointer = address => rt.view.getBigUint64(rt.offset(address, 8), true);
  const out = rt.allocate(16);
  let audioBlocks = [], queuedFrames = 0, audioRate = 44100;
  let handle, api, input;
  const invoke = (offset, args = [], maximum = 1000000000) => rt.callAsync(pointer(api + BigInt(offset)), args, maximum);
  try {
    for (const initializer of manifest.initializers) await rt.callAsync(BigInt(initializer));
    let result = await rt.callAsync(BigInt(manifest.entrypoints.GetSSVisualAPI), [20, out]);
    if (result) throw new Error(`GetSSVisualAPI: ${result}`);
    api = pointer(out);
    input = await createGForceAudio(rt);
    const callback = rt.bind('browser_host_callback', async () => {
      const message = rt.cpu.get_x(1), request = rt.cpu.get_x(2);
      // Standalone's FSFlags=2 delegates fullscreen to its host. FSHt carries
      // the requested boolean in x2; return the actual browser operation result.
      if (message === 0x46534874n && fullscreen) return fullscreen(request !== 0n);
      if (message === 0x47657453n) {
        // AudioWorklet messages can arrive while the interpreted reader yields.
        // Apply a complete capture update before entering that reader so it
        // never sees half of an old ring buffer and half of a new one.
        const blocks = audioBlocks; audioBlocks = []; queuedFrames = 0;
        for (const block of blocks) input.push(block.samples, block.sampleRate, 2);
        return input.fill(request);
      }
      return 55012;
    });
    // Use the shipped Standalone host's real options. Only its audio ownership
    // changes: the browser supplies microphone PCM through GetS, whereas the
    // macOS Standalone opens CoreAudio itself when HostAudio is zero.
    const optionsBytes = new TextEncoder().encode(standaloneOptions.replace('HostAudio=0', 'HostAudio=1') + '\nAltPath="/gforce"\0');
    const options = rt.allocate(optionsBytes.length);
    rt.bytes.set(optionsBytes, rt.offset(options));
    result = await invoke(0x60, [out, 0, callback, 0, options]);
    handle = rt.view.getUint32(rt.offset(out), true); rt.free(options);
    if (result || !handle) throw new Error(`G-Force Create: ${result}`);
    // Original Standalone 0x6430..6444 sends this encoded parameter block after
    // Create. Keep the engine's validation and trial/edition checks unchanged;
    // omitting the host message incorrectly selects its Visual API developer UI.
    const parameters = rt.allocate(standaloneParameters.length);
    rt.bytes.set(standaloneParameters, rt.offset(parameters));
    try { await invoke(0x88, [handle, 0x41455073, parameters, 0]); }
    finally { rt.free(parameters); }

    const attach = async (w, h) => {
      const rect = rt.allocate(16);
      if (view) Object.assign(objc.get(view).value, {width: w, height: h});
      // Standalone passes an NSView with flags0x80002 and an empty rectangle.
      // Original AutoUpdateContextRect computes physical bounds and scale from
      // bounds/convertSizeToBacking; a context-only attachment always keeps1.
      (view ? [0, 0, 0, 0] : [0, 0, w, h]).forEach((value, index) => rt.view.setInt32(rt.offset(rect) + index * 4, value, true));
      let status;
      try { status = await invoke(0x70, [handle, view || context, rect, view ? 0x80002 : 16]); }
      finally { rt.free(rect); }
      if (status) throw new Error(`G-Force Attach: ${status}`);
    };
    await attach(width, height);
    const events = createGForceEvents(rt, packet => invoke(0x88, [handle, 0x45766e74, packet, 0]));
    // Cocoa's global pointer has a bottom-left origin in logical points. The
    // browser canvas supplies the virtual window origin; native callers use it
    // for cursor movement and subtract the window origin for context menus.
    objc.on('NSEvent.class', 'mouseLocation', () => {
      rt.writeFloat(events.position.x, 0, true);
      rt.writeFloat(canvas.height / scale - events.position.y, 1, true);
    });
    return {
      runtime, objc, filesystem, threads, renderer, pixels, math, matrix, field, remap, palette, colorizer,
      // The initial Draw builds fonts and Python state before a usable field
      // exists. Feedback processing marks actual image rendering, including
      // the original fallback for layouts outside the accelerated path.
      get ready() { return remap.calls + remap.fallback > 0; },
      audio(samples, {sampleRate = 48000} = {}) {
        audioRate = sampleRate;
        audioBlocks.push({samples, sampleRate}); queuedFrames += samples.length / 2;
        // The native reader uses at most a quarter second of capture history.
        // Keep that recent window if an expensive preset delays the next draw.
        while (audioBlocks.length > 1 && queuedFrames - audioBlocks[0].samples.length / 2 >= sampleRate / 4) {
          queuedFrames -= audioBlocks.shift().samples.length / 2;
        }
      },
      resetAudio() {
        // A new capture source must not inherit the previous track's analysis
        // window. Queue silence through the same serialized GetS update path.
        const frames = Math.ceil(audioRate / 4);
        audioBlocks = [{samples: new Float32Array(frames * 2), sampleRate: audioRate}]; queuedFrames = frames;
      },
      async tick() { await invoke(0x80, [handle, 0, 0]); return true; },
      async resize(w, h) { await invoke(0x78, [handle]); renderer.resize(w, h); await attach(w, h); },
      key: events.key,
      keyCharacters: events.keyCharacters,
      // VisEngineView0x10000a350 sends logical view points to SSEvent, even
      // when AutoUpdateContextRect has enlarged the drawable for Retina.
      pointer: event => events.pointer({...event, x: event.x / scale, y: event.y / scale}),
      async dispose() {
        await invoke(0x78, [handle]); await invoke(0x68, [handle]);
        await rt.callAsync(BigInt(manifest.entrypoints.ReleaseSSVisualAPI), [api]);
        await input.dispose(); await storage.flush(filesystem); threads.close(); field.dispose(); renderer.dispose();
      },
    };
  } catch (error) { threads.close(); field.dispose(); renderer.dispose(); throw error; }
}

/** NSView backing conversion used by the original Standalone Retina path. */
function installView(rt, objc, renderer, width, height, scale) {
  const view = objc.object('NSView', {width, height, scale, wantsBestResolutionOpenGLSurface: false});
  objc.on('NSView', 'bounds', record => {
    [0, 0, record.value.width / record.value.scale, record.value.height / record.value.scale]
      .forEach((value, index) => rt.writeFloat(value, index, true));
  });
  objc.on('NSView', 'convertSizeToBacking:', record => {
    const width = rt.readFloat(0, true), height = rt.readFloat(1, true);
    rt.writeFloat(width * record.value.scale, 0, true); rt.writeFloat(height * record.value.scale, 1, true);
  });
  objc.on('NSView', 'setWantsBestResolutionOpenGLSurface:', (record, [enabled]) => {
    record.value.wantsBestResolutionOpenGLSurface = !!enabled;
  });
  objc.on('NSView', 'window', () => 0n);
  objc.on('NSView', 'canDraw', record => record.value.width > 0 && record.value.height > 0 && !renderer.gl.isContextLost() ? 1n : 0n);
  objc.on('NSOpenGLPixelFormat', 'initWithAttributes:', (record, [pointer]) => {
    // Preserve the requested native attribute list for context creation. The
    // actual color/depth/stencil storage belongs to the WebGL canvas context.
    const attributes = [];
    for (let index = 0; index < 50; index++) {
      const value = rt.view.getUint32(rt.offset(pointer + BigInt(index * 4), 4), true);
      if (!value) { record.value = {attributes}; return record.pointer; }
      attributes.push(value);
    }
    throw new Error('Unterminated NSOpenGLPixelFormat attributes');
  });
  objc.on('NSOpenGLContext', 'initWithFormat:shareContext:', async (record, [format, shared]) => {
    record.value = {format: await objc.retain(format), shared, view: 0n};
    record.dispose = () => objc.release(record.value.format);
    return record.pointer;
  });
  objc.on('NSOpenGLContext', 'view', record => record.value.view ?? 0n);
  objc.on('NSOpenGLContext', 'setView:', (record, [pointer]) => { record.value.view = pointer; });
  objc.on('NSOpenGLContext', 'clearDrawable', record => { record.value.view = 0n; });
  objc.on('NSOpenGLContext', 'update', record => {
    const state = record.value.view ? objc.get(record.value.view).value : null;
    if (state) renderer.resize(state.width, state.height);
  });
  return view;
}
