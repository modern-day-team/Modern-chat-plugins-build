use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use flate2::write::{DeflateDecoder, DeflateEncoder};
use flate2::Compression;
use hkdf::Hkdf;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::collections::BTreeMap;
use std::io::Write;

const MAGIC: &[u8; 4] = b"MCPG";
const FORMAT_VERSION: u16 = 1;
const NONCE_LEN: usize = 12;
/// 宿主内置主密钥（开发与本地自定义插件场景）；插件 ID 经 HKDF 派生出每插件独立密钥。
const MASTER_KEY: &[u8; 32] = b"modern-chat-desktop-mcpg-master!";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub permissions: Vec<String>,
    /// 入口声明：前端 JS 与 Rust 侧 DLL 的相对路径
    #[serde(default)]
    pub entry: Entry,
    #[serde(default)]
    pub render: RenderConfig,
    /// 允许访问本插件数据空间的其它插件 ID 或 DLL 名称；未声明则一律 401。
    #[serde(default)]
    pub allow_data_access: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Entry {
    #[serde(default)]
    pub frontend: Option<String>,
    #[serde(default)]
    pub native: Option<String>,
    #[serde(default)]
    pub style: Option<String>,
    /// 替换主页面样式的 CSS 入口（需声明 replaceCss 权限）
    #[serde(default)]
    pub replace_css: Option<String>,
    /// 替换主页面渲染的 JS 入口（需声明 replaceJs 权限，在隔离沙箱中运行）
    #[serde(default)]
    pub replace_js: Option<String>,
}

/// 渲染变量白名单：只有列出的变量可由 DLL 赋值并在指定位置使用，其余一律 null。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RenderConfig {
    #[serde(default)]
    pub vars: Vec<String>,
    #[serde(default)]
    pub allow_css_replace: bool,
    #[serde(default)]
    pub allow_js_replace: bool,
    /// 插件声明要自行解析外部 URL（风险项，安装/运行时需弹窗提醒）。
    #[serde(default)]
    pub allow_external_url_parse: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Toc {
    files: BTreeMap<String, (u64, u64)>,
}

fn derive_key(plugin_id: &str) -> [u8; 32] {
    let hk = Hkdf::<Sha256>::new(Some(b"modern-chat-mcpg-v1"), MASTER_KEY);
    let mut key = [0u8; 32];
    hk.expand(plugin_id.as_bytes(), &mut key)
        .expect("32 bytes is valid for HKDF-SHA256");
    key
}

fn aad(plugin_id: &str, nonce: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&FORMAT_VERSION.to_le_bytes());
    out.extend_from_slice(plugin_id.as_bytes());
    out.extend_from_slice(nonce);
    out
}

/// 打包插件目录为 .modernchatplugin / .modcp：先压缩（deflate），再加密（AES-256-GCM）。
pub fn pack(manifest: &Manifest, files: &BTreeMap<String, Vec<u8>>) -> Result<Vec<u8>, String> {
    let manifest_bytes = serde_json::to_vec(manifest).map_err(|e| e.to_string())?;
    let mut raw = Vec::new();
    raw.extend_from_slice(&(manifest_bytes.len() as u32).to_le_bytes());
    raw.extend_from_slice(&manifest_bytes);

    let mut toc = Toc { files: BTreeMap::new() };
    let data_start = raw.len() as u64;
    let mut offset = 0u64;
    for (name, bytes) in files {
        toc.files.insert(name.clone(), (data_start + offset, bytes.len() as u64));
        raw.extend_from_slice(bytes);
        offset += bytes.len() as u64;
    }
    let toc_bytes = serde_json::to_vec(&toc).map_err(|e| e.to_string())?;
    raw.extend_from_slice(&toc_bytes);
    raw.extend_from_slice(&(toc_bytes.len() as u32).to_le_bytes());

    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(&raw).map_err(|e| e.to_string())?;
    let compressed = encoder.finish().map_err(|e| e.to_string())?;

    let mut nonce = [0u8; NONCE_LEN];
    rand::rngs::OsRng.fill_bytes(&mut nonce);
    let cipher = Aes256Gcm::new_from_slice(&derive_key(&manifest.id)).map_err(|e| e.to_string())?;
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload { msg: &compressed, aad: &aad(&manifest.id, &nonce) },
        )
        .map_err(|e| format!("加密失败：{}", e))?;

    let mut out = Vec::new();
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&FORMAT_VERSION.to_le_bytes());
    out.extend_from_slice(&(manifest.id.len() as u16).to_le_bytes());
    out.extend_from_slice(manifest.id.as_bytes());
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

/// 解包 .modernchatplugin / .modcp：校验魔数/版本 → AEAD 解密认证 → 解压 → 读取 TOC 与文件。
pub fn unpack(data: &[u8]) -> Result<(Manifest, BTreeMap<String, Vec<u8>>), String> {
    if data.len() < 4 + 2 + 2 + NONCE_LEN + 16 {
        return Err("文件过短，不是有效的 .modernchatplugin / .modcp".into());
    }
    if &data[0..4] != MAGIC {
        return Err("魔数校验失败，不是 .modernchatplugin / .modcp 插件包".into());
    }
    let version = u16::from_le_bytes([data[4], data[5]]);
    if version != FORMAT_VERSION {
        return Err(format!("不支持的 .modernchatplugin / .modcp 版本：{}", version));
    }
    let id_len = u16::from_le_bytes([data[6], data[7]]) as usize;
    let id_start = 8;
    let id_end = id_start + id_len;
    if data.len() < id_end + NONCE_LEN + 16 {
        return Err("文件头损坏".into());
    }
    let plugin_id = std::str::from_utf8(&data[id_start..id_end])
        .map_err(|_| "插件 ID 不是合法 UTF-8".to_string())?;
    let nonce = &data[id_end..id_end + NONCE_LEN];
    let ciphertext = &data[id_end + NONCE_LEN..];

    let cipher = Aes256Gcm::new_from_slice(&derive_key(plugin_id)).map_err(|e| e.to_string())?;
    let compressed = cipher
        .decrypt(Nonce::from_slice(nonce), Payload { msg: ciphertext, aad: &aad(plugin_id, nonce) })
        .map_err(|_| "解密失败：密钥不匹配或内容被篡改".to_string())?;

    let mut decoder = DeflateDecoder::new(Vec::new());
    decoder.write_all(&compressed).map_err(|e| format!("解压失败：{}", e))?;
    let raw = decoder.finish().map_err(|e| format!("解压失败：{}", e))?;

    if raw.len() < 4 {
        return Err("归档内容损坏".into());
    }
    let manifest_len = u32::from_le_bytes(raw[0..4].try_into().unwrap()) as usize;
    if raw.len() < 4 + manifest_len + 4 {
        return Err("元数据区损坏".into());
    }
    let manifest: Manifest = serde_json::from_slice(&raw[4..4 + manifest_len])
        .map_err(|e| format!("manifest 解析失败：{}", e))?;
    if manifest.id != plugin_id {
        return Err("插件 ID 与元数据区不一致".into());
    }

    // TOC 位于数据区之后、raw 末尾：最后 4 字节是 TOC 长度，之前是 TOC 内容
    if raw.len() < 4 + manifest_len + 4 {
        return Err("目录表损坏".into());
    }
    let toc_len_pos = raw.len() - 4;
    let toc_len = u32::from_le_bytes(raw[toc_len_pos..].try_into().unwrap()) as usize;
    let toc_end = toc_len_pos;
    let toc_start = toc_end.checked_sub(toc_len).ok_or("目录表损坏")?;
    if toc_start < 4 + manifest_len {
        return Err("目录表损坏".into());
    }
    let toc: Toc = serde_json::from_slice(&raw[toc_start..toc_end])
        .map_err(|e| format!("目录表解析失败：{}", e))?;

    let mut files = BTreeMap::new();
    for (name, (offset, len)) in toc.files {
        let start = offset as usize;
        let end = start + len as usize;
        if end > raw.len() {
            return Err(format!("文件 {} 越界", name));
        }
        files.insert(name, raw[start..end].to_vec());
    }
    Ok((manifest, files))
}
