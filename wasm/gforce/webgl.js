/** Convert GLSL interface syntax while retaining the original expressions. */
export function translateShader(source, fragment) {
  source = source.replace(/^\s*#version[^\n]*$/gm, '').replace(/\battribute\b/g, 'in').replace(/\bvarying\b/g, fragment ? 'in' : 'out').replace(/\btexture(?:2D|3D|Cube)\b/g, 'texture');
  return '#version 300 es\nprecision highp float;\nprecision highp int;\n' + (fragment ? 'out vec4 ss_FragColor;\n' : '') + source.replace(/\bgl_FragColor\b/g, 'ss_FragColor');
}

/** OpenGL calls made by the original G-Force renderer, backed by WebGL 2. */
export function installWebGL(runtime, canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, depth: true, stencil: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL 2 is unavailable');
  const x = index => runtime.cpu.get_x(index);
  const n = index => Number(BigInt.asIntN(32, x(index)));
  const f = index => runtime.readFloat(index);
  const stack = (offset, pointer = false) => {
    const address = runtime.offset(runtime.cpu.get_sp() + BigInt(offset), pointer ? 8 : 4);
    return pointer ? runtime.view.getBigUint64(address, true) : runtime.view.getInt32(address, true);
  };
  const bytes = (pointer, length) => { const offset = runtime.offset(pointer, length); return runtime.bytes.subarray(offset, offset + length); };
  const floats = (pointer, count) => { const offset = runtime.offset(pointer, count * 4); return Float32Array.from({ length: count }, (_, i) => runtime.view.getFloat32(offset + i * 4, true)); };
  const put = (pointer, value) => runtime.view.setInt32(runtime.offset(pointer, 4), Number(value), true);
  const bind = (name, fn) => runtime.bind(`_${name}`, () => { const result = fn(); return result?.blocked || ['number', 'bigint', 'boolean'].includes(typeof result) ? result : 0; });
  const strings = new Map();
  const string = value => {
    value = String(value ?? '');
    if (!strings.has(value)) {
      const data = new TextEncoder().encode(value + '\0'), pointer = runtime.allocate(data.length);
      bytes(pointer, data.length).set(data); strings.set(value, pointer);
    }
    return strings.get(value);
  };
  let next = 1, activeTexture = gl.TEXTURE0, currentProgram = 0, matrixMode = 0x1700;
  const objects = new Map(), reverse = new Map(), bufferBindings = new Map(), textureBindings = new Map();
  const attributes = new Map(), matrices = new Map(), environment = new Map();
  const errors = [];
  const add = (kind, object, extra = {}) => {
    if (!object) return 0;
    const id = next++; objects.set(id, { kind, object, ...extra }); reverse.set(object, id); return id;
  };
  const get = (id, kind) => {
    if (!id) return null;
    const entry = objects.get(Number(id));
    if (!entry || entry.kind !== kind) throw new Error(`Invalid OpenGL ${kind} ${id}`);
    return entry;
  };
  const object = (id, kind) => get(id, kind)?.object ?? null;
  const key = target => `${activeTexture}:${target}`;
  const texture = target => get(textureBindings.get(key(target)), 'Texture');
  const fail = code => { if (!errors.includes(code)) errors.push(code); };
  // Compatibility-profile state is still legal while a shader is active. Its
  // fixed-function transformations do not affect the engine's explicit uniforms.
  const legacyCaps = new Set([0x0de0, 0x0de1, 0x806f, 0x0b50, 0x0b60, 0x0bc0, 0x0ba1, 0x0b57, 0x0b20, 0x0b10]);
  const enabledLegacy = new Set();
  for (const operation of ['Enable', 'Disable']) bind(`gl${operation}`, () => {
    const cap = n(0);
    if (legacyCaps.has(cap)) operation === 'Enable' ? enabledLegacy.add(cap) : enabledLegacy.delete(cap);
    else gl[operation.toLowerCase()](cap);
  });
  for (const [name, count] of [['Viewport', 4], ['Scissor', 4], ['BlendFunc', 2], ['Clear', 1], ['DepthMask', 1], ['ColorMask', 4], ['PixelStorei', 2]]) {
    bind(`gl${name}`, () => gl[name[0].toLowerCase() + name.slice(1)](...Array.from({ length: count }, (_, i) => n(i))));
  }
  bind('glClearColor', () => gl.clearColor(f(0), f(1), f(2), f(3)));
  bind('glFinish', () => gl.finish());
  bind('glFlush', () => gl.flush());
  bind('glGetError', () => errors.shift() ?? gl.getError());
  bind('glGetString', () => {
    const name = n(0);
    // G-Force's original detector at 0x10015f09c parses a desktop version prefix
    // and ARB/EXT names even for features that are core in WebGL 2. Advertise
    // the compatibility names used by its original detector. At 0x15f450 it
    // requires ARB_vertex_program for the generic vertex-attribute API even
    // when choosing GLSL; this arm64 build imports no assembly-program API.
    // Rectangle textures and pixel-buffer transfers remain unavailable.
    if (name === gl.VERSION) return string(`2.1 (${gl.getParameter(gl.VERSION)})`);
    if (name === gl.SHADING_LANGUAGE_VERSION) return string(`1.20 (${gl.getParameter(gl.SHADING_LANGUAGE_VERSION)})`);
    if (name === 0x1f03) return string([
      'GL_ARB_multitexture', 'GL_EXT_framebuffer_object', 'GL_ARB_vertex_buffer_object',
      'GL_ARB_texture_non_power_of_two', 'GL_ARB_shader_objects',
      'GL_ARB_shading_language_100', 'GL_ARB_vertex_shader', 'GL_ARB_fragment_shader', 'GL_ARB_vertex_program',
    ].join(' '));
    if (![gl.VENDOR, gl.RENDERER, gl.VERSION, gl.SHADING_LANGUAGE_VERSION].includes(name)) { fail(gl.INVALID_ENUM); return 0; }
    return string(gl.getParameter(name));
  });
  bind('glGetIntegerv', () => {
    const name = n(0), pointer = x(1);
    let value;
    if (name === 0x84e2) value = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS); // MAX_TEXTURE_UNITS
    else if (name === 0x8b8d) value = currentProgram;
    else value = gl.getParameter(name);
    if (value == null) return;
    if (ArrayBuffer.isView(value) || Array.isArray(value)) Array.from(value).forEach((item, index) => put(pointer + BigInt(index * 4), item));
    else put(pointer, typeof value === 'object' ? (reverse.get(value) || 0) : Number(value));
  });

  for (const kind of ['Buffer', 'Texture', 'Framebuffer', 'Renderbuffer']) {
    const suffix = ['Framebuffer', 'Renderbuffer'].includes(kind) ? 'EXT' : '';
    bind(`glGen${kind}s${suffix}`, () => {
      for (let i = 0; i < n(0); i++) put(x(1) + BigInt(i * 4), add(kind, gl[`create${kind}`](), kind === 'Texture' ? { levels: new Map() } : {}));
    });
    bind(`glDelete${kind}s${suffix}`, () => {
      for (let i = 0; i < n(0); i++) {
        const id = runtime.view.getUint32(runtime.offset(x(1) + BigInt(i * 4), 4), true), entry = get(id, kind);
        if (entry) { gl[`delete${kind}`](entry.object); reverse.delete(entry.object); objects.delete(id); }
      }
    });
  }
  bind('glActiveTexture', () => { activeTexture = n(0); gl.activeTexture(activeTexture); });
  bind('glBindTexture', () => { textureBindings.set(key(n(0)), n(1)); gl.bindTexture(n(0), object(n(1), 'Texture')); });
  bind('glBindBuffer', () => { bufferBindings.set(n(0), n(1)); gl.bindBuffer(n(0), object(n(1), 'Buffer')); });
  bind('glBufferData', () => {
    const target = n(0), size = Number(x(1)), pointer = x(2), entry = get(bufferBindings.get(target), 'Buffer');
    if (!entry) { fail(gl.INVALID_OPERATION); return; }
    entry.size = size;
    gl.bufferData(target, pointer ? bytes(pointer, size) : size, n(3));
  });
  bind('glMapBuffer', () => {
    const target = n(0), access = n(1), entry = get(bufferBindings.get(target), 'Buffer');
    if (!entry || entry.mapping) { fail(gl.INVALID_OPERATION); return 0; }
    if (![0x88b8, 0x88b9, 0x88ba].includes(access)) { fail(gl.INVALID_ENUM); return 0; }
    const pointer = runtime.allocate(entry.size);
    // WebGL cannot expose a mapped GPU pointer. Preserve OpenGL read/write
    // semantics with guest RAM and transfer the bytes at map/unmap boundaries.
    if (access !== 0x88b9) gl.getBufferSubData(target, 0, bytes(pointer, entry.size));
    entry.mapping = { pointer, access };
    return pointer;
  });
  bind('glUnmapBuffer', () => {
    const target = n(0), entry = get(bufferBindings.get(target), 'Buffer');
    if (!entry?.mapping) { fail(gl.INVALID_OPERATION); return 0; }
    const { pointer, access } = entry.mapping;
    if (access !== 0x88b8) gl.bufferSubData(target, 0, bytes(pointer, entry.size));
    runtime.free(pointer); entry.mapping = undefined; return 1;
  });
  bind('glBindFramebufferEXT', () => gl.bindFramebuffer(n(0), object(n(1), 'Framebuffer')));
  bind('glBindRenderbufferEXT', () => gl.bindRenderbuffer(n(0), object(n(1), 'Renderbuffer')));
  bind('glFramebufferTexture2DEXT', () => gl.framebufferTexture2D(n(0), n(1), n(2), object(n(3), 'Texture'), n(4)));
  bind('glFramebufferRenderbufferEXT', () => gl.framebufferRenderbuffer(n(0), n(1), n(2), object(n(3), 'Renderbuffer')));
  bind('glRenderbufferStorageEXT', () => gl.renderbufferStorage(n(0), n(1), n(2), n(3)));
  bind('glCheckFramebufferStatusEXT', () => gl.checkFramebufferStatus(n(0)));
  bind('glGenerateMipmap', () => gl.generateMipmap(n(0)));
  bind('glTexParameteri', () => gl.texParameteri(n(0), n(1), n(2)));
  bind('glTexParameterf', () => {
    // Texture residency priority is a desktop scheduling hint, never a sampling
    // parameter. WebGL owns residency; retaining the hint must not raise an error.
    if (n(1) === 0x8066) { const entry = texture(n(0)); if (entry) entry.priority = Math.max(0, Math.min(1, f(0))); }
    else gl.texParameterf(n(0), n(1), f(0));
  });

  function pixelData(pointer, width, height, depth, format, type, pack = false) {
    const channels = new Map([[gl.RED, 1], [gl.RG, 2], [gl.RGB, 3], [gl.RGBA, 4], [0x80e0, 3], [0x80e1, 4], [0x1909, 1], [0x190a, 2], [0x1906, 1], [gl.DEPTH_COMPONENT, 1], [gl.DEPTH_STENCIL, 1]]).get(format);
    const types = new Map([[gl.UNSIGNED_BYTE, [Uint8Array, 1]], [gl.BYTE, [Int8Array, 1]], [gl.UNSIGNED_SHORT, [Uint16Array, 2]], [gl.SHORT, [Int16Array, 2]], [gl.FLOAT, [Float32Array, 4]], [gl.HALF_FLOAT, [Uint16Array, 2]], [0x140b, [Uint16Array, 2]], [gl.UNSIGNED_INT, [Uint32Array, 4]], [gl.INT, [Int32Array, 4]], [0x8367, [Uint32Array, 4]], [0x8035, [Uint32Array, 4]], [gl.UNSIGNED_SHORT_5_6_5, [Uint16Array, 2]], [gl.UNSIGNED_SHORT_4_4_4_4, [Uint16Array, 2]], [gl.UNSIGNED_SHORT_5_5_5_1, [Uint16Array, 2]], [gl.UNSIGNED_INT_24_8, [Uint32Array, 4]]]);
    const typed = types.get(type);
    if (!channels || !typed) throw new Error(`Unsupported OpenGL pixel layout format=0x${format.toString(16)} type=0x${type.toString(16)}`);
    const packed = [0x8367, 0x8035, gl.UNSIGNED_SHORT_5_6_5, gl.UNSIGNED_SHORT_4_4_4_4, gl.UNSIGNED_SHORT_5_5_5_1, gl.UNSIGNED_INT_24_8].includes(type);
    const pixelBytes = typed[1] * (packed ? 1 : channels), alignment = gl.getParameter(pack ? gl.PACK_ALIGNMENT : gl.UNPACK_ALIGNMENT);
    const rowLength = gl.getParameter(pack ? gl.PACK_ROW_LENGTH : gl.UNPACK_ROW_LENGTH) || width;
    const rowBytes = Math.ceil(rowLength * pixelBytes / alignment) * alignment;
    const imageHeight = pack ? height : (gl.getParameter(gl.UNPACK_IMAGE_HEIGHT) || height);
    const skip = gl.getParameter(pack ? gl.PACK_SKIP_ROWS : gl.UNPACK_SKIP_ROWS) * rowBytes + gl.getParameter(pack ? gl.PACK_SKIP_PIXELS : gl.UNPACK_SKIP_PIXELS) * pixelBytes + (pack ? 0 : gl.getParameter(gl.UNPACK_SKIP_IMAGES) * imageHeight * rowBytes);
    const size = skip + Math.max(0, depth - 1) * imageHeight * rowBytes + Math.max(0, height - 1) * rowBytes + width * pixelBytes;
    const offset = pointer ? runtime.offset(pointer, size) : 0;
    return { data: pointer ? new typed[0](runtime.bytes.buffer, runtime.bytes.byteOffset + offset, Math.ceil(size / typed[1])) : null, rowBytes, pixelBytes, skip, imageHeight };
  }
  function imagePixels(pointer, width, height, depth, format, type, three = false) {
    const source = pixelData(pointer, width, height, depth, format, type);
    // WebGL2 retains the WebGL1 unsized luminance/alpha formats for 2D
    // textures. Keep those bytes and their native shader-visible swizzle;
    // expanding a full feedback image to RGBA wastes CPU and upload bandwidth.
    // Sized desktop LUMINANCE8 is translated to its legal unsized equivalent
    // below. Three-dimensional legacy layouts still require channel expansion.
    if (!three && type === gl.UNSIGNED_BYTE && [0x1909, 0x190a, 0x1906].includes(format)) {
      return {data: source.data, format, type, legacy: true};
    }
    // Desktop BGRA and 3D legacy formats need explicit channel conversion.
    // Shader math and texture coordinates are unchanged.
    if ([0x80e0, 0x80e1, 0x1909, 0x190a, 0x1906].includes(format)) {
      if (![gl.UNSIGNED_BYTE, 0x8367, 0x8035].includes(type)) throw new Error('Unsupported legacy OpenGL pixel type');
      const converted = new Uint8Array(width * height * depth * 4), raw = source.data && new Uint8Array(source.data.buffer, source.data.byteOffset, source.data.byteLength);
      // A full feedback texture is uploaded every frame. Creating a subarray
      // and an array per pixel made this channel shuffle cost more than the
      // original renderer; direct stores preserve identical packed byte order.
      if (raw) for (let z = 0; z < depth; z++) for (let y = 0; y < height; y++) {
        let src = source.skip + (z * source.imageHeight + y) * source.rowBytes;
        let dst = (z * height + y) * width * 4;
        for (let col = 0; col < width; col++, src += source.pixelBytes, dst += 4) {
          if (format === 0x80e0 || format === 0x80e1) {
            const reversed = format === 0x80e1 && type === 0x8035;
            converted[dst] = raw[src + (reversed ? 1 : 2)];
            converted[dst + 1] = raw[src + (reversed ? 2 : 1)];
            converted[dst + 2] = raw[src + (reversed ? 3 : 0)];
            converted[dst + 3] = format === 0x80e0 ? 255 : raw[src + (reversed ? 0 : 3)];
          } else {
            // Native GLSL samples GL_ALPHA as (0,0,0,A), verified with the
            // original compatibility context. Fixed-function environment
            // rules differ; preserve the shader-visible channels here.
            const value = format === 0x1906 ? 0 : raw[src];
            converted[dst] = value; converted[dst + 1] = value; converted[dst + 2] = value;
            converted[dst + 3] = format === 0x1906 ? raw[src] : format === 0x190a ? raw[src + 1] : 255;
          }
        }
      }
      return { data: raw ? converted : null, format: gl.RGBA, type: gl.UNSIGNED_BYTE, converted: true };
    }
    return { data: source.data, format, type };
  }
  function upload(args, sub, three) {
    const { target, level, internal, width, height, depth = 1, border = 0, format, type, pointer, xo = 0, yo = 0, zo = 0 } = args;
    if (border !== 0) { fail(gl.INVALID_VALUE); return; }
    const pixels = imagePixels(pointer, width, height, depth, format, type, three);
    let sized = internal;
    if (!sub && pixels.legacy) sized = pixels.format;
    if (!sub && pixels.converted) sized = gl.RGBA8;
    // Unsized GL_RGBA/RGB are valid desktop internal formats; WebGL2 requires a
    // sized float format when its pixel type is floating point.
    if (!sub && type === gl.FLOAT && internal === gl.RGBA) sized = gl.RGBA32F;
    if (!sub && type === gl.FLOAT && internal === gl.RGB) sized = gl.RGB32F;
    const saved = pixels.converted ? [gl.UNPACK_ALIGNMENT, gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_IMAGES].map(p => [p, gl.getParameter(p)]) : [];
    for (const [p] of saved) gl.pixelStorei(p, p === gl.UNPACK_ALIGNMENT ? 1 : 0);
    try {
      if (sub && three) gl.texSubImage3D(target, level, xo, yo, zo, width, height, depth, pixels.format, pixels.type, pixels.data);
      else if (sub) gl.texSubImage2D(target, level, xo, yo, width, height, pixels.format, pixels.type, pixels.data);
      else if (three) gl.texImage3D(target, level, sized, width, height, depth, 0, pixels.format, pixels.type, pixels.data);
      else gl.texImage2D(target, level, sized, width, height, 0, pixels.format, pixels.type, pixels.data);
    } finally { for (const [p, value] of saved) gl.pixelStorei(p, value); }
    if (!sub) texture(target)?.levels.set(level, { width, height, depth, internal: pixels.legacy ? internal : sized });
  }
  bind('glTexImage2D', () => upload({ target: n(0), level: n(1), internal: n(2), width: n(3), height: n(4), border: n(5), format: n(6), type: n(7), pointer: stack(0, true) }, false, false));
  bind('glTexImage3D', () => upload({ target: n(0), level: n(1), internal: n(2), width: n(3), height: n(4), depth: n(5), border: n(6), format: n(7), type: stack(0), pointer: stack(8, true) }, false, true));
  bind('glTexSubImage2D', () => upload({ target: n(0), level: n(1), xo: n(2), yo: n(3), width: n(4), height: n(5), format: n(6), type: n(7), pointer: stack(0, true) }, true, false));
  bind('glTexSubImage3D', () => upload({ target: n(0), level: n(1), xo: n(2), yo: n(3), zo: n(4), width: n(5), height: n(6), depth: n(7), format: stack(0), type: stack(4), pointer: stack(8, true) }, true, true));
  bind('glGetTexLevelParameteriv', () => {
    const level = texture(n(0))?.levels.get(n(1));
    const value = ({ 0x1000: level?.width || 0, 0x1001: level?.height || 0, 0x8071: level?.depth || 0, 0x1003: level?.internal || 0, 0x1005: 0 })[n(2)];
    if (value === undefined) { fail(gl.INVALID_ENUM); return; } put(x(3), value);
  });
  function readPixels(left, bottom, width, height, format, type, pointer) {
    const target = pixelData(pointer, width, height, 1, format, type, true);
    if (format !== 0x80e1) { gl.readPixels(left, bottom, width, height, format, type, target.data); return; }
    if (![gl.UNSIGNED_BYTE, 0x8367, 0x8035].includes(type)) throw new Error('Unsupported BGRA readback type');
    const saved = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_ROWS, gl.PACK_SKIP_PIXELS].map(p => [p, gl.getParameter(p)]);
    const rgba = new Uint8Array(width * height * 4);
    for (const [p] of saved) gl.pixelStorei(p, p === gl.PACK_ALIGNMENT ? 1 : 0);
    try { gl.readPixels(left, bottom, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba); }
    finally { for (const [p, value] of saved) gl.pixelStorei(p, value); }
    const raw = new Uint8Array(target.data.buffer, target.data.byteOffset, target.data.byteLength);
    for (let y = 0; y < height; y++) for (let col = 0; col < width; col++) {
      const src = (y * width + col) * 4, dst = target.skip + y * target.rowBytes + col * 4;
      const bgra = [rgba[src + 2], rgba[src + 1], rgba[src], rgba[src + 3]];
      raw.set(type === 0x8035 ? bgra.reverse() : bgra, dst);
    }
  }
  bind('glReadPixels', () => readPixels(n(0), n(1), n(2), n(3), n(4), n(5), x(6)));
  bind('glGetTexImage', () => {
    const target = n(0), level = n(1), entry = texture(target), size = entry?.levels.get(level);
    if (!size || target !== gl.TEXTURE_2D) { fail(gl.INVALID_OPERATION); return; }
    const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
    try {
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, target, entry.object, level);
      if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { fail(gl.INVALID_OPERATION); return; }
      readPixels(0, 0, size.width, size.height, n(2), n(3), x(4));
    } finally { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous); gl.deleteFramebuffer(framebuffer); }
  });

  bind('glCreateShader', () => add('Shader', gl.createShader(n(0)), { type: n(0), source: '' }));
  bind('glCreateProgram', () => add('Program', gl.createProgram()));
  bind('glShaderSource', () => {
    const entry = get(n(0), 'Shader'); let source = '';
    for (let i = 0; i < n(1); i++) {
      const pointer = runtime.view.getBigUint64(runtime.offset(x(2) + BigInt(i * 8), 8), true);
      const length = x(3) ? runtime.view.getInt32(runtime.offset(x(3) + BigInt(i * 4), 4), true) : -1;
      source += length < 0 ? runtime.readCString(pointer) : new TextDecoder().decode(bytes(pointer, length));
    }
    entry.source = source;
    // Change only GLSL interface syntax. The engine has already resolved its
    // includes and feature defines; expressions and floating point types remain.
    const fragment = entry.type === gl.FRAGMENT_SHADER;
    source = translateShader(source, fragment);
    entry.translated = source; gl.shaderSource(entry.object, source);
  });
  bind('glCompileShader', () => gl.compileShader(object(n(0), 'Shader')));
  bind('glAttachShader', () => gl.attachShader(object(n(0), 'Program'), object(n(1), 'Shader')));
  bind('glLinkProgram', () => gl.linkProgram(object(n(0), 'Program')));
  bind('glUseProgram', () => { currentProgram = n(0); gl.useProgram(object(currentProgram, 'Program')); });
  for (const kind of ['Shader', 'Program']) {
    bind(`glDelete${kind}`, () => { const id = n(0), entry = get(id, kind); if (entry) { gl[`delete${kind}`](entry.object); objects.delete(id); reverse.delete(entry.object); } });
    bind(`glGet${kind}iv`, () => {
      const entry = get(n(0), kind), parameter = n(1);
      let result;
      if (parameter === 0x8b84) result = new TextEncoder().encode(gl[`get${kind}InfoLog`](entry.object) || '').length + 1;
      else if (kind === 'Shader' && parameter === 0x8b88) result = new TextEncoder().encode(entry.source).length + 1;
      else result = gl[`get${kind}Parameter`](entry.object, parameter);
      put(x(2), result);
    });
    bind(`glGet${kind}InfoLog`, () => {
      const data = new TextEncoder().encode(gl[`get${kind}InfoLog`](object(n(0), kind)) || ''), length = Math.max(0, Math.min(data.length, n(1) - 1));
      if (n(1) > 0) { bytes(x(3), length + 1).set(data.subarray(0, length)); bytes(x(3) + BigInt(length), 1)[0] = 0; }
      if (x(2)) put(x(2), length);
    });
  }
  bind('glGetAttribLocation', () => gl.getAttribLocation(object(n(0), 'Program'), runtime.readCString(x(1))));
  bind('glGetUniformLocation', () => { const location = gl.getUniformLocation(object(n(0), 'Program'), runtime.readCString(x(1))); return location ? add('Uniform', location) : -1; });
  bind('glUniform1i', () => { if (n(0) !== -1) gl.uniform1i(object(n(0), 'Uniform'), n(1)); });
  bind('glUniform4fv', () => { if (n(0) !== -1) gl.uniform4fv(object(n(0), 'Uniform'), floats(x(2), n(1) * 4)); });
  for (const size of [3, 4]) bind(`glUniformMatrix${size}fv`, () => {
    if (n(0) === -1) return;
    let values = floats(x(3), n(1) * size * size);
    // Desktop GL accepts transpose=true; WebGL accepts only column-major data.
    if (n(2)) {
      const original = values;
      values = values.map((_, index) => { const base = Math.floor(index / (size * size)) * size * size, pos = index - base; return original[base + (pos % size) * size + Math.floor(pos / size)]; });
    }
    gl[`uniformMatrix${size}fv`](object(n(0), 'Uniform'), false, values);
  });
  bind('glEnableVertexAttribArray', () => { gl.enableVertexAttribArray(n(0)); const state = attributes.get(n(0)) || {}; state.enabled = true; attributes.set(n(0), state); });
  bind('glDisableVertexAttribArray', () => { gl.disableVertexAttribArray(n(0)); const state = attributes.get(n(0)); if (state) state.enabled = false; });
  bind('glVertexAttribPointer', () => {
    const id = n(0), state = { ...attributes.get(id), size: n(1), type: n(2), normalized: Boolean(n(3)), stride: n(4), pointer: x(5), buffer: bufferBindings.get(gl.ARRAY_BUFFER) || 0 };
    attributes.set(id, state);
    if (state.buffer) gl.vertexAttribPointer(id, state.size, state.type, state.normalized, state.stride, Number(state.pointer));
  });
  bind('glDrawArrays', () => {
    if (!currentProgram) throw new Error('Original G-Force requested fixed-function drawing without a shader');
    const mode = n(0), first = n(1), count = n(2), savedArray = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    for (const [index, state] of attributes) if (state.enabled && !state.buffer) {
      const elementSize = new Map([[gl.FLOAT, 4], [gl.UNSIGNED_BYTE, 1], [gl.BYTE, 1], [gl.SHORT, 2], [gl.UNSIGNED_SHORT, 2], [gl.INT, 4], [gl.UNSIGNED_INT, 4], [gl.HALF_FLOAT, 2]]).get(state.type);
      if (!elementSize) throw new Error(`Unsupported client vertex type ${state.type}`);
      state.staging ??= gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, state.staging);
      const stride = state.stride || state.size * elementSize, length = count ? (first + count - 1) * stride + state.size * elementSize : 0;
      gl.bufferData(gl.ARRAY_BUFFER, bytes(state.pointer, length), gl.STREAM_DRAW);
      gl.vertexAttribPointer(index, state.size, state.type, state.normalized, state.stride, 0);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, savedArray);
    if (mode === 0x0007) {
      // OpenGL quads use the same interpolated vertex attributes; triangulating
      // each quad preserves its winding and the submitted vertex order.
      const indices = new Uint32Array(Math.floor(count / 4) * 6);
      for (let q = 0; q < Math.floor(count / 4); q++) { const i = first + q * 4; indices.set([i, i + 1, i + 2, i, i + 2, i + 3], q * 6); }
      const saved = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING), buffer = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STREAM_DRAW);
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_INT, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, saved); gl.deleteBuffer(buffer);
    } else gl.drawArrays(mode, first, count);
  });
  bind('glMatrixMode', () => { if (![0x1700, 0x1701, 0x1702].includes(n(0))) fail(gl.INVALID_ENUM); else matrixMode = n(0); });
  bind('glLoadIdentity', () => matrices.set(`${matrixMode}:${activeTexture}`, Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])));
  bind('glLoadMatrixf', () => matrices.set(`${matrixMode}:${activeTexture}`, floats(x(0), 16)));
  let color = [1, 1, 1, 1];
  bind('glColor4f', () => { color = [f(0), f(1), f(2), f(3)]; });
  bind('glColor4ub', () => { color = [n(0), n(1), n(2), n(3)].map(value => (value & 255) / 255); });
  bind('glTexEnvi', () => environment.set(`${activeTexture}:${n(0)}:${n(1)}`, n(2)));
  bind('glTexEnvfv', () => environment.set(`${activeTexture}:${n(0)}:${n(1)}`, floats(x(2), n(1) === 0x2201 ? 4 : 1)));
  // CGL renderer enumeration has no WebGL equivalent. Expose its actual lack
  // of desktop renderer records rather than inventing GPU-memory statistics.
  bind('CGLQueryRendererInfo', () => { put(x(2), 0); runtime.view.setBigUint64(runtime.offset(x(1), 8), 0n, true); return 10000; });
  bind('CGLDescribeRenderer', () => 10000);
  bind('CGLDestroyRendererInfo', () => 0);
  const contextLocks = new Map();
  bind('CGLLockContext', () => {
    const context = x(0), owner = runtime.currentThreadID ?? 1n;
    if (!context) return 10004; // kCGLBadContext
    let lock = contextLocks.get(context);
    if (!lock) { lock = { owner: null, depth: 0, waiters: [] }; contextLocks.set(context, lock); }
    if (!lock.owner || lock.owner === owner) { lock.owner = owner; lock.depth++; return 0; }
    if (!runtime.threads) throw new Error('CGL context contention requires the pthread scheduler');
    // G-Force locks its shared context around complete command sequences.
    // Preserve that ownership across guest thread switches, not just JS calls.
    lock.waiters.push(runtime.threads.current);
    return runtime.threads.block({ kind: 'CGLContext', context });
  });
  bind('CGLUnlockContext', () => {
    const lock = contextLocks.get(x(0));
    if (!lock || lock.owner !== (runtime.currentThreadID ?? 1n)) return 10004;
    if (--lock.depth === 0) {
      const next = lock.waiters.shift(); lock.owner = next?.id ?? null;
      if (next) { lock.depth = 1; runtime.threads.wake(next, 0); }
    }
    return 0;
  });
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    // Canvas.getContext returns the same WebGL context on an engine retry.
    // Release the previous guest's objects before a new guest starts using it;
    // deleting a currently used program alone would defer its destruction.
    gl.useProgram(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    for (const [index, state] of attributes) {
      gl.disableVertexAttribArray(index);
      if (state.staging) gl.deleteBuffer(state.staging);
    }
    for (const { kind, object } of objects.values()) {
      const destroy = gl[`delete${kind}`];
      if (typeof destroy === 'function') destroy.call(gl, object);
    }
    objects.clear(); reverse.clear(); attributes.clear(); bufferBindings.clear(); textureBindings.clear();
  };
  return { gl, objects, attributes, matrices, environment, dispose, get color() { return color; }, resize(width, height) { canvas.width = width; canvas.height = height; } };
}
