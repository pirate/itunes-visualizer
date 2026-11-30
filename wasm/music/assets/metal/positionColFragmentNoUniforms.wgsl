@fragment 
fn positionColFragmentNoUniforms(@location(0) in_colour: vec4<f32>) -> @location(0) vec4<f32> {
    return in_colour;
}
