export async function mount(container, api) {
  const box = document.createElement('div')
  box.style.cssText = 'padding:12px;border:1px solid #2a2e35;border-radius:8px;background:#1b1e24;'
  const title = document.createElement('div')
  title.textContent = '纯前端插件已加载（无 DLL）'
  title.style.cssText = 'font-weight:600;margin-bottom:8px;'
  const btn = document.createElement('button')
  btn.textContent = '点我提示'
  btn.style.cssText = 'padding:5px 10px;border:1px solid #5e5e5e;border-radius:4px;background:#242424;color:#e8eaed;cursor:pointer;'
  btn.onclick = () => api.toast('来自纯前端插件的消息')
  box.append(title, btn)
  container.appendChild(box)
}
