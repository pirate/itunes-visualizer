#!/usr/bin/env node
/** Compare the real Music FFT calls with the installed native Accelerate. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { MusicRuntime } from '../wasm/music/runtime.js';
import { loadAccelerate } from '../wasm/music/native_accelerate.js';
import { installAccelerate } from '../wasm/music/accelerate.js';

const root = new URL('../', import.meta.url);
const [moduleBytes, image, imports] = await Promise.all([
  readFile(new URL('local/generated/music.wasm', root)),
  readFile(new URL('local/generated/Music.arm64e.bin', root)),
  readFile(new URL('local/generated/Music.arm64e.imports.tsv', root), 'utf8'),
]);
const { instance } = await WebAssembly.instantiate(moduleBytes);
const runtime = new MusicRuntime(instance.exports, image, imports);
const options = process.argv.slice(2);
if (options.includes('--native')) await loadAccelerate(runtime, new URL('local/accelerate/', root), moduleBytes, readFile);
else installAccelerate(runtime);

// Include exact DC/Nyquist/impulse conventions, non-bin-aligned tones, and a
// repeatable broadband signal. These reveal packing and scaling errors that a
// visually plausible spectrum would conceal.
let seed = 0x12345678;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 0x100000000 * 2 - 1;
};
const samples = [
  Array.from({ length: 512 }, () => 1),
  Array.from({ length: 512 }, (_, index) => index % 2 ? -1 : 1),
  Array.from({ length: 512 }, (_, index) => index === 17 ? 1 : 0),
  Array.from({ length: 512 }, (_, index) => Math.sin(index * 2 * Math.PI * 3 / 512)),
  ...Array.from({ length: 12 }, (_, block) => Array.from({ length: 512 }, (_, index) =>
    (0.3 * Math.sin((index + block * 512) * 0.071) + random() * 0.07) * 32767)),
].map(values => values.map(Math.fround));
const pcmFile = options.find(option => !option.startsWith('--'));
if (pcmFile) {
  const pcmBytes = await readFile(pcmFile);
  const pcmView = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
  // Optional decoded mono float32 PCM verifies the same numerical boundary
  // with captured music, without checking copyrighted audio into the repo.
  const blocks = Math.min(100, Math.floor(pcmBytes.length / 2048));
  assert.ok(blocks > 0, 'PCM file must contain at least 512 float32 samples');
  for (let block = 0; block < blocks; block++) {
    samples.push(Array.from({ length: 512 }, (_, index) =>
      Math.fround(pcmView.getFloat32((block * 512 + index) * 4, true) * 32767)));
  }
}
const referenceArguments = [new URL('tools/accelerate_reference.py', root).pathname,
  ...(options.includes('--native') ? ['--generic-arm64'] : [])];
const native = JSON.parse(execFileSync('python3', referenceArguments, {
  input: JSON.stringify(samples), maxBuffer: 8 * 1024 * 1024,
}));
const setupOutput = runtime.allocate(8);
assert.equal(runtime.call(0x1016247d0n, [9, setupOutput]), 0n);
const setup = runtime.view.getBigUint64(runtime.offset(setupOutput), true);
const real = runtime.allocate(1024), imag = runtime.allocate(1024);
const split = runtime.allocate(16);
runtime.view.setBigUint64(runtime.offset(split), real, true);
runtime.view.setBigUint64(runtime.offset(split) + 8, imag, true);
const fftImport = [...runtime.handlers].findLast(([, entry]) => entry.symbol === '_vDSP_fft_zrip')[0];
const write = (pointer, values) => values.forEach((value, index) =>
  runtime.view.setFloat32(runtime.offset(pointer) + index * 4, value, true));
const read = pointer => Array.from({ length: 256 }, (_, index) =>
  runtime.view.getFloat32(runtime.offset(pointer) + index * 4, true));
let worstRelativeError = 0;
function compare(actual, expected, scale) {
  for (let index = 0; index < actual.length; index++) {
    const relativeError = Math.abs(actual[index] - expected[index]) / Math.max(1, scale);
    worstRelativeError = Math.max(worstRelativeError, relativeError);
    // Both sides execute the same original generic ARM64 kernel in this mode,
    // so even a one-bit difference indicates an interpreter or ABI error.
    if (options.includes('--native')) assert.equal(actual[index], expected[index], `Original FFT differs at ${index}`);
    assert.ok(relativeError < 2e-6, `FFT mismatch at ${index}: ${actual[index]} vs ${expected[index]}`);
  }
}
for (let index = 0; index < samples.length; index++) {
  write(real, samples[index].filter((_, position) => position % 2 === 0));
  write(imag, samples[index].filter((_, position) => position % 2 === 1));
  // Execute Apple's original FFT wrapper instructions, crossing the host ABI
  // only at its Accelerate import. This also verifies the interpreter's ABI.
  runtime.call(0x10162497cn, [setup, 9, real, imag]);
  const scale = Math.max(...native[index].real.map(Math.abs), ...native[index].imag.map(Math.abs));
  compare(read(real), native[index].real, scale);
  compare(read(imag), native[index].imag, scale);
  runtime.call(fftImport, [runtime.view.getBigUint64(runtime.offset(setup), true), split, 1, 9, -1]);
  const imaginary = read(imag);
  const inverse = read(real).flatMap((value, position) => [value, imaginary[position]]);
  compare(inverse, native[index].inverse, Math.max(...native[index].inverse.map(Math.abs)));
}
console.log(`PASS: original Music FFT wrapper against native Accelerate (${samples.length} blocks, max scaled error ${worstRelativeError})`);

// Validate Apple's complete original PCM-to-spectrum routine. Its square-root
// frequency weighting and byte quantization must remain in original bytecode.
// The oracle uses native Accelerate outputs and float32 arithmetic matching its
// conversion instructions; this is test code, never the browser renderer.
const manager = runtime.allocate(40), pcm = runtime.allocate(2048), visualData = runtime.allocate(2050);
runtime.bytes.fill(0, runtime.offset(manager), runtime.offset(manager) + 40);
const f32 = Math.fround;
const normalizedBlocks = samples.slice(4).map(values => values.map(value => f32(value / 32767)));
const referenceBlocks = JSON.parse(execFileSync('python3', referenceArguments, {
  input: JSON.stringify(normalizedBlocks.map(values => values.map(value => f32(value * 32767)))),
  maxBuffer: 16 * 1024 * 1024,
}));
const differences = [];
for (let index = 4; index < samples.length; index++) {
  const normalized = normalizedBlocks[index - 4];
  const reference = referenceBlocks[index - 4];
  write(pcm, normalized);
  runtime.call(0x100e5fc24n, [manager, 0, visualData, pcm, 1]);
  const actual = runtime.bytes.slice(runtime.offset(visualData) + 1026, runtime.offset(visualData) + 1282);
  const expected = new Uint8Array(256);
  for (let bin = 1; bin < 256; bin++) {
    const re = f32(reference.real[bin] * 0.5), im = f32(reference.imag[bin] * 0.5);
    const magnitude = f32(Math.sqrt(f32(bin * f32(re * re + f32(im * im)))));
    expected[bin - 1] = Math.min(255, Math.trunc(magnitude) >> 13);
  }
  expected[255] = Math.min(255, Math.trunc(f32(Math.sqrt(f32(f32(reference.imag[0] * reference.imag[0]) * 64)))) >> 13);
  for (let bin = 0; bin < actual.length; bin++) {
    if (actual[bin] !== expected[bin]) differences.push({ block: index, bin, actual: actual[bin], expected: expected[bin] });
  }
}
assert.equal(differences.length, 0, `${differences.length} spectrum bytes differ; maximum difference ${Math.max(0, ...differences.map(item => Math.abs(item.actual - item.expected)))}; first differences: ${JSON.stringify(differences.slice(0, 8))}`);
console.log(`PASS: original Music PCM-to-spectrum bytecode matches native FFT byte quantization (${normalizedBlocks.length} blocks)`);
