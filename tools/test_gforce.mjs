#!/usr/bin/env node
/** Run the original G-Force trial and native audio oracle from packaged assets. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { MusicRuntime } from '../wasm/music/runtime.js';
import { ObjCRuntime } from '../wasm/music/objc.js';
import { loadMath } from '../wasm/music/native_math.js';
import { installGForceHost, bindFunction } from '../wasm/gforce/runtime.js';
import { installFieldOperations } from '../wasm/gforce/field.js';
import { installMatrixOperations } from '../wasm/gforce/matrix.js';
import { installRemap } from '../wasm/gforce/remap.js';
import { installPalette } from '../wasm/gforce/palette.js';
import { installGraphicsQualityDefault } from '../wasm/gforce/quality.js';
import { GForceFileSystem } from '../wasm/gforce/filesystem.js';
import { installThreads } from '../wasm/gforce/threads.js';
import { createGForceAudio } from '../wasm/gforce/audio.js';

const root = new URL('../public/gforce/', import.meta.url);
const read = async url => gunzipSync(await readFile(new URL(`${url.pathname}.gz`, url)));
const text = async name => new TextDecoder().decode(await read(new URL(name, root)));
const manifest = JSON.parse(await readFile(new URL('manifest.json', root)));
const wasm = await readFile(new URL('../music/music.wasm', root));
const { instance } = await WebAssembly.instantiate(wasm);
const runtime = new MusicRuntime(instance.exports, await read(new URL('G-Force.arm64.bin', root)), await text('G-Force.arm64.imports.tsv'));
const objc = new ObjCRuntime(runtime);
new GForceFileSystem(runtime, JSON.parse(await text('resources.json')), objc);
installGForceHost(runtime, objc, {hostUUID: Uint8Array.from([0x91, 0xef, 0x7e, 0xc3, 0xa0, 0x5a, 0x40, 0x54, 0x9d, 0x1f, 0xa5, 0x77, 0xd1, 0x22, 0x35, 0x6b])});
const math = await loadMath(runtime, new URL('../music/math/', root), wasm, read);
const threads = installThreads(runtime, {objc});
installGraphicsQualityDefault(runtime);
const rt = runtime, pointer = address => rt.view.getBigUint64(rt.offset(address, 8), true);
const u32 = (address, value) => rt.view.setUint32(rt.offset(address, 4), value, true);
const u64 = (address, value) => rt.view.setBigUint64(rt.offset(address, 8), value, true);
try {
  for (const initializer of manifest.initializers) await rt.callAsync(BigInt(initializer));
  const out = rt.allocate(16);
  assert.equal(await rt.callAsync(BigInt(manifest.entrypoints.GetSSVisualAPI), [20, out]), 0n);
  const api = pointer(out);
  assert.ok(api);
  let input;
  const callback = rt.bind('test_host_callback', () => {
    if (rt.cpu.get_x(1) === 0x47657453n) return input.fill(rt.cpu.get_x(2));
    return 55012;
  });
  const standaloneOptions = await text('Standalone.options.txt');
  const optionsText = new TextEncoder().encode(standaloneOptions.replace('HostAudio=0', 'HostAudio=1') + '\nAltPath="/gforce"\0');
  const options = rt.allocate(optionsText.length); rt.bytes.set(optionsText, rt.offset(options));
  assert.equal(await rt.callAsync(pointer(api + 0x60n), [out, 0, callback, 0, options], 1000000000), 0n);
  const handle = rt.view.getUint32(rt.offset(out), true);
  assert.ok(handle, 'Original Create produces a visualizer handle');
  const parametersBytes = await read(new URL('Standalone.parameters.bin', root)), parameters = rt.allocate(parametersBytes.length);
  rt.bytes.set(parametersBytes, rt.offset(parameters));
  await rt.callAsync(pointer(api + 0x88n), [handle, 0x41455073, parameters, 0]);
  rt.free(parameters);

  const names = [...threads.threads.values()].map(thread => thread.name);
  for (const name of ['PixelFlowSection', 'FlowFieldWorker', 'SSFSThread - Local']) assert.ok(names.includes(name), `Original ${name} worker`);
  console.log(`PASS original G-Force ${manifest.version} ${manifest.distribution} initializers, GetSSVisualAPI and Create`);

  // Create defers Python startup until after the first rendered frame. Invoke
  // that original engine state handler so this CPU-only test also exercises
  // its unchanged Python path/environment setup and bundled module imports.
  const engine = pointer(pointer(0x1002bf6e0n) + BigInt(handle & 15) * 0x78n + 0x18n);
  assert.equal(await rt.callAsync(0x10016f388n, [engine]), 2n, 'Fresh native preferences select Moderate');
  assert.equal(await rt.callAsync(0x1001e805cn, [engine, 2], 1000000000), 6n);
  assert.equal(await rt.callAsync(0x1000bd04cn), 1n, 'Original Py_IsInitialized');
  const modules = await rt.callAsync(0x1000e17e0n); // PyImport_GetModuleDict
  for (const name of ['sys', 'os', 'SoundSpectrumBaseInternal', 'SoundSpectrum', 'GForce']) {
    const bytes = new TextEncoder().encode(name + '\0'), key = rt.allocate(bytes.length);
    rt.bytes.set(bytes, rt.offset(key));
    assert.ok(await rt.callAsync(0x100026250n, [modules, key]), `Original Python module ${name}`);
    rt.free(key);
  }
  console.log('PASS original Python startup and SoundSpectrum/GForce module initialization');


  // This short stereo radio capture and expected arrays were evaluated by the
  // actual 5.9.8 bundle's AudioSource on macOS (audio.m regenerates the oracle).
  // Keep native outputs, not an FFT formula in the test: its frequency spacing,
  // window lengths and short-buffer behavior differ from Music's audio path.
  const fixtureRoot = new URL('fixtures/gforce/', import.meta.url);
  // Native dylib output includes the matrix metadata and every float bit.
  // Exercise the installed entry trampolines, not just their JS handlers, so
  // original scalar fallback and ownership/broadcast helpers are covered too.
  const matrixExpected = await read(new URL('matrix.bin', fixtureRoot));
  installMatrixOperations(rt, math, bindFunction);
  const matrix = async (width, height, scaled, transpose) => {
    const value = rt.allocate(64), offset = rt.offset(value);
    rt.bytes.fill(0, offset, offset + 64);
    rt.view.setUint32(offset + 24, 0x76, true); rt.view.setFloat64(offset + 32, 1, true);
    await rt.callAsync(0x100191404n, [value, width, height]);
    const data = rt.offset(pointer(value));
    for (let i = 0; i < width * height; i++) rt.view.setFloat32(data + i * 4, (i % 1001 - 500) / 23, true);
    if (scaled) {
      rt.view.setUint32(offset + 24, 0x1076, true);
      rt.view.setFloat64(offset + 32, 1.125, true); rt.view.setFloat64(offset + 40, -0.332, true);
    }
    if (transpose) for (const index of [8, 16]) {
      const first = rt.view.getInt32(offset + index, true);
      rt.view.setInt32(offset + index, rt.view.getInt32(offset + index + 4, true), true);
      rt.view.setInt32(offset + index + 4, first, true);
    }
    return value;
  };
  let matrixBytes = 0;
  for (const entry of [0x100193ad4n, 0x100193c98n, 0x100193e5cn, 0x100194020n, 0x1001941e4n, 0x1001943a8n, 0x10019485cn, 0x100194a20n, 0x100194be4n])
    for (const [width, height] of [[1, 1], [1, 19], [17, 1], [19, 13], [31, 5], [67, 41]])
      for (const scaled of [false, true]) for (const transpose of [false, true]) for (const alias of [false, true]) {
        const source = await matrix(width, height, scaled, transpose), destination = alias ? source : await matrix(1, 1, false, false);
        await rt.callAsync(entry, [destination, source]);
        const offset = rt.offset(destination), actual = new Uint8Array(40 + width * height * 4), view = new DataView(actual.buffer);
        actual.set(rt.bytes.slice(offset + 8, offset + 48));
        const columns = rt.view.getInt32(offset + 8, true), rows = rt.view.getInt32(offset + 12, true);
        const strideX = rt.view.getInt32(offset + 16, true), strideY = rt.view.getInt32(offset + 20, true), data = rt.offset(pointer(destination));
        for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
          view.setUint32(40 + (y * columns + x) * 4, rt.view.getUint32(data + (y * strideY + x * strideX) * 4, true), true);
        }
        assert.deepEqual(actual, new Uint8Array(matrixExpected.subarray(matrixBytes, matrixBytes + actual.length)), `Native matrix ${entry.toString(16)} ${width}x${height}, scaled=${scaled}, transpose=${transpose}, alias=${alias}`);
        matrixBytes += actual.length;
        for (const object of new Set([source, destination])) {
          await rt.callAsync(0x100191160n, [object]);
          rt.free(object);
        }
      }
  // The binary dispatcher retains its original planner, independently scaled
  // operands, broadcasts and destination aliases. Native fixtures include all
  // three operand orders; atan2/pow are deliberately not commutative.
  const binaryShapes = [[1,1,1,1], [1,1,17,7], [17,7,1,1], [17,1,1,7], [17,7,17,7], [19,13,7,5], [1,19,1,19]];
  for (const operation of [0x70, 0x71, 0x72, 0x50, 0x51, 0x56, 0x57]) for (const [aw, ah, bw, bh] of binaryShapes)
    for (let scaled = 0; scaled < 4; scaled++) for (const transpose of [false, true]) for (let alias = 0; alias < 3; alias++) {
      const left = await matrix(aw, ah, scaled & 1, transpose), right = await matrix(bw, bh, scaled & 2, transpose);
      const a = rt.offset(pointer(left)), b = rt.offset(pointer(right));
      for (let i = 0; i < aw * ah; i++) rt.view.setFloat32(a + i * 4, (i % 37 - 18) / 7, true);
      for (let i = 0; i < bw * bh; i++) rt.view.setFloat32(b + i * 4, (i % 17 - 8) / 3, true);
      if (scaled & 2) {
        rt.view.setFloat64(rt.offset(right) + 32, .75, true); rt.view.setFloat64(rt.offset(right) + 40, .217, true);
      }
      const destination = alias === 1 ? left : alias === 2 ? right : await matrix(1, 1, false, false);
      await rt.callAsync(0x10019617cn, [operation, destination, left, right]);
      const offset = rt.offset(destination), columns = rt.view.getInt32(offset + 8, true), rows = rt.view.getInt32(offset + 12, true);
      const actual = new Uint8Array(40 + columns * rows * 4), view = new DataView(actual.buffer);
      actual.set(rt.bytes.slice(offset + 8, offset + 48));
      const strideX = rt.view.getInt32(offset + 16, true), strideY = rt.view.getInt32(offset + 20, true), data = rt.offset(pointer(destination));
      for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++)
        view.setUint32(40 + (y * columns + x) * 4, rt.view.getUint32(data + (y * strideY + x * strideX) * 4, true), true);
      assert.deepEqual(actual, new Uint8Array(matrixExpected.subarray(matrixBytes, matrixBytes + actual.length)), `Native binary matrix ${operation.toString(16)} ${aw}x${ah}/${bw}x${bh}, scaled=${scaled}, transpose=${transpose}, alias=${alias}`);
      matrixBytes += actual.length;
      for (const object of new Set([left, right, destination])) {
        await rt.callAsync(0x100191160n, [object]);
        rt.free(object);
      }
    }
  assert.equal(matrixBytes, matrixExpected.length);
  console.log(`PASS 432 unary and 1176 binary native matrix operations, ${matrixBytes} byte-exact metadata/output bytes`);

  // field.S sets the original loop ABI and lets its own epilogue return.
  // Compare every packed byte (including padding) and the original row counter
  // against the macOS dylib, across polar/Cartesian and prior-field blending.
  const fieldExpected = await read(new URL('field.bin', fixtureRoot));
  const fieldWrapperBytes = await read(new URL('field-wrapper.bin', fixtureRoot));
  const fieldWrapper = rt.allocate(fieldWrapperBytes.length); rt.bytes.set(fieldWrapperBytes, rt.offset(fieldWrapper));
  const fieldOperations = installFieldOperations(rt, math);
  let fieldBytes = 0;
  for (const width of [4, 7, 31, 128]) for (const format of [4, 6]) for (const polar of [0, 1])
    for (const blend of [0, 1, 2]) for (const steps of [[1,1,1], [0,1,0], [1,0,1], [2,3,2]]) {
      const allocated = [], memory = size => { const p = rt.allocate(size); allocated.push(p); rt.bytes.fill(0, rt.offset(p), rt.offset(p) + size); return p; };
      const field = memory(0xc0), prior = memory(0xc0), row = 3, height = 7, stride = (width & ~3) * format;
      const priorFormat = blend === 2 ? 6 : 4, priorStride = (width & ~3) * priorFormat;
      const output = memory(stride * height + 8), old = memory(priorStride * height + 8);
      rt.bytes.fill(0xa5, rt.offset(output), rt.offset(output) + stride * height + 8);
      for (let i = 0; i < priorStride * height + 8; i++) rt.bytes[rt.offset(old) + i] = (i * 73 + 29) & 255;
      const a = memory(384 * 4), b = memory(384 * 4), z = memory(384 * 4), step = memory(12), geometry = memory(12);
      for (let i = 0; i < 384; i++) {
        rt.view.setFloat32(rt.offset(a) + i * 4, (i % 41 - 20) / 7, true);
        rt.view.setFloat32(rt.offset(b) + i * 4, (i % 31 - 15) / 3, true);
        rt.view.setFloat32(rt.offset(z) + i * 4, (i % 9 - 2) / 5, true);
      }
      for (let i = 0; i < 3; i++) { u32(step + BigInt(i * 4), steps[i]); rt.view.setFloat32(rt.offset(geometry) + i * 4, [.317, .017, .013][i], true); }
      for (const [offset, value] of [[0x28,format],[0x78,row],[0x94,width],[0x98,height],[0x9c,stride]]) u32(field + BigInt(offset), value);
      rt.bytes[rt.offset(field) + 0x7c] = polar;
      rt.view.setFloat32(rt.offset(field) + 0x8c, .013, true); rt.view.setFloat32(rt.offset(field) + 0xb8, 1.37, true);
      u64(field + 0xa0n, output); u64(field + 0xa8n, blend ? z : 0n); u64(field + 0xb0n, prior);
      u32(prior + 0x28n, priorFormat); u32(prior + 0x9cn, priorStride); u64(prior + 0xa0n, old);
      const result = await rt.callAsync(fieldWrapper, [0x10014db28n, field, a, b, z, step, geometry]);
      const actual = new Uint8Array(8 + stride * height + 8), view = new DataView(actual.buffer);
      view.setUint32(0, Number(result), true); view.setUint32(4, rt.view.getUint32(rt.offset(field + 0x78n), true), true);
      actual.set(rt.bytes.subarray(rt.offset(output), rt.offset(output) + stride * height + 8), 8);
      assert.deepEqual(actual, new Uint8Array(fieldExpected.subarray(fieldBytes, fieldBytes + actual.length)), `Native FlowField row width=${width}, format=${format}, polar=${polar}, blend=${blend}, steps=${steps}`);
      fieldBytes += actual.length;
      for (const pointer of allocated) rt.free(pointer);
    }
  fieldOperations.dispose(); rt.free(fieldWrapper);
  assert.equal(fieldBytes, fieldExpected.length);
  console.log(`PASS 192 native FlowField row conversions, ${fieldBytes} byte-exact packed coordinates and progress`);

  // remap.m calls the actual dylib function. Check its complete destination,
  // including untouched rows/padding, through the installed guest entry hook.
  const remapExpected = await read(new URL('remap.bin', fixtureRoot));
  const remapStatistics = await installRemap(rt);
  let remapState = 598, remapBytes = 0, remapCases = 0;
  const random = () => remapState = (Math.imul(remapState, 1664525) + 1013904223) >>> 0;
  const zero = size => {
    const address = rt.allocate(size), offset = rt.offset(address, size);
    rt.bytes.fill(0, offset, offset + size); return address;
  };
  const section = zero(0x1c0), owner = zero(0x630), fieldObject = zero(0xa8), previousObject = zero(0xa8);
  const sourceImage = zero(0x20), targetImage = zero(0x20);
  u64(section + 0x50n, sourceImage); u64(section + 0x58n, targetImage); u64(section + 0x80n, owner); u64(owner + 0x618n, fieldObject);
  for (const format of [4, 6]) for (const morph of [false, true])
    for (const width of [1, 2, 3, 4, 7, 16, 31, 64, 129])
      for (const [index, weight] of [0, 1, 1023, 2048, 4095, 4096].entries()) {
        const height = 3 + index * 3, sourceWidth = format === 6 ? 2053 : 53, sourceHeight = 23;
        const sourceStride = sourceWidth + 5, targetStride = width + 7;
        const first = index % 2, last = height - Number(index % 3 === 0), fieldStride = (width & ~3) * format;
        const source = zero(sourceStride * sourceHeight), target = zero(targetStride * height);
        const field = zero(fieldStride * height + 8), previous = zero(fieldStride * height + 8);
        for (let i = 0; i < sourceStride * sourceHeight; i++) rt.bytes[rt.offset(source) + i] = random() >>> 24;
        rt.bytes.fill(0xa7, rt.offset(target), rt.offset(target) + targetStride * height);
        const coordinate = (offset, value) => {
          if (format === 4) rt.view.setInt16(offset, value, true);
          else for (let byte = 0; byte < 3; byte++) rt.bytes[offset + byte + 1] = value >> (byte * 8);
        };
        for (const data of [field, previous]) for (let y = 0; y < height; y++) for (let x = 0; x < (width & ~3); x++) {
          const offset = rt.offset(data) + y * fieldStride + x * format, unit = format === 4 ? 16 : 256;
          let cx = random() % ((sourceWidth + 4) * unit) - 2 * unit, cy = random() % ((sourceHeight + 4) * unit) - 2 * unit;
          if (x % 13 === 0) cx = 0;
          if (x % 17 === 0) cy = (sourceHeight - 1) * unit - 1;
          coordinate(offset, cx); coordinate(offset + (format === 4 ? 2 : 3), cy);
        }
        for (const [image, stride, columns, rows, data] of [[sourceImage, sourceStride, sourceWidth, sourceHeight, source], [targetImage, targetStride, width, height, target]]) {
          u32(image + 4n, stride); u32(image + 8n, columns); u32(image + 12n, rows); u64(image + 20n, data);
        }
        for (const [object, data] of [[fieldObject, field], [previousObject, previous]]) {
          u32(object + 0x28n, format); u32(object + 0x9cn, fieldStride); u64(object + 0xa0n, data);
        }
        u64(owner + 0x628n, morph ? previousObject : 0n);
        u32(section + 0x60n, first); u32(section + 0x64n, last); u32(section + 0x78n, weight);
        await rt.callAsync(0x10014e458n, [section]);
        const actual = rt.bytes.slice(rt.offset(target), rt.offset(target) + targetStride * height);
        assert.deepEqual(actual, new Uint8Array(remapExpected.subarray(remapBytes, remapBytes + actual.length)), `Native remap: format=${format}, morph=${morph}, width=${width}, weight=${weight}`);
        assert.equal(pointer(section + 0x68n), field + BigInt(fieldStride * first));
        assert.equal(pointer(section + 0x70n), morph ? previous + BigInt(fieldStride * first) : 0n);
        assert.equal(rt.bytes[rt.offset(section) + 0x1b8], 0, 'Original section finished');
        remapBytes += actual.length; remapCases++;
        for (const allocation of [source, target, field, previous]) rt.free(allocation);
      }
  assert.equal(remapBytes, remapExpected.length); assert.equal(remapStatistics.calls, remapCases); assert.equal(remapStatistics.fallback, 0);
  assert.equal(remapStatistics.wasm, remapCases, 'All native remap cases execute the shared-memory WASM loop');
  for (const allocation of [section, owner, fieldObject, previousObject, sourceImage, targetImage]) rt.free(allocation);
  console.log(`PASS ${remapCases} native feedback remaps, ${remapBytes} byte-exact output bytes and section state`);

  // Native palette.m exercises all 256 intensity indices, odd widths, row
  // padding and both original eight-bit format codes. Compare the entire
  // destination so writing beyond the visible pixels cannot pass unnoticed.
  const paletteExpected = await read(new URL('palette.bin', fixtureRoot));
  const paletteStatistics = await installPalette(rt);
  let paletteState = 598, paletteBytes = 0, paletteCases = 0;
  const nextColor = () => paletteState = (Math.imul(paletteState, 1664525) + 1013904223) >>> 0;
  for (const width of [0, 1, 2, 3, 4, 7, 16, 31, 64, 129, 256, 1280]) for (let variant = 0; variant < 4; variant++) {
    const height = variant * 3 + 1, sourceStride = width + 3, targetStride = width * 4 + 12;
    const source = rt.allocate(sourceStride * height), target = rt.allocate(targetStride * height), colors = rt.allocate(1024);
    const sourceImage = rt.allocate(48), targetImage = rt.allocate(48), palette = rt.allocate(48);
    for (let i = 0; i < 256; i++) u32(colors + BigInt(i * 4), nextColor());
    for (let i = 0; i < sourceStride * height; i++) rt.bytes[rt.offset(source) + i] = i % 256;
    rt.bytes.fill(0xa7, rt.offset(target), rt.offset(target) + targetStride * height);
    u32(sourceImage, variant & 1 ? 0xa208 : 0x7208); u32(sourceImage + 4n, sourceStride); u32(sourceImage + 8n, width); u32(sourceImage + 12n, height);
    u64(sourceImage + 0x14n, source); u64(sourceImage + 0x1cn, palette);
    u32(targetImage, 0x3920); u32(targetImage + 4n, targetStride); u32(targetImage + 8n, width); u32(targetImage + 12n, height); u64(targetImage + 0x14n, target);
    u32(palette, 0x3920); u32(palette + 8n, 256); u64(palette + 0x14n, colors);
    assert.equal(await rt.callAsync(0x1001bb038n, [sourceImage, targetImage, 0x50001]), 0n);
    const actual = rt.bytes.slice(rt.offset(target), rt.offset(target) + targetStride * height);
    assert.deepEqual(actual, new Uint8Array(paletteExpected.subarray(paletteBytes, paletteBytes + actual.length)), `Native palette width=${width}, variant=${variant}`);
    paletteBytes += actual.length; paletteCases++;
    for (const allocation of [source, target, colors, sourceImage, targetImage, palette]) rt.free(allocation);
  }
  assert.equal(paletteBytes, paletteExpected.length); assert.equal(paletteStatistics.calls, paletteCases); assert.equal(paletteStatistics.fallback, 0);
  console.log(`PASS ${paletteCases} native palette conversions, ${paletteBytes} byte-exact output bytes`);

  const pcm = await read(new URL('pcm.f32', fixtureRoot));
  const expected = await read(new URL('audio.f32', fixtureRoot));
  const pcmView = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const request = rt.allocate(64), params = rt.allocate(24), wave = rt.allocate(4096), spectrum = rt.allocate(4096);
  u32(request, 64); u64(request + 8n, wave); u64(request + 24n, params); u64(request + 32n, spectrum);
  for (const [index, value] of [120, 5500, 8, 0.02, 0.07].entries()) rt.view.setFloat32(rt.offset(params) + index * 4, value, true);
  let compared = 0;
  for (const [rate, frames, waveCount, bins, linear] of [
    [48000, 4096, 255, 128, 0], [48000, 512, 511, 64, 0],
    [44100, 128, 255, 128, 0], [48000, 12000, 256, 256, 1],
    [32000, 4096, 31, 31, 0], [96000, 16000, 512, 256, 0],
  ]) {
    u32(request + 4n, waveCount); u32(request + 20n, bins); u32(params + 20n, linear);
    for (const block of [0, 2]) {
      const audio = input = await createGForceAudio(rt);
      const samples = new Float32Array(frames * 2);
      for (let i = 0; i < samples.length; i++) samples[i] = pcmView.getFloat32((block * 1024 + i) * 4, true);
      // Feed consecutive microphone-sized blocks, including a partial final
      // block, so the checked adapter must preserve capture history correctly.
      for (let i = 0; i < samples.length; i += 1024) audio.push(samples.subarray(i, i + 1024), rate, 2);
      rt.bytes.fill(0, rt.offset(wave), rt.offset(wave) + 4096);
      rt.bytes.fill(0, rt.offset(spectrum), rt.offset(spectrum) + 4096);
      // Enter through the actual GetS callback ABI on the main guest thread;
      // fill then nests the original reader exactly as a rendered frame does.
      assert.equal(await rt.callAsync(callback, [0, 0x47657453, request, 0]), 0n);
      assert.equal(rt.view.getUint32(rt.offset(request + 16n), true), Math.min(frames, waveCount), 'Native produced waveform count');
      assert.equal(rt.view.getUint32(rt.offset(request + 40n), true), bins, 'Native produced spectrum count');
      for (const [address, count] of [[wave, waveCount], [spectrum, bins]]) {
        const actual = rt.bytes.slice(rt.offset(address), rt.offset(address) + count * 4);
        assert.deepEqual(actual, new Uint8Array(expected.subarray(compared * 4, (compared + count) * 4)), `Native audio: ${rate}Hz, ${frames} samples, ${bins} bins, block ${block}`);
        compared += count;
      }
      await audio.dispose();
    }
  }
  assert.equal(compared * 4, expected.length);
  console.log(`PASS ${compared} byte-exact native audio values across 12 real-PCM blocks and six analysis configurations`);
  // Set and save a real user preference through the original Settings APIs.
  // Recreating the engine must load Best instead of applying our new default.
  const qualityString = rt.allocate(32), qualityValue = rt.allocate(5), qualityKey = rt.allocate(17);
  rt.bytes.fill(0, rt.offset(qualityString), rt.offset(qualityString) + 32);
  u64(qualityString, 0x100257a60n);
  rt.bytes.set(new TextEncoder().encode('Best\0'), rt.offset(qualityValue));
  rt.bytes.set(new TextEncoder().encode('Graphics.Quality\0'), rt.offset(qualityKey));
  await rt.callAsync(0x1001a5a90n, [qualityString, qualityValue, -1, 0]);
  await rt.callAsync(0x100178324n, [engine, qualityKey, 1, qualityString]);
  assert.equal(await rt.callAsync(0x10016f388n, [engine]), 3n, 'Original Settings updates quality');
  await rt.callAsync(0x10017a9a0n, [engine]);
  await rt.callAsync(pointer(api + 0x68n), [handle], 1000000000);
  assert.equal(await rt.callAsync(pointer(api + 0x60n), [out, 0, callback, 0, options], 1000000000), 0n);
  const restoredHandle = rt.view.getUint32(rt.offset(out), true);
  const restoredEngine = pointer(pointer(0x1002bf6e0n) + BigInt(restoredHandle & 15) * 0x78n + 0x18n);
  assert.equal(await rt.callAsync(0x10016f388n, [restoredEngine]), 3n, 'Saved user quality overrides browser default');
  await rt.callAsync(pointer(api + 0x68n), [restoredHandle], 1000000000);
  console.log('PASS original Moderate default and saved Best preference reload');
  await rt.callAsync(BigInt(manifest.entrypoints.ReleaseSSVisualAPI), [api]);
  assert.deepEqual(rt.logs, [], 'Original code must not emit assertions');
  console.log('PASS original Destroy and ReleaseSSVisualAPI');
} finally { threads.close(); }

// A background FlowField callback can become runnable while Draw awaits a
// nested guest call. Use unequal callback durations to finish the main child
// first: its suspended host import must not be entered again by the worker's
// nested drive. This previously stalled real rendering after several minutes.
{
  const {instance} = await WebAssembly.instantiate(wasm);
  const rt = new MusicRuntime(instance.exports,
    await readFile(new URL('fixtures/gforce/threads.bin', import.meta.url)), 'address\tsymbol\n', 16 * 1024 * 1024);
  const scheduler = installThreads(rt, {quantum: 5});
  try {
    const data = rt.allocate(288), offset = rt.offset(data);
    const names = ['pthread_mutex_init', 'pthread_cond_init', 'pthread_create', 'pthread_mutex_lock',
      'pthread_cond_wait', 'pthread_cond_signal', 'pthread_mutex_unlock', 'pthread_join', 'pthread_self', 'usleep'];
    const imported = name => [...rt.handlers.entries()].findLast(([, entry]) => entry.symbol === '_' + name)[0];
    names.forEach((name, i) => rt.view.setBigUint64(offset + 128 + i * 8, imported(name), true));
    rt.view.setBigUint64(offset + 208, 0x100000094n, true);
    let entries = 0;
    const callback = rt.bind('test_nested_pthreads', () => {
      assert.ok(++entries <= 2, 'A suspended host import must not be reentered');
      return rt.callNestedAsync(0x1000000f8n, [scheduler.current.id === 1n ? 3 : 500]);
    });
    rt.view.setBigUint64(offset + 232, callback, true);
    assert.equal(await rt.callAsync(0x100000000n, [data]), 0x1234n);
    assert.equal(entries, 2);
    assert.equal(rt.view.getBigUint64(offset + 240, true), 99n);
    assert.equal(rt.view.getUint32(offset + 120, true), 42);
    assert.equal(rt.view.getBigUint64(offset + 224, true), 2n);
    assert.equal(scheduler.mutexes.get(data).owner, null);
    const until = Date.now() + 10;
    rt.view.setBigInt64(offset + 256, BigInt(Math.floor(until / 1000)), true);
    rt.view.setBigInt64(offset + 264, BigInt(until % 1000) * 1000000n, true);
    rt.view.setBigUint64(offset + 272, imported('pthread_cond_timedwait'), true);
    assert.equal(await rt.callAsync(0x10000010cn, [data]), 60n);
    assert.equal(scheduler.mutexes.get(data).owner, null);
    console.log('PASS concurrent ARM64 pthread callbacks, independent contexts, condition wake, join and timeout');
  } finally { scheduler.close(); }
}
