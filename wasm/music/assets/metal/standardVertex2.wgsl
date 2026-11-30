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

@vertex 
fn standardVertex2(@builtin(vertex_index) vertex_id: u32) -> VertexOutput {
    let _e5 = buf_0_[(vertex_id * 5u)];
    let _e13 = buf_0_[((vertex_id * 5u) + 1u)];
    let _e21 = buf_0_[((vertex_id * 5u) + 2u)];
    let _e27 = vec4<f32>(f32(), f32(), f32(), 1f);
    let _e31 = vec4<f32>(bitcast<f32>(_e5), _e27.y, _e27.z, _e27.w);
    let _e35 = vec4<f32>(_e31.x, bitcast<f32>(_e13), _e31.z, _e31.w);
    let _e46 = buf_0_[((vertex_id * 5u) + 3u)];
    let _e57 = buf_0_[((vertex_id * 5u) + 4u)];
    let _e64 = type_9(vec4<f32>(_e35.x, _e35.y, bitcast<f32>(_e21), _e35.w), type_9().f1_);
    let _e67 = type_9(_e64.f0_, vec2<f32>(vec2<f32>(bitcast<f32>(_e46), vec2<f32>().y).x, bitcast<f32>(_e57)));
    return VertexOutput(_e67.f0_, _e67.f1_);
}
