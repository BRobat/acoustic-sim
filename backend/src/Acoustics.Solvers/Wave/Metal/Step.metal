#include <metal_stdlib>
using namespace metal;

// Same scalar layout as Batch in MetalKernel.cs and Bridge.mm.
struct Batch {
    uint first, sx, sz, count;
    float lambda;
    uint receivers, cells, every, pixels, width, factor, nz;
    uint step, offset, frame;
};
struct Point { uint i; float weight; };

kernel void velocity(device const float *p [[buffer(0)]], device float *x [[buffer(1)]], device float *y [[buffer(2)]], device float *z [[buffer(3)]],
                     device const uchar *mask [[buffer(13)]], constant Batch &b [[buffer(12)]],
                     uint t [[thread_position_in_grid]]) {
    uint i = t + b.first;
    uchar faces = mask[i];
    if (!faces) return;
    float v = p[i];
    if (faces & 1) x[i] -= b.lambda * (p[i+b.sx] - v);
    if (faces & 2) y[i] -= b.lambda * (p[i+1] - v);
    if (faces & 4) z[i] -= b.lambda * (p[i+b.sz] - v);
}

kernel void pressure(device float *p [[buffer(0)]], device const float *x [[buffer(1)]], device const float *y [[buffer(2)]], device const float *z [[buffer(3)]],
                     device const float2 *coeff [[buffer(4)]], device const uchar *mask [[buffer(13)]], constant Batch &b [[buffer(12)]],
                     uint t [[thread_position_in_grid]]) {
    uint i = t + b.first;
    uchar faces = mask[i];
    if (!faces) return;
    float2 k = (faces & 16) ? coeff[i] : float2(1, b.lambda);
    float outflow = x[i]-x[i-b.sx] + (z[i]-z[i-b.sz]) + (y[i]-y[i-1]);
    p[i] = k.x*p[i] - k.y*outflow;
}

// Each stencil has eight distinct slots padded with zero weights.
kernel void inject(device float *p [[buffer(0)]], device float *x [[buffer(1)]], device float *y [[buffer(2)]], device float *z [[buffer(3)]],
                   device const Point *points [[buffer(5)]], device const float4 *pulse [[buffer(6)]],
                   constant Batch &b [[buffer(12)]], uint t [[thread_position_in_grid]]) {
    if (b.frame == 0xffffffffu) t += 8;
    Point pt = points[t];
    if (pt.weight == 0) return;
    uint axis = t / 8;
    float v = pulse[b.step][axis] * pt.weight;
    if (axis == 0) p[pt.i] += v;
    if (axis == 1) x[pt.i] += v;
    if (axis == 2) y[pt.i] += v;
    if (axis == 3) z[pt.i] += v;
}

kernel void gather(device const float *p [[buffer(0)]], device const Point *points [[buffer(5)]],
                   device const uint *cells [[buffer(7)]], device const uint *slice [[buffer(8)]],
                   device float *receivers [[buffer(9)]], device float *heat [[buffer(10)]],
                   device float *frames [[buffer(11)]], constant Batch &b [[buffer(12)]],
                   uint t [[thread_position_in_grid]]) {
    if (t < b.receivers) {
        float sum = 0;
        for (uint j=0; j<8; ++j) {
            Point pt = points[32+t*8+j];
            sum += p[pt.i]*pt.weight;
        }
        receivers[b.offset*b.receivers+t] = sum;
    }
    if (t < b.cells && (b.step+1)%b.every == 0)
        heat[b.offset*b.cells+t] = p[cells[t]];
    if (t < b.pixels && b.frame) {
        uint x = (t%b.width)*b.factor, z = (t/b.width)*b.factor;
        float sum = 0;
        for (uint a=0; a<b.factor; ++a)
            for (uint d=0; d<b.factor; ++d)
                sum += p[slice[(x+a)*b.nz+z+d]];
        frames[(b.frame-1)*b.pixels+t] = sum;
    }
}
