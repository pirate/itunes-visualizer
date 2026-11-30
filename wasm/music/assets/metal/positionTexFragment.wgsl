struct type_11 {
    f0_: vec4<f32>,
    f1_: u32,
}

@group(1) @binding(32) 
var tex_0_tex2D: texture_2d<f32>;
@group(1) @binding(2) 
var<storage> buf_2_: array<u32>;
@group(1) @binding(48) 
var constexpr_samp_0_: sampler;

@fragment 
fn positionTexFragment(@location(0) in_texcoord: vec2<f32>) -> @location(0) vec4<f32> {
    let _e4 = textureSample(tex_0_tex2D, constexpr_samp_0_, in_texcoord);
    let _e31 = buf_2_[0];
    let _e37 = vec4<f32>(bitcast<f32>(_e31), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e40 = buf_2_[1];
    let _e45 = vec4<f32>(_e37.x, bitcast<f32>(_e40), _e37.z, _e37.w);
    let _e48 = buf_2_[2];
    let _e53 = vec4<f32>(_e45.x, _e45.y, bitcast<f32>(_e48), _e45.w);
    let _e56 = buf_2_[3];
    let _e61 = vec4<f32>(_e53.x, _e53.y, _e53.z, bitcast<f32>(_e56));
    return (vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e61.x, _e61.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e61.y, _e61.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e61.z, _e61.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e61.w, _e61.w))).x) * type_11(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e4.x, _e4.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.y, _e4.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.z, _e4.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.w, _e4.w))).x), 0u).f0_);
}
