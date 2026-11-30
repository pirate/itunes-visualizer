/** Load the original mapped Music image and supply imported C library calls. */
import { rand_r } from './libc.js';
import { installCxx } from './cxx.js';

export class MusicRuntime {
  static base = 0x100000000n;

  constructor(cpu, image, imports, memorySize = 256 * 1024 * 1024) {
    this.cpu = cpu;
    if (cpu.init(memorySize) !== 1) throw new Error('ARM64 memory initialization failed');
    this.bytes = new Uint8Array(cpu.memory.buffer, cpu.memory_ptr(), cpu.memory_len());
    this.bytes.set(new Uint8Array(image));
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    this.imports = imports.trim().split('\n').slice(1).map(line => {
      const [address, description] = line.split('\t');
      return { address: BigInt(address), symbol: description.split('/').at(-1).split(' ')[0] };
    });
    this.heap = Math.ceil(image.byteLength / 16) * 16;
    this.allocations = new Map();
    this.freeBlocks = [];
    this.handlers = new Map();
    this.exitHandlers = [];
    this.autoreleasePools = [];
    this.mutexes = new Set();
    // Retina frame buffers exceed the original 64 MiB prototype allocation.
    // Reserve the final 3 MiB for imports and stacks, independent of RAM size.
    this.heapLimit = memorySize - 0x300000;
    this.trapStart = MusicRuntime.base + BigInt(memorySize - 0x200000);
    this.trapEnd = this.trapStart + 0x10000n;
    this.stack = MusicRuntime.base + BigInt(memorySize - 0x100000);
    this.returnAddress = MusicRuntime.base + BigInt(memorySize - 0x10000);
    this.scalar = new DataView(new ArrayBuffer(8));
    this.installLibc();
    installCxx(this);
  }

  offset(address, size = 0) {
    this.refreshMemory();
    const offset = Number(BigInt(address) - MusicRuntime.base);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + size > this.bytes.length) {
      throw new Error(`Unmapped guest address 0x${BigInt(address).toString(16)}`);
    }
    return offset;
  }

  refreshMemory() {
    // Rust allocations for CPU snapshots and mapped libraries can grow WASM
    // memory. Guest addresses remain stable, but old JS views become detached.
    if (this.bytes.buffer !== this.cpu.memory.buffer) {
      this.bytes = new Uint8Array(this.cpu.memory.buffer, this.cpu.memory_ptr(), this.cpu.memory_len());
      this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    }
  }

  backtrace(limit = 16) {
    this.refreshMemory();
    // ARM64 frame records hold the previous FP and saved LR. Read only the
    // mapped stack, stop on cycles/nonascending frames, and strip PAC bits from
    // saved return addresses so diagnostics identify the original instruction.
    const strip = pointer => pointer & 0x0000ffffffffffffn;
    const addresses = [strip(this.cpu.get_x(30))];
    let frame = strip(this.cpu.get_x(29));
    while (addresses.length < Math.min(16, limit) && frame >= this.trapEnd && frame + 16n <= this.stack && frame % 16n === 0n) {
      const offset = this.offset(frame, 16);
      const previous = strip(this.view.getBigUint64(offset, true));
      addresses.push(strip(this.view.getBigUint64(offset + 8, true)));
      if (previous <= frame) break;
      frame = previous;
    }
    return addresses.filter(address => address !== 0n).map(address => `0x${address.toString(16)}`);
  }

  allocate(size) {
    this.refreshMemory();
    size = Number(size);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error(`Invalid allocation: ${size}`);
    const aligned = Math.max(16, Math.ceil(size / 16) * 16);
    const index = this.freeBlocks.findIndex(block => block.size >= aligned);
    let offset;
    if (index >= 0) {
      const block = this.freeBlocks[index];
      offset = block.offset;
      block.offset += aligned;
      block.size -= aligned;
      if (block.size === 0) this.freeBlocks.splice(index, 1);
    } else {
      offset = this.heap;
      if (offset + aligned > this.heapLimit) throw new Error('ARM64 heap exhausted');
      this.heap += aligned;
    }
    // Keep image/heap, import trampolines, and stack disjoint. An exhausted heap
    // must fail explicitly rather than overwrite the original program's state.
    const pointer = MusicRuntime.base + BigInt(offset);
    this.allocations.set(pointer, size);
    return pointer;
  }

  free(pointer) {
    pointer = BigInt(pointer);
    if (pointer === 0n) return;
    const size = this.allocations.get(pointer);
    if (size === undefined) throw new Error(`Free of unallocated guest pointer 0x${pointer.toString(16)}`);
    this.allocations.delete(pointer);
    const block = { offset: this.offset(pointer), size: Math.max(16, Math.ceil(size / 16) * 16) };
    let index = this.freeBlocks.findIndex(candidate => candidate.offset > block.offset);
    if (index < 0) index = this.freeBlocks.length;
    this.freeBlocks.splice(index, 0, block);
    // Original frame code creates short-lived C++ vectors and callback blocks.
    // Coalesce their adjacent frees so repeated frames reuse memory even when
    // the next allocation has a different size from the previous frame.
    if (index > 0) {
      const previous = this.freeBlocks[index - 1];
      if (previous.offset + previous.size === block.offset) {
        previous.size += block.size;
        this.freeBlocks.splice(index--, 1);
      }
    }
    const merged = this.freeBlocks[index], next = this.freeBlocks[index + 1];
    if (next && merged.offset + merged.size === next.offset) {
      merged.size += next.size;
      this.freeBlocks.splice(index + 1, 1);
    }
    const last = this.freeBlocks.at(-1);
    if (last && last.offset + last.size === this.heap) {
      this.heap = last.offset;
      this.freeBlocks.pop();
    }
  }

  readCString(pointer) {
    const start = this.offset(pointer, 1);
    const end = this.bytes.indexOf(0, start);
    if (end < 0) throw new Error('Unterminated guest string');
    return new TextDecoder().decode(this.bytes.subarray(start, end));
  }

  readFloat(index = 0, double = false) {
    this.scalar.setBigUint64(0, this.cpu.get_v_low(index), true);
    return double ? this.scalar.getFloat64(0, true) : this.scalar.getFloat32(0, true);
  }

  writeFloat(value, index = 0, double = false) {
    this.scalar.setBigUint64(0, 0n, true);
    if (double) this.scalar.setFloat64(0, value, true);
    else this.scalar.setFloat32(0, value, true);
    this.cpu.set_v(index, this.scalar.getBigUint64(0, true), 0n);
  }

  bind(symbol, handler) {
    const address = this.trapStart + BigInt(this.handlers.size * 4);
    if (address >= this.trapEnd) throw new Error('Import trampoline table exhausted');
    this.handlers.set(address, { symbol, handler });
    for (const entry of this.imports) {
      if (entry.symbol === symbol) this.view.setBigUint64(this.offset(entry.address, 8), address, true);
    }
    return address;
  }

  bindData(symbol, pointer) {
    for (const entry of this.imports) {
      if (entry.symbol === symbol) this.view.setBigUint64(this.offset(entry.address, 8), pointer, true);
    }
  }

  call(address, args = [], maximum = 10000000, setup = () => {}) {
    const execution = this.execute(address, args, maximum, setup);
    let step = execution.next();
    while (!step.done) {
      if (step.value instanceof Promise) throw new Error('Asynchronous host import requires callAsync');
      step = execution.next(step.value);
    }
    return step.value;
  }

  async callAsync(address, args = [], maximum = 10000000, setup = () => {}) {
    const execution = this.execute(address, args, maximum, setup);
    let step = execution.next();
    // Most imports are synchronous libc/math calls. Suspending once per call
    // adds hundreds of microtasks to each audio block without doing any work.
    while (!step.done) step = execution.next(step.value instanceof Promise ? await step.value : step.value);
    return step.value;
  }

  async callNestedAsync(address, args = [], maximum = 10000000, setup = () => {}) {
    const previousStack = this.stack;
    this.cpu.save_cpu();
    this.refreshMemory();
    // Completion handlers are original ARM64 blocks. Their caller's locals and
    // captured stack objects must survive the callback, so start below its SP
    // and restore the entire CPU context after the block returns.
    this.stack = this.cpu.get_sp() - 0x1000n;
    try { return await this.callAsync(address, args, maximum, setup); }
    finally { this.stack = previousStack; this.cpu.restore_cpu(); this.refreshMemory(); }
  }

  *execute(address, args, maximum, setup) {
    this.cpu.reset(BigInt(address), this.stack, this.returnAddress);
    this.refreshMemory();
    args.forEach((value, index) => this.cpu.set_x(index, BigInt(value)));
    // ARM64 passes floating arguments and indirect return pointers separately
    // from x0-x7. Let callers supply the observed ABI after clearing registers.
    setup(this);
    for (let remaining = maximum; remaining > 0;) {
      const before = this.cpu.instruction_count();
      const result = this.cpu.run_until_import(this.returnAddress, this.trapStart, this.trapEnd, Math.min(remaining, 100000));
      this.refreshMemory();
      remaining -= Math.max(1, Number(this.cpu.instruction_count() - before));
      if (result === 0) return this.cpu.get_x(0);
      if (result === 1) continue;
      if (result === 5) {
        const entry = this.handlers.get(this.cpu.get_pc());
        if (!entry) throw new Error(`Unknown import at 0x${this.cpu.get_pc().toString(16)}`);
        // Metal's shared buffers become readable after waitUntilCompleted.
        // WebGPU mapping is asynchronous, so pause the original CPU at that
        // import and retain every register until the host operation completes.
        const result = yield entry.handler();
        // objc_msgSend tail-calls methods implemented inside Music. Keep the
        // caller's complete ABI state and execute that original IMP directly.
        if (result && typeof result === 'object' && typeof result.pc === 'bigint') {
          this.cpu.set_pc(result.pc);
          continue;
        }
        if (result !== undefined) this.cpu.set_x(0, BigInt(result));
        this.cpu.set_pc(this.cpu.get_x(30));
        continue;
      }
      const imported = this.imports.find(entry => entry.address === this.cpu.get_x(17));
      throw new Error(`ARM64 exit ${result}, PC 0x${this.cpu.get_pc().toString(16)}, address 0x${this.cpu.get_fault().toString(16)}, LR 0x${this.cpu.get_x(30).toString(16)}${imported ? `, import ${imported.symbol}` : ''}`);
    }
    throw new Error(`ARM64 instruction limit at 0x${this.cpu.get_pc().toString(16)}`);
  }

  installLibc() {
    const x = index => this.cpu.get_x(index);
    const guard = this.allocate(8);
    crypto.getRandomValues(this.bytes.subarray(this.offset(guard), this.offset(guard) + 8));
    this.bindData('___stack_chk_guard', guard);
    this.bind('___stack_chk_fail', () => { throw new Error('Original Music code detected stack corruption'); });
    // C++ global constructors register their original destructors with libc.
    // Retain the callbacks so initialization follows the normal ABI and shutdown
    // can invoke the same functions after the engine has released its objects.
    this.bind('___cxa_atexit', () => { this.exitHandlers.push([x(0), x(1), x(2)]); return 0; });
    this.bind('_rand_r', () => rand_r(this.view, this.offset(x(0), 4)));
    this.bind('_sysctlbyname', () => {
      const name = this.readCString(x(0));
      const capabilities = new Map([
        ['hw.physicalcpu', 1], ['hw.optional.sse2', 0],
        ['hw.optional.supplementalsse3', 0], ['hw.optional.sse4_2', 0],
        ['hw.optional.avx1_0', 0], ['hw.optional.avx2_0', 0],
        ['hw.optional.avx512f', 0], ['hw.optional.avx512bw', 0],
        ['hw.optional.avx512cd', 0], ['hw.optional.avx512dq', 0], ['hw.optional.sse3', 0],
        ['hw.optional.AdvSIMD_HPFPCvt', 0], ['hw.optional.arm.FEAT_BF16', 0],
        ['hw.optional.arm.FEAT_DotProd', 0], ['hw.optional.arm.FEAT_FHM', 0],
      ]);
      if (!capabilities.has(name) || x(3) !== 0n || x(4) !== 0n) throw new Error(`Unsupported sysctlbyname ${name}`);
      const lengthOffset = this.offset(x(2), 8);
      if (x(1) && this.view.getBigUint64(lengthOffset, true) < 4n) throw new Error('sysctl output buffer is too small');
      // This interpreter has one executing CPU. Let Music's original worker
      // allocation logic use that capability instead of the host Mac's cores.
      if (x(1)) this.view.setUint32(this.offset(x(1), 4), capabilities.get(name), true);
      this.view.setBigUint64(lengthOffset, 4n, true);
      return 0;
    });
    this.bind('___toupper', () => {
      const code = Number(BigInt.asIntN(32, x(0)));
      // Music checks for ASCII before calling Darwin's locale-aware helper.
      // Preserve non-letters and EOF without changing its original key mapping.
      if (code < -1 || code > 127) throw new Error(`Non-ASCII toupper argument ${code}`);
      return BigInt.asUintN(64, BigInt(code >= 97 && code <= 122 ? code - 32 : code));
    });
    // Native asynchronous Metal callbacks protect the renderer's dictionaries
    // with libc++ mutexes. Browser callbacks execute serially; still track lock
    // ownership so recursive locking or an invalid unlock cannot pass silently.
    this.bind('__ZNSt3__15mutex4lockEv', () => {
      const pointer = x(0);
      if (this.mutexes.has(pointer)) throw new Error('Native mutex is already locked');
      this.mutexes.add(pointer);
    });
    this.bind('__ZNSt3__15mutex6unlockEv', () => {
      if (!this.mutexes.delete(x(0))) throw new Error('Native mutex is not locked');
    });
    const pthreadMutexes = new Set();
    this.bind('_pthread_mutex_init', () => {
      if (x(1)) throw new Error('Nondefault pthread mutex attributes require implementation');
      const pointer = x(0), offset = this.offset(pointer, 64);
      if (this.mutexes.has(pointer)) return 16;
      this.bytes.fill(0, offset, offset + 64);
      // Darwin pthread_mutex_t is opaque. Preserve its observed initialized
      // signature while maintaining lock ownership in the serialized OS bridge.
      this.view.setBigUint64(offset, 0x4d55545an, true);
      pthreadMutexes.add(pointer);
      return 0;
    });
    for (const symbol of ['_pthread_mutex_lock', '_pthread_mutex_trylock']) this.bind(symbol, () => {
      const pointer = x(0);
      if (!pthreadMutexes.has(pointer)) return 22;
      if (this.mutexes.has(pointer)) {
        if (symbol === '_pthread_mutex_trylock') return 16;
        throw new Error('pthread mutex deadlock in the serialized guest thread');
      }
      this.mutexes.add(pointer); return 0;
    });
    this.bind('_pthread_mutex_unlock', () => {
      if (!pthreadMutexes.has(x(0))) return 22;
      return this.mutexes.delete(x(0)) ? 0 : 1;
    });
    this.bind('_pthread_mutex_destroy', () => {
      const pointer = x(0);
      if (!pthreadMutexes.has(pointer)) return 22;
      if (this.mutexes.has(pointer)) return 16;
      pthreadMutexes.delete(pointer);
      this.view.setBigUint64(this.offset(pointer, 8), 0n, true);
      return 0;
    });
    // Darwin exposes an opaque monotonic tick count and a conversion fraction.
    // Keep the installed machine's 125/3 timebase; the original initializer
    // calculates its own seconds/tick globals from this pair.
    this.bind('_mach_timebase_info', () => {
      const offset = this.offset(x(0), 8);
      this.view.setUint32(offset, 125, true);
      this.view.setUint32(offset + 4, 3, true);
      return 0;
    });
    for (const symbol of ['_mach_approximate_time', '_mach_absolute_time']) {
      this.bind(symbol, () => BigInt(Math.floor(performance.now() * 24000)));
    }
    this.bind('_gettimeofday', () => {
      if (x(1)) throw new Error('Legacy gettimeofday timezone output is unsupported');
      const milliseconds = Date.now(), offset = this.offset(x(0), 16);
      // Darwin timeval stores a 64-bit time_t followed by a 32-bit microsecond
      // field. Preserve that ABI while using the browser's wall-clock precision.
      this.view.setBigInt64(offset, BigInt(Math.floor(milliseconds / 1000)), true);
      this.view.setInt32(offset + 8, (milliseconds % 1000) * 1000, true);
      return 0;
    });
    // arc4random supplies OS entropy; seeded effect sequences still execute the
    // original Darwin rand_r. Web Crypto provides the same uint32 entropy ABI.
    const entropy = new Uint32Array(1);
    this.bind('_arc4random', () => { crypto.getRandomValues(entropy); return entropy[0]; });
    this.bind('_arc4random_uniform', () => {
      const upper = Number(x(0) & 0xffffffffn);
      if (upper < 2) return 0;
      // Rejection sampling preserves Darwin's unbiased uint32 range contract;
      // reducing every entropy value modulo upper would bias effect selection.
      const minimum = 0x100000000 % upper;
      do { crypto.getRandomValues(entropy); } while (entropy[0] < minimum);
      return entropy[0] % upper;
    });
    this.bind('_objc_autoreleasePoolPush', () => {
      const token = this.allocate(16);
      this.autoreleasePools.push({ token, objects: [] });
      return token;
    });
    this.bind('_objc_autoreleasePoolPop', () => {
      const pool = this.autoreleasePools.at(-1);
      if (!pool || pool.token !== x(0)) throw new Error('Invalid Objective-C autorelease pool token');
      // Global effect registration only uses C++ objects. If a later native
      // path queues Objective-C objects, require their real release bridge.
      if (pool.objects.length) throw new Error('Objective-C object release bridge required');
      this.autoreleasePools.pop();
      this.free(pool.token);
    });
    // Music uses the Darwin VM page-size data symbol when aligning renderer
    // buffers. The extracted arm64e environment uses 16 KiB pages.
    const pageSize = this.allocate(8);
    this.view.setBigUint64(this.offset(pageSize, 8), 16384n, true);
    this.bindData('_vm_page_size', pageSize);
    for (const [symbol, size] of [['_CGPointZero', 16], ['_CGSizeZero', 16], ['_CGRectZero', 32]]) {
      const pointer = this.allocate(size);
      this.bytes.fill(0, this.offset(pointer), this.offset(pointer) + size);
      this.bindData(symbol, pointer);
    }
    const identity = this.allocate(64);
    for (let index = 0; index < 16; index++) this.view.setFloat32(this.offset(identity) + index * 4, index % 5 === 0 ? 1 : 0, true);
    this.bindData('_matrix_identity_float4x4', identity);
    this.bind('_bzero', () => {
      const start = this.offset(x(0), Number(x(1)));
      this.bytes.fill(0, start, start + Number(x(1)));
    });
    this.bind('_malloc', () => this.allocate(x(0)));
    this.bind('__Znwm', () => this.allocate(x(0)));
    this.bind('__Znam', () => this.allocate(x(0)));
    for (const symbol of ['__ZnwmRKSt9nothrow_t', '__ZnamRKSt9nothrow_t']) this.bind(symbol, () => {
      // The original localization parser explicitly uses nothrow allocation
      // and checks for null before populating its key/value pointer arrays.
      try { return this.allocate(x(0)); }
      catch (error) { if (error.message === 'ARM64 heap exhausted') return 0n; throw error; }
    });
    this.bind('_calloc', () => {
      const size = x(0) * x(1);
      const pointer = this.allocate(size);
      this.bytes.fill(0, this.offset(pointer), this.offset(pointer, Number(size)) + Number(size));
      return pointer;
    });
    for (const symbol of ['_free', '__ZdlPv', '__ZdaPv']) this.bind(symbol, () => this.free(x(0)));
    this.bind('_memset', () => {
      const [pointer, value, size] = [x(0), Number(x(1) & 255n), Number(x(2))];
      const start = this.offset(pointer, size);
      this.bytes.fill(value, start, start + size);
      return pointer;
    });
    for (const symbol of ['_memcpy', '_memmove']) this.bind(symbol, () => {
      const [destination, source, size] = [x(0), x(1), Number(x(2))];
      // libc++ moves an empty vector with null begin/end pointers. Darwin's
      // memcpy returns before reading either pointer when the count is zero.
      if (size === 0) return destination;
      this.bytes.copyWithin(this.offset(destination, size), this.offset(source, size), this.offset(source) + size);
      return destination;
    });
    this.bind('_strlen', () => {
      const start = this.offset(x(0), 1), end = this.bytes.indexOf(0, start);
      if (end < 0) throw new Error('Unterminated guest string');
      return end - start;
    });
    this.bind('_strncpy', () => {
      const [destination, source, size] = [x(0), x(1), Number(x(2))];
      if (!size) return destination;
      const target = this.offset(destination, size), start = this.offset(source, 1);
      // strncpy pads a short source with zeros, but does not append a terminator
      // when the source occupies the complete requested destination length.
      let index = 0;
      while (index < size && this.bytes[start + index]) {
        this.bytes[target + index] = this.bytes[start + index];
        index++;
      }
      this.bytes.fill(0, target + index, target + size);
      return destination;
    });
    for (const [name, fn] of Object.entries({ sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, exp: Math.exp, log: Math.log, floor: Math.floor, ceil: Math.ceil, fabs: Math.abs })) {
      for (const double of [false, true]) this.bind(`_${name}${double ? '' : 'f'}`, () => { this.writeFloat(fn(this.readFloat(0, double)), 0, double); });
    }
    for (const double of [false, true]) this.bind(`___sincos${double ? '' : 'f'}_stret`, () => {
      const angle = this.readFloat(0, double);
      this.writeFloat(Math.sin(angle), 0, double);
      this.writeFloat(Math.cos(angle), 1, double);
    });
    for (const double of [false, true]) this.bind(`_pow${double ? '' : 'f'}`, () => {
      this.writeFloat(Math.pow(this.readFloat(0, double), this.readFloat(1, double)), 0, double);
    });
  }
}
