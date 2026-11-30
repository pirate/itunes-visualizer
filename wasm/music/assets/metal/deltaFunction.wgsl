@group(0) @binding(63) 
var<storage> grid_size: vec4<u32>;

@compute @workgroup_size(64, 1, 1) 
fn deltaFunction(@builtin(global_invocation_id) global_id: vec3<u32>) {
    let _e2 = grid_size;
    let _e8 = grid_size;
    if any(((global_id + vec3<u32>(_e2.w, 0u, 0u)) >= _e8.xyz)) {
        return;
    }
    return;
}
