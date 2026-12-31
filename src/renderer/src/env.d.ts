/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}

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

interface PackFile {
  src: string
  name: string
}

interface BuilderBridge {
  pickFiles: () => Promise<PackFile[]>
  pickDir: () => Promise<{
    error?: string
    dir?: string
    manifest?: Manifest
    files?: PackFile[]
  } | null>
  pack: (manifest: Manifest, files: PackFile[]) => Promise<{
    ok: boolean
    message?: string
    path?: string
    bytes?: number
    count?: number
  }>
  inspect: () => Promise<{
    ok: boolean
    message?: string
    manifest?: Manifest
    count?: number
  }>
  compileRsDir: () => Promise<{
    ok: boolean
    message: string
    file?: PackFile
    extra?: PackFile[]
  }>
  compileVueDir: () => Promise<{
    ok: boolean
    message: string
    file?: PackFile
    extra?: PackFile[]
  }>
  detectEnv: () => Promise<{ rust: boolean; rustVersion: string; vue: boolean; vueVersion: string }>
  compileRs: (id: string, source: string) => Promise<{ ok: boolean; message: string; file?: PackFile }>
  compileVue: (id: string, source: string) => Promise<{ ok: boolean; message: string; file?: PackFile }>
  minimize: () => Promise<void>
  close: () => Promise<void>
}

declare global {
  interface Window {
    builder: BuilderBridge
  }
}

export {}
