import { bindFunction } from './runtime.js';

/** Original G-Force 0x1b3f8c byte convolution, preserving its integer arithmetic. */
export function convolveBytes(count, weights, normalization, flags, source, sourceOffset, sourceStride, target, targetOffset, targetStride) {
  const length = weights.length;
  if (length < 2) {
    for (let i = 0; i < count; i++) {
      const value = source[sourceOffset + i * sourceStride];
      target[targetOffset + i * targetStride] = length ? Math.min(Math.imul(weights[0], value) >>> 0, 65535) >>> 8 : value;
    }
    return;
  }
  const radius = length >>> 1, size = count - ((flags >>> 1) & 1);
  for (let i = 0; i < size; i++) {
    let sum = 0, included = 0;
    const edge = i < radius || i >= size - radius;
    for (let j = 0; j < length; j++) {
      let position = i - radius + j;
      if (flags & 1) position = ((position % size) + size) % size;
      else if (position < 0 || position >= size) continue;
      const weight = weights[j];
      // ARM64 MADD W and ADD W wrap at 32 bits before the unsigned clamp.
      // Using a floating-point weighted average changes glyph shadow edges.
      sum = (sum + Math.imul(weight, source[sourceOffset + position * sourceStride])) | 0;
      included = (included + weight) | 0;
    }
    let result = sum >>> 0;
    if (edge && !(flags & 1)) {
      // SDIV truncates toward zero and returns zero on a zero divisor.
      // The original renormalizes truncated kernels using two Q8 shifts.
      const factor = included ? Math.trunc((normalization << 8) / included) | 0 : 0;
      result = Math.imul(factor, sum) >>> 8;
    }
    target[targetOffset + i * targetStride] = Math.min(result, 65535) >>> 8;
  }
  if (flags & 2) target[targetOffset + size * targetStride] = target[targetOffset];
}

/** Replace only the verified byte-convolution entry, retaining native fallback. */
export async function installPixels(rt) {
  const entry = 0x1001b3f8cn, size = 948;
  const offset = rt.offset(entry, size), original = rt.bytes.slice(offset, offset + size);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', original));
  const hash = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
  if (hash !== '481b47f154893416850733a8d6c4a0047168c21728b10547fbd408325ca170e6') {
    throw new Error('G-Force byte convolution does not match the verified 5.9.8 code');
  }
  const statistics = { calls: 0, pixels: 0, fallback: 0 };
  const fallback = bindFunction(rt, entry, new DataView(original.buffer).getUint32(0, true), () => {
    const x = index => rt.cpu.get_x(index), integer = index => Number(BigInt.asIntN(32, x(index)));
    const count = integer(0), descriptor = rt.offset(x(1), 20);
    const length = rt.view.getInt32(descriptor + 12, true), flags = rt.view.getInt32(descriptor + 16, true);
    const sourceStride = integer(3), targetStride = integer(5);
    if (count < 1 || count > 65536 || length < 0 || length > 4095 || count * length > 8000000 || (length > 1 && !(length & 1))
        || sourceStride < 1 || targetStride < 1 || (length > 1 && count - ((flags >>> 1) & 1) < 1)) {
      statistics.fallback++; return { pc: fallback };
    }
    const coefficients = rt.view.getBigUint64(descriptor, true);
    const weightsOffset = length ? rt.offset(coefficients, length * 4) : 0;
    const weights = Array.from({ length }, (_, index) => rt.view.getInt32(weightsOffset + index * 4, true));
    const normalization = rt.view.getInt32(descriptor + 8, true);
    const source = rt.offset(x(2), (count - 1) * sourceStride + 1);
    const target = rt.offset(x(4), (count - 1) * targetStride + 1);
    const targetEnd = target + (count - 1) * targetStride + 1;
    // Native callers keep coefficients/descriptors separate from output. If a
    // future caller aliases them, retain native load/store ordering unchanged.
    if ((target < descriptor + 20 && descriptor < targetEnd)
        || (length && target < weightsOffset + length * 4 && weightsOffset < targetEnd)) {
      statistics.fallback++; return { pc: fallback };
    }
    convolveBytes(count, weights, normalization, flags, rt.bytes, source, sourceStride, rt.bytes, target, targetStride);
    statistics.calls++; statistics.pixels += count;
  });
  return statistics;
}
