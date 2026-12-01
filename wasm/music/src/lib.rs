//! Flat-memory ARM64 execution for unchanged functions extracted from Music.app.
//!
//! This is an instruction runner, not a macOS environment. The caller loads Mach-O
//! segments, resolves imports, and supplies the original function's ABI/state.
use kido_arm64_core::{Cpu, CpuSnapshot, ExitReason, GicV2, SystemBus};
use std::sync::{Mutex, OnceLock};
use std::collections::BTreeMap;
mod gforce;

const BASE: u64 = 0x1_0000_0000;
struct Segment { base: u64, bytes: Vec<u8> }
struct Memory { bytes: Vec<u8>, segments: Vec<Segment>, gic: GicV2, fault: u64, faulted: bool }
impl Memory {
    fn segment(&mut self, address: u64, size: usize) -> Option<&mut [u8]> {
        let index = self.segments.partition_point(|segment| segment.base <= address).checked_sub(1)?;
        let segment = &mut self.segments[index];
        let offset = usize::try_from(address.checked_sub(segment.base)?).ok()?;
        segment.bytes.get_mut(offset..offset.checked_add(size)?)
    }
}
impl SystemBus for Memory {
    fn ram_base(&self) -> u64 { BASE }
    fn ram(&self) -> &[u8] { &self.bytes }
    fn ram_mut(&mut self) -> &mut [u8] { &mut self.bytes }
    fn gic(&self) -> &GicV2 { &self.gic }
    fn gic_mut(&mut self) -> &mut GicV2 { &mut self.gic }
    // Unmapped accesses indicate a missing dependency or incorrect state. Keep
    // the address and stop execution instead of manufacturing an operating system.
    fn mmio_read(&mut self, address: u64, size: usize) -> u64 {
        if size <= 8 {
            if let Some(bytes) = self.segment(address, size) {
                let mut value = [0; 8];
                value[..size].copy_from_slice(bytes);
                return u64::from_le_bytes(value);
            }
        }
        self.fault = address; self.faulted = true; 0
    }
    fn mmio_write(&mut self, address: u64, size: usize, value: u64) {
        if size <= 8 {
            if let Some(bytes) = self.segment(address, size) {
                bytes.copy_from_slice(&value.to_le_bytes()[..size]);
                return;
            }
        }
        self.fault = address; self.faulted = true;
    }
}
struct ThreadSnapshot { cpu: CpuSnapshot, saved: Vec<CpuSnapshot> }
struct Machine { cpu: Cpu, memory: Memory, saved: Vec<CpuSnapshot>, slots: BTreeMap<u32, ThreadSnapshot> }
static MACHINE: OnceLock<Mutex<Machine>> = OnceLock::new();
fn machine() -> &'static Mutex<Machine> { MACHINE.get().expect("call init first") }

#[no_mangle]
pub extern "C" fn init(bytes: u32) -> u32 {
    // A stable allocation allows JS to copy the locally extracted image directly
    // into WASM memory; it is never resized while CPU pointers reference it.
    if bytes == 0 || bytes > 256 * 1024 * 1024 { return 0; }
    let value = Machine { cpu: Cpu::new(), saved: Vec::new(), slots: BTreeMap::new(), memory: Memory { bytes: vec![0; bytes as usize], segments: Vec::new(), gic: GicV2::new(), fault: 0, faulted: false } };
    if MACHINE.set(Mutex::new(value)).is_err() { return 0; }
    1
}
#[no_mangle]
pub extern "C" fn memory_ptr() -> *mut u8 { machine().lock().unwrap().memory.bytes.as_mut_ptr() }
#[no_mangle]
pub extern "C" fn memory_len() -> u32 { machine().lock().unwrap().memory.bytes.len() as u32 }

/// Map an original shared-cache segment at its actual guest virtual address.
/// Returning its WASM memory pointer lets the loader copy unchanged bytes.
/// Sparse mapping preserves ADRP-relative code and captured data pointers instead
/// of rewriting either when an OS library lies outside the main image's RAM.
#[no_mangle]
pub extern "C" fn map_segment(base: u64, size: u32) -> *mut u8 {
    let mut state = machine().lock().unwrap();
    let memory = &mut state.memory;
    let Some(end) = base.checked_add(size as u64) else { return std::ptr::null_mut(); };
    let overlaps_ram = base < BASE + memory.bytes.len() as u64 && end > BASE;
    let overlaps_segment = memory.segments.iter().any(|segment| base < segment.base + segment.bytes.len() as u64 && end > segment.base);
    let total = memory.segments.iter().map(|segment| segment.bytes.len()).sum::<usize>();
    if size == 0 || overlaps_ram || overlaps_segment || total + size as usize > 256 * 1024 * 1024 { return std::ptr::null_mut(); }
    let mut segment = Segment { base, bytes: vec![0; size as usize] };
    let pointer = segment.bytes.as_mut_ptr();
    memory.segments.push(segment);
    memory.segments.sort_by_key(|segment| segment.base);
    pointer
}

#[no_mangle]
pub extern "C" fn reset(pc: u64, stack: u64, return_address: u64) {
    let mut state = machine().lock().unwrap();
    // Clear architectural state while retaining the allocated translation cache.
    // Native math is called hundreds of times per audio block; rebuilding a
    // 2048-entry TLB on each call spends more time allocating than executing.
    state.cpu.reset_boot(pc, 0);
    state.cpu.unknown_sysregs.clear();
    state.cpu.undef_log.clear();
    state.cpu.stop_on_undef = true;
    state.cpu.write_sp(stack);
    state.cpu.x[30] = return_address;
    state.memory.fault = 0;
    state.memory.faulted = false;
}
/// Preserve all architectural state while an OS API calls an original block.
/// Nested calls use their own stack below the caller's current SP; restoring
/// registers alone would not protect the original suspended stack frame.
#[no_mangle]
pub extern "C" fn save_cpu() -> u32 {
    let mut state = machine().lock().unwrap();
    if state.saved.len() >= 64 { return 0; }
    let snapshot = state.cpu.snapshot();
    state.saved.push(snapshot);
    state.saved.len() as u32
}
#[no_mangle]
pub extern "C" fn restore_cpu() -> u32 {
    let mut state = machine().lock().unwrap();
    if let Some(snapshot) = state.saved.pop() {
        state.cpu.restore(snapshot);
        state.memory.fault = 0;
        state.memory.faulted = false;
        1
    } else { 0 }
}
/// Reusable architectural contexts let cooperative pthreads share RAM without
/// overwriting one another's registers or nested native-callback snapshots.
/// Existing save_cpu/restore_cpu remain an independent LIFO API within a slot.
#[no_mangle]
pub extern "C" fn cpu_save_slot(slot: u32) -> u32 {
    let mut state = machine().lock().unwrap();
    if !state.slots.contains_key(&slot) && state.slots.len() >= 256 { return 0; }
    let snapshot = ThreadSnapshot { cpu: state.cpu.snapshot(), saved: state.saved.clone() };
    state.slots.insert(slot, snapshot);
    1
}
#[no_mangle]
pub extern "C" fn cpu_restore_slot(slot: u32) -> u32 {
    let mut state = machine().lock().unwrap();
    let Some(snapshot) = state.slots.get(&slot) else { return 0; };
    let mut cpu = snapshot.cpu.clone();
    // A context switch may invalidate ARM's local exclusive reservation. Other
    // pthreads share RAM, so an interrupted LDXR/STXR must retry rather than
    // incorrectly succeeding after another thread modified the same location.
    cpu.excl.valid = false;
    let saved = snapshot.saved.clone();
    state.cpu.restore(cpu);
    state.saved = saved;
    state.memory.fault = 0;
    state.memory.faulted = false;
    1
}
#[no_mangle]
pub extern "C" fn cpu_drop_slot(slot: u32) -> u32 {
    machine().lock().unwrap().slots.remove(&slot).is_some() as u32
}
#[no_mangle]
pub extern "C" fn get_sp() -> u64 { machine().lock().unwrap().cpu.read_sp() }

#[no_mangle]
pub extern "C" fn set_x(index: u32, value: u64) { machine().lock().unwrap().cpu.set_reg(index, value); }
#[no_mangle]
pub extern "C" fn get_x(index: u32) -> u64 { machine().lock().unwrap().cpu.reg(index) }
#[no_mangle]
pub extern "C" fn set_v(index: u32, low: u64, high: u64) {
    if index < 32 { machine().lock().unwrap().cpu.v[index as usize] = low as u128 | ((high as u128) << 64); }
}
#[no_mangle]
pub extern "C" fn get_v_low(index: u32) -> u64 { machine().lock().unwrap().cpu.v[index as usize % 32] as u64 }
#[no_mangle]
pub extern "C" fn get_v_high(index: u32) -> u64 { (machine().lock().unwrap().cpu.v[index as usize % 32] >> 64) as u64 }
#[no_mangle]
pub extern "C" fn set_pc(pc: u64) { machine().lock().unwrap().cpu.pc = pc; }
#[no_mangle]
pub extern "C" fn get_pc() -> u64 { machine().lock().unwrap().cpu.pc }
#[no_mangle]
pub extern "C" fn get_fault() -> u64 { machine().lock().unwrap().memory.fault }
#[no_mangle]
pub extern "C" fn instruction_count() -> u64 { machine().lock().unwrap().cpu.insn_count }

/// Return 0 at the requested PC, 1 at the step limit, 2 for an undefined
/// instruction, 3 for an unmapped memory access, or 4 for another CPU exit.
#[no_mangle]
pub extern "C" fn run_until(stop_pc: u64, max_instructions: u32) -> u32 {
    run_until_import(stop_pc, 0, 0, max_instructions)
}

/// Return 5 before executing an imported function trampoline. The host supplies
/// that symbol's ABI and resumes at the original link register; no guest code is
/// replaced. Checking before instruction fetch also works with tail calls.
#[no_mangle]
pub extern "C" fn run_until_import(stop_pc: u64, import_start: u64, import_end: u64, max_instructions: u32) -> u32 {
    let mut state = machine().lock().unwrap();
    let Machine { cpu, memory, .. } = &mut *state;
    let outcome = cpu.step_batch_until(memory, max_instructions as u64, |cpu, memory| {
        memory.faulted || cpu.pc == stop_pc || (import_start <= cpu.pc && cpu.pc < import_end)
    });
    if memory.faulted { return 3; }
    if cpu.pc == stop_pc { return 0; }
    if import_start <= cpu.pc && cpu.pc < import_end { return 5; }
    match outcome.reason {
        ExitReason::StepLimit => 1,
        ExitReason::UndefinedInstruction { .. } => 2,
        _ => 4,
    }
}

/// Match ARM64 FMADD's single rounding when a verified native routine is
/// evaluated outside the instruction loop. JavaScript multiply-plus-add rounds
/// twice in rare tie cases, whereas the interpreter itself uses mul_add.
#[no_mangle]
pub extern "C" fn fma_f32(a: f32, b: f32, c: f32) -> f32 {
    let result = a.mul_add(b, c);
    if !result.is_nan() { return result; }
    // The same original FMADD must preserve ARM NaN priority/default bits on
    // x86 WASM hosts too; finite calls keep the existing inexpensive path.
    let mut state = machine().lock().unwrap();
    f32::from_bits(kido_arm64_core::exec_fp::fp_madd_f32(&mut state.cpu, a, b, c))
}

#[cfg(test)]
mod context_tests {
    use super::*;
    #[test]
    fn reusable_slots_keep_registers_and_nested_callbacks_independent() {
        assert_eq!(init(4 * 1024 * 1024), 1);
        reset(BASE + 4, BASE + 0x1000, BASE + 0x2000);
        set_x(19, 42); set_v(3, 0x1234, 0x5678);
        assert_eq!(save_cpu(), 1);
        set_x(19, 99);
        assert_eq!(cpu_save_slot(7), 1);
        reset(BASE + 8, BASE + 0x3000, BASE + 0x4000);
        set_x(19, 777); set_v(3, 0, 0);
        assert_eq!(cpu_save_slot(8), 1);
        for _ in 0..2 {
            assert_eq!(cpu_restore_slot(7), 1);
            assert_eq!(get_x(19), 99);
            assert_eq!(get_sp(), BASE + 0x1000);
            assert_eq!(get_v_low(3), 0x1234);
            assert_eq!(get_v_high(3), 0x5678);
            assert_eq!(restore_cpu(), 1);
            assert_eq!(get_x(19), 42);
            assert_eq!(cpu_restore_slot(8), 1);
            assert_eq!(get_x(19), 777);
            assert_eq!(get_sp(), BASE + 0x3000);
        }
        assert_eq!(cpu_drop_slot(7), 1);
        assert_eq!(cpu_restore_slot(7), 0);
        assert_eq!(cpu_restore_slot(8), 1);
    }
}
