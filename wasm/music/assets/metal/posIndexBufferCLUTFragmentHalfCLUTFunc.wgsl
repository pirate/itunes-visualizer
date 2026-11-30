@group(1) @binding(4) 
var<storage> buf_4_: array<u32>;
@group(1) @binding(2) 
var<storage> buf_2_: array<u32>;

@fragment 
fn posIndexBufferCLUTFragmentHalfCLUTFunc(@location(0) in_texcoord: vec2<f32>) -> @location(0) vec4<f32> {
    let _e4 = buf_2_[512];
    let _e8 = buf_2_[513];
    let _e10 = vec2<f32>(bitcast<f32>(_e4), bitcast<f32>(_e8));
    let _e13 = bitcast<u32>(i32(_e10.x));
    let _e32 = bitcast<u32>(bitcast<i32>(((bitcast<u32>(i32((f32(bitcast<i32>(bitcast<u32>(i32(_e10.y)))) * in_texcoord.y))) * _e13) + bitcast<u32>(i32((f32(bitcast<i32>(_e13)) * in_texcoord.x))))));
    let _e37 = buf_4_[(_e32 >> 2u)];
    let _e48 = ((((_e37 >> ((_e32 & 3u) << 3u)) & 255u) & 255u) << 1u);
    let _e51 = buf_2_[_e48];
    let _e57 = ((_e48 << 2u) + 2u);
    let _e62 = buf_2_[(_e57 >> 2u)];
    let _e63 = unpack2x16float(_e62);
    let _e75 = buf_2_[(_e48 + 1u)];
    let _e81 = ((_e48 << 2u) + 6u);
    let _e86 = buf_2_[(_e81 >> 2u)];
    let _e87 = unpack2x16float(_e86);
    return vec4<f32>(unpack2x16float(_e51).x, select(_e63.x, _e63.y, ((_e57 & 2u) != 0u)), unpack2x16float(_e75).x, select(_e87.x, _e87.y, ((_e81 & 2u) != 0u)));
}
