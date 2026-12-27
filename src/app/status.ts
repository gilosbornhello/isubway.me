import { button, el, openDialog } from '../ui/start.ts'
import { stationText } from '../ui/text.stations.zh.ts'
import { text } from '../ui/text.zh.ts'

// 开不了车时的几页：正在读取、没读到、出错。都盖在空的 root 上，返回值用来关掉。

/** 等了这么久就说网络慢 */
const SLOW_MS = 8000

export function showLoading(root: HTMLElement): () => void {
  const note = el('p', '', text.status.loading)
  note.setAttribute('role', 'status')
  const page = el('main', 'menu loading', note) // 不叫 start：那是首页，资料慢时会被当成退回了首页
  root.append(page)
  const slow = window.setTimeout(() => { note.textContent = text.status.slow }, SLOW_MS)
  return () => { window.clearTimeout(slow); page.remove() }
}

/** url 是没读到的文件。页面上只写文件名，不写整条地址 */
export function showLoadFailed(root: HTMLElement, url: string, onRetry: () => void): () => void {
  const file = url.split('/').at(-1) ?? url
  return openDialog(root, 'pause', text.status.loadFailed(file), [
    el('div', 'pause-actions', button(text.status.retry, 'menu-primary', onRetry)),
  ], stay)
}

/** 浏览器给不出 WebGL 2，说明原因。车站介绍不靠三维画面，照样能看 */
export interface NoPicture { readonly onStations: () => void }

export function showCrash(root: HTMLElement, error: unknown, onRetry: () => void, noPicture: NoPicture | null = null): () => void {
  const message = String(error)
  const details = error instanceof Error && error.stack ? `${message}\n${error.stack}` : message
  return openDialog(root, 'pause', text.status.crashed, [
    ...(noPicture ? [el('p', 'pause-where', text.status.noPicture), el('p', 'pause-note', text.status.noPictureTry)] : [el('p', 'pause-where', message)]),
    el('div', 'pause-actions',
      button(text.status.retry, 'menu-primary', onRetry),
      ...(noPicture ? [button(stationText.open, 'menu-secondary', noPicture.onStations)] : []),
      button(text.status.copyError, 'menu-secondary', () => void copy(details)),
    ),
  ], stay)
}

/** 只在出错以后问：试着要一块，要不到就是这台浏览器画不了 */
export function hasWebGl2(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext() // 浏览器同时给的画布有限，问完就还
    return gl !== null
  } catch {
    return false
  }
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
