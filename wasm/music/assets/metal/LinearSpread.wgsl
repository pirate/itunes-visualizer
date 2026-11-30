@group(0) @binding(0) 
var<storage, read_write> buf_0_: array<u32>;
@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;
@group(0) @binding(63) 
var<storage> grid_size: vec4<u32>;

@compute @workgroup_size(64, 1, 1) 
fn LinearSpread(@builtin(global_invocation_id) global_id: vec3<u32>) {
    let _e2 = grid_size;
    let _e9 = grid_size;
    let _e15 = grid_size;
    if any(((global_id + vec3<u32>(_e9.w, 0u, 0u)) >= _e15.xyz)) {
        return;
    }
    let _e21 = buf_1_[0];
    let _e25 = buf_1_[1];
    let _e29 = buf_1_[2];
    let _e33 = buf_1_[3];
    let _e35 = vec4<f32>(bitcast<f32>(_e21), bitcast<f32>(_e25), bitcast<f32>(_e29), bitcast<f32>(_e33));
    let _e39 = vec2<f32>(_e35.x, _e35.y);
    let _e40 = f32((global_id + vec3<u32>(_e2.w, 0u, 0u)).x);
    let _e66 = ((((vec2<f32>(vec2<f32>(floor((_e40 - (trunc((_e40 / _e35.x)) * _e35.x))), vec2<f32>().y).x, floor((_e40 / _e35.x))) * vec2<f32>(2f, 2f)) / _e39) + vec2<f32>(-1f, -1f)) * vec2<f32>(0.93f, 0.93f));
    let _e113 = (_e39 * vec2<f32>(0.5f, 0.5f));
    let _e115 = ((((_e66 + vec2<f32>(-0.004f, -0.004f)) + (vec2<f32>(vec2<f32>(fract((sin(dot(vec2<f32>(_e66.x, (_e66.x * 78.233f)), vec2<f32>(12.9898f, 78.233f))) * 43758.547f)), vec2<f32>().y).x, fract((sin(dot(vec2<f32>(vec2<f32>(_e66.y, vec2<f32>().y).x, (_e66.y * 78.233f)), vec2<f32>(12.9898f, 78.233f))) * 43758.547f))) * vec2<f32>(0.008f, 0.008f))) * _e113) + _e113);
    let _e117 = ((global_id + vec3<u32>(_e2.w, 0u, 0u)).x << 1u);
    buf_0_[_e117] = bitcast<u32>(_e115.x);
    buf_0_[(_e117 + 1u)] = bitcast<u32>(_e115.y);
    return;
}
