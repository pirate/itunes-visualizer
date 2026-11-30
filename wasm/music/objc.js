import { installCF } from './cf.js';
import { installLayers } from './layers.js';
import { installGraphics } from './graphics.js';

/** Objective-C ABI dispatch for the original Music machine code. */
export class ObjCRuntime {
  constructor(runtime) {
    this.runtime = runtime;
    this.objects = new Map();
    // Original wave drawing creates/releases tens of thousands of tiny paths.
    // Cache their deallocated host records/guest slots, as CF object allocators
    // do, without keeping them addressable or changing their reference counts.
    this.objectPools = new Map([['CGPath', []]]);
    this.classes = new Map();
    this.methods = new Map();
    this.calls = [];
    this.nativeMethods = new Map();
    this.selectorPointers = new Map();
    this.weakReferences = new Map();
    this.bundleTables = null;
    this.mainBundle = 0n;
    runtime.logs ??= [];
    runtime.bind('_os_log_create', () => this.object('OS_os_log', {
      subsystem: runtime.readCString(runtime.cpu.get_x(0)),
      category: runtime.readCString(runtime.cpu.get_x(1)),
    }));
    runtime.bind('_os_log_type_enabled', () => {
      this.get(runtime.cpu.get_x(0));
      // Match the default unified-logging policy: default/error/fault enabled;
      // info and debug require an explicit logging configuration.
      return [0n, 16n, 17n].includes(runtime.cpu.get_x(1) & 255n) ? 1 : 0;
    });
    const writeLog = () => {
      const log = this.get(runtime.cpu.get_x(1));
      const size = Number(runtime.cpu.get_x(5));
      const offset = size ? runtime.offset(runtime.cpu.get_x(4), size) : 0;
      runtime.logs.push({ ...log.value, type: Number(runtime.cpu.get_x(2) & 255n), format: runtime.readCString(runtime.cpu.get_x(3)), payload: runtime.bytes.slice(offset, offset + size), stack: runtime.backtrace() });
      if (runtime.logs.length > 1000) runtime.logs.shift();
    };
    for (const symbol of ['__os_log_impl', '__os_log_error_impl', '__os_log_fault_impl', '__os_log_debug_impl']) runtime.bind(symbol, writeLog);
    for (const entry of runtime.imports) {
      const prefix = '_OBJC_CLASS_$_';
      if (entry.symbol.startsWith(prefix)) runtime.bindData(entry.symbol, this.class(entry.symbol.slice(prefix.length)));
    }
    runtime.bind('_objc_msgSend', () => this.send());
    runtime.bind('_objc_msgSendSuper2', () => {
      const pair = runtime.offset(runtime.cpu.get_x(0), 16);
      const receiver = runtime.view.getBigUint64(pair, true);
      const cls = this.get(runtime.view.getBigUint64(pair + 8, true));
      runtime.cpu.set_x(0, receiver);
      return this.send(cls.superclass);
    });
    for (const symbol of ['_objc_opt_new', '_objc_alloc_init', '_objc_alloc']) runtime.bind(symbol, () => {
      const record = this.get(runtime.cpu.get_x(0));
      if (!record.isClass) throw new Error(`${symbol} expects a class`);
      const pointer = this.object(record.type);
      if (symbol !== '_objc_alloc' && record.native) {
        runtime.cpu.set_x(0, pointer);
        runtime.cpu.set_x(1, this.selector('init'));
        return this.send();
      }
      return pointer;
    });
    for (const symbol of ['_objc_retain', '_objc_retainAutoreleasedReturnValue', '_objc_claimAutoreleasedReturnValue']) {
      runtime.bind(symbol, () => this.retain(runtime.cpu.get_x(0)));
    }
    runtime.bind('_objc_release', () => this.release(runtime.cpu.get_x(0)));
    runtime.bind('_objc_autoreleasePoolPush', () => this.pushAutoreleasePool());
    runtime.bind('_objc_autoreleasePoolPop', () => this.popAutoreleasePool(runtime.cpu.get_x(0)));
    for (const symbol of ['_objc_autorelease', '_objc_autoreleaseReturnValue']) {
      runtime.bind(symbol, () => this.autorelease(runtime.cpu.get_x(0)));
    }
    for (const symbol of ['_objc_retainAutorelease', '_objc_retainAutoreleaseReturnValue']) {
      runtime.bind(symbol, () => this.autorelease(this.retain(runtime.cpu.get_x(0))));
    }
    runtime.bind('_objc_unsafeClaimAutoreleasedReturnValue', () => runtime.cpu.get_x(0));
    runtime.bind('_objc_storeStrong', async () => {
      const offset = runtime.offset(runtime.cpu.get_x(0), 8);
      const value = runtime.cpu.get_x(1);
      const previous = runtime.view.getBigUint64(offset, true);
      if (value === previous) return;
      // Retain first because releasing the old object may release its reference
      // to the replacement object; this ordering is part of ARC's ABI.
      await this.retain(value);
      runtime.view.setBigUint64(offset, value, true);
      await this.release(previous);
    });
    runtime.bind('_objc_storeWeak', () => this.storeWeak(runtime.cpu.get_x(0), runtime.cpu.get_x(1)));
    runtime.bind('_objc_initWeak', () => {
      const location = runtime.cpu.get_x(0);
      runtime.view.setBigUint64(runtime.offset(location, 8), 0n, true);
      return this.storeWeak(location, runtime.cpu.get_x(1));
    });
    runtime.bind('_objc_destroyWeak', () => { this.storeWeak(runtime.cpu.get_x(0), 0n); });
    runtime.bind('_objc_loadWeakRetained', () => {
      const pointer = runtime.view.getBigUint64(runtime.offset(runtime.cpu.get_x(0), 8), true);
      if (!pointer || this.objects.get(pointer)?.references === 0) return 0n;
      return this.retain(pointer);
    });
    this.installFoundation();
    installCF(this);
    installLayers(this);
    installGraphics(this);
    this.installDescriptors();
  }

  loadClasses(classes, methods) {
    // These are dyld_info/Mach-O facts from the same extracted image. Local
    // Objective-C methods remain ARM64 code; only imported OS classes use JS.
    for (const line of classes.trim().split('\n').slice(1)) {
      const [address, type, size, superclass] = line.split('\t');
      const pointer = BigInt(address);
      this.classes.set(type, pointer);
      this.objects.set(pointer, { pointer, type, value: {}, properties: {}, references: Infinity, isClass: true, native: true, instanceSize: Number(size), superclass });
    }
    for (const line of methods.trim().split('\n').slice(1)) {
      const [type, kind, selector, address] = line.split('\t');
      this.nativeMethods.set(`${type}${kind === '+' ? '.class' : ''}:${selector}`, BigInt(address));
    }
    for (const pointer of this.classes.values()) {
      const record = this.get(pointer);
      if (!record.native) continue;
      const parent = record.superclass;
      record.superclass = parent.startsWith('0x') ? this.objects.get(BigInt(parent))?.type : parent.match(/_OBJC_CLASS_\$_([^ ]+)/)?.[1];
    }
  }

  loadBundle(tables, resources = {}) {
    this.bundleTables = tables;
    this.bundleResources = resources;
    if (!this.mainBundle) this.mainBundle = this.object('NSBundle');
  }

  selector(name) {
    if (!this.selectorPointers.has(name)) {
      const bytes = new TextEncoder().encode(name + '\0');
      const pointer = this.runtime.allocate(bytes.length);
      this.runtime.bytes.set(bytes, this.runtime.offset(pointer, bytes.length));
      this.selectorPointers.set(name, pointer);
    }
    return this.selectorPointers.get(name);
  }

  class(type) {
    if (!this.classes.has(type)) {
      const pointer = this.object(type);
      this.objects.get(pointer).isClass = true;
      this.classes.set(type, pointer);
    }
    return this.classes.get(type);
  }

  object(type, value = {}) {
    const cls = this.objects.get(this.classes.get(type));
    const size = cls?.instanceSize ?? 16;
    const recycled = this.objectPools.get(type)?.pop();
    const pointer = recycled?.pointer ?? this.runtime.allocate(size);
    // objc_alloc returns zeroed instance storage. malloc-style guest recycling
    // must not leave an earlier object's ivars in a newly allocated instance.
    const offset = this.runtime.offset(pointer, size);
    this.runtime.bytes.fill(0, offset, offset + size);
    if (type === 'NSUUID') {
      value = crypto.getRandomValues(new Uint8Array(16));
      value[6] = (value[6] & 0x0f) | 0x40;
      value[8] = (value[8] & 0x3f) | 0x80;
    }
    if (type === 'NSMutableDictionary' && !(value instanceof Map)) value = new Map();
    if (type === 'NSMutableString' && typeof value !== 'string') value = '';
    const record = recycled ?? {};
    Object.assign(record, { pointer, type, value, properties: {}, references: 1, isClass: false, native: cls?.native ?? false });
    this.objects.set(pointer, record);
    if (cls?.native) this.runtime.view.setBigUint64(this.runtime.offset(pointer, 8), cls.pointer, true);
    return pointer;
  }

  pushAutoreleasePool() {
    const token = this.runtime.allocate(16);
    this.runtime.autoreleasePools.push({ token, objects: [] });
    return token;
  }

  popAutoreleasePool(token) {
    const pools = this.runtime.autoreleasePools;
    const index = pools.findIndex(pool => pool.token === token);
    if (index < 0) throw new Error('Invalid Objective-C autorelease pool token');
    // Original module constructors also use pools through synchronous call().
    // An empty pool requires no guest destructor invocation or async suspension.
    if (pools.slice(index).every(pool => pool.objects.length === 0)) {
      for (const pool of pools.splice(index).reverse()) this.runtime.free(pool.token);
      return;
    }
    return this.drainAutoreleasePools(index);
  }

  async drainAutoreleasePools(index) {
    const pools = this.runtime.autoreleasePools;
    while (pools.length > index) {
      const pool = pools.at(-1);
      // Keep the pool active during destructors: their newly-autoreleased
      // objects must drain at this same boundary, in reverse insertion order.
      while (pool.objects.length && pools.at(-1) === pool) await this.release(pool.objects.pop());
      if (pools.at(-1) !== pool) continue;
      pools.pop();
      this.runtime.free(pool.token);
    }
  }

  autorelease(pointer) {
    if (pointer === 0n) return pointer;
    // Follow objc4's non-elided return path. A subsequent retain/claim gives
    // the caller its own +1 reference; the pool later releases the original +1.
    const pool = this.runtime.autoreleasePools.at(-1);
    if (pool) pool.objects.push(pointer);
    return pointer;
  }

  autoreleasedObject(type, value) {
    return this.autorelease(this.object(type, value));
  }

  get(pointer) {
    const record = this.objects.get(BigInt(pointer));
    if (!record) throw new Error(`Unknown Objective-C object 0x${BigInt(pointer).toString(16)}`);
    return record;
  }

  string(pointer) {
    pointer = BigInt(pointer);
    const record = this.objects.get(pointer);
    if (record) {
      if (record.type !== 'NSString' && record.type !== 'NSMutableString') throw new Error(`Expected NSString, got ${record.type}`);
      return record.value;
    }
    // Constant CFStrings belong to the mapped image. Their original relocated
    // character pointer and explicit length avoid interpreting tagged bytes as
    // an invented JavaScript string object.
    const { view, bytes } = this.runtime;
    const offset = this.runtime.offset(pointer, 32);
    const flags = view.getUint32(offset + 8, true);
    const data = view.getBigUint64(offset + 16, true);
    const length = Number(view.getBigUint64(offset + 24, true));
    const wide = (flags & 0x10) !== 0;
    const start = this.runtime.offset(data, length * (wide ? 2 : 1));
    return new TextDecoder(wide ? 'utf-16le' : 'utf-8').decode(bytes.subarray(start, start + length * (wide ? 2 : 1)));
  }

  storeWeak(location, pointer) {
    const offset = this.runtime.offset(location, 8);
    const previous = this.runtime.view.getBigUint64(offset, true);
    this.weakReferences.get(previous)?.delete(location);
    if (pointer) {
      if (this.get(pointer).references === 0) pointer = 0n;
      else {
        if (!this.weakReferences.has(pointer)) this.weakReferences.set(pointer, new Set());
        this.weakReferences.get(pointer).add(location);
      }
    }
    this.runtime.view.setBigUint64(offset, pointer, true);
    return pointer;
  }

  retain(pointer) {
    if (pointer === 0n) return 0n;
    if (this.dispatch?.has(pointer)) return this.dispatch.retain(pointer);
    if (this.blocks?.isBlock(pointer)) return this.blocks.retain(pointer);
    const record = this.objects.get(pointer);
    if (record) record.references++;
    else this.string(pointer); // Validate immutable constant-string objects.
    return pointer;
  }

  release(pointer) {
    if (pointer === 0n) return;
    if (this.dispatch?.has(pointer)) return this.dispatch.release(pointer);
    if (this.blocks?.isBlock(pointer)) return this.blocks.release(pointer);
    const record = this.objects.get(pointer);
    if (record) {
      if (record.isClass) return;
      if (--record.references < 0) throw new Error(`Over-release of ${record.type}`);
      if (record.references === 0) {
        // ARC weak references become nil when their object is destroyed. The
        // original MetalDrawPhase keeps weak references to its OS-owned view,
        // queue, device and shared buffers, so ownership cannot be approximated.
        for (const location of this.weakReferences.get(pointer) ?? []) {
          this.runtime.view.setBigUint64(this.runtime.offset(location, 8), 0n, true);
        }
        this.weakReferences.delete(pointer);
        return this.dispose(record);
      }
    } else this.string(pointer);
  }

  dispose(record) {
    const pool = this.objectPools.get(record.type);
    if (pool && !record.native && !record.dispose && Object.keys(record.properties).length === 0) {
      // Plain CGPath teardown has no original destructor or retained children.
      // Keep it synchronous so the interpreter can resume without a microtask.
      this.objects.delete(record.pointer);
      record.value = null;
      if (pool.length < 128) pool.push(record);
      else this.runtime.free(record.pointer);
      return;
    }
    return this.disposeAsync(record);
  }

  async disposeAsync(record) {
    // Run original dealloc/.cxx_destruct IMPs before making their memory
    // reusable. Descriptor ownership mirrors the corresponding retained setters
    // and lazily allocated arrays below, instead of guessing from pointer values.
    if (record.native) await this.destroy(record);
    for (const property of ['label', 'vertexFunction', 'fragmentFunction', 'vertexDescriptor', 'colorAttachments', 'attributes', 'layouts', 'texture']) {
      if (record.properties[property]) await this.release(record.properties[property]);
    }
    if (record.type === 'NSMutableDictionary' || record.type.endsWith('DescriptorArray')) {
      for (const pointer of record.value.values()) await this.release(pointer);
    }
    // OS-backed objects own resources in addition to their ObjC instance bytes.
    // Let their backend release those resources after original native teardown.
    if (record.dispose) await record.dispose(record);
    this.objects.delete(record.pointer);
    const pool = this.objectPools.get(record.type);
    if (pool && !record.native && pool.length < 128) {
      // Drop geometry before caching the slot; a retained path is never pooled
      // until its final release, and copied CGContext paths keep their own refs.
      record.value = null; record.properties = {}; delete record.dispose;
      pool.push(record);
      return;
    }
    if (this.runtime.allocations.has(record.pointer)) this.runtime.free(record.pointer);
  }

  async destroy(record) {
    const dealloc = this.nativeMethods.get(`${record.type}:dealloc`);
    if (dealloc) return this.runtime.callNestedAsync(dealloc, [record.pointer, this.selector('dealloc')]);
    return this.destroyIvars(record);
  }

  async destroyIvars(record) {
    for (let type = record.type; type; type = this.objects.get(this.classes.get(type))?.superclass) {
      const method = this.nativeMethods.get(`${type}:.cxx_destruct`);
      if (method) await this.runtime.callNestedAsync(method, [record.pointer, this.selector('.cxx_destruct')]);
    }
  }

  on(type, selector, implementation) {
    this.methods.set(`${type}:${selector}`, implementation);
  }

  send(startType) {
    const cpu = this.runtime.cpu;
    const pointer = cpu.get_x(0);
    if (pointer === 0n) {
      // Match objc4's ARM64 LReturnZero ABI, including floating/aggregate returns.
      // https://github.com/apple-oss-distributions/objc4/blob/main/runtime/Messengers.subproj/objc-msg-arm64.s
      cpu.set_x(1, 0n);
      for (let index = 0; index < 4; index++) cpu.set_v(index, 0n, 0n);
      return 0n;
    }
    const selector = this.runtime.readCString(cpu.get_x(1));
    const record = this.get(pointer);
    if (record.references === 0 && selector !== 'dealloc') throw new Error(`Message ${selector} sent to released ${record.type}`);
    let type = startType ?? record.type;
    let handler;
    while (type) {
      const key = `${type}${record.isClass ? '.class' : ''}:${selector}`;
      const imp = this.nativeMethods.get(key);
      // objc_msgSend tail-calls the IMP: preserve the caller's exact SP, LR,
      // integer/vector arguments and indirect return pointer, including varargs.
      if (imp) return { pc: imp };
      handler = this.methods.get(key);
      if (handler) break;
      type = this.objects.get(this.classes.get(type))?.superclass;
    }
    type ??= record.type;
    // Objective-C reserves x0/x1 for self/_cmd. Integer/pointer arguments after
    // x7 continue at the caller's SP; Metal's long blit selectors use this path.
    // Floating-point arguments remain in v0-v7 and are read by their handlers.
    const count = Math.max(6, (selector.match(/:/g) ?? []).length);
    const args = Array.from({ length: count }, (_, index) => index < 6 ? cpu.get_x(index + 2) : this.runtime.view.getBigUint64(this.runtime.offset(cpu.get_sp() + BigInt((index - 6) * 8), 8), true));
    this.calls.push({ type, selector, pointer, args });
    if (this.calls.length > 1000) this.calls.shift();
    if (!handler) throw new Error(`Unsupported Objective-C selector -[${type} ${selector}]`);
    return handler(record, args, this);
  }

  installFoundation() {
    const runtime = this.runtime, x = index => runtime.cpu.get_x(index);
    // Native layer lookup compares NSString values, not object identities.
    this.on('NSString', 'isEqualToString:', (record, [pointer]) => pointer !== 0n && this.string(record.pointer) === this.string(pointer) ? 1n : 0n);
    const bundle = () => {
      if (!this.mainBundle) this.mainBundle = this.object('NSBundle');
      return this.mainBundle;
    };
    const localized = (key, value, table) => {
      if (!this.bundleTables) throw new Error('Music bundle string tables have not been loaded');
      const name = key ? this.string(key) : '';
      const fallback = value ? this.string(value) : '';
      const tableName = table ? this.string(table) || 'Localizable' : 'Localizable';
      // NSBundle's documented missing-key behavior returns the provided value,
      // then the key. All existing translations come from the installed bundle.
      return this.bundleTables[tableName]?.[name] ?? (fallback || name);
    };
    this.on('NSBundle.class', 'mainBundle', bundle);
    this.on('NSBundle', 'localizedStringForKey:value:table:', (_, [key, value, table]) => this.autoreleasedObject('NSString', localized(key, value, table)));
    runtime.bind('_CFBundleGetMainBundle', bundle);
    runtime.bind('_CFBundleCopyLocalizedString', () => this.object('NSString', localized(x(1), x(2), x(3))));
    this.on('NSMutableString', 'appendString:', (record, [text]) => { record.value += this.string(text); });
    this.on('NSMutableString', 'init', record => record.pointer);
    runtime.bind('_CFRetain', () => this.retain(x(0)));
    runtime.bind('_CFRelease', () => this.release(x(0)));
    runtime.bind('_CFStringGetLength', () => BigInt(this.string(x(0)).length));
    runtime.bind('_CFStringGetCharacterAtIndex', () => {
      const text = this.string(x(0)), index = Number(x(1));
      if (index < 0 || index >= text.length) throw new RangeError('CFString character index out of bounds');
      return text.charCodeAt(index);
    });
    runtime.bind('_CFStringGetCharacters', () => {
      // CFRange is two 64-bit integers passed in x1/x2 on ARM64. CFString
      // lengths and characters are UTF-16 code units, including surrogate pairs.
      const text = this.string(x(0)), start = Number(x(1)), length = Number(x(2));
      if (start < 0 || length < 0 || start + length > text.length) throw new RangeError('CFString range out of bounds');
      const offset = runtime.offset(x(3), length * 2);
      for (let index = 0; index < length; index++) runtime.view.setUint16(offset + index * 2, text.charCodeAt(start + index), true);
    });
    runtime.bind('_CFStringCreateCopy', () => this.object('NSString', this.string(x(1))));
    runtime.bind('_CFStringCreateWithCharacters', () => {
      const length = Number(x(2)), offset = runtime.offset(x(1), length * 2);
      let text = '';
      for (let index = 0; index < length; index++) text += String.fromCharCode(runtime.view.getUint16(offset + index * 2, true));
      return this.object('NSString', text);
    });
    this.on('NSObject', 'init', record => record.pointer);
    this.on('NSObject', 'dealloc', record => this.destroyIvars(record));
    this.on('NSObject', 'autorelease', record => this.autorelease(record.pointer));
    this.on('NSObject', 'retain', record => this.retain(record.pointer));
    this.on('NSObject', 'release', record => this.release(record.pointer));
    this.on('NSUUID', 'init', record => record.pointer);
    this.on('NSUUID', 'getUUIDBytes:', (record, [destination]) => {
      const offset = this.runtime.offset(destination, 16);
      this.runtime.bytes.set(record.value, offset);
    });
    this.on('NSMutableDictionary.class', 'dictionary', () => this.autoreleasedObject('NSMutableDictionary', new Map()));
    this.on('NSString.class', 'stringWithUTF8String:', (_, [pointer]) => this.autoreleasedObject('NSString', this.runtime.readCString(pointer)));
    this.on('NSString.class', 'stringWithCString:encoding:', (_, [pointer, encoding]) => {
      if (encoding !== 1n && encoding !== 4n && encoding !== 30n) throw new Error(`Unsupported NSString encoding ${encoding}`);
      const offset = this.runtime.offset(pointer, 1), end = this.runtime.bytes.indexOf(0, offset);
      if (end < 0) throw new Error('Unterminated NSString C string');
      const bytes = this.runtime.bytes.subarray(offset, end);
      // Music's original resource labels use NSMacOSRomanStringEncoding (30).
      // Decode bytes before making the NSString; UTF-8 would replace accented
      // MacRoman characters and change dictionary keys and labels.
      if (encoding === 1n && bytes.some(byte => byte > 127)) return 0n;
      const text = new TextDecoder(encoding === 30n ? 'macintosh' : 'utf-8', { fatal: true }).decode(bytes);
      return this.autoreleasedObject('NSString', text);
    });
    // Keep 64-bit integers as BigInt: UUID-derived dictionary keys commonly
    // exceed the integer precision of a JavaScript Number.
    const integers = { Char: [8, true], UnsignedChar: [8, false], Short: [16, true], UnsignedShort: [16, false], Int: [32, true], UnsignedInt: [32, false], Long: [64, true], UnsignedLong: [64, false], LongLong: [64, true], UnsignedLongLong: [64, false], Integer: [64, true], UnsignedInteger: [64, false] };
    for (const [type, [bits, signed]] of Object.entries(integers)) {
      const convert = value => (signed ? BigInt.asIntN : BigInt.asUintN)(bits, value);
      this.on('NSNumber.class', `numberWith${type}:`, (_, [value]) => this.autoreleasedObject('NSNumber', convert(value)));
      this.on('NSNumber', `initWith${type}:`, (record, [value]) => { record.value = convert(value); return record.pointer; });
      this.on('NSNumber', `${type[0].toLowerCase()}${type.slice(1)}Value`, record => {
        const value = typeof record.value === 'bigint' ? record.value : BigInt(Math.trunc(record.value));
        // The ARM64 integer result register contains two's-complement bits.
        return BigInt.asUintN(64, convert(value));
      });
    }
    for (const [type, double] of [['Float', false], ['Double', true]]) {
      this.on('NSNumber.class', `numberWith${type}:`, () => this.autoreleasedObject('NSNumber', this.runtime.readFloat(0, double)));
      this.on('NSNumber', `initWith${type}:`, record => { record.value = this.runtime.readFloat(0, double); return record.pointer; });
      this.on('NSNumber', `${type.toLowerCase()}Value`, record => { this.runtime.writeFloat(Number(record.value), 0, double); });
    }
    this.on('NSNumber.class', 'numberWithBool:', (_, [value]) => this.autoreleasedObject('NSNumber', value === 0n ? 0n : 1n));
    this.on('NSNumber', 'initWithBool:', (record, [value]) => { record.value = value === 0n ? 0n : 1n; return record.pointer; });
    this.on('NSNumber', 'boolValue', record => record.value === 0n || record.value === 0 ? 0n : 1n);
    const dictionaryKey = pointer => {
      const record = this.objects.get(pointer);
      if (record?.type !== 'NSNumber') return this.string(pointer);
      const value = record.value;
      // NSNumber equality compares numeric values across storage types. Thus
      // NSNumber(double: 1) and NSNumber(int: 1) identify the same entry, while
      // NSString("1") remains a different key.
      return typeof value === 'number' && Number.isInteger(value) ? BigInt(value) : value;
    };
    for (const selector of ['objectForKey:', 'objectForKeyedSubscript:']) this.on('NSMutableDictionary', selector, (record, [key]) => record.value.get(dictionaryKey(key)) ?? 0n);
    for (const selector of ['setObject:forKey:', 'setObject:forKeyedSubscript:']) this.on('NSMutableDictionary', selector, async (record, [object, key]) => {
      const name = dictionaryKey(key), previous = record.value.get(name);
      if (object === 0n) {
        if (selector === 'setObject:forKey:') throw new Error('NSMutableDictionary cannot store nil');
        record.value.delete(name);
        if (previous) await this.release(previous);
        return;
      }
      await this.retain(object);
      if (previous) await this.release(previous);
      record.value.set(name, object);
    });
    this.on('NSMutableDictionary', 'count', record => BigInt(record.value.size));
    this.on('NSMutableDictionary', 'removeObjectForKey:', async (record, [key]) => {
      const name = dictionaryKey(key), previous = record.value.get(name);
      record.value.delete(name);
      if (previous) await this.release(previous);
    });
  }

  installDescriptors() {
    // Descriptor properties are OS API state populated by original MetalPipeline
    // instructions. Only documented descriptor selectors are accepted; device
    // resource creation remains a required backend operation, never a success stub.
    const types = {
      MTLRenderPipelineDescriptor: ['label', 'rasterSampleCount', 'vertexFunction', 'fragmentFunction', 'vertexDescriptor', 'depthAttachmentPixelFormat', 'stencilAttachmentPixelFormat'],
      MTLRenderPipelineColorAttachmentDescriptor: ['pixelFormat', 'blendingEnabled', 'sourceRGBBlendFactor', 'destinationRGBBlendFactor', 'sourceAlphaBlendFactor', 'destinationAlphaBlendFactor', 'rgbBlendOperation', 'alphaBlendOperation', 'writeMask'],
      MTLDepthStencilDescriptor: ['label', 'depthCompareFunction', 'depthWriteEnabled'],
      MTLVertexAttributeDescriptor: ['format', 'offset', 'bufferIndex'],
      MTLVertexBufferLayoutDescriptor: ['stride', 'stepRate', 'stepFunction'],
    };
    for (const [type, properties] of Object.entries(types)) for (const property of properties) {
      const setter = `set${property[0].toUpperCase()}${property.slice(1)}:`;
      this.on(type, setter, async (record, [value]) => {
        if (['label', 'vertexFunction', 'fragmentFunction', 'vertexDescriptor'].includes(property)) {
          await this.retain(value);
          if (record.properties[property]) await this.release(record.properties[property]);
        }
        record.properties[property] = value;
      });
      this.on(type, property, record => record.properties[property] ?? 0n);
    }
    for (const [type, property, itemType] of [
      ['MTLRenderPipelineDescriptor', 'colorAttachments', 'MTLRenderPipelineColorAttachmentDescriptor'],
      ['MTLVertexDescriptor', 'attributes', 'MTLVertexAttributeDescriptor'],
      ['MTLVertexDescriptor', 'layouts', 'MTLVertexBufferLayoutDescriptor'],
    ]) this.on(type, property, record => {
      if (!record.properties[property]) record.properties[property] = this.object(`${itemType}Array`, new Map());
      return record.properties[property];
    });
    for (const type of ['MTLRenderPipelineColorAttachmentDescriptor', 'MTLVertexAttributeDescriptor', 'MTLVertexBufferLayoutDescriptor']) {
      this.on(`${type}Array`, 'objectAtIndexedSubscript:', (record, [index]) => {
        if (!record.value.has(index)) record.value.set(index, this.object(type));
        return record.value.get(index);
      });
    }
  }
}
