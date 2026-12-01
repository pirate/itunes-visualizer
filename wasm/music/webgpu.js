/** WebGPU operations used to implement the original renderer's GPU calls. */
export class WebGPURenderer {
  static async create(shaderDirectory) {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU is unavailable');
    const renderer = new WebGPURenderer(await adapter.requestDevice(), shaderDirectory);
    try {
      await renderer.preload();
      return renderer;
    } catch (error) {
      renderer.device.destroy();
      throw error;
    }
  }

  constructor(device, shaderDirectory) {
    this.device = device;
    this.shaderDirectory = shaderDirectory;
    this.modules = new Map();
    this.sources = new Map();
    this.bindings = new Map();
    this.computePipelines = new Map();
  }

  async fetchSource(file) {
    const url = new URL(file, this.shaderDirectory);
    url.search = new URL(this.shaderDirectory).search;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Shader ${file}: HTTP ${response.status}`);
    return response.text();
  }

  async preload() {
    const manifest = JSON.parse(await this.fetchSource('manifest.json'));
    // Music requests its functions one at a time while constructing Metal
    // pipelines. Fetch their small sources concurrently so native call order
    // does not introduce a network round trip for every function. Compile only
    // the functions actually requested by the original renderer.
    await Promise.all(manifest.functions.filter(fn => fn.wgsl).map(async fn => {
      this.sources.set(fn.name, await this.fetchSource(fn.wgsl));
    }));
  }

  async module(name) {
    if (!this.modules.has(name)) {
      // Store the pending compilation too: concurrent native requests for the
      // same function must share one module and its binding metadata.
      this.modules.set(name, (async () => {
        const code = this.sources.get(name) ?? await this.fetchSource(`${name}.wgsl`);
        const module = this.device.createShaderModule({ label: name, code });
        // AIR argument indices survive translation as WGSL bindings. Use those
        // declarations to bind the resources requested by the original renderer.
        this.bindings.set(name, [...code.matchAll(/@group\((\d+)\)\s+@binding\((\d+)\)\s+var(?:<([^>]+)>)?/g)]
          .map(match => ({ group: Number(match[1]), binding: Number(match[2]), writable: /\bstorage\s*,\s*read_write\b/.test(match[3] || '') })));
        const info = await module.getCompilationInfo();
        const errors = info.messages.filter(message => message.type === 'error');
        if (errors.length) throw new Error(errors.map(message => `${name}:${message.lineNum}: ${message.message}`).join('\n'));
        return module;
      })());
    }
    return this.modules.get(name);
  }

  createBuffer(size, data) {
    const buffer = this.device.createBuffer({
      size: Math.max(4, Math.ceil(size / 4) * 4),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST | GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX,
    });
    if (data) this.writeBuffer(buffer, data);
    return buffer;
  }

  writeBuffer(buffer, data) {
    // The translated kernels retain Metal's byte-addressed buffers. WebGPU
    // requires writes aligned to four bytes, including an odd-length tail.
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
    if (bytes.byteLength % 4 === 0) this.device.queue.writeBuffer(buffer, 0, bytes);
    else {
      const aligned = new Uint8Array(Math.ceil(bytes.byteLength / 4) * 4);
      aligned.set(bytes);
      this.device.queue.writeBuffer(buffer, 0, aligned);
    }
  }

  async readBuffer(buffer, size = buffer.size) {
    const alignedSize = Math.ceil(size / 4) * 4;
    const staging = this.device.createBuffer({ size: alignedSize, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
      const encoder = this.device.createCommandEncoder();
      encoder.copyBufferToBuffer(buffer, 0, staging, 0, alignedSize);
      this.device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      return new Uint8Array(staging.getMappedRange()).slice(0, size);
    } finally {
      staging.destroy();
    }
  }

  async compute(name, buffers, threads) {
    if (!Number.isInteger(threads) || threads <= 0 || threads > 0xffffffff) {
      throw new Error(`Invalid Metal thread count: ${threads}`);
    }
    if (!this.computePipelines.has(name)) {
      this.computePipelines.set(name, await this.device.createComputePipelineAsync({
        label: name, layout: 'auto', compute: { module: await this.module(name), entryPoint: name },
      }));
    }
    const pipeline = this.computePipelines.get(name);
    if (!this.bindings.get(name).some(({ group, binding }) => group === 0 && binding === 63)) {
      throw new Error(`Shader ${name} lacks the exact Metal dispatch dimensions binding`);
    }
    // The compiler guards the extra lanes in the final WebGPU workgroup before
    // they execute original instructions, matching Metal's dispatchThreads API.
    const dimensions = [];
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass({ label: name });
    pass.setPipeline(pipeline);
    // Keep each chunk aligned to whole workgroups. The compiler adds offset
    // before original thread-ID reads, so splitting never changes pixel IDs.
    const limit = this.device.limits.maxComputeWorkgroupsPerDimension * 64;
    for (let offset = 0; offset < threads; offset += limit) {
      const count = Math.min(limit, threads - offset);
      const buffer = this.createBuffer(16, new Uint32Array([threads, 1, 1, offset]));
      dimensions.push(buffer);
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [...buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
          { binding: 63, resource: { buffer } }],
      });
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(count / 64));
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
    try { await this.device.queue.onSubmittedWorkDone(); }
    finally { for (const buffer of dimensions) buffer.destroy(); }
  }
}
