// AppKit NSEvent/ NSText function-key values, also checked with actual
// CGEventCreateKeyboardEvent -> NSEvent.characters on the installed macOS.
const functionKeys = {
  Escape: 0x1b, Backspace: 0x7f, Delete: 0xf728,
  ArrowUp: 0xf700, ArrowDown: 0xf701, ArrowLeft: 0xf702, ArrowRight: 0xf703,
  Home: 0xf729, End: 0xf72b, PageUp: 0xf72c, PageDown: 0xf72d,
  Insert: 0xf727, Clear: 0xf739, Help: 0xf746,
};

/** Cocoa characters forwarded by Standalone, including non-printing keys. */
export function keyCharacters(event) {
  const key = event.key ?? '';
  if (key === 'Enter') return event.code === 'NumpadEnter' || event.location === 3 ? '\x03' : '\r';
  if (key === 'Tab') return event.shiftKey ? '\x19' : '\t';
  if (Object.hasOwn(functionKeys, key)) return String.fromCharCode(functionKeys[key]);
  if (/^F(?:[1-9]|[12][0-9]|3[0-5])$/.test(key)) return String.fromCharCode(0xf703 + Number(key.slice(1)));
  // Option-number produces a symbol on macOS; Standalone instead requests
  // charactersIgnoringModifiers for Option/Ctrl. Preserve its preset digits.
  if (event.altKey && !event.shiftKey && /^Digit[1-5]$/.test(event.code ?? '')) return event.code.slice(-1);
  return [...key].length === 1 ? key : '';
}

/** Translate browser input to the original Standalone's 32-byte SSEvent ABI. */
export function createGForceEvents(runtime, message) {
  const rt = runtime;
  const position = {x: -32767, y: -32767};
  const modifiers = event => Number(!!event.shiftKey) | Number(!!event.altKey) << 1
    | Number(!!event.ctrlKey) << 2 | Number(!!event.metaKey) << 3;
  const integer = value => Math.min(2147483647, Math.max(-2147483648, Math.trunc(value)));
  async function send(x, y, character, flags) {
    const event = rt.allocate(32), offset = rt.offset(event, 32);
    rt.bytes.fill(0, offset, offset + 32);
    rt.view.setInt32(offset, integer(x), true);
    rt.view.setInt32(offset + 4, integer(y), true);
    rt.view.setUint16(offset + 16, character, true);
    rt.view.setUint32(offset + 20, flags, true);
    try { return await message(event); }
    finally { rt.free(event); }
  }
  return {
    position,
    keyCharacters,
    async key(text, event = {}) {
      const flags = modifiers(event) | (event.type === 'keyup' ? 0x200 : 0);
      // Standalone 0x1000067f0 sends each UTF-16 code unit separately, including
      // key-up. Preserve that ABI rather than truncating a surrogate pair.
      let result = 55019n;
      for (let i = 0; i < text.length; i++) result = await send(0, 0, text.charCodeAt(i), flags);
      return result;
    },
    async pointer(event) {
      if (!Number.isFinite(event.x) || !Number.isFinite(event.y)) throw new Error('Pointer coordinates must be finite');
      position.x = event.x; position.y = event.y;
      // Standalone's VisEngineView converts from Cocoa's bottom-left view to
      // top-left before 0x10000690c truncates x/y to int32. The browser caller
      // supplies top-left coordinates in the same units as its Attach rectangle.
      if (event.type !== 'pointerdown' && event.type !== 'pointerup') return;
      let flags = modifiers(event);
      if (event.type === 'pointerup') flags |= 0x200;
      flags |= event.button === 0 ? event.ctrlKey ? 0x20 : 0x10 : event.button === 2 ? 0x20 : 0x40;
      // The actual native sender uses 0x40 for the other mouse button and 0x80
      // for clickCount==2; the bundled Python SS_DOUBLE_CLICK constant is older.
      if (event.detail === 2) flags |= 0x80;
      return send(event.x, event.y, 0, flags);
    },
  };
}
