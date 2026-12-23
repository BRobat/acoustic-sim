#import <Metal/Metal.h>
#include <algorithm>
#include <cstdint>

struct Batch {
    uint32_t first, sx, sz, count;
    float lambda;
    uint32_t receivers, cells, every, pixels, width, factor, nz;
    uint32_t step, offset, frame;
};

static id<MTLDevice> gpu;
static id<MTLCommandQueue> queue;
static id<MTLComputePipelineState> pipelines[4];
static_assert(sizeof(Batch) == 60);
static thread_local char errorText[1024];

static int fail(NSString *reason) {
    snprintf(errorText, sizeof(errorText), "%s", reason.UTF8String ?: "Metal error");
    return 0;
}

extern "C" const char *wave_error() { return errorText; }

// Called once by the managed Lazy initializer.
extern "C" const char *wave_init(const char *source, uint64_t *maxBuffer, uint64_t *budget) {
    @autoreleasepool {
        gpu = MTLCreateSystemDefaultDevice();
        if (!gpu) { fail(@"No default Metal device"); return nullptr; }
        queue = [gpu newCommandQueue];
        if (!queue) { fail(@"Cannot create Metal command queue"); return nullptr; }
        NSError *err = nil;
        auto options = [MTLCompileOptions new];
        options.mathMode = MTLMathModeSafe;
        auto lib = [gpu newLibraryWithSource:[NSString stringWithUTF8String:source] options:options error:&err];
        if (!lib) { fail(err.localizedDescription); return nullptr; }
        int i = 0;
        for (NSString *name in @[@"velocity", @"pressure", @"inject", @"gather"]) {
            auto fn = [lib newFunctionWithName:name];
            if (!fn) { fail(name); return nullptr; }
            pipelines[i] = [gpu newComputePipelineStateWithFunction:fn error:&err];
            if (!pipelines[i++]) { fail(err.localizedDescription); return nullptr; }
        }
        *maxBuffer = gpu.maxBufferLength;
        *budget = gpu.recommendedMaxWorkingSetSize;
        static char deviceName[256];
        snprintf(deviceName, sizeof(deviceName), "%s", gpu.name.UTF8String);
        return deviceName;
    }
}

// Slots 0–3 are pressure and face velocities. Slot 4 contains wall
// coefficients, 5–8 are recording inputs and 9–11 are sampled outputs.
// The face mask uses slot 13 in the shader because 12 holds Batch.
struct Fields { id<MTLBuffer> data[13]; };
extern "C" Fields *wave_create() { return new Fields{}; }
extern "C" void wave_free(Fields *f) { delete f; }
extern "C" void *wave_buffer(Fields *f, int index, size_t length) {
    @autoreleasepool {
        auto buffer = [gpu newBufferWithLength:std::max(length, size_t(16)) options:MTLResourceStorageModeShared];
        f->data[index] = buffer;
        return buffer.contents;
    }
}

// sourceMode is -1 for a free field evolution, 0 for omni, 1 for cardioid.
extern "C" int wave_run(Fields *f, Batch b, uint32_t steps, const int *frames, int sourceMode) {
    @autoreleasepool {
        auto cmd = [queue commandBuffer];
        auto encoder = [cmd computeCommandEncoder];
        if (!encoder) return fail(@"Cannot create Metal compute encoder");
        [encoder setBuffer:f->data[12] offset:0 atIndex:13];
        NSUInteger offsets[12] = {};
        [encoder setBuffers:f->data offsets:offsets withRange:NSMakeRange(0,12)];
        auto dispatch = [&](int pipeline, uint32_t n) {
            if (!n) return;
            auto p = pipelines[pipeline];
            [encoder setComputePipelineState:p];
            [encoder setBytes:&b length:sizeof(b) atIndex:12];
            [encoder dispatchThreads:MTLSizeMake(n,1,1)
                threadsPerThreadgroup:MTLSizeMake(std::min(NSUInteger(256),p.maxTotalThreadsPerThreadgroup),1,1)];
        };
        for (uint32_t j = 0; j < steps; ++j, ++b.step) {
            b.offset = j;
            if (sourceMode > 0) { b.frame = UINT32_MAX; dispatch(2, 24); }
            // Velocity reads only this cell and higher indices. Pressure reads
            // this cell and lower indices, so a completed slab is safe to
            // update immediately while its face velocities are still cached.
            const uint32_t first = b.first;
            constexpr uint32_t slab = 1u << 19;
            for (uint32_t at = 0; at < b.count; at += slab) {
                b.first = first + at;
                uint32_t n = std::min(slab, b.count - at);
                dispatch(0, n);
                dispatch(1, n);
            }
            b.first = first;
            b.frame = frames[j];
            if (sourceMode >= 0) dispatch(2, 8);
            uint32_t samples = (b.step+1)%b.every ? 0 : b.cells;
            dispatch(3, std::max({b.receivers, samples, b.frame ? b.pixels : 0u}));
        }
        [encoder endEncoding];
        [cmd commit];
        [cmd waitUntilCompleted];
        return cmd.status == MTLCommandBufferStatusCompleted ? 1 : fail(cmd.error.localizedDescription);
    }
}
