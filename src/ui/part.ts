import { button, el, openDialog } from './start.ts'
import { partText } from './text.part.zh.ts'
import { offerUpdate } from './update.ts'

// 按需载入：点开才下载的那一块界面。读好了的当场打开，没读好的先说明正在打开，读不到可以重试。
// 模块要这样写才会单独成包：createPart('名字', () => import('./某个文件.ts'))，别处只能 import type。

export interface Part<T> {
  /** 给玩家看的名字，用在「正在打开…」里 */
  readonly name: string
  /** 已经读好的模块；没读好为 null */
  readonly ready: T | null
  /** 读好了就不再读。失败的不记着，下次重新读 */
  load(): Promise<T>
  /** 提前读。读不到不作声，等真要用时再说 */
  prefetch(): void
}

/** 名字里有城市的给函数，要显示时才定 */
export function createPart<T>(name: string | (() => string), read: () => Promise<T>): Part<T> {
  let ready: T | null = null, loading: Promise<T> | null = null
  function load(): Promise<T> {
    loading ??= read().then((module) => (ready = module), (error: unknown) => {
      loading = null
      throw error
    })
    return loading
  }
  return { get name() { return typeof name === 'string' ? name : name() }, get ready() { return ready }, load, prefetch() { load().catch(() => undefined) } }
}

export interface PartActions {
  /** 没读到，玩家点了返回。由调用方关掉这一页 */
  readonly onBack: () => void
}

/**
 * 打开一块按需载入的界面。open 和平时一样，返回值用来关掉。
 * 读好了的在这次调用里就打开，不闪一下等待页。半路关掉的，读到了也不会再打开。
 */
export function openPart<T>(root: HTMLElement, part: Part<T>, open: (module: T) => () => void, { onBack }: PartActions): () => void {
  if (part.ready) return open(part.ready)
  let closeNow = (): void => undefined, isClosed = false, failures = 0

  function swap(next: () => () => void): void {
    const close = closeNow
    closeNow = () => undefined // 下一页没打开成时，不会把这一页关两次
    close()
    closeNow = next()
  }
  function load(): void {
    swap(() => showWaiting(root, part.name))
    part.load().then((module) => { if (!isClosed) swap(() => open(module)) }, (error: unknown) => {
      if (isClosed) return
      console.error(error)
      failures++
      swap(() => showFailed(root, part.name, failures > 1, { onRetry: load, onBack }))
      void offerUpdate()
    }).catch(reportError) // 界面自己出的错，交给整页的出错处理，不当成没读到
  }

  load()
  return () => {
    isClosed = true
    closeNow()
  }
}

function showWaiting(root: HTMLElement, name: string): () => void {
  const note = el('p', '', partText.loading(name))
  note.setAttribute('role', 'status')
  const page = el('main', 'menu loading', note) // 不叫 start，免得被当成首页
  root.append(page)
  return () => page.remove()
}

function showFailed(root: HTMLElement, name: string, canReopen: boolean, { onRetry, onBack }: { readonly onRetry: () => void; readonly onBack: () => void }): () => void {
  return openDialog(root, 'pause', partText.failed(name), [
    el('div', 'pause-actions',
      button(partText.retry, 'menu-primary', onRetry),
      ...(canReopen ? [button(partText.reopen, 'menu-secondary', () => window.location.reload())] : []),
      button(partText.back, 'menu-secondary', onBack),
    ),
  ], onBack)
}
