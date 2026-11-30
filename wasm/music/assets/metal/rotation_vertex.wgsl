struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) textureCoordinates: vec2<f32>,
    @location(1) @interpolate(flat) instanceId: u32,
}

struct type_10 {
    f0_: vec4<f32>,
    f1_: vec2<f32>,
    f2_: u32,
}

@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;

@vertex 
fn rotation_vertex(@location(0) in_position: vec4<f32>, @location(1) in_textureCoordinates: vec2<f32>, @builtin(vertex_index) vertex_id: u32, @builtin(instance_index) instance_id: u32) -> VertexOutput {
    var alloca_62_: array<u32, 1>;

    let _e6 = buf_1_[0];
    let _e10 = buf_1_[1];
    let _e14 = buf_1_[2];
    let _e18 = buf_1_[3];
    let _e20 = vec4<f32>(bitcast<f32>(_e6), bitcast<f32>(_e10), bitcast<f32>(_e14), bitcast<f32>(_e18));
    let _e23 = buf_1_[4];
    let _e27 = buf_1_[5];
    let _e31 = buf_1_[6];
    let _e35 = buf_1_[7];
    let _e37 = vec4<f32>(bitcast<f32>(_e23), bitcast<f32>(_e27), bitcast<f32>(_e31), bitcast<f32>(_e35));
    let _e40 = buf_1_[8];
    let _e44 = buf_1_[9];
    let _e48 = buf_1_[10];
    let _e52 = buf_1_[11];
    let _e54 = vec4<f32>(bitcast<f32>(_e40), bitcast<f32>(_e44), bitcast<f32>(_e48), bitcast<f32>(_e52));
    let _e57 = buf_1_[12];
    let _e61 = buf_1_[13];
    let _e65 = buf_1_[14];
    let _e69 = buf_1_[15];
    let _e71 = vec4<f32>(bitcast<f32>(_e57), bitcast<f32>(_e61), bitcast<f32>(_e65), bitcast<f32>(_e69));
    let _e74 = buf_1_[16];
    let _e82 = buf_1_[((instance_id * 20u) + 48u)];
    let _e86 = ((bitcast<f32>(_e74) * 6.2831855f) / bitcast<f32>(_e82));
    alloca_62_[0] = bitcast<u32>(cos(_e86));
    let _e91 = sin(_e86);
    let _e94 = alloca_62_[0];
    let _e95 = bitcast<f32>(_e94);
    let _e101 = vec4<f32>(_e95, vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e106 = vec4<f32>(_e91, vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e112 = vec4<f32>(_e101.x, _e101.x, _e101.x, _e101.x);
    let _e118 = vec4<f32>(-(_e91), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e124 = vec4<f32>(_e118.x, _e118.x, _e118.x, _e118.x);
    let _e126 = ((_e112 * _e20) + (_e124 * _e37));
    let _e132 = vec4<f32>(_e106.x, _e106.x, _e106.x, _e106.x);
    let _e138 = vec4<f32>(_e95, vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e144 = vec4<f32>(_e138.x, _e138.x, _e138.x, _e138.x);
    let _e146 = ((_e144 * _e37) + (_e132 * _e20));
    let _e150 = ((instance_id * 20u) + 32u);
    let _e153 = buf_1_[_e150];
    let _e159 = buf_1_[(_e150 + 1u)];
    let _e165 = buf_1_[(_e150 + 2u)];
    let _e171 = buf_1_[(_e150 + 3u)];
    let _e173 = vec4<f32>(bitcast<f32>(_e153), bitcast<f32>(_e159), bitcast<f32>(_e165), bitcast<f32>(_e171));
    let _e204 = ((((vec4<f32>(_e173.w, _e173.w, _e173.w, _e173.w) * _e71) + (vec4<f32>(_e173.z, _e173.z, _e173.z, _e173.z) * _e54)) + (_e146 * vec4<f32>(_e173.y, _e173.y, _e173.y, _e173.y))) + (_e126 * vec4<f32>(_e173.x, _e173.x, _e173.x, _e173.x)));
    let _e208 = ((instance_id * 20u) + 36u);
    let _e211 = buf_1_[_e208];
    let _e217 = buf_1_[(_e208 + 1u)];
    let _e223 = buf_1_[(_e208 + 2u)];
    let _e229 = buf_1_[(_e208 + 3u)];
    let _e231 = vec4<f32>(bitcast<f32>(_e211), bitcast<f32>(_e217), bitcast<f32>(_e223), bitcast<f32>(_e229));
    let _e262 = ((((_e126 * vec4<f32>(_e231.x, _e231.x, _e231.x, _e231.x)) + (_e146 * vec4<f32>(_e231.y, _e231.y, _e231.y, _e231.y))) + (vec4<f32>(_e231.z, _e231.z, _e231.z, _e231.z) * _e54)) + (vec4<f32>(_e231.w, _e231.w, _e231.w, _e231.w) * _e71));
    let _e266 = ((instance_id * 20u) + 40u);
    let _e269 = buf_1_[_e266];
    let _e275 = buf_1_[(_e266 + 1u)];
    let _e281 = buf_1_[(_e266 + 2u)];
    let _e287 = buf_1_[(_e266 + 3u)];
    let _e289 = vec4<f32>(bitcast<f32>(_e269), bitcast<f32>(_e275), bitcast<f32>(_e281), bitcast<f32>(_e287));
    let _e324 = ((instance_id * 20u) + 44u);
    let _e327 = buf_1_[_e324];
    let _e333 = buf_1_[(_e324 + 1u)];
    let _e339 = buf_1_[(_e324 + 2u)];
    let _e345 = buf_1_[(_e324 + 3u)];
    let _e347 = vec4<f32>(bitcast<f32>(_e327), bitcast<f32>(_e333), bitcast<f32>(_e339), bitcast<f32>(_e345));
    let _e420 = type_10(((((((_e204 * _e132) + (_e262 * _e144)) * vec4<f32>(in_position.y, in_position.y, in_position.y, in_position.y)) + (((((vec4<f32>(_e289.x, _e289.x, _e289.x, _e289.x) * _e126) + (vec4<f32>(_e289.y, _e289.y, _e289.y, _e289.y) * _e146)) + (vec4<f32>(_e289.z, _e289.z, _e289.z, _e289.z) * _e54)) + (vec4<f32>(_e289.w, _e289.w, _e289.w, _e289.w) * _e71)) * vec4<f32>(in_position.z, in_position.z, in_position.z, in_position.z))) + (((_e204 * _e112) + (_e262 * _e124)) * vec4<f32>(in_position.x, in_position.x, in_position.x, in_position.x))) + (((((vec4<f32>(_e347.x, _e347.x, _e347.x, _e347.x) * _e126) + (vec4<f32>(_e347.y, _e347.y, _e347.y, _e347.y) * _e146)) + (vec4<f32>(_e347.z, _e347.z, _e347.z, _e347.z) * _e54)) + (vec4<f32>(_e347.w, _e347.w, _e347.w, _e347.w) * _e71)) * vec4<f32>(in_position.w, in_position.w, in_position.w, in_position.w))), type_10().f1_, type_10().f2_);
    let _e424 = type_10(_e420.f0_, in_textureCoordinates, _e420.f2_);
    let _e428 = type_10(_e424.f0_, _e424.f1_, instance_id);
    return VertexOutput(_e428.f0_, _e428.f1_, _e428.f2_);
}
