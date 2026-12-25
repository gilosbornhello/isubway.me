import { button, el } from './start.ts'
import { updateText } from './text.update.zh.ts'

// 发了新版以后，旧网页要的文件可能已经不在。没读到东西时来问一声：是换了版本，就请玩家刷新；只是断网，就不说话。

/** 首页文件里写的入口脚本和现在跑的不是同一个，就是换了版本 */
export function isOtherBuild(html: string, entry: string | null): boolean {
  return entry !== null && html.includes('<script') && !html.includes(entry)
}

/** 由显示「没有载入」的地方调用。本来的提示照旧，多一条能刷新的 */
export async function offerUpdate(): Promise<void> {
  const entry = document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null
  try {
    const response = await fetch(window.location.pathname, { cache: 'no-store' })
    if (response.ok && isOtherBuild(await response.text(), entry)) show()
  } catch {
    // 连不上，不是换版本
  }
}

function show(): void {
  document.querySelector('.update-note')?.remove()
  const note = el('div', 'update-note', el('p', '', updateText.note), button(updateText.reload, 'menu-primary', () => window.location.reload()), button(updateText.later, 'menu-secondary', () => note.remove()))
  note.setAttribute('role', 'alert')
  // 对话框开着时，外面的按钮都点不到，要放进最上面那个里
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body
  host.append(note)
}
