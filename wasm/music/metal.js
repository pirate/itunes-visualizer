/** Implement Metal resource requests issued by Music's original renderer. */
export function installMetal(objc, renderer, canvas) {
  const runtime = objc.runtime, device = renderer.device;
  const resources = new Set();
  function retainForCommand(command, pointer) {
    command.retained ??= new Set();
    if (pointer && !command.retained.has(pointer)) {
      objc.retain(pointer);
      command.retained.add(pointer);
    }
  }
  const devicePointer = objc.object('MTLDevice', device);
  const library = objc.object('MTLLibrary');
  const queue = objc.object('MTLCommandQueue');
  const view = objc.object('VisualizerMetalClientView');
  objc.get(objc.class('CAMetalLayer')).superclass = 'CALayer';
  const layer = objc.object('CAMetalLayer');
  const root = objc.layerState(layer);
  root.bounds = [0, 0, canvas.width, canvas.height];
  root.position = [canvas.width / 2, canvas.height / 2];
  objc.on('MTKView', 'layer', () => layer);
  objc.get(view).dispose = async record => {
    if (record.weakDelegate) {
      objc.storeWeak(record.weakDelegate, 0n);
      runtime.free(record.weakDelegate);
    }
    await objc.release(layer);
  };
  runtime.bind('_MTLCreateSystemDefaultDevice', () => objc.retain(devicePointer));
  runtime.bind('_MTLCopyAllDevices', () => {
    const pointer = objc.object('NSArray', [objc.retain(devicePointer)]);
    objc.get(pointer).dispose = () => objc.release(devicePointer);
    return pointer;
  });
  objc.on('MTLDevice', 'location', () => 0n);
  objc.on('MTLDevice', 'isLowPower', () => 0n);
  function resize(width, height) {
    const frame = objc.get(view).properties.frame ?? [0, 0, width, height];
    objc.get(view).properties.frame = [frame[0], frame[1], width, height];
    root.bounds = [0, 0, width, height];
    root.position = [width / 2, height / 2];
  }
  objc.on('MTKView', 'initWithFrame:device:', record => {
    record.properties.frame = [0, 1, 2, 3].map(index => runtime.readFloat(index, true));
    resize(record.properties.frame[2], record.properties.frame[3]);
    return record.pointer;
  });
  objc.on('MTKView', 'backingScaleFactor', () => { runtime.writeFloat(canvas.width / root.bounds[2], 0, true); });
  objc.on('MTKView', 'setDelegate:', (record, [pointer]) => {
    if (!record.weakDelegate) {
      record.weakDelegate = runtime.allocate(8);
      runtime.view.setBigUint64(runtime.offset(record.weakDelegate, 8), 0n, true);
    }
    objc.storeWeak(record.weakDelegate, pointer);
  });
  objc.on('MTKView', 'delegate', record => record.weakDelegate ? runtime.view.getBigUint64(runtime.offset(record.weakDelegate, 8), true) : 0n);
  for (const property of ['paused', 'enableSetNeedsDisplay', 'preferredFramesPerSecond', 'framebufferOnly']) {
    objc.on('MTKView', `set${property[0].toUpperCase()}${property.slice(1)}:`, (record, [value]) => { record.properties[property] = value; });
    objc.on('MTKView', property, record => record.properties[property] ?? (property === 'preferredFramesPerSecond' ? 60n : property === 'framebufferOnly' ? 1n : 0n));
  }
  const format = navigator.gpu.getPreferredCanvasFormat();
  const context = canvas.getContext('webgpu');
  context.configure({ device, format, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
  let drawable = 0n;
  function currentDrawable() {
    if (!drawable) {
      // A Metal drawable survives asynchronous command preparation. Browser
      // swapchain textures expire at the end of a display frame, so render to
      // a persistent texture and acquire the swapchain only at submission.
      const gpu = device.createTexture({ size: [canvas.width, canvas.height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
      const texture = objc.object('MTLTexture', { gpu, properties: { width: BigInt(canvas.width), height: BigInt(canvas.height), pixelFormat: format === 'bgra8unorm' ? 80n : 70n, textureType: 2n } });
      objc.get(texture).dispose = () => gpu.destroy();
      drawable = objc.autoreleasedObject('CAMetalDrawable', { texture });
      objc.get(drawable).dispose = () => objc.release(texture);
    }
    return drawable;
  }
  objc.on('MTKView', 'currentDrawable', currentDrawable);
  objc.on('CAMetalDrawable', 'texture', record => record.value.texture);
  objc.on('MTKView', 'currentRenderPassDescriptor', () => {
    const descriptor = objc.autoreleasedObject('MTLRenderPassDescriptor');
    const attachment = objc.object('MTLRenderPassColorAttachmentDescriptor');
    const texture = objc.get(currentDrawable()).value.texture;
    Object.assign(objc.get(attachment).properties, { texture: objc.retain(texture), loadAction: 2n, storeAction: 1n, clearColor: [0, 0, 0, 1] });
    objc.get(descriptor).properties.colorAttachments = objc.object('MTLRenderPassColorAttachmentDescriptorArray', new Map([[0n, attachment]]));
    return descriptor;
  });
  objc.on('MTLCommandBuffer', 'presentDrawable:', (record, [pointer]) => { record.value.drawable = pointer; });

  function buffer(size, source = 0n) {
    size = Number(size);
    const pointer = runtime.allocate(size);
    if (source) runtime.bytes.copyWithin(runtime.offset(pointer, size), runtime.offset(source, size), runtime.offset(source) + size);
    const record = { gpu: renderer.createBuffer(size), pointer, size, shadow: runtime.bytes.slice(runtime.offset(pointer), runtime.offset(pointer) + size) };
    renderer.writeBuffer(record.gpu, runtime.bytes.subarray(runtime.offset(pointer), runtime.offset(pointer) + size));
    resources.add(record);
    const object = objc.object('MTLBuffer', record);
    objc.get(object).dispose = () => {
      resources.delete(record);
      record.gpu.destroy();
      runtime.free(pointer);
    };
    return object;
  }

  objc.on('MTLDevice', 'newBufferWithBytes:length:options:', (_, [bytes, length]) => buffer(length, bytes));
  objc.on('MTLDevice', 'newBufferWithLength:options:', (_, [length]) => buffer(length));
  objc.on('MTLDevice', 'newCommandQueue', () => objc.retain(queue));
  objc.on('MTLDevice', 'newDefaultLibrary', () => objc.retain(library));
  objc.on('MTLDevice', 'newDepthStencilStateWithDescriptor:', (_, [descriptor]) =>
    objc.object('MTLDepthStencilState', { ...objc.get(descriptor).properties }));
  objc.on('MTLBuffer', 'contents', record => {
    // The guest can keep this pointer and write through it on later frames.
    // Until it escapes, the initial upload and GPU readbacks are authoritative.
    record.value.cpuAccessible = true;
    return record.value.pointer;
  });
  objc.on('MTLBuffer', 'length', record => record.value.size);
  objc.on('MTLBuffer', 'didModifyRange:', () => {});
  objc.on('MTLBuffer', 'setLabel:', (record, [label]) => { record.value.gpu.label = objc.string(label); });
  objc.on('MTLLibrary', 'newFunctionWithName:', async (_, [namePointer]) => {
    const name = objc.string(namePointer);
    return objc.object('MTLFunction', { name, module: await renderer.module(name) });
  });
  objc.on('MTLLibrary', 'newFunctionWithName:constantValues:completionHandler:', async (_, [namePointer, constants, block]) => {
    if (Object.keys(objc.get(constants).properties).length) throw new Error('Metal function constant translation required');
    const name = objc.string(namePointer);
    const fn = objc.object('MTLFunction', { name, module: await renderer.module(name) });
    const invoke = runtime.view.getBigUint64(runtime.offset(block, 24) + 16, true);
    await runtime.callNestedAsync(invoke, [block, fn, 0n]);
    objc.release(fn);
  });
  objc.on('MTLFunction', 'name', record => objc.autoreleasedObject('NSString', record.value.name));
  const pixelFormats = new Map([[10n, 'r8unorm'], [70n, 'rgba8unorm'], [71n, 'rgba8unorm-srgb'], [80n, 'bgra8unorm'], [81n, 'bgra8unorm-srgb']]);
  for (const property of ['pixelFormat', 'width', 'height', 'depth', 'textureType', 'mipmapLevelCount', 'sampleCount', 'arrayLength', 'storageMode', 'usage']) {
    objc.on('MTLTextureDescriptor', `set${property[0].toUpperCase()}${property.slice(1)}:`, (record, [value]) => { record.properties[property] = value; });
    objc.on('MTLTextureDescriptor', property, record => record.properties[property] ?? 0n);
  }
  objc.on('MTLTextureDescriptor.class', 'texture2DDescriptorWithPixelFormat:width:height:mipmapped:', (_, [pixelFormat, width, height, mipmapped]) => {
    const pointer = objc.autoreleasedObject('MTLTextureDescriptor');
    Object.assign(objc.get(pointer).properties, { pixelFormat, width, height, depth: 1n, textureType: 2n, sampleCount: 1n, arrayLength: 1n, mipmapLevelCount: mipmapped ? BigInt(Math.floor(Math.log2(Number(width > height ? width : height))) + 1) : 1n });
    return pointer;
  });
  function texture(descriptorPointer, backing = null) {
    const properties = { ...objc.get(descriptorPointer).properties };
    const format = pixelFormats.get(properties.pixelFormat);
    if (!format || (properties.textureType ?? 2n) !== 2n) throw new Error(`Unsupported Metal texture ${properties.textureType}/${properties.pixelFormat}`);
    const gpu = device.createTexture({
      size: [Number(properties.width), Number(properties.height), 1], format,
      mipLevelCount: Number(properties.mipmapLevelCount ?? 1n), sampleCount: Number(properties.sampleCount ?? 1n),
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
    });
    const pointer = objc.object('MTLTexture', { gpu, properties, backing });
    if (backing) objc.retain(backing.pointer);
    objc.get(pointer).dispose = async () => {
      gpu.destroy();
      if (backing) await objc.release(backing.pointer);
    };
    return pointer;
  }
  objc.on('MTLDevice', 'newTextureWithDescriptor:', (_, [descriptor]) => texture(descriptor));
  objc.on('MTLBuffer', 'newTextureWithDescriptor:offset:bytesPerRow:', (record, [descriptor, offset, bytesPerRow]) => texture(descriptor, { pointer: record.pointer, buffer: record.value, offset: Number(offset), bytesPerRow: Number(bytesPerRow) }));
  for (const property of ['width', 'height', 'pixelFormat', 'textureType']) objc.on('MTLTexture', property, record => record.value.properties[property]);
  objc.on('MTLTexture', 'setLabel:', (record, [label]) => { record.value.gpu.label = objc.string(label); });
  function replaceRegion(record, regionPointer, level, bytesPointer, bytesPerRow, slice = 0n, bytesPerImage = 0n) {
    const region = Array.from({ length: 6 }, (_, index) => Number(runtime.view.getBigUint64(runtime.offset(regionPointer, 48) + index * 8, true)));
    const byteCount = Number(bytesPerImage || bytesPerRow * BigInt(region[4])) * region[5];
    const offset = runtime.offset(bytesPointer, byteCount);
    const origin = region.slice(0, 3);
    origin[2] += Number(slice);
    device.queue.writeTexture({ texture: record.value.gpu, mipLevel: Number(level), origin }, runtime.bytes.subarray(offset, offset + byteCount), { bytesPerRow: Number(bytesPerRow), rowsPerImage: bytesPerImage ? Number(bytesPerImage / bytesPerRow) : region[4] }, region.slice(3));
  }
  objc.on('MTLTexture', 'replaceRegion:mipmapLevel:withBytes:bytesPerRow:', (record, [region, level, bytes, row]) => replaceRegion(record, region, level, bytes, row));
  objc.on('MTLTexture', 'replaceRegion:mipmapLevel:slice:withBytes:bytesPerRow:bytesPerImage:', (record, [region, level, slice, bytes, row, image]) => replaceRegion(record, region, level, bytes, row, slice, image));
  const blendFactors = ['zero', 'one', 'src', 'one-minus-src', 'src-alpha', 'one-minus-src-alpha', 'dst', 'one-minus-dst', 'dst-alpha', 'one-minus-dst-alpha', 'src-alpha-saturated', 'constant', 'one-minus-constant', 'constant', 'one-minus-constant'];
  const blendOperations = ['add', 'subtract', 'reverse-subtract', 'min', 'max'];
  async function createRenderPipeline(descriptorPointer, errorPointer = 0n) {
    const descriptor = objc.get(descriptorPointer).properties;
    const vertex = objc.get(descriptor.vertexFunction).value;
    const fragment = objc.get(descriptor.fragmentFunction).value;
    const attachments = objc.get(descriptor.colorAttachments).value;
    const targets = [];
    for (const [index, pointer] of attachments) {
      const properties = objc.get(pointer).properties;
      if (!properties.pixelFormat) continue;
      const format = pixelFormats.get(properties.pixelFormat);
      if (!format) throw new Error(`Unsupported Metal pixel format ${properties.pixelFormat}`);
      const metalMask = Number(properties.writeMask ?? 15n);
      const target = { format, writeMask: ((metalMask & 8) >> 3) | ((metalMask & 4) >> 1) | ((metalMask & 2) << 1) | ((metalMask & 1) << 3) };
      if (properties.blendingEnabled) {
        const component = channel => ({
          srcFactor: blendFactors[Number(properties[`source${channel}BlendFactor`] ?? 1n)],
          dstFactor: blendFactors[Number(properties[`destination${channel}BlendFactor`] ?? 0n)],
          operation: blendOperations[Number(properties[`${channel.toLowerCase()}BlendOperation`] ?? 0n)],
        });
        target.blend = { color: component('RGB'), alpha: component('Alpha') };
      }
      targets[Number(index)] = target;
    }
    if (descriptor.depthAttachmentPixelFormat || descriptor.stencilAttachmentPixelFormat) throw new Error('Metal depth/stencil pipeline translation required');
    const specification = {
      layout: 'auto', vertex: { module: vertex.module, entryPoint: vertex.name },
      fragment: { module: fragment.module, entryPoint: fragment.name, targets },
      primitive: { topology: 'triangle-strip' }, multisample: { count: Number(descriptor.rasterSampleCount ?? 1n) },
    };
    const pipeline = await device.createRenderPipelineAsync(specification);
    if (errorPointer) runtime.view.setBigUint64(runtime.offset(errorPointer, 8), 0n, true);
    return objc.object('MTLRenderPipelineState', { pipeline, descriptor, specification, variants: new Map([['triangle-strip/none/ccw', pipeline]]), bindings: [...renderer.bindings.get(vertex.name), ...renderer.bindings.get(fragment.name)] });
  }
  objc.on('MTLDevice', 'newRenderPipelineStateWithDescriptor:error:', (_, [descriptor, error]) => createRenderPipeline(descriptor, error));
  objc.on('MTLDevice', 'newRenderPipelineStateWithDescriptor:completionHandler:', async (_, [descriptor, block]) => {
    const pointer = await createRenderPipeline(descriptor);
    const invoke = runtime.view.getBigUint64(runtime.offset(block, 24) + 16, true);
    await runtime.callNestedAsync(invoke, [block, pointer, 0n]);
    objc.release(pointer);
  });
  objc.on('MTLDevice', 'newComputePipelineStateWithFunction:error:', async (_, [functionPointer, errorPointer]) => {
    const fn = objc.get(functionPointer).value;
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: fn.module, entryPoint: fn.name } });
    if (errorPointer) runtime.view.setBigUint64(runtime.offset(errorPointer, 8), 0n, true);
    return objc.object('MTLComputePipelineState', { pipeline, name: fn.name });
  });
  objc.on('MTLDevice', 'newComputePipelineStateWithFunction:completionHandler:', async (_, [functionPointer, block]) => {
    const fn = objc.get(functionPointer).value;
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: fn.module, entryPoint: fn.name } });
    const pointer = objc.object('MTLComputePipelineState', { pipeline, name: fn.name });
    const invoke = runtime.view.getBigUint64(runtime.offset(block, 24) + 16, true);
    await runtime.callNestedAsync(invoke, [block, pointer, 0n]);
    objc.release(pointer);
  });
  objc.on('MTLCommandQueue', 'commandBuffer', () => objc.autoreleasedObject('MTLCommandBuffer', { encoder: device.createCommandEncoder(), buffers: new Set() }));
  const constexprSampler = device.createSampler({ addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge', minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'nearest', lodMinClamp: 0, lodMaxClamp: 0 });
  objc.on('MTLRenderPassDescriptor.class', 'renderPassDescriptor', () => objc.autoreleasedObject('MTLRenderPassDescriptor'));
  objc.on('MTLRenderPassDescriptor', 'colorAttachments', record => record.properties.colorAttachments ??= objc.object('MTLRenderPassColorAttachmentDescriptorArray', new Map()));
  objc.on('MTLRenderPassColorAttachmentDescriptorArray', 'objectAtIndexedSubscript:', (record, [index]) => {
    if (!record.value.has(index)) record.value.set(index, objc.object('MTLRenderPassColorAttachmentDescriptor'));
    return record.value.get(index);
  });
  for (const property of ['texture', 'loadAction', 'storeAction', 'level', 'slice']) {
    objc.on('MTLRenderPassColorAttachmentDescriptor', property, record => record.properties[property] ?? 0n);
    objc.on('MTLRenderPassColorAttachmentDescriptor', `set${property[0].toUpperCase()}${property.slice(1)}:`, async (record, [value]) => {
      if (property === 'texture') {
        objc.retain(value);
        if (record.properties.texture) await objc.release(record.properties.texture);
      }
      record.properties[property] = value;
    });
  }
  objc.on('MTLRenderPassColorAttachmentDescriptor', 'setClearColor:', record => {
    // MTLClearColor is a homogeneous aggregate of four doubles in d0-d3.
    record.properties.clearColor = [0, 1, 2, 3].map(index => runtime.readFloat(index, true));
  });
  objc.on('MTLRenderCommandEncoder', 'setViewport:', (record, [pointer]) => {
    const offset = runtime.offset(pointer, 48);
    record.value.pass.setViewport(...Array.from({ length: 6 }, (_, index) => runtime.view.getFloat64(offset + index * 8, true)));
  });
  objc.on('MTLRenderCommandEncoder', 'setScissorRect:', (record, [pointer]) => {
    const offset = runtime.offset(pointer, 32);
    record.value.pass.setScissorRect(...Array.from({ length: 4 }, (_, index) => Number(runtime.view.getBigUint64(offset + index * 8, true))));
  });
  function uploadCPUChanges(command) {
    // Shared Metal buffers may contain GPU results. Upload only bytes changed
    // by the CPU, otherwise a later command would overwrite those GPU writes.
    for (const pointer of command.retained ?? []) {
      const resource = objc.get(pointer).value;
      if (!resources.has(resource) || !resource.cpuAccessible) continue;
      const bytes = runtime.bytes.subarray(runtime.offset(resource.pointer), runtime.offset(resource.pointer) + resource.size);
      // Metal buffers are aligned, so compare whole words without invoking a
      // JavaScript callback for every byte of each full-resolution flow field.
      const words = new Uint32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 4));
      const previous = new Uint32Array(resource.shadow.buffer, resource.shadow.byteOffset, words.length);
      let changed = false;
      for (let index = 0; index < words.length; index++) {
        if (words[index] !== previous[index]) { changed = true; break; }
      }
      for (let index = words.length * 4; !changed && index < bytes.length; index++) changed = bytes[index] !== resource.shadow[index];
      if (changed) {
        renderer.writeBuffer(resource.gpu, bytes);
        resource.shadow.set(bytes);
      }
    }
  }
  objc.on('MTLCommandBuffer', 'renderCommandEncoderWithDescriptor:', (record, [pointer]) => {
    const descriptor = objc.get(pointer).properties;
    const attachments = objc.get(descriptor.colorAttachments).value;
    const colorAttachments = [];
    for (const [index, pointer] of attachments) {
      const properties = objc.get(pointer).properties;
      if (!properties.texture) continue;
      retainForCommand(record.value, properties.texture);
      const texture = objc.get(properties.texture).value.gpu;
      const load = Number(properties.loadAction ?? 0n), store = Number(properties.storeAction ?? 0n);
      if (![0, 1, 2].includes(load) || ![0, 1].includes(store)) throw new Error(`Unsupported Metal attachment actions ${load}/${store}`);
      colorAttachments[Number(index)] = { view: texture.createView(), loadOp: load === 1 ? 'load' : 'clear', storeOp: store === 1 ? 'store' : 'discard', clearValue: properties.clearColor ?? [0, 0, 0, 0] };
    }
    return objc.autoreleasedObject('MTLRenderCommandEncoder', { command: record.value, pass: record.value.encoder.beginRenderPass({ colorAttachments }), bindings: [new Map(), new Map()], textures: new Set(), cullMode: 'none', frontFace: 'ccw' });
  });
  objc.on('MTLRenderCommandEncoder', 'setRenderPipelineState:', (record, [pointer]) => {
    retainForCommand(record.value.command, pointer);
    record.value.pipeline = objc.get(pointer).value;
  });
  objc.on('MTLRenderCommandEncoder', 'setCullMode:', (record, [mode]) => { record.value.cullMode = ['none', 'front', 'back'][Number(mode)]; });
  objc.on('MTLRenderCommandEncoder', 'setFrontFacingWinding:', (record, [mode]) => { record.value.frontFace = ['cw', 'ccw'][Number(mode)]; });
  objc.on('MTLRenderCommandEncoder', 'setDepthStencilState:', (_, [pointer]) => {
    const properties = objc.get(pointer).value;
    if (properties.depthWriteEnabled || (properties.depthCompareFunction ?? 7n) !== 7n) throw new Error('Metal depth comparison translation required');
  });
  for (const [stage, group] of [['Vertex', 0], ['Fragment', 1]]) {
    objc.on('MTLRenderCommandEncoder', `set${stage}Buffer:offset:atIndex:`, (record, [pointer, offset, index]) => {
      retainForCommand(record.value.command, pointer);
      record.value.bindings[group].set(Number(index), { buffer: objc.get(pointer).value.gpu, offset: Number(offset) });
    });
    objc.on('MTLRenderCommandEncoder', `set${stage}Bytes:length:atIndex:`, (record, [pointer, length, index]) => {
      const offset = runtime.offset(pointer, Number(length));
      const buffer = renderer.createBuffer(Number(length), runtime.bytes.slice(offset, offset + Number(length)));
      record.value.bindings[group].set(Number(index), { buffer });
      (record.value.command.temporary ??= []).push(buffer);
    });
    objc.on('MTLRenderCommandEncoder', `set${stage}Texture:atIndex:`, (record, [pointer, index]) => {
      retainForCommand(record.value.command, pointer);
      const texture = objc.get(pointer).value;
      record.value.bindings[group].set(32 + Number(index), texture.gpu.createView());
      record.value.textures.add(texture);
    });
  }
  objc.on('MTLRenderCommandEncoder', 'drawPrimitives:vertexStart:vertexCount:', async (record, [primitive, start, count]) => {
    const state = record.value, source = state.pipeline;
    const topology = ['point-list', 'line-list', 'line-strip', 'triangle-list', 'triangle-strip'][Number(primitive)];
    if (!topology) throw new Error(`Unsupported Metal primitive ${primitive}`);
    // Metal chooses topology at draw time; WebGPU includes it in the pipeline.
    // Cache variants of the original descriptor without changing its shaders.
    const key = `${topology}/${state.cullMode}/${state.frontFace}`;
    if (!source.variants.has(key)) source.variants.set(key, await device.createRenderPipelineAsync({ ...source.specification, primitive: { topology, cullMode: state.cullMode, frontFace: state.frontFace } }));
    const pipeline = source.variants.get(key);
    for (const texture of state.textures) {
      if (texture.backing) throw new Error('Metal buffer-backed texture synchronization required');
    }
    state.pass.setPipeline(pipeline);
    for (let group = 0; group < 2; group++) {
      const entries = source.bindings.filter(binding => binding.group === group).map(({ binding }) => {
        const resource = binding === 48 ? constexprSampler : state.bindings[group].get(binding);
        if (!resource) throw new Error(`Missing Metal resource ${group}/${binding}`);
        return { binding, resource };
      });
      if (entries.length) state.pass.setBindGroup(group, device.createBindGroup({ layout: pipeline.getBindGroupLayout(group), entries }));
    }
    state.pass.draw(Number(count), 1, Number(start), 0);
  });
  objc.on('MTLRenderCommandEncoder', 'endEncoding', record => record.value.pass.end());
  objc.on('MTLRenderCommandEncoder', 'setLabel:', (record, [label]) => { record.value.pass.label = objc.string(label); });
  objc.on('MTLCommandBuffer', 'computeCommandEncoder', record => objc.autoreleasedObject('MTLComputeCommandEncoder', { command: record.value, bindings: new Map(), temporary: [] }));
  objc.on('MTLCommandBuffer', 'computeCommandEncoderWithDispatchType:', (record, [type]) => {
    if (type !== 0n && type !== 1n) throw new Error(`Invalid Metal dispatch type ${type}`);
    // Concurrent dispatch permits overlap; serial execution remains valid and
    // preserves the ordering of the original command buffer's dependent passes.
    return objc.autoreleasedObject('MTLComputeCommandEncoder', { command: record.value, bindings: new Map(), temporary: [] });
  });
  for (const type of ['MTLRenderCommandEncoder', 'MTLComputeCommandEncoder', 'MTLBlitCommandEncoder']) {
    objc.on(type, 'pushDebugGroup:', (record, [label]) => (record.value.pass ?? record.value.command?.encoder ?? record.value.encoder).pushDebugGroup(objc.string(label)));
    objc.on(type, 'popDebugGroup', record => (record.value.pass ?? record.value.command?.encoder ?? record.value.encoder).popDebugGroup());
  }
  objc.on('MTLComputePipelineState', 'maxTotalThreadsPerThreadgroup', () => 64n);
  objc.on('MTLComputeCommandEncoder', 'setComputePipelineState:', (record, [pipeline]) => {
    retainForCommand(record.value.command, pipeline);
    const state = objc.get(pipeline).value;
    record.value.pipeline = state.pipeline;
    record.value.writable = new Set(renderer.bindings.get(state.name).filter(binding => binding.writable).map(binding => binding.binding));
  });
  objc.on('MTLComputeCommandEncoder', 'setBuffer:offset:atIndex:', (record, [pointer, offset, index]) => {
    const resource = objc.get(pointer).value;
    retainForCommand(record.value.command, pointer);
    record.value.bindings.set(Number(index), { buffer: resource.gpu, offset: Number(offset) });
    (record.value.resources ??= new Map()).set(Number(index), resource);
  });
  objc.on('MTLComputeCommandEncoder', 'setBytes:length:atIndex:', (record, [pointer, length, index]) => {
    const offset = runtime.offset(pointer, Number(length));
    const gpu = renderer.createBuffer(Number(length), runtime.bytes.slice(offset, offset + Number(length)));
    record.value.bindings.set(Number(index), { buffer: gpu });
    record.value.temporary.push(gpu);
  });
  objc.on('MTLComputeCommandEncoder', 'dispatchThreads:threadsPerThreadgroup:', (record, [threadsPointer, groupPointer]) => {
    const dimensions = pointer => Array.from({ length: 3 }, (_, index) => Number(runtime.view.getBigUint64(runtime.offset(pointer, 24) + index * 8, true)));
    const threads = dimensions(threadsPointer), group = dimensions(groupPointer);
    if (group[0] !== 64 || group[1] !== 1 || group[2] !== 1) throw new Error(`Unsupported Metal threadgroup ${group}`);
    const state = record.value;
    // Read-only shader inputs cannot become dirty on the GPU. Reading every
    // bound buffer back stalls the CPU on full-resolution fields unnecessarily.
    for (const index of state.writable) {
      const resource = state.resources?.get(index);
      if (resource) state.command.buffers.add(resource);
    }
    // Metal supports a partial final threadgroup. The compiler's generic
    // dispatch guard limits execution to these original grid dimensions.
    const pass = state.command.encoder.beginComputePass();
    pass.setPipeline(state.pipeline);
    // Retina surfaces can exceed WebGPU's workgroup count in one dimension.
    // The compiler adds this offset before the original shader instructions,
    // so separate dispatches retain the original global pixel indices.
    const limit = device.limits.maxComputeWorkgroupsPerDimension * 64;
    for (let offset = 0; offset < threads[0]; offset += limit) {
      const grid = renderer.createBuffer(16, new Uint32Array([...threads, offset]));
      state.bindings.set(63, { buffer: grid });
      state.temporary.push(grid);
      const bindings = device.createBindGroup({ layout: state.pipeline.getBindGroupLayout(0), entries: [...state.bindings].map(([binding, resource]) => ({ binding, resource })) });
      pass.setBindGroup(0, bindings);
      pass.dispatchWorkgroups(Math.ceil(Math.min(limit, threads[0] - offset) / 64), threads[1], threads[2]);
    }
    pass.end();
    state.command.temporary = [...(state.command.temporary ?? []), ...state.temporary];
  });
  objc.on('MTLComputeCommandEncoder', 'endEncoding', () => {});
  objc.on('MTLCommandBuffer', 'blitCommandEncoder', record => objc.autoreleasedObject('MTLBlitCommandEncoder', record.value));
  objc.on('MTLBlitCommandEncoder', 'copyFromTexture:sourceSlice:sourceLevel:sourceOrigin:sourceSize:toTexture:destinationSlice:destinationLevel:destinationOrigin:', (record, [source, sourceSlice, sourceLevel, sourceOrigin, sourceSize, destination, destinationSlice, destinationLevel, destinationOrigin]) => {
    const triple = pointer => Array.from({ length: 3 }, (_, index) => Number(runtime.view.getBigUint64(runtime.offset(pointer, 24) + index * 8, true)));
    const from = triple(sourceOrigin), to = triple(destinationOrigin);
    from[2] += Number(sourceSlice);
    to[2] += Number(destinationSlice);
    retainForCommand(record.value, source);
    retainForCommand(record.value, destination);
    record.value.encoder.copyTextureToTexture(
      { texture: objc.get(source).value.gpu, mipLevel: Number(sourceLevel), origin: from },
      { texture: objc.get(destination).value.gpu, mipLevel: Number(destinationLevel), origin: to },
      triple(sourceSize),
    );
  });
  objc.on('MTLBlitCommandEncoder', 'copyFromBuffer:sourceOffset:toBuffer:destinationOffset:size:', (record, [source, sourceOffset, destination, destinationOffset, size]) => {
    const from = objc.get(source).value, to = objc.get(destination).value;
    retainForCommand(record.value, source);
    retainForCommand(record.value, destination);
    record.value.encoder.copyBufferToBuffer(from.gpu, Number(sourceOffset), to.gpu, Number(destinationOffset), Number(size));
    record.value.buffers.add(to);
  });
  objc.on('MTLBlitCommandEncoder', 'endEncoding', () => {});
  objc.on('MTLCommandBuffer', 'commit', record => {
    // Native MTLBuffer.contents points into shared memory. Publish CPU writes
    // before submitting the original command buffer, then copy GPU writes back
    // only when the original code waits for its completion.
    // WebGPU executes queue writes before the submitted encoder. Synchronize
    // its retained buffers once here, after all draws have been encoded.
    uploadCPUChanges(record.value);
    if (record.value.drawable) retainForCommand(record.value, record.value.drawable);
    objc.retain(record.pointer);
    if (record.value.drawable) {
      const texture = objc.get(objc.get(record.value.drawable).value.texture).value.gpu;
      record.value.encoder.copyTextureToTexture({ texture }, { texture: context.getCurrentTexture() }, [texture.width, texture.height]);
    }
    device.queue.submit([record.value.encoder.finish()]);
    record.value.completion = device.queue.onSubmittedWorkDone().then(async () => {
      try {
        // Shared storage becomes coherent when GPU work completes. Keep the
        // original resources alive through readback, including commit-only
        // render frames whose caller never invokes waitUntilCompleted.
        for (const resource of record.value.buffers) {
          const bytes = await renderer.readBuffer(resource.gpu, resource.size);
          runtime.bytes.set(bytes, runtime.offset(resource.pointer));
          resource.shadow.set(bytes);
        }
      } finally {
        for (const buffer of record.value.temporary ?? []) buffer.destroy();
        for (const pointer of record.value.retained ?? []) await objc.release(pointer);
        await objc.release(record.pointer);
      }
    });
    if (record.value.drawable) drawable = 0n;
  });
  objc.on('MTLCommandBuffer', 'waitUntilCompleted', async record => {
    if (!record.value.completion) throw new Error('Metal command buffer has not been committed');
    await record.value.completion;
  });

  for (const [selector, value] of Object.entries({ device: devicePointer, commandQueue: queue, library, sampleCount: 1n, colorPixelFormat: format === 'bgra8unorm' ? 80n : 70n, depthStencilPixelFormat: 0n })) {
    objc.on('MTKView', selector, () => value);
  }
  objc.on('MTKView', 'drawableSize', () => {
    runtime.writeFloat(canvas.width, 0, true);
    runtime.writeFloat(canvas.height, 1, true);
  });
  for (const selector of ['frame', 'bounds']) objc.on('MTKView', selector, record => {
    const values = selector === 'bounds' ? root.bounds : record.properties.frame ?? root.bounds;
    values.forEach((value, index) => runtime.writeFloat(value, index, true));
  });
  return { view, layer, resize, device: devicePointer, queue, library, context, format, resources };
}
