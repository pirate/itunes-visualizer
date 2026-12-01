import { rasterCoverage, rasterEllipse } from './raster.js';

/** CoreGraphics/CoreText OS calls used by the original overlay instructions. */
export function installGraphics(objc) {
  const rt = objc.runtime;
  rt.bind('_CGRectIsEmpty', () => {
    const [x, y, width, height] = Array.from({ length: 4 }, (_, index) => rt.readFloat(index, true));
    // CoreGraphics accepts negative sizes and NaNs here; CGRectNull is identified
    // by its positive-infinity origin. Verified against installed CoreGraphics.
    return x === Infinity || y === Infinity || width === 0 || height === 0 ? 1 : 0;
  });
  const x = index => rt.cpu.get_x(index), d = index => rt.readFloat(index, true);
  const object = (type, value) => objc.object(type, value);
  const value = pointer => objc.get(pointer).value;
  const constant = (symbol, text) => {
    const pointer = rt.allocate(8);
    rt.view.setBigUint64(rt.offset(pointer, 8), object('NSString', text), true);
    rt.bindData(symbol, pointer);
  };
  for (const symbol of ['_kCTFontAttributeName', '_kCTForegroundColorAttributeName', '_kCGColorWhite', '_kCGColorBlack', '_kCGColorClear', '_kCGColorSpaceSRGB']) constant(symbol, symbol.slice(1));
  const canvas = (width, height) => {
    if (typeof OffscreenCanvas === 'undefined') throw new Error('CoreGraphics requires browser OffscreenCanvas');
    return new OffscreenCanvas(width, height);
  };
  const colors = new Map();
  rt.bind('_CGColorGetConstantColor', () => {
    const name = objc.string(x(0));
    if (!colors.has(name)) {
      const components = name === 'kCGColorWhite' ? [1, 1, 1, 1] : name === 'kCGColorBlack' ? [0, 0, 0, 1] : name === 'kCGColorClear' ? [0, 0, 0, 0] : null;
      if (!components) throw new Error(`Unsupported CG constant color ${name}`);
      colors.set(name, object('CGColor', components));
    }
    return colors.get(name);
  });
  rt.bind('_CGColorSpaceCreateDeviceGray', () => object('CGColorSpace', { channels: 1 }));
  rt.bind('_CGColorSpaceCreateWithName', () => {
    const name = objc.string(x(0));
    if (name !== 'kCGColorSpaceSRGB') throw new Error(`Unsupported CGColorSpace ${name}`);
    return object('CGColorSpace', { channels: 4 });
  });
  for (const type of ['CGColorSpace', 'CGContext', 'CGImage', 'CGPath']) rt.bind(`_${type}Release`, () => objc.release(x(0)));
  rt.bind('_CGBitmapContextCreate', () => {
    const width = Number(x(1)), height = Number(x(2)), bits = Number(x(3)), channels = value(x(5)).channels, info = Number(x(6));
    if (bits !== 8 || (channels === 1 ? info !== 0 : info !== 1)) throw new Error(`Unsupported CGBitmap format ${bits}/${channels}/${info}`);
    if (!width || !height) return 0n;
    const stride = Number(x(4)) || Math.ceil(width * channels / 16) * 16;
    if (stride < width * channels) return 0n;
    const ownsData = x(0) === 0n, data = ownsData ? rt.allocate(stride * height) : x(0);
    if (ownsData) rt.bytes.fill(0, rt.offset(data), rt.offset(data) + stride * height);
    const surface = canvas(width, height), context = surface.getContext('2d', { willReadFrequently: true });
    context.setTransform(1, 0, 0, -1, 0, height);
    const pointer = object('CGContext', { width, height, stride, channels, data, canvas: surface, context, textPosition: [0, 0], allowsAntialiasing: true, shouldAntialias: true, fill: [0, 0, 0, 1], stroke: [0, 0, 0, 1], lineWidth: 1 });
    objc.get(pointer).dispose = () => { if (ownsData) rt.free(data); surface.width = 0; surface.height = 0; };
    return pointer;
  });
  rt.bind('_CGBitmapContextGetData', () => value(x(0)).data);
  rt.bind('_CGBitmapContextGetBytesPerRow', () => BigInt(value(x(0)).stride));
  const readPixels = state => {
    const image = state.context.createImageData(state.width, state.height), offset = rt.offset(state.data, state.stride * state.height);
    for (let y = 0; y < state.height; y++) for (let x = 0; x < state.width; x++) {
      const src = offset + y * state.stride + x * state.channels, dst = (y * state.width + x) * 4;
      if (state.channels === 1) { image.data.fill(rt.bytes[src], dst, dst + 3); image.data[dst + 3] = 255; }
      else {
        const alpha = rt.bytes[src + 3]; image.data[dst + 3] = alpha;
        for (let c = 0; c < 3; c++) image.data[dst + c] = alpha ? Math.round(rt.bytes[src + c] * 255 / alpha) : 0;
      }
    }
    state.context.putImageData(image, 0, 0);
  };
  const writePixels = state => {
    const pixels = state.context.getImageData(0, 0, state.width, state.height).data, offset = rt.offset(state.data, state.stride * state.height);
    for (let y = 0; y < state.height; y++) for (let x = 0; x < state.width; x++) {
      const src = (y * state.width + x) * 4, dst = offset + y * state.stride + x * state.channels;
      if (state.channels === 1) rt.bytes[dst] = pixels[src];
      else {
        const alpha = pixels[src + 3]; rt.bytes[dst + 3] = alpha;
        for (let c = 0; c < 3; c++) rt.bytes[dst + c] = Math.round(pixels[src + c] * alpha / 255);
      }
    }
  };
  const rasterize = (state, path, mode, subpaths, bounds) => {
    const context = state.context, color = mode === 'stroke' ? state.stroke : state.fill;
    const offset = rt.offset(state.data, state.stride * state.height);
    // Quartz uses binary polygon/pixel intersection for wide strokes and its
    // integer thin-line rasterizer for widths <= 1. Keep these OS coverage rules
    // separate from the original Music code that supplied the path coordinates.
    let coverage;
    if (subpaths) coverage = rasterCoverage(subpaths, state.width, state.height, mode === 'stroke' ? state.lineWidth : null, context.lineCap, context.lineJoin, context.miterLimit);
    else {
      coverage = new Set();
      context.save(); context.setTransform(1, 0, 0, 1, 0, 0); context.lineWidth = state.lineWidth || 1;
      const [left, bottom, width, height] = bounds ?? [0, 0, state.width, state.height];
      const expansion = mode === 'stroke' ? Math.max(1, state.lineWidth) / 2 : 0;
      const minX = Math.max(0, Math.floor(Math.min(left, left + width) - expansion));
      const maxX = Math.min(state.width, Math.ceil(Math.max(left, left + width) + expansion));
      const minY = Math.max(0, Math.floor(state.height - Math.max(bottom, bottom + height) - expansion));
      const maxY = Math.min(state.height, Math.ceil(state.height - Math.min(bottom, bottom + height) + expansion));
      for (let y = minY; y < maxY; y++) for (let x = minX; x < maxX; x++) {
        const hit = mode === 'stroke' ? context.isPointInStroke(path, x + 0.5, state.height - y - 0.5) : context.isPointInPath(path, x + 0.5, state.height - y - 0.5);
        if (hit) coverage.add(y * state.width + x);
      }
      context.restore();
    }
    for (const index of coverage) {
      const dst = offset + Math.floor(index / state.width) * state.stride + index % state.width * state.channels;
      if (mode === 'clear') { rt.bytes.fill(0, dst, dst + state.channels); continue; }
      const alpha = Math.max(0, Math.min(1, color[3]));
      for (let c = 0; c < Math.min(state.channels, 3); c++) rt.bytes[dst + c] = Math.round(color[c] * 255 * alpha + rt.bytes[dst + c] * (1 - alpha));
      if (state.channels === 4) rt.bytes[dst + 3] = Math.round(255 * alpha + rt.bytes[dst + 3] * (1 - alpha));
    }
  };
  const draw = (state, action, raster) => {
    if (!state.allowsAntialiasing || !state.shouldAntialias) {
      if (!raster) throw new Error('Aliased CoreGraphics operation requires a geometric path');
      rasterize(state, raster.path, raster.mode, raster.subpaths, raster.bounds); return;
    }
    // Music directly modifies CGBitmapContextGetData for its spectrum. Import
    // those bytes before OS drawing and export premultiplied pixels afterwards.
    readPixels(state); action(state.context); writePixels(state);
  };
  // AppKit's NSLayoutManager draws into these same original bitmap contexts.
  // Share synchronization instead of maintaining a second pixel conversion.
  objc.graphics = { draw, readPixels, writePixels };
  rt.bind('_CGBitmapContextCreateImage', () => {
    const state = value(x(0)); readPixels(state);
    const snapshot = canvas(state.width, state.height); snapshot.getContext('2d').drawImage(state.canvas, 0, 0);
    const pointer = object('CGImage', { canvas: snapshot, width: state.width, height: state.height });
    objc.get(pointer).dispose = () => { snapshot.width = 0; snapshot.height = 0; };
    return pointer;
  });
  for (const [symbol, property] of [['_CGContextSetGrayFillColor', 'fillStyle'], ['_CGContextSetGrayStrokeColor', 'strokeStyle']]) rt.bind(symbol, () => {
    const intensity = Math.max(0, Math.min(255, d(0) * 255));
    const state = value(x(0)); state[property === 'fillStyle' ? 'fill' : 'stroke'] = [d(0), d(0), d(0), d(1)];
    state.context[property] = `rgba(${intensity},${intensity},${intensity},${d(1)})`;
  });
  for (const [symbol, property] of [['_CGContextSetRGBFillColor', 'fillStyle'], ['_CGContextSetRGBStrokeColor', 'strokeStyle']]) rt.bind(symbol, () => {
    const state = value(x(0)), color = [d(0), d(1), d(2), d(3)];
    if (state.channels === 1 && (color[0] !== color[1] || color[1] !== color[2])) throw new Error('RGB to device-gray color conversion requires the original color profile');
    state[property === 'fillStyle' ? 'fill' : 'stroke'] = color;
    state.context[property] = `rgba(${color[0] * 255},${color[1] * 255},${color[2] * 255},${color[3]})`;
  });
  rt.bind('_CGContextSetLineWidth', () => { const state = value(x(0)); state.lineWidth = d(0); state.context.lineWidth = d(0) || 1; });
  for (const [symbol, property] of [['_CGContextSetAllowsAntialiasing', 'allowsAntialiasing'], ['_CGContextSetShouldAntialias', 'shouldAntialias']]) rt.bind(symbol, () => { value(x(0))[property] = x(1) !== 0n; });
  rt.bind('_CGContextSetLineCap', () => { value(x(0)).context.lineCap = ['butt', 'round', 'square'][Number(x(1))]; });
  const rectangle = ([left, bottom, width, height]) => ({ points: [[left, bottom], [left + width, bottom], [left + width, bottom + height], [left, bottom + height]], closed: true });
  rt.bind('_CGContextFillRect', () => { const rect = [d(0), d(1), d(2), d(3)], path = new Path2D(); path.rect(...rect); draw(value(x(0)), context => context.fillRect(...rect), { path, mode: 'fill', subpaths: [rectangle(rect)] }); });
  rt.bind('_CGContextClearRect', () => { const rect = [d(0), d(1), d(2), d(3)], path = new Path2D(); path.rect(...rect); draw(value(x(0)), context => context.clearRect(...rect), { path, mode: 'clear', subpaths: [rectangle(rect)] }); });
  rt.bind('_CGContextStrokeRect', () => { const rect = [d(0), d(1), d(2), d(3)], path = new Path2D(); path.rect(...rect); draw(value(x(0)), context => context.stroke(path), { path, mode: 'stroke', subpaths: [rectangle(rect)] }); });
  for (const [symbol, mode] of [['_CGContextFillEllipseInRect', 'fill'], ['_CGContextStrokeEllipseInRect', 'stroke']]) rt.bind(symbol, () => {
    const [left, bottom, width, height] = [d(0), d(1), d(2), d(3)], state = value(x(0));
    if (mode === 'fill' && (!state.allowsAntialiasing || !state.shouldAntialias)) {
      const offset = rt.offset(state.data, state.stride * state.height), color = state.fill, alpha = Math.max(0, Math.min(1, color[3]));
      const component = Math.round(Math.max(0, Math.min(1, color[0])) * 255);
      rasterEllipse([left, bottom, width, height], state.width, state.height, (row, start, end) => {
        const base = offset + row * state.stride;
        if (state.channels === 1 && alpha === 1) { rt.bytes.fill(component, base + start, base + end); return; }
        for (let x = start; x < end; x++) {
          const dst = base + x * state.channels;
          for (let c = 0; c < Math.min(state.channels, 3); c++) rt.bytes[dst + c] = Math.round(color[c] * 255 * alpha + rt.bytes[dst + c] * (1 - alpha));
          if (state.channels === 4) rt.bytes[dst + 3] = Math.round(255 * alpha + rt.bytes[dst + 3] * (1 - alpha));
        }
      });
      return;
    }
    const path = new Path2D();
    path.ellipse(left + width / 2, bottom + height / 2, Math.abs(width / 2), Math.abs(height / 2), 0, 0, Math.PI * 2);
    draw(state, context => context[mode](path), { path, mode, bounds: [left, bottom, width, height] });
  });
  rt.bind('_CGContextFillRects', () => {
    const state = value(x(0)), offset = rt.offset(x(1), Number(x(2)) * 32), count = Number(x(2));
    const path = new Path2D(), subpaths = []; for (let i = 0; i < count; i++) { const rect = Array.from({ length: 4 }, (_, c) => rt.view.getFloat64(offset + i * 32 + c * 8, true)); path.rect(...rect); subpaths.push(rectangle(rect)); }
    draw(state, context => context.fill(path), { path, mode: 'fill', subpaths });
  });
  rt.bind('_CGContextStrokeLineSegments', () => {
    const state = value(x(0)), offset = rt.offset(x(1), Number(x(2)) * 16), count = Number(x(2));
    const path = new Path2D(), subpaths = [];
    for (let i = 0; i + 1 < count; i += 2) {
      path.moveTo(rt.view.getFloat64(offset + i * 16, true), rt.view.getFloat64(offset + i * 16 + 8, true));
      path.lineTo(rt.view.getFloat64(offset + i * 16 + 16, true), rt.view.getFloat64(offset + i * 16 + 24, true));
      subpaths.push({ points: [[rt.view.getFloat64(offset + i * 16, true), rt.view.getFloat64(offset + i * 16 + 8, true)], [rt.view.getFloat64(offset + i * 16 + 16, true), rt.view.getFloat64(offset + i * 16 + 24, true)]] });
    }
    draw(state, context => context.stroke(path), { path, mode: 'stroke', subpaths });
  });
  rt.bind('_CGContextSetTextPosition', () => { value(x(0)).textPosition = [d(0), d(1)]; });
  const attributed = (text, attributes = new Map()) => {
    for (const pointer of attributes.values()) objc.retain(pointer);
    const pointer = object('CFAttributedString', { text, attributes: new Map(attributes), dictionary: 0n });
    objc.get(pointer).dispose = async record => {
      for (const value of record.value.attributes.values()) await objc.release(value);
      await objc.release(record.value.dictionary);
    };
    return pointer;
  };
  rt.bind('_CFAttributedStringCreateMutable', () => attributed(''));
  rt.bind('_CFAttributedStringReplaceString', () => {
    const state = value(x(0)), start = Number(x(1)), length = Number(x(2));
    if (start < 0 || start + length > state.text.length) throw new RangeError('Attributed string range out of bounds');
    state.text = state.text.slice(0, start) + objc.string(x(3)) + state.text.slice(start + length);
  });
  rt.bind('_CFAttributedStringSetAttribute', async () => {
    const state = value(x(0)), start = Number(x(1)), length = Number(x(2)), name = objc.string(x(3)), pointer = x(4);
    if (start !== 0 || length !== state.text.length) throw new Error('Partial CoreText attribute range requires separate text runs');
    objc.retain(pointer); const previous = state.attributes.get(name); state.attributes.set(name, pointer);
    if (previous) await objc.release(previous);
    if (state.dictionary) { await objc.release(state.dictionary); state.dictionary = 0n; }
  });
  rt.bind('_CFAttributedStringGetAttributes', async () => {
    const state = value(x(0)), range = x(2);
    if (!state.dictionary) {
      state.dictionary = objc.cf.dictionary(true, true);
      for (const [key, pointer] of state.attributes) {
        const name = object('NSString', key); await objc.cf.insert(state.dictionary, name, pointer); await objc.release(name);
      }
    }
    if (range) { const offset = rt.offset(range, 16); rt.view.setBigUint64(offset, 0n, true); rt.view.setBigUint64(offset + 8, BigInt(state.text.length), true); }
    return state.dictionary;
  });
  rt.bind('_CFAttributedStringCreate', () => {
    const attributes = x(2) ? new Map([...value(x(2)).entries.values()].map(entry => [objc.string(entry.key), entry.value])) : new Map();
    return attributed(objc.string(x(1)), attributes);
  });
  rt.bind('_CTFontCreateUIFontForLanguage', () => {
    const type = Number(x(0)), size = d(0);
    // The installed CoreText returns Menlo-Regular for UserFixedPitch (1) and
    // .SFNS-Bold for EmphasizedSystem (3), the two types requested by Music.
    if (type !== 1 && type !== 3) throw new Error(`Unsupported CTFontUIFontType ${type}`);
    return object('CTFont', { type, size: size || 13, css: `${size || 13}px "${type === 1 ? 'Menlo-Regular' : '.SFNS-Bold'}"` });
  });
  const layout = (type, source, text) => {
    const attrs = value(source), copy = attributed(text ?? attrs.text, attrs.attributes);
    const pointer = object(type, { attributed: copy });
    objc.get(pointer).dispose = () => objc.release(copy);
    return pointer;
  };
  rt.bind('_CTFramesetterCreateWithAttributedString', () => layout('CTFramesetter', x(0)));
  rt.bind('_CTLineCreateWithAttributedString', () => layout('CTLine', x(0)));
  const fontFor = state => value(state.attributes.get('kCTFontAttributeName'));
  const measure = state => {
    const context = canvas(1, 1).getContext('2d'); context.font = fontFor(state).css;
    return text => context.measureText(text).width;
  };
  rt.bind('_CTLineCreateTruncatedLine', () => {
    const line = value(x(0)), state = value(line.attributed), width = d(0), kind = Number(x(1)), token = x(2) ? value(value(x(2)).attributed).text : '';
    if (kind !== 1) throw new Error(`Unsupported CTLineTruncationType ${kind}`);
    const widthOf = measure(state);
    if (widthOf(state.text) <= width) return layout('CTLine', line.attributed);
    if (widthOf(token) > width) return 0n;
    let end = state.text.length;
    while (end > 0 && widthOf(state.text.slice(0, end) + token) > width) end--;
    // Never split a UTF-16 surrogate pair when choosing a glyph boundary.
    if (end > 0 && /[\uD800-\uDBFF]/.test(state.text[end - 1])) end--;
    return layout('CTLine', line.attributed, state.text.slice(0, end) + token);
  });
  const drawText = (context, text, attributes, position) => {
    context.save(); context.font = fontFor(attributes).css;
    const color = value(attributes.attributes.get('kCTForegroundColorAttributeName'));
    context.fillStyle = `rgba(${color[0] * 255},${color[1] * 255},${color[2] * 255},${color[3]})`;
    // CGContext uses a bottom-left origin; Canvas glyphs need a second Y flip
    // around the original baseline to remain upright under that transform.
    context.translate(...position); context.scale(1, -1); context.textBaseline = 'alphabetic'; context.fillText(text, 0, 0); context.restore();
  };
  objc.drawLayerText = (context, layer) => {
    if (!layer.string) return;
    const record = objc.get(layer.string), attributed = record.type === 'CFAttributedString' ? record.value : null;
    const text = attributed ? attributed.text : objc.string(layer.string);
    const explicitFont = layer.font ? value(layer.font) : null;
    const css = attributed ? fontFor(attributed).css : explicitFont?.css ?? `${layer.fontSize ?? 36}px "${typeof explicitFont === 'string' ? explicitFont : 'Helvetica'}"`;
    const color = attributed ? value(attributed.attributes.get('kCTForegroundColorAttributeName')) : layer.foregroundColor ? value(layer.foregroundColor) : [1, 1, 1, 1];
    context.save(); context.font = css;
    context.fillStyle = `rgba(${color[0] * 255},${color[1] * 255},${color[2] * 255},${color[3]})`;
    const metrics = context.measureText('Mg'), advance = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
    const [left, bottom, width, height] = layer.bounds;
    context.beginPath(); context.rect(left, bottom, width, height); context.clip();
    let baseline = bottom + height - metrics.fontBoundingBoxAscent;
    for (let line of text.split('\n')) {
      if (layer.truncationMode === 'end' && context.measureText(line).width > width) {
        while (line && context.measureText(line + '…').width > width) line = line.slice(0, -1);
        line += '…';
      }
      const measured = context.measureText(line).width;
      const start = layer.alignmentMode === 'right' ? left + width - measured : layer.alignmentMode === 'center' ? left + (width - measured) / 2 : left;
      context.save(); context.translate(start, baseline); context.scale(1, -1); context.textBaseline = 'alphabetic'; context.fillText(line, 0, 0); context.restore();
      baseline -= advance;
    }
    context.restore();
  };
  rt.bind('_CTLineDraw', () => {
    const line = value(value(x(0)).attributed), state = value(x(1));
    draw(state, context => drawText(context, line.text, line, state.textPosition));
  });
  const canvasPath = subpaths => {
    const path = new Path2D();
    for (const subpath of subpaths) {
      subpath.points.forEach((point, index) => path[index ? 'lineTo' : 'moveTo'](...point));
      if (subpath.closed) path.closePath();
    }
    return path;
  };
  rt.bind('_CGPathCreateMutable', () => object('CGPath', { rectangles: [], subpaths: [] }));
  rt.bind('_CGPathAddLines', () => {
    if (x(1)) throw new Error('CGPath affine transforms require implementation');
    const state = value(x(0)), count = Number(x(3)), offset = rt.offset(x(2), count * 16);
    state.subpaths.push({ points: Array.from({ length: count }, (_, index) => [rt.view.getFloat64(offset + index * 16, true), rt.view.getFloat64(offset + index * 16 + 8, true)]) });
  });
  rt.bind('_CGContextAddPath', () => {
    const state = value(x(0));
    state.subpaths ??= []; state.subpaths.push(...value(x(1)).subpaths);
  });
  for (const [symbol, mode] of [['_CGContextStrokePath', 'stroke'], ['_CGContextFillPath', 'fill']]) rt.bind(symbol, () => {
    const state = value(x(0)), subpaths = state.subpaths ?? [];
    // The aliased waveform raster consumes original coordinates directly.
    // Build a Canvas/Skia path only when an antialiased OS operation needs one.
    const path = state.allowsAntialiasing && state.shouldAntialias ? canvasPath(subpaths) : null;
    draw(state, context => context[mode](path), { path, mode, subpaths }); state.subpaths = [];
  });
  rt.bind('_CGPathAddRect', () => {
    if (x(1)) throw new Error('CGPath affine transforms require implementation');
    const rect = [d(0), d(1), d(2), d(3)], state = value(x(0));
    state.rectangles.push(rect); state.subpaths.push(rectangle(rect));
  });
  rt.bind('_CTFramesetterCreateFrame', () => {
    const source = value(x(0)).attributed, state = value(source), start = Number(x(1)), count = Number(x(2));
    const pointer = layout('CTFrame', source, state.text.slice(start, count ? start + count : undefined));
    value(pointer).rectangles = value(x(3)).rectangles.map(rect => rect.slice());
    return pointer;
  });
  rt.bind('_CTFrameDraw', () => {
    const frame = value(x(0)), state = value(x(1)), text = value(frame.attributed), font = fontFor(text), widthOf = measure(text);
    draw(state, context => {
      context.font = font.css;
      const metrics = context.measureText('Mg');
      const ascent = metrics.fontBoundingBoxAscent, advance = ascent + metrics.fontBoundingBoxDescent;
      for (const [left, bottom, width, height] of frame.rectangles) {
        context.save(); context.beginPath(); context.rect(left, bottom, width, height); context.clip();
        let baseline = bottom + height - ascent;
        for (const paragraph of text.text.split('\n')) {
          let line = '';
          for (const word of paragraph.split(/(?<=\s)/)) {
            if (line && widthOf(line + word) > width) { drawText(context, line, text, [left, baseline]); baseline -= advance; line = ''; }
            line += word;
          }
          drawText(context, line, text, [left, baseline]); baseline -= advance;
        }
        context.restore();
      }
    });
  });
}
