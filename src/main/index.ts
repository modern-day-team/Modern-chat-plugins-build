import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join, relative } from 'node:path'
import koffi from 'koffi'
import { compileScript, compileTemplate, parse } from '@vue/compiler-sfc'
import * as esbuild from 'esbuild'

interface PackFile {
  src: string
  name: string
}

interface Manifest {
  id: string
  name: string
  version: string
  description: string
  permissions: string[]
  entry: { frontend?: string; native?: string }
}

const OUT_CAPACITY = 1024 * 1024
const IS_WIN = process.platform === 'win32'
const IS_MAC = process.platform === 'darwin'
const NATIVE_LIB = IS_WIN ? 'builder.dll' : IS_MAC ? 'libbuilder.dylib' : 'libbuilder.so'
let mainWindow: BrowserWindow | null = null

function suggestName(src: string): string {
  const name = basename(src)
  const ext = extname(src).toLowerCase()
  if (ext === '.dll' || ext === '.so' || ext === '.dylib') return `lib/${name}`
  return name
}

function nativeArtifact(libName: string): { src: string; name: string } {
  if (IS_WIN) return { src: `${libName}.dll`, name: `lib/${libName}.dll` }
  if (IS_MAC) return { src: `lib${libName}.dylib`, name: `lib/lib${libName}.dylib` }
  return { src: `lib${libName}.so`, name: `lib/lib${libName}.so` }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)

  const dllPath = app.isPackaged
    ? join(process.resourcesPath, 'native', NATIVE_LIB)
    : join(app.getAppPath(), 'native', 'target', 'release', NATIVE_LIB)

  let lib: ReturnType<typeof koffi.load>
  try {
    lib = koffi.load(dllPath)
  } catch (err) {
    console.error(`[Plugin Builder] ${NATIVE_LIB} 加载失败:`, err)
    app.quit()
    return
  }

  const builder_pack = lib.func('builder_pack', 'int', [
    'const char *', 'const char *', 'const char *', 'char *', 'int'
  ])
  const builder_inspect = lib.func('builder_inspect', 'int', ['const char *', 'char *', 'int'])

  const callOut = (fn: (...args: unknown[]) => number, ...args: unknown[]): string => {
    const buf = Buffer.alloc(OUT_CAPACITY)
    const size = fn(...args, buf, buf.length)
    return size < 0 ? '' : buf.subarray(0, size).toString('utf8')
  }

  ipcMain.handle('builder:pick-files', async () => {
    const picked = await dialog.showOpenDialog({
      title: '选择插件文件（JS / DLL / 资源，可多选）',
      properties: ['openFile', 'multiSelections']
    })
    if (picked.canceled) return []
    return picked.filePaths.map((src) => ({ src, name: suggestName(src) }))
  })

  ipcMain.handle('builder:pick-dir', async () => {
    const picked = await dialog.showOpenDialog({
      title: '选择插件源码目录（含 manifest.json）',
      properties: ['openDirectory']
    })
    if (picked.canceled || !picked.filePaths.length) return null
    const dir = picked.filePaths[0]
    const manifestFile = join(dir, 'manifest.json')
    if (!existsSync(manifestFile)) {
      return { error: '目录中缺少 manifest.json，请参考示例结构放置' }
    }
    let manifest: Manifest
    try {
      manifest = JSON.parse(readFileSync(manifestFile, 'utf-8')) as Manifest
    } catch {
      return { error: 'manifest.json 不是合法 JSON' }
    }
    const files: PackFile[] = []
    const walk = (current: string) => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const full = join(current, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name !== 'manifest.json') {
          files.push({ src: full, name: relative(dir, full).replace(/\\/g, '/') })
        }
      }
    }
    walk(dir)
    return { dir, manifest, files }
  })

  ipcMain.handle('builder:pack', async (_event, manifest: Manifest, files: PackFile[]) => {
    const save = await dialog.showSaveDialog({
      title: '保存 Modern Chat 插件包',
      defaultPath: `${manifest.id || 'plugin'}.modernchatplugin`,
      filters: [
        { name: 'Modern Chat 插件包（全称）', extensions: ['modernchatplugin'] },
        { name: 'Modern Chat 插件包（简称）', extensions: ['modcp'] }
      ]
    })
    if (save.canceled || !save.filePath) return { ok: false, message: '' }
    return JSON.parse(
      callOut(builder_pack, JSON.stringify(manifest), JSON.stringify(files), save.filePath)
    )
  })

  // ===== 源码目录编译：Rust / Vue 工程目录 =====

  ipcMain.handle('builder:compile-rs-dir', async () => {
    const picked = await dialog.showOpenDialog({
      title: '选择 Rust 插件源码目录（含 Cargo.toml 与 src/lib.rs）',
      properties: ['openDirectory']
    })
    if (picked.canceled || !picked.filePaths.length) return { ok: false, message: '' }
    const dir = picked.filePaths[0]
    if (!existsSync(join(dir, 'Cargo.toml')) || !existsSync(join(dir, 'src', 'lib.rs'))) {
      return { ok: false, message: '目录需包含 Cargo.toml 与 src/lib.rs' }
    }
    try {
      execFileSync('cargo', ['build', '--release'], { cwd: dir, encoding: 'utf-8' })
    } catch (err) {
      return { ok: false, message: `Rust 编译失败：\n${((err as { stderr?: string }).stderr || String(err)).slice(-2000)}` }
    }
    const cargo = readFileSync(join(dir, 'Cargo.toml'), 'utf-8')
    const m = cargo.match(/\[lib\]\s*[\s\S]*?name\s*=\s*"([^"]+)"/)
    const libName = m?.[1] ?? basename(dir).replace(/[^a-zA-Z0-9_-]/g, '_')
    const artifact = nativeArtifact(libName)
    const dllPath = join(dir, 'target', 'release', artifact.src)
    if (!existsSync(dllPath)) return { ok: false, message: `未找到 ${artifact.src}` }
    const extra: PackFile[] = []
    const walk = (cur: string) => {
      for (const e of readdirSync(cur, { withFileTypes: true })) {
        const full = join(cur, e.name)
        if (relative(dir, full).replace(/\\/g, '/').split('/').includes('target')) continue
        if (e.isDirectory()) walk(full)
        else if (e.name.endsWith('.rs') || e.name === 'Cargo.toml') {
          extra.push({ src: full, name: `src/${relative(dir, full).replace(/\\/g, '/')}` })
        }
      }
    }
    walk(dir)
    return {
      ok: true,
      file: { src: dllPath, name: artifact.name },
      extra,
      message: `Rust 目录编译成功：${artifact.src}（并附带 ${extra.length} 个源码文件）`
    }
  })

  ipcMain.handle('builder:compile-vue-dir', async () => {
    const picked = await dialog.showOpenDialog({
      title: '选择 Vue 插件源码目录（含 .vue 入口）',
      properties: ['openDirectory']
    })
    if (picked.canceled || !picked.filePaths.length) return { ok: false, message: '' }
    const dir = picked.filePaths[0]
    const vueFiles: string[] = []
    const walk = (cur: string) => {
      for (const e of readdirSync(cur, { withFileTypes: true })) {
        const full = join(cur, e.name)
        if (e.isDirectory()) walk(full)
        else if (e.name.endsWith('.vue')) vueFiles.push(full)
      }
    }
    walk(dir)
    if (!vueFiles.length) return { ok: false, message: '目录中未找到 .vue 文件' }
    const entry = vueFiles.find((f) => /plugin|index|app/i.test(basename(f))) ?? vueFiles[0]
    const source = readFileSync(entry, 'utf-8')
    const work = join(tmpdir(), 'mc-builder-vue-dir', basename(dir))
    mkdirSync(work, { recursive: true })
    const filename = join(work, 'Plugin.vue')
    let parsed: ReturnType<typeof parse>
    try {
      parsed = parse(source, { filename })
    } catch (err) {
      return { ok: false, message: `Vue 解析失败：${String(err)}` }
    }
    const descriptor = parsed.descriptor
    const compiled = compileScript(descriptor, { id: basename(dir) })
    const template = descriptor.template
      ? compileTemplate({
          source: descriptor.template.content,
          filename,
          id: basename(dir),
          compilerOptions: { bindingMetadata: compiled.bindings }
        })
      : null
    const styles = descriptor.styles.map((s) => s.content).join('\n')
    writeFileSync(join(work, 'component.mjs'), compiled.content, 'utf-8')
    writeFileSync(join(work, 'render.mjs'), template?.code ?? 'export function render(){return null}', 'utf-8')
    writeFileSync(
      join(work, 'entry.mjs'),
      `import component from './component.mjs'
import { render } from './render.mjs'
import { createApp } from 'vue'
component.render = render
const styles = ${JSON.stringify(styles)}
export function mount(container, api) {
  if (styles) { const s = document.createElement('style'); s.textContent = styles; document.head.appendChild(s); }
  const app = createApp(component)
  app.config.globalProperties.$pluginApi = api
  app.provide('pluginApi', api)
  app.mount(container)
}
`,
      'utf-8'
    )
    try {
      const result = await esbuild.build({
        entryPoints: [join(work, 'entry.mjs')],
        bundle: true,
        format: 'esm',
        platform: 'browser',
        write: false,
        absWorkingDir: work,
        nodePaths: [join(app.getAppPath(), 'node_modules')]
      })
      const outPath = join(work, 'index.js')
      writeFileSync(outPath, result.outputFiles[0].text, 'utf-8')
      const extra: PackFile[] = []
      for (const f of vueFiles) {
        extra.push({ src: f, name: `src/${relative(dir, f).replace(/\\/g, '/')}` })
      }
      return {
        ok: true,
        file: { src: outPath, name: 'index.js' },
        extra,
        message: `Vue 目录编译成功：${basename(entry)} → index.js（${(result.outputFiles[0].text.length / 1024).toFixed(1)} KB）`
      }
    } catch (err) {
      return { ok: false, message: `Vue 编译失败：${String(err)}` }
    }
  })

  // ===== 源码直输：检测环境并自动编译 Rust / Vue =====

  ipcMain.handle('builder:detect-env', () => {
    let rustVersion = ''
    try {
      rustVersion = execFileSync('cargo', ['--version'], { encoding: 'utf-8' }).trim()
    } catch {
      rustVersion = ''
    }
    let vueCompiler = ''
    try {
      vueCompiler = require('@vue/compiler-sfc/package.json').version
    } catch {
      vueCompiler = ''
    }
    return {
      rust: Boolean(rustVersion),
      rustVersion,
      vue: Boolean(vueCompiler),
      vueVersion: vueCompiler
    }
  })

  ipcMain.handle('builder:compile-rs', (_event, id: string, source: string) => {
    if (!id || !source.trim()) return { ok: false, message: '请填写插件 ID 与 Rust 源码' }
    const libName = id.replace(/[^a-zA-Z0-9_-]/g, '_')
    const work = join(tmpdir(), 'mc-builder-rs', id)
    mkdirSync(join(work, 'src'), { recursive: true })
    writeFileSync(
      join(work, 'Cargo.toml'),
      `[package]\nname = "${libName}"\nversion = "0.0.1"\nedition = "2021"\n\n[lib]\nname = "${libName}"\ncrate-type = ["cdylib"]\n\n[profile.release]\npanic = "abort"\nstrip = true\n`,
      'utf-8'
    )
    writeFileSync(join(work, 'src', 'lib.rs'), source, 'utf-8')
    try {
      execFileSync('cargo', ['build', '--release'], { cwd: work, encoding: 'utf-8' })
    } catch (err) {
      const stderr = (err as { stderr?: string }).stderr || String(err)
      return { ok: false, message: `Rust 编译失败：\n${stderr.slice(-2000)}` }
    }
    const artifact = nativeArtifact(libName)
    const dllPath = join(work, 'target', 'release', artifact.src)
    if (!existsSync(dllPath)) {
      return { ok: false, message: '未找到编译产出的原生库' }
    }
    return {
      ok: true,
      file: { src: dllPath, name: artifact.name },
      message: `Rust 源码编译成功：${artifact.src}`
    }
  })

  ipcMain.handle('builder:compile-vue', async (_event, id: string, source: string) => {
    if (!id || !source.trim()) return { ok: false, message: '请填写插件 ID 与 Vue 源码' }
    const work = join(tmpdir(), 'mc-builder-vue', id)
    mkdirSync(work, { recursive: true })
    const filename = join(work, 'Plugin.vue')
    let parsed: ReturnType<typeof parse>
    try {
      parsed = parse(source, { filename })
    } catch (err) {
      return { ok: false, message: `Vue SFC 解析失败：${String(err)}` }
    }
    const descriptor = parsed.descriptor
    const compiled = compileScript(descriptor, { id })
    const template = descriptor.template
      ? compileTemplate({
          source: descriptor.template.content,
          filename,
          id,
          compilerOptions: { bindingMetadata: compiled.bindings }
        })
      : null
    const styles = descriptor.styles.map((s) => s.content).join('\n')

    writeFileSync(join(work, 'component.mjs'), compiled.content, 'utf-8')
    writeFileSync(
      join(work, 'render.mjs'),
      template?.errors.length ? 'export function render() { return null }' : (template?.code ?? 'export function render() { return null }'),
      'utf-8'
    )
    const entry = `import component from './component.mjs'
import { render } from './render.mjs'
import { createApp } from 'vue'
component.render = render
const styles = ${JSON.stringify(styles)}
export function mount(container, api) {
  if (styles) {
    const style = document.createElement('style')
    style.textContent = styles
    document.head.appendChild(style)
  }
  const app = createApp(component)
  app.config.globalProperties.$pluginApi = api
  app.provide('pluginApi', api)
  app.mount(container)
}
`
    writeFileSync(join(work, 'entry.mjs'), entry, 'utf-8')
    try {
      const result = await esbuild.build({
        entryPoints: [join(work, 'entry.mjs')],
        bundle: true,
        format: 'esm',
        platform: 'browser',
        write: false,
        absWorkingDir: work,
        nodePaths: [join(app.getAppPath(), 'node_modules')]
      })
      const outPath = join(work, 'index.js')
      writeFileSync(outPath, result.outputFiles[0].text, 'utf-8')
      return {
        ok: true,
        file: { src: outPath, name: 'index.js' },
        message: `Vue 源码编译成功（${(result.outputFiles[0].text.length / 1024).toFixed(1)} KB，已内联 Vue runtime）`
      }
    } catch (err) {
      return { ok: false, message: `Vue 编译失败：${String(err)}` }
    }
  })

  ipcMain.handle('builder:inspect', async () => {
    const picked = await dialog.showOpenDialog({
      title: '校验已有 Modern Chat 插件包',
      filters: [{ name: 'Modern Chat 插件包', extensions: ['modernchatplugin', 'modcp'] }],
      properties: ['openFile']
    })
    if (picked.canceled || !picked.filePaths.length) return { ok: false, message: '' }
    return JSON.parse(callOut(builder_inspect, picked.filePaths[0]))
  })

  mainWindow = new BrowserWindow({
    width: 960,
    height: 720,
    minWidth: 760,
    minHeight: 560,
    title: 'Modern Chat 插件打包工具',
    icon: join(app.getAppPath(), IS_WIN ? 'icon.ico' : 'icon.png'),
    frame: false,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:close', () => mainWindow?.close())
  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) mainWindow.loadURL(devUrl)
  else mainWindow.loadFile(join(app.getAppPath(), 'dist', 'index.html'))
})

app.on('window-all-closed', () => app.quit())
