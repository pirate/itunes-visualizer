@group(1) @binding(2) 
var<storage> buf_2_: array<u32>;

@fragment 
fn positionColFragment(@location(0) in_colour: vec4<f32>) -> @location(0) vec4<f32> {
    let _e4 = buf_2_[0];
    let _e10 = vec4<f32>(bitcast<f32>(_e4), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e13 = buf_2_[1];
    let _e18 = vec4<f32>(_e10.x, bitcast<f32>(_e13), _e10.z, _e10.w);
    let _e21 = buf_2_[2];
    let _e26 = vec4<f32>(_e18.x, _e18.y, bitcast<f32>(_e21), _e18.w);
    let _e29 = buf_2_[3];
    let _e34 = vec4<f32>(_e26.x, _e26.y, _e26.z, bitcast<f32>(_e29));
    return (vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e34.x, _e34.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e34.y, _e34.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e34.z, _e34.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e34.w, _e34.w))).x) * in_colour);
}
