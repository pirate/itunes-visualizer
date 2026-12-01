// ABI adapter for the unchanged inner loop at G-Force 5.9.8 +0x14db28.
// Match the original frame so its own epilogue restores the caller normally.
.text
.globl _field_row
.p2align 2
_field_row:
sub sp, sp, #0xe0
stp d15, d14, [sp, #0x40]
stp d13, d12, [sp, #0x50]
stp d11, d10, [sp, #0x60]
stp d9, d8, [sp, #0x70]
stp x28, x27, [sp, #0x80]
stp x26, x25, [sp, #0x90]
stp x24, x23, [sp, #0xa0]
stp x22, x21, [sp, #0xb0]
stp x20, x19, [sp, #0xc0]
stp x29, x30, [sp, #0xd0]
mov x16, x0
mov x15, x1
str x15, [sp, #8]
mov x24, x2
mov x23, x3
mov x26, x4
ldrsw x25, [x5]
ldrsw x19, [x5, #4]
ldrsw x8, [x5, #8]
ldr s9, [x6]
ldr s10, [x6, #4]
ldr s11, [x6, #8]
br x16
.globl _field_row_end
_field_row_end:
