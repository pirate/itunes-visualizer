struct type_11 {
    f0_: vec4<f32>,
    f1_: u32,
}

@group(1) @binding(32) 
var tex_0_tex2D: texture_2d<f32>;
@group(1) @binding(48) 
var constexpr_samp_0_: sampler;

@fragment 
fn spriteFragment(@location(0) in_colour: vec4<f32>) -> @location(0) vec4<f32> {
    let _e6 = textureSample(tex_0_tex2D, constexpr_samp_0_, vec2(0.5f));
    return (type_11(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e6.x, _e6.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e6.y, _e6.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e6.z, _e6.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e6.w, _e6.w))).x), 0u).f0_ * in_colour);
}
