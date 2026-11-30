/** Darwin Blocks ABI for captures owned by original Music callbacks. */
// Layouts and ownership operations follow Apple's libclosure runtime.cpp and
// Block_private.h, commit 3668b0837f47be3cc1c404fb5e360f4ff178ca13:
// https://github.com/apple-oss-distributions/libclosure/tree/3668b0837f47be3cc1c404fb5e360f4ff178ca13
const BLOCK_REFCOUNT_MASK = 0xfffe;
const BLOCK_DEALLOCATING = 1;
const BLOCK_NEEDS_FREE = 1 << 24;
const BLOCK_HAS_COPY_DISPOSE = 1 << 25;
const BLOCK_IS_GLOBAL = 1 << 28;
const BLOCK_ALL_COPY_DISPOSE_FLAGS = 3 | 7 | 8 | 16 | 128;

export class BlocksRuntime {
  constructor(runtime, objc) {
    this.runtime = runtime;
    this.objc = objc;
    objc.blocks = this;
    this.classes = new Map();
    for (const name of ['__NSConcreteStackBlock', '__NSConcreteGlobalBlock', '__NSConcreteMallocBlock']) {
      const pointer = runtime.allocate(32 * 8);
      this.classes.set(name, pointer);
      runtime.bindData(name, pointer);
    }
    const x = index => runtime.cpu.get_x(index);
    runtime.bind('__Block_object_assign', () => this.assign(x(0), x(1), Number(x(2))));
    runtime.bind('__Block_object_dispose', () => this.dispose(x(0), Number(x(1))));
    runtime.bind('__Block_copy', () => this.copy(x(0)));
    runtime.bind('__Block_release', () => this.release(x(0)));
    runtime.bind('_objc_retainBlock', () => this.copy(x(0)));
  }

  uint32(pointer) {
    const offset = this.runtime.offset(pointer, 4);
    return this.runtime.view.getUint32(offset, true);
  }

  pointer(pointer) {
    const offset = this.runtime.offset(pointer, 8);
    return this.runtime.view.getBigUint64(offset, true);
  }

  setUint32(pointer, value) {
    const offset = this.runtime.offset(pointer, 4);
    this.runtime.view.setUint32(offset, value, true);
  }

  setPointer(pointer, value) {
    const offset = this.runtime.offset(pointer, 8);
    this.runtime.view.setBigUint64(offset, value, true);
  }

  copyBytes(destination, source, size) {
    const from = this.runtime.offset(source, size);
    const to = this.runtime.offset(destination, size);
    this.runtime.bytes.copyWithin(to, from, from + size);
  }

  isBlock(pointer) {
    if (pointer === 0n) return false;
    return [...this.classes.values()].includes(this.pointer(pointer));
  }

  increment(flagsAddress) {
    const flags = this.uint32(flagsAddress);
    if ((flags & BLOCK_REFCOUNT_MASK) !== BLOCK_REFCOUNT_MASK) this.setUint32(flagsAddress, flags + 2);
  }

  retain(block) {
    // libclosure data.m's __NSStackBlock__ and __NSGlobalBlock__ retain self.
    // Only copy/objc_retainBlock moves a stack block to the heap; objc_retain
    // merely increments a block that is already malloc-backed.
    if (block !== 0n && (this.uint32(block + 8n) & BLOCK_NEEDS_FREE)) this.increment(block + 8n);
    return block;
  }

  decrement(flagsAddress) {
    const flags = this.uint32(flagsAddress);
    const count = flags & BLOCK_REFCOUNT_MASK;
    if (count === 0 || count === BLOCK_REFCOUNT_MASK) return false;
    const deallocate = (flags & (BLOCK_REFCOUNT_MASK | BLOCK_DEALLOCATING)) === 2;
    this.setUint32(flagsAddress, flags - (deallocate ? 1 : 2));
    return deallocate;
  }

  descriptor(block) {
    const flags = this.uint32(block + 8n);
    // Music's descriptors contain original ARM64 copy/dispose helpers. Newer
    // compiler generic-helper layouts need their own ABI decoder; rejecting an
    // unfamiliar layout prevents silently losing ownership of its captures.
    if (flags & (1 << 22)) throw new Error('Unsupported small Blocks descriptor');
    const descriptor = this.pointer(block + 24n);
    if ((this.uint32(descriptor) >>> 14) & 3) throw new Error('Unsupported generic Blocks helper layout');
    return descriptor;
  }

  async copy(block) {
    if (block === 0n) return 0n;
    const flags = this.uint32(block + 8n);
    if (flags & BLOCK_NEEDS_FREE) {
      this.increment(block + 8n);
      return block;
    }
    if (flags & BLOCK_IS_GLOBAL) return block;
    const descriptor = this.descriptor(block);
    const size = Number(this.pointer(descriptor + 8n));
    if (size < 32 || this.pointer(block + 16n) === 0n) throw new Error('Invalid Blocks layout');
    const copy = this.runtime.allocate(size);
    this.copyBytes(copy, block, size);
    this.setUint32(copy + 8n, (flags & ~(BLOCK_REFCOUNT_MASK | BLOCK_DEALLOCATING)) | BLOCK_NEEDS_FREE | 2);
    if (flags & BLOCK_HAS_COPY_DISPOSE) {
      // The compiler's original helper retains objects, forwards __block
      // captures, and runs C++ copy constructors. Execute it in guest code.
      await this.runtime.callNestedAsync(this.pointer(descriptor + 16n), [copy, block]);
    }
    this.setPointer(copy, this.classes.get('__NSConcreteMallocBlock'));
    return copy;
  }

  async release(block) {
    if (block === 0n) return;
    const flags = this.uint32(block + 8n);
    if ((flags & BLOCK_IS_GLOBAL) || !(flags & BLOCK_NEEDS_FREE)) return;
    if (!this.decrement(block + 8n)) return;
    if (flags & BLOCK_HAS_COPY_DISPOSE) {
      await this.runtime.callNestedAsync(this.pointer(this.descriptor(block) + 24n), [block]);
    }
    this.runtime.free(block);
  }

  async copyByref(source) {
    const forwarded = this.pointer(source + 8n);
    const forwardedFlags = this.uint32(forwarded + 16n);
    if ((forwardedFlags & BLOCK_REFCOUNT_MASK) !== 0) {
      if (forwardedFlags & BLOCK_NEEDS_FREE) this.increment(forwarded + 16n);
      return forwarded;
    }
    const flags = this.uint32(source + 16n);
    const size = this.uint32(source + 20n);
    if (size < 24) throw new Error('Invalid Blocks byref size');
    const copy = this.runtime.allocate(size);
    this.setPointer(copy, 0n);
    // One ownership reference belongs to the copied block and one to the
    // original stack scope. Both must release the same forwarded allocation.
    this.setUint32(copy + 16n, flags | BLOCK_NEEDS_FREE | 4);
    this.setPointer(copy + 8n, copy);
    this.setPointer(source + 8n, copy);
    this.setUint32(copy + 20n, size);
    if (flags & BLOCK_HAS_COPY_DISPOSE) {
      this.copyBytes(copy + 24n, source + 24n, 16);
      if ((flags & 0xf0000000) === 0x10000000) this.copyBytes(copy + 40n, source + 40n, 8);
      await this.runtime.callNestedAsync(this.pointer(source + 24n), [copy, source]);
    } else {
      this.copyBytes(copy + 24n, source + 24n, size - 24);
    }
    return this.pointer(source + 8n);
  }

  async releaseByref(source) {
    const forwarded = this.pointer(source + 8n);
    const flags = this.uint32(forwarded + 16n);
    // A stack-only __block capture never acquired heap ownership. Native
    // libclosure leaves it untouched when its enclosing scope finishes.
    if (!(flags & BLOCK_NEEDS_FREE)) return;
    if (!(flags & BLOCK_REFCOUNT_MASK)) throw new Error('Over-release of Blocks byref capture');
    if (!this.decrement(forwarded + 16n)) return;
    if (flags & BLOCK_HAS_COPY_DISPOSE) {
      await this.runtime.callNestedAsync(this.pointer(forwarded + 32n), [forwarded]);
    }
    this.runtime.free(forwarded);
  }

  async assign(destination, object, flags) {
    switch (flags & BLOCK_ALL_COPY_DISPOSE_FLAGS) {
      case 3:
        await this.objc.retain(object);
        this.setPointer(destination, object);
        break;
      case 7:
        this.setPointer(destination, await this.copy(object));
        break;
      case 8:
      case 24:
        this.setPointer(destination, await this.copyByref(object));
        break;
      case 131:
      case 135:
      case 147:
      case 151:
        // BLOCK_BYREF_CALLER denotes MRC unretained fields. ARC ownership is
        // performed by the original compiler-generated byref helper itself.
        this.setPointer(destination, object);
        break;
    }
  }

  async dispose(object, flags) {
    switch (flags & BLOCK_ALL_COPY_DISPOSE_FLAGS) {
      case 3: return this.objc.release(object);
      case 7: return this.release(object);
      case 8:
      case 24: return this.releaseByref(object);
    }
  }
}
