//! Bulk execution of the native-compared G-Force 5.9.8 pixel remapper.
//! The JS entry guard verifies the original code and descriptor ABI; this
//! export operates on the same RAM, avoiding copies and per-pixel CPU dispatch.

use super::machine;
use kido_arm64_core::{Cpu, exec_fp::{fp_result_f32, fp_madd_f32}};

// WASM leaves NaN signs/payloads host-dependent. Reuse the interpreter's ARM
// rules at each arithmetic operation, before any later explicit sign change.
#[inline(always)]
fn result(cpu: &mut Cpu, value: f32, a: f32, b: f32) -> f32 {
    if value.is_nan() { f32::from_bits(fp_result_f32(cpu, value.to_bits(), &[a.to_bits(), b.to_bits()])) } else { value }
}
#[inline(always)]
fn add(cpu: &mut Cpu, a: f32, b: f32) -> f32 { result(cpu, a + b, a, b) }
#[inline(always)]
fn mul(cpu: &mut Cpu, a: f32, b: f32) -> f32 { result(cpu, a * b, a, b) }
#[inline(always)]
fn div(cpu: &mut Cpu, a: f32, b: f32) -> f32 { result(cpu, a / b, a, b) }
#[inline(always)]
fn fma(cpu: &mut Cpu, a: f32, b: f32, c: f32) -> f32 {
    let value = a.mul_add(b, c);
    if value.is_nan() { f32::from_bits(fp_madd_f32(cpu, a, b, c)) } else { value }
}


#[inline(always)]
unsafe fn coordinate<const FORMAT: usize, const MORPH: bool>(p: *const u8) -> i32 {
    if FORMAT == 4 { i16::from_le(p.cast::<i16>().read_unaligned()) as i32 }
    else { i32::from_le(p.cast::<i32>().read_unaligned()) >> if MORPH { 12 } else { 8 } }
}

unsafe fn remap<const FORMAT: usize, const MORPH: bool>(
    ram: *mut u8, source: usize, source_stride: usize, source_width: i32, source_height: i32,
    target: usize, target_stride: usize, width: usize, first: usize, last: usize,
    mut field: usize, mut previous: usize, weight: i32,
) {
    let fraction_bits = if FORMAT == 4 { 4 } else { 8 };
    let unit = 1i32 << fraction_bits;
    let coordinate_bits = if MORPH { 16 } else { fraction_bits };
    let fraction_shift = coordinate_bits - fraction_bits;
    let border = if MORPH { if FORMAT == 4 { 0x11000 } else { 0x10100 } } else { unit + 1 };
    let limit_x = (source_width << coordinate_bits) - border;
    let limit_y = (source_height << coordinate_bits) - border;
    let divisor = unit * unit;
    let other_weight = 4096 - weight;
    let columns = width & !3;
    for row in first..last {
        let destination = target + row * target_stride;
        for column in 0..columns {
            let mut x = coordinate::<FORMAT, MORPH>(ram.add(field));
            let mut y = coordinate::<FORMAT, MORPH>(ram.add(field + if FORMAT == 4 { 2 } else { 3 }));
            if MORPH {
                // ARM MADD wraps at 32 bits. Q8 morph coordinates also discard
                // four fraction bits before multiplication, not afterwards.
                x = x.wrapping_mul(weight).wrapping_add(coordinate::<FORMAT, MORPH>(ram.add(previous)).wrapping_mul(other_weight));
                y = y.wrapping_mul(weight).wrapping_add(coordinate::<FORMAT, MORPH>(ram.add(previous + if FORMAT == 4 { 2 } else { 3 })).wrapping_mul(other_weight));
                previous += FORMAT;
            }
            field += FORMAT;
            // This signed test is the original bounds check. Every surviving
            // coordinate has a complete 2×2 source neighborhood; the exported
            // wrapper validates the entire backing allocation before entering.
            if (x | y | limit_x.wrapping_sub(x) | limit_y.wrapping_sub(y)) < 1 {
                *ram.add(destination + column) = 0;
                continue;
            }
            let fx = (x >> fraction_shift) & (unit - 1);
            let fy = (y >> fraction_shift) & (unit - 1);
            let pixel = source + (y >> coordinate_bits) as usize * source_stride + (x >> coordinate_bits) as usize;
            // Adjacent samples share one unaligned load. This halves the WASM
            // memory loads without reading outside the checked 2×2 rectangle.
            let upper = u16::from_le(ram.add(pixel).cast::<u16>().read_unaligned()) as i32;
            let lower = u16::from_le(ram.add(pixel + source_stride).cast::<u16>().read_unaligned()) as i32;
            let a = upper & 255;
            let b = lower & 255;
            // Factor the integer interpolation to halve the multiplications.
            // Its largest value is 255*256*256, so distributivity here neither
            // overflows nor changes rounding: the only shift is at the end.
            let top = (a << fraction_bits) + fx * ((upper >> 8) - a);
            let bottom = (b << fraction_bits) + fx * ((lower >> 8) - b);
            let sum = (top << fraction_bits) + fy * (bottom - top);
            *ram.add(destination + column) = ((sum.max(divisor) - divisor) >> (fraction_bits * 2)) as u8;
        }
        // Native groups contain four pixels; trailing columns are cleared.
        std::ptr::write_bytes(ram.add(destination + columns), 0, width - columns);
    }
}

#[no_mangle]
pub extern "C" fn gforce_remap(
    source: u32, source_stride: u32, source_width: u32, source_height: u32,
    target: u32, target_stride: u32, width: u32, first: u32, last: u32,
    field: u32, format: u32, previous: u32, morph: u32, weight: i32,
) -> u32 {
    let mut state = machine().lock().unwrap();
    let bytes = &mut state.memory.bytes;
    let valid = |start: u32, length: u64| u64::from(start) + length <= bytes.len() as u64;
    if !matches!(format, 4 | 6) || width > 16384 || !(2..=16384).contains(&source_width)
        || !(2..=16384).contains(&source_height) || source_stride < source_width || target_stride < width
        || last < first || !valid(source, u64::from(source_stride) * u64::from(source_height))
        || !valid(target, u64::from(target_stride) * u64::from(last))
        || !valid(field, u64::from(width & !3) * u64::from(last - first) * u64::from(format) + 8)
        || (morph != 0 && (!(0..=4096).contains(&weight)
            || !valid(previous, u64::from(width & !3) * u64::from(last - first) * u64::from(format) + 8))) { return 0; }
    // Four specialized loops keep format/morph decisions out of each pixel.
    // Pointers remain inside the allocation validated above, and no operation
    // grows WASM memory or calls back into JS while the mutable RAM is borrowed.
    macro_rules! run { ($format:literal, $morph:literal) => {
        unsafe { remap::<$format, $morph>(bytes.as_mut_ptr(), source as usize, source_stride as usize,
            source_width as i32, source_height as i32, target as usize, target_stride as usize,
            width as usize, first as usize, last as usize, field as usize, previous as usize, weight); }
    }; }
    match (format, morph != 0) { (4, false) => run!(4, false), (4, true) => run!(4, true),
        (6, false) => run!(6, false), (6, true) => run!(6, true), _ => unreachable!() }
    1
}

/// Original matrix arithmetic, after its original planner has resolved
/// allocation, broadcasting and aliases. Each scale branch has a different
/// FMA order: evaluating both deferred transforms first changes output bits.
#[no_mangle]
pub extern "C" fn gforce_matrix_binary(
    operation: u32, output: u32, output_stride: i32, width: i32, height: i32,
    left: u32, left_x: i32, left_y: i32, right: u32, right_x: i32, right_y: i32,
    scaled: u32, left_scale: f32, left_bias: f32, right_scale: f32, right_bias: f32,
) -> u32 {
    let mut state = machine().lock().unwrap();
    let super::Machine { cpu, memory, .. } = &mut *state;
    let bytes = &mut memory.bytes;
    if width <= 0 || height <= 0 { return 1; }
    if width > 16384 || height > 16384 || scaled > 3 || operation > 2 { return 0; }
    let valid = |base: u32, x: i32, y: i32| {
        let dx = i64::from(width - 1) * i64::from(x);
        let dy = i64::from(height - 1) * i64::from(y);
        let start = i64::from(base) + dx.min(0) + dy.min(0);
        let end = i64::from(base) + dx.max(0) + dy.max(0) + 4;
        start >= 0 && end <= bytes.len() as i64
    };
    if !valid(output, 4, output_stride) || !valid(left, left_x, left_y) || !valid(right, right_x, right_y) { return 0; }
    let ram = bytes.as_mut_ptr();
    let combined_bias = if operation == 0 && scaled == 3 { add(cpu, right_bias, left_bias) } else { 0.0 };
    // No callbacks or allocations occur while borrowing RAM. Keep row order
    // and unaligned accesses exactly as the native loop for in-place matrices.
    macro_rules! run { ($operation:expr) => {
        for row in 0..height { for column in 0..width {
            let a = i64::from(left) + i64::from(row) * i64::from(left_y) + i64::from(column) * i64::from(left_x);
            let b = i64::from(right) + i64::from(row) * i64::from(right_y) + i64::from(column) * i64::from(right_x);
            let out = i64::from(output) + i64::from(row) * i64::from(output_stride) + i64::from(column) * 4;
            unsafe {
                let av = ram.add(a as usize).cast::<f32>().read_unaligned();
                let bv = ram.add(b as usize).cast::<f32>().read_unaligned();
                let result: f32 = $operation(av, bv);
                ram.add(out as usize).cast::<f32>().write_unaligned(result);
            }
        } }
    }; }
    // Multiplication/division scale both inputs independently, while addition
    // deliberately combines biases inside its second FMA. Dispatch outside
    // the pixel loop so every iteration retains only its actual arithmetic.
    if operation == 0 { match scaled {
        0 => run!(|a: f32, b: f32| add(cpu, b, a)),
        1 => run!(|a: f32, b: f32| { let a = fma(cpu, a, left_scale, left_bias); add(cpu, a, b) }),
        2 => run!(|a: f32, b: f32| { let c = add(cpu, a, right_bias); fma(cpu, b, right_scale, c) }),
        3 => run!(|a: f32, b: f32| { let c = fma(cpu, a, left_scale, combined_bias); fma(cpu, b, right_scale, c) }),
        _ => unreachable!(),
    } } else if operation == 1 { match scaled {
        0 => run!(|a: f32, b: f32| mul(cpu, b, a)),
        1 => run!(|a: f32, b: f32| { let a = fma(cpu, a, left_scale, left_bias); mul(cpu, a, b) }),
        2 => run!(|a: f32, b: f32| { let b = fma(cpu, b, right_scale, right_bias); mul(cpu, b, a) }),
        3 => run!(|a: f32, b: f32| { let a = fma(cpu, a, left_scale, left_bias); let b = fma(cpu, b, right_scale, right_bias); mul(cpu, b, a) }),
        _ => unreachable!(),
    } } else { match scaled {
        0 => run!(|a: f32, b: f32| div(cpu, a, b)),
        1 => run!(|a: f32, b: f32| { let a = fma(cpu, a, left_scale, left_bias); div(cpu, a, b) }),
        2 => run!(|a: f32, b: f32| { let b = fma(cpu, b, right_scale, right_bias); div(cpu, a, b) }),
        3 => run!(|a: f32, b: f32| { let a = fma(cpu, a, left_scale, left_bias); let b = fma(cpu, b, right_scale, right_bias); div(cpu, a, b) }),
        _ => unreachable!(),
    } }
    1
}

/// Pack one original FlowField row after expression evaluation. Trigonometric
/// results are supplied from the unchanged Darwin sincosf implementation.
#[no_mangle]
pub extern "C" fn gforce_field_row(
    output: u32, width: u32, row: u32, format: u32,
    x: u32, x_step: i32, y: u32, y_step: i32, z: u32, z_step: i32,
    trig: u32, polar: u32, blend: u32, previous: u32, previous_format: u32,
    extent: f32, scale: f32, row_position: f32, y_extent: f32, x_extent: f32,
) -> u32 {
    let mut state = machine().lock().unwrap();
    let super::Machine { cpu, memory, .. } = &mut *state;
    let bytes = &mut memory.bytes;
    if width > 16384 || !matches!(format, 4 | 6) || (blend != 0 && !matches!(previous_format, 4 | 6)) { return 0; }
    let columns = width & !3;
    if columns == 0 { return 1; }
    let valid = |base: u32, step: i32, size: u32| {
        let delta = i64::from(columns.saturating_sub(1)) * i64::from(step);
        i64::from(base) + delta.min(0) >= 0 && i64::from(base) + delta.max(0) + i64::from(size) <= bytes.len() as i64
    };
    if !valid(output, format as i32, format + 2) || !valid(x, x_step, 4) || !valid(y, y_step, 4)
        || (blend != 0 && (!valid(z, z_step, 4) || !valid(previous, previous_format as i32, previous_format + 1)))
        || (polar != 0 && !valid(trig, 8, 8)) { return 0; }
    let ram = bytes.as_mut_ptr();
    let upper = if format == 4 { 0x7fe00 } else { 0x7ffe00 };
    let lower = -upper;
    let reciprocal_x = div(cpu, 1.0, x_extent);
    let x_factor = mul(cpu, 256.0, reciprocal_x);
    let y_factor = div(cpu, 1.0, y_extent);
    unsafe {
        for column in 0..columns {
            let read = |base: u32, step: i32| ram.offset((i64::from(base) + i64::from(column) * i64::from(step)) as isize).cast::<f32>().read_unaligned();
            let weight = if blend != 0 { mul(cpu, read(z, z_step), 128.0) as i32 } else { 128 };
            let (mut px, mut py) = (0i32, 0i32);
            if weight > 0 {
                let (mut a, mut b) = (read(x, x_step), read(y, y_step));
                if polar != 0 {
                    let t = ram.add((trig + column * 8) as usize).cast::<f32>();
                    b = mul(cpu, t.read_unaligned(), a);
                    a = mul(cpu, t.add(1).read_unaligned(), a);
                }
                // Preserve instruction ordering: X combines its half-pixel
                // center in FNMSUB, while Y rounds two separate products.
                let half_extent = mul(cpu, extent, 0.5);
                let center = mul(cpu, half_extent, ((column * 2 + 1) as i32 - width as i32) as f32);
                let dx = fma(cpu, a, scale, -center);
                let dx = mul(cpu, dx, x_factor) as i32;
                let dy = fma(cpu, -b, scale, row_position);
                let dy = mul(cpu, dy, 256.0);
                let dy = mul(cpu, dy, y_factor) as i32;
                px = ((column as i32).wrapping_mul(256)).wrapping_add(dx).clamp(lower, upper);
                py = ((row as i32).wrapping_mul(256)).wrapping_add(dy).clamp(lower, upper);
            }
            if weight < 128 {
                let p = ram.add((previous + column * previous_format) as usize);
                let (old_x, old_y) = if previous_format == 4 {
                    ((p.cast::<i16>().read_unaligned() as i32) << 4, (p.add(2).cast::<i16>().read_unaligned() as i32) << 4)
                } else { (p.cast::<i32>().read_unaligned() >> 8, p.add(3).cast::<i32>().read_unaligned() >> 8) };
                if weight <= 0 { px = old_x; py = old_y; }
                else {
                    px = px.wrapping_mul(weight).wrapping_add(old_x.wrapping_mul(128 - weight)) >> 7;
                    py = py.wrapping_mul(weight).wrapping_add(old_y.wrapping_mul(128 - weight)) >> 7;
                }
            }
            let p = ram.add((output + column * format) as usize);
            if format == 6 {
                // Original stores overlap by one byte, with the first store
                // beginning one byte into the packed row. Retain padding too.
                p.add(1).cast::<i32>().write_unaligned(px);
                p.add(4).cast::<i32>().write_unaligned(py);
            } else {
                p.cast::<i16>().write_unaligned((px >> 4) as i16);
                p.add(2).cast::<i16>().write_unaligned((py >> 4) as i16);
            }
        }
    }
    1
}
