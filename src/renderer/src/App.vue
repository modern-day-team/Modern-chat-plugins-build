<script setup lang="ts">
import { computed, ref } from 'vue'

interface PackFile { src: string; name: string }
interface Manifest {
  id: string
  name: string
  version: string
  description: string
  permissions: string[]
  entry: {
    frontend?: string
    native?: string
    style?: string
    replace_css?: string
    replace_js?: string
  }
  render?: {
    vars: string[]
    allow_css_replace?: boolean
    allow_js_replace?: boolean
    allow_external_url_parse?: boolean
  }
  allow_data_access?: string[]
}

const id = ref('')
const name = ref('')
const version = ref('0.0.1')
const description = ref('')
const permissions = ref<string[]>([])
const files = ref<PackFile[]>([])
const tip = ref<{ text: string; error: boolean } | null>(null)
const packing = ref(false)
const bridge = window.builder

const env = ref({ rust: false, rustVersion: '', vue: false, vueVersion: '' })
const rsSource = ref('')
const vueSource = ref('')
const cssSource = ref('')
const replaceCssSource = ref('')
const replaceJsSource = ref('')
const renderVars = ref('')
const allowCssReplace = ref(false)
const allowJsReplace = ref(false)
const allowExternalUrls = ref(false)
const dataAccess = ref('')
const compiling = ref<'rs' | 'vue' | null>(null)

const EXAMPLE_RS_CODE = `use std::ffi::c_char;

#[no_mangle]
pub extern "C" fn mc_plugin_init(out: *mut c_char, cap: i32) -> i32 {
    let info = b"{\\"name\\":\\"my-plugin\\",\\"version\\":\\"0.0.1\\"}\\0";
    if out.is_null() || cap as usize <= info.len() { return -1; }
    unsafe { std::ptr::copy_nonoverlapping(info.as_ptr(), out as *mut u8, info.len()); }
    info.len() as i32
}

#[no_mangle]
pub extern "C" fn mc_plugin_invoke(
    method: *const c_char, args: *const c_char, out: *mut c_char, cap: i32
) -> i32 {
    let _ = unsafe { (method, args) };
    let result = b"{\\"ok\\":true,\\"message\\":\\"pong\\"}\\0";
    if out.is_null() || cap as usize <= result.len() { return -1; }
    unsafe { std::ptr::copy_nonoverlapping(result.as_ptr(), out as *mut u8, result.len()); }
    result.len() as i32
}`

const EXAMPLE_VUE_CODE = [
  '<script setup>',
  "import { ref, getCurrentInstance } from 'vue'",
  "const api = getCurrentInstance()?.appContext.config.globalProperties.$pluginApi",
  'const count = ref(0)',
  '<' + '/script>',
  '',
  '<template>',
  '  <div class="demo">',
  '    <h3>Vue 插件</h3>',
  "    <button @click=\"count++; api?.toast('点击 ' + count)\">点击 {{ count }}</button>",
  '  </div>',
  '<' + '/template>',
  '',
  '<style>',
  '.demo { padding: 12px; color: #e8eaed; }',
  '<' + '/style>'
].join('\n')

bridge.detectEnv().then((res) => { env.value = res })

function addFile(file: PackFile) {
  const idx = files.value.findIndex((f) => f.name === file.name)
  if (idx >= 0) files.value.splice(idx, 1, file)
  else files.value.push(file)
}

async function compileDir(kind: 'rs' | 'vue') {
  const res = kind === 'rs' ? await bridge.compileRsDir() : await bridge.compileVueDir()
  tip.value = { text: res.message, error: !res.ok }
  if (res.ok && res.file) {
    addFile(res.file)
    for (const f of res.extra || []) {
      if (!files.value.some((x) => x.name === f.name)) files.value.push(f)
    }
  }
}

async function compileRs() {
  if (!id.value.trim()) {
    tip.value = { text: '请先填写插件 ID', error: true }
    return
  }
  compiling.value = 'rs'
  try {
    const res = await bridge.compileRs(id.value.trim(), rsSource.value)
    tip.value = { text: res.message, error: !res.ok }
    if (res.ok && res.file) addFile(res.file)
  } finally {
    compiling.value = null
  }
}

async function compileVue() {
  if (!id.value.trim()) {
    tip.value = { text: '请先填写插件 ID', error: true }
    return
  }
  compiling.value = 'vue'
  try {
    const res = await bridge.compileVue(id.value.trim(), vueSource.value)
    tip.value = { text: res.message, error: !res.ok }
    if (res.ok && res.file) addFile(res.file)
  } finally {
    compiling.value = null
  }
}

const ALL_PERMISSIONS = [
  { key: 'ui:host', label: '宿主界面（toast / 导航）' },
  { key: 'ui:panel', label: '侧边面板' },
  { key: 'ui:actions', label: '消息动作' },
  { key: 'ui:page', label: '独立页面' },
  { key: 'ui:theme', label: '主题' },
  { key: 'conv:read', label: '读取会话（敏感）' },
  { key: 'conv:write', label: '修改会话（敏感）' },
  { key: 'message:read', label: '读取聊天消息（敏感）' },
  { key: 'message:send', label: '发送消息（敏感）' },
  { key: 'storage', label: '存储（敏感）' },
  { key: 'net', label: '网络请求（敏感）' }
]

const hasDll = computed(() => files.value.some((f) => /\.(dll|so|dylib)$/i.test(f.name)))
const hasFrontend = computed(() => files.value.some((f) => /\.js$/i.test(f.name)))

const manifest = computed<Manifest>(() => ({
  id: id.value.trim(),
  name: name.value.trim(),
  version: version.value.trim() || '0.0.1',
  description: description.value.trim(),
  permissions: permissions.value,
  entry: {
    frontend: files.value.find((f) => /\.js$/i.test(f.name))?.name,
    native: files.value.find((f) => /\.(dll|so|dylib)$/i.test(f.name))?.name,
    style: files.value.find((f) => f.name === 'style.css')?.name,
    replace_css: allowCssReplace.value ? 'replace.css' : undefined,
    replace_js: allowJsReplace.value ? 'replace.js' : undefined
  },
  render: {
    vars: renderVars.value.split(',').map((s) => s.trim()).filter(Boolean),
    allow_css_replace: allowCssReplace.value,
    allow_js_replace: allowJsReplace.value,
    allow_external_url_parse: allowExternalUrls.value
  },
  allow_data_access: dataAccess.value.split(',').map((s) => s.trim()).filter(Boolean)
}))

const EXAMPLE_TREE = `my-plugin/
├── manifest.json          # 必需：id / name / version / description / permissions / entry
├── index.js               # 前端入口：export async function mount(container, api) {}
└── lib/
    └── my_plugin.dll      # 可选：Rust cdylib，导出 mc_plugin_init / mc_plugin_invoke

纯前端插件只需 manifest.json + index.js，不需要 lib/ 与 DLL。`

const EXAMPLE_MANIFEST = `{
  "id": "hello-plugin",
  "name": "Hello Plugin",
  "version": "0.0.1",
  "description": "示例插件",
  "permissions": [],
  "entry": {
    "frontend": "index.js",
    "native": "lib/hello_plugin.dll"
  }
}`

const EXAMPLE_JS = `export async function mount(container, api) {
  const btn = document.createElement('button')
  btn.textContent = '点我'
  btn.onclick = () => api.toast('Hello from plugin')
  container.appendChild(btn)
}`

const EXAMPLE_RS = `#[no_mangle]
pub extern "C" fn mc_plugin_init(out: *mut c_char, cap: i32) -> i32 { /* 写入 JSON 信息 */ }
#[no_mangle]
pub extern "C" fn mc_plugin_invoke(method: *const c_char, args: *const c_char,
                                   out: *mut c_char, cap: i32) -> i32 { /* 返回 JSON */ }`

function togglePermission(key: string) {
  const idx = permissions.value.indexOf(key)
  if (idx >= 0) permissions.value.splice(idx, 1)
  else permissions.value.push(key)
}

async function pickFiles() {
  const picked = await window.builder.pickFiles()
  for (const p of picked) {
    if (!files.value.some((f) => f.name === p.name)) files.value.push(p)
  }
  tip.value = { text: `已添加 ${picked.length} 个文件`, error: false }
}

async function pickDir() {
  const res = await window.builder.pickDir()
  if (!res) return
  if (res.error) {
    tip.value = { text: res.error, error: true }
    return
  }
  if (res.manifest) {
    id.value = res.manifest.id
    name.value = res.manifest.name
    version.value = res.manifest.version || '0.0.1'
    description.value = res.manifest.description || ''
    permissions.value = [...(res.manifest.permissions || [])]
    renderVars.value = (res.manifest.render?.vars || []).join(', ')
    allowCssReplace.value = Boolean(res.manifest.render?.allow_css_replace)
    allowJsReplace.value = Boolean(res.manifest.render?.allow_js_replace)
    allowExternalUrls.value = Boolean(res.manifest.render?.allow_external_url_parse)
    dataAccess.value = (res.manifest.allow_data_access || []).join(', ')
  }
  files.value = res.files || []
  tip.value = {
    text: `已载入目录，共 ${files.value.length} 个文件；${hasFrontend.value ? '含前端 JS' : '无前端 JS'}，${hasDll.value ? '含 Rust DLL' : '纯前端插件'}`,
    error: false
  }
}

async function inspect() {
  const res = await window.builder.inspect()
  if (!res.ok) {
    tip.value = { text: res.message || '校验失败', error: true }
    return
  }
  tip.value = {
    text: `校验通过：${res.manifest?.name}（${res.manifest?.id}），共 ${res.count} 个文件，AEAD 认证完整`,
    error: false
  }
}

function removeFile(index: number) {
  files.value.splice(index, 1)
}

function syncCss(emit: 'style' | 'replaceCss' | 'replaceJs') {
  const name = emit === 'style' ? 'style.css' : emit === 'replaceCss' ? 'replace.css' : 'replace.js'
  const content = emit === 'style' ? cssSource.value : emit === 'replaceCss' ? replaceCssSource.value : replaceJsSource.value
  const idx = files.value.findIndex((f) => f.name === name)
  if (!content.trim()) {
    if (idx >= 0) files.value.splice(idx, 1)
    return
  }
  const encoded = `data:text/plain;charset=utf-8,${encodeURIComponent(content)}`
  const entry = { src: encoded, name }
  if (idx >= 0) files.value.splice(idx, 1, entry)
  else files.value.push(entry)
  tip.value = { text: `${name} 已加入文件清单`, error: false }
}

async function pack() {
  if (!manifest.value.id || !manifest.value.name) {
    tip.value = { text: '请填写插件 ID 和名称', error: true }
    return
  }
  if (!files.value.length) {
    tip.value = { text: '请至少添加一个前端 JS 或 DLL 文件', error: true }
    return
  }
  packing.value = true
  try {
    const res = await window.builder.pack(manifest.value, files.value)
    if (res.ok) {
      tip.value = {
        text: `打包完成：${res.path}\n大小 ${((res.bytes ?? 0) / 1024).toFixed(1)} KB，共 ${res.count} 个文件（先 deflate 压缩再 AES-256-GCM 加密）\n\n安装提示：${hasDll.value ? '带 DLL 的插件安装后需重启客户端才能生效' : '纯前端插件安装后重载页面即可生效'}`,
        error: false
      }
    } else if (res.message) {
      tip.value = { text: res.message, error: true }
    }
  } catch (err) {
    tip.value = { text: err instanceof Error ? err.message : '打包失败', error: true }
  } finally {
    packing.value = false
  }
}
</script>

<template>
  <div class="shell">
    <header class="titlebar">
      <div class="titlebar__brand">
        <img src="/icon.png" alt="" width="18" height="18" />
        <span>Modern Chat 插件打包工具</span>
        <span class="titlebar__ver">v0.0.1</span>
      </div>
      <div class="titlebar__controls">
        <button type="button" class="ctrl" title="最小化" @click="bridge.minimize()">
          <svg viewBox="0 0 12 12"><path d="M2 6h8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" /></svg>
        </button>
        <button type="button" class="ctrl ctrl--close" title="关闭" @click="bridge.close()">
          <svg viewBox="0 0 12 12"><path d="M2.75 2.75l6.5 6.5M9.25 2.75l-6.5 6.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" /></svg>
        </button>
      </div>
    </header>

    <main class="body">
      <section class="card">
        <div class="card__head">
          <h2>一键导入目录 / 校验已有包</h2>
          <div class="row">
            <button type="button" class="btn btn--primary" @click="pickDir">选择插件目录</button>
            <button type="button" class="btn btn--outline" @click="inspect">校验插件包</button>
          </div>
        </div>
        <p class="hint">目录需包含 manifest.json；会自动读取插件信息与全部文件，再点「生成插件包」即可（输出 .modernchatplugin，也可选 .modcp）。</p>
        <pre class="code">{{ EXAMPLE_TREE }}</pre>
      </section>

      <section class="card">
        <h2>插件信息</h2>
        <div class="form-grid">
          <label>插件 ID <input v-model="id" placeholder="hello-plugin" /></label>
          <label>名称 <input v-model="name" placeholder="Hello Plugin" /></label>
          <label>版本 <input v-model="version" placeholder="0.0.1" /></label>
          <label class="full">描述 <input v-model="description" placeholder="插件用途说明" /></label>
        </div>

        <div class="perm-title">渲染变量白名单（由插件 DLL 赋值，仅列出的变量可用，其余一律 null）</div>
        <label class="full-field">
          <input v-model="renderVars" placeholder="例如：title, subtitle, accentColor" />
        </label>

        <div class="perm-title">主页面替换（替换内容运行在隔离沙箱，仍不可直接读取核心数据）</div>
        <div class="perm-grid">
          <label class="perm-item"><input v-model="allowCssReplace" type="checkbox" /> <span>允许替换主页面 CSS</span></label>
          <label class="perm-item"><input v-model="allowJsReplace" type="checkbox" /> <span>允许替换主页面 JS</span></label>
          <label class="perm-item"><input v-model="allowExternalUrls" type="checkbox" /> <span>声明解析外部 URL（弹窗提醒）</span></label>
        </div>

        <div class="perm-title">允许访问本插件数据空间的其它插件 ID / DLL 名（留空则全部拒绝返回 401）</div>
        <label class="full-field">
          <input v-model="dataAccess" placeholder="例如：other-plugin, other.dll" />
        </label>

        <div class="perm-title">权限声明（敏感权限安装时会弹窗征求用户同意）</div>
        <div class="perm-grid">
          <label v-for="p in ALL_PERMISSIONS" :key="p.key" class="perm-item">
            <input type="checkbox" :checked="permissions.includes(p.key)" @change="togglePermission(p.key)" />
            <span>{{ p.label }}</span>
          </label>
        </div>
      </section>

      <section class="card">
        <div class="card__head">
          <h2>源码直输 / 目录编译（自动配置并打包）</h2>
          <div class="row">
            <button type="button" class="btn btn--outline" :disabled="!env.rust" @click="compileDir('rs')">编译 Rust 目录</button>
            <button type="button" class="btn btn--outline" :disabled="!env.vue" @click="compileDir('vue')">编译 Vue 目录</button>
          </div>
        </div>
        <p class="hint">两种模式：① 选择 Rust（含 Cargo.toml + src/lib.rs）或 Vue（含 .vue 入口）工程目录一键编译；② 直接粘贴源码编译。Vue 会自动内联 Vue runtime，无需额外配置。</p>
        <div class="row" style="margin-bottom: 10px">
          <span class="env" :class="{ ok: env.rust }">Rust：{{ env.rust ? env.rustVersion : '不可用（未检测到 cargo）' }}</span>
          <span class="env" :class="{ ok: env.vue }">Vue：{{ env.vue ? `编译器 v${env.vueVersion}` : '不可用' }}</span>
        </div>

        <div class="src-row">
          <div class="src-col">
            <div class="src-head">
              <span>Rust 源码（lib.rs）</span>
              <button type="button" class="btn btn--outline" :disabled="!env.rust || compiling !== null || !rsSource.trim()" @click="compileRs">
                {{ compiling === 'rs' ? '编译中…' : '编译为 DLL' }}
              </button>
            </div>
            <textarea v-model="rsSource" class="editor" spellcheck="false" :placeholder="EXAMPLE_RS_CODE"></textarea>
            <button type="button" class="link" @click="rsSource = EXAMPLE_RS_CODE">填入 Rust 示例</button>
          </div>

          <div class="src-col">
            <div class="src-head">
              <span>Vue 源码（Plugin.vue）</span>
              <button type="button" class="btn btn--outline" :disabled="!env.vue || compiling !== null || !vueSource.trim()" @click="compileVue">
                {{ compiling === 'vue' ? '编译中…' : '编译为 JS' }}
              </button>
            </div>
            <textarea v-model="vueSource" class="editor" spellcheck="false" :placeholder="EXAMPLE_VUE_CODE"></textarea>
            <button type="button" class="link" @click="vueSource = EXAMPLE_VUE_CODE">填入 Vue 示例</button>
          </div>
        </div>

        <div class="src-row" style="margin-top: 12px">
          <div class="src-col">
            <div class="src-head">
              <span>插件 CSS（style.css）</span>
              <button type="button" class="btn btn--outline" :disabled="!cssSource.trim()" @click="syncCss('style')">加入清单</button>
            </div>
            <textarea v-model="cssSource" class="editor editor--sm" spellcheck="false" placeholder=".demo { padding: 12px; }"></textarea>
          </div>
          <div class="src-col">
            <div class="src-head">
              <span>替换主页面 CSS / JS（需勾选上方允许）</span>
              <div class="row">
                <button type="button" class="btn btn--outline" :disabled="!replaceCssSource.trim()" @click="syncCss('replaceCss')">CSS</button>
                <button type="button" class="btn btn--outline" :disabled="!replaceJsSource.trim()" @click="syncCss('replaceJs')">JS</button>
              </div>
            </div>
            <textarea v-model="replaceCssSource" class="editor editor--sm" spellcheck="false" placeholder="替换用 CSS"></textarea>
            <textarea v-model="replaceJsSource" class="editor editor--sm" spellcheck="false" placeholder="export function mount(container, api) {}"></textarea>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card__head">
          <h2>插件文件</h2>
          <button type="button" class="btn btn--outline" @click="pickFiles">添加文件</button>
        </div>
        <p class="hint">纯前端插件只放 index.js；带 Rust 内核的插件再放 DLL（导出 mc_plugin_init / mc_plugin_invoke）。</p>
        <p v-if="!files.length" class="empty">尚未添加文件</p>
        <div v-for="(f, i) in files" :key="f.src" class="file-row">
          <span class="file-row__name">{{ f.name }}</span>
          <span class="file-row__src">{{ f.src }}</span>
          <button type="button" class="btn btn--danger-outline" @click="removeFile(i)">移除</button>
        </div>
        <div class="pack-bar">
          <span class="pack-bar__summary">
            {{ hasFrontend ? '含前端 JS' : '无前端 JS' }} · {{ hasDll ? '含 Rust DLL（安装需重启客户端）' : '纯前端插件（安装后重载页面）' }}
          </span>
          <button type="button" class="btn btn--primary" :disabled="packing" @click="pack">
            {{ packing ? '打包中…' : '生成插件包' }}
          </button>
        </div>
      </section>

      <p v-if="tip" class="tip" :class="{ 'is-error': tip.error }">{{ tip.text }}</p>

      <section class="card">
        <h2>源码示例</h2>
        <div class="example">
          <h3>manifest.json</h3>
          <pre class="code">{{ EXAMPLE_MANIFEST }}</pre>
          <h3>index.js（前端入口）</h3>
          <pre class="code">{{ EXAMPLE_JS }}</pre>
          <h3>Rust 侧 DLL（可选）</h3>
          <pre class="code">{{ EXAMPLE_RS }}</pre>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.shell { height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
.titlebar {
  height: 40px; flex: none; display: flex; align-items: center; justify-content: space-between;
  padding-left: 14px; background: var(--surface); border-bottom: 1px solid var(--hairline);
  -webkit-app-region: drag; user-select: none;
}
.titlebar__brand { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
.titlebar__ver { font-size: 11px; color: var(--muted); font-weight: 400; }
.titlebar__controls { display: flex; -webkit-app-region: no-drag; height: 100%; }
.ctrl { width: 44px; height: 100%; border: 0; background: transparent; color: var(--muted); cursor: pointer; display: grid; place-items: center; }
.ctrl svg { width: 12px; height: 12px; }
.ctrl:hover { background: var(--secondary); color: var(--fg); }
.ctrl--close:hover { background: #e81123; color: #fff; }

.body { flex: 1; overflow-y: auto; max-width: 900px; width: 100%; margin: 0 auto; padding: 20px 24px 48px; display: flex; flex-direction: column; gap: 16px; }
.card { background: var(--surface); border: 1px solid var(--hairline); border-radius: 10px; padding: 18px 20px; }
.card__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.row { display: flex; gap: 8px; }
h2 { margin: 0 0 4px; font-size: 15px; font-weight: 600; }
.hint { margin: 0 0 10px; font-size: 12px; line-height: 1.5; color: var(--muted); }
.code { margin: 8px 0 0; padding: 12px; border-radius: 6px; background: var(--secondary); font: 12px/1.6 Consolas, "Courier New", monospace; white-space: pre-wrap; overflow-x: auto; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 12px; }
.form-grid label { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--muted); }
.form-grid label.full { grid-column: 1 / -1; }
.form-grid input { height: 34px; padding: 0 10px; border: 1px solid var(--hairline); border-radius: 5px; background: var(--secondary); color: var(--fg); font: inherit; font-size: 13px; outline: 0; }
.form-grid input:focus { border-color: var(--brand); }
.perm-title { margin: 16px 0 8px; font-size: 12px; font-weight: 600; color: var(--muted); }
.perm-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.perm-item { display: flex; align-items: center; gap: 6px; font-size: 12px; cursor: pointer; }
.file-row { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--hairline); font-size: 12px; }
.file-row__name { font-weight: 600; min-width: 160px; }
.file-row__src { flex: 1; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pack-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--hairline); }
.pack-bar__summary { font-size: 12px; color: var(--muted); }
.tip { margin: 0; padding: 10px 14px; border-radius: 6px; background: #1b2f51; color: #96bbf8; font-size: 13px; white-space: pre-wrap; }
.tip.is-error { background: #4f2a1d; color: #e8935c; }
.empty { padding: 20px 0; text-align: center; font-size: 13px; color: var(--muted); }
.example h3 { margin: 14px 0 0; font-size: 13px; font-weight: 600; }
.btn { height: 30px; padding: 0 12px; border-radius: 5px; font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; }
.btn--outline { border: 1px solid #5e5e5e; background: transparent; color: var(--fg); }
.btn--primary { border: 0; background: var(--brand); color: #fff; }
.btn--danger-outline { border: 1px solid #7a2b2b; background: transparent; color: var(--danger); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.env { font-size: 11px; color: var(--muted); padding: 3px 8px; border-radius: 4px; background: var(--secondary); }
.env.ok { color: #7ee2b8; }
.src-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 10px; }
.src-col { display: flex; flex-direction: column; gap: 6px; }
.src-head { display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600; }
.editor {
  width: 100%; height: 220px; padding: 10px; border: 1px solid var(--hairline); border-radius: 6px;
  background: var(--secondary); color: var(--fg); font: 12px/1.5 Consolas, "Courier New", monospace;
  outline: 0; resize: vertical;
}
.editor:focus { border-color: var(--brand); }
.editor--sm { height: 96px; }
.full-field { margin-top: 6px; }
.full-field input { width: 100%; height: 34px; padding: 0 10px; border: 1px solid var(--hairline); border-radius: 5px; background: var(--secondary); color: var(--fg); font: inherit; font-size: 13px; outline: 0; }
.link { align-self: flex-start; padding: 0; border: 0; background: none; color: #7cb8ff; font: 12px inherit; cursor: pointer; }
.link:hover { text-decoration: underline; }
</style>
