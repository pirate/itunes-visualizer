import { MusicRuntime } from './runtime.js';
import { ObjCRuntime } from './objc.js';
import { BlocksRuntime } from './blocks.js';
import { DispatchRuntime } from './dispatch.js';
import { loadAccelerate } from './native_accelerate.js';
import { loadMath } from './native_math.js';
import { WebGPURenderer } from './webgpu.js';
import { installMetal } from './metal.js';
import { MusicEngine } from './engine.js';
import { createWaveforms } from './waveform.js';
import { createDeltafields } from './deltafield.js';
import { createDeltafields as createCartesian } from './cartesian.js';

/** Load the packaged original Classic engine and initialize its native factory. */
export async function createVisualizer(canvas, { baseURL = new URL('./', import.meta.url), width = canvas.clientWidth || canvas.width, height = canvas.clientHeight || canvas.height, scale = 1 } = {}) {
  const base = new URL(baseURL, import.meta.url);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const revision = new URL(import.meta.url).searchParams.get('v');
  const read = async url => {
    // Keep the interpreter and snapshots in the same deployment as this host;
    // independently cached WASM can otherwise expose an incompatible CPU ABI.
    url = new URL(url);
    if (revision) url.searchParams.set('v', revision);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Cannot load ${url}: HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    // Static hosts serve .gz assets without Content-Encoding; other servers
    // decompress them automatically. Detect the actual bytes to handle both.
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      return new Uint8Array(await new Response(new Blob([bytes]).stream()
        .pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    }
    return bytes;
  };
  const compressed = url => read(new URL(`${url.pathname}.gz${url.search}`, url));
  const text = async name => new TextDecoder().decode(await compressed(new URL(name, base)));
  const [wasm, image, imports, classes, methods, strings, resources] = await Promise.all([
    read(new URL('music.wasm', base)), compressed(new URL('Music.arm64e.bin', base)),
    text('Music.arm64e.imports.tsv'), text('objc-classes.tsv'), text('objc-methods.tsv'),
    text('Music.strings.json'), text('Music.resources.json'),
  ]);
  const { instance } = await WebAssembly.instantiate(wasm);
  const runtime = new MusicRuntime(instance.exports, image, imports);
  const objc = new ObjCRuntime(runtime);
  const blocks = new BlocksRuntime(runtime, objc);
  const dispatch = new DispatchRuntime(runtime, blocks);
  objc.loadClasses(classes, methods);
  objc.loadBundle(JSON.parse(strings), JSON.parse(resources));
  await loadAccelerate(runtime, new URL('accelerate/', base), wasm, compressed);
  await loadMath(runtime, new URL('math/', base), wasm, compressed);
  // Critters repeats the same float calculations for twelve related waves.
  // Its traced evaluator preserves Music's constants, rounding and pen bytes;
  // comparing all outputs against the original function verifies this shortcut.
  createWaveforms(runtime).install();
  const polar = createDeltafields(runtime), cartesian = createCartesian(runtime);
  dispatch.applyFunction = (invoke, context, index) => polar.apply(invoke, context, index) || cartesian.apply(invoke, context, index);
  const fontSet = globalThis.document?.fonts ?? globalThis.fonts;
  if (!fontSet) throw new Error('Browser font loading is unavailable');
  // The native CoreText bridge requests these exact faces. Load their original
  // glyphs before the factory measures or renders any help/FPS text.
  await Promise.all([['Menlo-Regular', 'Menlo-Regular'], ['.SFNS-Bold', 'SFNS-Bold'], ['Helvetica', 'Helvetica']].map(async ([family, file]) => {
    const face = new FontFace(family, await read(new URL(`fonts/${file}.woff2`, base)));
    await face.load();
    fontSet.add(face);
  }));
  const shaderDirectory = new URL('metal/', base);
  if (revision) shaderDirectory.searchParams.set('v', revision);
  const renderer = await WebGPURenderer.create(shaderDirectory);
  try {
    const host = installMetal(objc, renderer, canvas);
    const engine = new MusicEngine(runtime, objc, dispatch, host);
    engine.renderer = renderer;
    // MusicEngine owns all original module initializers and the TForce factory;
    // this loader supplies assets and OS interfaces without duplicating startup.
    await engine.init({ width, height, scale });
    return engine;
  } catch (error) {
    renderer.device.destroy();
    throw error;
  }
}
