import { bindFunction } from './runtime.js';

/** Original eight-bit image to 32-bit ColorMap conversion (0x1bb038). */
export async function installPalette(rt) {
  const entry = 0x1001bb038n, size = 0x1bb15c - 0x1bb038;
  const offset = rt.offset(entry, size), original = rt.bytes.slice(offset, offset + size);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', original));
  const hash = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
  if (hash !== 'dd2b76ac2fa289b9786d8689aeedfbafb9b626601ca7109815be92977ff1f8c9') throw new Error('G-Force palette conversion does not match the verified 5.9.8 code');
  const statistics = {calls: 0, pixels: 0, fallback: 0};
  const fallback = bindFunction(rt, entry, new DataView(original.buffer).getUint32(0, true), () => {
    const v = rt.view, bytes = rt.bytes;
    const source = rt.offset(rt.cpu.get_x(0), 0x24), target = rt.offset(rt.cpu.get_x(1), 0x1c);
    const i32 = p => v.getInt32(p, true), u64 = p => v.getBigUint64(p, true);
    const palettePointer = u64(source + 0x1c);
    // The original dispatcher tries other pixel formats when this function
    // declines them. Keep that dispatch, its default palette, and aliased
    // load/store ordering in the original code; accelerate only this layout.
    const native = () => { statistics.fallback++; return {pc: fallback}; };
    if (bytes[source] !== 8 || i32(target) !== 0x3920 || !palettePointer) return native();
    const palette = rt.offset(palettePointer, 0x1c);
    if (i32(palette) !== 0x3920 || i32(palette + 8) !== 256) return native();
    const width = i32(source + 8), height = i32(source + 12), sourceStride = i32(source + 4), targetStride = i32(target + 4);
    if (width < 0 || height < 0 || width > 16384 || height > 16384 || sourceStride < width || targetStride < width * 4 || (targetStride & 3)) return native();
    const sourceLength = sourceStride * height, targetLength = targetStride * height;
    const input = rt.offset(u64(source + 0x14), sourceLength), output = rt.offset(u64(target + 0x14), targetLength);
    const colors = rt.offset(u64(palette + 0x14), 1024);
    if ((output < input + sourceLength && input < output + targetLength) || (output < colors + 1024 && colors < output + targetLength)) return native();
    // Copy the 32-bit palette entries without interpreting their channel order
    // or alpha. The original renderer owns both the palette and upload format.
    if (((output | colors) & 3) === 0) {
      const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >>> 2), paletteStart = colors >>> 2, stride = targetStride >>> 2;
      for (let row = 0, src = input, dst = output >>> 2; row < height; row++, src += sourceStride, dst += stride)
        for (let column = 0; column < width; column++) words[dst + column] = words[paletteStart + bytes[src + column]];
    } else {
      for (let row = 0, src = input, dst = output; row < height; row++, src += sourceStride, dst += targetStride)
        for (let column = 0; column < width; column++) v.setUint32(dst + column * 4, v.getUint32(colors + bytes[src + column] * 4, true), true);
    }
    statistics.calls++; statistics.pixels += width * height;
    return 0;
  });
  return statistics;
}
