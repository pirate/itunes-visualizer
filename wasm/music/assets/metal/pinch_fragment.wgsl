struct type_12 {
    f0_: vec4<f32>,
    f1_: u32,
}

@group(1) @binding(1) 
var<storage> buf_1_: array<u32>;
@group(1) @binding(32) 
var tex_0_texture: texture_2d<f32>;
@group(1) @binding(48) 
var constexpr_samp_0_: sampler;

@fragment 
fn pinch_fragment(@location(0) in_textureCoordinates: vec2<f32>) -> @location(0) vec4<f32> {
    var phi_115_: vec3<f32>;

    let _e4 = textureSample(tex_0_texture, constexpr_samp_0_, in_textureCoordinates);
    let _e33 = vec3<f32>(type_12(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e4.x, _e4.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.y, _e4.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.z, _e4.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.w, _e4.w))).x), 0u).f0_.x, type_12(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e4.x, _e4.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.y, _e4.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.z, _e4.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.w, _e4.w))).x), 0u).f0_.y, type_12(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e4.x, _e4.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.y, _e4.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.z, _e4.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e4.w, _e4.w))).x), 0u).f0_.z);
    let _e36 = buf_1_[19];
    let _e37 = bitcast<f32>(_e36);
    let _e50 = vec3<f32>(dot(_e33, vec3<f32>(0.30004883f, 0.58984375f, 0.10998535f)), vec3<f32>().y, vec3<f32>().z);
    let _e55 = vec3<f32>(_e50.x, _e50.x, _e50.x);
    let _e60 = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e37, _e37))).x, vec3<f32>().y, vec3<f32>().z);
    let _e72 = min(vec3<f32>(0.9951172f, 0.9951172f, 0.9951172f), (((_e33 - _e55) * vec3<f32>(_e60.x, _e60.x, _e60.x)) + _e55));
    let _e75 = buf_1_[22];
    let _e76 = bitcast<f32>(_e75);
    if (_e76 > f32()) {
        let _e81 = buf_1_[21];
        let _e82 = bitcast<f32>(_e81);
        let _e90 = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e82, _e82))).x, vec3<f32>().y, vec3<f32>().z);
        let _e99 = (_e76 * 0.1f);
        let _e107 = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e99, _e99))).x, vec3<f32>().y, vec3<f32>().z);
        phi_115_ = (mix(_e72, vec3<f32>(), vec3<f32>(_e90.x, _e90.x, _e90.x)) - vec3<f32>(_e107.x, _e107.x, _e107.x));
    } else {
        let _e117 = buf_1_[23];
        let _e118 = bitcast<f32>(_e117);
        if (_e118 > f32()) {
            let _e123 = buf_1_[20];
            let _e124 = bitcast<f32>(_e123);
            let _e132 = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e124, _e124))).x, vec3<f32>().y, vec3<f32>().z);
            let _e144 = (_e118 * 0.05f);
            let _e152 = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e144, _e144))).x, vec3<f32>().y, vec3<f32>().z);
            phi_115_ = min(vec3<f32>(1f, 1f, 1f), (mix(_e72, vec3<f32>(1f, 1f, 1f), vec3<f32>(_e132.x, _e132.x, _e132.x)) + vec3<f32>(_e152.x, _e152.x, _e152.x)));
        } else {
            phi_115_ = _e72;
        }
    }
    let _e167 = phi_115_;
    let _e170 = buf_1_[24];
    let _e171 = bitcast<f32>(_e170);
    let _e179 = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e171, _e171))).x, vec3<f32>().y, vec3<f32>().z);
    let _e187 = buf_1_[25];
    let _e188 = bitcast<f32>(_e187);
    let _e196 = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e188, _e188))).x, vec3<f32>().y, vec3<f32>().z);
    let _e202 = clamp(_e167, vec3<f32>(_e179.x, _e179.x, _e179.x), vec3<f32>(_e196.x, _e196.x, _e196.x));
    let _e208 = vec4<f32>(_e202.x, _e202.y, _e202.z, f32());
    return vec4<f32>(_e208.x, _e208.y, _e208.z, 1f);
}
