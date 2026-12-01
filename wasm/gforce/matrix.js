/** Original G-Force matrix planning with native-math evaluation outside ARM loops. */
export function createMatrixOperations(runtime, math) {
  const rt = runtime;
  const statistics = {calls: 0, elements: 0, repeated: 0};
  async function evaluate(name, destination, source, original) {
    const sourceOffset = rt.offset(source, 48);
    if (rt.view.getInt32(sourceOffset + 8, true) === 1 && rt.view.getInt32(sourceOffset + 12, true) === 1) {
      // The native scalar case deliberately uses double FMA before narrowing.
      // Execute its original path, rather than substituting the matrix's f32 FMA.
      return rt.callNestedAsync(original, [destination, source]);
    }
    const plan = rt.allocate(0x88);
    try {
      // Keep original broadcasting, transposition, alias handling, reference
      // counts and allocations. Only its element-wise interpreter loop changes.
      await rt.callNestedAsync(0x100191808n, [destination, source, 0, plan]);
      const offset = rt.offset(plan), width = rt.view.getInt32(offset, true), height = rt.view.getInt32(offset + 4, true);
      const output = rt.view.getBigUint64(offset + 0x10, true), input = rt.view.getBigUint64(offset + 0x18, true);
      const outputStride = rt.view.getInt32(offset + 0xc, true) * 4;
      const inputX = rt.view.getInt32(offset + 0x28, true) * 4, inputY = rt.view.getInt32(offset + 0x2c, true) * 4;
      const scaled = (rt.view.getUint8(offset + 0x31) & 16) !== 0;
      const scale = Math.fround(rt.view.getFloat64(offset + 0x38, true)), bias = Math.fround(rt.view.getFloat64(offset + 0x40, true));
      const cache = new Map(), bits = new DataView(new ArrayBuffer(4));
      const inputOffset = rt.offset(input), outputOffset = rt.offset(output);
      statistics.calls++; statistics.elements += width * height;
      for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
        let value = rt.view.getFloat32(inputOffset + row * inputY + column * inputX, true);
        if (scaled) value = rt.cpu.fma_f32(value, scale, bias);
        bits.setFloat32(0, value, true); const key = bits.getUint32(0, true);
        let result = cache.get(key);
        if (result === undefined) {
          result = math.invokeFloat(name, key);
          // Matrix inputs commonly broadcast the same angles across rows.
          // Store original output bits, including NaNs and signed zeros, so
          // repeated pixels need no guest register or libm interpreter calls.
          if (cache.size < 262144) cache.set(key, result);
        } else statistics.repeated++;
        rt.view.setUint32(outputOffset + row * outputStride + column * 4, result, true);
      }
      return await rt.callNestedAsync(0x1001919e4n, [destination, plan]);
    } finally { rt.free(plan); }
  }

  async function evaluateBinary(name, destination, left, right) {
    const plan = rt.allocate(0x88);
    try {
      await rt.callNestedAsync(0x100191808n, [destination, left, right, plan]);
      const offset = rt.offset(plan), width = rt.view.getInt32(offset, true), height = rt.view.getInt32(offset + 4, true);
      const output = rt.offset(rt.view.getBigUint64(offset + 0x10, true));
      const outputStride = rt.view.getInt32(offset + 0xc, true) * 4;
      const input = position => ({
        offset: rt.offset(rt.view.getBigUint64(offset + position, true)),
        strideX: rt.view.getInt32(offset + position + 0x10, true) * 4,
        strideY: rt.view.getInt32(offset + position + 0x14, true) * 4,
        scaled: !!(rt.view.getUint32(offset + position + 0x18, true) & 0x1000),
        scale: Math.fround(rt.view.getFloat64(offset + position + 0x20, true)),
        bias: Math.fround(rt.view.getFloat64(offset + position + 0x28, true)),
      });
      const a = input(0x18), b = input(0x48), bits = new DataView(new ArrayBuffer(8)), cache = new Map();
      statistics.calls++; statistics.elements += width * height;
      // Original 0x19617c's operators 0x70..0x72 use float FMA for each
      // independently scaled operand, including a scalar broadcast. Keep its
      // planner's strides and left/right argument order for atan2 and pow.
      for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
        let first = rt.view.getFloat32(a.offset + row * a.strideY + column * a.strideX, true);
        let second = rt.view.getFloat32(b.offset + row * b.strideY + column * b.strideX, true);
        if (a.scaled) first = rt.cpu.fma_f32(first, a.scale, a.bias);
        if (b.scaled) second = rt.cpu.fma_f32(second, b.scale, b.bias);
        bits.setFloat32(0, first, true); bits.setFloat32(4, second, true);
        const key = bits.getBigUint64(0, true);
        let result = cache.get(key);
        if (result === undefined) {
          result = math.invokeFloat(name, bits.getUint32(0, true), bits.getUint32(4, true));
          if (cache.size < 262144) cache.set(key, result);
        } else statistics.repeated++;
        rt.view.setUint32(output + row * outputStride + column * 4, result, true);
      }
      return await rt.callNestedAsync(0x1001919e4n, [destination, plan]);
    } finally { rt.free(plan); }
  }
  function arithmetic(plan, operation = 0) {
    const p = rt.offset(plan, 0x78), i32 = offset => rt.view.getInt32(p + offset, true);
    const pointer = offset => rt.offset(rt.view.getBigUint64(p + offset, true));
    const width = i32(0), height = i32(4);
    if (width <= 0 || height <= 0) return;
    const scaled = ((i32(0x30) & 0x1000) ? 1 : 0) | ((i32(0x60) & 0x1000) ? 2 : 0);
    // Hook the element loop only. Scalar shortcuts and the surrounding native
    // planner/finalizer still manage deferred transforms and shared storage.
    if (!rt.cpu.gforce_matrix_binary(operation, pointer(0x10), i32(0xc) * 4, width, height,
      pointer(0x18), i32(0x28) * 4, i32(0x2c) * 4,
      pointer(0x48), i32(0x58) * 4, i32(0x5c) * 4, scaled,
      rt.view.getFloat64(p + 0x38, true), rt.view.getFloat64(p + 0x40, true),
      rt.view.getFloat64(p + 0x68, true), rt.view.getFloat64(p + 0x70, true))) throw new Error('Invalid original matrix arithmetic plan');
    statistics.calls++; statistics.elements += width * height;
  }
  return {evaluate, evaluateBinary, arithmetic, statistics};
}

/** Install native-compared matrix entries of this exact extracted build. */
export function installMatrixOperations(runtime, math, bindFunction) {
  const operations = createMatrixOperations(runtime, math);
  // All nine original routines have the same 113 instructions after resolving
  // their local branch offsets and the one libm symbol; scalar cases retain
  // the original entry. Native output fixtures independently verify each one.
  for (const [name, address] of [
    ['sinf', 0x100193ad4n], ['cosf', 0x100193c98n], ['tanf', 0x100193e5cn],
    ['asinf', 0x100194020n], ['acosf', 0x1001941e4n], ['atanf', 0x1001943a8n],
    ['logf', 0x10019485cn], ['log10f', 0x100194a20n], ['expf', 0x100194be4n],
  ]) {
    const original = bindFunction(runtime, address, 0xd10443ff, () => operations.evaluate(name, runtime.cpu.get_x(0), runtime.cpu.get_x(1), original));
  }

  const binaryNames = new Map([[0x70, 'atan2f'], [0x71, 'powf'], [0x72, 'hypotf']]);
  const originalBinary = bindFunction(runtime, 0x10019617cn, 0xd10683ff, () => {
    const name = binaryNames.get(Number(runtime.cpu.get_x(0)));
    // This is the original general matrix dispatcher. All other operator
    // numbers resume its unchanged body with every argument register intact.
    if (!name) return {pc: originalBinary};
    return operations.evaluateBinary(name, runtime.cpu.get_x(1), runtime.cpu.get_x(2), runtime.cpu.get_x(3));
  });
  bindFunction(runtime, 0x100191b20n, 0xf9402408, () => operations.arithmetic(runtime.cpu.get_x(0)));
  // These entries are immediately after the original planner, inside its
  // general dispatcher. Resume the unchanged finalizer with SP/x26 intact;
  // scalar operands still take the native deferred-transform shortcuts.
  for (const [address, operation] of [[0x1001997c8n, 1], [0x100197f64n, 2]]) {
    bindFunction(runtime, address, 0xf94053e8, () => {
      operations.arithmetic(runtime.cpu.get_sp() + 0x58n, operation);
      return {pc: 0x10019ab74n};
    });
  }
  return operations;
}
