import { button, el, openDialog } from '../ui/start.ts'
import { text } from '../ui/text.zh.ts'

// 开不了车时的几页：正在读取、没读到、出错。都盖在空的 root 上，返回值用来关掉。

export function showLoading(root: HTMLElement): () => void {
  const note = el('p', '', text.status.loading)
  note.setAttribute('role', 'status')
  const page = el('main', 'menu loading', note) // 不叫 start：那是首页，资料慢时会被当成退回了首页
  root.append(page)
  return () => page.remove()
}

/** url 是没读到的文件。页面上只写文件名，不写整条地址 */
export function showLoadFailed(root: HTMLElement, url: string, onRetry: () => void): () => void {
  const file = url.split('/').at(-1) ?? url
  return openDialog(root, 'pause', text.status.loadFailed(file), [
    el('div', 'pause-actions', button(text.status.retry, 'menu-primary', onRetry)),
  ], stay)
}

export function showCrash(root: HTMLElement, error: unknown, onRetry: () => void): () => void {
  const message = String(error)
  const details = error instanceof Error && error.stack ? `${message}\n${error.stack}` : message
  return openDialog(root, 'pause', text.status.crashed, [
    el('p', 'pause-where', message),
    el('div', 'pause-actions',
      button(text.status.retry, 'menu-primary', onRetry),
      button(text.status.copyError, 'menu-secondary', () => void copy(details)),
    ),
  ], stay)
}

/** 后面没有可以回去的页面，Esc 不管用 */
const stay = (): void => undefined

async function copy(details: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(details)
  } catch {
    // 浏览器不让写剪贴板。错误信息就在页面上，可以自己选中复制
  }
}
