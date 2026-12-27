import lineUrl from '../../data/lines/cn-shanghai-1/line.json?url'
import vehicleUrl from '../../data/vehicles/sh-01a06.json?url'
import { receiveAgain } from '../line/again.ts'
import { cityIn, isMissingCity, withoutCity } from '../line/cities.ts'
import { loadPackages, PackageError, type Packages } from './data.ts'
import { openApp } from './front.ts'
import { createGame } from './game.ts'
import { keptCity, keptHref } from './kept-city.ts'
import { launchOf, withoutLaunch } from './launch.ts'
import { showLoadFailed, showLoading } from './status.ts'
import { connectPage } from './page.ts'
import { debugPart } from './parts.ts'
import { createStore } from './store.ts'
import { warmNow } from './warm.ts'
import { watchFullScreen } from '../ui/full-screen.ts'
import { openPart } from '../ui/part.ts'

/** 写进回放，只供查问题时知道是哪一版录的 */
const BUILD = 'T07'

// 冒烟测试靠这个标记确认入口脚本真的运行了，而不只是页面打开了
document.documentElement.dataset.app = 'ready'
const root = document.querySelector<HTMLElement>('#app')
if (!root) throw new Error('#app missing')
root.replaceChildren() // 收走「没有载入完」那一句
const host = root

watchFullScreen()

const store = createStore(() => window.localStorage)
// 光开首页的，回到上次选的那座城
const kept = keptHref(keptCity(), window.location)
if (kept) window.history.replaceState(null, '', kept)
/** 一个页面只开一座城，换城就重新载入 */
const city = cityIn(window.location.search)
const load = (): Promise<Packages> => loadPackages({ lineUrl, vehicleUrl }, receiveAgain)

if (new URLSearchParams(window.location.search).get('debug') === '1') openPart(root, debugPart, ({ createDebugPage }) => { openDebug(root, createDebugPage); return () => undefined }, { onBack: () => window.location.assign(window.location.pathname) })
else if (city.open) openCityFirst(city.open)
else start()

function start(): void {
  const isCityMissing = isMissingCity(window.location.search)
  // 想去的不是上海，就不直接进上海的那一趟，先在首页说清楚
  const launch = isCityMissing ? null : launchOf(window.location.search)
  if (isCityMissing) window.history.replaceState(null, '', withoutCity(window.location.href))
  if (launch) warmNow('metro', launch.kind === 'ride' ? launch.ride.id : undefined) // 直接进全网的，不等三站资料读完
  openApp(host, { load, store, build: BUILD, launch, isCityMissing, onHome: forgetLaunch })
}

/** 上海的资料随脚本就有，当场就开；别的城先读齐，再开首页 */
function openCityFirst(open: () => Promise<void>): void {
  const close = showLoading(host)
  // 脚本没装上时，浏览器会一直记着那次失败，只能重开这一页
  open().then(() => { close(); start() }, (error: unknown) => { console.error(error); close(); showLoadFailed(host, `${city.name}的资料`, () => window.location.reload()) })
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
