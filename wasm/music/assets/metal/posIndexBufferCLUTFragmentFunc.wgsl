@group(1) @binding(4) 
var<storage> buf_4_: array<u32>;
@group(1) @binding(2) 
var<storage> buf_2_: array<u32>;

@fragment 
fn posIndexBufferCLUTFragmentFunc(@location(0) in_texcoord: vec2<f32>) -> @location(0) vec4<f32> {
    let _e4 = buf_2_[1024];
    let _e8 = buf_2_[1025];
    let _e10 = vec2<f32>(bitcast<f32>(_e4), bitcast<f32>(_e8));
    let _e13 = bitcast<u32>(i32(_e10.x));
    let _e32 = bitcast<u32>(bitcast<i32>(((bitcast<u32>(i32((f32(bitcast<i32>(bitcast<u32>(i32(_e10.y)))) * in_texcoord.y))) * _e13) + bitcast<u32>(i32((f32(bitcast<i32>(_e13)) * in_texcoord.x))))));
    let _e37 = buf_4_[(_e32 >> 2u)];
    let _e48 = ((((_e37 >> ((_e32 & 3u) << 3u)) & 255u) & 255u) << 2u);
    let _e51 = buf_2_[_e48];
    let _e57 = buf_2_[(_e48 + 1u)];
    let _e63 = buf_2_[(_e48 + 2u)];
    let _e69 = buf_2_[(_e48 + 3u)];
    let _e71 = vec4<f32>(bitcast<f32>(_e51), bitcast<f32>(_e57), bitcast<f32>(_e63), bitcast<f32>(_e69));
    return vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e71.x, _e71.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e71.y, _e71.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e71.z, _e71.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e71.w, _e71.w))).x);
}
