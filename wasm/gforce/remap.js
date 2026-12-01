import { bindFunction } from './runtime.js';

/** Original PixelFlowSection's Q4/Q8 bilinear sampling and one-level decay. */
export function remapBytes(bytes, view, source, sourceStride, sourceWidth, sourceHeight,
  target, targetStride, width, firstRow, lastRow, field, format, previous = null, weight = 4096) {
  const columns = width & ~3, morph = previous !== null;
  const fractionBits = format === 4 ? 4 : 8, unit = 1 << fractionBits;
  const coordinateBits = morph ? 16 : fractionBits;
  const fractionShift = coordinateBits - fractionBits;
  const limitX = ((sourceWidth << coordinateBits) - (morph ? format === 4 ? 0x11000 : 0x10100 : unit + 1)) | 0;
  const limitY = ((sourceHeight << coordinateBits) - (morph ? format === 4 ? 0x11000 : 0x10100 : unit + 1)) | 0;
  const divisor = unit * unit, otherWeight = 4096 - weight;
  let position = field, prior = previous;
  for (let row = firstRow; row < lastRow; row++) {
    const destination = target + row * targetStride;
    for (let column = 0; column < columns; column++, position += format) {
      let x, y;
      if (format === 4) {
        x = view.getInt16(position, true); y = view.getInt16(position + 2, true);
        if (morph) {
          x = (Math.imul(x, weight) + Math.imul(view.getInt16(prior, true), otherWeight)) | 0;
          y = (Math.imul(y, weight) + Math.imul(view.getInt16(prior + 2, true), otherWeight)) | 0;
        }
      } else {
        // Six-byte fields overlap two32-bit loads by one byte. Their unused
        // low byte is discarded; sign extension preserves the packed24-bit
        // coordinate. Morphing discards four more fractional bits BEFORE MADD.
        const shift = morph ? 12 : 8;
        x = view.getInt32(position, true) >> shift; y = view.getInt32(position + 3, true) >> shift;
        if (morph) {
          x = (Math.imul(x, weight) + Math.imul(view.getInt32(prior, true) >> 12, otherWeight)) | 0;
          y = (Math.imul(y, weight) + Math.imul(view.getInt32(prior + 3, true) >> 12, otherWeight)) | 0;
        }
      }
      if (morph) prior += format;
      // Preserve the native signed OR/bounds test, including its zero result.
      // It rejects any negative coordinate or an incomplete2x2 source sample.
      if ((x | y | (limitX - x) | (limitY - y)) < 1) { bytes[destination + column] = 0; continue; }
      const fx = (x >>> fractionShift) & (unit - 1), fy = (y >>> fractionShift) & (unit - 1);
      const offset = source + (y >> coordinateBits) * sourceStride + (x >> coordinateBits);
      const top = (unit - fx) * bytes[offset] + fx * bytes[offset + 1];
      const bottom = (unit - fx) * bytes[offset + sourceStride] + fx * bytes[offset + sourceStride + 1];
      const sum = (unit - fy) * top + fy * bottom;
      bytes[destination + column] = (Math.max(sum, divisor) - divisor) >>> (fractionBits * 2);
    }
    // The native function processes groups of four and clears the remainder;
    // evaluating those trailing coordinates would change odd-width frames.
    bytes.fill(0, destination + columns, destination + width);
  }
}

/** Accelerate only the verified original remapper; keep other layouts native. */
export async function installRemap(rt) {
  const entry = 0x10014e458n, size = 0x14f23c - 0x14e458;
  const offset = rt.offset(entry, size), original = rt.bytes.slice(offset, offset + size);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', original));
  const hash = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
  if (hash !== '2e37c6fcb5a632cef099a9309485754958fccb4472dde0a98f2853e801eeb28c') throw new Error('G-Force remapper does not match the verified 5.9.8 code');
  const statistics = {calls: 0, pixels: 0, fallback: 0, wasm: 0};
  const fallback = bindFunction(rt, entry, new DataView(original.buffer).getUint32(0, true), () => {
    const pointer = rt.cpu.get_x(0), section = rt.offset(pointer, 0x1b9), v = rt.view;
    const u64 = address => v.getBigUint64(address, true), i32 = address => v.getInt32(address, true);
    const sourceImage = rt.offset(u64(section + 0x50), 0x1c), targetImage = rt.offset(u64(section + 0x58), 0x1c);
    const owner = rt.offset(u64(section + 0x80), 0x630), fieldObject = rt.offset(u64(owner + 0x618), 0xa8);
    const previousPointer = u64(owner + 0x628), previousObject = previousPointer ? rt.offset(previousPointer, 0xa8) : null;
    const sourceStride = i32(sourceImage + 4), sourceWidth = i32(sourceImage + 8), sourceHeight = i32(sourceImage + 12);
    const targetStride = i32(targetImage + 4), width = i32(targetImage + 8), targetHeight = i32(targetImage + 12);
    const first = i32(section + 0x60), last = i32(section + 0x64), weight = i32(section + 0x78), format = i32(fieldObject + 0x28);
    const stride = i32(fieldObject + 0x9c), priorStride = previousObject === null ? 0 : i32(previousObject + 0x9c);
    if (![4, 6].includes(format) || width < 0 || width > 16384 || sourceWidth < 2 || sourceHeight < 2 || sourceWidth > 16384 || sourceHeight > 16384
      || sourceStride < sourceWidth || targetStride < width || first < 0 || last < first || last > targetHeight
      || stride !== (width & ~3) * format || (previousObject !== null && (priorStride !== stride || i32(previousObject + 0x28) !== format || weight < 0 || weight > 4096))) {
      statistics.fallback++; return {pc: fallback};
    }
    const sourcePointer = u64(sourceImage + 0x14), targetPointer = u64(targetImage + 0x14);
    const fieldPointer = u64(fieldObject + 0xa0) + BigInt(stride * first);
    const priorPointer = previousObject === null ? 0n : u64(previousObject + 0xa0) + BigInt(priorStride * first);
    const sourceLength = sourceStride * sourceHeight, targetLength = targetStride * targetHeight, fieldLength = stride * (last - first) + 8;
    const source = rt.offset(sourcePointer, sourceLength), target = rt.offset(targetPointer, targetLength);
    const field = rt.offset(fieldPointer, fieldLength), prior = priorPointer ? rt.offset(priorPointer, fieldLength) : null;
    const overlaps = (start, length) => target < start + length && start < target + targetLength;
    // The native loop loads four samples before storing a packed output word.
    // Keep its exact load/store order for aliased buffers rather than silently
    // changing an in-place effect or corrupting a field still being read.
    if (overlaps(source, sourceLength) || overlaps(field, fieldLength) || (prior !== null && overlaps(prior, fieldLength))) {
      statistics.fallback++; return {pc: fallback};
    }
    v.setBigUint64(section + 0x68, fieldPointer, true); v.setBigUint64(section + 0x70, priorPointer, true);
    // The bulk export borrows this same RAM and applies the native-compared
    // integer loop. Older cached runners retain the identical JS implementation
    // until their next asset refresh; no frame buffers cross the WASM boundary.
    if (rt.cpu.gforce_remap?.(source, sourceStride, sourceWidth, sourceHeight, target, targetStride,
      width, first, last, field, format, prior ?? 0, +(prior !== null), weight) === 1) statistics.wasm++;
    else remapBytes(rt.bytes, v, source, sourceStride, sourceWidth, sourceHeight, target, targetStride, width, first, last, field, format, prior, weight);
    rt.bytes[section + 0x1b8] = 0;
    statistics.calls++; statistics.pixels += width * (last - first);
  });
  return statistics;
}
