import { rand_r } from './libc.js';
/** Traced CPU coordinate generation for verified Classic FlowFields. */
export function createDeltafields(runtime) {
  const rt = runtime, f32 = Math.fround, fma = rt.cpu.fma_f32;
  const pointer = address => rt.view.getBigUint64(rt.offset(address, 8), true) & 0x0000ffffffffffffn;
  const constant = address => rt.view.getFloat32(rt.offset(address, 4), true);
  const sphereScale = constant(0x101ab4858n), tripRadius = constant(0x101ab4824n), tripAngle = constant(0x101ab4828n);
  const flowerAngle = constant(0x101ab4830n);
  const dandelionRadius = constant(0x101ab4a68n), dandelionAngle = constant(0x101ab4a6cn);
  const dandelionFrequency = rt.view.getFloat64(rt.offset(0x101aa8108n, 8), true);
  const dandelionScale = rt.view.getFloat64(rt.offset(0x101ab4a70n, 8), true);
  // The original functions load their coefficients from these image pages.
  // Snapshot them once so evaluating a pixel does not perform guest lookups.
  const k = new Float32Array(rt.bytes.buffer, rt.bytes.byteOffset + rt.offset(0x101ab4000n, 4096), 1024).slice();
  const m = new Float32Array(rt.bytes.buffer, rt.bytes.byteOffset + rt.offset(0x101aac000n, 4096), 1024).slice();
  const cropScale = constant(0x101aa7ef4n);
  const polarMethods = new Set([0x100ce9df4n,0x100ce8bf0n,0x100ce8eecn,0x100cea0a0n,0x100ce9790n,
    0x100ce900cn,0x100ce91d0n,0x100ce93f8n,0x100ce9518n,0x100ce9670n,0x100ce9940n,
    0x100ce9a60n,0x100ce9b70n,0x100ce9c48n,0x100ce9f10n,0x100ced95cn,0x100cedad4n,
    0x100cedc14n,0x100cedd04n,0x100cede24n,0x100cedfb0n,0x100cee0f4n,0x100cee274n,0x100cee3ccn]);
  const randomMethods = new Set([0x100ce900cn,0x100ce91d0n,0x100cedad4n,0x100cede24n]);
  const timeval = rt.allocate(16);
  const seed = new DataView(new ArrayBuffer(4));
  const gettimeofday = [...rt.handlers.values()].findLast(entry => entry.symbol === '_gettimeofday')?.handler;
  const random = () => f32(rand_r(seed, 0));
  function apply(invoke, context, index) {
    if (invoke !== 0x100cf7dbcn && invoke !== 0x100cf8198n) return false;
    const object = pointer(context), table = pointer(object);
    const cartesian = invoke === 0x100cf8198n;
    const method = pointer(table + (cartesian ? 24n : 16n));
    if (cartesian ? method !== 0x100cef2f8n : !polarMethods.has(method)) return false;
    const source = rt.offset(context, 44), parameters = rt.offset(object + 0x50n, 16);
    const width = rt.view.getInt32(source + 16, true), height = rt.view.getInt32(source + 20, true);
    const stride = rt.view.getInt32(source + 24, true), rows = rt.view.getInt32(source + 40, true);
    const halfWidth = rt.view.getFloat32(source + 28, true), halfHeight = rt.view.getFloat32(source + 32, true);
    const step = rt.view.getFloat32(source + 36, true);
    const p0 = rt.view.getFloat32(parameters, true), p1 = rt.view.getFloat32(parameters + 4, true), p2 = rt.view.getFloat32(parameters + 8, true);
    const p3 = rt.view.getFloat32(parameters + 12, true);
    const output = rt.offset(pointer(context + 8n), stride * height);
    if (randomMethods.has(method)) {
      // Each original callback seeds its local rand_r state from tv_usec times
      // the dispatch index, then consumes it in row-major pixel order. Calling
      // the existing OS bridge preserves that stream, including index zero.
      if (!gettimeofday) throw new Error('Missing original gettimeofday bridge');
      const x0 = rt.cpu.get_x(0), x1 = rt.cpu.get_x(1);
      rt.cpu.set_x(0, timeval); rt.cpu.set_x(1, 0n); gettimeofday();
      rt.cpu.set_x(0, x0); rt.cpu.set_x(1, x1);
      seed.setUint32(0, Math.imul(rt.view.getUint32(rt.offset(timeval + 8n, 4), true), index), true);
    }
    // Preserve the native coefficients, rand_r call order, and vector/scalar
    // split, float rounding, and clamps, including the scalar tail's X/Y swap.
    for (let row = rows * index; row < Math.min(rows * (index + 1), height); row++) {
      const y = f32(f32(f32(row * 2) / f32(height)) - 1), yy = f32(y * y);
      let cartesianX = -1;
      for (let column = 0; column < width; column++) {
        if (cartesian) {
          // Boxilight 0x100cef2f8 converts X/Y to double, applies crossed
          // double-precision sine offsets, and returns doubles. The original
          // caller repeatedly adds the f32 X step; recomputing X from the
          // column would produce visibly different coordinates at large sizes.
          const px = cartesianX + Math.sin(y * 12) * .01;
          const py = y + Math.sin(cartesianX * 12) * .01;
          const target = output + row * stride + column * 8;
          rt.view.setFloat32(target, Math.max(0, Math.min(width - 1, halfWidth * px + halfWidth)), true);
          rt.view.setFloat32(target + 4, Math.max(0, Math.min(height - 1, halfHeight * py + halfHeight)), true);
          cartesianX = f32(cartesianX + step);
          continue;
        }
        const packet = column & ~3, lane = column & 3, vector = column < (width & ~3);
        let x = fma(step, f32(vector ? packet : column), -1);
        if (vector) {
          if (lane === 1) x = f32(x + step);
          else if (lane === 2) x = f32(f32(x + step) + step);
          else if (lane === 3) x = fma(step, 3, x);
        }
        const radius = f32(Math.sqrt(fma(x, x, yy))), angle = f32(Math.atan2(y, x));
        let mappedRadius, mappedAngle;
        switch (method) {
          case 0x100ce900cn: // ScatteredFlowOut
            mappedRadius = f32(radius * f32(f32(f32(random() * m[0xa24/4]) * 2**-31) + m[0xf38/4]));
            mappedAngle = f32(angle + k[0x834/4]);
            break;
          case 0x100ce91d0n: { // QuantumRipple
            mappedRadius = fma(radius, k[0x778/4], f32(f32(Math.sin(angle)) * f32(radius * p2)));
            const noise = f32(f32(p1 * random()) * 2**-31);
            const wave = f32(f32(f32(Math.sin(f32(radius * 7))) + 2) + f32(Math.sin(f32(angle * p0))));
            mappedAngle = fma(p2, f32(noise * wave), angle);
            break;
          }
          case 0x100ce93f8n: // SineMultiCirc
            mappedRadius = f32(radius * fma(f32(f32(Math.sin(f32(radius * p1))) + 1), m[0xa24/4], k[0x83c/4]));
            mappedAngle = f32(angle + p0);
            break;
          case 0x100ce9518n: // SimpleSineSphere
            mappedRadius = fma(f32(Math.sin(f32(radius * k[0x6b4/4]))), k[0x6e4/4], radius);
            mappedAngle = f32(angle + k[0x840/4]);
            break;
          case 0x100ce9670n: // Sunburnt
            mappedRadius = f32(radius * fma(f32(f32(f32(Math.cos(f32(angle * p0))) + 1) * .5), m[0xa2c/4], k[0x844/4]));
            mappedAngle = f32(angle + k[0x794/4]);
            break;
          case 0x100ce9940n: // Dreamscape
            mappedRadius = f32(radius * fma(f32(f32(Math.sin(f32(angle * p0))) + 1), p1, m[0xa28/4]));
            mappedAngle = f32(angle + k[0x848/4]);
            break;
          case 0x100ce9a60n: // GravityBall
            mappedRadius = f32(radius * fma(f32(f32(Math.log(f32(radius * 15))) + 1), m[0xa24/4], k[0x72c/4]));
            mappedAngle = angle;
            break;
          case 0x100ce9b70n: // HipNoTherapy
            mappedRadius = f32(radius * k[0x84c/4]);
            mappedAngle = f32(angle + k[0x850/4]);
            break;
          case 0x100ce9c48n: // RadialBreakaway
            mappedRadius = f32(radius * fma(f32(Math.atan(f32(k[0x7e0/4] - radius))), k[0x854/4], 1));
            mappedAngle = f32(angle + k[0x82c/4]);
            break;
          case 0x100ce9f10n: // TheMAW
            mappedRadius = f32(radius + k[0x85c/4]);
            mappedAngle = fma(f32(f32(radius + k[0x860/4]) * k[0x868/4]), f32(radius + k[0x864/4]), angle);
            break;
          case 0x100ced95cn: { // CropSpiral
            const scale = fma(f32(f32(Math.cos(p3)) * p2), k[0x128/4], k[0x8b4/4]);
            const shift = f32(f32(f32(Math.sin(p3)) * p2) * cropScale);
            const a = f32(f32(radius + angle) * p0), b = f32(f32(angle - radius) * p0);
            const perturb = f32(fma(f32(a - Math.trunc(a)), 2, -1) * p1);
            mappedRadius = f32(f32(f32(1 - p0) * scale) + fma(radius, f32(f32(p0 + 1) * scale), perturb));
            mappedAngle = f32(shift + fma(fma(f32(b - Math.trunc(b)), 2, -1), p1, angle));
            break;
          }
          case 0x100cedad4n: // PaintSpinner
            mappedRadius = f32(radius * f32(f32(f32(random() * k[0x80c/4]) * 2**-31) + m[0xf38/4]));
            mappedAngle = fma(f32(Math.sin(f32(f32(Math.cos(fma(angle, 60, 1))) * k[0x6a0/4]))), k[0x704/4], angle);
            break;
          case 0x100cedc14n: // RChaos2
            mappedRadius = f32(radius * k[0x8a8/4]);
            mappedAngle = fma(fma(f32(radius * 4), f32(1 - radius), -.5), m[0xa2c/4], angle);
            break;
          case 0x100cedd04n: // SmokingDandelion
            mappedRadius = fma(radius, k[0x8f4/4], f32(f32(Math.sin(f32(angle * 24))) * k[0x7b0/4]));
            mappedAngle = fma(f32(Math.sin(f32(radius * 24))), k[0x7b0/4], angle);
            break;
          case 0x100cede24n: { // BubbleTunnel
            mappedRadius = fma(f32(radius * -.03125), Math.max(0, Math.min(1, radius)), radius);
            const sine = f32(Math.sin(angle));
            const noise = f32(f32(f32(sine + sine) * random()) * 2**-31);
            mappedAngle = fma(f32(radius * .0625), noise, angle);
            break;
          }
          case 0x100cedfb0n: // WavyDiverge
            mappedRadius = f32(radius * k[0x8f8/4]);
            mappedAngle = fma(Math.abs(f32(Math.sin(f32(radius * p0)))), k[0x8fc/4], angle);
            break;
          case 0x100cee0f4n: { // Diamonds
            const rp = f32(radius * p0), ap = f32(angle * p0);
            mappedRadius = fma(f32(f32(f32(Math.sin(rp)) * k[0x8e8/4]) * f32(Math.cos(ap))), Math.max(0, Math.min(1, radius)), radius);
            mappedAngle = fma(f32(f32(Math.sin(ap)) * k[0x8e8/4]), f32(Math.cos(rp)), angle);
            break;
          }
          case 0x100cee274n: // DiamondTiled
            mappedRadius = fma(Math.max(0, Math.min(1, radius)), k[0x8e8/4], radius);
            mappedAngle = fma(f32(Math.sin(f32(f32(radius + angle) * p0))), k[0x8e8/4], angle);
            break;
          case 0x100cee3ccn: { // DualSpirals
            const sine = f32(Math.abs(f32(Math.sin(fma(radius, p0, angle)))) * m[0xa24/4]);
            mappedRadius = fma(-f32(sine + k[0x794/4]), Math.max(0, Math.min(1, radius)), radius);
            mappedAngle = f32(angle + sine);
            break;
          }
          case 0x100ce9df4n: // Sphere
            mappedRadius = f32(radius * fma(f32(radius - p2), sphereScale, 1));
            mappedAngle = fma(p0, f32(Math.sin(f32(radius * p1))), angle);
            break;
          case 0x100ce8bf0n: // TrippingHard
            mappedRadius = f32(radius * tripRadius);
            mappedAngle = f32(angle + tripAngle);
            break;
          case 0x100ce8eecn: // FlowerPower
            mappedRadius = fma(f32(Math.sin(fma(angle, p0, flowerAngle))), p1, radius);
            mappedAngle = fma(f32(Math.sin(f32(angle * p0))), p1, angle);
            break;
          case 0x100cea0a0n: // ThetaDivergence
            mappedRadius = Math.max(0, f32(radius - p2));
            mappedAngle = fma(f32(Math.sin(f32(radius * p0))), p1, angle);
            break;
          case 0x100ce9790n: { // DandelionPsyc: original mixes f32 and f64.
            const sine = f32(Math.sin(f32(angle * 19)));
            mappedRadius = f32(radius - f32(dandelionRadius * sine));
            mappedAngle = f32((Math.cos(radius * dandelionFrequency) + 1 + f32(dandelionAngle * sine)) * dandelionScale + angle);
            break;
          }
        }
        const sin = f32(Math.sin(mappedAngle)), cos = f32(Math.cos(mappedAngle));
        const px = vector ? f32(f32(f32(mappedRadius * cos) * halfWidth) + halfWidth) : fma(f32(mappedRadius * sin), halfWidth, halfWidth);
        const py = vector ? f32(f32(f32(mappedRadius * sin) * halfHeight) + halfHeight) : fma(f32(mappedRadius * cos), halfHeight, halfHeight);
        const target = output + row * stride + column * 8;
        rt.view.setFloat32(target, Math.max(0, Math.min(width - 1, px)), true);
        rt.view.setFloat32(target + 4, Math.max(0, Math.min(height - 1, py)), true);
      }
    }
    return true;
  }
  return { apply };
}
