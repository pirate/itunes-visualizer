import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import createGForce from '../wasm/gforce.js';

const width = 320, height = 240;
// Emscripten mutates its options object; each instance must receive a new one.
const load = () => createGForce({ locateFile: name => fileURLToPath(new URL(`../wasm/${name}`, import.meta.url)) });
const module = await load();
assert.equal(module._gf_init(width, height, 42), 1);
const info = () => JSON.parse(module.UTF8ToString(module._gf_info()));
const initial = info();
assert.equal(initial.fps, 0, 'FPS must be initialized before the first timing sample');
for (const count of [initial.waveShapes, initial.colorMaps, initial.deltaFields, initial.particles]) {
  assert.ok(count > 0, 'Original effect files must be loaded from the data package');
}

let previous, changed = false, colored = 0;
function render(frame) {
  // Supply a bounded PCM signal at the same C ABI used by Web Audio. This checks
  // the actual original renderer without relying on a browser or network stream.
  const pcm = module._gf_pcm() / 4;
  for (let i = 0; i < 512; i++) module.HEAPF32[pcm + i] = Math.sin(i * .08 + frame * .1) * .6;
  const pointer = module._gf_render();
  assert.ok(pointer > 0 && pointer + width * height * 4 <= module.HEAPU8.length);
  const pixels = module.HEAPU8.slice(pointer, pointer + width * height * 4);
  colored = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    assert.equal(pixels[i + 3], 255);
    if (pixels[i] || pixels[i + 1] || pixels[i + 2]) colored++;
  }
  if (previous && !Buffer.from(previous).equals(Buffer.from(pixels))) changed = true;
  previous = pixels;
}
for (let frame = 0; frame < 30; frame++) render(frame);
assert.ok(colored > 100, 'Original renderer must produce visible output');
assert.ok(changed, 'Frames must change as PCM input and feedback change');

const counts = [initial.waveShapes, initial.deltaFields, initial.colorMaps];
for (let kind = 0; kind < 3; kind++) {
  const indices = process.argv.includes('--all-configs')
    ? Array.from({ length: counts[kind] }, (_, i) => i)
    : [0, Math.floor(counts[kind] / 2), counts[kind] - 1];
  for (const index of indices) {
    assert.ok(module.UTF8ToString(module._gf_config_name(kind, index)));
    assert.equal(module._gf_select(kind, index), 1);
    for (let frame = 0; frame < 5; frame++) render(frame);
  }
  assert.equal(module._gf_select(kind, counts[kind]), 0);
}

module._gf_key('F'.charCodeAt(0));
assert.equal(info().frozen, true);
const selection = ({ waveShape, deltaField, colorMap }) => ({ waveShape, deltaField, colorMap });
const saved = selection(info());
assert.equal(module._gf_preset(8, 1), 1);
module._gf_flush_prefs();
const preferences = module.FS.readFile('/home/web_user/.G-Force', { encoding: 'utf8' });
assert.ok(preferences.includes('SET8'));
module._gf_select(0, 0);
assert.equal(module._gf_preset(8, 0), 1);
assert.deepEqual(selection(info()), saved);
module._gf_shutdown();

// A fresh WASM instance models a full page reload: only the saved preference
// bytes survive, so this catches partial writes that same-instance tests miss.
const reloaded = await load();
reloaded.FS.writeFile('/home/web_user/.G-Force', preferences);
reloaded._gf_init(width, height, 123);
assert.equal(reloaded._gf_preset(8, 0), 1);
assert.deepEqual(selection(JSON.parse(reloaded.UTF8ToString(reloaded._gf_info()))), saved);
assert.ok(reloaded._gf_render() > 0);
reloaded._gf_shutdown();
console.log(`G-Force rendered PCM, cycled ${process.argv.includes('--all-configs') ? counts.reduce((a, b) => a + b, 0) : 9} original configs, and restored a preset in a fresh WASM instance.`);
