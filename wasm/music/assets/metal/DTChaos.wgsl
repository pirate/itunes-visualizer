@group(0) @binding(0) 
var<storage, read_write> buf_0_: array<u32>;
@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;
@group(0) @binding(63) 
var<storage> grid_size: vec4<u32>;

@compute @workgroup_size(64, 1, 1) 
fn DTChaos(@builtin(global_invocation_id) global_id: vec3<u32>) {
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
    let _e67 = abs((_e62.y * 0.5f));
    let _e71 = ((_e67 - floor(_e67)) * 2f);
    let _e93 = abs((_e62.x * 0.5f));
    let _e97 = ((_e93 - floor(_e93)) * 2f);
    let _e115 = (_e39 * vec2<f32>(0.5f, 0.5f));
    let _e117 = ((vec2<f32>(vec2<f32>((((0.995f - (select(_e71, (2f - _e71), (_e71 > 1f)) * 0.06f)) * _e62.x) + (sin((_e62.y * 13f)) * 0.01f)), vec2<f32>().y).x, (((0.995f - (select(_e97, (2f - _e97), (_e97 > 1f)) * 0.06f)) * _e62.y) + 0.01f)) * _e115) + _e115);
    let _e119 = ((global_id + vec3<u32>(_e2.w, 0u, 0u)).x << 1u);
    buf_0_[_e119] = bitcast<u32>(_e117.x);
    buf_0_[(_e119 + 1u)] = bitcast<u32>(_e117.y);
    return;
}
