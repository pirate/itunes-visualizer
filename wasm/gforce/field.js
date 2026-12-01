import { bindFunction } from './runtime.js';

/** Preserve original expression evaluation; accelerate only final row packing. */
export function installFieldOperations(rt, math) {
  let scratch = 0n, capacity = 0;
  const statistics = {rows: 0, pixels: 0, polar: 0};
  const fallback = bindFunction(rt, 0x10014db28n, 0xb94029e9, () => {
    const fieldPointer = rt.cpu.get_x(15), field = rt.offset(fieldPointer, 0xc0), view = rt.view;
    const i32 = offset => view.getInt32(field + offset, true), pointer = offset => view.getBigUint64(field + offset, true);
    const width = i32(0x94), columns = width & ~3, row = i32(0x78), format = i32(0x28);
    if (![4, 6].includes(format) || width < 0 || width > 16384 || row < 0) return {pc: fallback};
    const x = rt.offset(rt.cpu.get_x(24)), y = rt.offset(rt.cpu.get_x(23)), z = rt.offset(rt.cpu.get_x(26));
    const step = register => Number(BigInt.asIntN(32, rt.cpu.get_x(register))) * 4;
    const xStep = step(25), yStep = step(19), zStep = step(8), polar = view.getUint8(field + 0x7c) !== 0, blend = pointer(0xa8) !== 0n;
    const previous = blend ? rt.offset(pointer(0xb0), 0xa8) : 0;
    const previousFormat = blend ? view.getInt32(previous + 0x28, true) : 4;
    if (blend && ![4, 6].includes(previousFormat)) return {pc: fallback};
    if (columns * 8 > capacity) { if (scratch) rt.free(scratch); capacity = columns * 8; scratch = rt.allocate(capacity); }
    const trigonometry = scratch ? rt.offset(scratch, capacity) : 0;
    // The original libm code supplies both aggregate result registers. Only
    // per-pixel caller setup is removed; no JS transcendental substitutes it.
    if (polar) for (let column = 0; column < columns; column++) {
      if (blend && Math.trunc(Math.fround(view.getFloat32(z + column * zStep, true) * 128)) <= 0) continue;
      const bits = view.getUint32(y + column * yStep, true);
      const sine = math.invoke('__sincosf_stret', bits);
      view.setUint32(trigonometry + column * 8, sine, true);
      view.setUint32(trigonometry + column * 8 + 4, Number(math.cpu.get_v_low(1) & 0xffffffffn), true);
    }
    const output = rt.offset(pointer(0xa0) + BigInt(row * i32(0x9c)), columns * format + 8);
    const prior = blend ? rt.offset(view.getBigUint64(previous + 0xa0, true) + BigInt(row * view.getInt32(previous + 0x9c, true)), columns * previousFormat + 8) : 0;
    if (!rt.cpu.gforce_field_row(output, width, row, format, x, xStep, y, yStep, z, zStep,
      trigonometry, +polar, +blend, prior, previousFormat, view.getFloat32(field + 0x8c, true),
      view.getFloat32(field + 0xb8, true), rt.readFloat(9), rt.readFloat(10), rt.readFloat(11))) throw new Error('Invalid original FlowField row');
    statistics.rows++; statistics.pixels += columns; if (polar) statistics.polar += columns;
    // Resume its own progress counter and epilogue, preserving the return
    // value, stack, expression lifetimes and worker scheduling behavior.
    return {pc: 0x10014dd68n};
  });
  return {statistics, dispose() { if (scratch) rt.free(scratch); scratch = 0n; capacity = 0; }};
}
