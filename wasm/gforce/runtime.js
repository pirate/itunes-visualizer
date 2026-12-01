import { installGForceText } from './text.js';
import { installLibc } from './libc.js';

/** Bind a verified function implementation without adding checks to every CPU instruction. */
export function bindFunction(rt, address, expectedInstruction, handler) {
  address = BigInt(address);
  const entry = rt.offset(address, 4);
  if (rt.view.getUint32(entry, true) !== expectedInstruction) {
    throw new Error(`Unexpected original function at 0x${address.toString(16)}`);
  }
  // The fallback relocates one prologue instruction. PC-relative addresses,
  // literal loads and branches need separate relocation, so reject them here.
  if ((expectedInstruction & 0x1f000000) === 0x10000000
      || (expectedInstruction & 0x7c000000) === 0x14000000
      || (expectedInstruction & 0xff000010) === 0x54000000
      || (expectedInstruction & 0x7e000000) === 0x34000000
      || (expectedInstruction & 0x7e000000) === 0x36000000
      || (expectedInstruction & 0x3b000000) === 0x18000000) throw new Error('Function prologue needs PC-relative relocation');
  const trampoline = rt.allocate(24), displacement = (trampoline - address) / 4n;
  const original = trampoline + 16n, resume = (address + 4n - (original + 4n)) / 4n;
  if (address % 4n || displacement < -0x2000000n || displacement >= 0x2000000n
      || resume < -0x2000000n || resume >= 0x2000000n) throw new Error('Function trampoline is outside ARM64 branch range');
  const imported = rt.bind(`0x${address.toString(16)}`, handler), offset = rt.offset(trampoline, 24);
  // A direct B retains the caller's LR. The nearby stub uses only AAPCS64's
  // scratch register x16, leaving all arguments intact for the existing import
  // bridge. Guarding the original instruction prevents applying this binding
  // to a different executable layout or installing it twice.
  rt.view.setUint32(offset, 0x58000050, true); // LDR X16, [PC, #8]
  rt.view.setUint32(offset + 4, 0xd61f0200, true); // BR X16
  rt.view.setBigUint64(offset + 8, imported, true);
  // Calling this entry executes the displaced prologue and returns to the
  // unchanged body, so uncommon inputs can retain the original implementation.
  rt.view.setUint32(offset + 16, expectedInstruction, true);
  rt.view.setUint32(offset + 20, 0x14000000 | Number(BigInt.asUintN(26, resume)), true);
  rt.view.setUint32(entry, 0x14000000 | Number(BigInt.asUintN(26, displacement)), true);
  return original;
}
/** Framework services used while loading G-Force's original ARM64 bundle. */
export function installGForceHost(runtime, objc, {hostUUID, modifiers = () => 0n, displaySize = () => [globalThis.screen?.width ?? 640, globalThis.screen?.height ?? 480]} = {}) {
  installLibc(runtime);
  installGForceText(runtime, objc);
  const rt = runtime, x = index => rt.cpu.get_x(index);
  const environment = new Map();
  const cstring = value => {
    const bytes = new TextEncoder().encode(value + '\0'), pointer = rt.allocate(bytes.length);
    rt.bytes.set(bytes, rt.offset(pointer, bytes.length)); return pointer;
  };
  for (const [name, value] of Object.entries({HOME: '/home/browser', TMPDIR: '/tmp', LANG: 'en_US.UTF-8'})) environment.set(name, cstring(value));
  rt.bind('_getenv', () => environment.get(rt.readCString(x(0))) ?? 0n);
  rt.bind('_setenv', () => {
    const name = rt.readCString(x(0));
    if (!name || name.includes('=')) return -1;
    if (x(2) || !environment.has(name)) environment.set(name, cstring(rt.readCString(x(1))));
    return 0;
  });
  rt.bind('_unsetenv', () => { environment.delete(rt.readCString(x(0))); return 0; });
  if (!(hostUUID instanceof Uint8Array) || hostUUID.length !== 16) throw new Error('A persistent 16-byte host UUID is required');
  // G-Force uses the host identity during startup. Browser storage must retain
  // this identity across reloads, alongside the original engine's preferences.
  rt.bind('_gethostuuid', () => { rt.bytes.set(hostUUID, rt.offset(x(0), 16)); return 0; });
  const originalSysctl = [...rt.handlers.values()].find(value => value.symbol === '_sysctlbyname').handler;
  rt.bind('_sysctlbyname', () => {
    if (rt.readCString(x(0)) !== 'hw.model') return originalSysctl();
    const value = new TextEncoder().encode('WebAssembly ARM64\0');
    const length = rt.offset(x(2), 8);
    if (x(1)) {
      if (rt.view.getBigUint64(length, true) < BigInt(value.length)) throw new Error('sysctl output buffer is too small');
      rt.bytes.set(value, rt.offset(x(1), value.length));
    }
    rt.view.setBigUint64(length, BigInt(value.length), true);
    return 0;
  });
  rt.bind('_sysctl', () => {
    const offset = rt.offset(x(0), Number(x(1)) * 4);
    const mib = Array.from({length: Number(x(1))}, (_, i) => rt.view.getInt32(offset + i * 4, true));
    // All original workers share one interpreted CPU; reporting one processor
    // keeps their native pool sizes consistent with the scheduler's capacity.
    if (mib.length !== 2 || mib[0] !== 6 || mib[1] !== 3) throw new Error(`Unsupported sysctl MIB ${mib}`);
    if (x(2)) rt.view.setUint32(rt.offset(x(2), 4), 1, true);
    rt.view.setBigUint64(rt.offset(x(3), 8), 4n, true);
    return 0;
  });
  // The browser exposes one drawable display to this guest. Its size is the
  // actual browser screen (or the explicitly supplied headless test surface).
  for (const name of ['_CGGetOnlineDisplayList', '_CGGetActiveDisplayList']) rt.bind(name, () => {
    if (!x(2)) return 1001;
    if (x(1) && x(0)) rt.view.setUint32(rt.offset(x(1), 4), 1, true);
    rt.view.setUint32(rt.offset(x(2), 4), !x(1) || x(0) ? 1 : 0, true);
    return 0;
  });
  rt.bind('_CGMainDisplayID', () => 1);
  rt.bind('_CGDisplayIDToOpenGLDisplayMask', () => x(0) === 1n ? 1 : 0);
  rt.bind('_CGDisplayBounds', () => {
    const size = x(0) === 1n ? displaySize() : [0, 0];
    [0, 0, ...size].forEach((value, index) => rt.writeFloat(value, index, true));
  });
  let mode, modeSize;
  rt.bind('_CGDisplayCurrentMode', () => {
    if (x(0) !== 1n) return 0n;
    const size = displaySize();
    if (!mode || String(size) !== modeSize) {
      const entries = new Map(Object.entries({Width: size[0], Height: size[1], BitsPerPixel: 32}).map(([key, value]) =>
        [key, {key: objc.object('NSString', key), value: objc.object('CFNumber', value)}]));
      mode = objc.object('CFDictionary', {entries, keyCallbacks: 1n, valueCallbacks: 1n}); modeSize = String(size);
    }
    return mode;
  });
  const notificationCenter = objc.object('CFNotificationCenter', {observers: []});
  rt.bind('_CFNotificationCenterGetDistributedCenter', () => notificationCenter);
  rt.bind('_CFNotificationCenterPostNotification', async () => {
    const center = x(0), name = x(1), object = x(2), userInfo = x(3);
    const observers = objc.get(center).value.observers;
    // The bundle posts NSWillBecomeMultiThreadedNotification before Python
    // startup. Deliver within this guest process; no other macOS process is
    // connected to the browser's Foundation objects.
    for (const observer of observers) {
      if (observer.name && objc.string(observer.name) !== objc.string(name)) continue;
      if (observer.object && observer.object !== object) continue;
      await rt.callNestedAsync(observer.callback, [center, observer.observer, name, object, userInfo]);
    }
    return 0;
  });
  rt.bind('_CGEventCreate', () => objc.object('CGEvent', {flags: modifiers()}));
  rt.bind('_CGEventGetFlags', () => objc.get(x(0)).value.flags);
  const attributes = new Map(), mutexes = new Map();
  rt.bind('_pthread_mutexattr_init', () => { attributes.set(x(0), 0); return 0; });
  rt.bind('_pthread_mutexattr_settype', () => {
    if (!attributes.has(x(0)) || ![0n, 1n, 2n].includes(x(1))) return 22;
    attributes.set(x(0), Number(x(1))); return 0;
  });
  rt.bind('_pthread_mutexattr_destroy', () => attributes.delete(x(0)) ? 0 : 22);
  rt.bind('_pthread_mutex_init', () => {
    if (x(1) && !attributes.has(x(1))) return 22;
    mutexes.set(x(0), {type: x(1) ? attributes.get(x(1)) : 0, depth: 0});
    rt.bytes.fill(0, rt.offset(x(0), 64), rt.offset(x(0), 64) + 64);
    rt.view.setBigUint64(rt.offset(x(0), 8), 0x4d55545an, true);
    return 0;
  });
  for (const name of ['_pthread_mutex_lock', '_pthread_mutex_trylock']) rt.bind(name, () => {
    const mutex = mutexes.get(x(0));
    if (!mutex) return 22;
    // G-Force explicitly requests Darwin's recursive mutex type (2). Preserve
    // its recursion count, rather than treating every lock as a successful no-op.
    if (mutex.depth && mutex.type !== 2) {
      if (name === '_pthread_mutex_trylock') return 16;
      throw new Error('G-Force mutex contention requires thread scheduling');
    }
    mutex.depth++; return 0;
  });
  rt.bind('_pthread_mutex_unlock', () => {
    const mutex = mutexes.get(x(0));
    if (!mutex) return 22;
    if (!mutex.depth) return 1;
    mutex.depth--; return 0;
  });
  rt.bind('_pthread_mutex_destroy', () => {
    const mutex = mutexes.get(x(0));
    if (!mutex) return 22;
    if (mutex.depth) return 16;
    mutexes.delete(x(0)); return 0;
  });
  rt.bind('_pthread_self', () => 1n);
  rt.bind('_dlsym', () => {
    const name = rt.readCString(x(1));
    // Old Objective-C garbage-collection entrypoints are optional on modern
    // hosts. Resolve supplied host services and let native code handle absence.
    for (const [pointer, entry] of rt.handlers) if (entry.symbol === '_' + name) return pointer;
    return 0n;
  });
  const processInfo = objc.object('NSProcessInfo');
  objc.on('NSProcessInfo.class', 'processInfo', () => processInfo);
  objc.on('NSProcessInfo', 'processName', () => objc.autoreleasedObject('NSString', 'G-Force WebAssembly'));
  objc.on('NSProcessInfo', 'operatingSystemVersionString', () => objc.autoreleasedObject('NSString', 'WebAssembly'));
  const bundle = objc.object('NSBundle', {path: '/gforce/G-Force.bundle'});
  rt.bind('_CFBundleGetBundleWithIdentifier', () => objc.string(x(0)) === 'com.soundspectrum.G-Force' ? bundle : 0n);
  rt.bind('_CFBundleGetMainBundle', () => bundle);
  rt.bind('_CFBundleCopyBundleURL', () => objc.object('NSURL', {path: objc.get(x(0)).value.path}));
  rt.bind('_CFStringGetBytes', () => {
    const text = objc.string(x(0)).slice(Number(x(1)), Number(x(1) + x(2)));
    const encoding = x(3), capacity = Number(x(7));
    if (encoding !== 0x08000100n) throw new Error(`Unsupported CFString byte encoding ${encoding}`);
    // CFRange counts UTF-16 characters, while the output buffer counts bytes.
    // Advance whole code points so a short buffer never contains partial UTF-8.
    let characters = 0, used = 0;
    for (const point of text) {
      const bytes = new TextEncoder().encode(point);
      if (x(6) && used + bytes.length > capacity) break;
      if (x(6)) rt.bytes.set(bytes, rt.offset(x(6) + BigInt(used), bytes.length));
      used += bytes.length; characters += point.length;
    }
    // On Darwin ARM64 the ninth argument follows the register arguments at SP.
    const lengthPointer = rt.view.getBigUint64(rt.offset(rt.cpu.get_sp(), 8), true);
    if (lengthPointer) rt.view.setBigUint64(rt.offset(lengthPointer, 8), BigInt(used), true);
    return BigInt(characters);
  });
  return {bundle};
}
