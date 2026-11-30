struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) texcoord: vec2<f32>,
}

struct type_9 {
    f0_: vec4<f32>,
    f1_: vec2<f32>,
}

@group(0) @binding(0) 
var<storage> buf_0_: array<u32>;
@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;

@vertex 
fn posTextureCLUTVertexFunc(@builtin(vertex_index) vertex_id: u32) -> VertexOutput {
    let _e5 = buf_0_[(vertex_id * 5u)];
    let _e13 = buf_0_[((vertex_id * 5u) + 1u)];
    let _e21 = buf_0_[((vertex_id * 5u) + 2u)];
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
    let _e136 = buf_0_[((vertex_id * 5u) + 3u)];
    let _e147 = buf_0_[((vertex_id * 5u) + 4u)];
    let _e154 = type_9(((((vec4<f32>(bitcast<f32>(_e54), bitcast<f32>(_e58), bitcast<f32>(_e62), bitcast<f32>(_e66)) * vec4<f32>(_e73.x, _e73.x, _e73.x, _e73.x)) + (vec4<f32>(bitcast<f32>(_e25), bitcast<f32>(_e29), bitcast<f32>(_e33), bitcast<f32>(_e37)) * vec4<f32>(_e44.x, _e44.x, _e44.x, _e44.x))) + (vec4<f32>(bitcast<f32>(_e84), bitcast<f32>(_e88), bitcast<f32>(_e92), bitcast<f32>(_e96)) * vec4<f32>(_e103.x, _e103.x, _e103.x, _e103.x))) + vec4<f32>(bitcast<f32>(_e114), bitcast<f32>(_e118), bitcast<f32>(_e122), bitcast<f32>(_e126))), type_9().f1_);
    let _e157 = type_9(_e154.f0_, vec2<f32>(vec2<f32>(bitcast<f32>(_e136), vec2<f32>().y).x, bitcast<f32>(_e147)));
    return VertexOutput(_e157.f0_, _e157.f1_);
}
