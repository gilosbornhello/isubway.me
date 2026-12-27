import { button, el } from './start.ts'
import { text } from './text.zh.ts'

// 单独一个文件：首页点进全网驾驶马上要用，不能为它把整个漫游界面带进首次下载。

const words = text.atlas
/** 等了这么久就说网络慢；这么久没来一个字节就说停住了 */
const SLOW_MS = 8000, STUCK_MS = 5000
export interface Fetched { /** 0 至 1 */ readonly share: number; readonly totalKb: number; /** 多久没收到东西了 */ readonly quietMs: number }

/** 资料还在读、没读到时的一页。返回值用来关掉 */
export function openAtlasWait(root: HTMLElement, actions: { readonly onExit: () => void; readonly onRetry: () => void }, pageTitle: string = words.title, exitLabel: string = words.exit): { /** 文件下载到哪了 */ fetch(files: Fetched): void; say(progress: number): void; /** 断了，还在自动再试。一有东西来，fetch 就换回进度 */ break(): void; fail(): void; close(): void } {
  let startMs = performance.now(), isBroken = false, brokenAt: number | null = null
  const line = el('p', '', words.loading(0)), retry = button(words.retry, 'menu-primary', () => { startMs = performance.now(); isBroken = false; retry.hidden = true; actions.onRetry() })
  line.setAttribute('role', 'status')
  retry.hidden = true
  const page = el('main', 'menu atlas-wait', el('h1', '', pageTitle), line, el('div', 'atlas-wait-actions', retry, button(exitLabel, 'menu-secondary', actions.onExit)))
  page.setAttribute('aria-label', pageTitle)
  root.append(page)
  const write = (next: string): void => { if (line.textContent !== next) line.textContent = next }
  function show(why: string): void {
    line.textContent = why
    if (!retry.hidden) return
    retry.hidden = false
    retry.focus()
  }
  return {
    fetch({ share, totalKb, quietMs }) {
      if (isBroken && share <= (brokenAt ??= share)) return // 又多下了一点，才算通了
      isBroken = false
      retry.hidden = true
      const isStuck = quietMs > STUCK_MS
      write(share < 1 && (isStuck || performance.now() - startMs > SLOW_MS) ? words.slow(share, totalKb, isStuck) : words.fetching(share))
    },
    say: (progress) => { write(words.loading(progress)) },
    break: () => { isBroken = true; brokenAt = null; show(words.broken) },
    fail: () => { show(words.failed) },
    close: () => page.remove(),
  }
}
