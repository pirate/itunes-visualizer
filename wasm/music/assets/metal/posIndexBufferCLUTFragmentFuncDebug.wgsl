@group(1) @binding(4) 
var<storage> buf_4_: array<u32>;
@group(1) @binding(2) 
var<storage> buf_2_: array<u32>;

@fragment 
fn posIndexBufferCLUTFragmentFuncDebug(@location(0) in_texcoord: vec2<f32>) -> @location(0) vec4<f32> {
    var phi_64_: vec4<f32>;

    let _e4 = buf_2_[1020];
    let _e8 = buf_2_[1021];
    let _e12 = buf_2_[1022];
    let _e16 = buf_2_[1023];
    let _e18 = vec4<f32>(bitcast<f32>(_e4), bitcast<f32>(_e8), bitcast<f32>(_e12), bitcast<f32>(_e16));
    let _e21 = bitcast<u32>(i32(_e18.x));
    let _e30 = bitcast<u32>(i32((f32(bitcast<i32>(_e21)) * in_texcoord.x)));
    let _e36 = bitcast<u32>(i32((f32(bitcast<i32>(bitcast<u32>(i32(_e18.y)))) * in_texcoord.y)));
    if select(bool(), ((_e36 + 4294967285u) < 255u), ((_e30 + 4294967285u) < 99u)) {
        let _e50 = ((266u - _e36) << 2u);
        let _e53 = buf_2_[_e50];
        let _e59 = buf_2_[(_e50 + 1u)];
        let _e65 = buf_2_[(_e50 + 2u)];
        let _e71 = buf_2_[(_e50 + 3u)];
        let _e73 = vec4<f32>(bitcast<f32>(_e53), bitcast<f32>(_e59), bitcast<f32>(_e65), bitcast<f32>(_e71));
        phi_64_ = vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e73.x, _e73.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e73.y, _e73.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e73.z, _e73.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e73.w, _e73.w))).x);
    } else {
        let _e99 = bitcast<u32>(bitcast<i32>(((_e36 * _e21) + _e30)));
        let _e104 = buf_4_[(_e99 >> 2u)];
        let _e115 = ((((_e104 >> ((_e99 & 3u) << 3u)) & 255u) & 255u) << 2u);
        let _e118 = buf_2_[_e115];
        let _e124 = buf_2_[(_e115 + 1u)];
        let _e130 = buf_2_[(_e115 + 2u)];
        let _e136 = buf_2_[(_e115 + 3u)];
        let _e138 = vec4<f32>(bitcast<f32>(_e118), bitcast<f32>(_e124), bitcast<f32>(_e130), bitcast<f32>(_e136));
        phi_64_ = vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e138.x, _e138.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e138.y, _e138.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e138.z, _e138.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e138.w, _e138.w))).x);
    }
    let _e162 = phi_64_;
    return _e162;
}
