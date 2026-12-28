import { createSoundDesk } from '../audio/desk.ts'
import type { SimOptions } from '../core/index.ts'
import { cityHref, openCities } from '../line/cities.ts'
import { cityCredit, cityHas, cityId, isShanghai } from '../line/city-facts.ts'
import { lineRides, rides, type Ride } from '../line/metro-rides.ts'
import type { MetroTask } from './metro-task.ts'
import { openPart } from '../ui/part.ts'
import { openStart } from '../ui/start.ts'
import { dutyText, gapOf } from '../ui/text.duty.zh.ts'
import { PackageError, type Packages } from './data.ts'
import { createGame } from './game.ts'
import { addTrial, sectionKey } from './journal.ts'
import { createJournalStore, type JournalStore } from './journal-store.ts'
import { watchGestures } from './interruptions.ts'
import type { Launch } from './launch.ts'
import { openMetroEntry, type MetroOpening } from './metro-entry.ts'
import { keepCity } from './kept-city.ts'
import { attachPadMenu } from './pad-menu.ts'
import { atlasPart, drivePart, handbookPart, practicePart, settingsPart, sourcesPart, whenIdle } from './parts.ts'
import { createPlayerSettings } from './player-settings.ts'
import { openStationCard } from './station-card.ts'
import { hasWebGl2, showCrash, showLoadFailed, showLoading } from './status.ts'
import { showReports } from './reporter.ts'
import type { Store } from './store.ts'
import { isSlowHome, mayWarm, warmLater, warmNow } from './warm.ts'

/** 没有三维画面时，车站介绍先翻到这一站，再由玩家挑别的 */
const FIRST_STATION = '1/xujiahui'
/** 三站任务在全网里属于哪条线 */
const TRIAL_LINE = '1'

// 正式界面的流程：读资料 → 开始页 ⇄ 驾驶。同一时刻只有一页，closePage 关掉当前这页。

export interface AppOptions {
  readonly load: () => Promise<Packages>
  readonly store: Store
  readonly build: string
  /** 地址里指定的第一页。只用一次，之后都回首页 */
  readonly launch?: Launch | null
  /** 地址里写了一座没有的城，首页说一次 */
  readonly isCityMissing?: boolean
  /** 到了首页，或者出错停下 */
  readonly onHome?: () => void
}

/** 三站任务开完一趟，手册里那两段也点亮。成绩照旧存在原处 */
function withJournal(store: Store, journal: JournalStore, { stations }: Packages['line']): Store {
  const ids = stations.map(({ id }) => `${TRIAL_LINE}/${id}`), km = ((stations.at(-1)?.stopM ?? 0) - (stations[0]?.stopM ?? 0)) / 1000
  return Object.assign(Object.create(store) as Store, {
    addRun(...run: Parameters<Store['addRun']>) { journal.update((own) => addTrial(own, ids.slice(1).map((id, i) => sectionKey(ids[i] ?? id, id)), ids, km)); return store.addRun(...run) },
  } satisfies Partial<Store>)
}

export function openApp(root: HTMLElement, { load, store, build, launch = null, isCityMissing = false, onHome = () => undefined }: AppOptions): void {
  let closePage = (): void => undefined
  let stopAudio = (): void => undefined
  let hasCrashed = false, hasSaidMissing = false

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
    showCrash(root, error, () => window.location.reload(), hasWebGl2() ? null : { onStations: () => { openStationCard(root, FIRST_STATION, { isWhole: true }) } })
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
    /** 司机手册和没开完的交路。和成绩同一处存，一起清掉 */
    const journal = createJournalStore(() => window.localStorage)
    const game = createGame({ line, vehicle, store: withJournal(store, journal, line), build, needsDoorConfirmation: true })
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

    /** 三站挑战、短程、练习都要有资料才放出来，不借上海的 */
    const cities = openCities(), hasTrial = isShanghai(), hasRides = cityHas('metro-rides') && rides().length > 0
    const cityWays = { ...(hasRides && { onRide: openMetro, onPractice }), onCity: (id: string) => { keepCity(id); window.location.assign(cityHref(id, window.location.pathname)) } }
    /** 城市护照的小结，别的城不用读线网 */
    const stampedIn = (id: string) => { const stamps = journal.loadStamps(id); return stamps && { count: Object.keys(stamps.lines).length, of: stamps.of } }
    function showStart(): void {
      onHome()
      const isMissingNow = isCityMissing && !hasSaidMissing
      hasSaidMissing = true
      const { history: { runs }, problems } = game.view, duty = journal.loadDuty()?.where
      const resume = duty ? { label: dutyText.resume.open, note: dutyText.resume.note(duty.line, duty.from, duty.to, duty.station, duty.isAt, gapOf(duty.lateS)), onOpen: () => openMetro(null, null, { opening: { kind: 'resume' } }) } : null
      show(() => withPad(openStart(root, { line: linePackage, difficulty: game.settings.difficulty, lastRun: runs.at(-1) ?? null, problems, ...(cities.length > 1 && { cities: { now: cityId(), all: cities.map((own) => ({ ...own, stamped: stampedIn(own.id) })) } }), isCityMissing: isMissingNow, bare: hasTrial ? null : { credit: cityCredit() } }, { onDifficulty, onStart, onAtlas, onMetro, onHandbook, ...cityWays, resume, onSettings, onSources, reports: { count: store.loadReports().length, onOpen: () => show(() => showReports(root, store, showStart)) } })))
      whenIdle(() => {
        if (!mayWarm()) return
        // 网慢时只备开车要的，别的点开再说，不去抢
        if (isSlowHome()) { warmLater('metro'); return }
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

    /** 首页和车外画面角上那一行都从这里打开 */
    function onSources(): () => void {
      const close = openPart(root, sourcesPart, ({ openSources }) => openSources(root, linePackage), { onBack: () => close() })
      return close
    }

    /** 全网驾驶有自己的规则，同样不碰控制层、成绩和存档 */
    function onMetro(): void { openMetro(null) }
    /** 给了短程就直接进它的驾驶室，不给就到选线页 */
    function openMetro(ride: Ride | null, route: string | null = null, { task = null, opening = null, onExit = showStart }: { readonly task?: MetroTask | null; readonly opening?: MetroOpening | null; readonly onExit?: () => void } = {}): void {
      const { quality, reduceFlashing, cameraShake } = game.settings
      show(() => openMetroEntry(root, { vehicle, ride, route, task, opening, journal, sound, store, settings, display: { quality, reduceFlashing, cameraShake, onChange: (change) => game.changeSettings({ ...game.settings, ...change }) }, onExit, onError: crash, openSources: onSources }))
    }
    /** 选一样练习或值守，开完回到这一页 */
    function onPractice(): void {
      show(() => {
        const close = openPart(root, practicePart, ({ openPracticePage }) => openPracticePage(root, { onTask: (task) => openMetro(null, null, { task, onExit: onPractice }), onShift: () => openMetro(null, null, { opening: { kind: 'shift' }, onExit: onPractice }), onExit: showStart }), { onBack: showStart })
        const detach = attachPadMenu(root, () => { const node = root.querySelector<HTMLElement>('.practice'); return node && { node, first: '.practice-card' } })
        return () => { detach(); close() }
      })
    }

    /** 司机手册。从这里点一段去开、回看一趟；回看完了回到最近几趟 */
    function onHandbook(): void { openHandbook('map') }
    function openHandbook(tab: 'map' | 'trips'): void {
      show(() => {
        const close = openPart(root, handbookPart, ({ openHandbookPage }) => openHandbookPage(root, {
          journal, tab, onExit: showStart, onDrive: (opening) => openMetro(null, null, { opening }), onReplay: (id) => openMetro(null, null, { opening: { kind: 'replay', id }, onExit: () => openHandbook('trips') }), onError: crash,
        }), { onBack: showStart })
        const detach = attachPadMenu(root, () => { const node = root.querySelector<HTMLElement>('.book'); return node && { node, first: '.book-tabs button' } })
        return () => { detach(); close() }
      })
    }

    /** 全网漫游不经过控制层，成绩和存档都不动 */
    function onAtlas(): void {
      // 上海直接坐进首页那一格的同一趟车，别的城先到选线页
      const onMetro = (route: string, line: string): void => { const ride = isShanghai() ? lineRides().find(({ id }) => id === line) : undefined; if (ride) openMetro(ride); else openMetro(null, route) }
      warmNow('atlas')
      show(() => openPart(root, atlasPart, ({ openAtlasPage }) => openAtlasPage(root, { vehicle, quality: game.settings.quality, onExit: showStart, onDrive: onStart, onMetro, onError: crash, openSources: onSources }), { onBack: showStart }))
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
        packages, game, store, sound, settings, doneHints, onExit, onError: crash, openSources: onSources,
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
