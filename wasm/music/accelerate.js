/** Accelerate's real, split-complex FFT ABI used by the original Music code. */
export function installAccelerate(runtime) {
  const setups = new Map();
  const x = index => runtime.cpu.get_x(index);
  runtime.bind('_vDSP_create_fftsetup', () => {
    const exponent = Number(x(0));
    if (x(1) !== 0n || exponent < 1 || exponent > 20) {
      throw new Error(`Unsupported vDSP FFT setup: exponent ${exponent}, radix ${x(1)}`);
    }
    const pointer = runtime.allocate(16);
    setups.set(pointer, exponent);
    return pointer;
  });
  runtime.bind('_vDSP_destroy_fftsetup', () => {
    if (!setups.delete(x(0))) throw new Error('Unknown vDSP FFT setup');
  });
  runtime.bind('_vDSP_fft_zrip', () => {
    const exponent = Number(x(3));
    const maximumExponent = setups.get(x(0));
    if (!maximumExponent || exponent < 1 || exponent > maximumExponent) {
      throw new Error('vDSP FFT size exceeds its setup');
    }
    const stride = Number(BigInt.asIntN(64, x(2)));
    const direction = Number(BigInt.asIntN(32, x(4)));
    if (!Number.isSafeInteger(stride) || stride < 1 || ![1, -1].includes(direction)) {
      throw new Error('Unsupported vDSP FFT stride or direction');
    }
    const split = runtime.offset(x(1), 16);
    const realPointer = runtime.view.getBigUint64(split, true);
    const imagPointer = runtime.view.getBigUint64(split + 8, true);
    const count = 2 ** exponent;
    const half = count / 2;
    const realOffset = runtime.offset(realPointer, ((half - 1) * stride + 1) * 4);
    const imagOffset = runtime.offset(imagPointer, ((half - 1) * stride + 1) * 4);
    const real = new Float64Array(count);
    const imag = new Float64Array(count);
    const read = (offset, index) => runtime.view.getFloat32(offset + index * stride * 4, true);

    // vDSP packs real input's even and odd samples into separate arrays. Its
    // frequency representation instead packs DC and Nyquist in element zero.
    // Retain these ABI conventions: the original Music instructions depend on
    // both the packing and the real forward transform's factor of two.
    if (direction === 1) {
      for (let index = 0; index < half; index++) {
        real[index * 2] = read(realOffset, index);
        real[index * 2 + 1] = read(imagOffset, index);
      }
    } else {
      real[0] = read(realOffset, 0);
      real[half] = read(imagOffset, 0);
      for (let index = 1; index < half; index++) {
        real[index] = real[count - index] = read(realOffset, index);
        imag[index] = read(imagOffset, index);
        imag[count - index] = -imag[index];
      }
    }
    for (let index = 1, reversed = 0; index < count; index++) {
      let bit = count >> 1;
      for (; reversed & bit; bit >>= 1) reversed ^= bit;
      reversed ^= bit;
      if (index < reversed) {
        [real[index], real[reversed]] = [real[reversed], real[index]];
        [imag[index], imag[reversed]] = [imag[reversed], imag[index]];
      }
    }
    for (let length = 2; length <= count; length *= 2) {
      const middle = length / 2;
      for (let offset = 0; offset < count; offset += length) {
        for (let index = 0; index < middle; index++) {
          const angle = -direction * 2 * Math.PI * index / length;
          const cosine = Math.cos(angle), sine = Math.sin(angle);
          const left = offset + index, right = left + middle;
          const re = real[right] * cosine - imag[right] * sine;
          const im = real[right] * sine + imag[right] * cosine;
          real[right] = real[left] - re;
          imag[right] = imag[left] - im;
          real[left] += re;
          imag[left] += im;
        }
      }
    }
    const write = (offset, index, value) => runtime.view.setFloat32(offset + index * stride * 4, value, true);
    if (direction === 1) {
      write(realOffset, 0, 2 * real[0]);
      write(imagOffset, 0, 2 * real[half]);
      for (let index = 1; index < half; index++) {
        write(realOffset, index, 2 * real[index]);
        write(imagOffset, index, 2 * imag[index]);
      }
    } else {
      // Accelerate does not normalize its inverse. Forward followed by inverse
      // yields 2*N times the input, including its packed real representation.
      for (let index = 0; index < half; index++) {
        write(realOffset, index, real[index * 2]);
        write(imagOffset, index, real[index * 2 + 1]);
      }
    }
  });
}
