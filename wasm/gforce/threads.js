// Cooperative execution needs a browser task boundary, not an elapsed-time
// delay. Chromium can throttle nested zero-delay timers to ~100ms even while
// document.visibilityState is visible; startup then spends far more time
// waiting than executing the original guest. Keep actual pthread deadlines on
// timers below, and use the browser scheduler/message queue only for yielding.
let taskChannel;
const taskResolvers = [];
function yieldTask() {
  if (globalThis.scheduler?.yield) return globalThis.scheduler.yield();
  // Node probes use its immediate task queue without creating persistent ports.
  if (typeof globalThis.setImmediate === 'function') return new Promise(resolve => setImmediate(resolve));
  if (!taskChannel) {
    taskChannel = new MessageChannel();
    taskChannel.port1.onmessage = () => taskResolvers.shift()?.();
  }
  return new Promise(resolve => { taskResolvers.push(resolve); taskChannel.port2.postMessage(null); });
}

/** Cooperative execution of the original pthread workers in shared guest RAM. */
export function installThreads(runtime, { objc, quantum = 100000, turnMilliseconds = 8, stackSize = 1024 * 1024 } = {}) {
  if (!runtime.cpu.cpu_save_slot) throw new Error('The ARM64 runner needs pthread context-slot exports');
  const scheduler = new GForceThreads(runtime, { quantum, turnMilliseconds, stackSize });
  scheduler.install();
  if (objc) scheduler.installObjC(objc);
  return scheduler;
}

export class GForceThreads {
  constructor(runtime, options) {
    this.runtime = runtime;
    Object.assign(this, options);
    this.threads = new Map(); this.mutexes = new Map(); this.conditions = new Map(); this.attributes = new Map();
    this.current = null; this.nextID = 2n; this.nextSlot = 1; this.cursor = 0;
    this.main = this.thread(1n); this.main.state = 'idle';
    this.main.pools = runtime.autoreleasePools;
    this.pending = Promise.resolve(); this.depth = 0; this.timer = null; this.wakeResolvers = [];
    this.failure = null; this.closed = false;
    this.statistics = { instructions: 0, batches: 0 };
  }
  thread(id) {
    const thread = { id, slot: this.nextSlot++, state: 'runnable', frames: [], pools: [], name: '', policy: 1, priority: 31, joiners: [], canceled: false };
    this.threads.set(id, thread); return thread;
  }
  save(thread) {
    if (!this.runtime.cpu.cpu_save_slot(thread.slot)) throw new Error('Cannot save pthread CPU context');
    thread.saved = true;
  }
  activate(thread) {
    if (this.current === thread) return;
    if (this.current?.state !== 'exited' && this.current?.frames.length) this.save(this.current);
    if (thread.saved && !this.runtime.cpu.cpu_restore_slot(thread.slot)) throw new Error('Cannot restore pthread CPU context');
    this.current = thread; this.runtime.autoreleasePools = thread.pools; this.runtime.refreshMemory();
  }
  startFrame(thread, address, args, maximum, setup, stack) {
    const rt = this.runtime;
    this.activate(thread);
    const parent = thread.frames.length ? this.nextSlot++ : null;
    if (parent != null && !rt.cpu.cpu_save_slot(parent)) throw new Error('Cannot preserve pthread callback context');
    rt.cpu.reset(BigInt(address), stack, rt.returnAddress);
    args.forEach((value, index) => rt.cpu.set_x(index, BigInt(value)));
    rt.refreshMemory(); setup(rt);
    const frame = { thread, remaining: maximum, parent, done: false, value: 0n };
    thread.frames.push(frame); thread.state = 'runnable'; this.save(thread);
    return frame;
  }
  call(address, args = [], maximum = 10000000, setup = () => {}) {
    // Host frames and keyboard/audio events remain serialized on pthread 1.
    // Workers nevertheless run between its instruction batches and blocking
    // imports, so a join/condition wait never blocks the JavaScript event loop.
    const action = async () => {
      if (this.background) await this.background;
      if (this.closed) throw new Error('G-Force pthread scheduler is closed');
      if (this.failure) throw this.failure;
      this.hostCall = true; this.activate(this.main);
      const pool = this.objc?.pushAutoreleasePool();
      try {
        const frame = this.startFrame(this.main, address, args, maximum, setup, this.runtime.stack);
        await this.drive(frame); return frame.value;
      } finally {
        try {
          // AppKit drains an event pool after the native entrypoint returns.
          // Keep its pthread active through destructor callbacks, even though
          // that entrypoint's CPU frame has already completed.
          if (pool && !this.failure && !this.closed) {
            this.activate(this.main); this.drainingMainPool = true;
            await this.objc.popAutoreleasePool(pool);
          }
        } finally { this.drainingMainPool = false; this.hostCall = false; this.kick(); }
      }
    };
    const result = this.pending.then(action).catch(error => { this.fail(error); throw error; });
    this.pending = result.catch(() => {}); return result;
  }
  async nested(address, args = [], maximum = 10000000, setup = () => {}) {
    if (!this.current?.frames.length && !this.drainingMainPool) return this.call(address, args, maximum, setup);
    const thread = this.current;
    const frame = this.startFrame(thread, address, args, maximum, setup, this.runtime.cpu.get_sp() - 0x1000n);
    await this.drive(frame); this.activate(thread); return frame.value;
  }
  finish(thread, value) {
    const rt = this.runtime, frame = thread.frames.pop();
    frame.value = value; frame.done = true;
    if (frame.parent != null) {
      rt.cpu.cpu_restore_slot(frame.parent); rt.cpu.cpu_drop_slot(frame.parent); this.save(thread);
    } else if (thread === this.main) thread.state = 'idle';
    else {
      thread.state = 'exited'; thread.value = value; rt.cpu.cpu_drop_slot(thread.slot);
      for (const waiter of thread.joiners.splice(0)) {
        if (waiter.pointer) rt.view.setBigUint64(rt.offset(waiter.pointer, 8), value, true);
        this.wake(waiter.thread, 0);
      }
      if (thread.joined && thread.stackAllocation) { rt.free(thread.stackAllocation); thread.stackAllocation = null; }
    }
  }
  wake(thread, value = 0) {
    if (thread.state === 'exited' || this.closed || this.failure) return;
    thread.result = value; thread.wait = null; thread.state = 'runnable';
    for (const resolve of this.wakeResolvers.splice(0)) resolve();
    this.kick();
  }
  close() {
    // Disposing the complete guest stops its CPU, rather than pretending that
    // every worker returned normally or that pending filesystem jobs completed.
    this.closed = true;
    this.timer?.();
    this.timer = null;
    for (const resolve of this.wakeResolvers.splice(0)) resolve();
  }
  fail(error) {
    this.failure ??= error;
    this.timer?.();
    this.timer = null;
    // An import fault leaves its original frame suspended at the call site.
    // Do not retry that same instruction from an already-queued background
    // timer; preserve the registers for diagnosis and stop this engine only.
    for (const thread of this.threads.values()) if (thread.state !== 'exited') thread.state = 'failed';
    for (const resolve of this.wakeResolvers.splice(0)) resolve();
  }
  block(wait) { this.current.wait = wait; this.current.state = 'waiting'; return { blocked: true }; }
  missingImport() {
    const rt = this.runtime;
    let address = rt.cpu.get_x(17);
    try {
      // Apple stubs use ADRP x16; LDR x16,[x16,#imm]; BR x16, overwriting
      // their own GOT address before an unresolved pointer reaches PC=0.
      // Decode the original caller's BL and stub solely for the error report.
      const caller = rt.cpu.get_x(30) - 4n;
      const branch = rt.view.getUint32(rt.offset(caller, 4), true);
      if ((branch & 0xfc000000) >>> 0 === 0x94000000) {
        const stub = caller + BigInt((branch << 6) >> 4);
        const page = rt.view.getUint32(rt.offset(stub, 12), true);
        const load = rt.view.getUint32(rt.offset(stub + 4n, 4), true);
        if (((page & 0x9f000000) >>> 0) === 0x90000000 && ((load & 0xffc00000) >>> 0) === 0xf9400000
            && ((load >>> 5) & 31) === (page & 31)) {
          const immediate = (((page >>> 5) & 0x7ffff) << 2) | ((page >>> 29) & 3);
          address = (stub & ~0xfffn) + (BigInt((immediate << 11) >> 11) << 12n) + BigInt(((load >>> 10) & 0xfff) * 8);
        }
      }
    } catch { /* A genuine invalid branch need not have a mapped caller. */ }
    return rt.imports.find(entry => entry.address === address);
  }
  async step(thread) {
    const rt = this.runtime; this.activate(thread);
    if (thread.cancelReady) { while (thread.frames.length) this.finish(thread, 1n); return; }
    if (thread.result !== undefined) { rt.cpu.set_x(0, BigInt(thread.result)); thread.result = undefined; }
    const frame = thread.frames.at(-1), before = rt.cpu.instruction_count();
    const outcome = rt.cpu.run_until_import(rt.returnAddress, rt.trapStart, rt.trapEnd, Math.min(this.quantum, frame.remaining));
    const instructions = Number(rt.cpu.instruction_count() - before);
    this.statistics.instructions += instructions; this.statistics.batches++;
    thread.instructions = (thread.instructions || 0) + instructions;
    rt.refreshMemory(); frame.remaining -= Math.max(1, instructions);
    if (outcome === 0) { this.finish(thread, rt.cpu.get_x(0)); return; }
    if (outcome === 5) {
      const entry = rt.handlers.get(rt.cpu.get_pc());
      if (!entry) throw new Error(`Unknown pthread import at 0x${rt.cpu.get_pc().toString(16)}`);
      // An asynchronous framework handler owns its registers until it finishes.
      // Explicit nested guest calls use separate saved frames; ordinary promises
      // (GPU readback, for example) must not race another thread's register bank.
      // A nested callback may schedule another pthread. Its parent import is
      // still suspended at the trampoline, so that frame must not be entered
      // again until its JavaScript handler returns. A child guest frame on the
      // same pthread remains runnable, preserving real nested native calls.
      frame.inImport = true;
      let result;
      try {
        result = entry.handler();
        if (result instanceof Promise) result = await result;
      } finally { frame.inImport = false; }
      this.activate(thread);
      if (result?.exit) { while (thread.frames.length) this.finish(thread, result.value); return; }
      if (typeof result?.pc === 'bigint') rt.cpu.set_pc(result.pc);
      else {
        if (!result?.blocked && result !== undefined) rt.cpu.set_x(0, BigInt(result));
        rt.cpu.set_pc(rt.cpu.get_x(30));
      }
    } else if (outcome !== 1) {
      const imported = this.missingImport();
      throw new Error(`ARM64 pthread ${thread.id} exit ${outcome}, PC 0x${rt.cpu.get_pc().toString(16)}, address 0x${rt.cpu.get_fault().toString(16)}, LR 0x${rt.cpu.get_x(30).toString(16)}${imported ? `, import ${imported.symbol}` : ''}`);
    }
    if (frame.remaining <= 0) throw new Error(`ARM64 instruction limit in pthread ${thread.id} at 0x${rt.cpu.get_pc().toString(16)}`);
    if (thread.state !== 'exited') this.save(thread);
  }
  expire() {
    const now = Date.now();
    for (const thread of this.threads.values()) if (thread.state === 'waiting' && thread.wait?.deadline <= now) {
      const wait = thread.wait;
      if (wait.kind === 'condition') {
        this.conditions.get(wait.condition)?.waiters.delete(thread);
        this.acquireAfterCondition(thread, wait.mutex, 60); // Darwin ETIMEDOUT
      } else this.wake(thread, 0);
    }
  }
  async drive(target = null) {
    this.depth++;
    let turn = performance.now();
    try {
      while (!this.closed && !target?.done) {
        if (this.failure) throw this.failure;
        this.expire();
        const runnable = [...this.threads.values()].filter(t => t.state === 'runnable' && t.frames.length && !t.frames.at(-1).inImport);
        if (!runnable.length) {
          if (!target) return;
          const deadlines = [...this.threads.values()].map(t => t.wait?.deadline).filter(Number.isFinite);
          const delay = deadlines.length ? Math.max(0, Math.min(...deadlines) - Date.now()) : 1000;
          await new Promise(resolve => {
            const timer = setTimeout(() => { this.wakeResolvers = this.wakeResolvers.filter(r => r !== wake); resolve(); }, Math.min(delay, 1000));
            const wake = () => { clearTimeout(timer); resolve(); }; this.wakeResolvers.push(wake);
          });
          continue;
        }
        await this.step(runnable[this.cursor++ % runnable.length]);
        if (performance.now() - turn >= this.turnMilliseconds) {
          if (!target) return;
          await yieldTask(); turn = performance.now();
        }
      }
      if (this.closed && target && !target.done) throw new Error('G-Force pthread scheduler is closed');
      if (target && target.thread.state !== 'exited') this.activate(target.thread);
    } catch (error) { this.fail(error); throw error; }
    finally { this.depth--; }
  }
  kick() {
    if (this.depth || this.hostCall || this.timer || this.closed || this.failure) return;
    const threads = [...this.threads.values()];
    const runnable = threads.some(t => t.state === 'runnable' && t.frames.length);
    const deadlines = threads.map(t => t.wait?.deadline).filter(Number.isFinite);
    if (!runnable && !deadlines.length) return;
    let cancelled = false;
    const run = async () => {
      if (cancelled) return;
      this.timer = null;
      if (this.depth || this.hostCall || this.failure || this.closed) return;
      try { this.background = this.drive(); await this.background; } catch (error) { console.error(error); }
      finally { this.background = null; }
      this.kick();
    };
    if (runnable) {
      // A queued task cannot be removed from MessageChannel. Retain the same
      // cancellation/ownership guard so disposal cannot restart a guest frame.
      this.timer = () => { cancelled = true; };
      yieldTask().then(run);
    } else {
      const delay = Math.max(0, Math.min(...deadlines) - Date.now());
      const timer = setTimeout(run, delay);
      this.timer = () => { cancelled = true; clearTimeout(timer); };
      timer.unref?.();
    }
  }

  mutex(pointer) {
    let mutex = this.mutexes.get(pointer);
    if (!mutex) {
      const signature = this.runtime.view.getBigUint64(this.runtime.offset(pointer, 8), true);
      if (signature !== 0x32aaaba7n) return null; // PTHREAD_MUTEX_INITIALIZER
      mutex = { type: 0, owner: null, depth: 0, waiters: [] }; this.mutexes.set(pointer, mutex);
    }
    return mutex;
  }
  release(mutex) {
    mutex.depth--;
    if (mutex.depth) return;
    mutex.owner = null;
    const waiter = mutex.waiters.shift();
    if (waiter) { mutex.owner = waiter.thread.id; mutex.depth = 1; this.wake(waiter.thread, waiter.code); }
  }
  acquireAfterCondition(thread, pointer, code) {
    const mutex = this.mutex(pointer);
    thread.wait = { kind: 'mutex', mutex: pointer };
    if (!mutex.owner) { mutex.owner = thread.id; mutex.depth = 1; this.wake(thread, code); }
    else mutex.waiters.push({ thread, code });
  }
  installObjC(objc) {
    this.objc = objc;
    objc.on('NSAutoreleasePool', 'init', record => {
      const token = objc.pushAutoreleasePool(), thread = this.current || this.main;
      record.value = { token, thread: thread.id };
      // The pre-ARC pool object releases its entire pool when drained/released.
      // Tie this to object disposal so objc_release and -release behave alike.
      record.dispose = async () => {
        if (this.current !== thread) throw new Error('Autorelease pool drained on a different pthread');
        await objc.popAutoreleasePool(token);
      };
      return record.pointer;
    });
    for (const selector of ['release', 'drain']) objc.on('NSAutoreleasePool', selector, record => objc.release(record.pointer));
    objc.on('NSAutoreleasePool', 'retain', record => objc.retain(record.pointer));
    const handle = thread => thread.object ??= objc.object('NSThread', { id: thread.id });
    const from = record => this.threads.get(record.value.id);
    objc.on('NSThread.class', 'currentThread', () => handle(this.current || this.main));
    objc.on('NSThread.class', 'mainThread', () => handle(this.main));
    objc.on('NSThread.class', 'isMainThread', () => (this.current || this.main) === this.main ? 1 : 0);
    objc.on('NSThread', 'isMainThread', receiver => from(receiver) === this.main ? 1 : 0);
    objc.on('NSThread', 'name', receiver => objc.autoreleasedObject('NSString', from(receiver).name));
    objc.on('NSThread', 'setName:', (receiver, args) => { from(receiver).name = objc.string(args[0]); return 0; });
  }
  install() {
    const rt = this.runtime, x = i => rt.cpu.get_x(i), n = i => Number(x(i));
    rt.threads = this;
    Object.defineProperty(rt, 'currentThreadID', { configurable: true, get: () => this.current?.id ?? 1n });
    const put = (p, v) => rt.view.setInt32(rt.offset(p, 4), v, true);
    const bind = (name, handler) => rt.bind('_' + name, handler);
    rt.callAsync = this.call.bind(this); rt.callNestedAsync = this.nested.bind(this);
    bind('pthread_self', () => this.current?.id ?? 1n);
    bind('pthread_mach_thread_np', () => this.threads.has(x(0)) ? x(0) : 0);
    bind('pthread_setname_np', () => { this.current.name = rt.readCString(x(0)); return 0; });
    bind('pthread_create', () => {
      const output = x(0), attr = x(1), start = x(2), argument = x(3), parent = this.current;
      if (attr) throw new Error('pthread_create attributes require an observed ABI');
      const thread = this.thread(this.nextID++);
      thread.stackAllocation = rt.allocate(this.stackSize);
      this.startFrame(thread, start, [argument], Infinity, () => {}, thread.stackAllocation + BigInt(this.stackSize - 16));
      this.activate(parent); rt.view.setBigUint64(rt.offset(output, 8), thread.id, true);
      return 0;
    });
    bind('pthread_join', () => {
      if (this.current.canceled) return { exit: true, value: 1n };
      const target = this.threads.get(x(0)), pointer = x(1);
      if (!target) return 3;
      if (target === this.current) return 11;
      if (target.joined || target.joiners.length) return 22;
      target.joined = true;
      if (target.state === 'exited') {
        if (pointer) rt.view.setBigUint64(rt.offset(pointer, 8), target.value, true);
        if (target.stackAllocation) { rt.free(target.stackAllocation); target.stackAllocation = null; }
        return 0;
      }
      target.joiners.push({ thread: this.current, pointer }); return this.block({ kind: 'join', target: target.id });
    });
    bind('pthread_exit', () => ({ exit: true, value: x(0) }));
    bind('pthread_cancel', () => {
      const target = this.threads.get(x(0)); if (!target) return 3;
      target.canceled = true;
      // Deferred cancellation is delivered at a cancellation point, never in
      // the middle of an original renderer update or while it owns a mutex.
      if (target.state === 'waiting' && ['sleep', 'condition', 'join'].includes(target.wait?.kind)) {
        const wait = target.wait; target.cancelReady = true;
        if (wait.kind === 'condition') {
          this.conditions.get(wait.condition)?.waiters.delete(target);
          this.acquireAfterCondition(target, wait.mutex, 0);
        } else {
          if (wait.kind === 'join') {
            const joined = this.threads.get(wait.target); joined.joiners = joined.joiners.filter(waiter => waiter.thread !== target); joined.joined = false;
          }
          this.wake(target, 0);
        }
      }
      return 0;
    });
    bind('pthread_getschedparam', () => {
      const thread = this.threads.get(x(0)); if (!thread) return 3;
      put(x(1), thread.policy); put(x(2), thread.priority); return 0;
    });
    bind('pthread_setschedparam', () => {
      const thread = this.threads.get(x(0)); if (!thread) return 3;
      const priority = rt.view.getInt32(rt.offset(x(2), 4), true);
      if (priority < 15 || priority > 47 || ![1, 2, 4].includes(n(1))) return 22;
      thread.policy = n(1); thread.priority = priority; return 0;
    });
    bind('sched_get_priority_min', () => 15); bind('sched_get_priority_max', () => 47);
    bind('pthread_mutexattr_init', () => { this.attributes.set(x(0), 0); return 0; });
    bind('pthread_mutexattr_settype', () => { if (!this.attributes.has(x(0)) || ![0, 1, 2].includes(n(1))) return 22; this.attributes.set(x(0), n(1)); return 0; });
    bind('pthread_mutexattr_destroy', () => this.attributes.delete(x(0)) ? 0 : 22);
    bind('pthread_mutex_init', () => {
      if (x(1) && !this.attributes.has(x(1))) return 22;
      this.mutexes.set(x(0), { type: x(1) ? this.attributes.get(x(1)) : 0, owner: null, depth: 0, waiters: [] });
      const p = rt.offset(x(0), 64); rt.bytes.fill(0, p, p + 64); rt.view.setBigUint64(p, 0x4d55545an, true); return 0;
    });
    for (const name of ['pthread_mutex_lock', 'pthread_mutex_trylock']) bind(name, () => {
      const pointer = x(0), mutex = this.mutex(pointer); if (!mutex) return 22;
      if (!mutex.owner) { mutex.owner = this.current.id; mutex.depth = 1; return 0; }
      if (mutex.owner === this.current.id && mutex.type === 2) { mutex.depth++; return 0; }
      if (name.endsWith('trylock')) return 16;
      if (mutex.owner === this.current.id && mutex.type === 1) return 11;
      mutex.waiters.push({ thread: this.current, code: 0 }); return this.block({ kind: 'mutex', mutex: pointer });
    });
    bind('pthread_mutex_unlock', () => { const mutex = this.mutex(x(0)); if (!mutex) return 22; if (mutex.owner !== this.current.id) return 1; this.release(mutex); return 0; });
    bind('pthread_mutex_destroy', () => { const mutex = this.mutex(x(0)); if (!mutex) return 22; if (mutex.owner || mutex.waiters.length) return 16; this.mutexes.delete(x(0)); return 0; });
    bind('pthread_cond_init', () => {
      if (x(1)) throw new Error('pthread condition attributes require an observed ABI');
      this.conditions.set(x(0), { waiters: new Set() }); const p = rt.offset(x(0), 48); rt.bytes.fill(0, p, p + 48); rt.view.setBigUint64(p, 0x434f4e44n, true); return 0;
    });
    for (const name of ['pthread_cond_wait', 'pthread_cond_timedwait']) bind(name, () => {
      if (this.current.canceled) return { exit: true, value: 1n };
      const condition = x(0), pointer = x(1), cond = this.conditions.get(condition), mutex = this.mutex(pointer);
      if (!cond || !mutex) return 22;
      if (mutex.owner !== this.current.id) return 1;
      if (mutex.depth !== 1) throw new Error('Condition wait while recursively holding a mutex');
      let deadline = Infinity;
      if (name.endsWith('timedwait')) {
        const p = rt.offset(x(2), 16), seconds = Number(rt.view.getBigInt64(p, true)), nanoseconds = Number(rt.view.getBigInt64(p + 8, true));
        if (nanoseconds < 0 || nanoseconds >= 1e9) return 22;
        deadline = seconds * 1000 + nanoseconds / 1e6;
      }
      this.release(mutex); cond.waiters.add(this.current);
      return this.block({ kind: 'condition', condition, mutex: pointer, deadline });
    });
    for (const name of ['pthread_cond_signal', 'pthread_cond_broadcast']) bind(name, () => {
      const cond = this.conditions.get(x(0)); if (!cond) return 22;
      const waiters = [...cond.waiters];
      for (const thread of name.endsWith('signal') ? waiters.slice(0, 1) : waiters) {
        const pointer = thread.wait.mutex; cond.waiters.delete(thread); this.acquireAfterCondition(thread, pointer, 0);
      }
      return 0;
    });
    bind('pthread_cond_destroy', () => { const cond = this.conditions.get(x(0)); if (!cond) return 22; if (cond.waiters.size) return 16; this.conditions.delete(x(0)); return 0; });
    bind('usleep', () => this.current.canceled ? { exit: true, value: 1n } : this.block({ kind: 'sleep', deadline: Date.now() + n(0) / 1000 }));
    bind('sched_yield', () => 0);
  }
}
