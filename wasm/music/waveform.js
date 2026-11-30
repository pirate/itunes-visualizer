/** Execute traced Music WaveShape evaluators with native float math. */
export function createWaveforms(runtime) {
  const f32 = Math.fround;
  const rt = runtime;
  const lookup = symbol => {
    const entry = Array.from(rt.handlers.values()).findLast(entry => entry.symbol === symbol);
    if (!entry) throw new Error(`Missing original math import ${symbol}`);
    return entry.handler;
  };
  const sincos = lookup('___sincosf_stret');
  const pow = lookup('_powf');
  if (!rt.cpu.fma_f32) throw new Error('Critters requires the ARM interpreter float FMA helper');
  const constant = address => rt.view.getFloat32(rt.offset(address, 4), true);
  // Read Music's constants and quadrant table from its image. The older
  // G-Force Critters config uses .3 here; this Music executable uses .03.
  const sampleScale = constant(0x101ab4128n);
  const radiusScale = constant(0x101ab4120n);
  const radiusBase = constant(0x101aa7ef4n);
  const angleScale = constant(0x101ab4808n);
  const bandedOffset = constant(0x101aaca24n);
  const corridorScale = constant(0x101aa9420n);
  const multipliers = Array.from({ length: 12 }, (_, index) => [
    constant(0x101ab4f2cn + BigInt(index * 4)),
    constant(0x101ab4f5cn + BigInt(index * 4)),
  ]);
  const angles = new Map(), powers = new Map();
  const scalar = new DataView(new ArrayBuffer(4));
  const bits = value => { scalar.setFloat32(0, value, true); return scalar.getUint32(0, true); };
  const save = (cache, key, value) => {
    if (cache.size >= 4096) cache.delete(cache.keys().next().value);
    cache.set(key, value);
    return value;
  };
  const signedInteger = value => Number.isNaN(value) ? 0 : Math.min(2147483647, Math.max(-2147483648, Math.trunc(value)));
  const intensityFor = magnitude => {
    const powerInput = f32(Math.abs(magnitude) * 8), powerKey = bits(powerInput);
    let intensity = powers.get(powerKey);
    if (intensity === undefined) {
      rt.writeFloat(powerInput);
      rt.writeFloat(1.5, 1);
      pow();
      intensity = save(powers, powerKey, rt.readFloat(0));
    }
    return intensity;
  };

  function critters(context, point) {
    const target = rt.offset(point, 21), input = rt.offset(context, 20);
    const s = rt.view.getFloat32(target, true);
    const wave = rt.view.getUint32(target + 4, true);
    const index = Math.min(255, Math.max(0, signedInteger(f32(f32(s * sampleScale) * 255))));
    const samples = rt.view.getBigUint64(input, true);
    const magnitude = rt.view.getFloat32(rt.offset(samples + BigInt(index * 4), 4), true);
    const angle = f32(s * angleScale), angleKey = bits(angle);
    let pair = angles.get(angleKey);
    if (!pair) {
      rt.writeFloat(angle);
      sincos();
      pair = save(angles, angleKey, [rt.readFloat(0), rt.readFloat(1)]);
    }
    // The instructions at 0x100cf4b74 use one rounded FMADD, followed by
    // separate FMUL instructions. Keep those rounding boundaries unchanged.
    if (wave <= 11) {
      const radius = rt.cpu.fma_f32(magnitude, radiusScale, radiusBase);
      rt.view.setFloat32(target + 8, f32(f32(radius * pair[1]) * multipliers[wave][0]), true);
      rt.view.setFloat32(target + 12, f32(f32(radius * pair[0]) * multipliers[wave][1]), true);
    }
    rt.view.setFloat32(target + 16, 3, true);
    const intensity = intensityFor(rt.view.getFloat32(input + 16, true));
    // FCVTZS saturates to signed 32-bit; STUR B0 then keeps its low byte.
    // In particular, the original does not clamp intensity to 255.
    rt.view.setUint8(target + 20, signedInteger(f32(intensity * 255)) & 255);
  }

  function bigAndBanded(context, point) {
    const target = rt.offset(point, 21), input = rt.offset(context, 20);
    const s = rt.view.getFloat32(target, true), magnitude = rt.view.getFloat32(input + 16, true);
    rt.view.setFloat32(target + 8, rt.cpu.fma_f32(s, 2, -1), true);
    rt.view.setFloat32(target + 12, f32(magnitude * radiusBase), true);
    rt.view.setFloat32(target + 16, 2, true);
    // Music adds .05 after powf. Earlier G-Force Big_N_Banded configs omit it.
    const intensity = f32(intensityFor(magnitude) + bandedOffset);
    rt.view.setUint8(target + 20, signedInteger(f32(intensity * 255)) & 255);
  }

  function randomCorridor(functor, context, point) {
    const target = rt.offset(point, 21), input = rt.offset(context, 20), object = rt.offset(functor, 68);
    const wave = rt.view.getUint32(target + 4, true);
    if (wave > 1) return;
    // The original initializer still selects the angle using Darwin rand_r
    // and original sincosf. This evaluator only reads its stored rotation.
    const cosine = rt.view.getFloat32(object + 60, true), sine = rt.view.getFloat32(object + 64, true);
    const offset = rt.cpu.fma_f32(rt.view.getFloat32(input + 16, true), corridorScale, .25);
    const along = f32(f32(rt.view.getFloat32(target, true) - .5) * 2.5);
    const across = f32(offset * sine);
    rt.view.setFloat32(target + 8, rt.cpu.fma_f32(cosine, along, wave ? -across : across), true);
    rt.view.setFloat32(target + 12, rt.cpu.fma_f32(wave ? cosine : -cosine, offset, f32(along * sine)), true);
  }

  function install() {
    const entries = [
      ['CrittersWaveformFunctor', 0x10200d720n, 0x100cf4af4n, () => critters(rt.cpu.get_x(1), rt.cpu.get_x(2))],
      ['BigAndBandedWaveFormFunctor', 0x10200de58n, 0x100cf7800n, () => bigAndBanded(rt.cpu.get_x(1), rt.cpu.get_x(2))],
      ['RandomCorridorWaveFormFunctor', 0x10200deb0n, 0x100cf797cn, () => randomCorridor(rt.cpu.get_x(0), rt.cpu.get_x(1), rt.cpu.get_x(2))],
    ];
    for (const [name, slot, original] of entries) {
      if ((rt.view.getBigUint64(rt.offset(slot, 8), true) & 0x0000ffffffffffffn) !== original) {
        throw new Error(`Music ${name} vtable does not match the traced executable`);
      }
    }
    const addresses = entries.map(([name, slot, , handler]) => {
      const address = rt.bind(name, handler);
      rt.view.setBigUint64(rt.offset(slot, 8), address, true);
      return address;
    });
    return addresses[0];
  }
  return { critters, bigAndBanded, randomCorridor, install };
}
