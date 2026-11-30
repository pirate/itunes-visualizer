struct type_11 {
    f0_: vec4<f32>,
    f1_: u32,
}

@group(1) @binding(32) 
var tex_0_source: texture_2d<f32>;
@group(1) @binding(1) 
var<storage> buf_1_: array<u32>;
@group(1) @binding(48) 
var constexpr_samp_0_: sampler;

@fragment 
fn gaussianHorizontalBlur(@location(0) in_textureCoordinates: vec2<f32>) -> @location(0) vec4<f32> {
    var phi_49_: f32;
    var phi_50_: vec4<f32>;
    var phi_51_: u32;
    var v_69_: vec4<f32>;

    let _e5 = textureDimensions(tex_0_source, u32());
    let _e9 = (1f / f32(_e5.x));
    let _e13 = textureSample(tex_0_source, constexpr_samp_0_, in_textureCoordinates);
    let _e40 = buf_1_[62];
    let _e41 = bitcast<f32>(_e40);
    let _e50 = vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e41, _e41))).x, vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    phi_49_ = _e9;
    phi_50_ = (vec4<f32>(_e50.x, _e50.x, _e50.x, _e50.x) * type_11(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e13.x, _e13.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e13.y, _e13.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e13.z, _e13.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e13.w, _e13.w))).x), 0u).f0_);
    phi_51_ = u32();
    loop {
        let _e63 = phi_49_;
        let _e65 = phi_50_;
        let _e67 = phi_51_;
        let _e72 = buf_1_[(61u - _e67)];
        let _e73 = bitcast<f32>(_e72);
        let _e79 = textureSample(tex_0_source, constexpr_samp_0_, vec2<f32>((_e63 + in_textureCoordinates.x), in_textureCoordinates.y));
        let _e112 = vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e73, _e73))).x, vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
        let _e124 = textureSample(tex_0_source, constexpr_samp_0_, vec2<f32>((in_textureCoordinates.x - _e63), in_textureCoordinates.y));
        let _e151 = (((type_11(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e124.x, _e124.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e124.y, _e124.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e124.z, _e124.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e124.w, _e124.w))).x), 0u).f0_ + type_11(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e79.x, _e79.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e79.y, _e79.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e79.z, _e79.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e79.w, _e79.w))).x), 0u).f0_) * vec4<f32>(_e112.x, _e112.x, _e112.x, _e112.x)) + _e65);
        v_69_ = _e151;
        let _e154 = (_e67 + 1u);
        if (_e154 == 61u) {
            break;
        } else {
            phi_49_ = (_e63 + _e9);
            phi_50_ = _e151;
            phi_51_ = _e154;
            continue;
        }
    }
    let _e162 = v_69_;
    return vec4<f32>(_e162.x, _e162.y, _e162.z, 1f);
}
