#!/usr/bin/env node
/** Exercise original Music code from the same compressed assets shipped to Pages. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { MusicRuntime } from '../wasm/music/runtime.js';
import { ObjCRuntime } from '../wasm/music/objc.js';
import { MusicEngine } from '../wasm/music/engine.js';
import { loadAccelerate } from '../wasm/music/native_accelerate.js';
import { loadMath } from '../wasm/music/native_math.js';
import { createWaveforms } from '../wasm/music/waveform.js';

const root = new URL('../public/music/', import.meta.url);
const read = async url => gunzipSync(await readFile(new URL(`${url.pathname}.gz`, url)));
const text = async name => new TextDecoder().decode(await read(new URL(name, root)));
const wasm = await readFile(new URL('music.wasm', root));
const { instance } = await WebAssembly.instantiate(wasm);
const runtime = new MusicRuntime(instance.exports, await read(new URL('Music.arm64e.bin', root)), await text('Music.arm64e.imports.tsv'));
const objc = new ObjCRuntime(runtime);
objc.loadClasses(await text('objc-classes.tsv'), await text('objc-methods.tsv'));
const tables = JSON.parse(await text('Music.strings.json'));
const resources = JSON.parse(await text('Music.resources.json'));
objc.loadBundle(tables, resources);
await loadAccelerate(runtime, new URL('accelerate/', root), wasm, read);

// Running the actual application initializer catches missing Foundation APIs
// and incompatible numeric-string maps without depending on macOS in CI.
const pool = objc.pushAutoreleasePool();
await runtime.callAsync(0x1017562b8n);
assert.equal(await runtime.callAsync(0x101755838n), 0n);
assert.equal(await runtime.callAsync(0x101757d70n, [0n]), 0n);
const dictionary = runtime.view.getBigUint64(runtime.offset(0x1021dfcf8n), true);
const localized = objc.get(dictionary).value.entries;
const mapping = resources['LocalizableStringsMap.plist'];
assert.equal(localized.size, Object.keys(mapping).length);
for (const [key, id] of Object.entries(mapping)) {
  assert.equal(objc.string(localized.get(BigInt(id)).value), tables.Localizable[key] ?? key);
}
for (const [key, id] of Object.entries(mapping).filter(([key]) => /visualizer|frame rate|preset/i.test(tables.Localizable[key] ?? '')).slice(0, 8)) {
  assert.equal(objc.string(await runtime.callAsync(0x101758218n, [id])), tables.Localizable[key] ?? key);
}
await objc.popAutoreleasePool(pool);

await runtime.callAsync(0x1008e74b4n);
await runtime.callAsync(0x100cff404n);
const engine = new MusicEngine(runtime, objc, { drain: async () => {} }, null);
engine.object = runtime.allocate(0x2e08);
await runtime.callAsync(0x100cdf3c0n, [engine.object, 0n, 0n], 10000000, () => {
  runtime.writeFloat(2, 0, true);
  runtime.writeFloat(0, 1, true);
});
const objectOffset = runtime.offset(engine.object);
assert.equal(runtime.view.getFloat64(objectOffset + 0x28, true), 2, 'Original constructor backing scale');
for (const offset of [0x8a0, 0x8f0, 0x8e8, 0x900]) assert.equal(runtime.view.getFloat64(objectOffset + offset, true), 0, 'Original initial clock');

// The factory registers commands through slot17 and builds both help pages
// through slot28. Exercise those original methods without requiring a GPU so
// a missing bundle string or Foundation bridge cannot silently empty Help.
await engine.virtual(17);
await engine.virtual(28, [0, 0]);
await engine.virtual(28, [0, 1]);
const helpMode = runtime.view.getUint32(objectOffset + 0x68, true);
runtime.view.setUint32(objectOffset + 0x68, 1, true);
const help = objc.string(await engine.virtual(33));
assert.match(help, /F\tToggle frame rate display\n/, 'Original first help page');
runtime.view.setUint32(objectOffset + 0x68, 2, true);
const moreHelp = objc.string(await engine.virtual(33));
assert.match(moreHelp, /M\tSelect config mode\n/, 'Original second help page');
assert.match(moreHelp, /C\tDisplay current config\n/, 'Original configuration shortcut');
runtime.view.setUint32(objectOffset + 0x68, helpMode, true);

// The browser owns the active visualizer instead of Music's library/player
// manager. Match its registered instance and empty current-track shared_ptr;
// original start/stop must run without entering the whole Music application.
engine.manager = runtime.allocate(0x140);
runtime.bytes.fill(0, runtime.offset(engine.manager), runtime.offset(engine.manager) + 0x140);
runtime.view.setBigUint64(runtime.offset(engine.manager + 0x70n), engine.object, true);
runtime.view.setBigUint64(runtime.offset(0x1021e9b90n), engine.manager, true);
runtime.view.setBigInt64(runtime.offset(0x1021e9b98n), -1n, true);
await engine.virtual(22);
assert.equal(runtime.bytes[objectOffset + 0x18], 1, 'Original playback stop');
await engine.virtual(20);
assert.equal(runtime.bytes[objectOffset + 0x18], 0, 'Original playback start');
assert.deepEqual(runtime.logs, [], 'Original help and playback must not emit assertions');
console.log('PASS original help pages and playback start/stop');

engine.audioManager = runtime.allocate(40);
runtime.bytes.fill(0, runtime.offset(engine.audioManager), runtime.offset(engine.audioManager) + 40);
engine.pcm = runtime.allocate(4096);
engine.visualData = runtime.allocate(2050);

// Silence and a Nyquist signal have exact expected packed FFT values. Distinct
// stereo channels also catch accidental downmixing and PCM stride errors.
const pcm = new Float32Array(1024);
for (let index = 0; index < 512; index++) pcm[index * 2 + 1] = index % 2 ? -0.5 : 0.5;
await engine.audio(pcm, { milliseconds: 1234 });
const data = runtime.offset(engine.visualData);
assert.ok(runtime.bytes.subarray(data + 1, data + 513).every(value => value === 128));
assert.ok(runtime.bytes.subarray(data + 1026, data + 1282).every(value => value === 0));
for (let index = 0; index < 512; index++) assert.equal(runtime.bytes[data + 513 + index], index % 2 ? 65 : 191);
assert.ok(runtime.bytes.subarray(data + 1538, data + 1793).every(value => value === 0));
assert.equal(runtime.bytes[data + 1793], 255);
assert.equal(runtime.view.getUint32(objectOffset + 0x898, true), 1234);
assert.equal(runtime.autoreleasePools.length, 0);
assert.deepEqual(runtime.logs, [], 'Original code must not emit assertion failures');
console.log(`PASS original constructor, ${localized.size} localized strings, stereo PCM conversion and original Accelerate FFT`);

// The optimized evaluators must retain every output byte of the extracted
// function, including the pen's low-byte wrap and untouched record padding.
// Use the same original libm entrypoints on both sides to catch coefficient,
// float-rounding and ABI mistakes independently of browser presentation.
await loadMath(runtime, new URL('math/', root), wasm, read);
const waveforms = createWaveforms(runtime);
const context = runtime.allocate(24), samples = runtime.allocate(1024);
const point = runtime.allocate(24), expected = runtime.allocate(24), functor = runtime.allocate(256);
const co = runtime.offset(context), so = runtime.offset(samples), po = runtime.offset(point), eo = runtime.offset(expected), fo = runtime.offset(functor);
runtime.view.setBigUint64(co, samples, true);
for (let i = 0; i < 256; i++) runtime.view.setFloat32(so + i * 4, pcm[i * 2 + 1], true);
runtime.view.setUint32(fo + 0xc4, 0x12345678, true);
runtime.call(0x100cf7930n, [functor]);
let compared = 0;
for (const [original, count, evaluate] of [
  [0x100cf4af4n, 12, () => waveforms.critters(context, point)],
  [0x100cf7800n, 1, () => waveforms.bigAndBanded(context, point)],
  [0x100cf797cn, 2, () => waveforms.randomCorridor(functor, context, point)],
]) {
  for (let wave = 0; wave < count; wave++) {
    let s = 0;
    for (let index = 0; index < 256; index++) {
      runtime.view.setFloat32(co + 16, pcm[index * 2 + 1], true);
      runtime.bytes.fill(0xa5, po, po + 24);
      runtime.view.setFloat32(po, s, true);
      runtime.view.setUint32(po + 4, wave, true);
      runtime.bytes.copyWithin(eo, po, po + 24);
      runtime.call(original, [functor, context, expected]);
      evaluate();
      assert.deepEqual(runtime.bytes.slice(po, po + 24), runtime.bytes.slice(eo, eo + 24), `Waveform 0x${original.toString(16)}, wave ${wave}, sample ${index}`);
      s = Math.fround(s + Math.fround(1 / 255));
      compared++;
    }
  }
}
console.log(`PASS ${compared} original WaveShape evaluations`);
