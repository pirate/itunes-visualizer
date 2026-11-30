struct type_11 {
    f0_: vec4<f32>,
    f1_: u32,
}

@group(1) @binding(32) 
var tex_0_tex2D: texture_2d<f32>;
@group(1) @binding(48) 
var constexpr_samp_0_: sampler;

@fragment 
fn positionColTexFragment(@location(0) in_colour: vec4<f32>, @location(1) in_texcoord: vec2<f32>) -> @location(0) vec4<f32> {
    let _e5 = textureSample(tex_0_tex2D, constexpr_samp_0_, in_texcoord);
    return (type_11(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e5.x, _e5.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e5.y, _e5.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e5.z, _e5.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e5.w, _e5.w))).x), 0u).f0_ * in_colour);
}
