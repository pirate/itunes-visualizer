/** libc++ ownership imports used by Music's original shared_ptr control blocks. */
// ABI and operations: llvm-project/libcxx/src/memory.cpp and
// libcxx/include/__memory/shared_count.h. Also checked against the installed
// /usr/lib/libc++.1.dylib instruction bytes on macOS 27.2.
// https://github.com/llvm/llvm-project/blob/main/libcxx/src/memory.cpp
export function installCxx(runtime) {
  // libc++abi cxa_guard_impl.h uses byte 0 for completed initialization,
  // byte 1 for COMPLETE/PENDING state, and uint32 at +4 for the owner thread.
  // There is one executing guest thread; recursive acquisition is an error,
  // while an aborted initializer may be attempted again.
  runtime.bind('___cxa_guard_acquire', () => {
    const offset = runtime.offset(runtime.cpu.get_x(0), 8);
    if (runtime.view.getUint8(offset) || (runtime.view.getUint8(offset + 1) & 1)) return 0;
    if (runtime.view.getUint8(offset + 1) & 2) throw new Error('Recursive C++ static initialization');
    runtime.view.setUint8(offset + 1, 2);
    runtime.view.setUint32(offset + 4, 1, true);
    return 1;
  });
  runtime.bind('___cxa_guard_release', () => {
    const offset = runtime.offset(runtime.cpu.get_x(0), 8);
    runtime.view.setUint8(offset, 1);
    runtime.view.setUint8(offset + 1, 1);
  });
  runtime.bind('___cxa_guard_abort', () => {
    const offset = runtime.offset(runtime.cpu.get_x(0), 8);
    runtime.view.setUint32(offset + 4, 0, true);
    runtime.view.setUint8(offset + 1, 0);
  });
  runtime.bind('__ZNSt3__119__shared_weak_count14__release_weakEv', () => {
    const pointer = runtime.cpu.get_x(0);
    const offset = runtime.offset(pointer, 24);
    const owners = runtime.view.getBigInt64(offset + 16, true);
    if (owners !== 0n) {
      const remaining = BigInt.asIntN(64, owners - 1n);
      runtime.view.setBigInt64(offset + 16, remaining, true);
      if (remaining !== -1n) return;
    }
    // libc++ deliberately leaves a zero count unchanged in this uncontended
    // case. Its tail call invokes __on_zero_shared_weak through vtable slot 4;
    // the original Music specialization then destroys/frees its control block.
    const vtable = runtime.view.getBigUint64(offset, true);
    const target = runtime.view.getBigUint64(runtime.offset(vtable + 32n, 8), true);
    return { pc: target };
  });

  runtime.bind('__ZNSt3__119__shared_weak_count4lockEv', () => {
    const pointer = runtime.cpu.get_x(0);
    const offset = runtime.offset(pointer + 8n, 8);
    const owners = runtime.view.getBigInt64(offset, true);
    // libc++ stores use_count minus one. A -1 strong count marks a destroyed
    // object and cannot be resurrected by a surviving weak_ptr.
    if (owners === -1n) return 0n;
    runtime.view.setBigInt64(offset, BigInt.asIntN(64, owners + 1n), true);
    return pointer;
  });

  // libcxx/include/string: alternate layout, append, __grow_by_and_replace.
  // Verified against this Mac's exported libc++ append, not just SDK inlining.
  // https://github.com/llvm/llvm-project/blob/main/libcxx/include/string
  runtime.bind('__ZNSt3__112basic_stringIcNS_11char_traitsIcEENS_9allocatorIcEEE6appendEPKcm', () => {
    const object = runtime.cpu.get_x(0), source = runtime.cpu.get_x(1);
    const count = Number(runtime.cpu.get_x(2)), offset = runtime.offset(object, 24);
    // Apple's libc++ uses the alternate 24-byte string layout: short bytes
    // occupy +0..22 with size at +23; long strings store pointer/size/capacity
    // at +0/+8/+16 and set the capacity word's high bit. Capacity includes
    // the terminator in memory, while capacity() subtracts one.
    const long = (runtime.view.getUint8(offset + 23) & 0x80) !== 0;
    const size = long ? Number(runtime.view.getBigUint64(offset + 8, true)) : runtime.view.getUint8(offset + 23);
    const capacity = long ? Number(runtime.view.getBigUint64(offset + 16, true) & 0x7fffffffffffffffn) - 1 : 22;
    if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(size + count)) throw new Error('C++ string append length overflow');
    if (count === 0) return object;
    const oldData = long ? runtime.view.getBigUint64(offset, true) : object;
    const oldOffset = runtime.offset(oldData, size + 1), total = size + count;
    // Capture the appended range before allocation or writes: append accepts
    // pointers into the string itself, including when growth moves its buffer.
    const added = runtime.bytes.slice(runtime.offset(source, count), runtime.offset(source, count) + count);
    if (total <= capacity) {
      runtime.bytes.set(added, oldOffset + size);
      runtime.bytes[oldOffset + total] = 0;
      if (long) runtime.view.setBigUint64(offset + 8, BigInt(total), true);
      else runtime.view.setUint8(offset + 23, total);
    } else {
      const previous = runtime.bytes.slice(oldOffset, oldOffset + size);
      // Match installed libc++ __grow_by_and_replace: double the old usable
      // capacity, then recommend an eight-byte-aligned allocation including NUL.
      const allocation = Math.ceil((Math.max(total, capacity * 2) + 1) / 8) * 8;
      const data = runtime.allocate(allocation), destination = runtime.offset(data, allocation);
      runtime.bytes.set(previous, destination);
      runtime.bytes.set(added, destination + size);
      runtime.bytes[destination + total] = 0;
      runtime.view.setBigUint64(offset, data, true);
      runtime.view.setBigUint64(offset + 8, BigInt(total), true);
      runtime.view.setBigUint64(offset + 16, BigInt(allocation) | 0x8000000000000000n, true);
      if (long) runtime.free(oldData);
    }
    return object;
  });

  // Both installed base destructors consist of one RET. Derived destructors
  // perform object cleanup; replacing that cleanup with a free here is wrong.
  for (const name of ['__ZNSt3__114__shared_countD2Ev', '__ZNSt3__119__shared_weak_countD2Ev']) {
    runtime.bind(name, () => undefined);
  }
  runtime.bind('__ZNKSt3__119__shared_weak_count13__get_deleterERKSt9type_info', () => 0n);
}
