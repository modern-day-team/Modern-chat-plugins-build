use std::ffi::{c_char, CStr};

unsafe fn read_str(p: *const c_char) -> String {
    if p.is_null() { String::new() } else { CStr::from_ptr(p).to_string_lossy().into_owned() }
}

#[no_mangle]
pub extern "C" fn mc_plugin_init(out: *mut c_char, cap: i32) -> i32 {
    let info = b"{\"name\":\"rs-dir-demo\",\"version\":\"0.0.1\"}\0";
    if out.is_null() || cap as usize <= info.len() { return -1; }
    unsafe { std::ptr::copy_nonoverlapping(info.as_ptr(), out as *mut u8, info.len()); }
    info.len() as i32
}

#[no_mangle]
pub extern "C" fn mc_plugin_render_vars(_requested: *const c_char, out: *mut c_char, cap: i32) -> i32 {
    let vars = "{\"title\":\"来自 Rust DLL 的标题\",\"accentColor\":\"#2667d4\"}\0";
    if out.is_null() || cap as usize <= vars.len() { return -1; }
    unsafe { std::ptr::copy_nonoverlapping(vars.as_ptr() as *const u8, out as *mut u8, vars.len()); }
    vars.len() as i32
}

#[no_mangle]
pub extern "C" fn mc_plugin_invoke(
    method: *const c_char, args: *const c_char, out: *mut c_char, cap: i32
) -> i32 {
    let method = unsafe { read_str(method) };
    let args = unsafe { read_str(args) };
    let result = format!("{{\"ok\":true,\"method\":\"{}\",\"args\":{}}}", method, args);
    let bytes = result.as_bytes();
    if out.is_null() || cap as usize <= bytes.len() { return -1; }
    unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), out as *mut u8, bytes.len()); }
    bytes.len() as i32
}
