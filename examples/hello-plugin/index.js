export async function mount(container, api) {
  const box = document.createElement('div')
  box.style.cssText = 'padding:12px;border:1px solid #2a2e35;border-radius:8px;background:#1b1e24;'

  const title = document.createElement('div')
  title.textContent = 'Hello Plugin · 前端沙箱已启动'
  title.style.cssText = 'font-weight:600;margin-bottom:8px;'

  const btn = document.createElement('button')
  btn.textContent = '调用 Rust DLL'
  btn.style.cssText = 'padding:5px 10px;border:1px solid #5e5e5e;border-radius:4px;background:#242424;color:#e8eaed;cursor:pointer;'

  const out = document.createElement('p')
  out.style.cssText = 'margin:8px 0 0;font-size:12px;color:#9aa0a6;'

  btn.onclick = async () => {
    api.callNative('ping', { from: 'frontend' })
    out.textContent = '已向插件 DLL 发送 ping，结果见下方提示'
  }

  box.append(title, btn, out)
  container.appendChild(box)
  api.toast('Hello Plugin 已加载（无敏感权限）')
}
