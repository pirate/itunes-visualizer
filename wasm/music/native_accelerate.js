/** Run the locally extracted original Accelerate FFT in a separate ARM64 CPU. */
export async function loadAccelerate(runtime, baseURL, wasmBytes, readFile = async url => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Cannot load ${url}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}) {
  const directory = new URL(baseURL);
  const text = async file => new TextDecoder().decode(await readFile(new URL(file, directory)));
  const [segmentsText, symbolsText, pointersText, initialText] = await Promise.all([
    text('segments.tsv'), text('symbols.tsv'), text('pointers.tsv'), text('initial-segments.tsv'),
  ]);
  const rows = segmentsText.trim().split('\n').slice(1).map(line => {
    const [name, address, , size, file] = line.split('\t');
    return { name, address: BigInt(address), size: Number(size), file };
  });
  const symbols = new Map(symbolsText.trim().split('\n').slice(1).map(line => {
    const [name, address] = line.split('\t');
    return [name, BigInt(address)];
  }));
  const { instance } = await WebAssembly.instantiate(wasmBytes);
  const cpu = instance.exports;
  if (cpu.init(64 * 1024 * 1024) !== 1) throw new Error('Accelerate CPU initialization failed');
  const base = 0x100000000n;
  const flatEnd = base + BigInt(cpu.memory_len());
  const mappings = [{ address: base, size: cpu.memory_len(), pointer: cpu.memory_ptr() }];

  // Native heap addresses can overlap Music's original text. A second CPU
  // preserves both programs' address spaces, with PCM copied at the existing
  // Accelerate ABI boundary. Merge overlapping cache pages before mapping.
  const sparse = rows.filter(row => row.address < base || row.address + BigInt(row.size) > flatEnd)
    .sort((a, b) => a.address < b.address ? -1 : 1);
  const ranges = [];
  for (const row of sparse) {
    const end = row.address + BigInt(row.size);
    const previous = ranges.at(-1);
    if (previous && row.address <= previous.end) previous.end = end > previous.end ? end : previous.end;
    else ranges.push({ address: row.address, end });
  }
  for (const range of ranges) {
    const size = Number(range.end - range.address);
    const pointer = cpu.map_segment(range.address, size);
    if (!pointer) throw new Error(`Cannot map Accelerate segment at ${range.address.toString(16)}`);
    mappings.push({ address: range.address, size, pointer });
  }
  const commpage = 0xfffffc000n;
  const commpagePointer = cpu.map_segment(commpage, 4096);
  if (!commpagePointer) throw new Error('Cannot map Darwin CPU capability page');
  mappings.push({ address: commpage, size: 4096, pointer: commpagePointer });
  const locate = (address, size = 1) => {
    const mapping = mappings.find(item => address >= item.address && address + BigInt(size) <= item.address + BigInt(item.size));
    if (!mapping) throw new Error(`Missing Accelerate mapping at 0x${address.toString(16)}`);
    return mapping.pointer + Number(address - mapping.address);
  };
  // Download independent cache/heap pages together. Keep the later copies in
  // manifest order: overlapping mappings and the initial-data overlay must
  // retain their original precedence regardless of network completion order.
  const initial = initialText.trim().split('\n').slice(1).map(line => {
    const [, address, size, file] = line.split('\t');
    return { address: BigInt(address), size: Number(size), file };
  });
  const segments = await Promise.all([...rows, ...initial].map(async row => {
    const bytes = new Uint8Array(await readFile(new URL(row.file, directory)));
    if (bytes.length !== row.size) throw new Error(`Accelerate segment size mismatch: ${row.file}`);
    if (row.name === 'libvDSP.__TEXT') {
      // The planner and OS capability call below are private entrypoints. Bind
      // their offsets to the inspected image so an OS update cannot silently
      // execute unrelated instructions at those addresses.
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
      if (sha256 !== 'd49155ec7b8561ca21b115d5365dd8cc85ba57bfb6f7731f8ada67257295b572') {
        throw new Error(`Unsupported libvDSP image: ${sha256}`);
      }
    }
    return bytes;
  }));
  // All allocations are complete before creating memory views: growing a WASM
  // memory detaches previously obtained JS buffers.
  rows.forEach((row, index) => {
    new Uint8Array(cpu.memory.buffer, locate(row.address, row.size), row.size).set(segments[index]);
  });
  // A snapshot from an M5 contains already-selected SME kernels. Restore the
  // library's original state before its first FFT setup, then let its own
  // planner select kernels for the emulator's supported CPU capabilities.
  initial.forEach((row, index) => {
    new Uint8Array(cpu.memory.buffer, locate(row.address, row.size), row.size).set(segments[rows.length + index]);
  });
  let view = new DataView(cpu.memory.buffer);
  for (const line of pointersText.trim().split('\n').slice(1)) {
    const [address, raw, target] = line.split('\t').map((value, index) => index < 3 ? BigInt(value) : value);
    // Restoring initial globals can replace a captured dispatch pointer. Only
    // strip PAC when the captured pointer still occupies this address.
    const offset = locate(address, 8);
    if (raw !== target && view.getBigUint64(offset, true) === raw) view.setBigUint64(offset, target, true);
  }
  const entrypoint = symbols.get('vDSP_fft_zrip'), setup = symbols.get('FFTSetup');
  if (!entrypoint || !setup) throw new Error('Accelerate snapshot is missing its entrypoint or FFT setup');
  const real = base + 0x3000000n, imag = base + 0x3100000n, split = base + 0x3200000n;
  const stack = base + 0x3f00000n, returnAddress = base + 0x3ff0000n;
  const library = rows.find(row => row.name === 'libvDSP.__TEXT').address;
  const capabilities = library + 0x1a97f10n;
  const executeNative = (address, args) => {
    cpu.reset(address, stack, returnAddress);
    args.forEach((value, index) => cpu.set_x(index, BigInt.asUintN(64, BigInt(value))));
    for (let count = 0; count < 100; count++) {
      const result = cpu.run_until_import(returnAddress, capabilities, capabilities + 4n, 100000);
      if (result === 0) {
        // Decoding a previously unseen native function can allocate CPU cache
        // storage and grow WASM memory, independently of guest allocations.
        view = new DataView(cpu.memory.buffer);
        return;
      }
      if (result === 1) continue;
      if (result === 5 && cpu.get_pc() === capabilities) {
        // This OS capability query reports no SME or hardware-specific DSP
        // acceleration. Original libvDSP contains its generic ARM64 path.
        cpu.set_x(0, 0n);
        cpu.set_pc(cpu.get_x(30));
        continue;
      }
      throw new Error(`Native Accelerate ARM64 exit ${result}, PC 0x${cpu.get_pc().toString(16)}, LR 0x${cpu.get_x(30).toString(16)}, address 0x${cpu.get_fault().toString(16)}`);
    }
    throw new Error('Native Accelerate instruction limit');
  };
  view.setUint32(locate(stack, 4), 0, true);
  executeNative(library + 0x45430n, [setup + 0x30n, 0, 0, 0, 0, 0, 0, 512]);
  view.setBigUint64(locate(split, 16), real, true);
  view.setBigUint64(locate(split + 8n, 8), imag, true);
  const handles = new Set();
  const x = index => runtime.cpu.get_x(index);
  runtime.bind('_vDSP_create_fftsetup', () => {
    if (x(0) !== 9n || x(1) !== 0n) throw new Error('Extracted native FFT setup is for log2N 9, radix 2');
    const handle = runtime.allocate(16);
    handles.add(handle);
    return handle;
  });
  runtime.bind('_vDSP_destroy_fftsetup', () => {
    if (!handles.delete(x(0))) throw new Error('Unknown native Accelerate setup');
  });
  runtime.bind('_vDSP_fft_zrip', () => {
    const exponent = Number(x(3)), direction = BigInt.asIntN(32, x(4));
    const stride = Number(BigInt.asIntN(64, x(2)));
    if (!handles.has(x(0)) || exponent < 1 || exponent > 9 || stride < 1 || ![1n, -1n].includes(direction)) {
      throw new Error('Invalid native Accelerate FFT arguments');
    }
    const source = runtime.offset(x(1), 16);
    const realSource = runtime.view.getBigUint64(source, true), imagSource = runtime.view.getBigUint64(source + 8, true);
    const count = 2 ** (exponent - 1);
    const sourceRealOffset = runtime.offset(realSource, ((count - 1) * stride + 1) * 4);
    const sourceImagOffset = runtime.offset(imagSource, ((count - 1) * stride + 1) * 4);
    const realOffset = locate(real, count * 4), imagOffset = locate(imag, count * 4);
    for (let index = 0; index < count; index++) {
      view.setUint32(realOffset + index * 4, runtime.view.getUint32(sourceRealOffset + index * stride * 4, true), true);
      view.setUint32(imagOffset + index * 4, runtime.view.getUint32(sourceImagOffset + index * stride * 4, true), true);
    }
    executeNative(entrypoint, [setup, split, 1n, BigInt(exponent), direction]);
    for (let index = 0; index < count; index++) {
      runtime.view.setUint32(sourceRealOffset + index * stride * 4, view.getUint32(realOffset + index * 4, true), true);
      runtime.view.setUint32(sourceImagOffset + index * stride * 4, view.getUint32(imagOffset + index * 4, true), true);
    }
  });
  return { cpu, setup, entrypoint };
}
