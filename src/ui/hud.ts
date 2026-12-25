import type { SimEvent, SimOptions, Snapshot } from '../core/index.ts'
import type { LineData } from '../line/load.ts'
import type { KeyWords } from './key-words.ts'
import { button, el } from './start.ts'
import { text } from './text.zh.ts'

// 驾驶界面里不属于三维画面的部分。上面一条站名、距离、时间，中间留给三维画面，下面是一行操作提示。只显示和转告按键，不判断能不能做。
// 仪表有两种：正式页面的画在三维台面上，这里只在上面叠一层透明的真按钮，并给读屏软件一份读数；panel 是 T08 的平面仪表板，单独也能用。

type Difficulty = SimOptions['difficulty']
/** 名字与 src/input 的动作表相同，应用可以原样转交 */
export type HudAction =
  | 'traction' | 'neutral' | 'brake' | 'openLeft' | 'close' | 'openRight'
  | 'requestOverride' | 'creep' | 'releaseEmergency' | 'emergency' | 'pause' | 'view'
/** 台面上有实体的那些 */
export type DeskAction = Exclude<HudAction, 'pause' | 'view'>
const DESK_ACTIONS: readonly DeskAction[] = ['openLeft', 'close', 'openRight', 'requestOverride', 'creep', 'releaseEmergency', 'traction', 'neutral', 'brake', 'emergency']

/** 三维台面要显示、又由界面规则决定的东西。车速、限速、手柄直接取快照，不经过这里 */
export interface DeskState {
  readonly lamps: { readonly overspeed: boolean; readonly aligned: boolean; readonly locked: boolean; readonly braking: boolean; readonly emergency: boolean }
  /** 前方限速。没到该显示的时候为 null */
  readonly next: { readonly aheadM: number; readonly codeKmh: number } | null
  /** 现在按了有用的，亮起来 */
  readonly ready: readonly DeskAction[]
  readonly pressed: readonly DeskAction[]
}
const DARK: DeskState = { lamps: { overspeed: false, aligned: false, locked: false, braking: false, emergency: false }, next: null, ready: [], pressed: [] }
/** 驾驶窗里的一块，0..1，左上为原点 */
export interface DeskBox { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

export interface HudOptions {
  /** 默认 panel，平面仪表板。cab 是正式页面用的，仪表画在三维台面上 */
  readonly layout?: 'panel' | 'cab'
  readonly line: Pick<LineData, 'stations'>
  /** 按钮上写的键名取每个动作的第一个键 */
  readonly keys: Readonly<Record<HudAction, readonly string[]>>
  readonly showTopBar: boolean
  readonly showNextCode: boolean
  readonly reduceFlashing: boolean
  /** 已经完成的首次提示，从本机存储读来 */
  readonly doneHints: readonly HudHint[]
}
/** 与本机存储的提示名同形 */
export type HudHint = 'closeDoors' | 'start' | 'brake'
export interface HudActions {
  /** 每次按下必有一次对应的松开。按多久算数由调用方决定 */
  readonly onPress: (action: HudAction) => void
  readonly onRelease: (action: HudAction) => void
  /** 首次提示完成，每条只调用一次。由调用方存下 */
  readonly onHintDone: (hint: HudHint) => void
  /** 只在规章档调用。打开时算作未确认；调用方记住最近一次的值，为 false 时不放行牵引 */
  readonly onDoorsConfirmed: (isConfirmed: boolean) => void
  /** 驾驶窗的大小（CSS 像素）。打开后和每次变化时调用，三维画面照这个改尺寸 */
  readonly onWindowSize: (width: number, height: number) => void
}
/** GameView 可以直接传入 */
export interface HudView {
  readonly frame: { readonly current: Snapshot }
  /** 手柄实时值，-1000..1000 */
  readonly handle: number
  readonly difficulty: Difficulty
}
/** 现在往哪边看，左侧能不能看。由应用决定，这里只显示 */
export interface HudSight { readonly view: 'front' | 'left'; readonly isLeftAvailable: boolean; /** 镜头在车外，台面不在眼前 */ readonly isOutside?: boolean }
export type LeftRefusal = 'tooFast' | 'noPlatform' | 'outside'
const LOOKING_AHEAD: HudSight = { view: 'front', isLeftAvailable: true }
export interface Hud {
  /** 最近一次 update 之后台面该是什么样 */
  desk(): DeskState
  /** 台面画好之后告诉界面各个实体按钮在哪里，透明按钮跟过去。没给的就不能点。只用于 cab */
  placeControls(boxes: ReadonlyMap<DeskAction, DeskBox>): void
  /** 驾驶窗：三维画布放进这里。它和下面的提示栏、仪表板上下相接，不重叠 */
  readonly window: HTMLElement
  /** 把内核事件照样传来，在同一帧的 update 之前。与 GameListener.onEvents 的参数相同 */
  handleEvents(events: readonly SimEvent[], current: Snapshot): void
  update(view: HudView, sight?: HudSight): void
  /** 现在不能看左侧。下一次 update 起说明原因 */
  refuseLeftView(reason: LeftRefusal): void
  /** 减少闪烁中途改了 */
  setReduceFlashing(isOn: boolean): void
  /** 键位改了，或换成触屏、手柄控制器。say 改写提示里的句子 */
  setKeys(words: KeyWords): void
  /** 报站字幕。null 收起来 */
  caption(words: string | null): void
  close(): void
}

/** 前方限速提前多远显示，见 docs/01 第 3.3 节。规章档不显示 */
const NEXT_CODE_AHEAD_M: Readonly<Record<Difficulty, number>> = { easy: 300, driver: 200, rules: -Infinity }
/** 离停车点多近才显示距离 */
const DISTANCE_WITHIN_M: Readonly<Record<Difficulty, number>> = { easy: Infinity, driver: 50, rules: -Infinity }

export function openHud(root: HTMLElement, options: HudOptions, actions: HudActions): Hud {
  const top = createTopBar(options.line)
  top.node.hidden = !options.showTopBar
  const isCab = options.layout === 'cab', lamps = createLamps(isCab), next = el('p', 'hud-next')
  const keys = createKeys(options.keys, actions)
  const guide = createGuide(options, actions)
  const caption = createCaption(), note = el('p', 'hud-note', text.hud.stationNote), view = el('div', 'hud-window', note, caption.node)
  note.hidden = true
  guide.node.append(keys.of('view'))
  const overlay = isCab ? createOverlay(keys.of) : null, dials = isCab ? createReadings(lamps.node, next) : createPanel(lamps.node, next, keys.of)
  if (overlay) guide.node.append(keys.of('pause'))
  dials.node.setAttribute('aria-label', text.hud.label)
  const node = el('div', `menu hud${options.reduceFlashing ? ' is-steady' : ''}`, top.node, view, ...(overlay ? [overlay.node] : []), guide.node, dials.node)
  root.append(node)
  let desk = DARK

  const observer = new ResizeObserver(() => actions.onWindowSize(view.clientWidth, view.clientHeight))
  observer.observe(view)
  return {
    window: view,
    desk: () => desk,
    placeControls: (boxes) => overlay?.place(boxes),
    handleEvents: guide.handleEvents,
    refuseLeftView: (reason) => guide.notify(text.hud.leftRefused[reason]),
    setReduceFlashing(isOn) { node.classList.toggle('is-steady', isOn) },
    setKeys(words) {
      keys.rekey(words.keys)
      guide.setKeys(words)
    },
    caption: caption.show,
    update(now, { view: side, isLeftAvailable, isOutside = false } = LOOKING_AHEAD) {
      const { frame: { current }, handle: value, difficulty } = now
      guide.update(now)
      keys.name('view', side === 'left' ? text.hud.lookAhead : text.hud.keys.view)
      const isBlocked = String(side === 'front' && !isLeftAvailable)
      if (keys.of('view').getAttribute('aria-disabled') !== isBlocked) keys.of('view').setAttribute('aria-disabled', isBlocked)
      note.hidden = side === 'front'
      const change = current.atc.next, aheadM = change ? change.atM - current.train.x : Infinity
      const isNear = options.showNextCode && aheadM <= NEXT_CODE_AHEAD_M[difficulty]
      desk = {
        lamps: lampsOf(current),
        next: change && isNear ? { aheadM, codeKmh: change.codeKmh } : null,
        ready: LIT_ACTIONS.filter((action) => canUse(action, now)),
        pressed: DESK_ACTIONS.filter(keys.isHeld),
      }
      for (const action of LIT_ACTIONS) keys.of(action).classList.toggle('is-ready', desk.ready.includes(action))
      top.update(current, difficulty)
      lamps.update(desk.lamps)
      dials.update(current, value)
      write(next, desk.next ? text.hud.next(desk.next.aheadM, desk.next.codeKmh) : '')
      overlay?.move(isOutside ? 'outside' : side === 'left' ? 'aside' : 'desk')
    },
    close() {
      observer.disconnect()
      keys.releaseAll()
      node.remove()
    },
  }
}

/** 报站字幕，在驾驶窗上方中间，不挡鼠标。全网驾驶也用 */
export function createCaption(): { readonly node: HTMLElement; show(words: string | null): void } {
  const node = el('p', 'hud-caption')
  node.setAttribute('aria-live', 'polite')
  return { node, show(words) { write(node, words ?? '') } }
}

/** 每帧都会调用，内容没变就不动页面 */
function write(node: Element, value: string): void {
  if (node.textContent !== value) node.textContent = value
}
function set(node: Element, name: string, value: string): void {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value)
}

function createTopBar({ stations }: HudOptions['line']) {
  const cell = (className: string) => {
    const label = el('dt', ''), value = el('dd', '')
    return { label, value, node: el('div', className, label, value) }
  }
  const station = cell('hud-station'), distance = cell('hud-distance'), clock = cell(''), plan = cell('')
  write(clock.label, text.hud.clock)
  write(plan.label, text.hud.plan)
  return {
    node: el('dl', 'hud-top', station.node, distance.node, el('div', 'hud-time', clock.node, plan.node)),
    update({ stop, phase, clockS, scheduleDeltaS }: Snapshot, difficulty: Difficulty) {
      write(station.label, stop.errorM === null ? text.hud.nextStation : text.hud.atStation)
      write(station.value, stations[stop.stationIndex]?.name.zh ?? '')
      write(distance.label, stop.errorM === null ? text.hud.distance : text.hud.error)
      const isShown = stop.distanceM <= DISTANCE_WITHIN_M[difficulty]
      write(distance.value, stop.errorM !== null ? text.hud.errorM(stop.errorM) : isShown ? text.hud.metres(stop.distanceM) : text.hud.none)
      write(clock.value, text.hud.time(clockS))
      write(plan.value, scheduleDeltaS === null ? text.hud.none : text.hud.schedule(clockS, scheduleDeltaS, phase === 'running'))
    },
  }
}

function lampsOf({ atc, stop, doors, train }: Snapshot): DeskState['lamps'] {
  const emergency = atc.intervention === 'emergency'
  return { overspeed: atc.overspeed, aligned: stop.alignment === 'ok', locked: doors.locked, braking: emergency || train.brakeRatio > 0, emergency }
}

/** isSpoken：画面上看不见、只给读屏软件，灭着的灯就不读 */
function createLamps(isSpoken: boolean) {
  const { lamps: names } = text.hud
  const lamps = { overspeed: el('p', 'lamp lamp-red', names.overspeed), aligned: el('p', 'lamp lamp-green', names.aligned), locked: el('p', 'lamp lamp-green', names.locked), braking: el('p', 'lamp', names.braking) }
  return {
    node: el('div', 'lamps', ...Object.values(lamps)),
    update(on: DeskState['lamps']) {
      for (const name of ['overspeed', 'aligned', 'locked', 'braking'] as const) {
        lamps[name].classList.toggle('is-on', on[name])
        if (isSpoken) set(lamps[name], 'aria-hidden', String(!on[name]))
      }
      lamps.braking.classList.toggle('is-emergency', on.emergency)
    },
  }
}

// ---- 正式页面：三维台面上的透明按钮，和给读屏软件的读数 ----

/** 按钮平时叠在实体按钮上。看左侧时台面不在眼前，改放到提示栏里；在车外看时排在画面下方。露出哪几个由样式定 */
type OverlayPlace = 'desk' | 'aside' | 'outside'
/** 全网驾驶也用 */
export function createOverlay(keyOf: (action: DeskAction) => HTMLButtonElement) {
  const buttons = DESK_ACTIONS.map((action) => ({ action, button: keyOf(action) })), node = el('div', 'hud-desk', ...buttons.map(({ button }) => button))
  node.setAttribute('role', 'group')
  node.setAttribute('aria-label', text.hud.cab.controls)
  let at: OverlayPlace = 'desk'
  const percent = (share: number) => `${(share * 100).toFixed(2)}%`
  return {
    node,
    move(next: OverlayPlace): void {
      if (at === next) return
      at = next
      node.classList.toggle('is-aside', next === 'aside')
      node.classList.toggle('is-outside', next === 'outside')
      for (const { button } of buttons) {
        button.removeAttribute('style')
        button.hidden = next === 'desk' // 回到台面上时，等知道了位置再露出来
      }
    },
    place(boxes: ReadonlyMap<DeskAction, DeskBox>): void {
      if (at !== 'desk') return
      for (const { action, button } of buttons) {
        const box = boxes.get(action)
        if (button.hidden === (box !== undefined)) button.hidden = !box
        if (!box) continue
        for (const side of ['left', 'top', 'width', 'height'] as const) {
          const value = percent(box[side])
          if (button.style[side] !== value) button.style[side] = value
        }
      }
    },
  }
}

/** 数和画在台面上的来自同一份快照 */
function createReadings(lamps: HTMLElement, next: HTMLElement) {
  const meter = (className: string, label: string, min: number, max: number) => {
    const node = el('p', className)
    for (const [name, value] of [['role', 'meter'], ['aria-label', label], ['aria-valuemin', min], ['aria-valuemax', max]] as const) node.setAttribute(name, String(value))
    return node
  }
  const speed = meter('gauge-kmh', text.hud.cab.speed, 0, GAUGE_MAX_KMH), code = el('p', 'gauge-code'), handle = meter('handle-percent', text.hud.handle, -100, 100)
  return {
    node: el('section', 'hud-readings', speed, code, next, handle, lamps),
    update({ train, atc }: Snapshot, value: number) {
      const kmh = Math.round(train.v * 3.6), percent = Math.round(value / 10)
      write(speed, String(kmh))
      set(speed, 'aria-valuenow', String(kmh))
      set(speed, 'aria-valuetext', text.hud.cab.speedValue(kmh))
      write(code, text.hud.code(atc.codeKmh))
      write(handle, text.hud.percent(percent))
      set(handle, 'aria-valuenow', String(percent))
      set(handle, 'aria-valuetext', text.hud.percent(percent))
    },
  }
}

// ---- 平面仪表板 ----

function createPanel(lamps: HTMLElement, next: HTMLElement, keyOf: (action: HudAction) => HTMLButtonElement) {
  const gauge = createGauge(), handle = createHandle()
  return {
    node: el('section', 'hud-panel',
      el('div', 'hud-state', lamps, next), gauge.node,
      el('div', 'hud-handle', handle.node, el('div', 'hud-levers', keyOf('traction'), keyOf('neutral'), keyOf('brake'))),
      el('div', 'hud-keys', ...PANEL_KEYS.map(keyOf)),
    ),
    update(current: Snapshot, value: number) {
      gauge.update(current)
      handle.update(value)
    },
  }
}

// 操作提示：一次只说一句，按要紧程度挑。告警 > 纠错 > 首次提示 > 平常状态

const HANDLE_FULL_BRAKE = -1000
/** 线路包里没有 20 码区，出现 20 就是慢速前行 */
const CREEP_CODE_KMH = 20
/** 按键被拒这类一闪而过的事，说这么久（步，1 步 20 ms）。按游戏时间算，暂停时不消失 */
const NOTICE_TICKS = 200
/** 站间连续停满 60 秒才提示可继续，见 docs/01 第 4.4 节。同样按步数，暂停不计 */
const HALTED_TICKS = 3000
/** 「约七成」：全常用制动 1.0 m/s² 的七成，见 docs/01 第 3.1、4.2 节。越站页的估算用同一个值 */
const ADVISED_BRAKE_MS2 = 0.7
const ADVISED_HANDLE = -700
/** 「起动」提示到这个速度算完成 */
const STARTED_KMH = 20
/** 「制动」提示在衡山路停稳算完成，是第二站 */
const BRAKE_HINT_STATION = 1
const HINT_ORDER: readonly HudHint[] = ['closeDoors', 'start', 'brake']

const LIT_ACTIONS = ['close', 'creep', 'requestOverride', 'releaseEmergency'] as const
/** 条件与内核相同，只用来点亮按钮；按了算不算仍由内核定 */
function canUse(action: (typeof LIT_ACTIONS)[number], { frame: { current: { atc, doors, phase, stop, train } }, handle }: HudView): boolean {
  if (action === 'close') return doors.state === 'open' && doors.closeReady
  const isEmergency = atc.intervention === 'emergency', isFullBrake = train.v === 0 && handle === HANDLE_FULL_BRAKE
  if (action === 'releaseEmergency') return isEmergency && isFullBrake
  if (isEmergency || phase !== 'stopped' || doors.state !== 'closed') return false
  return action === 'creep' ? isFullBrake && stop.alignment === 'short' && atc.codeKmh !== CREEP_CODE_KMH : stop.alignment === 'over'
}

type Tone = 'alarm' | 'caution' | 'hint' | 'plain'
type Message = readonly [Tone, string]
const NOTHING: Message = ['plain', '']

function createGuide({ line: { stations }, keys, doneHints }: HudOptions, { onHintDone, onDoorsConfirmed }: HudActions) {
  const phrases = (of: HudOptions['keys']) => text.hud.guide((action) => {
    const [code] = of[action]
    return code ? text.hud.keyName(code) : null
  })
  let say = phrases(keys), reword = (words: string): string => words
  const done = new Set(doneHints)
  let notice: { readonly text: string; readonly tick: number; readonly place: string } | null = null
  /** 界面上的事没有内核事件，先记下，到 update 时才知道是哪一步 */
  let pendingNote: string | null = null
  let isConfirmed = false
  let lastTick = 0
  /** 这一站的「拉到约七成」已经照做，之后不再催 */
  let brakedFor: number | null = null
  /** 在两站之间停下的那一步和位置。车在动、到站后为 null */
  let halt: { readonly tick: number; readonly x: number } | null = null

  const message = el('p', 'hud-message')
  message.setAttribute('role', 'status')
  const confirm = button(text.hud.confirm, 'menu-primary hud-confirm', () => {
    setConfirmed(true)
    confirm.hidden = true
  })
  confirm.addEventListener('mousedown', (event) => event.preventDefault()) // 同仪表板按钮，不抢焦点
  confirm.hidden = true

  function setConfirmed(value: boolean): void {
    if (isConfirmed === value) return
    isConfirmed = value
    onDoorsConfirmed(value)
  }
  /** 门或阶段变了，刚才那句就过时了 */
  const placeOf = ({ phase, doors }: Snapshot): string => `${phase} ${doors.state}`

  function finishHint({ doors, phase, stop, train }: Snapshot): void {
    const hint = HINT_ORDER.find((id) => !done.has(id))
    if (!hint) return
    const isDone = {
      closeDoors: doors.locked,
      start: train.v * 3.6 > STARTED_KMH,
      brake: phase === 'stopped' && stop.stationIndex === BRAKE_HINT_STATION,
    }[hint]
    if (!isDone) return
    done.add(hint)
    onHintDone(hint)
  }

  /** 正该做的那条首次提示；还没轮到就没有 */
  function hintFor({ doors, phase, stop }: Snapshot): Message | null {
    const hint = HINT_ORDER.find((id) => !done.has(id))
    const isTime = {
      closeDoors: doors.state === 'open',
      start: phase === 'readyToDepart' || phase === 'running',
      brake: phase === 'running' && stop.stationIndex === BRAKE_HINT_STATION,
    }
    return hint && isTime[hint] ? ['hint', say.hint[hint]] : null
  }

  function alarmFor({ atc, train }: Snapshot, handle: number): Message | null {
    if (atc.intervention === 'emergency') {
      if (train.v > 0) return ['alarm', say.emergencyMoving]
      return ['alarm', handle === HANDLE_FULL_BRAKE ? say.emergencyRelease : say.emergencyPull]
    }
    if (atc.intervention === 'service') return ['alarm', say.service(handle > 0)]
    return atc.needHandleNeutral ? ['caution', say.neutral] : null
  }

  /** 推了牵引却不会动，要说明原因 */
  function blockedFor({ doors, phase }: Snapshot, handle: number, isUnconfirmed: boolean): Message | null {
    if (isUnconfirmed) return ['caution', handle > 0 ? say.pushedUnconfirmed : say.confirm]
    if (handle <= 0 || doors.locked || phase !== 'dwell') return null
    return ['caution', doors.state === 'open' ? say.pushedOpen : say.pushedClosing]
  }

  function brakeNowFor({ atc, stop, train }: Snapshot, handle: number): Message | null {
    const isLate = stop.distanceM > 0 && train.v ** 2 / 2 / stop.distanceM >= ADVISED_BRAKE_MS2
    // 过了最后一个标还催，只会停得很冲
    if (!isLate || stop.marker === 8 || atc.codeKmh === CREEP_CODE_KMH || brakedFor === stop.stationIndex) return null
    if (handle > ADVISED_HANDLE) return ['caution', say.brakeNow]
    brakedFor = stop.stationIndex
    return null
  }

  function stoppedFor({ atc, doors, stop }: Snapshot, handle: number, isEasy: boolean): Message {
    const errorM = stop.errorM ?? 0
    if (doors.state !== 'closed') return ['plain', say.opening]
    if (atc.codeKmh === CREEP_CODE_KMH) return ['caution', handle < 0 ? say.creepNeutral : say.creepPush]
    if (stop.alignment === 'short') return ['caution', handle === HANDLE_FULL_BRAKE ? say.shortCreep(errorM) : say.shortPull(errorM)]
    return stop.alignment === 'over' ? ['caution', say.over(errorM)] : ['plain', say.aligned(errorM, isEasy)]
  }

  function dwellFor({ doors, scheduleDeltaS, stop }: Snapshot): Message {
    if (doors.state !== 'open') return ['plain', say.closing]
    if (scheduleDeltaS === null) return ['plain', say.doorsOpen] // 始发站，随时可关
    const station = stations[stop.stationIndex]
    return ['plain', doors.closeReady || !station ? say.canClose : say.dwell(station.name.zh, station.dwellS)]
  }

  function choose({ frame: { current }, handle, difficulty }: HudView): Message {
    const { atc, phase, stop } = current
    if (phase === 'finished') return ['plain', say.arrived(stations[stop.stationIndex]?.name.zh ?? '')]
    if (phase === 'failed') return NOTHING
    const urgent = alarmFor(current, handle) ?? (notice ? ['caution', notice.text] as const : null) ?? blockedFor(current, handle, isUnconfirmed(current, difficulty))
    if (urgent) return urgent
    if (phase === 'stopped') return stoppedFor(current, handle, difficulty === 'easy')
    if (phase === 'running') {
      if (atc.codeKmh === CREEP_CODE_KMH) return ['caution', say.creepMoving]
      if (halt && current.tick - halt.tick >= HALTED_TICKS) return ['plain', say.halted]
      return (difficulty === 'easy' ? brakeNowFor(current, handle) : null) ?? hintFor(current) ?? NOTHING
    }
    return hintFor(current) ?? (phase === 'dwell' ? dwellFor(current) : ['plain', say.ready])
  }

  const isUnconfirmed = ({ phase }: Snapshot, difficulty: Difficulty): boolean => difficulty === 'rules' && phase === 'readyToDepart' && !isConfirmed

  /** 停着的时候一直记最早那一步。位置变了就是中间动过 */
  function trackHalt({ phase, tick, train: { v, x } }: Snapshot, isRewound: boolean): void {
    if (phase !== 'running' || v !== 0) halt = null
    else if (!halt || isRewound || halt.x !== x) halt = { tick, x }
  }

  /** 事件只有原因，要怎么补救还得看停在哪里 */
  function refusalOf({ request, reason, station }: Extract<SimEvent, { type: 'doorRefused' }>, { stop, phase }: Snapshot): string {
    const { refused } = say
    if (reason === 'moving') return refused.moving
    if (reason === 'wrongSide') return refused.wrongSide(stations[station]?.doorSide ?? 'left')
    if (reason === 'notAvailable') return phase === 'stopped' && request === 'requestOverride' ? refused.alreadyAligned : refused.closed
    return stop.alignment === 'short' ? refused.short : stop.alignment === 'over' ? refused.over : refused.away
  }

  return {
    node: el('div', 'hud-guide', message, confirm),
    notify(words: string): void { pendingNote = words },
    setKeys(words: KeyWords): void {
      say = phrases(words.keys)
      reword = (line) => words.say(line)
    },
    handleEvents(events: readonly SimEvent[], current: Snapshot): void {
      for (const event of events) {
        const note = event.type === 'doorRefused' ? refusalOf(event, current) : event.type === 'doorClosing' && event.early ? say.closedEarly : null
        if (note) notice = { text: note, tick: current.tick, place: placeOf(current) }
      }
    },
    update(view: HudView): void {
      const { frame: { current }, difficulty } = view
      const isRewound = current.tick < lastTick // 重开了
      lastTick = current.tick
      if (isRewound || current.phase === 'stopped') brakedFor = null
      if (pendingNote !== null) notice = { text: pendingNote, tick: current.tick, place: placeOf(current) }
      pendingNote = null
      if (notice && (isRewound || current.tick - notice.tick >= NOTICE_TICKS || notice.place !== placeOf(current))) notice = null
      trackHalt(current, isRewound)
      finishHint(current)
      if (isRewound || (current.phase !== 'readyToDepart' && current.phase !== 'running')) setConfirmed(false)
      const [tone, words] = choose(view)
      write(message, reword(words))
      if (message.dataset.tone !== tone) message.dataset.tone = tone
      confirm.hidden = !isUnconfirmed(current, difficulty)
    },
  }
}

// 双针速度表：0 在左下，顺时针 240° 到 90

const GAUGE_MAX_KMH = 90
const GAUGE_SWEEP_DEG = 240
const angleOf = (kmh: number): number => (Math.min(GAUGE_MAX_KMH, Math.max(0, kmh)) / GAUGE_MAX_KMH - 0.5) * GAUGE_SWEEP_DEG

function createGauge() {
  const at = (kmh: number, radius: number) => {
    const angle = angleOf(kmh) * Math.PI / 180
    return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) }
  }
  const values = Array.from({ length: GAUGE_MAX_KMH / 5 + 1 }, (_, i) => i * 5)
  const ticks = values.map((kmh) => {
    const outer = at(kmh, 100), inner = at(kmh, kmh % 10 ? 94 : 90)
    return svg('line', { class: 'gauge-tick', 'data-value': kmh, x1: outer.x, y1: outer.y, x2: inner.x, y2: inner.y })
  })
  const numbers = values.filter((kmh) => kmh % 10 === 0).map((kmh) => {
    const { x, y } = at(kmh, 114)
    return svg('text', { x, y: y + 5 }, String(kmh))
  })
  // 红针只占外圈，黄针只占内圈，重合时两根都看得见
  const limit = svg('path', { class: 'gauge-limit', d: 'M0 -87L8 -70H-8Z' })
  const speed = svg('path', { class: 'gauge-speed', d: 'M0 -68L4 0H-4Z' })
  const kmh = svg('text', { class: 'gauge-kmh', y: 43 }), code = svg('text', { class: 'gauge-code', y: 91 })
  return {
    node: svg('svg', { class: 'gauge', viewBox: '-128 -124 256 222', role: 'img', 'aria-label': text.hud.gauge },
      ...ticks, ...numbers, limit, speed, svg('circle', { class: 'gauge-hub', r: 7 }), kmh, svg('text', { class: 'gauge-unit', y: 68 }, 'km/h'), code),
    update({ train, atc }: Snapshot) {
      const speedKmh = train.v * 3.6
      limit.setAttribute('transform', `rotate(${angleOf(atc.codeKmh)})`)
      speed.setAttribute('transform', `rotate(${angleOf(speedKmh)})`)
      write(kmh, String(Math.round(speedKmh)))
      write(code, text.hud.code(atc.codeKmh))
    },
  }
}

/** 手柄行程的一半，画在 200 高的图里 */
const HANDLE_TRAVEL = 84

function createHandle() {
  const yOf = (percent: number) => 100 - percent / 100 * HANDLE_TRAVEL
  const ticks = Array.from({ length: 21 }, (_, i) => 100 - i * 10).map((percent) =>
    svg('line', { class: 'handle-tick', 'data-value': percent, x1: percent % 50 ? 68 : 62, x2: 76, y1: yOf(percent), y2: yOf(percent) }))
  const { traction, coast, brake } = text.hud.detents
  const labels = [[100, traction], [50, '50'], [0, coast], [-50, '50'], [-100, brake]] as const
  const knob = svg('rect', { class: 'handle-knob', x: 60, y: -7, width: 46, height: 14, rx: 2 })
  const percent = el('p', 'handle-percent')
  return {
    node: el('div', 'handle', percent, svg('svg', { viewBox: '0 0 110 200', role: 'img', 'aria-label': text.hud.handle },
      svg('line', { class: 'handle-track', x1: 84, x2: 84, y1: yOf(100), y2: yOf(-100) }), ...ticks,
      ...labels.map(([value, label]) => svg('text', { x: 54, y: yOf(value) + 5 }, label)), knob)),
    update(handle: number) {
      knob.setAttribute('transform', `translate(0 ${yOf(handle / 10)})`)
      write(percent, text.hud.percent(handle / 10))
    },
  }
}

const PANEL_KEYS = ['openLeft', 'close', 'openRight', 'requestOverride', 'creep', 'releaseEmergency', 'emergency', 'pause'] as const

/** 按下和松开成对的按钮。全网驾驶也用 */
export function createKeys(keys: HudOptions['keys'], { onPress, onRelease }: Pick<HudActions, 'onPress' | 'onRelease'>) {
  const held = new Set<HudAction>()
  const release = (action: HudAction) => { if (held.delete(action)) onRelease(action) }
  const press = (action: HudAction) => {
    if (held.has(action)) return
    held.add(action)
    onPress(action)
  }
  const nodes = new Map<HudAction, HTMLButtonElement>()
  const create = (action: HudAction) => {
    const [code] = keys[action]
    const node = el('button', `hud-key key-${action}`, el('span', '', text.hud.keys[action]), ...(code ? [el('kbd', '', text.hud.keyName(code))] : []))
    node.type = 'button'
    // 焦点留在原处，否则点过按钮后空格会变成按这个按钮
    node.addEventListener('mousedown', (event) => event.preventDefault())
    node.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return
      node.setPointerCapture(event.pointerId)
      press(action)
    })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) node.addEventListener(type, () => release(action))
    node.addEventListener('click', (event) => {
      if (event.detail !== 0) return // 鼠标和触摸已由上面处理，这里只管键盘和读屏软件
      press(action)
      release(action)
    })
    nodes.set(action, node)
    return node
  }
  return {
    of: (action: HudAction) => nodes.get(action) ?? create(action),
    /** 换按钮上的字，键名不变 */
    name(action: HudAction, label: string) {
      const span = nodes.get(action)?.querySelector('span')
      if (span) write(span, label)
    },
    /** 换按钮上写的键名。没有键的就不写 */
    rekey(next: HudOptions['keys']) {
      keys = next
      for (const [action, node] of nodes) {
        const [code] = next[action], shown = node.querySelector('kbd')
        if (!code) shown?.remove()
        else if (shown) write(shown, text.hud.keyName(code))
        else node.append(el('kbd', '', text.hud.keyName(code)))
      }
    },
    isHeld: (action: HudAction) => held.has(action),
    releaseAll: () => held.forEach(release),
  }
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Readonly<Record<string, string | number>>, ...children: (Node | string)[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value))
  node.append(...children)
  return node
}
