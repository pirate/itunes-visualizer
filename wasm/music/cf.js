/** CoreFoundation collection/resource APIs used by the original localization code. */
export function installCF(objc) {
  const rt = objc.runtime, x = index => rt.cpu.get_x(index);
  const object = (type, value) => objc.object(type, value);
  // kCFAllocatorDefault is an exported data variable whose value is NULL.
  // Native code loads its address from the GOT, then dereferences the variable.
  const defaultAllocator = rt.allocate(8);
  rt.view.setBigUint64(rt.offset(defaultAllocator, 8), 0n, true);
  rt.bindData('_kCFAllocatorDefault', defaultAllocator);
  for (const name of ['kCFAllocatorMalloc', 'kCFAllocatorNull']) {
    const allocator = object('CFAllocator', name), cell = rt.allocate(8);
    objc.get(allocator).references = Infinity;
    rt.view.setBigUint64(rt.offset(cell, 8), allocator, true); rt.bindData('_' + name, cell);
  }
  rt.bind('_CFEqual', () => {
    if (x(0) === x(1)) return 1;
    const first = objc.objects.get(x(0)), second = objc.objects.get(x(1));
    if (first?.type === 'NSNumber' && second?.type === 'NSNumber') return first.value == second.value ? 1 : 0;
    return objc.string(x(0)) === objc.string(x(1)) ? 1 : 0;
  });
  rt.bind('_IOPSCopyPowerSourcesInfo', async () => {
    // Browsers without the Battery API cannot supply a power-source snapshot;
    // IOPowerSources permits a null result when no information is available.
    if (typeof navigator === 'undefined' || !navigator.getBattery) return 0n;
    try {
      const battery = await navigator.getBattery();
      return object('IOPSPowerSourcesInfo', { charging: battery.charging });
    } catch { return 0n; }
  });
  const powerTypes = new Map();
  rt.bind('_IOPSGetProvidingPowerSourceType', () => {
    if (!x(0)) return 0n;
    const name = objc.get(x(0)).value.charging ? 'AC Power' : 'Battery Power';
    if (!powerTypes.has(name)) powerTypes.set(name, object('NSString', name));
    return powerTypes.get(name);
  });
  const storePointer = (pointer, index, value) => rt.view.setBigUint64(rt.offset(pointer + BigInt(index * 8), 8), value, true);
  // CF type IDs are opaque equality tokens. These values match the installed
  // CoreFoundation; toll-free bridged Foundation instances share the same ID.
  const types = { String: 7, Dictionary: 18, Number: 22, Array: 19, Data: 20, Boolean: 21, URL: 29, ReadStream: 38, AttributedString: 62 };
  for (const [type, id] of Object.entries(types)) rt.bind(`_CF${type}GetTypeID`, () => id);
  rt.bind('_CFGetTypeID', () => {
    const record = objc.objects.get(x(0));
    if (!record) { objc.string(x(0)); return types.String; }
    const type = record.type.replace(/^(CF|NS)(Mutable)?/, '');
    if (!(type in types)) throw new Error(`Unknown CoreFoundation type ${record.type}`);
    return types[type];
  });
  const canonical = (key, callbacks) => callbacks ? objc.string(key) : key;
  const dictionary = (keyCallbacks, valueCallbacks) => {
    const pointer = object('CFDictionary', { entries: new Map(), keyCallbacks, valueCallbacks });
    objc.get(pointer).dispose = async record => {
      for (const entry of record.value.entries.values()) {
        if (keyCallbacks) await objc.release(entry.key);
        if (valueCallbacks) await objc.release(entry.value);
      }
    };
    return pointer;
  };
  const insert = async (pointer, key, value, replace = true) => {
    const dict = objc.get(pointer).value, name = canonical(key, dict.keyCallbacks), previous = dict.entries.get(name);
    if (previous && !replace) return;
    if (dict.keyCallbacks) objc.retain(key);
    if (dict.valueCallbacks) objc.retain(value);
    dict.entries.set(name, { key, value });
    if (previous) {
      if (dict.keyCallbacks) await objc.release(previous.key);
      if (dict.valueCallbacks) await objc.release(previous.value);
    }
  };
  const fromPlist = async value => {
    if (typeof value === 'string') return object('NSString', value);
    if (typeof value === 'number') return object('NSNumber', BigInt(value));
    if (typeof value === 'boolean') return object('CFBoolean', value);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Unsupported property-list value');
    const pointer = dictionary(true, true);
    for (const [key, item] of Object.entries(value)) {
      const keyPointer = object('NSString', key), valuePointer = await fromPlist(item);
      await insert(pointer, keyPointer, valuePointer);
      await objc.release(keyPointer); await objc.release(valuePointer);
    }
    return pointer;
  };
  objc.cf = { dictionary, insert };
  rt.bind('_CFStringCreateWithCString', () => {
    const offset = rt.offset(x(1), 1), end = rt.bytes.indexOf(0, offset), encoding = x(2);
    if (end < 0) throw new Error('Unterminated CFString C string');
    const bytes = rt.bytes.subarray(offset, end);
    if (encoding !== 0n && encoding !== 0x0600n && encoding !== 0x08000100n) throw new Error(`Unsupported CFStringEncoding ${encoding}`);
    if (encoding === 0x0600n && bytes.some(byte => byte > 127)) return 0n;
    try { return object('NSString', new TextDecoder(encoding === 0n ? 'macintosh' : 'utf-8', { fatal: true }).decode(bytes)); }
    catch (error) { if (error instanceof TypeError) return 0n; throw error; }
  });
  for (const name of ['kCFPreferencesCurrentApplication', 'kCFPreferencesCurrentUser', 'kCFPreferencesAnyUser', 'kCFPreferencesCurrentHost', 'kCFPreferencesAnyHost']) {
    const pointer = rt.allocate(8);
    rt.view.setBigUint64(rt.offset(pointer, 8), object('NSString', name), true); rt.bindData('_' + name, pointer);
  }
  const preferencesKey = (key, application) => {
    const name = application ? objc.string(application) : 'kCFPreferencesCurrentApplication';
    return `${name === 'kCFPreferencesCurrentApplication' ? 'com.apple.Music' : name}:${objc.string(key)}`;
  };
  rt.bind('_CFPreferencesCopyAppValue', async () => {
    const key = preferencesKey(x(0), x(1));
    const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
    return stored === null ? 0n : fromPlist(JSON.parse(stored));
  });
  rt.bind('_CFBooleanGetValue', () => objc.get(x(0)).value ? 1 : 0);
  rt.bind('_CFStringCreateMutable', () => object('NSMutableString', ''));
  rt.bind('_CFStringAppend', () => { objc.get(x(0)).value += objc.string(x(1)); });
  rt.bind('_CFLocaleCopyCurrent', () => object('CFLocale', new Intl.NumberFormat().resolvedOptions().locale));
  rt.bind('_CFNumberFormatterCreate', () => {
    const locale = objc.get(x(1)).value, style = Number(x(2));
    if (style !== 0) throw new Error(`Unsupported CFNumberFormatterStyle ${style}`);
    return object('CFNumberFormatter', new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 0 }));
  });
  rt.bind('_CFNumberFormatterCreateStringWithNumber', () => object('NSString', objc.get(x(1)).value.format(objc.get(x(2)).value)));
  rt.bind('_CFNumberCreate', () => {
    const type = Number(x(1)), pointer = x(2);
    const widths = { 1: 8, 2: 16, 3: 32, 4: 64, 7: 8, 8: 16, 9: 32, 10: 64, 11: 64, 14: 64, 15: 64 };
    if (type === 5 || type === 6 || type === 12 || type === 13 || type === 16) {
      const double = type !== 5 && type !== 12;
      return object('NSNumber', rt.view[double ? 'getFloat64' : 'getFloat32'](rt.offset(pointer, double ? 8 : 4), true));
    }
    const bits = widths[type]; if (!bits) throw new Error(`Unsupported CFNumberType ${type}`);
    const offset = rt.offset(pointer, bits / 8);
    return object('NSNumber', bits === 64 ? rt.view.getBigInt64(offset, true) : BigInt(rt.view[`getInt${bits}`](offset, true)));
  });
  for (const symbol of ['_kCFTypeDictionaryKeyCallBacks', '_kCFTypeDictionaryValueCallBacks']) {
    // Imported callback structures identify CF ownership policy. The collection
    // implementation performs those retains/releases, including original IMPs.
    const pointer = rt.allocate(56); rt.bytes.fill(0, rt.offset(pointer), rt.offset(pointer) + 56);
    rt.bindData(symbol, pointer);
  }
  rt.bind('_CFDictionaryCreateMutable', () => dictionary(x(2) !== 0n, x(3) !== 0n));
  rt.bind('_CFDictionaryGetCount', () => BigInt(objc.get(x(0)).value.entries.size));
  rt.bind('_CFDictionaryGetKeysAndValues', () => {
    let index = 0;
    for (const entry of objc.get(x(0)).value.entries.values()) {
      if (x(1)) storePointer(x(1), index, entry.key);
      if (x(2)) storePointer(x(2), index, entry.value);
      index++;
    }
  });
  rt.bind('_CFDictionaryGetValue', () => {
    const dict = objc.get(x(0)).value;
    return dict.entries.get(canonical(x(1), dict.keyCallbacks))?.value ?? 0n;
  });
  rt.bind('_CFDictionaryGetValueIfPresent', () => {
    const dict = objc.get(x(0)).value, entry = dict.entries.get(canonical(x(1), dict.keyCallbacks));
    if (entry && x(2)) storePointer(x(2), 0, entry.value);
    return entry ? 1 : 0;
  });
  rt.bind('_CFDictionaryAddValue', () => insert(x(0), x(1), x(2), false));
  rt.bind('_CFDictionarySetValue', () => insert(x(0), x(1), x(2)));
  rt.bind('_CFNumberGetValue', () => {
    const number = objc.get(x(0)).value, type = Number(x(1)), destination = x(2);
    const widths = { 1: 8, 2: 16, 3: 32, 4: 64, 7: 8, 8: 16, 9: 32, 10: 64, 11: 64, 14: 64, 15: 64 };
    if (type === 5 || type === 6 || type === 12 || type === 13 || type === 16) {
      const double = type !== 5 && type !== 12, offset = rt.offset(destination, double ? 8 : 4);
      rt.view[double ? 'setFloat64' : 'setFloat32'](offset, Number(number), true);
      return 1;
    }
    const bits = widths[type]; if (!bits) throw new Error(`Unsupported CFNumberType ${type}`);
    const value = BigInt(number), narrowed = BigInt.asIntN(bits, value), offset = rt.offset(destination, bits / 8);
    if (bits === 64) rt.view.setBigInt64(offset, narrowed, true);
    else rt.view[`setInt${bits}`](offset, Number(narrowed), true);
    return value === narrowed ? 1 : 0;
  });
  const resourceURL = () => {
    let name = objc.string(x(1));
    if (x(2)) { const extension = objc.string(x(2)); if (extension) name += '.' + extension; }
    if (x(3)) { const directory = objc.string(x(3)); if (directory) name = directory + '/' + name; }
    return Object.hasOwn(objc.bundleResources ?? {}, name) ? object('NSURL', { resource: name }) : 0n;
  };
  rt.bind('_CFBundleCopyResourceURL', resourceURL);
  rt.bind('_CFBundleCopyResourceURLForLocalization', resourceURL);
  rt.bind('_CFReadStreamCreateWithFile', () => object('CFReadStream', { resource: objc.get(x(1)).value.resource, open: false }));
  rt.bind('_CFReadStreamOpen', () => { objc.get(x(0)).value.open = true; return 1; });
  rt.bind('_CFReadStreamClose', () => { objc.get(x(0)).value.open = false; });
  rt.bind('_CFPropertyListCreateWithStream', async () => {
    const stream = objc.get(x(1)).value, format = x(4), error = x(5);
    if (!stream.open) throw new Error('CFReadStream is not open');
    // The extractor decodes the actual binary plist with macOS plist semantics;
    // the guest still executes its original traversal/localization/registration.
    const result = await fromPlist(objc.bundleResources[stream.resource]);
    if (format) rt.view.setBigInt64(rt.offset(format, 8), 200n, true);
    if (error) storePointer(error, 0, 0n);
    return result;
  });
}
