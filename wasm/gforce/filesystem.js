/** Darwin file APIs for the original G-Force engine and embedded CPython. */
export async function openGForceStorage({ name = 'G-Force' } = {}) {
  if (!globalThis.indexedDB) throw new Error('IndexedDB is required for G-Force preferences');
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('metadata');
      request.result.createObjectStore('files', { keyPath: 'path' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('G-Force storage upgrade is blocked by another tab'));
  });
  const completed = transaction => new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error ?? new Error('G-Force storage transaction aborted'));
    transaction.onerror = () => reject(transaction.error);
  });
  // Create and read the identity inside one readwrite transaction. Concurrent
  // tabs must receive the same UUID rather than independently replacing it;
  // resetting it would also reset the original engine's machine-bound state.
  const identity = database.transaction('metadata', 'readwrite'), identityDone = completed(identity);
  let hostUUID;
  const request = identity.objectStore('metadata').get('hostUUID');
  request.onsuccess = () => {
    hostUUID = request.result;
    if (hostUUID === undefined) {
      hostUUID = crypto.getRandomValues(new Uint8Array(16));
      hostUUID[6] = (hostUUID[6] & 15) | 64; hostUUID[8] = (hostUUID[8] & 63) | 128;
      identity.objectStore('metadata').put(hostUUID, 'hostUUID');
    }
  };
  await identityDone;
  if (!(hostUUID instanceof Uint8Array) || hostUUID.length !== 16) throw new Error('Invalid stored G-Force host UUID');
  let pending = Promise.resolve(), queued = false, lastError = null;
  const persistent = (filesystem, path) =>
    (path === '/home/browser' || path.startsWith('/home/browser/') || path === '/Library' || path.startsWith('/Library/')) && filesystem.path(path) === path;
  const storage = {
    hostUUID: hostUUID.slice(),
    get error() { return lastError; },
    async restore(filesystem) {
      const transaction = database.transaction('files', 'readonly'), done = completed(transaction);
      const request = transaction.objectStore('files').getAll(); let records;
      request.onsuccess = () => { records = request.result; }; await done;
      for (const record of records) {
        if (!persistent(filesystem, record.path) || filesystem.path(record.path) !== record.path) throw new Error(`Invalid stored G-Force path ${record.path}`);
        filesystem.mkdirTree(filesystem.parent(record.path));
        const node = filesystem.create(record.path, record.directory, new Uint8Array(record.data), record.mode);
        node.modified = record.modified;
      }
      filesystem.onChange = () => {
        if (queued) return;
        queued = true;
        // Persist after a native import returns so multiple writes in one JS
        // turn share a transaction. Start continuously during Create, not only
        // on dispose: reloads must retain the original trial/preferences state.
        queueMicrotask(() => { queued = false; storage.flush(filesystem).catch(error => { lastError = error; }); });
      };
    },
    flush(filesystem) {
      const save = () => {
        const records = [...filesystem.nodes.values()].filter(node => persistent(filesystem, node.path)).map(node => ({
          path: node.path, directory: node.directory, data: node.data.slice(), mode: node.mode, modified: node.modified,
        }));
        // Replace the writable tree atomically so rename/unlink survive reload
        // together with new contents. Original package files remain separate.
        const transaction = database.transaction('files', 'readwrite'), done = completed(transaction), files = transaction.objectStore('files');
        files.clear(); for (const record of records) files.put(record);
        return done.then(() => { lastError = null; });
      };
      const result = pending.then(save); pending = result.catch(error => { lastError = error; }); return result;
    },
    async close(filesystem) { if (filesystem) { filesystem.onChange = null; await storage.flush(filesystem); } await pending; database.close(); },
  };
  return storage;
}

export class GForceFileSystem {
  constructor(runtime, resources, objc = null) {
    this.runtime = runtime; runtime.filesystem = this; this.objc = objc; this.nodes = new Map();
    this.descriptors = new Map(); this.streams = new Map(); this.directories = new Map(); this.fileLocks = new Map();
    this.references = new Map(); this.nextInode = 1; this.nextDescriptor = 3;
    this.cwd = '/gforce'; this.mask = 0o022; this.output = [];
    this.errno = runtime.allocate(4); this.errnos = new Map([[1n, this.errno]]); this.setError(0);
    this.mkdirTree('/gforce'); this.mkdirTree('/home/browser/Desktop'); this.mkdirTree('/home/browser/Library/Preferences/SoundSpectrum');
    this.mkdirTree('/home/browser/Library/Application Support/SoundSpectrum');
    this.mkdirTree('/Library/Application Support/SoundSpectrum'); this.mkdirTree('/tmp');
    for (const directory of resources?.directories ?? []) this.mkdirTree(`/gforce/${directory}`);
    for (const [name, file] of Object.entries(resources?.files ?? {})) {
      if (name.startsWith('/') || name.split('/').includes('..')) throw new Error(`Invalid resource path ${name}`);
      const path = `/gforce/${name}`; this.mkdirTree(this.parent(path));
      const node = this.create(path, false, Uint8Array.from(atob(file.data), ch => ch.charCodeAt(0)), file.mode ?? 0o444);
      node.modified = file.mtime ?? 0;
    }
    // These are actual installation aliases, not copies: all native path APIs
    // resolve the same resource nodes and retain read-only package semantics.
    this.aliases = ['/Library/Application Support/SoundSpectrum/G-Force', '/home/browser/Library/Application Support/SoundSpectrum/G-Force'];
    for (const alias of this.aliases) this.create(alias, true);
    for (let fd = 0; fd < 3; fd++) this.descriptors.set(fd, { node: { data: new Uint8Array(), directory: false, inode: 0, mode: 0o666 }, position: 0, flags: fd ? 1 : 0, terminal: true });
    this.install();
  }

  path(path) {
    if (!path.startsWith('/')) path = `${this.cwd}/${path}`;
    const parts = [];
    for (const part of path.split('/')) { if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part); }
    path = '/' + parts.join('/');
    for (const alias of this.aliases ?? []) if (path === alias || path.startsWith(alias + '/')) return '/gforce' + path.slice(alias.length);
    return path;
  }
  parent(path) { return path.slice(0, path.lastIndexOf('/')) || '/'; }
  create(path, directory, data = new Uint8Array(), mode = directory ? 0o755 : 0o644) {
    const node = { path, directory, data, mode, inode: this.nextInode++, modified: Math.floor(Date.now() / 1000) };
    this.nodes.set(path, node); this.onChange?.(); return node;
  }
  mkdirTree(path) {
    if (this.nodes.has(path)) return;
    if (path !== '/') this.mkdirTree(this.parent(path));
    this.create(path, true);
  }
  errnoPointer() {
    const thread = this.runtime.currentThreadID ?? 1n;
    if (!this.errnos.has(thread)) { const pointer = this.runtime.allocate(4); this.runtime.view.setInt32(this.runtime.offset(pointer, 4), 0, true); this.errnos.set(thread, pointer); }
    return this.errnos.get(thread);
  }
  setError(code) { this.runtime.view.setInt32(this.runtime.offset(this.errnoPointer(), 4), code, true); return -1; }
  error(code) { const error = new Error(`Darwin filesystem errno ${code}`); error.errno = code; throw error; }
  node(path) { const node = this.nodes.get(this.path(path)); if (!node) this.error(2); return node; }
  writable(path) { if (this.path(path) === '/gforce' || this.path(path).startsWith('/gforce/')) this.error(30); }
  fd(fd) { const entry = this.descriptors.get(Number(fd)); if (!entry) this.error(9); return entry; }
  children(path) { return [...this.nodes.values()].filter(node => node.path !== path && this.parent(node.path) === path); }
  open(path, flags, mode = 0o666) {
    path = this.path(path); let node = this.nodes.get(path);
    const supported = 3 | 4 | 8 | 0x10 | 0x20 | 0x100 | 0x200 | 0x400 | 0x800 | 0x20000 | 0x100000 | 0x1000000;
    if (flags & ~supported) throw new Error(`Unsupported Darwin open flags 0x${flags.toString(16)}`);
    if ((flags & 3) === 3) this.error(22);
    if ((flags & 0x30) === 0x30) this.error(22);
    if ((flags & 3) || (flags & 0x600)) this.writable(path);
    if (!node) {
      if (!(flags & 0x200)) this.error(2);
      if (!this.node(this.parent(path)).directory) this.error(20);
      node = this.create(path, false, new Uint8Array(), mode & ~this.mask);
    } else if ((flags & 0xa00) === 0xa00) this.error(17);
    if (node.directory && (flags & 3)) this.error(21);
    if ((flags & 0x100000) && !node.directory) this.error(20);
    const entry = { node, flags, position: 0 }, fd = this.nextDescriptor++;
    const finish = () => {
      // Darwin acquires O_EXLOCK before applying O_TRUNC. A competing writer
      // must never erase the preferences file while another descriptor owns it.
      if (flags & 0x400) { node.data = new Uint8Array(); this.onChange?.(); }
      this.descriptors.set(fd, entry);
      if (flags & 0x30) this.fileLocks.get(node).holders.add(entry);
      return fd;
    };
    if (flags & 0x30) {
      let lock = this.fileLocks.get(node);
      if (!lock) this.fileLocks.set(node, lock = { holders: new Set(), waiters: [] });
      if (lock.waiters.length || [...lock.holders].some(holder => (holder.flags | flags) & 0x20)) {
        if (flags & 4) this.error(35); // Darwin EWOULDBLOCK
        const scheduler = this.runtime.threads;
        if (!scheduler?.current) throw new Error('Blocking file lock requires the guest pthread scheduler');
        lock.waiters.push({ thread: scheduler.current, exclusive: !!(flags & 0x20), finish, scheduler });
        return scheduler.block({ kind: 'file', inode: node.inode });
      }
    }
    return finish();
  }
  close(fd) {
    const entry = this.fd(fd); this.descriptors.delete(Number(fd));
    // dup() shares the open file description and its lock. Unlock only after
    // its final descriptor closes, then wake actual blocked guest pthreads.
    if ([...this.descriptors.values()].includes(entry)) return 0;
    const lock = this.fileLocks.get(entry.node);
    if (!lock || !lock.holders.delete(entry)) return 0;
    while (lock.waiters.length) {
      const next = lock.waiters[0];
      if ([...lock.holders].some(holder => next.exclusive || (holder.flags & 0x20))) break;
      lock.waiters.shift(); next.scheduler.wake(next.thread, next.finish());
      if (next.exclusive) break;
    }
    if (!lock.holders.size && !lock.waiters.length) this.fileLocks.delete(entry.node);
    return 0;
  }
  read(fd, length) {
    const entry = this.fd(fd);
    if ((entry.flags & 3) === 1) this.error(9);
    if (entry.node.directory) this.error(21);
    const bytes = entry.node.data.subarray(entry.position, entry.position + length);
    entry.position += bytes.length; return bytes;
  }
  write(fd, data) {
    const entry = this.fd(fd);
    if (!(entry.flags & 3)) this.error(9);
    if (entry.terminal) { this.output.push({ fd: Number(fd), bytes: data.slice() }); return data.length; }
    this.writable(entry.node.path);
    if (entry.flags & 8) entry.position = entry.node.data.length;
    const end = entry.position + data.length;
    if (end > entry.node.data.length) { const bytes = new Uint8Array(end); bytes.set(entry.node.data); entry.node.data = bytes; }
    entry.node.data.set(data, entry.position); entry.position = end; entry.node.modified = Math.floor(Date.now() / 1000); this.onChange?.(); return data.length;
  }
  seek(fd, offset, origin) {
    const entry = this.fd(fd);
    if (entry.terminal) this.error(29);
    if (![0, 1, 2].includes(origin)) this.error(22);
    const position = offset + (origin === 1 ? entry.position : origin === 2 ? entry.node.data.length : 0);
    if (!Number.isSafeInteger(position) || position < 0) this.error(22);
    entry.position = position; return position;
  }
  stat(node, pointer) {
    const rt = this.runtime, o = rt.offset(pointer, 144); rt.bytes.fill(0, o, o + 144);
    // Offsets come from the installed ARM64 Darwin sys/stat.h (sizeof=144),
    // verified with offsetof, not the Linux/WASI struct used by the host VM.
    rt.view.setInt32(o, 1, true); rt.view.setUint16(o + 4, (node.directory ? 0o040000 : 0o100000) | node.mode, true);
    rt.view.setUint16(o + 6, node.directory ? 2 : 1, true); rt.view.setBigUint64(o + 8, BigInt(node.inode), true);
    rt.view.setUint32(o + 16, 501, true); rt.view.setUint32(o + 20, 20, true);
    for (const delta of [32, 48, 64, 80]) rt.view.setBigInt64(o + delta, BigInt(node.modified ?? 0), true);
    rt.view.setBigInt64(o + 96, BigInt(node.data.length), true); rt.view.setBigInt64(o + 104, BigInt(Math.ceil(node.data.length / 512)), true);
    rt.view.setInt32(o + 112, 4096, true); return 0;
  }
  stream(pointer) { const stream = this.streams.get(pointer); if (!stream) this.error(9); return stream; }
  makeStream(fd) {
    const rt = this.runtime, pointer = rt.allocate(152), entry = this.fd(fd), o = rt.offset(pointer, 152);
    rt.bytes.fill(0, o, o + 152);
    // Keep Darwin FILE._r/_w at zero. CPython's inline getc therefore calls
    // __srget instead of dereferencing an unrelated host JS buffer. Unbuffered
    // writes make fflush a genuine empty flush and preserve descriptor offsets.
    const flags = ((entry.flags & 3) === 2 ? 0x10 : (entry.flags & 3) ? 8 : 4) | 2;
    rt.view.setInt16(o + 16, flags, true); rt.view.setInt16(o + 18, fd, true);
    this.streams.set(pointer, { fd, eof: false, error: false, pushback: [], flags }); return pointer;
  }
  syncStream(pointer) {
    const stream = this.stream(pointer), rt = this.runtime, o = rt.offset(pointer, 152);
    rt.view.setInt32(o + 8, 0, true); rt.view.setInt32(o + 12, 0, true);
    rt.view.setInt16(o + 16, stream.flags | (stream.eof ? 0x20 : 0) | (stream.error ? 0x40 : 0), true);
    // A descriptor may be closed independently of its FILE. Preserve error
    // flags after EBADF without throwing again while synchronizing the FILE.
    const descriptor = this.descriptors.get(Number(stream.fd));
    if (descriptor) rt.view.setBigInt64(o + 144, BigInt(descriptor.position), true);
  }
  readStream(pointer, length) {
    const stream = this.stream(pointer), result = new Uint8Array(length); let count = 0;
    try {
      while (count < length && stream.pushback.length) result[count++] = stream.pushback.pop();
      const bytes = this.read(stream.fd, length - count); result.set(bytes, count); count += bytes.length;
      if (count < length) stream.eof = true;
    } catch (error) { stream.error = true; this.syncStream(pointer); throw error; }
    this.syncStream(pointer); return result.subarray(0, count);
  }
  reference(pointer, path) {
    const node = this.node(path), rt = this.runtime, o = rt.offset(pointer, 80);
    rt.bytes.fill(0, o, o + 80); rt.view.setBigUint64(o, BigInt(node.inode), true);
    this.references.set(node.inode, node); return node;
  }
  refNode(pointer) {
    const node = this.references.get(Number(this.runtime.view.getBigUint64(this.runtime.offset(pointer, 80), true)));
    if (!node || !this.nodes.has(node.path)) this.error(2); return node;
  }
  catalog(node, pointer, name, parent) {
    const rt = this.runtime;
    if (pointer) {
      const o = rt.offset(pointer, 148); rt.bytes.fill(0, o, o + 148);
      rt.view.setUint16(o, node.directory ? 0x10 : 0, true); rt.view.setInt16(o + 2, 1, true);
      rt.view.setUint32(o + 4, this.node(this.parent(node.path)).inode, true); rt.view.setUint32(o + 8, node.inode, true);
      // Carbon dates count seconds from1904 and use a packed UInt16/UInt32
      // pair, unlike POSIX timespec. The package preserves source mtimes so
      // CPython can assess its bundled bytecode against source timestamps.
      const seconds = BigInt(node.modified + 2082844800);
      for (const delta of [16, 24, 32, 40]) { rt.view.setUint16(o + delta, Number(seconds >> 32n), true); rt.view.setUint32(o + delta + 2, Number(seconds & 0xffffffffn), true); }
      rt.view.setUint32(o + 56, 501, true); rt.view.setUint32(o + 60, 20, true);
      rt.view.setUint16(o + 66, (node.directory ? 0o040000 : 0o100000) | node.mode, true);
      rt.view.setBigUint64(o + 108, BigInt(node.data.length), true); rt.view.setBigUint64(o + 116, BigInt(Math.ceil(node.data.length / 4096) * 4096), true);
      rt.view.setUint32(o + 140, node.directory ? this.children(node.path).length : 0, true);
    }
    if (name) { const value = node.path.split('/').at(-1), o = rt.offset(name, 512); rt.bytes.fill(0, o, o + 512); rt.view.setUint16(o, value.length, true); for (let i = 0; i < value.length; i++) rt.view.setUint16(o + 2 + i * 2, value.charCodeAt(i), true); }
    if (parent) this.reference(parent, this.parent(node.path));
  }
  install() {
    const rt = this.runtime, x = i => rt.cpu.get_x(i), n = i => Number(x(i)), str = i => rt.readCString(x(i));
    const signed = i => Number(BigInt.asIntN(64, x(i)));
    const mutations = new Set(['_unlink', '_rmdir', '_rename', '_ftruncate', '_chmod', '_lchmod', '_fchmod']);
    const bind = (symbol, fn, failure = -1) => rt.bind(symbol, () => { try { const result = fn(); if (mutations.has(symbol)) this.onChange?.(); return result; } catch (error) { if (!error.errno) throw error; this.setError(error.errno); return failure; } });
    const carbon = (symbol, fn) => rt.bind(symbol, () => { try { return fn(); } catch (error) { if (!error.errno) throw error; return ({ 2: -43, 13: -54, 30: -54, 17: -48, 22: -50, 20: -120 })[error.errno] ?? -36; } });
    const bytes = (pointer, count) => count ? rt.bytes.subarray(rt.offset(pointer, count), rt.offset(pointer, count) + count) : new Uint8Array();
    const copy = (pointer, data) => bytes(pointer, data.length).set(data);
    const string = (pointer, value, capacity) => { const data = new TextEncoder().encode(value + '\0'); if (data.length > capacity) this.error(34); copy(pointer, data); return pointer; };
    const mode = value => { if (!/^[rwa][b+]*$/.test(value)) this.error(22); const flags = ({ r: 0, w: 0x601, a: 0x209 })[value[0]]; return value.includes('+') ? (flags & ~3) | 2 : flags; };
    bind('___error', () => this.errnoPointer());
    // CPython's pwd module reads Darwin's72-byte struct passwd directly.
    // Keep its pointer/string storage alive like libc's non-reentrant lookup,
    // and use the same virtual uid/gid/home as stat() and the process bridge.
    const account = rt.allocate(72), accountOffset = rt.offset(account, 72);
    rt.bytes.fill(0, accountOffset, accountOffset + 72);
    rt.view.setUint32(accountOffset + 16, 501, true); rt.view.setUint32(accountOffset + 20, 20, true);
    for (const [offset, value] of [[0, 'browser'], [8, '*'], [32, ''], [40, 'browser'], [48, '/home/browser'], [56, '/bin/sh']]) {
      const data = new TextEncoder().encode(value + '\0'), pointer = rt.allocate(data.length);
      copy(pointer, data); rt.view.setBigUint64(rt.offset(account, 72) + offset, pointer, true);
    }
    let accountIndex = 0;
    bind('_getpwuid', () => Number(BigInt.asUintN(32, x(0))) === 501 ? account : 0n, 0n);
    bind('_getpwnam', () => str(0) === 'browser' ? account : 0n, 0n);
    bind('_getpwent', () => accountIndex++ === 0 ? account : 0n, 0n);
    for (const name of ['_setpwent', '_endpwent']) bind(name, () => { accountIndex = 0; });
    // Darwin ARM64 places variadic arguments on the stack. The third open()
    // argument is mode_t only when O_CREAT is set; x2 is unrelated register data.
    bind('_open', () => this.open(str(0), n(1), n(1) & 0x200 ? rt.view.getUint32(rt.offset(rt.cpu.get_sp(), 4), true) : 0o666));
    bind('_close', () => this.close(x(0)));
    bind('_dup', () => { const fd = this.nextDescriptor++; this.descriptors.set(fd, this.fd(x(0))); return fd; });
    bind('_read', () => { const data = this.read(x(0), n(2)); copy(x(1), data); return data.length; });
    bind('_write', () => this.write(x(0), bytes(x(1), n(2))));
    bind('_lseek', () => BigInt(this.seek(x(0), signed(1), n(2))));
    for (const symbol of ['_stat', '_lstat']) bind(symbol, () => this.stat(this.node(str(0)), x(1)));
    bind('_fstat', () => this.stat(this.fd(x(0)).node, x(1)));
    // Browser standard streams collect bytes without a terminal device. The
    // existing terminal flag identifies those streams for read/write routing;
    // it does not provide tty line discipline or interactive terminal input.
    bind('_isatty', () => { this.fd(x(0)); this.setError(25); return 0; }, 0);
    bind('_access', () => { const node = this.node(str(0)); if (n(1) & 2) this.writable(node.path); if ((n(1) & 1) && !(node.mode & 0o111)) this.error(13); return 0; });
    bind('_mkdir', () => { const path = this.path(str(0)); this.writable(path); if (this.nodes.has(path)) this.error(17); if (!this.node(this.parent(path)).directory) this.error(20); this.create(path, true, undefined, n(1) & ~this.mask); return 0; });
    for (const [symbol, directory] of [['_unlink', false], ['_rmdir', true]]) bind(symbol, () => { const node = this.node(str(0)); this.writable(node.path); if (node.directory !== directory) this.error(directory ? 20 : 1); if (directory && this.children(node.path).length) this.error(66); this.nodes.delete(node.path); return 0; });
    bind('_rename', () => { const node = this.node(str(0)), dest = this.path(str(1)); this.writable(node.path); this.writable(dest); if (!this.node(this.parent(dest)).directory) this.error(20); const existing = this.nodes.get(dest); if (existing?.directory && this.children(dest).length) this.error(66); if (existing && existing.directory !== node.directory) this.error(existing.directory ? 21 : 20); if (dest.startsWith(node.path + '/')) this.error(22); const old = node.path; for (const entry of [...this.nodes.values()]) if (entry.path === old || entry.path.startsWith(old + '/')) { this.nodes.delete(entry.path); entry.path = dest + entry.path.slice(old.length); this.nodes.set(entry.path, entry); } return 0; });
    bind('_ftruncate', () => { const entry = this.fd(x(0)), size = signed(1); if (!(entry.flags & 3)) this.error(22); this.writable(entry.node.path); if (size < 0) this.error(22); const data = new Uint8Array(size); data.set(entry.node.data.subarray(0, size)); entry.node.data = data; return 0; });
    bind('_chdir', () => { const node = this.node(str(0)); if (!node.directory) this.error(20); this.cwd = node.path; return 0; });
    bind('_fchdir', () => { const node = this.fd(x(0)).node; if (!node.directory) this.error(20); this.cwd = node.path; return 0; });
    bind('_getcwd', () => string(x(0) || rt.allocate(n(1) || 1024), this.cwd, n(1) || 1024), 0n);
    bind('_realpath$DARWIN_EXTSN', () => { const path = this.node(str(0)).path; return string(x(1) || rt.allocate(1024), path, 1024); }, 0n);
    bind('_readlink', () => { this.node(str(0)); this.error(22); });
    bind('_umask', () => { const old = this.mask; this.mask = n(0) & 0o777; return old; });
    for (const symbol of ['_chmod', '_lchmod', '_fchmod']) bind(symbol, () => { const node = symbol === '_fchmod' ? this.fd(x(0)).node : this.node(str(0)); this.writable(node.path); node.mode = n(1) & 0o7777; return 0; });
    bind('_opendir', () => { const node = this.node(str(0)); if (!node.directory) this.error(20); const pointer = rt.allocate(16); this.directories.set(pointer, { entries: [node, this.node(this.parent(node.path)), ...this.children(node.path)], index: 0, entry: rt.allocate(1048), posix: true }); return pointer; }, 0n);
    bind('_readdir', () => { const dir = this.directories.get(x(0)); if (!dir?.posix) this.error(9); if (dir.index === dir.entries.length) return 0n; const node = dir.entries[dir.index], name = dir.index < 2 ? ['.', '..'][dir.index] : node.path.split('/').at(-1), data = new TextEncoder().encode(name), o = rt.offset(dir.entry, 1048); rt.bytes.fill(0, o, o + 1048); rt.view.setBigUint64(o, BigInt(node.inode), true); rt.view.setBigUint64(o + 8, BigInt(++dir.index), true); rt.view.setUint16(o + 16, (22 + data.length + 3) & ~3, true); rt.view.setUint16(o + 18, data.length, true); rt.bytes[o + 20] = node.directory ? 4 : 8; rt.bytes.set(data, o + 21); return dir.entry; }, 0n);
    bind('_closedir', () => { const dir = this.directories.get(x(0)); if (!dir?.posix) this.error(9); rt.free(dir.entry); rt.free(x(0)); this.directories.delete(x(0)); return 0; });
    for (const symbol of ['_fopen', '_fopen$DARWIN_EXTSN']) bind(symbol, () => this.makeStream(this.open(str(0), mode(str(1)))), 0n);
    bind('_fdopen$DARWIN_EXTSN', () => { const flags = mode(str(1)), entry = this.fd(x(0)); if ((flags & 3) !== (entry.flags & 3) && (entry.flags & 3) !== 2) this.error(22); if (flags & 8) entry.flags |= 8; return this.makeStream(n(0)); }, 0n);
    bind('_fclose', () => { const stream = this.stream(x(0)); this.close(stream.fd); this.streams.delete(x(0)); rt.free(x(0)); return 0; });
    bind('_fileno', () => this.stream(x(0)).fd);
    bind('_fread', () => { const size = n(1), count = n(2); if (!size || !count) return 0; const data = this.readStream(x(3), size * count); copy(x(0), data); return Math.floor(data.length / size); }, 0);
    bind('_fwrite', () => { const size = n(1), count = n(2); if (!size || !count) return 0; const pointer = x(3), stream = this.stream(pointer); try { const written = this.write(stream.fd, bytes(x(0), size * count)); this.syncStream(pointer); return Math.floor(written / size); } catch (error) { stream.error = true; this.syncStream(pointer); throw error; } }, 0);
    const getc = pointer => { const data = this.readStream(pointer, 1); return data.length ? data[0] : -1; };
    for (const symbol of ['_getc', '___srget', '_fgetc']) bind(symbol, () => getc(x(0)));
    for (const symbol of ['_putc', '_fputc', '___swbuf']) bind(symbol, () => { const stream = this.stream(x(1)), byte = n(0) & 255; this.write(stream.fd, Uint8Array.of(byte)); this.syncStream(x(1)); return byte; });
    bind('_ungetc', () => { if (BigInt.asIntN(32, x(0)) === -1n) return -1; const stream = this.stream(x(1)); stream.pushback.push(n(0) & 255); stream.eof = false; this.syncStream(x(1)); return n(0) & 255; });
    bind('_fgets', () => { const data = []; if (n(1) <= 0) return 0n; while (data.length < n(1) - 1) { const ch = getc(x(2)); if (ch < 0) break; data.push(ch); if (ch === 10) break; } if (!data.length && n(1) > 1) return 0n; copy(x(0), Uint8Array.from([...data, 0])); return x(0); }, 0n);
    bind('_fputs', () => this.write(this.stream(x(1)).fd, new TextEncoder().encode(str(0))));
    const seekStream = (pointer, offset, origin) => { const stream = this.stream(pointer); this.seek(stream.fd, offset - (origin === 1 ? stream.pushback.length : 0), origin); stream.pushback.length = 0; stream.eof = false; this.syncStream(pointer); return 0; };
    bind('_fseek', () => seekStream(x(0), signed(1), n(2)));
    bind('_ftell', () => { const stream = this.stream(x(0)); return BigInt(this.fd(stream.fd).position - stream.pushback.length); });
    bind('_rewind', () => { seekStream(x(0), 0, 0); this.stream(x(0)).error = false; this.syncStream(x(0)); });
    bind('_feof', () => this.stream(x(0)).eof ? 1 : 0); bind('_ferror', () => this.stream(x(0)).error ? 1 : 0);
    bind('_clearerr', () => { const stream = this.stream(x(0)); stream.eof = stream.error = false; this.syncStream(x(0)); });
    bind('_fflush', () => { if (x(0)) this.stream(x(0)); return 0; });
    bind('_setvbuf', () => { this.stream(x(0)); if (![0, 1, 2].includes(n(2))) this.error(22); return 0; });
    // Embedded CPython's workers interleave at imports. FILE locking is
    // recursive per pthread and must suspend a competing worker, even though
    // all guest threads share a single JavaScript interpreter instance.
    bind('_flockfile', () => {
      const stream = this.stream(x(0)), thread = rt.currentThreadID ?? 1n;
      if (!stream.owner || stream.owner === thread) { stream.owner = thread; stream.locks = (stream.locks ?? 0) + 1; return; }
      const scheduler = rt.threads;
      if (!scheduler?.current) throw new Error('Blocking FILE lock requires the guest pthread scheduler');
      (stream.waiters ??= []).push({ thread: scheduler.current, scheduler });
      return scheduler.block({ kind: 'stdio', stream: x(0) });
    });
    bind('_funlockfile', () => {
      const stream = this.stream(x(0));
      if (stream.owner !== (rt.currentThreadID ?? 1n) || !stream.locks) throw new Error('Unbalanced funlockfile');
      if (--stream.locks) return;
      const next = stream.waiters?.shift();
      if (next) { stream.owner = next.thread.id; stream.locks = 1; next.scheduler.wake(next.thread, 0); }
      else stream.owner = null;
    });
    bind('_tmpfile', () => { const name = `/tmp/gforce-${this.nextDescriptor}`; const fd = this.open(name, 0xa02); this.nodes.delete(name); return this.makeStream(fd); }, 0n);
    for (const [fd, name] of [[0, '___stdinp'], [1, '___stdoutp'], [2, '___stderrp']]) { const pointer = rt.allocate(8); rt.view.setBigUint64(rt.offset(pointer, 8), this.makeStream(fd), true); rt.bindData(name, pointer); }
    carbon('_FSPathMakeRef', () => { const node = this.reference(x(1), str(0)); if (x(2)) bytes(x(2), 1)[0] = node.directory ? 1 : 0; return 0; });
    carbon('_FSRefMakePath', () => { string(x(1), this.refNode(x(0)).path, n(2)); return 0; });
    carbon('_FSFindFolder', () => { const type = String.fromCharCode(...[24, 16, 8, 0].map(shift => n(1) >>> shift & 255)), domain = Number(BigInt.asIntN(16, x(0))); const base = domain === -32763 ? '/home/browser' : ''; const paths = { pref: `${base}/Library/Preferences`, asup: `${base}/Library/Application Support`, temp: '/tmp', desk: '/home/browser/Desktop', cusr: '/home/browser', dlib: `${base}/Library`, root: '/', dtop: base || '/' }; const path = paths[type]; if (!path) throw new Error(`Unsupported FSFindFolder type ${type}`); if (x(2)) this.mkdirTree(path); this.reference(x(3), path); return 0; });
    carbon('_FSGetCatalogInfo', () => { if (x(4)) throw new Error('FSSpec output is not supported on ARM64'); this.catalog(this.refNode(x(0)), x(2), x(3), x(5)); return 0; });
    carbon('_FSOpenIterator', () => { if (n(1) !== 0) throw new Error(`Unsupported FSIteratorFlags ${n(1)}`); const node = this.refNode(x(0)); if (!node.directory) this.error(20); const pointer = rt.allocate(16); this.directories.set(pointer, { entries: this.children(node.path), index: 0, posix: false }); rt.view.setBigUint64(rt.offset(x(2), 8), pointer, true); return 0; });
    carbon('_FSGetCatalogInfoBulk', () => { const iterator = this.directories.get(x(0)); if (!iterator || iterator.posix) this.error(22); if (x(7)) throw new Error('FSSpec bulk output is not supported on ARM64'); const names = rt.view.getBigUint64(rt.offset(rt.cpu.get_sp(), 8), true); let count = 0; while (count < n(1) && iterator.index < iterator.entries.length) { const node = iterator.entries[iterator.index++]; this.catalog(node, x(5) ? x(5) + BigInt(count * 148) : 0n, names ? names + BigInt(count * 512) : 0n, 0n); if (x(6)) this.reference(x(6) + BigInt(count * 80), node.path); count++; } rt.view.setUint32(rt.offset(x(2), 4), count, true); if (x(3)) bytes(x(3), 1)[0] = 0; return count < n(1) ? -1417 : 0; });
    carbon('_FSCloseIterator', () => { const iterator = this.directories.get(x(0)); if (!iterator || iterator.posix) this.error(22); this.directories.delete(x(0)); rt.free(x(0)); return 0; });
    carbon('_FSDeleteObject', () => { const node = this.refNode(x(0)); this.writable(node.path); if (node.directory && this.children(node.path).length) this.error(66); this.nodes.delete(node.path); this.onChange?.(); return 0; });
    carbon('_FSResolveAliasFile', () => { const node = this.refNode(x(0)); if (x(2)) bytes(x(2), 1)[0] = node.directory ? 1 : 0; if (x(3)) bytes(x(3), 1)[0] = 0; return 0; });
    if (this.objc) {
      bind('_CFURLCreateFromFSRef', () => this.objc.object('CFURL', { path: this.refNode(x(1)).path }), 0n);
      bind('_CFURLGetFSRef', () => { this.reference(x(1), this.objc.get(x(0)).value.path); return 1; }, 0);
    }
  }
}
