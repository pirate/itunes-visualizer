// ARM64 pthread fixture: concurrent host callbacks with unequal guest durations.
// Assemble with clang -target arm64-apple-macos -c threads.S; threads.bin is __text.
.text
.globl _main
_main:
 stp x19,x30,[sp,#-16]!
 mov x19,x0
 mov x1,#0
 ldr x9,[x19,#128]
 blr x9
 add x0,x19,#64
 mov x1,#0
 ldr x9,[x19,#136]
 blr x9
 add x0,x19,#112
 mov x1,#0
 ldr x2,[x19,#208]
 mov x3,x19
 ldr x9,[x19,#144]
 blr x9
 ldr x9,[x19,#232]
 blr x9
 mov x0,x19
 ldr x9,[x19,#152]
 blr x9
1:
 ldr w9,[x19,#120]
 cbnz w9,2f
 add x0,x19,#64
 mov x1,x19
 ldr x9,[x19,#160]
 blr x9
 b 1b
2:
 mov x0,x19
 ldr x9,[x19,#176]
 blr x9
 ldr x0,[x19,#112]
 add x1,x19,#216
 ldr x9,[x19,#184]
 blr x9
 ldr x0,[x19,#216]
 ldp x19,x30,[sp],#16
 ret
.globl _worker
_worker:
 stp x19,x30,[sp,#-16]!
 mov x19,x0
 ldr x9,[x19,#232]
 blr x9
 str x0,[x19,#240]
 ldr x9,[x19,#192]
 blr x9
 str x0,[x19,#224]
 mov x0,#2000
 ldr x9,[x19,#200]
 blr x9
 mov x0,x19
 ldr x9,[x19,#152]
 blr x9
 mov w9,#42
 str w9,[x19,#120]
 add x0,x19,#64
 ldr x9,[x19,#168]
 blr x9
 mov x0,x19
 ldr x9,[x19,#176]
 blr x9
 mov x0,#0x1234
 ldp x19,x30,[sp],#16
 ret

.globl _nested
_nested:
 mov x10,x0
3:
 subs x10,x10,#1
 b.ne 3b
 mov x0,#99
 ret
.globl _timeout
_timeout:
 stp x19,x20,[sp,#-32]!
 str x30,[sp,#16]
 mov x19,x0
 ldr x9,[x19,#152]
 blr x9
 add x0,x19,#64
 mov x1,x19
 add x2,x19,#256
 ldr x9,[x19,#272]
 blr x9
 mov x20,x0
 mov x0,x19
 ldr x9,[x19,#176]
 blr x9
 mov x0,x20
 ldr x30,[sp,#16]
 ldp x19,x20,[sp],#32
 ret
