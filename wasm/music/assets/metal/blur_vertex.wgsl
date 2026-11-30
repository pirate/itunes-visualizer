struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) textureCoordinates: vec2<f32>,
}

struct type_9 {
    f0_: vec4<f32>,
    f1_: vec2<f32>,
}

@vertex 
fn blur_vertex(@location(0) in_position: vec4<f32>, @location(1) in_textureCoordinates: vec2<f32>) -> VertexOutput {
    let _e5 = type_9(in_position, type_9().f1_);
    let _e8 = type_9(_e5.f0_, in_textureCoordinates);
    return VertexOutput(_e8.f0_, _e8.f1_);
}
