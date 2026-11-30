/** Dispatch queues for original guest blocks, drained between guest calls. */
// libdispatch's dispatch_async copies the submitted block and releases it after
// invocation. Queue ownership lasts through execution, independently of the
// caller's reference. See src/queue.c and src/inline_internal.h at
// https://github.com/apple-oss-distributions/libdispatch/tree/2361ffb78a76f7ee488cd052eb0bc5c767118bf9
export class DispatchRuntime {
  constructor(runtime, blocks) {
    this.runtime = runtime;
    this.blocks = blocks;
    this.objc = blocks.objc;
    this.objc.dispatch = this;
    this.queues = new Map();
    this.globalQueues = new Map();
    this.sequence = 0;
    this.draining = false;
    this.mainQueue = this.createQueue('com.apple.main-thread', true);
    // The C identifier is _dispatch_main_q; Mach-O adds another underscore.
    runtime.bindData('__dispatch_main_q', this.mainQueue);
    const x = index => runtime.cpu.get_x(index);
    runtime.bind('_dispatch_async', () => this.async(x(0), x(1)));
    runtime.bind('_dispatch_async_f', () => this.asyncFunction(x(0), x(1), x(2)));
    const initializing = new Set();
    runtime.bind('_dispatch_once_f', async () => {
      const predicate = x(0), context = x(1), invoke = x(2);
      if (runtime.view.getBigInt64(runtime.offset(predicate, 8), true) === -1n) return;
      // libdispatch publishes DONE only after the initializer has returned.
      // Guest calls are serialized; reentering the same predicate is recursive
      // initialization, not another thread whose completion we can wait for.
      if (initializing.has(predicate)) throw new Error('Recursive dispatch_once_f initializer');
      initializing.add(predicate);
      try {
        await runtime.callNestedAsync(invoke, [context]);
        runtime.view.setBigInt64(runtime.offset(predicate, 8), -1n, true);
      } finally {
        initializing.delete(predicate);
      }
    });
    runtime.bind('_dispatch_apply_f', async () => {
      const count = Number(x(0)), queue = x(1), context = x(2), invoke = x(3);
      if (!Number.isSafeInteger(count) || count < 0 || !invoke) throw new Error('Invalid dispatch_apply_f arguments');
      if (queue) this.get(queue);
      // dispatch_apply_f returns only after every original callback finishes.
      // One emulated CPU executes the same iterations serially, retaining the
      // caller's stack and registers around each callback invocation.
      // A callback can cover millions of Retina pixels. Its original loop is
      // finite but exceeds the normal small-call budget at full drawable size.
      for (let index = 0; index < count; index++) {
        // Verified field evaluators avoid interpreting millions of identical
        // arithmetic instructions during transitions. Unknown functors retain
        // the original callback; selection, parameters and completion stay here.
        if (!this.applyFunction?.(invoke, context, index)) await runtime.callNestedAsync(invoke, [context, index], 100000000);
      }
    });
    runtime.bind('_dispatch_retain', () => { this.retain(x(0)); });
    runtime.bind('_dispatch_release', () => this.release(x(0)));
    runtime.bind('_dispatch_queue_create', () => {
      const [label, attributes] = [x(0), x(1)];
      if (attributes !== 0n) throw new Error('Unsupported dispatch queue attributes');
      return this.createQueue(label === 0n ? '' : runtime.readCString(label));
    });
    runtime.bind('_dispatch_get_global_queue', () => this.globalQueue(x(0), x(1)));
  }

  createQueue(label, immortal = false) {
    const queue = { label, immortal, references: 1, pending: 0, jobs: [] };
    const pointer = this.objc.object('OS_dispatch_queue', queue);
    queue.pointer = pointer;
    this.queues.set(pointer, queue);
    return pointer;
  }

  has(pointer) {
    return this.queues.has(pointer);
  }

  get(pointer) {
    const queue = this.queues.get(pointer);
    if (!queue) throw new Error(`Unknown dispatch queue 0x${pointer.toString(16)}`);
    return queue;
  }

  globalQueue(priority, flags = 0n) {
    // Invalid flags/priority return NULL in libdispatch. Preserve stable handles
    // for each supported legacy priority or QoS class, including background.
    let signed = BigInt.asIntN(64, priority);
    if (flags !== 0n || ![0n, -2n, 2n, -32768n, 9n, 17n, 21n, 25n, 33n].includes(signed)) return 0n;
    signed = new Map([[0n, 21n], [-2n, 17n], [2n, 25n], [-32768n, 9n]]).get(signed) ?? signed;
    if (!this.globalQueues.has(signed)) this.globalQueues.set(signed, this.createQueue(`global-${signed}`, true));
    return this.globalQueues.get(signed);
  }

  retain(pointer) {
    const queue = this.get(pointer);
    if (!queue.immortal) {
      if (queue.references === 0) throw new Error('Retaining a released dispatch queue');
      queue.references++;
      this.objc.get(pointer).references = queue.references;
    }
    return pointer;
  }

  release(pointer) {
    const queue = this.get(pointer);
    if (queue.immortal) return;
    if (queue.references === 0) throw new Error('Over-release of dispatch queue');
    queue.references--;
    this.objc.get(pointer).references = queue.references;
    this.disposeQueue(queue);
  }

  disposeQueue(queue) {
    // Submitted continuations keep the queue alive even after its last public
    // reference is released. Remove it only when its final callback finishes.
    if (!queue.immortal && queue.references === 0 && queue.pending === 0) {
      this.queues.delete(queue.pointer);
      this.objc.objects.delete(queue.pointer);
      this.runtime.free(queue.pointer);
    }
  }

  async async(pointer, block) {
    const queue = this.get(pointer);
    if (!queue.immortal && queue.references === 0) throw new Error('Submitting to a released dispatch queue');
    // Copy while the caller's stack is intact. The compiler's original copy
    // helper forwards byref storage before dispatch_async returns to its caller.
    queue.pending++;
    try {
      const copy = await this.blocks.copy(block);
      if (copy === 0n) throw new Error('dispatch_async requires a block');
      queue.jobs.push({ sequence: this.sequence++, block: copy });
    } catch (error) {
      queue.pending--;
      this.disposeQueue(queue);
      throw error;
    }
  }

  asyncFunction(pointer, context, invoke) {
    const queue = this.get(pointer);
    if (!queue.immortal && queue.references === 0) throw new Error('Submitting to a released dispatch queue');
    if (invoke === 0n) throw new Error('dispatch_async_f requires an invoke function');
    queue.pending++;
    queue.jobs.push({ sequence: this.sequence++, context, invoke });
  }

  async drain() {
    if (this.draining) throw new Error('Dispatch queues cannot be drained recursively');
    this.draining = true;
    let completed = 0;
    try {
      for (;;) {
        // Each queue is FIFO. Among runnable queues choose the oldest submitted
        // callback; guest ARM64 execution is serial on this interpreter.
        const queue = [...this.queues.values()].filter(value => value.jobs.length)
          .sort((a, b) => a.jobs[0].sequence - b.jobs[0].sequence)[0];
        if (!queue) return completed;
        const job = queue.jobs.shift();
        try {
          // Call only after the outer startup/frame returned. Executing inside
          // dispatch_async would re-enter Music while its renderer lock is held.
          const invoke = job.block ? this.blocks.pointer(job.block + 16n) : job.invoke;
          await this.runtime.callAsync(invoke, [job.block ?? job.context]);
          completed++;
        } finally {
          try {
            if (job.block) await this.blocks.release(job.block);
          } finally {
            queue.pending--;
            this.disposeQueue(queue);
          }
        }
      }
    } finally {
      this.draining = false;
    }
  }
}
