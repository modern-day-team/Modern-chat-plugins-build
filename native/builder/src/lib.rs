use mcpg::Manifest;
use std::collections::BTreeMap;
use std::ffi::{c_char, CStr};
use std::fs;

unsafe fn c_str(ptr: *const c_char) -> String {
    if ptr.is_null() {
        return String::new();
    }
    CStr::from_ptr(ptr).to_string_lossy().into_owned()
}

fn write_output(value: &str, out: *mut c_char, cap: i32) -> i32 {
    if out.is_null() || cap <= 0 {
        return -1;
    }
    let bytes = value.as_bytes();
    if bytes.len() > cap as usize {
        return -1;
    }
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out as *mut u8, bytes.len());
    }
    bytes.len() as i32
}

fn decode_percent(input: &str) -> Vec<u8> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

fn hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// 打包：manifest JSON + 文件清单 [{"src":"绝对路径","name":"包内路径"}] → 输出 .modernchatplugin / .modcp
#[no_mangle]
pub extern "C" fn builder_pack(
    manifest_json: *const c_char,
    files_json: *const c_char,
    output: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let manifest_text = unsafe { c_str(manifest_json) };
    let files_text = unsafe { c_str(files_json) };
    let output = unsafe { c_str(output) };

    let manifest: Manifest = match serde_json::from_str(&manifest_text) {
        Ok(m) => m,
        Err(e) => return write_output(&format!("manifest 无效：{}", e), out, cap),
    };
    let entries: Vec<serde_json::Value> = match serde_json::from_str(&files_text) {
        Ok(v) => v,
        Err(e) => return write_output(&format!("文件清单无效：{}", e), out, cap),
    };
    let mut files: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for item in entries {
        let src = item.get("src").and_then(|v| v.as_str()).unwrap_or("");
        let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("");
        if src.is_empty() || name.is_empty() {
            continue;
        }
        if let Some(encoded) = src.strip_prefix("data:text/plain;charset=utf-8,") {
            files.insert(name.to_string(), decode_percent(encoded));
            continue;
        }
        match fs::read(src) {
            Ok(bytes) => { files.insert(name.to_string(), bytes); }
            Err(e) => return write_output(&format!("读取文件 {} 失败：{}", src, e), out, cap),
        }
    }
    let packed = match mcpg::pack(&manifest, &files) {
        Ok(b) => b,
        Err(e) => return write_output(&format!("打包失败：{}", e), out, cap),
    };
    if fs::write(&output, &packed).is_err() {
        return write_output("写入输出文件失败", out, cap);
    }
    let result = serde_json::json!({
        "ok": true,
        "path": output,
        "bytes": packed.len(),
        "count": files.len(),
        "id": manifest.id,
        "name": manifest.name
    });
    write_output(&result.to_string(), out, cap)
}

/// 导出 .modernchatplugin / .modcp 的 manifest（用于校验已有包）
#[no_mangle]
pub extern "C" fn builder_inspect(src: *const c_char, out: *mut c_char, cap: i32) -> i32 {
    let src = unsafe { c_str(src) };
    let data = match fs::read(&src) {
        Ok(d) => d,
        Err(e) => return write_output(&format!("读取失败：{}", e), out, cap),
    };
    match mcpg::unpack(&data) {
        Ok((manifest, files)) => {
            let result = serde_json::json!({
                "ok": true,
                "manifest": manifest,
                "count": files.len()
            });
            write_output(&result.to_string(), out, cap)
        }
        Err(e) => write_output(&format!("校验失败：{}", e), out, cap),
    }
}
