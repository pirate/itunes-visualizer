struct type_12 {
    f0_: vec4<f32>,
    f1_: u32,
}

@group(1) @binding(1) 
var<storage> buf_1_: array<u32>;
@group(1) @binding(2) 
var<storage> buf_2_: array<u32>;
@group(1) @binding(3) 
var<storage> buf_3_: array<u32>;
@group(1) @binding(32) 
var tex_0_source: texture_2d<f32>;
@group(1) @binding(33) 
var tex_1_destination: texture_2d<f32>;
@group(1) @binding(48) 
var constexpr_samp_0_: sampler;

@fragment 
fn rotation_fragment(@location(0) in_textureCoordinates: vec2<f32>, @location(1) @interpolate(flat) in_instanceId: u32) -> @location(0) vec4<f32> {
    var phi_115_: vec3<f32>;
    var phi_91_: vec3<f32>;
    var phi_110_: vec3<f32>;

    let _e5 = buf_2_[0];
    let _e9 = buf_2_[1];
    let _e13 = buf_2_[2];
    let _e15 = vec3<f32>(bitcast<f32>(_e5), bitcast<f32>(_e9), bitcast<f32>(_e13));
    let _e18 = buf_2_[4];
    let _e22 = buf_2_[5];
    let _e26 = buf_2_[6];
    let _e28 = vec3<f32>(bitcast<f32>(_e18), bitcast<f32>(_e22), bitcast<f32>(_e26));
    let _e31 = buf_2_[8];
    let _e35 = buf_2_[9];
    let _e39 = buf_2_[10];
    let _e41 = vec3<f32>(bitcast<f32>(_e31), bitcast<f32>(_e35), bitcast<f32>(_e39));
    let _e44 = buf_2_[12];
    if (bitcast<f32>(_e44) > 0.1f) {
        switch in_instanceId {
            case 0u: {
                phi_91_ = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e15.x, _e15.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e15.y, _e15.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e15.z, _e15.z))).x);
            }
            case 1u: {
                phi_91_ = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e28.x, _e28.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e28.y, _e28.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e28.z, _e28.z))).x);
            }
            case 2u: {
                phi_91_ = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e41.x, _e41.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e41.y, _e41.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e41.z, _e41.z))).x);
            }
            default: {
                phi_91_ = vec3<f32>(1f, 1f, 1f);
            }
        }
    } else {
        let _e106 = textureSample(tex_0_source, constexpr_samp_0_, in_textureCoordinates);
        phi_91_ = vec3<f32>(type_12(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e106.x, _e106.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e106.y, _e106.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e106.z, _e106.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e106.w, _e106.w))).x), 0u).f0_.x, type_12(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e106.x, _e106.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e106.y, _e106.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e106.z, _e106.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e106.w, _e106.w))).x), 0u).f0_.y, type_12(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e106.x, _e106.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e106.y, _e106.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e106.z, _e106.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e106.w, _e106.w))).x), 0u).f0_.z);
    }
    let _e138 = phi_91_;
    let _e141 = buf_1_[17];
    let _e142 = bitcast<f32>(_e141);
    if (_e142 > f32()) {
        let _e147 = buf_3_[0];
        let _e151 = buf_3_[1];
        let _e155 = buf_3_[2];
        let _e157 = vec3<f32>(bitcast<f32>(_e147), bitcast<f32>(_e151), bitcast<f32>(_e155));
        let _e160 = buf_3_[4];
        let _e164 = buf_3_[5];
        let _e168 = buf_3_[6];
        let _e170 = vec3<f32>(bitcast<f32>(_e160), bitcast<f32>(_e164), bitcast<f32>(_e168));
        let _e173 = buf_3_[8];
        let _e177 = buf_3_[9];
        let _e181 = buf_3_[10];
        let _e183 = vec3<f32>(bitcast<f32>(_e173), bitcast<f32>(_e177), bitcast<f32>(_e181));
        let _e186 = buf_3_[12];
        if (bitcast<f32>(_e186) > 0.1f) {
            switch in_instanceId {
                case 0u: {
                    phi_110_ = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e157.x, _e157.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e157.y, _e157.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e157.z, _e157.z))).x);
                }
                case 1u: {
                    phi_110_ = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e170.x, _e170.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e170.y, _e170.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e170.z, _e170.z))).x);
                }
                case 2u: {
                    phi_110_ = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e183.x, _e183.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e183.y, _e183.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e183.z, _e183.z))).x);
                }
                default: {
                    phi_110_ = vec3<f32>(1f, 1f, 1f);
                }
            }
        } else {
            let _e248 = textureSample(tex_1_destination, constexpr_samp_0_, in_textureCoordinates);
            phi_110_ = vec3<f32>(type_12(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e248.x, _e248.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e248.y, _e248.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e248.z, _e248.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e248.w, _e248.w))).x), 0u).f0_.x, type_12(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e248.x, _e248.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e248.y, _e248.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e248.z, _e248.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e248.w, _e248.w))).x), 0u).f0_.y, type_12(vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e248.x, _e248.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e248.y, _e248.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e248.z, _e248.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e248.w, _e248.w))).x), 0u).f0_.z);
        }
        let _e280 = phi_110_;
        let _e288 = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e142, _e142))).x, vec3<f32>().y, vec3<f32>().z);
        phi_115_ = mix(_e280, _e138, vec3<f32>(_e288.x, _e288.x, _e288.x));
    } else {
        phi_115_ = _e138;
    }
    let _e298 = phi_115_;
    let _e301 = buf_1_[19];
    let _e302 = bitcast<f32>(_e301);
    let _e315 = vec3<f32>(dot(_e298, vec3<f32>(0.30004883f, 0.58984375f, 0.10998535f)), vec3<f32>().y, vec3<f32>().z);
    let _e320 = vec3<f32>(_e315.x, _e315.x, _e315.x);
    let _e325 = vec3<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e302, _e302))).x, vec3<f32>().y, vec3<f32>().z);
    let _e332 = (((_e298 - _e320) * vec3<f32>(_e325.x, _e325.x, _e325.x)) + _e320);
    let _e338 = vec4<f32>(_e332.x, _e332.y, _e332.z, f32());
    return vec4<f32>(_e338.x, _e338.y, _e338.z, 1f);
}
