import type { SoundDesk } from '../audio/desk.ts'
import { again, heardSoFar, hurry } from '../line/again.ts'
import { cityId, isShanghai } from '../line/city-facts.ts'
import type { VehicleData } from '../line/load.ts'
import type { ServiceId } from '../line/metro-fleet.ts'
import type { Ride } from '../line/metro-rides.ts'
import { openAtlasWait } from '../ui/atlas-wait.ts'
import type { Quality } from '../ui/pause.ts'
import { text } from '../ui/text.zh.ts'
import type { JournalStore } from './journal-store.ts'
import type { MetroPage } from './metro.ts'
import type { MetroTask } from './metro-task.ts'
import type { PlayerSettings } from './player-settings.ts'
import type { ReportStore } from './reporter.ts'
import type { Store } from './store.ts'
import { offerUpdate } from '../ui/update.ts'
import { warmNow, type Fetching } from './warm.ts'

// 全网驾驶的入口：先开一页等着，再读脚本、资料，搭城市，搭好了交给 metro.ts。
// 真正的玩法在另一个脚本里，点了才下载，不拖慢三站任务。

/** 等待页上只有一行进度，搭一小会儿就让开一次，「返回」随时按得灵。不等下一帧，两帧之间也接着搭，少等一两成时间 */
const BUILD_MS = 14

/** 画质和减少闪烁，与三站任务是同一份设置。改了当场生效，onChange 只管存 */
export interface MetroDisplay { readonly quality: Quality; readonly reduceFlashing: boolean; /** 镜头晃动，0 至 100 */ readonly cameraShake: number; readonly onChange: (change: { readonly quality?: Quality; readonly reduceFlashing?: boolean }) => void }
export type MetroStore = ReportStore & Pick<Store, 'loadCurve' | 'saveCurve'>
/** 打开以后先做什么：接着开没开完的交路，选好手册里点的那一段，回看最近的一趟，或者选一个班 */
export type MetroOpening = { readonly kind: 'resume' } | { readonly kind: 'trip'; readonly route: string; readonly service: ServiceId | null; readonly from: string; readonly to: string } | { readonly kind: 'replay'; readonly id: string } | { readonly kind: 'shift' }
/** ride 是首页或链接指定的短程，搭好城市就直接在驾驶室里 */
export interface MetroEntryOptions { readonly vehicle: VehicleData; readonly ride?: Ride | null; /** 从漫游过来的，选线页先选好这条交路 */ readonly route?: string | null; /** 练习或值守，搭好城市就开始 */ readonly task?: MetroTask | null; readonly display?: MetroDisplay; /** 与三站任务共用。开到哪一趟就换成哪一趟的声音 */ readonly sound?: SoundDesk; /** 曲线和挑错存在这里。不给就都没有 */ readonly store?: MetroStore; /** 键位、镜头和趟数。不给就都用默认，暂停页没有「设置」 */ readonly settings?: PlayerSettings; readonly journal?: JournalStore; readonly opening?: MetroOpening | null; readonly onExit: () => void; readonly onError: (error: unknown) => void; /** 打开「资料来源」，返回值用来关掉 */ readonly openSources: () => () => void }

export function openMetroEntry(root: HTMLElement, { vehicle, ride = null, route = null, task = null, display, sound, store, settings, journal, opening = null, onExit, onError, openSources }: MetroEntryOptions): () => void {
  let make: (() => MetroPage) | null = null, page: MetroPage | null = null
  let isOpen = false, isClosed = false, frameId = 0, hasScript = true, isSpoilt = false, isTrying = false, tries = 0, progress = 0, files: Fetching | null = null
  const turn = new MessageChannel()
  turn.port1.onmessage = () => guard(work)
  const wait = openAtlasWait(root, { onExit, onRetry: retry }, ride ? text.metro.ride.title(ride) : text.metro.title, text.metro.exit)

  /** 脚本自己没装上时，浏览器会一直记着那次失败，再 import 也没用，只能重开这一页，回到同一趟 */
  function retry(): void {
    wait.say(0)
    if (hasScript) { if (isTrying) hurry(); else load(); return }
    reopen()
  }
  function reopen(): void {
    // 断着网重开，这一页就没了。先问一声连不连得上，连不上就留在这里
    fetch(window.location.pathname, { method: 'HEAD', cache: 'no-store' }).then(
      () => { if (!isClosed) window.location.search = `?${isShanghai() ? '' : `city=${cityId()}&`}ride=${ride?.id ?? 'network'}` },
      () => { if (!isClosed) wait.fail() },
    )
  }
  async function attempt(): Promise<void> {
    if (isClosed) return
    // 文件都到了才装脚本：一个没到的脚本装失败，浏览器会一直记着
    const own = warmNow('metro', ride?.id, tries++ > 0)
    files = own
    hasScript = false
    await own.done
    if (isClosed) return
    if (isSpoilt) { reopen(); return } // 都到了，重开这一页很快
    const module = await import('./metro.ts').catch((error: unknown) => { isSpoilt = own.hasMissed; throw error })
    hasScript = true
    const [data, styles] = await Promise.all([module.loadCityData(), module.loadStationStyles()])
    const past = opening?.kind === 'resume' ? journal?.loadDuty()?.setup : opening?.kind === 'replay' ? journal?.load().recent.find(({ id }) => id === opening.id)?.setup : null
    await module.prepareKit([ride?.route, route, task?.line, opening?.kind === 'trip' ? opening.route : past?.route]).catch((error: unknown) => { isSpoilt = true; throw error }) // 磁浮的画法也是脚本，没装成的同样要重开这一页
    // 只记下怎么搭，到下一帧再搭：浏览器画不了三维时会在那里抛错，不能算成「资料没有读到」
    make = () => module.createMetroPage(root, { data, styles, vehicle, ride, route, task, ...(display && { display }), ...(sound && { sound }), ...(store && { store }), ...(settings && { settings }), ...(journal && { journal }), opening, onExit, openSources })
  }
  /** 没读到就先说明，隔一会儿自己再来，次数有上限 */
  function load(): void {
    let isFirst = true
    const tell = (say: () => void) => (error: unknown): void => {
      if (isClosed) return
      console.error(error)
      say()
      if (isFirst) void offerUpdate()
      isFirst = false
    }
    isTrying = true
    tries = 0
    again(attempt, heardSoFar, { onRest: tell(() => { files = null; wait.break() }) }).catch(tell(() => { files = null; wait.fail() })).finally(() => { isTrying = false })
  }
  function step(nowMs: number): void {
    if (!page) {
      page = make?.() ?? null
      if (page) turn.port2.postMessage(null)
      else if (files) wait.fetch({ share: files.share(), totalKb: files.totalKb, quietMs: files.quietMs() })
      return
    }
    if (isOpen) { page.step(nowMs); return }
    if (progress < 1) { wait.say(progress); return }
    isOpen = true
    wait.close()
    page.open()
    page.step(nowMs) // 揭开的同一帧就画，不闪一下空底
  }
  function work(): void {
    if (!page || isClosed || progress === 1) return
    progress = page.build(BUILD_MS)
    turn.port2.postMessage(null)
  }
  function guard(run: () => void): void {
    try {
      run()
    } catch (error) {
      close()
      onError(error)
    }
  }
  function onFrame(nowMs: number): void {
    guard(() => {
      step(nowMs)
      if (!isClosed) frameId = window.requestAnimationFrame(onFrame)
    })
  }
  function close(): void {
    if (isClosed) return
    isClosed = true
    window.cancelAnimationFrame(frameId)
    turn.port1.close()
    wait.close()
    page?.close()
  }

  load()
  frameId = window.requestAnimationFrame(onFrame)
  return close
}
