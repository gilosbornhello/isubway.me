import { button, el } from './start.ts'
import { fullText as words } from './text.full.zh.ts'

// 真全屏。手指点「开始」一类的按钮时顺手请求，试着锁成横屏；浏览器不肯就照常玩，不作声。
// 玩家自己退出后，这一次打开里不再强拉。整页一起全屏，弹窗和竖屏提示才还看得见。
// iPhone 上的 Safari 只让视频全屏，网页拿不到这个接口，改为提示加到主屏幕。查证于 2026-12-25：
// bugs.webkit.org/show_bug.cgi?id=310661（2026 年 3 月提出，写明 iPhone 缺这个接口）、caniuse.com/mdn-api_element_requestfullscreen

const LEFT_KEY = 'itrain:v1:full-left', HINT_KEY = 'itrain:v1:full-hint'
/** 点了就要开起来或进到画面里的那些 */
const STARTERS = '.start-begin, .metro-begin, .duty-begin, .home-key, .start-metro, .start-atlas, .start-resume, .practice-card'
/** 进出全屏时系统可能让窗口失焦一下，这么久以内不当成离开 */
const SWITCH_MS = 1000

interface OldPage { readonly webkitFullscreenEnabled?: boolean; readonly webkitFullscreenElement?: Element | null; webkitExitFullscreen?(): void }
interface OldRoot { webkitRequestFullscreen?(): void }
type Turner = ScreenOrientation & { lock?(to: 'landscape'): Promise<void> }

let switchedAt = -Infinity, hasLeft = false
const pageNow = (): Document & OldPage => document
const rootNow = (): HTMLElement & OldRoot => document.documentElement
const canFull = (): boolean => document.fullscreenEnabled || pageNow().webkitFullscreenEnabled === true
const isFull = (): boolean => (document.fullscreenElement ?? pageNow().webkitFullscreenElement ?? null) !== null
const isCoarse = (): boolean => window.matchMedia('(pointer: coarse)').matches
/** 从主屏幕打开的，本来就没有地址栏。网页自己全屏时浏览器也报 fullscreen，那不算 */
const isInstalled = (): boolean => window.matchMedia(isFull() ? '(display-mode: standalone)' : '(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true
/** 无痕模式里存取会抛错，记不住就算了 */
const recall = (store: () => Storage, key: string): boolean => { try { return store().getItem(key) !== null } catch { return false } }
const remember = (store: () => Storage, key: string, isOn: boolean): void => { try { if (isOn) store().setItem(key, '1'); else store().removeItem(key) } catch { /* 见上 */ } }

export const isSwitchingScreen = (): boolean => performance.now() - switchedAt < SWITCH_MS

async function enter(): Promise<void> {
  const root = rootNow()
  switchedAt = performance.now()
  try {
    await (root.requestFullscreen ? root.requestFullscreen({ navigationUI: 'hide' }) : root.webkitRequestFullscreen?.())
    if (isCoarse()) await (screen.orientation as Turner).lock?.('landscape')
  } catch { /* 不给全屏或不给锁方向，都照常玩 */ }
}
function toggle(): void {
  if (!isFull()) { void enter(); return }
  switchedAt = performance.now()
  if (document.exitFullscreen) document.exitFullscreen().catch(() => undefined)
  else pageNow().webkitExitFullscreen?.()
}

function onChange(): void {
  switchedAt = performance.now()
  hasLeft = !isFull()
  for (const node of document.querySelectorAll('.key-full')) node.textContent = words.label(isFull())
  // 换城要重新载入，浏览器也会退出全屏，那不是玩家退的：等一下再记，页面没了就不记
  setTimeout(() => remember(() => sessionStorage, LEFT_KEY, !isFull()), 300)
}

/** 整个网页只接一次 */
export function watchFullScreen(): void {
  if (!canFull()) return
  hasLeft = recall(() => sessionStorage, LEFT_KEY)
  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(type, onChange)
  // 在捕获阶段听：按钮自己的动作可能当场就把它收走
  document.addEventListener('click', ({ target }) => {
    if (isCoarse() && !isFull() && !hasLeft && !isInstalled() && target instanceof Element && target.closest(STARTERS)) void enter()
  }, true)
}

/** 「全屏 / 退出全屏」。浏览器不支持时没有这颗 */
export function fullKeys(className: string): HTMLButtonElement[] {
  if (!canFull() || isInstalled()) return []
  const node = button(words.label(isFull()), `${className} key-full`, toggle)
  node.addEventListener('mousedown', (event) => event.preventDefault()) // 焦点留在原处，空格才还是紧急制动
  return [node]
}

/** 不支持全屏的手机上说一句怎么全屏。关掉以后不再出现 */
export function installHint(): HTMLElement[] {
  if (canFull() || !isCoarse() || isInstalled() || recall(() => localStorage, HINT_KEY)) return []
  const node = el('p', 'full-hint', words.install, button(words.dismiss, 'menu-link', () => { remember(() => localStorage, HINT_KEY, true); node.remove() }))
  return [node]
}
