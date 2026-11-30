@group(0) @binding(0) 
var<storage, read_write> buf_0_: array<u32>;
@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;
@group(0) @binding(63) 
var<storage> grid_size: vec4<u32>;

@compute @workgroup_size(64, 1, 1) 
fn FlowerPower(@builtin(global_invocation_id) global_id: vec3<u32>) {
    var alloca_37_: array<u32, 1>;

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
    let _e67 = atan2(_e62.y, _e62.x);
    let _e70 = buf_1_[4];
    let _e74 = buf_1_[5];
    let _e78 = buf_1_[6];
    let _e82 = buf_1_[7];
    let _e84 = vec4<f32>(bitcast<f32>(_e70), bitcast<f32>(_e74), bitcast<f32>(_e78), bitcast<f32>(_e82));
    let _e87 = (_e84.x * _e67);
    let _e95 = vec2<f32>(((_e84.y * sin((_e87 + 1.571f))) + sqrt(dot(_e62, _e62))), vec2<f32>().y);
    let _e98 = ((sin(_e87) * _e84.y) + _e67);
    let _e102 = (_e39 * vec2<f32>(0.5f, 0.5f));
    alloca_37_[0] = bitcast<u32>(cos(_e98));
    let _e110 = alloca_37_[0];
    let _e123 = (((vec2<f32>(_e95.x, _e95.x) * _e102) * vec2<f32>(vec2<f32>(bitcast<f32>(_e110), vec2<f32>().y).x, sin(_e98))) + _e102);
    let _e125 = ((global_id + vec3<u32>(_e2.w, 0u, 0u)).x << 1u);
    buf_0_[_e125] = bitcast<u32>(_e123.x);
    buf_0_[(_e125 + 1u)] = bitcast<u32>(_e123.y);
    return;
}
