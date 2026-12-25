import { createSoundDesk } from '../audio/desk.ts'
import type { SimOptions } from '../core/index.ts'
import type { Ride } from '../line/metro-rides.ts'
import { openPart } from '../ui/part.ts'
import { openStart } from '../ui/start.ts'
import { PackageError, type Packages } from './data.ts'
import { createGame } from './game.ts'
import { watchGestures } from './interruptions.ts'
import type { Launch } from './launch.ts'
import { openMetroEntry } from './metro-entry.ts'
import { attachPadMenu } from './pad-menu.ts'
import { atlasPart, drivePart, settingsPart, sourcesPart, whenIdle } from './parts.ts'
import { createPlayerSettings } from './player-settings.ts'
import { showCrash, showLoadFailed, showLoading } from './status.ts'
import { showReports } from './reporter.ts'
import type { Store } from './store.ts'
import { mayWarm, warmLater, warmNow } from './warm.ts'

// 正式界面的流程：读资料 → 开始页 ⇄ 驾驶。同一时刻只有一页，closePage 关掉当前这页。

export interface AppOptions {
  readonly load: () => Promise<Packages>
  readonly store: Store
  readonly build: string
  /** 地址里指定的第一页。只用一次，之后都回首页 */
  readonly launch?: Launch | null
  /** 到了首页，或者出错停下 */
  readonly onHome?: () => void
}

export function openApp(root: HTMLElement, { load, store, build, launch = null, onHome = () => undefined }: AppOptions): void {
  let closePage = (): void => undefined
  let stopAudio = (): void => undefined
  let hasCrashed = false

  function show(open: () => () => void): void {
    closePage()
    closePage = () => undefined // 下一页没打开成时，不会把这一页关两次
    closePage = open()
  }

  function crash(error: unknown): void {
    if (hasCrashed) return // 只说第一个，后面的多半是它引起的
    hasCrashed = true
    console.error(error)
    onHome() // 从链接进来的那趟出了错，重新载入要能到首页，不能又撞上
    stopAudio()
    try {
      closePage()
    } catch (closeError) {
      console.error(closeError)
    }
    root.replaceChildren()
    showCrash(root, error, () => window.location.reload())
  }

  async function start(): Promise<void> {
    show(() => showLoading(root))
    try {
      run(await load())
    } catch (error) {
      if (error instanceof PackageError) show(() => showLoadFailed(root, error.file, () => void start()))
      else crash(error)
    }
  }

  function run(packages: Packages): void {
    const { line, vehicle, linePackage } = packages
    const game = createGame({ line, vehicle, store, build, needsDoorConfirmation: true })
    const { volume, mute, speech } = game.settings
    /** 三站和全网共用一份，同一时刻只有一趟车在响 */
    const sound = createSoundDesk({ settings: { volume, mute, speech }, onChange: (next) => { game.changeSettings({ ...game.settings, ...next }) } })
    stopAudio = sound.stop
    watchGestures(window, sound.wake) // 从链接直接进驾驶室的，第一次按键才能出声。没在开车时什么也不做
    let doneHints = store.loadHints() // 现在就读，读不出时开始页能说
    const settings = createPlayerSettings({
      game, sound, reports: store, onClear: store.clear, reload: () => window.location.reload(),
      onResetHints() { doneHints = []; store.saveHints(doneHints) },
    })

    function showStart(): void {
      onHome()
      const { history: { runs }, problems } = game.view
      show(() => withPad(openStart(root, { line: linePackage, difficulty: game.settings.difficulty, lastRun: runs.at(-1) ?? null, problems }, { onDifficulty, onStart, onAtlas, onMetro, onRide: openMetro, onSettings, onSources, reports: { count: store.loadReports().length, onOpen: () => show(() => showReports(root, store, showStart)) } })))
      whenIdle(() => {
        if (!mayWarm()) return
        drivePart.load().then(() => whenIdle(() => { if (root.querySelector('.start')) warmLater('metro') })).catch(() => undefined) // 全网的多，排在驾驶室后面。已经开车了就不抢
        settingsPart.prefetch()
        sourcesPart.load().then(({ prepareSources }) => prepareSources()).catch(() => undefined) // 之后断网也列得全
      })
    }

    /** 首页也能用手柄控制器走 */
    function withPad(close: () => void): () => void {
      const detach = attachPadMenu(root, () => { const node = root.querySelector<HTMLElement>('.start'); return node && { node, first: '.start-metro' } })
      return () => { detach(); close() }
    }

    /** 难度等可能改了，关掉时首页重画一遍 */
    function onSettings(): void {
      settings.open({ root, onClose() { showStart(); root.querySelector<HTMLElement>('.start-settings')?.focus() } })
    }

    function onSources(): void {
      const close = openPart(root, sourcesPart, ({ openSources }) => openSources(root, linePackage), { onBack: () => close() })
    }

    /** 全网驾驶有自己的规则，同样不碰控制层、成绩和存档 */
    function onMetro(): void { openMetro(null) }
    /** 给了短程就直接进它的驾驶室，不给就到选线页 */
    function openMetro(ride: Ride | null, route: string | null = null): void {
      const { quality, reduceFlashing, cameraShake } = game.settings
      show(() => openMetroEntry(root, { vehicle, ride, route, sound, store, settings, display: { quality, reduceFlashing, cameraShake, onChange: (change) => game.changeSettings({ ...game.settings, ...change }) }, onExit: showStart, onError: crash }))
    }

    /** 全网漫游不经过控制层，成绩和存档都不动 */
    function onAtlas(): void {
      warmNow('atlas')
      show(() => openPart(root, atlasPart, ({ openAtlasPage }) => openAtlasPage(root, { vehicle, quality: game.settings.quality, onExit: showStart, onDrive: onStart, onMetro: (route) => openMetro(null, route), onError: crash }), { onBack: showStart }))
    }

    function onDifficulty(difficulty: SimOptions['difficulty']): void {
      const describe = (): string => JSON.stringify(game.view.problems)
      const before = describe()
      game.changeSettings({ ...game.settings, difficulty })
      if (describe() === before) return
      showStart()
      root.querySelector<HTMLInputElement>('.start input:checked')?.focus()
    }

    function onStart(): void {
      if (!settings.mayStart(root)) { showStart(); return }
      sound.start() // 必须在点击的处理函数里，且在可能失败的事之前
      // 损坏的内容已经跳过，看过一次就够。没存下的留着，存上了会自己消失
      for (const { area, reason } of game.view.problems) if (reason === 'damaged') game.dismissProblem(area)
      show(() => openPart(root, drivePart, ({ openDrive }) => openDrive(root, {
        packages, game, store, sound, settings, doneHints, onExit, onError: crash,
        onHintDone(hint) {
          doneHints = [...doneHints, hint]
          store.saveHints(doneHints)
        },
      }), { onBack: onExit }))
    }

    function onExit(): void {
      sound.stop()
      showStart()
    }

    if (launch) openMetro(launch.kind === 'ride' ? launch.ride : null)
    else showStart()
  }

  // 点击和尺寸变化里的错误都到这里。没有 error 的是浏览器自己的提醒，例如 ResizeObserver 推迟到下一帧
  window.addEventListener('error', ({ error }) => { if (error) crash(error) })
  void start()
}
