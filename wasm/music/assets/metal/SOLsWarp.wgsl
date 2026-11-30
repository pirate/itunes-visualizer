@group(0) @binding(0) 
var<storage, read_write> buf_0_: array<u32>;
@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;
@group(0) @binding(63) 
var<storage> grid_size: vec4<u32>;

@compute @workgroup_size(64, 1, 1) 
fn SOLsWarp(@builtin(global_invocation_id) global_id: vec3<u32>) {
    var _air_nf_bits: u32;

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
    let _e58 = ((vec2<f32>(vec2<f32>(floor((_e40 - (trunc((_e40 / _e35.x)) * _e35.x))), vec2<f32>().y).x, floor((_e40 / _e35.x))) / _e39) + vec2<f32>(-1f, -1f));
    let _e63 = buf_1_[4];
    let _e67 = buf_1_[5];
    let _e71 = buf_1_[6];
    let _e75 = buf_1_[7];
    let _e77 = vec4<f32>(bitcast<f32>(_e63), bitcast<f32>(_e67), bitcast<f32>(_e71), bitcast<f32>(_e75));
    let _e88 = fract((sin(dot(vec2<f32>(0.005f, 0.391165f), vec2<f32>(12.9898f, 78.233f))) * 43758.547f));
    let _e90 = (_e88 * 0.005f);
    let _e110 = abs((_e58.x + 0.002f));
    let _e116 = abs(_e110);
    let _e123 = select(select(pow(_e116, 0.01f), 0f, ((_e116 == 0f) & (0.01f > 0f))), 1f, (0.01f == 0f));
    let _e124 = (_e110 < 0f);
    _air_nf_bits = 2143289344u;
    let _e138 = _air_nf_bits;
    let _e166 = (_e39 * vec2<f32>(0.5f, 0.5f));
    let _e168 = ((vec2<f32>(vec2<f32>(((((_e58.x + -0.0025f) + _e90) + (select(select(_e123, -(_e123), (_e124 & ((floor((0.01f * 0.5f)) * 2f) != 0.01f))), bitcast<f32>(_e138), (_e124 & !((0.01f == trunc(0.01f))))) * _e77.x)) - (abs(_e58.y) * _e77.y)), vec2<f32>().y).x, (((_e58.y + -0.0025f) + ((_e58.x * _e77.z) * _e58.y)) + (fract((sin(dot(vec2<f32>(vec2<f32>(_e90, vec2<f32>().y).x, (_e88 * 0.391165f)), vec2<f32>(12.9898f, 78.233f))) * 43758.547f)) * 0.005f))) * _e166) + _e166);
    let _e170 = ((global_id + vec3<u32>(_e2.w, 0u, 0u)).x << 1u);
    buf_0_[_e170] = bitcast<u32>(_e168.x);
    buf_0_[(_e170 + 1u)] = bitcast<u32>(_e168.y);
    return;
}
