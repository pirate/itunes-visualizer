// Regenerate matrix.bin with the actual 5.9.8 macOS bundle, then gzip -n it.
// clang -O2 -framework Foundation matrix.m -o /tmp/gforce-matrix
// /tmp/gforce-matrix /path/to/G-Force.bundle/Contents/MacOS/G-Force matrix.bin
#import <Foundation/Foundation.h>
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

typedef struct {
    float *data;
    int width, height, strideX, strideY;
    uint32_t flags, padding;
    double scale, bias;
    void *owner;
    uint64_t extra;
} Matrix;
static void (*allocateMatrix)(Matrix *, int, int);
static void (*releaseMatrix)(Matrix *);
static void destroy(Matrix *matrix) { releaseMatrix(matrix); free(matrix); }
static intptr_t hostCallback(void *context, uintptr_t message, uintptr_t first, uintptr_t second) { return 55012; }

static Matrix *make(int width, int height, int scaled, int transpose) {
    Matrix *matrix = calloc(1, sizeof *matrix);
    matrix->flags = 0x76;
    matrix->scale = 1;
    // Let the original allocator install strides, reference counts and storage;
    // test data then exercises ordinary values and deferred scale/bias metadata.
    allocateMatrix(matrix, width, height);
    for (int i = 0; i < width * height; i++) matrix->data[i] = (float)(i % 1001 - 500) / 23;
    if (scaled) { matrix->flags = 0x1076; matrix->scale = 1.125; matrix->bias = -.332; }
    if (transpose) {
        int value = matrix->width; matrix->width = matrix->height; matrix->height = value;
        value = matrix->strideX; matrix->strideX = matrix->strideY; matrix->strideY = value;
    }
    return matrix;
}
int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 3) { fprintf(stderr, "usage: %s G-Force matrix.bin\n", argv[0]); return 2; }
        NSString *path = [NSString stringWithUTF8String:argv[1]];
        if (![path isAbsolutePath]) path = [[[NSFileManager defaultManager] currentDirectoryPath] stringByAppendingPathComponent:path];
        NSBundle *bundle = [NSBundle bundleWithPath:[[[path stringByDeletingLastPathComponent] stringByDeletingLastPathComponent] stringByDeletingLastPathComponent]];
        NSError *error = nil;
        if (![bundle loadAndReturnError:&error]) { fprintf(stderr, "%s\n", error.description.UTF8String); return 1; }
        void *library = dlopen(path.UTF8String, RTLD_NOW | RTLD_LOCAL);
        if (!library) { fprintf(stderr, "%s\n", dlerror()); return 1; }
        Dl_info info;
        if (!dladdr(dlsym(library, "GetSSVisualAPI"), &info)) return 1;
        char *base = info.dli_fbase;
        allocateMatrix = (void *)(base + 0x191404);
        releaseMatrix = (void *)(base + 0x191160);
        FILE *output = fopen(argv[2], "wb");
        if (!output) return 1;
        int dimensions[][2] = {{1, 1}, {1, 19}, {17, 1}, {19, 13}, {31, 5}, {67, 41}};
        const int entries[] = {0x193ad4, 0x193c98, 0x193e5c, 0x194020, 0x1941e4, 0x1943a8, 0x19485c, 0x194a20, 0x194be4};
        for (int operation = 0; operation < 9; operation++)
            for (int size = 0; size < 6; size++)
                for (int scaled = 0; scaled < 2; scaled++)
                    for (int transpose = 0; transpose < 2; transpose++)
                        for (int alias = 0; alias < 2; alias++) {
                            Matrix *source = make(dimensions[size][0], dimensions[size][1], scaled, transpose);
                            Matrix *destination = alias ? source : make(1, 1, 0, 0);
                            void (*evaluate)(Matrix *, Matrix *) = (void *)(base + entries[operation]);
                            evaluate(destination, source);
                            // Exclude process addresses; retain dimensions,
                            // strides, flags, scale/bias and every output bit.
                            fwrite((char *)destination + 8, 1, 40, output);
                            for (int y = 0; y < destination->height; y++)
                                for (int x = 0; x < destination->width; x++)
                                    fwrite(destination->data + y * destination->strideY + x * destination->strideX, 4, 1, output);
                            if (source != destination) { destroy(source); }
                            destroy(destination);
                        }

        // Binary dispatcher operator numbers come from its original jump table.
        // Keep native planning in charge of scalar/row/column broadcasts and
        // unequal dimensions, with destination aliasing either operand.
        void (*binary)(int, Matrix *, Matrix *, Matrix *) = (void *)(base + 0x19617c);

        // Create installs the original expression-operator metadata table.
        // No Draw/Attach is needed; the callback simply reports no host audio.
        void *api = NULL;
        int (*getAPI)(int, void **) = dlsym(library, "GetSSVisualAPI");
        if (getAPI(20, &api)) return 1;
        NSString *root = path;
        for (int i = 0; i < 4; i++) root = [root stringByDeletingLastPathComponent];
        NSString *options = [NSString stringWithFormat:@"AltPath=\"%@\" HostAudio=1 Realtime=1", root];
        uint32_t handle = 0;
        int (*create)(uint32_t *, uint32_t, void *, void *, const char *) = ((void **)api)[12];
        if (create(&handle, 0, hostCallback, NULL, options.UTF8String)) return 1;
        if (!*(void **)(base + 0x2c1ef8)) { fprintf(stderr, "Matrix operator table is uninitialized\n"); return 1; }

        const int shapes[][4] = {{1,1,1,1},{1,1,17,7},{17,7,1,1},{17,1,1,7},{17,7,17,7},{19,13,7,5},{1,19,1,19}};
        const int binaryOperations[] = {0x70, 0x71, 0x72, 0x50, 0x51, 0x56, 0x57};
        for (int operationIndex = 0; operationIndex < 7; operationIndex++)
            for (int shape = 0; shape < 7; shape++)
                for (int scaled = 0; scaled < 4; scaled++)
                    for (int transpose = 0; transpose < 2; transpose++)
                        for (int alias = 0; alias < 3; alias++) {
                            Matrix *left = make(shapes[shape][0], shapes[shape][1], scaled & 1, transpose);
                            Matrix *right = make(shapes[shape][2], shapes[shape][3], scaled & 2, transpose);
                            for (int i = 0; i < left->width * left->height; i++) left->data[i] = (float)(i % 37 - 18) / 7;
                            for (int i = 0; i < right->width * right->height; i++) right->data[i] = (float)(i % 17 - 8) / 3;
                            if (scaled & 2) { right->scale = .75; right->bias = .217; }
                            Matrix *destination = alias == 1 ? left : alias == 2 ? right : make(1,1,0,0);
                            binary(binaryOperations[operationIndex], destination, left, right);
                            fwrite((char *)destination + 8, 1, 40, output);
                            for (int y = 0; y < destination->height; y++)
                                for (int x = 0; x < destination->width; x++)
                                    fwrite(destination->data + y * destination->strideY + x * destination->strideX, 4, 1, output);
                            if (left != destination) { destroy(left); }
                            if (right != destination) { destroy(right); }
                            destroy(destination);
                        }
        ((void (*)(uint32_t))((void **)api)[13])(handle);
        ((void (*)(void *))dlsym(library, "ReleaseSSVisualAPI"))(api);
        fclose(output);
        return 0;
    }
}
