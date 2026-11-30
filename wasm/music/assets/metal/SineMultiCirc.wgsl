@group(0) @binding(0) 
var<storage, read_write> buf_0_: array<u32>;
@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;
@group(0) @binding(63) 
var<storage> grid_size: vec4<u32>;

@compute @workgroup_size(64, 1, 1) 
fn SineMultiCirc(@builtin(global_invocation_id) global_id: vec3<u32>) {
    var alloca_39_: array<u32, 1>;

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
    let _e62 = (((vec2<f32>(vec2<f32>(floor((_e40 - (trunc((_e40 / _e35.x)) * _e35.x))), vec2<f32>().y).x, floor((_e40 / _e35.x))) * vec2<f32>(2f, 2f)) / _e39) + vec2<f32>(-1f, -1f));
    let _e64 = sqrt(dot(_e62, _e62));
    let _e70 = buf_1_[4];
    let _e74 = buf_1_[5];
    let _e78 = buf_1_[6];
    let _e82 = buf_1_[7];
    let _e84 = vec4<f32>(bitcast<f32>(_e70), bitcast<f32>(_e74), bitcast<f32>(_e78), bitcast<f32>(_e82));
    let _e97 = vec2<f32>(((((sin((_e84.y * _e64)) + 1f) * 0.05f) + 0.88f) * _e64), vec2<f32>().y);
    let _e99 = (_e84.x + atan2(_e62.y, _e62.x));
    let _e103 = (_e39 * vec2<f32>(0.5f, 0.5f));
    alloca_39_[0] = bitcast<u32>(cos(_e99));
    let _e111 = alloca_39_[0];
    let _e124 = (((vec2<f32>(vec2<f32>(bitcast<f32>(_e111), vec2<f32>().y).x, sin(_e99)) * _e103) * vec2<f32>(_e97.x, _e97.x)) + _e103);
    let _e126 = ((global_id + vec3<u32>(_e2.w, 0u, 0u)).x << 1u);
    buf_0_[_e126] = bitcast<u32>(_e124.x);
    buf_0_[(_e126 + 1u)] = bitcast<u32>(_e124.y);
    return;
}
