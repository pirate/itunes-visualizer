import { bindFunction } from './runtime.js';

/** Choose the original Moderate setting only when G-Force needs a default. */
export function installGraphicsQualityDefault(rt) {
  const address = 0x10016f3dcn, offset = rt.offset(address, 8);
  if (rt.view.getUint32(offset, true) !== 0x52800060 || rt.view.getUint32(offset + 4, true) !== 0xd65f03c0) {
    throw new Error('G-Force default quality does not match the verified 5.9.8 code');
  }
  // This original virtual getter returns Best (3). Its preference initializer
  // at0x170974 calls it only when no valid Graphics.Quality preference exists;
  // saved selections bypass it. Moderate (2) uses the original50% feedback
  // dimensions above5,184,000 pixels while retaining the full-resolution UI.
  // Keep the native preference parser, change notifications, settings menu and
  // persistence in charge instead of overwriting a user's saved quality value.
  bindFunction(rt, address, 0x52800060, () => 2);
}
