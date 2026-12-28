import type { Medal, SimOptions } from '../core/index.ts'
import type { CityChoice } from '../line/cities.ts'
import { lineRides, optionalRides, type Ride } from '../line/metro-rides.ts'
import type { Line } from '../line/schema.ts'
import { cityButton, type Shown } from './city-pick.ts'
import { installHint } from './full-screen.ts'
import { handbookText } from './text.handbook-entry.zh.ts'
import { practiceEntry } from './text.practice-entry.zh.ts'
import { settingsText } from './text.settings.zh.ts'
import { text, type Problem } from './text.zh.ts'

// 开始页：线路图、难度、上次成绩、开始驾驶。另有几个菜单共用的小工具。

type Difficulty = SimOptions['difficulty']
const DIFFICULTIES: readonly Difficulty[] = ['easy', 'driver', 'rules']

export interface StartData {
  readonly line: Line
  readonly difficulty: Difficulty
  readonly lastRun: { readonly difficulty: Difficulty; readonly card: { readonly total: number; readonly medal: Medal | null } } | null
  readonly problems: readonly Problem[]
  /** 可以换的城市。只有一座时不给 */
  readonly cities?: { readonly now: string; readonly all: readonly Shown[] }
  /** 地址里写了一座没有的城 */
  readonly isCityMissing?: boolean
  /** 这座城没有三站挑战：不放那一块。credit 是页脚里地图的署名 */
  readonly bare?: { readonly credit: string } | null
}
export interface StartActions {
  readonly onCity?: (id: string) => void
  readonly onDifficulty: (difficulty: Difficulty) => void
  /** 只会调用一次；之后由调用方关掉这一页 */
  readonly onStart: (difficulty: Difficulty) => void
  /** 去看全网。不给就没有这个入口 */
  readonly onAtlas?: () => void
  /** 去全网驾驶。不给就没有这个入口 */
  readonly onMetro?: () => void
  /** 点亮的全网、成绩和最近几趟。不给就没有这个入口 */
  readonly onHandbook?: () => void
  /** 上次没开完的交路。没有就不显示 */
  readonly resume?: { readonly label: string; readonly note: string; readonly onOpen: () => void } | null
  /** 去练习和值守。不给就没有这个入口 */
  readonly onPractice?: () => void
  /** 直接开某条线的示范短程。不给就没有选线那一块 */
  readonly onRide?: (ride: Ride) => void
  /** 不给就没有「设置」 */
  readonly onSettings?: () => void
  /** 打开全部来源。不给就只列线路包里的 */
  readonly onSources?: () => void
  /** 已记的挑错。一条都没有时不放入口 */
  readonly reports?: { readonly count: number; readonly onOpen: () => void }
}

/** 放进 root 并取得焦点。返回值用来关掉 */
export function openStart(root: HTMLElement, data: StartData, actions: StartActions): () => void {
  const { line, bare = null } = data
  const names = line.stations.map(({ name }) => name.zh)
  let { difficulty } = data

  const begin = button(text.start.begin, 'menu-primary start-begin', () => {
    begin.disabled = true
    begin.textContent = text.start.beginning
    actions.onStart(difficulty)
  })
  const sources = button(text.start.sources, 'menu-link', () => { if (actions.onSources) actions.onSources(); else openSources(page, line) })
  const [firstStation] = line.stations
  const distanceSource = firstStation && line.sources[firstStation.centreM.source]?.title
  const lineName = el('p', 'start-line', line.name.zh, el('span', 'start-direction', line.direction.zh))
  const grade = el('p', 'start-grade', el('strong', '', text.start.grade[line.grade]), text.start.gradeNote[line.grade])
  const title = el('h1', '', text.start.route(names[0] ?? '', names.at(-1) ?? '')), notice = noticeOf(data.problems)
  const difficulties = chooseDifficulty(difficulty, (next) => {
    difficulty = next
    actions.onDifficulty(next)
  })
  const last = el('section', 'start-last', el('h2', '', text.start.last), ...describeLast(data.lastRun))
  const isHome = Boolean(actions.onMetro ?? actions.onAtlas ?? actions.onRide)

  const page = el('main', `menu start${isHome ? ' is-home' : ''}${bare ? ' is-plain' : ''}`,
    ...(isHome ? [
      drawHero(data, actions), ...installHint(),
      ...(actions.onRide ? [chooseRide(actions.onRide, data.cities?.all.find(({ id }) => id === data.cities?.now)?.stamped ?? null)] : []),
      bare ? notice : el('section', 'start-trial', notice, el('div', 'trial-body',
        el('div', 'trial-name', el('p', 'trial-kind', text.home.trial), title, lineName, grade),
        drawRoute(line, SMALL_MAP), difficulties, el('div', 'trial-go', last, begin))),
    ] : [
      el('header', 'start-head', lineName, grade),
      el('div', 'start-route', title, drawRoute(line, LARGE_MAP)),
      notice,
      el('div', 'start-order', difficulties, last, el('div', 'start-go', begin)),
    ]),
    el('footer', 'start-foot',
      bare ? el('p', '', text.start.cityData(bare.credit)) : el('p', '', text.start.data, distanceSource ? text.start.distanceSource(distanceSource) : '', text.start.map(line.alignment.attribution)),
      el('p', 'start-safety', text.start.safety),
      sources, ...(actions.onSettings ? [button(settingsText.open, 'menu-link start-settings', actions.onSettings)] : []), ...(actions.reports?.count ? [button(text.review.reports(actions.reports.count), 'menu-link start-reports', actions.reports.onOpen)] : []),
    ),
  )
  page.setAttribute('aria-label', text.start.label)
  keepKeys(page)
  root.append(page)
  ;(bare ? page.querySelector<HTMLElement>('.start-metro') ?? begin : begin).focus({ preventScroll: true }) // 小屏幕上先看到横幅，不滚到按钮那里
  return () => page.remove()
}

// 全网的部分，排在三站前面。键盘从难度往下，仍先到开始驾驶

/** 画在 skyline.svg，由样式垫在字下面 */
function drawHero({ cities, isCityMissing }: StartData, { onMetro, onPractice, onAtlas, onHandbook, onCity, resume }: StartActions): HTMLElement {
  const wayOf = (className: string, label: string, note: string, onClick: () => void): HTMLButtonElement => {
    const way = button(label, `home-way ${className}`, onClick)
    way.append(el('span', '', note))
    return way
  }
  const row = cities && onCity ? [cityButton(cities, onCity)] : [], missing = isCityMissing ? [el('p', 'home-missing', text.home.cityMissing)] : []
  for (const node of missing) node.setAttribute('role', 'status')
  return el('header', 'home-hero', ...row, el('h1', '', text.home.title), el('p', 'home-lead', text.home.lead), ...missing, el('div', 'home-ways',
    ...(onMetro ? [wayOf('menu-primary start-metro', text.metro.entry, text.metro.entryNote, onMetro)] : []),
    ...(onHandbook ? [wayOf('start-handbook', handbookText.entry, handbookText.entryNote, onHandbook)] : []),
    ...(onPractice ? [wayOf('start-practice', practiceEntry.name, practiceEntry.note, onPractice)] : []),
    ...(onAtlas ? [wayOf('start-atlas', text.atlas.entry, text.atlas.entryNote, onAtlas)] : [])),
    ...(resume ? [wayOf('start-resume', resume.label, resume.note, resume.onOpen)] : []))
}

/** 每条线一处看全。指着或走到哪条，上面一行就说它从哪开到哪；键上也写着终点，手指点之前看得到 */
function chooseRide(onRide: (ride: Ride) => void, stamped: Shown['stamped']): HTMLElement {
  const { home } = text, preview = el('p', 'home-preview', home.hint, ...(stamped && stamped.count < stamped.of ? [el('span', '', home.stamped(stamped.count, stamped.of))] : []))
  const keyOf = (ride: Ride): HTMLElement => {
    const { line, name, colour, stations, title, km, minutes } = ride
    const show = (): void => {
      preview.style.setProperty('--line', colour)
      preview.replaceChildren(el('b', '', name), el('strong', '', home.path(stations)), el('span', '', title), el('span', '', home.km(km)), ...(minutes === null ? [] : [el('span', '', home.minutes(minutes))]))
    }
    const key = button('', 'home-key', () => onRide(ride))
    const short = text.atlas.short(line, name), to = stations.at(-1) ?? '', isOption = ride.id !== line
    key.append(el('strong', '', isOption ? home.option(short) : short), el('span', '', optionalRides().includes(ride) && minutes !== null ? home.minutes(minutes) : home.toward(to, minutes)))
    key.style.setProperty('--line', colour)
    key.setAttribute('aria-label', home.rideLabel(name, stations, title) + (minutes === null ? '' : `，${home.minutes(minutes)}`))
    key.addEventListener('pointerenter', show)
    key.addEventListener('focus', show)
    return key
  }
  // 可选段不是一条线，排在所有线后面
  return el('section', 'home-rides', el('div', 'home-rides-head', el('h2', '', home.rides), preview), el('div', 'home-grid', el('div', 'home-keys', ...lineRides().map(keyOf)), ...optionalRides().filter(({ id, line }) => id !== line).map(keyOf)))
}

function chooseDifficulty(selected: Difficulty, onChange: (difficulty: Difficulty) => void): HTMLElement {
  const choices = DIFFICULTIES.map((difficulty) => {
    const input = el('input', '')
    input.type = 'radio'
    input.name = 'difficulty'
    input.checked = difficulty === selected
    input.addEventListener('change', () => onChange(difficulty))
    const { name, note } = text.difficulty[difficulty]
    return el('label', 'start-choice', input, el('strong', '', name), el('span', '', note))
  })
  return el('fieldset', 'start-difficulty', el('legend', '', text.start.difficulty), ...choices)
}

function describeLast(last: StartData['lastRun']): HTMLElement[] {
  if (!last) return [el('p', 'start-none', text.start.noLast)]
  const { card: { total, medal }, difficulty } = last
  const { name } = text.difficulty[difficulty]
  if (difficulty !== 'easy') return [el('p', 'start-total', text.points(total)), el('p', '', `${medal ? text.medal[medal] : text.noMedal} · ${name}`)]
  return [starsOf(medal, 'start-total'), el('p', '', name)]
}

function openSources(root: HTMLElement, line: Line): void {
  const items = Object.values(line.sources).map(({ title, url, caveat, accessed }) =>
    el('li', '', el('strong', '', title), el('span', 'sources-url', url), el('span', '', text.sources.caveat(caveat, accessed))))
  const close = openDialog(root, 'sources', text.start.sources, [
    // 放在最前面：打开时焦点落在它上面，面板不会一开就滚到底
    button(text.sources.close, 'menu-secondary sources-close', () => close()),
    el('p', '', text.sources.levels), el('p', '', text.sources.train), el('p', '', text.sources.offline),
    el('ul', '', ...items),
  ], () => close())
}

// 线路图：按线路包的采样画真实走向，转到始末站连线水平，所以另标北向

/** 图的大小、始末站离边多远、过了末站再画多长。isBrief 只留站名和站距，给首页用 */
interface MapFrame { readonly width: number; readonly height: number; readonly left: number; readonly right: number; readonly stubM: number; readonly isBrief: boolean }
const LARGE_MAP: MapFrame = { width: 1200, height: 400, left: 130, right: 220, stubM: 170, isBrief: false }
const SMALL_MAP: MapFrame = { width: 290, height: 110, left: 28, right: 70, stubM: 0, isBrief: true }
const TICK_M = 100
/** 站圈附近不画刻度 */
const STOP_CLEAR_M = 40

function drawRoute({ stations, direction, alignment, samples }: Line, { width: WIDTH, height: HEIGHT, left: LEFT, right: RIGHT, stubM: STUB_M, isBrief }: MapFrame): SVGSVGElement {
  const at = (m: number) => {
    const [x = 0, y = 0] = samples[Math.round((m - alignment.fromM) / alignment.stepM)] ?? []
    return { x, y }
  }
  const centres = stations.map(({ centreM }) => centreM.value)
  const firstM = centres[0] ?? alignment.fromM, lastM = centres.at(-1) ?? firstM
  const first = at(firstM), last = at(lastM)
  const turn = Math.atan2(last.y - first.y, last.x - first.x)
  const scale = (WIDTH - LEFT - RIGHT) / Math.hypot(last.x - first.x, last.y - first.y)
  /** 沿始末站连线向右、向上的距离 */
  const flat = (m: number) => {
    const { x, y } = at(m), dx = (x - first.x) * scale, dy = (y - first.y) * scale
    return { right: dx * Math.cos(turn) + dy * Math.sin(turn), up: dy * Math.cos(turn) - dx * Math.sin(turn) }
  }
  const metres = Array.from({ length: Math.floor((lastM + STUB_M - firstM) / 10) + 1 }, (_, i) => firstM + i * 10)
  const heights = metres.map((m) => flat(m).up)
  const middle = (Math.min(...heights) + Math.max(...heights)) / 2
  const place = (m: number) => {
    const { right, up } = flat(m)
    return { x: LEFT + right, y: HEIGHT / 2 + middle - up }
  }
  const pathOf = (list: readonly number[]) => list.map((m, i) => `${i ? 'L' : 'M'}${place(m).x.toFixed(1)} ${place(m).y.toFixed(1)}`).join('')

  /** 从线上垂直向下方让开 offset */
  const beside = (m: number, offset: number) => {
    const a = place(m - 5), b = place(m + 5), { x, y } = place(m), length = Math.hypot(b.x - a.x, b.y - a.y)
    return { x: x - (b.y - a.y) / length * offset, y: y + (b.x - a.x) / length * offset }
  }
  const isClear = (m: number) => m < lastM && centres.every((centre) => Math.abs(m - centre) > STOP_CLEAR_M)
  const ticks = metres.filter((m) => (m - firstM) % TICK_M === 0 && isClear(m)).map((m) => {
    const near = beside(m, 11), far = beside(m, 19)
    return `M${near.x} ${near.y}L${far.x} ${far.y}`
  }).join('')
  const tip = place(lastM + STUB_M), before = place(lastM + STUB_M - 20)
  const heading = Math.atan2(tip.y - before.y, tip.x - before.x) * 180 / Math.PI

  const label = text.start.routeLabel(stations.map(({ name }) => name.zh), direction.zh)
  if (isBrief) {
    return svg('svg', { class: 'route', viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img', 'aria-label': label },
      svg('path', { class: 'route-track', d: pathOf(metres) }),
      ...stations.flatMap(({ name, centreM }, i) => {
        const { x, y } = place(centreM.value), next = centres[i + 1], stop = svg('circle', { class: 'route-stop', cx: x, cy: y, r: 7 })
        if (next === undefined) return [stop, svg('text', { class: 'route-name route-side', x: x + 14, y: y - 14 }, name.zh)]
        const half = beside((centreM.value + next) / 2, 24)
        return [stop, svg('text', { class: 'route-name', x, y: y - 16 }, name.zh), svg('text', { class: 'route-distance', x: half.x, y: half.y + 5 }, text.start.distance(next - centreM.value))]
      }))
  }

  const labels = stations.flatMap(({ name, centreM }, i) => {
    const { x, y } = place(centreM.value)
    const next = centres[i + 1]
    const stop = svg('circle', { class: 'route-stop', cx: x, cy: y, r: 13 })
    // 末站左边是来的弯道，站名放到右侧才不压线
    if (next === undefined) {
      return [stop, svg('text', { class: 'route-name route-side', x: x + 28, y: y - 30 }, name.zh), svg('text', { class: 'route-side', x: x + 28, y: y - 6 }, name.en)]
    }
    const half = beside((centreM.value + next) / 2, 62)
    return [
      stop,
      svg('text', { class: 'route-name', x, y: y - 56 }, name.zh),
      svg('text', { x, y: y - 32 }, name.en),
      svg('text', { class: 'route-distance', x: half.x, y: half.y + 7 }, text.start.distance(next - centreM.value)),
    ]
  })
  return svg('svg', { class: 'route', viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img', 'aria-label': label },
    svg('path', { class: 'route-ticks', d: ticks }),
    svg('path', { class: 'route-track', d: pathOf(metres) }),
    svg('path', { class: 'route-arrow', d: 'M-14 -13L8 0L-14 13', transform: `translate(${tip.x} ${tip.y}) rotate(${heading})` }),
    ...labels,
    svg('text', { class: 'route-direction', x: tip.x, y: tip.y + 48 }, direction.zh),
    svg('g', { transform: `translate(40 ${HEIGHT - 50})` },
      svg('path', { class: 'route-north', d: 'M0 22L0 -20M-7 -9L0 -20L7 -9', transform: `rotate(${turn * 180 / Math.PI})` }),
      svg('text', { class: 'route-side', x: 36, y: -6 }, text.start.north),
      svg('text', { class: 'route-side', x: 36, y: 18 }, text.start.scale(TICK_M))),
  )
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Readonly<Record<string, string | number>>, ...children: (Node | string)[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value))
  node.append(...children)
  return node
}

// 菜单共用

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.append(...children)
  return node
}

export function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, label)
  node.type = 'button'
  node.addEventListener('click', onClick)
  return node
}

export function starsOf(medal: Medal | null, className: string): HTMLElement {
  const stars = el('p', className, text.stars(medal))
  stars.setAttribute('role', 'img')
  stars.setAttribute('aria-label', text.starsLabel(medal))
  return stars
}

/** 没有问题时是空的，不占地方 */
export function noticeOf(problems: readonly Problem[]): HTMLElement {
  const notice = el('div', 'menu-notice', ...problems.map((problem) => el('p', '', text.problem(problem))))
  notice.setAttribute('role', 'status')
  return notice
}

const MENU_KEYS = new Set(['Space', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

/** 驾驶键盘挂在 window 上，会吞掉空格和方向键。菜单里按下的不往外传；松开的照传，免得开车时按住的键一直不放 */
export function keepKeys(node: HTMLElement): void {
  node.addEventListener('keydown', (event) => {
    if (!MENU_KEYS.has(event.code)) return
    event.stopPropagation()
    // 开车时按住的键带进菜单，自动重复不能算作按下按钮
    if (event.repeat && (event.code === 'Space' || event.code === 'Enter')) event.preventDefault()
  })
}

/** 盖在最上层，焦点留在里面，关掉后焦点回到原处。给了 onEscape 就由它处理 Esc，否则 Esc 照常传给应用 */
export function openDialog(root: HTMLElement, className: string, title: string, content: readonly HTMLElement[], onEscape?: () => void): () => void {
  const dialog = el('dialog', `menu ${className}`, el('h1', '', title), ...content)
  dialog.setAttribute('aria-label', title)
  keepKeys(dialog)
  dialog.addEventListener('keydown', (event) => {
    if (event.code !== 'Escape') return
    event.preventDefault() // 不让浏览器自己关掉
    if (!onEscape) return
    event.stopPropagation()
    onEscape()
  })
  dialog.addEventListener('cancel', (event) => event.preventDefault())
  root.append(dialog)
  dialog.showModal()
  // 「车站介绍」排在最前面，但一打开回车和手柄 A 该按到的是主按钮
  if (document.activeElement?.classList.contains('card-link')) (dialog.querySelector<HTMLElement>('.menu-primary:not(:disabled)') ?? dialog.querySelector<HTMLElement>('.pause-actions button'))?.focus({ preventScroll: true })
  dialog.scrollTop = 0
  return () => {
    dialog.close()
    dialog.remove()
  }
}
