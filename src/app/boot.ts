// 守着首页载入。单独一个很小的脚本，比别的先到：说明下到哪了；断了、停住了就自己重开，下好的在浏览器缓存里，不用重下。
// 只在生产构建里有，由 vite.config.ts 写进 index.html。不能引用主程序的模块，否则主程序没到它也跑不了。
import { bootText as words } from '../ui/text.boot.zh.ts'

const TICK_MS = 500
/** 这么久没有一个文件下完，就当停住了。首页最大的一个约 20 KB，100 kbps 也只要两秒 */
const STUCK_MS = 30_000
const FIRST_MS = 1000, LONGEST_MS = 8000, TRIES_MOST = 5
const KEY = 'isubway-boot-tries'

let doneBefore = 0, movedMs = performance.now(), isWaiting = false

const isReady = (): boolean => document.documentElement.dataset.app === 'ready'
const noteOf = (): HTMLElement | null => document.querySelector('.boot-note')
function say(text: string): void {
  const note = noteOf()
  if (note && note.textContent !== text) note.textContent = text
}
/** 重开以后还要接着数，所以记在这个标签页里。不让存的浏览器数不了，就不自己重开，直接给按钮，免得没完没了 */
function tries(next?: number): number {
  try {
    if (next !== undefined) window.sessionStorage.setItem(KEY, String(next))
    return Number(window.sessionStorage.getItem(KEY))
  } catch {
    return TRIES_MOST + 1
  }
}

/** 首页一打开就要的文件，和其中下完的 */
function counted(): readonly [done: number, all: number] {
  const wanted = [...document.querySelectorAll<HTMLLinkElement | HTMLScriptElement>('link[rel="modulepreload"], link[rel="stylesheet"], script[type="module"][src]')].map((node) => ('href' in node ? node.href : node.src))
  const got = new Set(performance.getEntriesByType('resource').map(({ name }) => name))
  return [wanted.filter((url) => got.has(url)).length, wanted.length]
}

/** 断着网重开，这一页就没了。先问一声连不连得上，连上了才重开 */
function reopen(): void {
  fetch(window.location.pathname, { method: 'HEAD', cache: 'no-store' }).then(() => window.location.reload(), () => { isWaiting = false; recover() })
}
function recover(): void {
  if (isWaiting || isReady()) return
  isWaiting = true
  const next = tries(tries() + 1)
  if (next > TRIES_MOST) { giveUp(); return }
  say(words.again(next))
  // 间隔带随机，断过的人不会挤在同一刻回来
  window.setTimeout(reopen, Math.min(LONGEST_MS, FIRST_MS * 2 ** (next - 1)) * (0.5 + Math.random() / 2))
}
function giveUp(): void {
  const button = document.createElement('button')
  button.textContent = words.retry
  button.onclick = () => { tries(0); window.location.reload() }
  say(words.failed)
  noteOf()?.append(button)
}

const watch = window.setInterval(() => {
  if (isReady()) { window.clearInterval(watch); tries(0); return }
  if (isWaiting) return
  const nowMs = performance.now(), [done, all] = counted()
  // 该等的都等完了，主程序还没跑起来，就是有一个没要到
  if (document.readyState === 'complete' || nowMs - movedMs > STUCK_MS) { recover(); return }
  if (done > doneBefore) { doneBefore = done; movedMs = nowMs }
  say(words.slow(done, all))
}, TICK_MS)
