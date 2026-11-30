#!/usr/bin/env python3
"""Return native Accelerate FFT output for PCM arrays supplied on stdin.

This is a macOS validation tool. It calls the installed operating system's DSP
library so the browser ABI implementation is compared with the real dependency.
"""
import ctypes
import argparse
import json
import sys


class SplitComplex(ctypes.Structure):
    _fields_ = [('realp', ctypes.POINTER(ctypes.c_float)),
                ('imagp', ctypes.POINTER(ctypes.c_float))]


class DlInfo(ctypes.Structure):
    _fields_ = [('name', ctypes.c_char_p), ('base', ctypes.c_void_p),
                ('symbol', ctypes.c_char_p), ('address', ctypes.c_void_p)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--generic-arm64', action='store_true')
    args = parser.parse_args()
    library = ctypes.CDLL('/System/Library/Frameworks/Accelerate.framework/Accelerate')
    if args.generic_arm64:
        system = ctypes.CDLL(None)
        system.dladdr.argtypes = [ctypes.c_void_p, ctypes.POINTER(DlInfo)]
        info = DlInfo()
        if not system.dladdr(ctypes.cast(library.vDSP_fft_zrip, ctypes.c_void_p), ctypes.byref(info)):
            raise RuntimeError('Cannot locate native Accelerate image')
        # Compare the interpreter against the same original library's generic
        # ARM64 path. M5's SME path has different floating-point rounding. Only
        # this validation subprocess's writable CPU-selection caches change;
        # no system file, code byte, FFT table, or other process is modified.
        if ctypes.c_uint32.from_address(info.base + 0xd6cc4).value != 0xb943ea60:
            raise RuntimeError('Unrecognized Accelerate CPU capability implementation')
        ctypes.c_int32.from_address(info.base + 0x37c293c8).value = 0
        ctypes.c_int32.from_address(info.base + 0x37c293e8).value = 0
    library.vDSP_create_fftsetup.argtypes = [ctypes.c_ulong, ctypes.c_int]
    library.vDSP_create_fftsetup.restype = ctypes.c_void_p
    library.vDSP_fft_zrip.argtypes = [ctypes.c_void_p, ctypes.POINTER(SplitComplex),
                                    ctypes.c_long, ctypes.c_ulong, ctypes.c_int]
    library.vDSP_destroy_fftsetup.argtypes = [ctypes.c_void_p]
    results = []
    for samples in json.load(sys.stdin):
        count = len(samples)
        exponent = count.bit_length() - 1
        if count != 1 << exponent or count < 2:
            raise ValueError('FFT input length must be a power of two')
        real = (ctypes.c_float * (count // 2))(*samples[::2])
        imag = (ctypes.c_float * (count // 2))(*samples[1::2])
        split = SplitComplex(real, imag)
        setup = library.vDSP_create_fftsetup(exponent, 0)
        if not setup:
            raise RuntimeError('Native FFT setup failed')
        try:
            library.vDSP_fft_zrip(setup, ctypes.byref(split), 1, exponent, 1)
            result = {'real': list(real), 'imag': list(imag)}
            library.vDSP_fft_zrip(setup, ctypes.byref(split), 1, exponent, -1)
            result['inverse'] = [sample for pair in zip(real, imag) for sample in pair]
            results.append(result)
        finally:
            library.vDSP_destroy_fftsetup(setup)
    json.dump(results, sys.stdout)


if __name__ == '__main__':
    main()
