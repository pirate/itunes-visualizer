// Regenerate audio.f32 with the actual 5.9.8 bundle on an Apple Silicon Mac:
// clang -framework Foundation audio.m -o /tmp/gforce-audio
// gzip -dc pcm.f32.gz > /tmp/gforce-pcm.f32
// /tmp/gforce-audio /path/to/G-Force.bundle /tmp/gforce-pcm.f32 /tmp/gforce-audio.f32
// gzip -n -9 -c /tmp/gforce-audio.f32 > audio.f32.gz
// The bundle is loaded directly; this never installs it or starts its UI.
#import <Foundation/Foundation.h>
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char **argv) {
  if (argc != 4) return 2;
  @autoreleasepool {
    NSBundle *bundle = [NSBundle bundleWithPath:[NSString stringWithUTF8String:argv[1]]];
    NSError *error = nil;
    if (![bundle loadAndReturnError:&error]) { NSLog(@"%@", error); return 1; }
    void *library = dlopen(bundle.executablePath.UTF8String, RTLD_NOW);
    Dl_info info;
    if (!library || !dladdr(dlsym(library, "GetSSVisualAPI"), &info)) return 1;
    uint8_t *base = info.dli_fbase;
    void *(*construct)(void *) = (void *)(base + 0x188640);
    int (*readAudio)(void *, void *) = (void *)(base + 0x188d30);
    void (*destroy)(void *) = (void *)(base + 0x1884ac);
    FILE *input = fopen(argv[2], "rb"), *output = fopen(argv[3], "wb");
    if (!input || !output) return 1;
    float stereo[17024 * 2];
    if (fread(stereo, sizeof(stereo), 1, input) != 1) return 1;
    fclose(input);
    const int cases[][5] = {
      {48000, 4096, 255, 128, 0}, {48000, 512, 511, 64, 0},
      {44100, 128, 255, 128, 0}, {48000, 12000, 256, 256, 1},
      {32000, 4096, 31, 31, 0}, {96000, 16000, 512, 256, 0},
    };
    for (int c = 0; c < 6; c++) {
      int rate = cases[c][0], samples = cases[c][1], waves = cases[c][2], bins = cases[c][3];
      for (int block = 0; block <= 2; block += 2) {
        uint8_t *source = calloc(1, 0x240), *capture = calloc(1, 0x190);
        construct(source);
        float mono[16000], waveform[1024] = {0}, spectrum[1024] = {0};
        for (int i = 0; i < samples; i++) {
          int index = block * 512 + i;
          mono[i] = (stereo[index * 2] + stereo[index * 2 + 1]) * 0.5f;
        }
        // Supply exactly the descriptor filled by native OS capture. The
        // original reader performs selection, windowing and spectral analysis.
        *(void **)(source + 0x60) = capture;
        *(uint32_t *)(source + 0x138) = 3;
        *(uint32_t *)(capture + 0x10) = rate;
        *(void **)(capture + 0x150) = mono;
        *(uint32_t *)(capture + 0x17c) = samples;
        *(uint32_t *)(capture + 0x180) = samples;
        float parameters[6] = {120, 5500, 8, 0.02f, 0.07f, 0};
        *(int *)(parameters + 5) = cases[c][4];
        uint8_t request[64] = {0};
        *(uint32_t *)request = 64;
        *(uint32_t *)(request + 4) = waves;
        *(void **)(request + 8) = waveform;
        *(uint32_t *)(request + 20) = bins;
        *(void **)(request + 24) = parameters;
        *(void **)(request + 32) = spectrum;
        if (readAudio(source, request) != 0) return 1;
        fwrite(waveform, sizeof(float), waves, output);
        fwrite(spectrum, sizeof(float), bins, output);
        // Capture storage belongs to this host. Disconnect it before invoking
        // the original destructor for its separately owned analysis buffers.
        *(void **)(source + 0x60) = NULL;
        destroy(source);
        free(capture); free(source);
      }
    }
    fclose(output);
  }
}
