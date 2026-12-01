import { rand_r } from '../music/libc.js';

/** Darwin libc operations used by G-Force's C++ and Python runtimes. */
export function installLibc(rt) {
  const x = i => rt.cpu.get_x(i);
  // Darwin rand and rand_r share the same recurrence. Reuse the already
  // preserved implementation, with the process-global seed initialized to 1.
  // Native rand/srand comparisons include all 32-bit unsigned seed boundaries.
  const randomState = new DataView(new ArrayBuffer(4)); randomState.setUint32(0, 1, true);
  rt.bind('_srand', () => { randomState.setUint32(0, Number(BigInt.asUintN(32, x(0))), true); });
  rt.bind('_rand', () => rand_r(randomState, 0));

  const floatingBits = new DataView(new ArrayBuffer(8));
  const decimal = (value, places) => {
    // printf rounds the exact binary value to nearest/even. JavaScript's
    // toFixed rounds halfway values away from zero (0.125 becomes 0.13), which
    // changes numbers serialized by the original Python/C++ configuration code.
    floatingBits.setFloat64(0, value, true);
    const bits = floatingBits.getBigUint64(0, true), exponent = Number(bits >> 52n & 2047n);
    let numerator = bits & 0xfffffffffffffn, denominator = 1n;
    if (exponent) numerator |= 1n << 52n;
    const binaryPlaces = (exponent ? exponent - 1023 : -1022) - 52;
    if (binaryPlaces < 0) denominator <<= BigInt(-binaryPlaces);
    else numerator <<= BigInt(binaryPlaces);
    if (places < 0) denominator *= 10n ** BigInt(-places);
    else numerator *= 10n ** BigInt(places);
    const whole = numerator / denominator, remainder = numerator % denominator * 2n;
    return whole + (remainder > denominator || remainder === denominator && (whole & 1n) ? 1n : 0n);
  };
  const floating = (value, conversion, precision, alternate) => {
    if (!Number.isFinite(value)) return Number.isNaN(value) ? 'nan' : 'inf';
    const fixed = places => {
      const digits = decimal(value, places).toString().padStart(places + 1, '0');
      return places ? digits.slice(0, -places) + '.' + digits.slice(-places) : digits + (alternate ? '.' : '');
    };
    if (/[fF]/.test(conversion)) return fixed(precision ?? 6);
    const general = /[gG]/.test(conversion), significant = general ? Math.max(1, precision ?? 6) : (precision ?? 6) + 1;
    let exponent = value ? Math.floor(Math.log10(value)) : 0;
    if (value) {
      while (value < 10 ** exponent) exponent--;
      while (value >= 10 ** (exponent + 1)) exponent++;
    }
    let coefficient = decimal(value, significant - 1 - exponent);
    if (coefficient >= 10n ** BigInt(significant)) { coefficient /= 10n; exponent++; }
    // C's %g switches to exponential notation below 1e-4; JavaScript's
    // toPrecision uses a different boundary. Select the C representation after
    // rounding, because rounding can move the value across a power of ten.
    let result;
    if (general && exponent >= -4 && exponent < significant) result = fixed(significant - 1 - exponent);
    else {
      const digits = coefficient.toString().padStart(significant, '0');
      const fraction = significant > 1 ? '.' + digits.slice(1) : alternate ? '.' : '';
      result = digits[0] + fraction + 'e' + (exponent < 0 ? '-' : '+') + Math.abs(exponent).toString().padStart(2, '0');
    }
    if (general && !alternate) result = result.replace(/(\.\d*?[1-9])0+(?=e|$)|\.0+(?=e|$)/, '$1');
    return result;
  };
  const format = (pattern, argumentsPointer) => {
    let cursor = argumentsPointer;
    // Darwin ARM64 va_list points at eight-byte argument slots on the stack;
    // unlike fixed arguments, doubles are not passed in SIMD registers here.
    const next = floating => {
      const offset = rt.offset(cursor, 8); cursor += 8n;
      return floating ? rt.view.getFloat64(offset, true) : rt.view.getBigUint64(offset, true);
    };
    return pattern.replace(/%([-+ #0]*)(\*|\d+)?(?:\.(\*|\d*))?(hh|ll|[hljztL])?([%diuoxXfFeEgGcspn])/g,
      (token, flags, width, precision, length, conversion) => {
        if (conversion === '%') return '%';
        width = width === '*' ? Number(BigInt.asIntN(32, next())) : Number(width ?? 0);
        precision = precision === '*' ? Number(BigInt.asIntN(32, next())) : precision === undefined ? undefined : Number(precision);
        if (width < 0) { flags += '-'; width = -width; }
        if (precision < 0) precision = undefined;
        if (conversion === 'n') throw new Error('printf %n is not implemented');
        const isFloat = /[fFeEgG]/.test(conversion), value = next(isFloat);
        let text, prefix = '';
        if (conversion === 's') {
          text = value ? rt.readCString(value) : '(null)';
          if (precision !== undefined) text = new TextDecoder().decode(new TextEncoder().encode(text).subarray(0, precision));
        } else if (conversion === 'c') text = String.fromCharCode(Number(value & 255n));
        else if (isFloat) {
          text = floating(Math.abs(value), conversion, precision, flags.includes('#'));
          if (conversion === conversion.toUpperCase()) text = text.toUpperCase();
          prefix = value < 0 || Object.is(value, -0) ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '';
        } else {
          const bits = length === 'hh' ? 8 : length === 'h' ? 16 : length ? 64 : 32;
          const integer = /[di]/.test(conversion) ? BigInt.asIntN(bits, value) : BigInt.asUintN(conversion === 'p' ? 64 : bits, value);
          const radix = conversion === 'o' ? 8 : /[xXp]/.test(conversion) ? 16 : 10;
          text = (integer < 0n ? -integer : integer).toString(radix);
          if (precision === 0 && integer === 0n) text = '';
          if (precision !== undefined) text = text.padStart(precision, '0');
          if (conversion === 'X') text = text.toUpperCase();
          prefix = integer < 0n ? '-' : /[di]/.test(conversion) && flags.includes('+') ? '+' : /[di]/.test(conversion) && flags.includes(' ') ? ' ' : '';
          if (conversion === 'p' || flags.includes('#') && integer !== 0n && radix === 16) prefix += conversion === 'X' ? '0X' : '0x';
          if (flags.includes('#') && radix === 8 && !text.startsWith('0')) prefix += '0';
        }
        const padding = Math.max(0, width - prefix.length - text.length);
        if (flags.includes('-')) return prefix + text + ' '.repeat(padding);
        if (flags.includes('0') && conversion !== 's' && conversion !== 'c' && (isFloat ? Number.isFinite(value) : precision === undefined)) return prefix + '0'.repeat(padding) + text;
        return ' '.repeat(padding) + prefix + text;
      });
  };
  const print = (destination, capacity, pattern, args) => {
    const bytes = new TextEncoder().encode(format(pattern, args));
    if (capacity > 0) {
      const count = Math.min(bytes.length, capacity - 1), offset = rt.offset(destination, count + 1);
      rt.bytes.set(bytes.subarray(0, count), offset); rt.bytes[offset + count] = 0;
    }
    return bytes.length;
  };
  rt.bind('_qsort', async () => {
    const base = x(0), count = Number(x(1)), width = Number(x(2)), comparator = x(3);
    if (count < 2 || !width) return;
    if (!Number.isSafeInteger(count * width)) throw new Error('Invalid qsort extent');
    rt.offset(base, count * width);
    const address = index => base + BigInt(index * width);
    const compare = async (a, b) => Number(BigInt.asIntN(32, await rt.callNestedAsync(comparator, [address(a), address(b)])));
    const swap = (a, b) => {
      const first = rt.offset(address(a), width), second = rt.offset(address(b), width);
      const saved = rt.bytes.slice(first, first + width);
      rt.bytes.copyWithin(first, second, second + width); rt.bytes.set(saved, second);
    };
    // In-place heapsort bounds comparison count and stack usage. Comparators
    // execute the original ARM64 function and receive actual array element
    // addresses, retaining Python's C callback ABI across cooperative threads.
    const sift = async (root, end) => {
      for (let child = root * 2 + 1; child < end; child = root * 2 + 1) {
        if (child + 1 < end && await compare(child, child + 1) < 0) child++;
        if (await compare(root, child) >= 0) return;
        swap(root, child); root = child;
      }
    };
    for (let root = Math.floor(count / 2) - 1; root >= 0; root--) await sift(root, count);
    for (let end = count - 1; end > 0; end--) { swap(0, end); await sift(0, end); }
  });
  rt.bind('_realloc', () => {
    const pointer = x(0), size = Number(x(1));
    const previousSize = pointer ? rt.allocations.get(pointer) : 0;
    if (previousSize === undefined) throw new Error(`realloc of unallocated guest pointer 0x${pointer.toString(16)}`);
    let replacement;
    try {
      if (size > rt.heapLimit) throw new Error('ARM64 heap exhausted');
      replacement = rt.allocate(size);
    }
    catch (error) {
      if (error.message !== 'ARM64 heap exhausted') throw error;
      const errno = [...rt.handlers.values()].findLast(entry => entry.symbol === '___error');
      if (!errno) throw new Error('realloc requires the guest errno provider');
      rt.view.setInt32(rt.offset(errno.handler(), 4), 12, true); // ENOMEM
      return 0n;
    }
    // Allocate before freeing: failed realloc must leave the original object
    // intact, and a moved block preserves min(old,new) bytes. Darwin's zero-
    // size request returns a freeable minimum allocation, as allocate(0) does.
    const count = Math.min(previousSize, size);
    if (count) rt.bytes.copyWithin(rt.offset(replacement), rt.offset(pointer), rt.offset(pointer) + count);
    rt.free(pointer);
    return replacement;
  });
  rt.bind('___chkstk_darwin', () => {
    const stack = rt.cpu.get_sp(), size = x(9), thread = rt.threads?.current;
    const bottom = thread?.stackAllocation ?? rt.trapEnd;
    const top = thread?.stackAllocation ? bottom + BigInt(rt.threads.stackSize) : rt.stack;
    // Darwin probes pending stack pages without decrementing SP. Memory is
    // already committed here, but a range check must reject an overflow into
    // another pthread's allocation or the import table before the caller writes.
    if (stack > top || stack < bottom || size > stack - bottom) throw new Error(`Guest pthread stack overflow: ${size} bytes at 0x${stack.toString(16)}`);
    rt.offset(stack - size, Number(size));
    // This special ABI preserves all registers; returning undefined prevents
    // the normal imported-function bridge from replacing x0 with a status.
  });
  // Use the same virtual user/group ownership as GForceFileSystem.stat.
  for (const name of ['getuid', 'geteuid']) rt.bind('_' + name, () => 501);
  for (const name of ['getgid', 'getegid']) rt.bind('_' + name, () => 20);
  rt.bind('_sysconf', () => {
    // Match the emulated Darwin host: 100 clock ticks/second, 16KiB pages and one
    // executing CPU (the pthread scheduler supplies cooperative concurrency).
    const value = new Map([[3, 100], [29, 16384], [57, 1], [58, 1]]).get(Number(x(0)));
    if (value !== undefined) return value;
    throw new Error(`Unsupported Darwin sysconf name ${x(0)}`);
  });
  rt.bind('_socket', () => {
    // Browser hosts cannot create a raw TCP listener. Report the real missing
    // address-family capability so G-Force follows its original failure path.
    const error = [...rt.handlers.values()].findLast(entry => entry.symbol === '___error');
    if (!error) throw new Error('socket requires the guest errno provider');
    rt.view.setInt32(rt.offset(error.handler(), 4), 47, true); // EAFNOSUPPORT
    return -1;
  });
  // The browser hosts one guest process; its stable process ID is independent
  // of the native host PID and remains identical across its cooperative threads.
  rt.bind('_getpid', () => 1);
  // Darwin arm64 jmp_buf stores x19-x30 at 0..0x58, SP at 0x60 and
  // d8-d15 at 0x70..0xa8 (verified against installed libsystem_platform).
  // Guest pointers are unsigned: native pointer-authentication and per-thread
  // pointer mangling are unnecessary in the interpreter's address space.
  const jumpReturn = rt.allocate(8);
  rt.view.setUint32(rt.offset(jumpReturn), 0x9100021f, true); // mov sp,x16
  rt.view.setUint32(rt.offset(jumpReturn) + 4, 0xd65f03c0, true); // ret
  // Darwin errno messages are part of Python's OSError payload. Retain the
  // installed C locale strings, rather than substituting Linux error numbers.
  const errorMessages = ["Undefined error: 0","Operation not permitted","No such file or directory","No such process","Interrupted system call","Input/output error","Device not configured","Argument list too long","Exec format error","Bad file descriptor","No child processes","Resource deadlock avoided","Cannot allocate memory","Permission denied","Bad address","Block device required","Resource busy","File exists","Cross-device link","Operation not supported by device","Not a directory","Is a directory","Invalid argument","Too many open files in system","Too many open files","Inappropriate ioctl for device","Text file busy","File too large","No space left on device","Illegal seek","Read-only file system","Too many links","Broken pipe","Numerical argument out of domain","Result too large","Resource temporarily unavailable","Operation now in progress","Operation already in progress","Socket operation on non-socket","Destination address required","Message too long","Protocol wrong type for socket","Protocol not available","Protocol not supported","Socket type not supported","Operation not supported","Protocol family not supported","Address family not supported by protocol family","Address already in use","Can't assign requested address","Network is down","Network is unreachable","Network dropped connection on reset","Software caused connection abort","Connection reset by peer","No buffer space available","Socket is already connected","Socket is not connected","Can't send after socket shutdown","Too many references: can't splice","Operation timed out","Connection refused","Too many levels of symbolic links","File name too long","Host is down","No route to host","Directory not empty","Too many processes","Too many users","Disc quota exceeded","Stale NFS file handle","Too many levels of remote in path","RPC struct is bad","RPC version wrong","RPC prog. not avail","Program version wrong","Bad procedure for program","No locks available","Function not implemented","Inappropriate file type or format","Authentication error","Need authenticator","Device power is off","Device error","Value too large to be stored in data type","Bad executable (or shared library)","Bad CPU type in executable","Shared library version mismatch","Malformed Mach-o file","Operation canceled","Identifier removed","No message of desired type","Illegal byte sequence","Attribute not found","Bad message","EMULTIHOP (Reserved)","No message available on STREAM","ENOLINK (Reserved)","No STREAM resources","Not a STREAM","Protocol error","STREAM ioctl timeout","Operation not supported on socket","Policy not found","State not recoverable","Previous owner died","Interface output queue is full"];
  const errorStrings = new Map();
  rt.bind('_strerror', () => {
    const code = Number(BigInt.asIntN(32, x(0)));
    if (!errorStrings.has(code)) {
      const text = errorMessages[code] ?? `Unknown error: ${code}`;
      const bytes = new TextEncoder().encode(text + '\0'), pointer = rt.allocate(bytes.length);
      rt.bytes.set(bytes, rt.offset(pointer)); errorStrings.set(code, pointer);
    }
    return errorStrings.get(code);
  });
  const localTime = rt.allocate(56), timeZoneNames = new Map();
  rt.bind('_time', () => {
    const seconds = BigInt(Math.floor(Date.now() / 1000));
    if (x(0)) rt.view.setBigInt64(rt.offset(x(0), 8), seconds, true);
    return seconds;
  });
  const calendarTime = utc => {
    const seconds = rt.view.getBigInt64(rt.offset(x(0), 8), true);
    const date = new Date(Number(seconds) * 1000);
    if (!Number.isFinite(date.getTime())) return 0;
    const field = name => date['get' + (utc ? 'UTC' : '') + name]();
    const year = field('FullYear'), month = field('Month'), day = field('Date');
    const offset = utc ? 0 : date.getTimezoneOffset();
    const standardOffset = Math.max(new Date(year, 0, 1).getTimezoneOffset(), new Date(year, 6, 1).getTimezoneOffset());
    const values = [field('Seconds'), field('Minutes'), field('Hours'), day,
      month, year - 1900, field('Day'), Math.round((Date.UTC(year, month, day) - Date.UTC(year, 0, 1)) / 86400000),
      Number(!utc && offset < standardOffset)];
    const destination = rt.offset(localTime, 56);
    rt.bytes.fill(0, destination, destination + 56);
    for (let i = 0; i < values.length; i++) rt.view.setInt32(destination + i * 4, values[i], true);
    // Darwin struct tm has an eight-byte UTC offset followed by a stable zone
    // name pointer. Use the actual browser timezone and clock, including DST;
    // the original trial/date calculations must see real host calendar time.
    const zone = utc ? 'UTC' : new Intl.DateTimeFormat('en-US', {timeZoneName: 'short'}).formatToParts(date).find(part => part.type === 'timeZoneName').value;
    let name = timeZoneNames.get(zone);
    if (!name) { const bytes = new TextEncoder().encode(zone + '\0'); name = rt.allocate(bytes.length); rt.bytes.set(bytes, rt.offset(name)); timeZoneNames.set(zone, name); }
    rt.view.setBigInt64(destination + 40, BigInt(-offset * 60), true);
    rt.view.setBigUint64(destination + 48, name, true);
    return localTime;
  };
  rt.bind('_localtime', () => calendarTime(false));
  rt.bind('_gmtime', () => calendarTime(true));
  rt.bind('_modf', () => {
    const value = rt.readFloat(0, true), integer = Math.trunc(value);
    rt.view.setFloat64(rt.offset(x(0), 8), integer, true);
    // Subtracting the integral part is exact; preserve the input sign for a
    // zero fraction and handle infinity without producing Infinity-Infinity.
    const fraction = Number.isFinite(value) ? value - integer : Number.isNaN(value) ? NaN : 0;
    rt.writeFloat(fraction === 0 && (value < 0 || Object.is(value, -0)) ? -0 : fraction, 0, true);
  });
  const integerFromString = (pointer, endPointer, radix, unsigned) => {
    const start = rt.offset(pointer, 1), end = rt.bytes.indexOf(0, start);
    if (end < 0) throw new Error('Unterminated guest number');
    const error = code => {
      const errno = [...rt.handlers.values()].findLast(entry => entry.symbol === '___error');
      if (!errno) throw new Error('Integer parsing requires the guest errno provider');
      rt.view.setInt32(rt.offset(errno.handler(), 4), code, true);
    };
    const finish = (value, consumed) => {
      if (endPointer) rt.view.setBigUint64(rt.offset(endPointer, 8), pointer + BigInt(consumed), true);
      return BigInt.asUintN(64, value);
    };
    if (radix && (radix < 2 || radix > 36)) { error(22); return finish(0n, 0); }
    let cursor = start;
    while (cursor < end && (rt.bytes[cursor] === 32 || rt.bytes[cursor] >= 9 && rt.bytes[cursor] <= 13)) cursor++;
    const negative = rt.bytes[cursor] === 45;
    if (negative || rt.bytes[cursor] === 43) cursor++;
    const digit = value => value >= 48 && value <= 57 ? value - 48 : value >= 65 && value <= 90 ? value - 55 : value >= 97 && value <= 122 ? value - 87 : 99;
    // Darwin accepts the 0x prefix only when at least one hexadecimal digit
    // follows it. A bare 0x consumes just the initial zero; no binary 0b prefix.
    if ((!radix || radix === 16) && rt.bytes[cursor] === 48 && (rt.bytes[cursor + 1] | 32) === 120 && digit(rt.bytes[cursor + 2]) < 16) { radix = 16; cursor += 2; }
    if (!radix) radix = rt.bytes[cursor] === 48 ? 8 : 10;
    const first = cursor, base = BigInt(radix), limit = unsigned ? 0xffffffffffffffffn : negative ? 0x8000000000000000n : 0x7fffffffffffffffn;
    let value = 0n, overflow = false;
    while (cursor < end) {
      const number = digit(rt.bytes[cursor]);
      if (number >= radix) break;
      if (!overflow) { value = value * base + BigInt(number); overflow = value > limit; }
      cursor++;
    }
    if (cursor === first) { error(22); return finish(0n, 0); }
    if (overflow) { error(34); return finish(unsigned ? limit : negative ? -limit : limit, cursor - start); }
    return finish(negative ? -value : value, cursor - start);
  };
  rt.bind('_strtol', () => integerFromString(x(0), x(1), Number(BigInt.asIntN(32, x(2))), false));
  rt.bind('_strtoul', () => integerFromString(x(0), x(1), Number(BigInt.asIntN(32, x(2))), true));
  rt.bind('_atoi', () => BigInt.asUintN(32, integerFromString(x(0), 0n, 10, false)));
  const stringRange = pointer => {
    const start = rt.offset(pointer, 1), end = rt.bytes.indexOf(0, start);
    if (end < 0) throw new Error('Unterminated guest string');
    return {start, end};
  };
  // These functions operate on unsigned bytes, not decoded JavaScript strings:
  // Python uses them on UTF-8 and arbitrary byte strings, and returned pointers
  // must retain their exact byte offset in the original guest allocation.
  for (const name of ['strchr', 'strrchr']) rt.bind('_' + name, () => {
    const pointer = x(0), needle = Number(x(1) & 255n), {start, end} = stringRange(pointer);
    let found = -1;
    for (let i = start; i <= end; i++) if (rt.bytes[i] === needle) { found = i; if (name === 'strchr') break; }
    return found < 0 ? 0n : pointer + BigInt(found - start);
  });
  rt.bind('_memchr', () => {
    const pointer = x(0), count = Number(x(2));
    if (!count) return 0n;
    const start = rt.offset(pointer, count), needle = Number(x(1) & 255n);
    for (let i = 0; i < count; i++) if (rt.bytes[start + i] === needle) return pointer + BigInt(i);
    return 0n;
  });
  for (const name of ['strcmp', 'strncmp']) rt.bind('_' + name, () => {
    const count = name === 'strncmp' ? Number(x(2)) : Infinity;
    if (!count) return 0;
    const left = rt.offset(x(0), 1), right = rt.offset(x(1), 1);
    for (let i = 0; i < count; i++) {
      if (left + i >= rt.bytes.length || right + i >= rt.bytes.length) throw new Error('Unterminated guest string');
      const a = rt.bytes[left + i], b = rt.bytes[right + i];
      if (a !== b) return a - b;
      if (!a) return 0;
    }
    return 0;
  });
  for (const name of ['strcpy', 'strcat', 'strncat']) rt.bind('_' + name, () => {
    const destination = x(0), limit = name === 'strncat' ? Number(x(2)) : Infinity;
    const source = {start: rt.offset(x(1), limit ? 1 : 0)};
    let count = 0;
    while (count < limit) {
      if (source.start + count >= rt.bytes.length) throw new Error('Unterminated guest string');
      if (!rt.bytes[source.start + count]) break;
      count++;
    }
    const prefix = name === 'strcpy' ? 0 : stringRange(destination).end - rt.offset(destination);
    const target = rt.offset(destination, prefix + count + 1) + prefix;
    rt.bytes.copyWithin(target, source.start, source.start + count);
    rt.bytes[target + count] = 0;
    return destination;
  });
  rt.bind('_strstr', () => {
    const pointer = x(0), source = stringRange(pointer), needle = stringRange(x(1));
    const count = needle.end - needle.start;
    for (let i = source.start; i + count <= source.end; i++) {
      let j = 0;
      while (j < count && rt.bytes[i + j] === rt.bytes[needle.start + j]) j++;
      if (j === count) return pointer + BigInt(i - source.start);
    }
    return 0n;
  });
  rt.bind('_strpbrk', () => {
    const pointer = x(0), source = stringRange(pointer), accepted = stringRange(x(1));
    const members = new Set(rt.bytes.subarray(accepted.start, accepted.end));
    for (let i = source.start; i < source.end; i++) if (members.has(rt.bytes[i])) return pointer + BigInt(i - source.start);
    return 0n;
  });
  // Installed Darwin _DefaultRuneLocale: the ABI embeds its ASCII runetype
  // table at 0x3c and two 256-entry case maps. Python reads this data directly,
  // so function bindings alone cannot implement its ctype macros. Preserve
  // native classification bits (including hexadecimal digit values).
  const runeLocale = rt.allocate(0xc88), runeOffset = rt.offset(runeLocale, 0xc88);
  rt.bytes.fill(0, runeOffset, runeOffset + 0xc88);
  rt.bytes.set(new TextEncoder().encode('RuneMagANONE'), runeOffset);
  rt.view.setInt32(runeOffset + 0x38, 0xfffd, true);
  rt.bytes.set(Uint8Array.from(atob('AAIAAAACAAAAAgAAAAIAAAACAAAAAgAAAAIAAAACAAAAAgAAAEICAABCAAAAQgAAAEIAAABCAAAAAgAAAAIAAAACAAAAAgAAAAIAAAACAAAAAgAAAAIAAAACAAAAAgAAAAIAAAACAAAAAgAAAAIAAAACAAAAAgAAAAIAAAACAAAAQAYAACgEAAAoBAAAKAQAACgEAAAoBAAAKAQAACgEAAAoBAAAKAQAACgEAAAoBAAAKAQAACgEAAAoBAAAKAQAAAwFAAEMBQACDAUAAwwFAAQMBQAFDAUABgwFAAcMBQAIDAUACQwFAAAoBAAAKAQAACgEAAAoBAAAKAQAACgEAAAoBAAKiQUAC4kFAAyJBQANiQUADokFAA+JBQAAiQQAAIkEAACJBAAAiQQAAIkEAACJBAAAiQQAAIkEAACJBAAAiQQAAIkEAACJBAAAiQQAAIkEAACJBAAAiQQAAIkEAACJBAAAiQQAAIkEAAAoBAAAKAQAACgEAAAoBAAAKAQAACgEAAoZBQALGQUADBkFAA0ZBQAOGQUADxkFAAAZBAAAGQQAABkEAAAZBAAAGQQAABkEAAAZBAAAGQQAABkEAAAZBAAAGQQAABkEAAAZBAAAGQQAABkEAAAZBAAAGQQAABkEAAAZBAAAGQQAACgEAAAoBAAAKAQAACgEAAACAAA='), c => c.charCodeAt(0)), runeOffset + 0x3c);
  for (let i = 0; i < 256; i++) {
    rt.view.setInt32(runeOffset + 0x43c + i * 4, i >= 65 && i <= 90 ? i + 32 : i, true);
    rt.view.setInt32(runeOffset + 0x83c + i * 4, i >= 97 && i <= 122 ? i - 32 : i, true);
  }
  rt.bindData('__DefaultRuneLocale', runeLocale);
  rt.bind('___maskrune', () => {
    const rune = Number(BigInt.asIntN(32, x(0)));
    if (rune < 0 || rune > 0x10ffff) return 0;
    if (rune >= 128) throw new Error(`Extended Darwin rune classification required: U+${rune.toString(16)}`);
    return rt.view.getUint32(rt.offset(runeLocale) + 0x3c + rune * 4, true) & Number(x(1));
  });
  // UTF-8/C locales admit only ASCII as a complete single-byte character.
  // Native Darwin btowc checked for EOF and every byte 0..255.
  rt.bind('_btowc', () => { const value = Number(BigInt.asIntN(32, x(0))); return value >= 0 && value < 128 ? value : 0xffffffff; });
  const localeCategories = ['LC_ALL', 'LC_COLLATE', 'LC_CTYPE', 'LC_MONETARY', 'LC_NUMERIC', 'LC_TIME', 'LC_MESSAGES'];
  const locales = Array(7).fill('C'), localeStrings = new Map();
  const localeString = value => {
    if (!localeStrings.has(value)) {
      const bytes = new TextEncoder().encode(value + '\0'), pointer = rt.allocate(bytes.length);
      rt.bytes.set(bytes, rt.offset(pointer)); localeStrings.set(value, pointer);
    }
    return localeStrings.get(value);
  };
  const localeEnvironment = name => {
    const handler = [...rt.handlers.values()].findLast(entry => entry.symbol === '_getenv');
    const saved = x(0); rt.cpu.set_x(0, localeString(name));
    try { const value = handler?.handler(); return value ? rt.readCString(value) : ''; }
    finally { rt.cpu.set_x(0, saved); }
  };
  rt.bind('_setlocale', () => {
    const category = Number(x(0));
    if (category < 0 || category > 6) return 0n;
    if (x(1)) {
      const requested = rt.readCString(x(1)), next = locales.slice();
      for (const index of category ? [category] : [1, 2, 3, 4, 5, 6]) {
        const name = requested || localeEnvironment('LC_ALL') || localeEnvironment(localeCategories[index]) || localeEnvironment('LANG') || 'C';
        if (!['C', 'POSIX', 'en_US.UTF-8'].includes(name)) return 0n;
        next[index] = name;
      }
      locales.splice(0, 7, ...next);
    }
    // Darwin queries LC_ALL as slash-separated categories when they differ.
    // Python temporarily selects the environment's CTYPE to discover UTF-8,
    // then restores the saved category; locale changes must remain observable.
    return localeString(category ? locales[category] : locales.slice(1).every(value => value === locales[1]) ? locales[1] : locales.slice(1).join('/'));
  });
  rt.bind('_nl_langinfo', () => {
    const item = Number(x(0));
    if (item !== 0) throw new Error(`Unsupported Darwin nl_langinfo item ${item}`);
    return localeString(locales[2] === 'en_US.UTF-8' ? 'UTF-8' : 'US-ASCII');
  });
  const localeConversion = rt.allocate(96);
  rt.bind('_localeconv', () => {
    const numeric = locales[4] === 'en_US.UTF-8', monetary = locales[3] === 'en_US.UTF-8';
    const strings = ['.', numeric ? ',' : '', numeric ? '\x03' : '', ...(monetary ? ['USD ', '$', '.', ',', '\x03', '', '-'] : Array(7).fill(''))];
    for (const [index, value] of strings.entries()) rt.view.setBigUint64(rt.offset(localeConversion) + index * 8, localeString(value), true);
    // Darwin's lconv contains ten pointers followed by fourteen signed chars;
    // CHAR_MAX marks unspecified monetary formatting in the C locale.
    rt.bytes.set(monetary ? [2, 2, 1, 0, 1, 0, 1, 1, 1, 1, 0, 0, 1, 1] : Array(14).fill(127), rt.offset(localeConversion) + 80);
    return localeConversion;
  });


  rt.bind('__NSGetExecutablePath', () => {
    const bytes = new TextEncoder().encode('/gforce/G-Force.bundle/Contents/MacOS/G-Force\0');
    const size = rt.offset(x(1), 4);
    if (rt.view.getUint32(size, true) < bytes.length) {
      rt.view.setUint32(size, bytes.length, true);
      return -1;
    }
    rt.bytes.set(bytes, rt.offset(x(0), bytes.length));
    return 0;
  });
  const callImport = name => {
    const entry = [...rt.handlers.values()].findLast(entry => entry.symbol === name);
    if (!entry) throw new Error(`Missing C library implementation: ${name}`);
    return entry.handler();
  };
  for (const name of ['memcpy', 'memmove', 'memset', 'strncpy', 'strcpy', 'strcat']) rt.bind('___' + name + '_chk', () => {
    let required = x(2), available = x(3);
    if (name === 'strcpy' || name === 'strcat') {
      const source = stringRange(x(1));
      required = BigInt(source.end - source.start + 1); available = x(2);
      if (name === 'strcat') { const target = stringRange(x(0)); required += BigInt(target.end - target.start); }
    }
    // Fortified libc calls must reject the write before changing destination
    // memory. SIZE_MAX denotes unknown object size and naturally passes this
    // unsigned comparison; checked Python buffers retain their actual bounds.
    if (required > available) throw new Error(`Original ${name} detected a destination buffer overflow`);
    return callImport('_' + name);
  });
  rt.bind('___sprintf_chk', () => {
    const value = format(rt.readCString(x(3)), rt.cpu.get_sp()), bytes = new TextEncoder().encode(value);
    if (BigInt(bytes.length + 1) > x(2)) throw new Error('Original sprintf detected a destination buffer overflow');
    const offset = rt.offset(x(0), bytes.length + 1);
    rt.bytes.set(bytes, offset); rt.bytes[offset + bytes.length] = 0;
    return bytes.length;
  });
  rt.bind('_memcmp', () => {
    const count = Number(x(2)), left = rt.offset(x(0), count), right = rt.offset(x(1), count);
    for (let i = 0; i < count; i++) {
      const difference = rt.bytes[left + i] - rt.bytes[right + i];
      if (difference) return difference;
    }
    return 0;
  });
  rt.bind('_memset_pattern16', () => {
    const destination = rt.offset(x(0), Number(x(2))), count = Number(x(2));
    // Snapshot the pattern before writing so overlapping source/destination
    // cannot change subsequent repetitions of the sixteen-byte pattern.
    const pattern = rt.bytes.slice(rt.offset(x(1), 16), rt.offset(x(1)) + 16);
    for (let i = 0; i < count; i += 16) rt.bytes.set(pattern.subarray(0, Math.min(16, count - i)), destination + i);
  });
  rt.bind('_setjmp', () => {
    const offset = rt.offset(x(0), 192);
    for (let i = 19; i <= 30; i++) rt.view.setBigUint64(offset + (i - 19) * 8, x(i), true);
    rt.view.setBigUint64(offset + 0x60, rt.cpu.get_sp(), true);
    for (let i = 8; i <= 15; i++) rt.view.setBigUint64(offset + 0x70 + (i - 8) * 8, rt.cpu.get_v_low(i), true);
    // Browser guests have no delivered Unix signals or alternate signal stack.
    rt.bytes.fill(0, offset + 0xb0, offset + 0xc0);
    return 0;
  });
  rt.bind('_longjmp', () => {
    const offset = rt.offset(x(0), 192), result = BigInt.asIntN(32, x(1)) || 1n;
    for (let i = 19; i <= 30; i++) rt.cpu.set_x(i, rt.view.getBigUint64(offset + (i - 19) * 8, true));
    for (let i = 8; i <= 15; i++) rt.cpu.set_v(i, rt.view.getBigUint64(offset + 0x70 + (i - 8) * 8, true), 0n);
    rt.cpu.set_x(16, rt.view.getBigUint64(offset + 0x60, true));
    rt.cpu.set_x(0, BigInt.asUintN(64, result));
    // Tail-call the SP restore rather than returning through the import bridge:
    // its ordinary return path would overwrite the restored result register.
    return {pc: jumpReturn};
  });
  const stdout = () => {
    const binding = rt.imports.find(entry => entry.symbol === '___stdoutp');
    if (!binding) throw new Error('Missing original stdout binding');
    const variable = rt.view.getBigUint64(rt.offset(binding.address, 8), true);
    return rt.view.getBigUint64(rt.offset(variable, 8), true);
  };
  const writeStream = (pointer, bytes) => {
    const fs = rt.filesystem;
    if (!fs) throw new Error('stdio requires the guest filesystem');
    let stream;
    try {
      stream = fs.stream(pointer);
      const count = fs.write(stream.fd, bytes);
      fs.syncStream(pointer);
      return count;
    } catch (error) {
      if (!error.errno) throw error;
      fs.setError(error.errno);
      if (stream) { stream.error = true; fs.syncStream(pointer); }
      return -1;
    }
  };
  rt.bind('_puts', () => {
    // puts copies C string bytes unchanged and appends a newline. Decoding
    // invalid UTF-8 here would corrupt diagnostic output from native Python.
    // Darwin returns the final putc result (10), rather than the byte count.
    const start = rt.offset(x(0), 1), end = rt.bytes.indexOf(0, start);
    if (end < 0) throw new Error('Unterminated guest puts string');
    const bytes = new Uint8Array(end - start + 1);
    bytes.set(rt.bytes.subarray(start, end)); bytes[bytes.length - 1] = 10;
    return writeStream(stdout(), bytes) < 0 ? -1 : 10;
  });
  const formattedStream = (stream, pattern, args) => writeStream(stream, new TextEncoder().encode(format(rt.readCString(pattern), args)));
  rt.bind('_printf', () => formattedStream(stdout(), x(0), rt.cpu.get_sp()));
  rt.bind('_fprintf', () => formattedStream(x(0), x(1), rt.cpu.get_sp()));
  rt.bind('_vfprintf', () => formattedStream(x(0), x(1), x(2)));
  rt.bind('_vsnprintf', () => print(x(0), Number(x(1)), rt.readCString(x(2)), x(3)));
  rt.bind('_snprintf', () => print(x(0), Number(x(1)), rt.readCString(x(2)), rt.cpu.get_sp()));
  rt.bind('_sprintf', () => print(x(0), Number.MAX_SAFE_INTEGER, rt.readCString(x(1)), rt.cpu.get_sp()));
  return {format};
}
