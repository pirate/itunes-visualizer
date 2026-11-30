@group(1) @binding(2) 
var<storage> buf_2_: array<u32>;

@fragment 
fn positionFragment() -> @location(0) vec4<f32> {
    let _e2 = buf_2_[0];
    let _e8 = vec4<f32>(bitcast<f32>(_e2), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e11 = buf_2_[1];
    let _e16 = vec4<f32>(_e8.x, bitcast<f32>(_e11), _e8.z, _e8.w);
    let _e19 = buf_2_[2];
    let _e24 = vec4<f32>(_e16.x, _e16.y, bitcast<f32>(_e19), _e16.w);
    let _e27 = buf_2_[3];
    let _e32 = vec4<f32>(_e24.x, _e24.y, _e24.z, bitcast<f32>(_e27));
    return vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e32.x, _e32.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e32.y, _e32.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e32.z, _e32.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e32.w, _e32.w))).x);
}
