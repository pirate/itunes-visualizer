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
fn posTextureCLUTFragmentFunc(@location(0) in_texcoord: vec2<f32>) -> @location(0) vec4<f32> {
    let _e4 = textureSample(tex_0_tex2D, constexpr_samp_0_, in_texcoord);
    let _e17 = (((u32((type_11(_e4, 0u).f0_.x * 255f)) & 255u) & 255u) << 2u);
    let _e20 = buf_2_[_e17];
    let _e26 = buf_2_[(_e17 + 1u)];
    let _e32 = buf_2_[(_e17 + 2u)];
    let _e38 = buf_2_[(_e17 + 3u)];
    let _e40 = vec4<f32>(bitcast<f32>(_e20), bitcast<f32>(_e26), bitcast<f32>(_e32), bitcast<f32>(_e38));
    return vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e40.x, _e40.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e40.y, _e40.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e40.z, _e40.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e40.w, _e40.w))).x);
}
