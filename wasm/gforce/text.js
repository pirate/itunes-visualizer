/** AppKit text objects used by the original G-Force text renderer. */
export function installGForceText(runtime, objc) {
  const rt = runtime, d = index => rt.readFloat(index, true);
  objc.on('NSFont.class', 'systemFontSize', () => { rt.writeFloat(13, 0, true); });
  // AppKit metrics queried from the installed fonts, expressed in their2048
  // units-per-em. Canvas handles glyph shaping/rasterization, while these font
  // metrics retain the values the original C++ renderer uses for its atlas.
  const metrics = {
    Helvetica: [1577, -471, 1469, 0], 'Helvetica-Bold': [1577, -471, 1474, 0],
    Arial: [1854, -434, 1467, 67], 'Arial-Bold': [1854, -434, 1466, 67],
    Verdana: [2059, -430, 1489, 0], 'Verdana-Bold': [2059, -430, 1489, 0],
    Tahoma: [2049, -423, 1489, 0], 'Tahoma-Bold': [2049, -423, 1489, 0],
    Menlo: [1901, -483, 1493, 0], 'Menlo-Bold': [1901, -483, 1495, 0],
    'Lucida Grande': [1980, -432, 1480, 0], 'Lucida Grande-Bold': [1980, -432, 1480, 0],
    '.AppleSystemUIFont': [1980, -432, 1443, 0],
  };
  // Original SFNS.ttf `trak` horizontal track0. CoreText applies this spacing,
  // but Canvas does not read the Apple tracking table. At13/24/36pt the missing
  // spacing exactly accounts for the measured native/browser width differences.
  const tracking = [[6, 82], [9, 38], [10, 24], [11, 12], [12, 0], [13, -12], [14, -22], [15, -32], [16, -40], [17, -52], [20, -46], [22, -24], [24, 6], [28, 28], [32, 26], [36, 21], [50, 14], [64, 7], [80, 0], [100, 0], [138, 0]];
  const trackingForSize = size => {
    let lower = tracking[0], upper = tracking.at(-1);
    if (size <= lower[0]) return lower[1] * size / 2048;
    for (const pair of tracking) { if (pair[0] >= size) { upper = pair; break; } lower = pair; }
    const units = upper[0] === lower[0] ? lower[1] : lower[1] + (upper[1] - lower[1]) * Math.min(1, (size - lower[0]) / (upper[0] - lower[0]));
    return units * size / 2048;
  };
  const makeFont = (family, size, traits = 0, weight = 5) => {
    size ||= 13;
    const system = family === '.AppleSystemUIFont', bold = !!(traits & 2) || weight >= 9, key = family + (bold && !system ? '-Bold' : '');
    if (!metrics[key]) throw new Error(`Unmapped AppKit font family ${family}`);
    const systemStyle = weight >= 11 ? ['Black', 1000, 11] : bold ? ['Bold', 700, 9] : weight >= 6 ? ['Medium', 510, 6] : ['Regular', 400, 5];
    const cssFamily = JSON.stringify(family), cssWeight = system ? systemStyle[1] : bold ? 700 : 400;
    const fontName = system ? '.AppleSystemUIFont' + (systemStyle[0] === 'Regular' ? '' : systemStyle[0]) : key;
    const pointer = objc.autoreleasedObject('NSFont', { family, fontName, size, traits, weight: system ? systemStyle[2] : bold ? 9 : 5,
      metrics: metrics[key].map(value => value * size / 2048), spacing: system ? trackingForSize(size) : 0,
      css: `${traits & 1 ? 'italic ' : ''}${cssWeight} ${size}px ${cssFamily}` });
    return pointer;
  };
  objc.on('NSFont.class', 'systemFontOfSize:', () => makeFont('.AppleSystemUIFont', d(0)));
  objc.on('NSFont.class', 'boldSystemFontOfSize:', () => makeFont('.AppleSystemUIFont', d(0), 2, 9));
  for (const [index, selector] of ['ascender', 'descender', 'capHeight', 'leading'].entries()) objc.on('NSFont', selector, record => { rt.writeFloat(record.value.metrics[index], 0, true); });
  objc.on('NSFont', 'pointSize', record => { rt.writeFloat(record.value.size, 0, true); });
  objc.on('NSFont', 'fontName', record => objc.autoreleasedObject('NSString', record.value.fontName));
  objc.on('NSFont', 'familyName', record => objc.autoreleasedObject('NSString', record.value.family));
  rt.bind('_CGContextSetShouldSmoothFonts', () => { objc.get(rt.cpu.get_x(0)).value.shouldSmoothFonts = rt.cpu.get_x(1) !== 0n; });
  rt.bind('_CGContextFlush', () => {
    // Shared bitmap drawing writes guest pixels synchronously on every draw.
    // Validate the context; there is no deferred GPU work on these CGContextRefs.
    const state = objc.get(rt.cpu.get_x(0)).value;
    if (!state.context || !state.data) throw new Error('CGContextFlush requires a bitmap context');
  });
  let fontManager;
  objc.on('NSFontManager.class', 'sharedFontManager', () => {
    if (!fontManager) { fontManager = objc.object('NSFontManager'); objc.get(fontManager).references = Infinity; }
    return fontManager;
  });
  objc.on('NSFontManager', 'fontWithFamily:traits:weight:size:', (_, [family, traits, weight]) => makeFont(objc.string(family), d(0), Number(traits), Number(weight)));
  objc.on('NSFontManager', 'weightOfFont:', (_, [font]) => objc.get(font).value.weight);
  for (const [type, superclass] of [
    ['NSAttributedString', 'NSObject'], ['NSMutableAttributedString', 'NSAttributedString'],
    ['NSTextStorage', 'NSMutableAttributedString'], ['NSLayoutManager', 'NSObject'], ['NSTextContainer', 'NSObject'],
    ['NSGraphicsContext', 'NSObject'], ['NSColor', 'NSObject'], ['NSDictionary', 'NSObject'],
  ]) objc.get(objc.class(type)).superclass = superclass;
  for (const [name, value] of Object.entries({ NSBackgroundColorAttributeName: 'NSBackgroundColor', NSFontAttributeName: 'NSFont', NSForegroundColorAttributeName: 'NSColor', NSStrikethroughStyleAttributeName: 'NSStrikethrough', NSStrokeWidthAttributeName: 'NSStrokeWidth', NSUnderlineStyleAttributeName: 'NSUnderline' })) {
    const pointer = objc.object('NSString', value), cell = rt.allocate(8); objc.get(pointer).references = Infinity;
    rt.view.setBigUint64(rt.offset(cell, 8), pointer, true); rt.bindData('_' + name, cell);
  }
  objc.on('NSLayoutManager', 'init', record => {
    record.value = { containers: [], textStorage: 0n, usesScreenFonts: false, usesFontLeading: true };
    record.dispose = async () => {
      for (const pointer of record.value.containers) { objc.get(pointer).value.layoutManager = 0n; await objc.release(pointer); }
    };
    return record.pointer;
  });
  objc.on('NSTextContainer', 'init', record => {
    record.value = { size: [10000000, 10000000], lineFragmentPadding: 5, lineBreakMode: 0, maximumNumberOfLines: 0, layoutManager: 0n };
    return record.pointer;
  });
  objc.on('NSTextContainer', 'initWithContainerSize:', record => {
    const result = objc.methods.get('NSTextContainer:init')(record); record.value.size = [d(0), d(1)]; return result;
  });
  for (const type of ['NSAttributedString', 'NSMutableAttributedString', 'NSTextStorage']) {
    objc.on(type, 'initWithString:', (record, [pointer]) => {
      const text = objc.string(pointer);
      record.value = { text, attributes: Array.from({ length: text.length }, () => new Map()), layoutManagers: [] };
      record.dispose = async () => {
        for (const attributes of record.value.attributes) for (const value of attributes.values()) await objc.release(value);
        for (const manager of record.value.layoutManagers) { objc.get(manager).value.textStorage = 0n; await objc.release(manager); }
      };
      return record.pointer;
    });
    objc.on(type, 'length', record => BigInt(record.value.text.length));
    objc.on(type, 'string', record => objc.autoreleasedObject('NSString', record.value.text));
  }
  objc.on('NSString', 'length', record => BigInt(objc.string(record.pointer).length));
  objc.on('NSString', 'getCString:maxLength:encoding:', (record, [pointer, capacity, encoding]) => {
    if (encoding !== 4n && encoding !== 1n) throw new Error(`Unsupported NSString C-string encoding ${encoding}`);
    const text = objc.string(record.pointer), bytes = new TextEncoder().encode(text + '\0');
    if (bytes.length > Number(capacity) || (encoding === 1n && bytes.some(byte => byte > 127))) return 0;
    rt.bytes.set(bytes, rt.offset(pointer, bytes.length)); return 1;
  });
  objc.on('NSString.class', 'stringWithCharacters:length:', (_, [pointer, length]) => {
    const offset = rt.offset(pointer, Number(length) * 2), chars = [];
    for (let index = 0; index < Number(length); index++) chars.push(String.fromCharCode(rt.view.getUint16(offset + index * 2, true)));
    return objc.autoreleasedObject('NSString', chars.join(''));
  });
  const range = (state, location, length) => {
    const start = Number(location), end = start + Number(length);
    if (start < 0 || end < start || end > state.text.length) throw new RangeError('NSAttributedString range out of bounds');
    return [start, end];
  };
  objc.on('NSMutableAttributedString', 'replaceCharactersInRange:withString:', async (record, [location, length, pointer]) => {
    const state = record.value, [start, end] = range(state, location, length), replacement = objc.string(pointer);
    // Cocoa inserts inherit the replaced character's attributes, or the preceding
    // character at the end. Retain before releasing removed runs so shared font
    // and color objects survive a full replacement by the original renderer.
    const inherited = state.attributes[Math.min(start, state.text.length - 1)] ?? new Map();
    const inserted = Array.from({ length: replacement.length }, () => new Map(inherited));
    for (const attributes of inserted) for (const value of attributes.values()) await objc.retain(value);
    for (const attributes of state.attributes.slice(start, end)) for (const value of attributes.values()) await objc.release(value);
    state.attributes.splice(start, end - start, ...inserted);
    state.text = state.text.slice(0, start) + replacement + state.text.slice(end);
  });
  const addAttribute = async (state, key, value, start, end) => {
    for (let index = start; index < end; index++) {
      const attributes = state.attributes[index], previous = attributes.get(key);
      if (previous === value) continue;
      await objc.retain(value); attributes.set(key, value); if (previous) await objc.release(previous);
    }
  };
  objc.on('NSMutableAttributedString', 'addAttribute:value:range:', async (record, [key, value, location, length]) => {
    const [start, end] = range(record.value, location, length); await addAttribute(record.value, objc.string(key), value, start, end);
  });
  objc.on('NSMutableAttributedString', 'addAttributes:range:', async (record, [dictionary, location, length]) => {
    const [start, end] = range(record.value, location, length), attributes = objc.get(dictionary).value;
    if (!(attributes instanceof Map)) throw new Error('Unsupported NSAttributedString attribute dictionary');
    for (const [key, value] of attributes) await addAttribute(record.value, key, value, start, end);
  });
  objc.on('NSDictionary', 'initWithObjectsAndKeys:', async (record, [first]) => {
    const attributes = new Map(); let value = first, offset = rt.offset(rt.cpu.get_sp());
    // Apple ARM64 variadic arguments follow the last fixed argument on SP.
    // Here x2 is the first object; its key and all remaining pairs are stacked.
    while (value) {
      const key = rt.view.getBigUint64(offset, true); offset += 8;
      const name = objc.string(key), previous = attributes.get(name);
      await objc.retain(value); attributes.set(name, value); if (previous) await objc.release(previous);
      value = rt.view.getBigUint64(offset, true); offset += 8;
    }
    record.value = attributes; record.dispose = async () => { for (const value of attributes.values()) await objc.release(value); };
    return record.pointer;
  });
  for (const [name, components] of [['blackColor', [0, 0, 0, 1]], ['whiteColor', [1, 1, 1, 1]]]) {
    objc.on('NSColor.class', name, () => objc.autoreleasedObject('NSColor', components));
  }
  const contexts = new Map(), thread = () => rt.currentThreadID ?? 1n;
  objc.on('NSGraphicsContext.class', 'graphicsContextWithCGContext:flipped:', async (_, [context, flipped]) => {
    await objc.retain(context);
    const pointer = objc.autoreleasedObject('NSGraphicsContext', { context, flipped: flipped !== 0n });
    objc.get(pointer).dispose = () => objc.release(context); return pointer;
  });
  // G-Force uses the older AppKit selector; on macOS its graphicsPort is the
  // same CGContextRef consumed by the modern spelling above.
  objc.on('NSGraphicsContext.class', 'graphicsContextWithGraphicsPort:flipped:', objc.methods.get('NSGraphicsContext.class:graphicsContextWithCGContext:flipped:'));
  objc.on('NSGraphicsContext.class', 'currentContext', () => contexts.get(thread()) ?? 0n);
  objc.on('NSGraphicsContext.class', 'setCurrentContext:', async (_, [context]) => {
    const previous = contexts.get(thread()) ?? 0n;
    if (context === previous) return;
    if (context) await objc.retain(context); contexts.set(thread(), context); if (previous) await objc.release(previous);
  });
  objc.on('NSTextStorage', 'addLayoutManager:', async (record, [pointer]) => {
    const manager = objc.get(pointer);
    if (manager.value.textStorage && manager.value.textStorage !== record.pointer) throw new Error('NSLayoutManager already belongs to another NSTextStorage');
    if (!record.value.layoutManagers.includes(pointer)) { await objc.retain(pointer); record.value.layoutManagers.push(pointer); }
    // Text storage owns its layout managers; the reverse relationship is weak.
    // Matching this ownership avoids a cycle while preserving native lifetime.
    manager.value.textStorage = record.pointer;
  });
  objc.on('NSLayoutManager', 'addTextContainer:', async (record, [pointer]) => {
    const container = objc.get(pointer);
    if (container.value.layoutManager && container.value.layoutManager !== record.pointer) throw new Error('NSTextContainer already belongs to another NSLayoutManager');
    if (!record.value.containers.includes(pointer)) { await objc.retain(pointer); record.value.containers.push(pointer); }
    container.value.layoutManager = record.pointer;
  });
  objc.on('NSLayoutManager', 'setUsesScreenFonts:', (record, [value]) => { record.value.usesScreenFonts = value !== 0n; });
  objc.on('NSLayoutManager', 'setUsesFontLeading:', (record, [value]) => { record.value.usesFontLeading = value !== 0n; });
  objc.on('NSTextContainer', 'setLineFragmentPadding:', record => { record.value.lineFragmentPadding = d(0); });
  objc.on('NSTextContainer', 'setContainerSize:', record => { record.value.size = [d(0), d(1)]; });

  let measuring;
  const measure = font => {
    if (!measuring) {
      if (typeof OffscreenCanvas === 'undefined') throw new Error('AppKit text requires browser OffscreenCanvas');
      measuring = new OffscreenCanvas(1, 1).getContext('2d');
    }
    measuring.font = font.css; measuring.fontKerning = 'normal'; measuring.letterSpacing = `${font.spacing}px`; return measuring;
  };
  const fontFor = attributes => {
    const pointer = attributes.get('NSFont');
    return pointer ? objc.get(pointer).value : objc.get(makeFont('Helvetica', 12)).value;
  };
  const sameAttributes = (a, b) => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);
  const textLayout = (manager, containerPointer = manager.value.containers[0]) => {
    const storage = objc.get(manager.value.textStorage).value, container = objc.get(containerPointer).value;
    const signature = JSON.stringify([storage.text, storage.attributes.map(attributes => [...attributes].map(([key, value]) => [key, String(value)])), container.size, container.lineFragmentPadding, container.maximumNumberOfLines, manager.value.usesFontLeading]);
    if (manager.value.layout?.signature === signature) return manager.value.layout;
    const lines = []; let index = 0, top = 0, width = 0;
    const available = Math.max(0, container.size[0] - container.lineFragmentPadding * 2);
    while (index < storage.text.length) {
      const start = index, runs = []; let advance = 0, ascent = 0, descent = 0, leading = 0;
      while (index < storage.text.length && storage.text[index] !== '\n') {
        const attributes = storage.attributes[index], font = fontFor(attributes), runStart = index;
        while (index < storage.text.length && storage.text[index] !== '\n' && sameAttributes(attributes, storage.attributes[index])) index++;
        let text = storage.text.slice(runStart, index), metrics = measure(font).measureText(text), wrapped = false;
        if (advance + metrics.width > available) {
          let end = text.length;
          while (end > 1 && advance + measure(font).measureText(text.slice(0, end)).width > available) end--;
          // TextKit wraps at a word boundary where possible; an overlong first
          // word still makes progress one character at a time in its container.
          const space = text.slice(0, end).lastIndexOf(' ');
          if (space > 0) end = space + 1;
          index = runStart + end; text = text.slice(0, end); metrics = measure(font).measureText(text); wrapped = true;
        }
        // AppKit rounds baseline ascent/descent separately. Its legacy
        // Helvetica face adds a one-fifth-em line gap, verified against the
        // native NSLayoutManager at13 and24pt; SF/Arial use their font metrics.
        const extra = font.family === 'Helvetica' && manager.value.usesFontLeading ? Math.round(font.size / 5) : 0;
        ascent = Math.max(ascent, Math.round(font.metrics[0]) + extra);
        descent = Math.max(descent, Math.round(-font.metrics[1]));
        leading = Math.max(leading, manager.value.usesFontLeading ? font.metrics[3] : 0);
        runs.push({ start: runStart, end: index, text, attributes, font, x: advance, width: metrics.width }); advance += metrics.width;
        if (wrapped || advance >= available) break;
      }
      if (!runs.length) { const font = fontFor(storage.attributes[index] ?? new Map()); ascent = Math.round(font.metrics[0]); descent = Math.round(-font.metrics[1]); leading = font.metrics[3]; }
      const end = index; if (storage.text[index] === '\n') index++;
      const height = ascent + descent + leading;
      if (top + height > container.size[1] && lines.length) break;
      lines.push({ start, end, runs, top, baseline: top + ascent, height, width: advance });
      width = Math.max(width, advance); top += height;
      if (container.maximumNumberOfLines && lines.length >= container.maximumNumberOfLines) break;
    }
    // The original engine requests the complete glyph range and location0.
    // Canvas shapes each whole run (including kerning/ligatures); UTF16 ranges
    // remain attached to those runs so substring draws reuse the same layout.
    const result = { signature, lines, width, height: top, length: index, padding: container.lineFragmentPadding };
    manager.value.layout = result; return result;
  };
  objc.on('NSLayoutManager', 'glyphRangeForTextContainer:', (record, [container]) => {
    const layout = textLayout(record, container); rt.cpu.set_x(1, BigInt(layout.length)); return 0n;
  });
  objc.on('NSLayoutManager', 'usedRectForTextContainer:', (record, [container]) => {
    const layout = textLayout(record, container);
    [layout.padding, 0, layout.width, layout.height].forEach((value, index) => rt.writeFloat(value, index, true));
  });
  objc.on('NSLayoutManager', 'locationForGlyphAtIndex:', (record, [glyph]) => {
    const layout = textLayout(record), index = Number(glyph), line = layout.lines.find(line => index >= line.start && index <= line.end);
    if (!line) throw new RangeError(`Glyph index ${index} outside laid out text`);
    const run = line.runs.find(run => index >= run.start && index <= run.end);
    const x = run ? run.x + measure(run.font).measureText(run.text.slice(0, index - run.start)).width : 0;
    rt.writeFloat(layout.padding + x, 0, true); rt.writeFloat(line.baseline - line.top, 1, true);
  });
  objc.on('NSLayoutManager', 'drawGlyphsForGlyphRange:atPoint:', (record, [location, length]) => {
    const layout = textLayout(record), start = Number(location), end = start + Number(length), origin = [d(0), d(1)];
    const graphics = objc.get(contexts.get(thread()) ?? 0n).value, state = objc.get(graphics.context).value;
    if (!graphics.flipped) throw new Error('Unflipped AppKit glyph drawing requires an observed context');
    const color = pointer => pointer ? objc.get(pointer).value : [0, 0, 0, 1];
    const css = components => `rgba(${components[0] * 255},${components[1] * 255},${components[2] * 255},${components[3]})`;
    objc.graphics.draw(state, context => {
      context.save(); context.translate(...origin);
      context.textBaseline = 'alphabetic'; context.fontKerning = 'normal';
      for (const line of layout.lines) for (const run of line.runs) {
        if (run.end <= start || run.start >= end) continue;
        const left = Math.max(start, run.start) - run.start, right = Math.min(end, run.end) - run.start;
        const text = run.text.slice(left, right), x = layout.padding + run.x + measure(run.font).measureText(run.text.slice(0, left)).width;
        context.font = run.font.css; context.letterSpacing = `${run.font.spacing}px`;
        // AppKit draws NSBackgroundColor only through drawBackgroundForGlyphRange,
        // not drawGlyphsForGlyphRange. Keep the original atlas pixels untouched.
        context.fillStyle = css(color(run.attributes.get('NSColor'))); context.strokeStyle = context.fillStyle;
        const stroke = run.attributes.get('NSStrokeWidth'), strokeWidth = stroke ? Number(objc.get(stroke).value) : 0;
        if (strokeWidth <= 0) context.fillText(text, x, line.baseline);
        if (strokeWidth) { context.lineWidth = Math.abs(strokeWidth) * run.font.size / 100; context.strokeText(text, x, line.baseline); }
        for (const attribute of ['NSUnderline', 'NSStrikethrough']) {
          const pointer = run.attributes.get(attribute);
          if (pointer && Number(objc.get(pointer).value)) throw new Error(`AppKit ${attribute} drawing requires native font decoration metrics`);
        }
      }
      context.restore();
    });
  });
}
