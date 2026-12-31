import { contextBridge, ipcRenderer } from 'electron'

export interface Manifest {
  id: string
  name: string
  version: string
  description: string
  permissions: string[]
  entry: { frontend?: string; native?: string }
}

export interface PackFile {
  src: string
  name: string
}

contextBridge.exposeInMainWorld('builder', {
  pickFiles: () => ipcRenderer.invoke('builder:pick-files') as Promise<PackFile[]>,
  pickDir: () => ipcRenderer.invoke('builder:pick-dir') as Promise<{
    error?: string
    dir?: string
    manifest?: Manifest
    files?: PackFile[]
  } | null>,
  pack: (manifest: Manifest, files: PackFile[]) =>
    ipcRenderer.invoke('builder:pack', manifest, files) as Promise<{
      ok: boolean
      message?: string
      path?: string
      bytes?: number
      count?: number
    }>,
  inspect: () => ipcRenderer.invoke('builder:inspect') as Promise<{
    ok: boolean
    message?: string
    manifest?: Manifest
    count?: number
  }>,
  compileRsDir: () => ipcRenderer.invoke('builder:compile-rs-dir') as Promise<{
    ok: boolean
    message: string
    file?: PackFile
    extra?: PackFile[]
  }>,
  compileVueDir: () => ipcRenderer.invoke('builder:compile-vue-dir') as Promise<{
    ok: boolean
    message: string
    file?: PackFile
    extra?: PackFile[]
  }>,
  detectEnv: () => ipcRenderer.invoke('builder:detect-env') as Promise<{
    rust: boolean
    rustVersion: string
    vue: boolean
    vueVersion: string
  }>,
  compileRs: (id: string, source: string) =>
    ipcRenderer.invoke('builder:compile-rs', id, source) as Promise<{
      ok: boolean
      message: string
      file?: PackFile
    }>,
  compileVue: (id: string, source: string) =>
    ipcRenderer.invoke('builder:compile-vue', id, source) as Promise<{
      ok: boolean
      message: string
      file?: PackFile
    }>,
  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close')
})
