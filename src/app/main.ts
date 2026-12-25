import lineUrl from '../../data/lines/cn-shanghai-1/line.json?url'
import vehicleUrl from '../../data/vehicles/sh-01a06.json?url'
import { loadPackages, PackageError, type Packages } from './data.ts'
import { openApp } from './front.ts'
import { createGame } from './game.ts'
import { launchOf, withoutLaunch } from './launch.ts'
import { connectPage } from './page.ts'
import { debugPart } from './parts.ts'
import { createStore } from './store.ts'
import { warmNow } from './warm.ts'
import { openPart } from '../ui/part.ts'

/** 写进回放，只供查问题时知道是哪一版录的 */
const BUILD = 'T07'

// 冒烟测试靠这个标记确认入口脚本真的运行了，而不只是页面打开了
document.documentElement.dataset.app = 'ready'
const root = document.querySelector<HTMLElement>('#app')
if (!root) throw new Error('#app missing')

const store = createStore(() => window.localStorage)
const load = (): Promise<Packages> => loadPackages({ lineUrl, vehicleUrl }, (url) => fetch(url))

if (new URLSearchParams(window.location.search).get('debug') === '1') openPart(root, debugPart, ({ createDebugPage }) => { openDebug(root, createDebugPage); return () => undefined }, { onBack: () => window.location.assign(window.location.pathname) })
else {
  const launch = launchOf(window.location.search)
  if (launch) warmNow('metro') // 直接进全网的，不等三站资料读完
  openApp(root, { load, store, build: BUILD, launch, onHome: forgetLaunch })
}

/** 回到首页就把 ?ride= 拿掉，刷新才不会又被带进去。只改地址，不留历史记录 */
function forgetLaunch(): void {
  const href = withoutLaunch(window.location.href)
  if (href !== null) window.history.replaceState(null, '', href)
}

/** 纯文字调试页，只从 ?debug=1 进入 */
function openDebug(host: HTMLElement, createDebugPage: typeof import('./debug-page.ts').createDebugPage): void {
  const page = createDebugPage(host)

  async function start(): Promise<void> {
    page.showStatus({ state: 'loading' })
    try {
      const { line, vehicle } = await load()
      const game = createGame({ line, vehicle, store, build: BUILD })
      page.connect(game)
      const disconnect = connectPage(game, window, document, crash)
      window.addEventListener('error', ({ error }) => { disconnect(); crash(error) })
    } catch (error) {
      if (error instanceof PackageError) page.showStatus({ state: 'loadFailed', file: error.file, message: error.message }, () => void start())
      else crash(error)
    }
  }

  function crash(error: unknown): void {
    console.error(error)
    page.showStatus({ state: 'crashed', message: String(error) })
  }

  void start()
}
