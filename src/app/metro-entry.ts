import type { SoundDesk } from '../audio/desk.ts'
import type { VehicleData } from '../line/load.ts'
import type { Ride } from '../line/metro-rides.ts'
import { openAtlasWait } from '../ui/atlas-wait.ts'
import type { Quality } from '../ui/pause.ts'
import { text } from '../ui/text.zh.ts'
import type { PlayerSettings } from './player-settings.ts'
import type { ReportStore } from './reporter.ts'
import type { Store } from './store.ts'
import { offerUpdate } from '../ui/update.ts'
import { warmNow } from './warm.ts'

// 全网驾驶的入口：先开一页等着，再读脚本、资料，搭城市，搭好了交给 metro.ts。
// 真正的玩法在另一个脚本里，点了才下载，不拖慢三站任务。

/** 等待页上只有一行字和一个按钮，每帧多搭一会儿，早点进去 */
const BUILD_MS = 40

/** 画质和减少闪烁，与三站任务是同一份设置。改了当场生效，onChange 只管存 */
export interface MetroDisplay { readonly quality: Quality; readonly reduceFlashing: boolean; /** 镜头晃动，0 至 100 */ readonly cameraShake: number; readonly onChange: (change: { readonly quality?: Quality; readonly reduceFlashing?: boolean }) => void }
export type MetroStore = ReportStore & Pick<Store, 'loadCurve' | 'saveCurve'>
/** ride 是首页或链接指定的短程，搭好城市就直接在驾驶室里 */
export interface MetroEntryOptions { readonly vehicle: VehicleData; readonly ride?: Ride | null; /** 从漫游过来的，选线页先选好这条交路 */ readonly route?: string | null; readonly display?: MetroDisplay; /** 与三站任务共用。开到哪一趟就换成哪一趟的声音 */ readonly sound?: SoundDesk; /** 曲线和挑错存在这里。不给就都没有 */ readonly store?: MetroStore; /** 键位、镜头和趟数。不给就都用默认，暂停页没有「设置」 */ readonly settings?: PlayerSettings; readonly onExit: () => void; readonly onError: (error: unknown) => void }

export function openMetroEntry(root: HTMLElement, { vehicle, ride = null, route = null, display, sound, store, settings, onExit, onError }: MetroEntryOptions): () => void {
  let page: { build(budgetMs: number): number; open(): void; step(nowMs: number): void; close(): void } | null = null
  let isOpen = false, isClosed = false, frameId = 0, hasScript = true
  const wait = openAtlasWait(root, { onExit, onRetry: retry }, ride ? text.metro.ride.title(ride) : text.metro.title, text.metro.exit)

  /** 脚本自己没装上时，浏览器会一直记着那次失败，再 import 也没用，只能重开这一页，回到同一趟 */
  function retry(): void {
    wait.say(0)
    if (hasScript) { load(); return }
    // 断着网重开，这一页就没了。先问一声连不连得上，连不上就留在这里
    fetch(window.location.pathname, { method: 'HEAD', cache: 'no-store' }).then(
      () => { if (!isClosed) window.location.search = `?ride=${ride?.id ?? 'network'}` },
      () => { if (!isClosed) wait.fail() },
    )
  }
  function load(): void {
    hasScript = false
    warmNow('metro')
    import('./metro.ts').then(async (module) => {
      hasScript = true
      const [data, styles] = await Promise.all([module.loadCityData(), module.loadStationStyles()])
      if (!isClosed) page = module.createMetroPage(root, { data, styles, vehicle, ride, route, ...(display && { display }), ...(sound && { sound }), ...(store && { store }), ...(settings && { settings }), onExit })
    }).catch((error: unknown) => {
      if (isClosed) return
      console.error(error)
      wait.fail()
      void offerUpdate()
    })
  }
  function step(nowMs: number): void {
    if (!page) return
    if (isOpen) { page.step(nowMs); return }
    const progress = page.build(BUILD_MS)
    if (progress < 1) { wait.say(progress); return }
    isOpen = true
    wait.close()
    page.open()
  }
  function onFrame(nowMs: number): void {
    try {
      step(nowMs)
      if (!isClosed) frameId = window.requestAnimationFrame(onFrame)
    } catch (error) {
      close()
      onError(error)
    }
  }
  function close(): void {
    if (isClosed) return
    isClosed = true
    window.cancelAnimationFrame(frameId)
    wait.close()
    page?.close()
  }

  load()
  frameId = window.requestAnimationFrame(onFrame)
  return close
}
