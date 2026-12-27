import { again, heardSoFar, hurry } from '../line/again.ts'
import { button, el, openDialog } from './start.ts'
import { partText } from './text.part.zh.ts'
import { offerUpdate } from './update.ts'

// 按需载入：点开才下载的那一块界面。读好了的当场打开，没读好的先说明正在打开，读不到可以重试。
// 模块要这样写才会单独成包：createPart('名字', () => import('./某个文件.ts'))，别处只能 import type。

export interface PartFiles { share(): number; readonly done: Promise<void> }
/** 等了这么久就说网络慢 */
const SLOW_MS = 8000

export interface Part<T> {
  /** 给玩家看的名字，用在「正在打开…」里 */
  readonly name: string
  /** 文件下载了多少，0 至 1。没有清单的是 null */
  share(): number | null
  /** 已经读好的模块；没读好为 null */
  readonly ready: T | null
  /** 读好了就不再读。失败的不记着，下次重新读 */
  load(): Promise<T>
  /** 提前读。读不到不作声，等真要用时再说 */
  prefetch(): void
}

/** 名字里有城市的给函数，要显示时才定 */
/** files 先把它要的文件都要来，isAgain 是不是头一次；都到了才装，脚本装失败一次浏览器会一直记着 */
export function createPart<T>(name: string | (() => string), read: () => Promise<T>, files?: (isAgain: boolean) => PartFiles): Part<T> {
  let ready: T | null = null, loading: Promise<T> | null = null, fetching: PartFiles | null = null, tries = 0
  function load(): Promise<T> {
    if (loading) return loading
    fetching = files?.(tries++ > 0) ?? null
    loading = (fetching ? fetching.done.then(read) : read()).then((module) => (ready = module), (error: unknown) => {
      loading = null
      throw error
    })
    return loading
  }
  return { get name() { return typeof name === 'string' ? name : name() }, share: () => fetching?.share() ?? null, get ready() { return ready }, load, prefetch() { load().catch(() => undefined) } }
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
  let closeNow = (): void => undefined, isClosed = false, failures = 0, isTrying = false, isShown = false

  function swap(next: () => () => void): void {
    const close = closeNow
    closeNow = () => undefined // 下一页没打开成时，不会把这一页关两次
    close()
    closeNow = next()
  }
  function load(): void {
    swap(() => showWaiting(root, part))
    isShown = false
    if (isTrying) { hurry(); return }
    isTrying = true
    // 没读到先说明，隔一会儿自己再来，次数有上限；读到了就直接打开
    again(() => (isClosed ? Promise.resolve(null) : part.load()), heardSoFar, { onRest: fail }).finally(() => { isTrying = false }).then((module) => { if (!isClosed && module !== null) swap(() => open(module)) }, fail).catch(reportError) // 界面自己出的错，交给整页的出错处理，不当成没读到
  }

  function fail(error: unknown): void {
    if (isClosed) return
    console.error(error)
    failures++
    if (isShown) return // 自己再试的那几次不重画，免得按钮在手底下换掉
    isShown = true
    swap(() => showFailed(root, part.name, failures > 1, { onRetry: load, onBack }))
    void offerUpdate()
  }
  load()
  return () => {
    isClosed = true
    closeNow()
  }
}

function showWaiting(root: HTMLElement, { name, share }: Pick<Part<unknown>, 'name' | 'share'>): () => void {
  const note = el('p', '', partText.loading(name))
  note.setAttribute('role', 'status')
  const page = el('main', 'menu loading', note) // 不叫 start，免得被当成首页
  root.append(page)
  const startMs = performance.now(), told = window.setInterval(() => { if (performance.now() - startMs > SLOW_MS) note.textContent = partText.slow(name, share()) }, 500)
  return () => { window.clearInterval(told); page.remove() }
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
