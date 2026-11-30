@group(0) @binding(0) 
var<storage> buf_0_: array<u32>;
@group(0) @binding(1) 
var<storage> buf_1_: array<u32>;
@group(0) @binding(2) 
var<storage, read_write> buf_2_: array<atomic<u32>>;
@group(0) @binding(3) 
var<storage> buf_3_: array<u32>;
@group(0) @binding(63) 
var<storage> grid_size: vec4<u32>;

@compute @workgroup_size(64, 1, 1) 
fn calcDeltaField(@builtin(global_invocation_id) global_id: vec3<u32>) {
    let _e2 = grid_size;
    let _e9 = grid_size;
    let _e15 = grid_size;
    if any(((global_id + vec3<u32>(_e9.w, 0u, 0u)) >= _e15.xyz)) {
        return;
    }
    let _e21 = buf_3_[0];
    let _e25 = buf_3_[1];
    let _e29 = ((global_id + vec3<u32>(_e2.w, 0u, 0u)).x << 1u);
    let _e32 = buf_0_[_e29];
    let _e38 = buf_0_[(_e29 + 1u)];
    let _e40 = vec2<f32>(bitcast<f32>(_e32), bitcast<f32>(_e38));
    let _e57 = u32((((vec2<f32>(bitcast<f32>(_e21), bitcast<f32>(_e25)).x * -2f) + 2f) + f32(u32(((f32(u32(_e40.y)) * vec2<f32>(bitcast<f32>(_e21), bitcast<f32>(_e25)).x) + f32(u32(_e40.x)))))));
    let _e62 = buf_1_[(_e57 >> 2u)];
    let _e73 = (_e57 + 1u);
    let _e78 = buf_1_[(_e73 >> 2u)];
    let _e90 = (_e57 + 2u);
    let _e95 = buf_1_[(_e90 >> 2u)];
    let _e107 = (_e57 + 3u);
    let _e112 = buf_1_[(_e107 >> 2u)];
    let _e124 = (_e57 + 4u);
    let _e129 = buf_1_[(_e124 >> 2u)];
    let _e142 = u32((f32(_e57) + vec2<f32>(bitcast<f32>(_e21), bitcast<f32>(_e25)).x));
    let _e147 = buf_1_[(_e142 >> 2u)];
    let _e159 = (_e142 + 1u);
    let _e164 = buf_1_[(_e159 >> 2u)];
    let _e175 = (_e142 + 2u);
    let _e180 = buf_1_[(_e175 >> 2u)];
    let _e192 = (_e142 + 3u);
    let _e197 = buf_1_[(_e192 >> 2u)];
    let _e209 = (_e142 + 4u);
    let _e214 = buf_1_[(_e209 >> 2u)];
    let _e227 = u32((f32(_e142) + vec2<f32>(bitcast<f32>(_e21), bitcast<f32>(_e25)).x));
    let _e232 = buf_1_[(_e227 >> 2u)];
    let _e244 = (_e227 + 1u);
    let _e249 = buf_1_[(_e244 >> 2u)];
    let _e261 = (_e227 + 2u);
    let _e266 = buf_1_[(_e261 >> 2u)];
    let _e275 = (_e227 + 3u);
    let _e280 = buf_1_[(_e275 >> 2u)];
    let _e292 = (_e227 + 4u);
    let _e297 = buf_1_[(_e292 >> 2u)];
    let _e310 = u32((f32(_e227) + vec2<f32>(bitcast<f32>(_e21), bitcast<f32>(_e25)).x));
    let _e315 = buf_1_[(_e310 >> 2u)];
    let _e327 = (_e310 + 1u);
    let _e332 = buf_1_[(_e327 >> 2u)];
    let _e344 = (_e310 + 2u);
    let _e349 = buf_1_[(_e344 >> 2u)];
    let _e361 = (_e310 + 3u);
    let _e366 = buf_1_[(_e361 >> 2u)];
    let _e378 = (_e310 + 4u);
    let _e383 = buf_1_[(_e378 >> 2u)];
    let _e396 = u32((f32(_e310) + vec2<f32>(bitcast<f32>(_e21), bitcast<f32>(_e25)).x));
    let _e401 = buf_1_[(_e396 >> 2u)];
    let _e413 = (_e396 + 1u);
    let _e418 = buf_1_[(_e413 >> 2u)];
    let _e430 = (_e396 + 2u);
    let _e435 = buf_1_[(_e430 >> 2u)];
    let _e447 = (_e396 + 3u);
    let _e452 = buf_1_[(_e447 >> 2u)];
    let _e464 = (_e396 + 4u);
    let _e469 = buf_1_[(_e464 >> 2u)];
    let _e499 = (((((((((((((_e180 >> ((_e175 & 3u) << 3u)) & 255u) & 255u) + (((_e164 >> ((_e159 & 3u) << 3u)) & 255u) & 255u)) + (((_e197 >> ((_e192 & 3u) << 3u)) & 255u) & 255u)) + (((_e249 >> ((_e244 & 3u) << 3u)) & 255u) & 255u)) + (((_e280 >> ((_e275 & 3u) << 3u)) & 255u) & 255u)) + (((_e332 >> ((_e327 & 3u) << 3u)) & 255u) & 255u)) + (((_e349 >> ((_e344 & 3u) << 3u)) & 255u) & 255u)) + (((_e366 >> ((_e361 & 3u) << 3u)) & 255u) & 255u)) >> 5u) + ((((((_e266 >> ((_e261 & 3u) << 3u)) & 255u) & 255u) >> 1u) & 255u) & 255u)) + (((((((((((((((((((_e78 >> ((_e73 & 3u) << 3u)) & 255u) & 255u) + (((_e62 >> ((_e57 & 3u) << 3u)) & 255u) & 255u)) + (((_e95 >> ((_e90 & 3u) << 3u)) & 255u) & 255u)) + (((_e112 >> ((_e107 & 3u) << 3u)) & 255u) & 255u)) + (((_e129 >> ((_e124 & 3u) << 3u)) & 255u) & 255u)) + (((_e147 >> ((_e142 & 3u) << 3u)) & 255u) & 255u)) + (((_e214 >> ((_e209 & 3u) << 3u)) & 255u) & 255u)) + (((_e232 >> ((_e227 & 3u) << 3u)) & 255u) & 255u)) + (((_e297 >> ((_e292 & 3u) << 3u)) & 255u) & 255u)) + (((_e315 >> ((_e310 & 3u) << 3u)) & 255u) & 255u)) + (((_e383 >> ((_e378 & 3u) << 3u)) & 255u) & 255u)) + (((_e401 >> ((_e396 & 3u) << 3u)) & 255u) & 255u)) + (((_e418 >> ((_e413 & 3u) << 3u)) & 255u) & 255u)) + (((_e435 >> ((_e430 & 3u) << 3u)) & 255u) & 255u)) + (((_e452 >> ((_e447 & 3u) << 3u)) & 255u) & 255u)) + (((_e469 >> ((_e464 & 3u) << 3u)) & 255u) & 255u)) >> 6u));
    let _e512 = (((global_id + vec3<u32>(_e2.w, 0u, 0u)).x & 3u) << 3u);
    atomicAnd((&buf_2_[((global_id + vec3<u32>(_e2.w, 0u, 0u)).x >> 2u)]), ~((255u << _e512)));
    atomicOr((&buf_2_[((global_id + vec3<u32>(_e2.w, 0u, 0u)).x >> 2u)]), (((select(_e499, (_e499 << 4u), (_e499 > 239u)) & 255u) & 255u) << _e512));
    return;
}
