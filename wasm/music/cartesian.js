/** Cartesian FlowField formulas traced from Music's concrete C++ functors. */
import { rand_r } from './libc.js';

export function createDeltafields(runtime) {
  const rt = runtime, f32 = Math.fround, fma = rt.cpu.fma_f32;
  const pointer = address => rt.view.getBigUint64(rt.offset(address, 8), true) & 0x0000ffffffffffffn;
  const constants = new Map();
  const c = address => {
    if (!constants.has(address)) constants.set(address, rt.view.getFloat32(rt.offset(address, 4), true));
    return constants.get(address);
  };
  const b = offset => c(0x101ab4000n + BigInt(offset));
  const sin = value => f32(Math.sin(value)), cos = value => f32(Math.cos(value)), tan = value => f32(Math.tan(value));
  const scratch = rt.allocate(16), seed = new DataView(new ArrayBuffer(4)), scalar = new DataView(new ArrayBuffer(4));
  const methods = new Set([
    0x100cef1c4n, 0x100cef2f8n, 0x100cef4a0n, 0x100cef578n, 0x100cef6d4n, 0x100cef80cn,
    0x100cef99cn, 0x100cefb34n, 0x100cefd04n, 0x100ceff14n, 0x100cf0098n, 0x100cf0244n,
    0x100cf0328n, 0x100cf0434n, 0x100cf05f4n, 0x100cf07f0n, 0x100cf095cn, 0x100cf0aacn,
    0x100cf0becn, 0x100cf0cecn, 0x100cf0e20n, 0x100cf0f58n, 0x100cf10c0n, 0x100cf121cn,
  ]);
  // Original SCVTF/FMULT/FMULT rounds the integer and both products to float.
  // Combining the scale with 2^-31 changes the low bits of noisy FlowFields.
  const random = scale => f32(f32(f32(rand_r(seed, 0)) * scale) * 2 ** -31);
  function storeRowBits(object, y) {
    scalar.setFloat32(0, y, true);
    const bits = scalar.getUint32(0, true), value = bits & 0x7fffffff, shift = -bits & 31;
    rt.view.setUint32(rt.offset(object + 8n, 4), (value >>> shift) | (value << ((32 - shift) & 31)), true);
  }
  function evaluate(method, object, p, x, y) {
    switch (method) {
      case 0x100cef1c4n: // Flee
        storeRowBits(object, y);
        return [f32(f32(x + random(p[1])) - p[0]), y];
      case 0x100cef2f8n: // Boxilight: the SIMD sine and offsets use doubles.
        return [x + Math.sin(y * 12) * .01, y + Math.sin(x * 12) * .01];
      case 0x100cef4a0n: // Contrail
        return [f32(x + p[1]), f32(y + p[0])];
      case 0x100cef578n: { // LinearSpread
        const scale = c(0x101aacf38n), noise = b(0x878), offset = b(0x87c);
        return [f32(fma(x, scale, random(noise)) + offset), f32(fma(y, scale, random(noise)) + offset)];
      }
      case 0x100cef6d4n: // OnceUponATime
        return [fma(f32(sin(f32(x * b(0x6a0))) * b(0x888)), cos(f32(y * b(0x6a0))), x), fma(f32(Math.pow(y, 3)), b(0x8f0), y)];
      case 0x100cef80cn: { // PhantomMist
        const px = fma(fma(y, y, b(0x90c)), b(0x910), x);
        const py = fma(f32(f32(x + 1) * b(0x910)), f32(x + c(0x101ab25fcn)), y);
        return [f32(f32(px + random(b(0x7b0))) + b(0x8b4)), f32(f32(py + random(b(0x7b0))) + b(0x794))];
      }
      case 0x100cef99cn: // SOLsBase
        return [f32(x * f32(f32(f32(y + 7) * b(0x914)) * .125)), fma(f32(y + b(0x76c)), b(0x6b0), y)];
      case 0x100cefb34n: { // SOLsWarp
        const px = fma(-Math.abs(y), p[1], fma(f32(Math.pow(Math.abs(f32(x + b(0x870))), b(0x7b0))), p[0], x));
        const py = fma(f32(x * y), p[2], y);
        return [f32(f32(px + random(b(0x794))) + b(0x918)), f32(f32(py + random(b(0x794))) + b(0x918))];
      }
      case 0x100cefd04n: { // DTChaos
        storeRowBits(object, y);
        const triangle = value => { let t = Math.abs(f32(f32(value * p[0]) * .5)); t = f32(f32(t - Math.floor(t)) * 2); return t > 1 ? f32(2 - t) : t; };
        const xx = fma(f32(-.06), triangle(x), f32(.995)), yy = fma(f32(-.06), triangle(y), f32(.995));
        return [fma(yy, x, f32(sin(f32(y * 13)) * b(0x7b0))), fma(xx, y, b(0x7b0))];
      }
      case 0x100ceff14n: { // TrafficFlow
        const sx = sin(f32(y * 8)), sy = cos(f32(x * 8));
        return [f32(fma(p[0], sx, x) - Math.abs(f32(sx * p[1]))), f32(fma(p[0], sy, y) - Math.abs(f32(sy * p[1])))];
      }
      case 0x100cf0098n: // DJKLemmingsWater
        return [fma(sin(f32(y * p[0])), b(0x6f4), x), fma(sin(f32(x * 14)), b(0x7b0), y)];
      case 0x100cf0244n: { // DirectedSpread
        const scale = f32(1 - p[2]);
        return [fma(x, p[2], f32(scale * p[0])), fma(y, p[2], f32(scale * p[1]))];
      }
      case 0x100cf0328n: // SixFeetUnder
        return [f32(tan(f32(x * b(0x128))) / b(0x128)), f32(tan(f32(y * b(0x128))) / b(0x128))];
      case 0x100cf0434n: // DrawnAndQuartered
        return [f32(f32(sin(x) + random(b(0x878))) + b(0x8b4)), f32(f32(sin(y) + random(b(0x878))) + b(0x8b4))];
      case 0x100cf05f4n: { // DTBoxes
        const base = f32(b(0x8ec) - p[1]);
        return [f32(x * fma(sin(f32(x * p[0])), p[1], base)), f32(y * fma(sin(f32(y * p[0])), p[1], base))];
      }
      case 0x100cf07f0n: // DTHorizon
        return [f32(x * p[0]), fma(f32(f32(y + p[1]) - 1), p[2], y)];
      case 0x100cf095cn: { // Eyes
        const px = f32(f32(f32(x + x) * y) * p[0]), py = fma(fma(y, y, -f32(x * x)), p[0], p[2]);
        const scale = f32(f32(random(2) - 1) * p[1]);
        return [fma(f32(px - x), scale, x), fma(f32(py - y), scale, y)];
      }
      case 0x100cf0aacn: { // FlaminIceCubes
        const sx = sin(f32(y * 8)), sy = cos(f32(x * 8));
        return [fma(f32(.005), fma(4, sx, -Math.abs(f32(sx * 1.5))), x), fma(f32(.005), fma(4, sy, -Math.abs(f32(sy * 1.5))), y)];
      }
      case 0x100cf0becn: // Fractalsweetness
        return [tan(f32(x + y)), sin(f32(y - x))];
      case 0x100cf0cecn: { // Freezymelt
        const scale = f32(random(-2.5) + 4);
        return [x, fma(fma(-scale, cos(f32(x * 8)), 3), b(0x794), y)];
      }
      case 0x100cf0e20n: // GaleForceWinds
        return [f32(f32(x + random(c(0x101aaca24n))) + b(0x834)), fma(f32(y + b(0x8c0)), b(0x8e4), f32(y + b(0x6b0)))];
      case 0x100cf0f58n: { // Gravity
        const px = f32(f32(x + random(b(0x7b0))) + b(0x8b4));
        const py = f32(f32(y - random(b(0x7b0))) + b(0x8b4));
        return [px, fma(f32(y + b(0x8c0)), b(0x8e4), py)];
      }
      case 0x100cf10c0n: // HS101Mess
        return [f32(fma(x, b(0x8b8), b(0x8b4)) + random(b(0x7b0))), f32(fma(y, b(0x8bc), b(0x8b4)) + random(b(0x7b0)))];
      case 0x100cf121cn: return [x, y]; // Nowhere
      default: throw new Error(`Unknown Cartesian FlowField 0x${method.toString(16)}`);
    }
  }
  function apply(invoke, context, index) {
    if (invoke !== 0x100cf8198n) return false;
    const object = pointer(context), method = pointer(pointer(object) + 24n);
    if (!methods.has(method)) return false;
    const source = rt.offset(context, 44), parameters = rt.offset(object + 0x50n, 16);
    const width = rt.view.getInt32(source + 16, true), height = rt.view.getInt32(source + 20, true);
    const stride = rt.view.getInt32(source + 24, true), rows = rt.view.getInt32(source + 40, true);
    const halfWidth = rt.view.getFloat32(source + 28, true), halfHeight = rt.view.getFloat32(source + 32, true);
    const step = rt.view.getFloat32(source + 36, true), p = Array.from({ length: 4 }, (_, i) => rt.view.getFloat32(parameters + i * 4, true));
    const output = rt.offset(pointer(context + 8n), stride * height);
    // Preserve the native callback's clock-derived local RNG seed and serial
    // row order. A new seed is created for each dispatch_apply chunk.
    const handler = Array.from(rt.handlers.values()).findLast(entry => entry.symbol === '_gettimeofday').handler;
    const x0 = rt.cpu.get_x(0), x1 = rt.cpu.get_x(1);
    rt.cpu.set_x(0, scratch); rt.cpu.set_x(1, 0n); handler();
    rt.cpu.set_x(0, x0); rt.cpu.set_x(1, x1);
    seed.setUint32(0, Math.imul(rt.view.getUint32(rt.offset(scratch + 8n, 4), true), index), true);
    for (let row = rows * index; row < Math.min(rows * (index + 1), height); row++) {
      const y = f32(f32(f32(row * 2) / f32(height)) - 1);
      let x = -1;
      for (let column = 0; column < width; column++) {
        const [px, py] = evaluate(method, object, p, x, y), target = output + row * stride + column * 8;
        rt.view.setFloat32(target, Math.max(0, Math.min(width - 1, halfWidth * px + halfWidth)), true);
        rt.view.setFloat32(target + 4, Math.max(0, Math.min(height - 1, halfHeight * py + halfHeight)), true);
        x = f32(x + step);
      }
    }
    return true;
  }
  return { apply, evaluate, methods, seed };
}
