/** Execute the installed system math libraries' original ARM64 instructions. */
export async function loadMath(runtime, baseURL, wasmBytes, readFile = async url => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Cannot load ${url}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}) {
  const directory = new URL(baseURL);
  const text = async file => new TextDecoder().decode(await readFile(new URL(file, directory)));
  const [segmentsText, symbolsText, pointersText] = await Promise.all([
    text('segments.tsv'), text('symbols.tsv'), text('pointers.tsv'),
  ]);
  const rows = segmentsText.trim().split('\n').slice(1).map(line => {
    const [name, address, , size, file, sha256] = line.split('\t');
    return { name, address: BigInt(address), size: Number(size), file, sha256 };
  });
  const symbols = new Map(symbolsText.trim().split('\n').slice(1).map(line => {
    const [name, address] = line.split('\t');
    return [name, BigInt(address)];
  }));
  const { instance } = await WebAssembly.instantiate(wasmBytes);
  const cpu = instance.exports;
  if (cpu.init(64 * 1024 * 1024) !== 1) throw new Error('System math CPU initialization failed');
  const base = 0x100000000n;
  const flatEnd = base + BigInt(cpu.memory_len());
  const mappings = [{ address: base, size: cpu.memory_len(), pointer: cpu.memory_ptr() }];
  const ranges = [];
  for (const row of rows.filter(row => row.address < base || row.address + BigInt(row.size) > flatEnd)
    .sort((a, b) => a.address < b.address ? -1 : 1)) {
    const end = row.address + BigInt(row.size), previous = ranges.at(-1);
    if (previous && row.address <= previous.end) previous.end = end > previous.end ? end : previous.end;
    else ranges.push({ address: row.address, end });
  }
  for (const range of ranges) {
    const size = Number(range.end - range.address), pointer = cpu.map_segment(range.address, size);
    if (!pointer) throw new Error(`Cannot map system math segment at 0x${range.address.toString(16)}`);
    mappings.push({ address: range.address, size, pointer });
  }
  const locate = (address, size = 1) => {
    const mapping = mappings.find(item => address >= item.address && address + BigInt(size) <= item.address + BigInt(item.size));
    if (!mapping) throw new Error(`Missing system math mapping at 0x${address.toString(16)}`);
    return mapping.pointer + Number(address - mapping.address);
  };
  // These cache pages are independent downloads. Fetch and verify them together
  // so dozens of small files cost one network round trip, then preserve manifest
  // order when copying potentially overlapping native mappings.
  const segments = await Promise.all(rows.map(async row => {
    const bytes = new Uint8Array(await readFile(new URL(row.file, directory)));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    if (bytes.length !== row.size || sha256 !== row.sha256) throw new Error(`System math snapshot mismatch: ${row.file}`);
    return bytes;
  }));
  rows.forEach((row, index) => {
    new Uint8Array(cpu.memory.buffer, locate(row.address, row.size), row.size).set(segments[index]);
  });
  const view = new DataView(cpu.memory.buffer);
  for (const line of pointersText.trim().split('\n').slice(1)) {
    const [address, raw, target] = line.split('\t').slice(0, 3).map(BigInt);
    const offset = locate(address, 8);
    if (raw !== target && view.getBigUint64(offset, true) === raw) view.setBigUint64(offset, target, true);
  }
  const stack = base + 0x3f00000n, returnAddress = base + 0x3ff0000n;
  const binaryArguments = new Set(['_simd_pow_d2', 'pow', 'powf', 'atan2', 'atan2f', 'fmod', 'fmodf', 'copysign', 'hypot', 'hypotf', 'vatan2f']);
  function invoke(name, floatBits, secondFloatBits) {
    const address = symbols.get(name);
    if (!address) throw new Error(`System math snapshot lacks ${name}`);
    const directFloat = floatBits !== undefined;
    const outputSize = name === 'vsincosf' ? 16 : name === 'frexp' ? 4 : name === 'modf' ? 8 : 0;
    const outputPointer = outputSize ? runtime.cpu.get_x(0) : 0n;
    const scratch = base + 0x3000000n;
    cpu.reset(address, stack, returnAddress);
    // The C ABI passes scalar floats in S/D registers and SIMD double pairs
    // in full Q registers. Copy bits directly so NaNs, signed zeros, and both
    // lanes retain their original representation across the library boundary.
    // Transfer only actual C ABI arguments. Copying all eight integer and
    // vector registers per matrix element needlessly dominates short libm
    // routines; their caller-saved scratch registers are not input parameters.
    if (directFloat) {
      cpu.set_v(0, BigInt(floatBits), 0n);
      if (secondFloatBits !== undefined) cpu.set_v(1, BigInt(secondFloatBits), 0n);
    }
    else for (let index = 0; index < (binaryArguments.has(name) ? 2 : 1); index++) {
      cpu.set_v(index, runtime.cpu.get_v_low(index), runtime.cpu.get_v_high(index));
    }
    if (outputPointer || name === 'ldexp') cpu.set_x(0, runtime.cpu.get_x(0));
    // vfp.h vsincosf returns cosine in V0 and writes sine through X0; frexp
    // writes an int exponent and modf writes the double integer part. Translate
    // these output pointers across address spaces, preserving original libm
    // instructions and each function's exact scalar/pointer result ABI.
    if (outputPointer) cpu.set_x(0, scratch);
    for (let batch = 0; batch < 100; batch++) {
      const result = cpu.run_until(returnAddress, 100000);
      if (result === 1) continue;
      if (result !== 0) throw new Error(`Original ${name} ARM64 exit ${result}, PC 0x${cpu.get_pc().toString(16)}, LR 0x${cpu.get_x(30).toString(16)}, address 0x${cpu.get_fault().toString(16)}`);
      // Bulk matrix evaluation already has the input bits in host memory.
      // Avoid a round-trip through the paused main CPU's V0 for every element;
      // the exact same original libm instructions still produce the result.
      if (directFloat) return Number(cpu.get_v_low(0) & 0xffffffffn);
      // sincos returns a two-member floating-point aggregate in V0 and V1;
      // vector pow returns both doubles in V0. Preserve either ABI unchanged.
      for (let index = 0; index < (name === '__sincos_stret' || name === '__sincosf_stret' ? 2 : 1); index++) runtime.cpu.set_v(index, cpu.get_v_low(index), cpu.get_v_high(index));
      if (outputPointer) {
        runtime.bytes.set(new Uint8Array(cpu.memory.buffer, locate(scratch, outputSize), outputSize), runtime.offset(outputPointer, outputSize));
      }
      return outputPointer && cpu.get_x(0) === scratch ? outputPointer : cpu.get_x(0);
    }
    throw new Error(`Original ${name} instruction limit`);
  }
  const caches = new Map(['__sincosf_stret', 'powf', 'cosf', 'sinf'].map(name => [name, new Map()]));
  const statistics = { hits: 0, misses: 0, functions: Object.fromEntries([...caches.keys()].map(name => [name, {hits: 0, misses: 0}])) };
  function cachedInvoke(name) {
    const cache = caches.get(name);
    if (!cache) return invoke(name);
    // These scalar libm functions are pure for the default rounding mode.
    // Music waves and G-Force matrix evaluations repeat angles, so retain
    // actual original-library results rather than approximating them.
    // Bit keys distinguish signed zero and every NaN payload. Only the ABI's
    // float return registers are cached; caller-saved GPR values are not results.
    const first = runtime.cpu.get_v_low(0) & 0xffffffffn;
    const key = name === 'powf' ? first | ((runtime.cpu.get_v_low(1) & 0xffffffffn) << 32n) : first;
    const found = cache.get(key);
    if (found) {
      statistics.hits++; statistics.functions[name].hits++;
      runtime.cpu.set_v(0, found[0], 0n);
      if (name === '__sincosf_stret') runtime.cpu.set_v(1, found[1], 0n);
      return;
    }
    statistics.misses++; statistics.functions[name].misses++;
    const result = invoke(name);
    if (cache.size >= 4096) cache.delete(cache.keys().next().value);
    cache.set(key, [runtime.cpu.get_v_low(0) & 0xffffffffn, runtime.cpu.get_v_low(1) & 0xffffffffn]);
    return result;
  }
  for (const name of symbols.keys()) runtime.bind('_' + name, () => cachedInvoke(name));
  const floatFunctions = new Set(['sinf', 'cosf', 'tanf', 'asinf', 'acosf', 'atanf', 'logf', 'log10f', 'expf', 'atan2f', 'powf', 'hypotf']);
  const invokeFloat = (name, bits, secondBits) => {
    if (!floatFunctions.has(name) || binaryArguments.has(name) !== (secondBits !== undefined)) throw new Error(`Invalid float libm arguments: ${name}`);
    return invoke(name, bits, secondBits);
  };
  return { cpu, symbols, invoke, invokeFloat, cachedInvoke, statistics };
}
