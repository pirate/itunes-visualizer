struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) colour: vec4<f32>,
}

struct type_9 {
    f0_: vec4<f32>,
    f1_: f32,
    f2_: vec4<f32>,
}

@group(0) @binding(0) 
var<storage> buf_0_: array<u32>;
@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;

@vertex 
fn spriteVertex(@builtin(vertex_index) vertex_id: u32) -> VertexOutput {
    let _e5 = buf_0_[(vertex_id << 3u)];
    let _e13 = buf_0_[((vertex_id << 3u) + 1u)];
    let _e21 = buf_0_[((vertex_id << 3u) + 2u)];
    let _e25 = buf_1_[0];
    let _e29 = buf_1_[1];
    let _e33 = buf_1_[2];
    let _e37 = buf_1_[3];
    let _e44 = vec4<f32>(bitcast<f32>(_e5), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e54 = buf_1_[4];
    let _e58 = buf_1_[5];
    let _e62 = buf_1_[6];
    let _e66 = buf_1_[7];
    let _e73 = vec4<f32>(bitcast<f32>(_e13), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e84 = buf_1_[8];
    let _e88 = buf_1_[9];
    let _e92 = buf_1_[10];
    let _e96 = buf_1_[11];
    let _e103 = vec4<f32>(bitcast<f32>(_e21), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e114 = buf_1_[12];
    let _e118 = buf_1_[13];
    let _e122 = buf_1_[14];
    let _e126 = buf_1_[15];
    let _e136 = buf_0_[((vertex_id << 3u) + 7u)];
    let _e144 = buf_0_[((vertex_id << 3u) + 3u)];
    let _e150 = vec4<f32>(bitcast<f32>(_e144), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e157 = buf_0_[((vertex_id << 3u) + 4u)];
    let _e162 = vec4<f32>(_e150.x, bitcast<f32>(_e157), _e150.z, _e150.w);
    let _e169 = buf_0_[((vertex_id << 3u) + 5u)];
    let _e174 = vec4<f32>(_e162.x, _e162.y, bitcast<f32>(_e169), _e162.w);
    let _e181 = buf_0_[((vertex_id << 3u) + 6u)];
    let _e186 = vec4<f32>(_e174.x, _e174.y, _e174.z, bitcast<f32>(_e181));
    let _e212 = type_9(((((vec4<f32>(bitcast<f32>(_e54), bitcast<f32>(_e58), bitcast<f32>(_e62), bitcast<f32>(_e66)) * vec4<f32>(_e73.x, _e73.x, _e73.x, _e73.x)) + (vec4<f32>(bitcast<f32>(_e25), bitcast<f32>(_e29), bitcast<f32>(_e33), bitcast<f32>(_e37)) * vec4<f32>(_e44.x, _e44.x, _e44.x, _e44.x))) + (vec4<f32>(bitcast<f32>(_e84), bitcast<f32>(_e88), bitcast<f32>(_e92), bitcast<f32>(_e96)) * vec4<f32>(_e103.x, _e103.x, _e103.x, _e103.x))) + vec4<f32>(bitcast<f32>(_e114), bitcast<f32>(_e118), bitcast<f32>(_e122), bitcast<f32>(_e126))), type_9().f1_, type_9().f2_);
    let _e216 = type_9(_e212.f0_, bitcast<f32>(_e136), _e212.f2_);
    let _e220 = type_9(_e216.f0_, _e216.f1_, vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e186.x, _e186.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e186.y, _e186.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e186.z, _e186.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e186.w, _e186.w))).x));
    return VertexOutput(_e220.f0_, _e220.f2_);
}
