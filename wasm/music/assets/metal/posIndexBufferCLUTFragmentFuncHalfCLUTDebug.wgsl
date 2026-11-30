@group(1) @binding(4) 
var<storage> buf_4_: array<u32>;
@group(1) @binding(2) 
var<storage> buf_2_: array<u32>;

@fragment 
fn posIndexBufferCLUTFragmentFuncHalfCLUTDebug(@location(0) in_texcoord: vec2<f32>) -> @location(0) vec4<f32> {
    var phi_56_: u32;

    let _e4 = buf_2_[512];
    let _e8 = buf_2_[513];
    let _e10 = vec2<f32>(bitcast<f32>(_e4), bitcast<f32>(_e8));
    let _e13 = bitcast<u32>(i32(_e10.x));
    let _e22 = bitcast<u32>(i32((f32(bitcast<i32>(_e13)) * in_texcoord.x)));
    let _e28 = bitcast<u32>(i32((f32(bitcast<i32>(bitcast<u32>(i32(_e10.y)))) * in_texcoord.y)));
    if select(bool(), ((_e28 + 4294967285u) < 255u), ((_e22 + 4294967285u) < 99u)) {
        phi_56_ = (266u - _e28);
    } else {
        let _e45 = bitcast<u32>(bitcast<i32>(((_e28 * _e13) + _e22)));
        let _e50 = buf_4_[(_e45 >> 2u)];
        phi_56_ = (((_e50 >> ((_e45 & 3u) << 3u)) & 255u) & 255u);
    }
    let _e62 = phi_56_;
    let _e64 = (_e62 << 1u);
    let _e67 = buf_2_[_e64];
    let _e73 = ((_e64 << 2u) + 2u);
    let _e78 = buf_2_[(_e73 >> 2u)];
    let _e79 = unpack2x16float(_e78);
    let _e91 = buf_2_[(_e64 + 1u)];
    let _e97 = ((_e64 << 2u) + 6u);
    let _e102 = buf_2_[(_e97 >> 2u)];
    let _e103 = unpack2x16float(_e102);
    return vec4<f32>(unpack2x16float(_e67).x, select(_e79.x, _e79.y, ((_e73 & 2u) != 0u)), unpack2x16float(_e91).x, select(_e103.x, _e103.y, ((_e97 & 2u) != 0u)));
}
