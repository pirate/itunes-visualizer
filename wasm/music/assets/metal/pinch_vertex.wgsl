struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) textureCoordinates: vec2<f32>,
}

struct type_9 {
    f0_: vec4<f32>,
    f1_: vec2<f32>,
}

@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;

@vertex 
fn pinch_vertex(@location(0) in_position: vec4<f32>, @location(1) in_fromPosition: vec4<f32>, @location(2) in_toPosition: vec4<f32>, @location(3) in_textureCoordinates: vec2<f32>) -> VertexOutput {
    let _e18 = buf_1_[16];
    let _e24 = buf_1_[18];
    let _e28 = acos(sin(((bitcast<f32>(_e18) * 3.1415927f) / bitcast<f32>(_e24))));
    let _e30 = (_e28 * 0.31830987f);
    let _e41 = vec4<f32>(((_e30 * _e30) * (3f - (_e28 * 0.63661975f))), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e48 = mix(in_fromPosition, in_toPosition, vec4<f32>(_e41.x, _e41.x, _e41.x, _e41.x));
    let _e53 = vec4<f32>(f32(), 1f, f32(), f32());
    let _e62 = type_9(vec4<f32>(_e48.x, _e48.y, _e53.x, _e53.y), type_9().f1_);
    let _e65 = type_9(_e62.f0_, (((in_textureCoordinates + vec2<f32>(-0.5f, -0.5f)) * vec2<f32>(0.8f, 0.8f)) + vec2<f32>(0.5f, 0.5f)));
    return VertexOutput(_e65.f0_, _e65.f1_);
}
