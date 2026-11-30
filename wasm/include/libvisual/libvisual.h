#pragma once
#include <stdint.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#define VISUAL_LOG_WARNING 1
#define visual_log(level, ...) fprintf(stderr, __VA_ARGS__)
#define visual_mem_set memset
#define visual_mem_copy memcpy
#ifdef __cplusplus
namespace LV {
// The upstream host supplies a uint32 random generator. Keep that host boundary
// here so the original expression VM and effect selection remain untouched.
uint32_t rand();
}
#endif
