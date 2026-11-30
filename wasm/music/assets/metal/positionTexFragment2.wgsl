struct type_11 {
    f0_: vec4<f32>,
    f1_: u32,
}

@group(1) @binding(32) 
var tex_0_tex2D: texture_2d<f32>;
@group(1) @binding(48) 
var constexpr_samp_0_: sampler;

@fragment 
fn positionTexFragment2(@location(0) in_texcoord: vec2<f32>) -> @location(0) vec4<f32> {
    let _e4 = textureSample(tex_0_tex2D, constexpr_samp_0_, in_texcoord);
    return type_11(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e4.x, _e4.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.y, _e4.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.z, _e4.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.w, _e4.w))).x), 0u).f0_;
}
