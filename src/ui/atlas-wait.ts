import { button, el } from './start.ts'
import { text } from './text.zh.ts'

// 单独一个文件：首页点进全网驾驶马上要用，不能为它把整个漫游界面带进首次下载。

const words = text.atlas

/** 资料还在读、没读到时的一页。返回值用来关掉 */
export function openAtlasWait(root: HTMLElement, actions: { readonly onExit: () => void; readonly onRetry: () => void }, pageTitle: string = words.title, exitLabel: string = words.exit): { say(progress: number): void; fail(): void; close(): void } {
  const line = el('p', '', words.loading(0)), retry = button(words.retry, 'menu-primary', actions.onRetry)
  line.setAttribute('role', 'status')
  retry.hidden = true
  const page = el('main', 'menu atlas-wait', el('h1', '', pageTitle), line, el('div', 'atlas-wait-actions', retry, button(exitLabel, 'menu-secondary', actions.onExit)))
  page.setAttribute('aria-label', pageTitle)
  root.append(page)
  return {
    say(progress) { const next = words.loading(progress); if (line.textContent !== next) line.textContent = next },
    fail() {
      line.textContent = words.failed
      retry.hidden = false
      retry.focus()
    },
    close: () => page.remove(),
  }
}
