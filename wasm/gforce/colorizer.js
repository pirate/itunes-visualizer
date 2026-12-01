import { bindFunction } from './runtime.js';
import { translateShader } from './webgl.js';

/** Check the original GLSL program before exposing its renderer capability. */
export async function installColorizer(rt, renderer, filesystem) {
  const gl = renderer.gl, statistics = {supported: false, calls: 0};
  const shaders = [], program = gl.createProgram();
  const read = name => new TextDecoder().decode(filesystem.node(`/gforce/Resources/Shaders/${name}`).data);
  try {
    if (gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) < 2) return statistics;
    for (const fragment of [false, true]) {
      const name = `G-Force Colorizer.${fragment ? 'pixel' : 'vertex'}.glsl`;
      const source = '#define USE_VERTEX_COLOR 0\n#define USE_LIGHTING 0\n#define USE_TEX_MATRIX 0\n#define USE_FOG 0\n'
        + (fragment ? '#define USE_TEX 0\n' : '') + read(name).replace(/#include "([^"]+)"/g, (_, include) => read(include));
      const shader = gl.createShader(fragment ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER); shaders.push(shader);
      gl.shaderSource(shader, translateShader(source, fragment)); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return statistics;
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return statistics;
    statistics.supported = true;
  } finally { gl.deleteProgram(program); for (const shader of shaders) gl.deleteShader(shader); }

  const entry = 0x10015eff4n, size = 0x15f508 - 0x15eff4;
  const offset = rt.offset(entry, size), original = rt.bytes.slice(offset, offset + size);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', original));
  const hash = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
  if (hash !== '522cc5235a433909efc656020907b9c9b09589e2d3384bcaa3e8f7c4a2df7b9f') throw new Error('G-Force capability detection does not match the verified 5.9.8 code');
  const fallback = bindFunction(rt, entry, new DataView(original.buffer).getUint32(0, true), async () => {
    const object = rt.cpu.get_x(0);
    const result = await rt.callNestedAsync(fallback, [object]);
    const flags = rt.offset(object + 0x184n, 4), current = rt.view.getUint32(flags, true);
    // The original detector derives bit0x80 only from ARB_fragment_program,
    // but its colorizer at0x152700 loads these GLSL files and uses no assembly
    // program API. Map this capability to the program that actually compiled
    // on this context, leaving extension strings and other native flags intact.
    // The later original ForceCPUColorization preference still chooses CPU.
    if ((current & 0x100) && !gl.isContextLost()) rt.view.setUint32(flags, current | 0x80, true);
    statistics.calls++;
    return result;
  });
  return statistics;
}
