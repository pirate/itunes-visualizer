struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) colour: vec4<f32>,
}

struct type_9 {
    f0_: vec4<f32>,
    f1_: vec4<f32>,
}

@group(0) @binding(0) 
var<storage> buf_0_: array<u32>;
@group(0) @binding(3) 
var<storage> buf_3_: array<u32>;

@vertex 
fn standardVertexWithInstancesB(@builtin(vertex_index) vertex_id: u32, @builtin(instance_index) instance_id: u32) -> VertexOutput {
    let _e8 = buf_3_[((instance_id * 24u) + 21u)];
    let _e9 = bitcast<f32>(_e8);
    let _e14 = vec4<f32>(_e9, vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e16 = (instance_id * 24u);
    let _e19 = buf_3_[_e16];
    let _e25 = buf_3_[(_e16 + 1u)];
    let _e31 = buf_3_[(_e16 + 2u)];
    let _e37 = buf_3_[(_e16 + 3u)];
    let _e50 = ((instance_id * 24u) + 4u);
    let _e53 = buf_3_[_e50];
    let _e59 = buf_3_[(_e50 + 1u)];
    let _e65 = buf_3_[(_e50 + 2u)];
    let _e71 = buf_3_[(_e50 + 3u)];
    let _e77 = ((instance_id * 24u) + 8u);
    let _e80 = buf_3_[_e77];
    let _e86 = buf_3_[(_e77 + 1u)];
    let _e92 = buf_3_[(_e77 + 2u)];
    let _e98 = buf_3_[(_e77 + 3u)];
    let _e104 = ((instance_id * 24u) + 12u);
    let _e107 = buf_3_[_e104];
    let _e113 = buf_3_[(_e104 + 1u)];
    let _e119 = buf_3_[(_e104 + 2u)];
    let _e125 = buf_3_[(_e104 + 3u)];
    let _e132 = vec4<f32>(_e9, vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e138 = vec4<f32>(_e132.x, _e132.x, _e132.x, _e132.x);
    let _e145 = buf_0_[(vertex_id * 3u)];
    let _e153 = buf_0_[((vertex_id * 3u) + 1u)];
    let _e161 = buf_0_[((vertex_id * 3u) + 2u)];
    let _e167 = vec4<f32>(bitcast<f32>(_e145), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e179 = vec4<f32>(bitcast<f32>(_e153), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e191 = vec4<f32>(bitcast<f32>(_e161), vec4<f32>().y, vec4<f32>().z, vec4<f32>().w);
    let _e205 = ((instance_id * 24u) + 16u);
    let _e208 = buf_3_[_e205];
    let _e214 = buf_3_[(_e205 + 1u)];
    let _e220 = buf_3_[(_e205 + 2u)];
    let _e226 = buf_3_[(_e205 + 3u)];
    let _e228 = vec4<f32>(bitcast<f32>(_e208), bitcast<f32>(_e214), bitcast<f32>(_e220), bitcast<f32>(_e226));
    let _e253 = type_9((((((vec4<f32>(_e14.x, _e14.x, _e14.x, _e14.x) * vec4<f32>(bitcast<f32>(_e19), bitcast<f32>(_e25), bitcast<f32>(_e31), bitcast<f32>(_e37))) * vec4<f32>(_e167.x, _e167.x, _e167.x, _e167.x)) + vec4<f32>(bitcast<f32>(_e107), bitcast<f32>(_e113), bitcast<f32>(_e119), bitcast<f32>(_e125))) + ((vec4<f32>(bitcast<f32>(_e53), bitcast<f32>(_e59), bitcast<f32>(_e65), bitcast<f32>(_e71)) * _e138) * vec4<f32>(_e179.x, _e179.x, _e179.x, _e179.x))) + ((vec4<f32>(bitcast<f32>(_e80), bitcast<f32>(_e86), bitcast<f32>(_e92), bitcast<f32>(_e98)) * _e138) * vec4<f32>(_e191.x, _e191.x, _e191.x, _e191.x))), type_9().f1_);
    let _e256 = type_9(_e253.f0_, vec4<f32>(unpack2x16float(pack2x16float(vec2<f32>(_e228.x, _e228.x))).x, unpack2x16float(pack2x16float(vec2<f32>(_e228.y, _e228.y))).x, unpack2x16float(pack2x16float(vec2<f32>(_e228.z, _e228.z))).x, unpack2x16float(pack2x16float(vec2<f32>(_e228.w, _e228.w))).x));
    return VertexOutput(_e256.f0_, _e256.f1_);
}
