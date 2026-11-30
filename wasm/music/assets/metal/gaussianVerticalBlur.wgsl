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
fn gaussianVerticalBlur(@location(0) in_textureCoordinates: vec2<f32>) -> @location(0) vec4<f32> {
    var phi_53_: f32;
    var phi_54_: vec4<f32>;
    var phi_55_: u32;
    var v_73_: vec4<f32>;

    let _e4 = textureDimensions(tex_0_source, u32());
    let _e8 = (1f / f32(_e4.y));
    let _e13 = vec2<f32>(in_textureCoordinates.x, f32());
    let _e16 = textureSample(tex_0_source, constexpr_samp_0_, in_textureCoordinates);
    let _e43 = buf_1_[62];
    let _e44 = bitcast<f32>(_e43);
    let _e53 = vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e44, _e44))).x, vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    phi_53_ = _e8;
    phi_54_ = (vec4<f32>(_e53.x, _e53.x, _e53.x, _e53.x) * type_11(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e16.x, _e16.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e16.y, _e16.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e16.z, _e16.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e16.w, _e16.w))).x), 0u).f0_);
    phi_55_ = u32();
    loop {
        let _e66 = phi_53_;
        let _e68 = phi_54_;
        let _e70 = phi_55_;
        let _e75 = buf_1_[(61u - _e70)];
        let _e76 = bitcast<f32>(_e75);
        let _e82 = textureSample(tex_0_source, constexpr_samp_0_, vec2<f32>(_e13.x, (_e66 + in_textureCoordinates.y)));
        let _e115 = vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e76, _e76))).x, vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
        let _e127 = textureSample(tex_0_source, constexpr_samp_0_, vec2<f32>(_e13.x, (in_textureCoordinates.y - _e66)));
        let _e154 = (((type_11(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e127.x, _e127.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e127.y, _e127.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e127.z, _e127.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e127.w, _e127.w))).x), 0u).f0_ + type_11(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e82.x, _e82.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e82.y, _e82.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e82.z, _e82.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e82.w, _e82.w))).x), 0u).f0_) * vec4<f32>(_e115.x, _e115.x, _e115.x, _e115.x)) + _e68);
        v_73_ = _e154;
        let _e157 = (_e70 + 1u);
        if (_e157 == 61u) {
            break;
        } else {
            phi_53_ = (_e66 + _e8);
            phi_54_ = _e154;
            phi_55_ = _e157;
            continue;
        }
    }
    let _e165 = v_73_;
    return vec4<f32>(_e165.x, _e165.y, _e165.z, 1f);
}
