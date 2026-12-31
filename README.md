# Modern Chat Plugin Builder

Modern Chat 桌面版的**独立插件打包工具**（Electron + Vue 3 + TypeScript + CSS + Rust DLL）。

用于把前端 JS / Vue / CSS 与 Rust 原生 DLL 打包成加密插件包，输出扩展名为 **`.modernchatplugin`（全称）** 或 **`.modcp`（简称）**，两者均可被主程序加载。

本仓库与主程序分离，不依赖主项目源码，只共享插件包格式规范。

---

## 快速开始

环境要求：Node.js 18+、npm、Rust（cargo，仅在编译 Rust 插件时需要）。

```bash
npm install
npm run build:native   # 编译 builder.dll（打包核心）
npm run dev            # 启动图形化打包工具
```

也可一条命令启动：

```bash
npm start
```

开发模式下 `scripts/dev.mjs` 会先编译主进程与 preload，再启动 Vite 与 Electron 窗口。

本地打包：`npm run dist`（自动编译 Rust 原生库、前端与主进程，再调用 electron-builder 生成当前平台安装包）。

---

## GitHub Actions 自动构建

`.github/workflows/build.yml` 会在所有平台原生架构的托管 runner 上自动编译并打包，生成以下安装包：

| 目标 | Runner | 产物 |
|---|---|---|
| Linux x86_64 | `ubuntu-24.04` | `AppImage`、`deb` |
| Linux arm64 | `ubuntu-24.04-arm` | `AppImage`（electron-builder 的 fpm 无 arm64 版，故不生成 deb） |
| Windows x86_64 | `windows-2025` | `nsis` 安装程序（`.exe`） |
| Windows arm64 | `windows-11-arm` | `nsis` 安装程序（`.exe`） |
| macOS Apple Silicon (arm64) | `macos-15-intel`（交叉编译 `aarch64-apple-darwin`） | `dmg`、`zip` |
| macOS Intel (x64) | `macos-15-intel` | `dmg`、`zip` |

触发方式：

- 在仓库 **Actions** 页手动点击 **Run workflow**，勾选「创建 GitHub Release」即可把全部平台产物发布到一次 Release 中；
- 或推送 `v*` 标签（如 `git tag v0.0.1 && git push origin v0.0.1`），自动创建对应 Release。

构建产物同时作为 workflow Artifacts 保留，可直接在 Actions 运行页下载。

> 各平台会自动编译并附带对应的原生库：Windows `builder.dll`、Linux `libbuilder.so`、macOS `libbuilder.dylib`。macOS 未签名包首次打开如被 Gatekeeper 拦截，可在终端执行 `xattr -cr /Applications/Modern\ Chat\ Plugin\ Builder.app`。

---

## 主要功能

### 1. 图形化打包

- **添加文件**：选择 JS / DLL / CSS / 资源文件，DLL 自动放入 `lib/` 目录
- **导入目录一键打包**：选择含 `manifest.json` 的插件源码目录，自动读取插件信息并打包全部文件
- **校验插件包**：检查已有 `.modernchatplugin` / `.modcp` 的魔数、签名与 manifest 信息
- **权限声明**：勾选插件所需权限，安装时由主程序弹窗征求用户同意

### 2. 直接输入源码（自动配置、编译、打包）

启动时自动检测本机环境（`cargo` 与 `@vue/compiler-sfc` / `esbuild`），不可用时禁用对应按钮并提示原因。

| 输入 | 自动处理 |
|---|---|
| Rust `.rs` 源码 | 生成临时 Cargo 工程（cdylib），执行 `cargo build --release`，产出 DLL 并加入文件清单 |
| Vue `.vue` 源码 | `compileScript` + `compileTemplate` + esbuild 打包，内联 Vue runtime，产出自包含 `index.js` |
| CSS | 直接输入 `style.css` / 替换用 CSS，内联加入清单 |

### 3. 目录编译（Rust / Vue 工程）

- **编译 Rust 目录**：选择含 `Cargo.toml` + `src/lib.rs` 的目录，执行 `cargo build --release`，产出 DLL 并附带 `.rs` / `Cargo.toml` 源码
- **编译 Vue 目录**：选择含 `.vue` 的目录，自动编译入口组件（`Plugin.vue` / `index.vue` / `App.vue` 优先），打包为 `index.js` 并附带 `.vue` 源码

### 4. CSS / 渲染替换与变量白名单

manifest 支持以下可选字段（详见 `插件.md`）：

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "0.0.1",
  "description": "插件说明",
  "permissions": [],
  "entry": {
    "frontend": "index.js",
    "native": "lib/my_plugin.dll",
    "style": "style.css",
    "replace_css": "replace.css",
    "replace_js": "replace.js"
  },
  "render": {
    "vars": ["title", "accentColor"],
    "allow_css_replace": false,
    "allow_js_replace": false,
    "allow_external_url_parse": false
  },
  "allow_data_access": []
}
```

- 渲染变量由**插件 DLL 赋值**（`mc_plugin_render_vars`），主程序不直接提供聊天消息、会话或连接信息
- 只有 `render.vars` 白名单内的变量会在允许的插槽中生效，其余位置一律显示 `null`
- 替换 CSS / JS 运行于隔离沙箱，接触敏感数据需用户明确授权
- `allow_data_access` 用于声明允许访问本插件数据空间的其它插件 ID 或 DLL 名；未声明一律返回 `401`

---

## 插件包格式

`native/mcpg` 实现加密归档格式：

```
MCPG 魔数 + 格式版本 + 插件 ID + nonce
→ deflate 压缩
→ AES-256-GCM 加密（HKDF-SHA256 按插件 ID 派生密钥，AAD 绑定文件头）
→ TOC 目录表 + AEAD 认证 tag
```

先压缩再加密；改动任一字节都会导致 AEAD tag 校验失败。解包不依赖文件后缀，只校验魔数与认证 tag，因此 `.modernchatplugin` 与 `.modcp` 加载行为完全一致。

> `插件.md` 为早期格式设计文档，其中 `.mcpg` 指内部格式代号与魔数；对外文件扩展名已统一为 `.modernchatplugin` / `.modcp`。

---

## 目录结构

```
.
├── src/
│   ├── main/index.ts          # Electron 主进程：文件选择、目录编译、FFI 调用 builder.dll
│   ├── preload/index.ts       # contextBridge 暴露 window.builder
│   └── renderer/src/          # Vue 3 + TS + CSS 图形界面
├── native/
│   ├── mcpg/                  # 加密归档格式库（与宿主共享同一规范）
│   └── builder/               # builder.dll：builder_pack / builder_inspect
├── scripts/dev.mjs            # 开发启动脚本
├── .github/workflows/build.yml # 全平台自动构建与 Release 发布
├── examples/                  # 可直接导入本工具打包的示例
│   ├── hello-plugin/          # 前端 JS + Rust DLL 示例（需先编译得到 lib/hello_plugin.dll）
│   ├── pure-frontend/         # 纯前端插件（无 DLL）
│   ├── rs-dir-demo/           # Rust 目录编译示例（含 mc_plugin_render_vars）
│   └── vue-dir-demo/          # Vue 目录编译示例（含 src/Plugin.vue 与组件）
├── 插件.md                    # 插件包格式设计文档
└── icon.ico / icon.png        # 应用图标
```

---

## 示例说明

### 纯前端插件

`examples/pure-frontend/` 只包含 `manifest.json` 与 `index.js`，用「导入目录」或「添加文件」打包后即为纯前端插件，安装到主程序后**重载页面**即可生效。

### 带 Rust DLL 的插件

`examples/hello-plugin/` 提供 `manifest.json` 与 `index.js`，`entry.native` 指向 `lib/hello_plugin.dll`。DLL 属于编译产物，未随仓库提交，可用以下任一方式生成：

1. 在主程序（或本工具）的「直接输入源码」中粘贴 `examples/rs-dir-demo/src/lib.rs` 编译出 DLL；
2. 或执行 `cd examples/rs-dir-demo && cargo build --release`，把产物 `rs_dir_demo.dll` 放入 `examples/hello-plugin/lib/hello_plugin.dll`。

带 DLL 的插件安装后需要**重启客户端**才能生效。

### Rust 目录编译示例

`examples/rs-dir-demo` 导出 C-ABI 入口 `mc_plugin_init`、`mc_plugin_invoke`、`mc_plugin_render_vars`，演示由 DLL 给渲染变量赋值。

### Vue 目录编译示例

`examples/vue-dir-demo` 包含 `manifest.json`、`src/Plugin.vue` 与 `src/components/Note.vue`，用「编译 Vue 目录」自动产出 `index.js`。

---

## 安全约定

- 插件包全程加密与完整性校验，打包器输出的包只能由配套宿主解析
- 插件数据与主程序核心数据完全隔离；跨插件访问默认 `401`，须目标插件显式授权
- 敏感权限与外部 URL 解析均为风险项，由主程序在安装/运行时弹窗征求用户同意，不同意即拒绝
- 本仓库不包含编译产物、依赖目录与调试文件（见 `.gitignore`）
