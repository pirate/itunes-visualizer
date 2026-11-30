struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) colour: vec4<f32>,
    @location(1) texcoord: vec2<f32>,
}

struct type_9 {
    f0_: vec4<f32>,
    f1_: vec4<f32>,
    f2_: vec2<f32>,
}

@group(0) @binding(0) 
var<storage> buf_0_: array<u32>;
@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;

@vertex 
fn standardVertexColTex(@builtin(vertex_index) vertex_id: u32) -> VertexOutput {
    let _e5 = buf_0_[(vertex_id * 9u)];
    let _e13 = buf_0_[((vertex_id * 9u) + 1u)];
    let _e21 = buf_0_[((vertex_id * 9u) + 2u)];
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
    let _e136 = buf_0_[((vertex_id * 9u) + 3u)];
    let _e142 = vec4<f32>(bitcast<f32>(_e136), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e149 = buf_0_[((vertex_id * 9u) + 4u)];
    let _e154 = vec4<f32>(_e142.x, bitcast<f32>(_e149), _e142.z, _e142.w);
    let _e161 = buf_0_[((vertex_id * 9u) + 5u)];
    let _e166 = vec4<f32>(_e154.x, _e154.y, bitcast<f32>(_e161), _e154.w);
    let _e173 = buf_0_[((vertex_id * 9u) + 6u)];
    let _e178 = vec4<f32>(_e166.x, _e166.y, _e166.z, bitcast<f32>(_e173));
    let _e206 = buf_0_[((vertex_id * 9u) + 7u)];
    let _e217 = buf_0_[((vertex_id * 9u) + 8u)];
    let _e225 = type_9(((((vec4<f32>(bitcast<f32>(_e54), bitcast<f32>(_e58), bitcast<f32>(_e62), bitcast<f32>(_e66)) * vec4<f32>(_e73.x, _e73.x, _e73.x, _e73.x)) + (vec4<f32>(bitcast<f32>(_e25), bitcast<f32>(_e29), bitcast<f32>(_e33), bitcast<f32>(_e37)) * vec4<f32>(_e44.x, _e44.x, _e44.x, _e44.x))) + (vec4<f32>(bitcast<f32>(_e84), bitcast<f32>(_e88), bitcast<f32>(_e92), bitcast<f32>(_e96)) * vec4<f32>(_e103.x, _e103.x, _e103.x, _e103.x))) + vec4<f32>(bitcast<f32>(_e114), bitcast<f32>(_e118), bitcast<f32>(_e122), bitcast<f32>(_e126))), type_9().f1_, type_9().f2_);
    let _e229 = type_9(_e225.f0_, vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e178.x, _e178.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e178.y, _e178.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e178.z, _e178.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e178.w, _e178.w))).x), _e225.f2_);
    let _e233 = type_9(_e229.f0_, _e229.f1_, vec2<f32>(vec2<f32>(bitcast<f32>(_e206), vec2<f32>().y).x, bitcast<f32>(_e217)));
    return VertexOutput(_e233.f0_, _e233.f1_, _e233.f2_);
}
