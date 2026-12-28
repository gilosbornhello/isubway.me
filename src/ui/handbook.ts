import { button, el, keepKeys } from './start.ts'
import { createMap, type MapSection } from './handbook-map.ts'
import { createChart } from './chart.ts'
import { describeDuty, type EndStop } from './duty-end.ts'
import type { CurveSample, CurveStop } from './curve.ts'
import { handbookText as words } from './text.handbook.zh.ts'
import { text } from './text.zh.ts'

// 司机手册的五页：点亮全网、城市护照、各线成绩、最近十趟、开过的车。只画给进来的数，不碰存储和线网。

export type HandbookTab = keyof typeof words.tabs
export interface BookLine { readonly id: string; readonly name: string; readonly colour: string; readonly sections: readonly BookSection[]; readonly stop: string | null; readonly gap: string | null; readonly trip: string | null }
export interface BookSection extends MapSection { readonly a: string; readonly b: string; readonly times: number; /** 有几次是旧记录，没写是哪条线开的 */ readonly isUnsure: boolean }
export interface BookTrip {
  readonly id: string; readonly when: string; readonly line: BookLine | undefined; readonly from: string; readonly to: string; readonly facts: string; readonly timed: string | null; readonly isAuto: boolean
  /** 能不能回看，不能的说为什么 */
  readonly noReplay: string | null
  readonly samples: readonly CurveSample[]; readonly stops: readonly CurveStop[]; readonly duty: readonly EndStop[] | null
  readonly isLimitInferred: boolean | 'partly'
}
export interface BookTrain { readonly name: string; readonly lines: readonly string[]; readonly cars: number; readonly way: string; readonly times: number }
export interface StampChip { readonly id: string; readonly name: string; readonly colour: string }
export interface Passport {
  readonly city: string; readonly total: number
  readonly pages: readonly { readonly line: BookLine; readonly kind: 'own' | 'watch' | null; readonly notes: readonly string[] }[]
  /** of 是 null 的没去过 */
  readonly others: readonly { readonly name: string; readonly of: number | null; readonly stamps: readonly StampChip[] }[]
}
export interface HandbookData { readonly passport: Passport; readonly sum: string; readonly auto: string | null; readonly lines: readonly BookLine[]; readonly trips: readonly BookTrip[]; readonly trains: readonly BookTrain[]; readonly credit: string }
export interface HandbookActions {
  /** 从 from 开往 to，两站相邻 */
  readonly onSection: (line: string, from: string, to: string) => void
  readonly onReplay: (id: string) => void
  readonly onAgain: (id: string) => void
  readonly onExport: () => void
  /** 返回删没删掉 */
  readonly onDrop: () => boolean
  readonly onExit: () => void
}
export interface Handbook { show(data: HandbookData, nameOf: (station: string) => string): void; problem(onRetry: () => void): void; close(): void }

export function openHandbook(root: HTMLElement, start: HandbookTab, actions: HandbookActions): Handbook {
  let tab = start, data: HandbookData | null = null, nameOf = (id: string): string => id, map: ReturnType<typeof createMap> | null = null, openLine: ((line: BookLine) => void) | null = null
  const body = el('div', 'book-body', status(words.loading)), sum = el('p', 'book-sum'), keys = (Object.keys(words.tabs) as HandbookTab[]).map((id) => ({ id, key: button(words.tabs[id], 'book-tab', () => { tab = id; draw(); key(id)?.focus() }) }))
  const key = (id: HandbookTab): HTMLElement | undefined => keys.find((own) => own.id === id)?.key
  const tabs = el('div', 'book-tabs', ...keys.map((own) => own.key))
  tabs.setAttribute('role', 'group')
  tabs.setAttribute('aria-label', words.tabLabel)
  const drop = button(words.data.drop, 'menu-link', () => {
    if (drop.textContent !== words.data.confirm) { drop.textContent = words.data.confirm; return }
    drop.textContent = words.data.drop
    said.textContent = actions.onDrop() ? words.data.dropped : words.data.failed
  }), said = el('p', 'book-said')
  drop.addEventListener('blur', () => { drop.textContent = words.data.drop })
  said.setAttribute('role', 'status')
  const page = el('main', 'menu book', el('header', 'book-head', el('h1', '', words.title), tabs, button(words.back, 'menu-secondary book-exit', actions.onExit)), sum, body,
    el('footer', 'book-foot', el('span', '', words.data.note), button(words.data.export, 'menu-link', actions.onExport), drop, said))
  page.setAttribute('aria-label', words.title)
  keepKeys(page)
  page.addEventListener('keydown', (event) => { if (event.code === 'Escape') actions.onExit() })
  root.append(page)
  key(tab)?.focus({ preventScroll: true })

  function draw(): void {
    for (const own of keys) own.key.setAttribute('aria-pressed', String(own.id === tab))
    if (!data) return
    sum.replaceChildren(data.sum, ...(data.auto ? [el('span', '', data.auto)] : []))
    map?.close()
    map = null
    body.dataset.tab = tab
    if (tab === 'map') drawMap(data)
    else body.replaceChildren(tab === 'stamps' ? passportPage(data.passport, (line) => { tab = 'map'; draw(); openLine?.(line) }) : tab === 'lines' ? bestTable(data.lines) : tab === 'trips' ? tripList(data.trips, actions) : trainList(data.trains))
  }

  function drawMap({ lines, credit }: HandbookData): void {
    const side = el('div', 'book-side'), card = el('section', 'book-card'), all = lines.flatMap(({ sections }) => sections), lit = all.filter(({ state }) => state === 'lit').length
    card.setAttribute('role', 'status')
    const own = map = createMap(all.map((section) => ({ ...section, colour: lines.find(({ id }) => id === section.line)?.colour ?? '' })), pick, credit)
    const rest = (): void => { card.replaceChildren(el('strong', '', words.lit(lit, all.length)), el('p', '', words.map.hint), el('p', 'book-rule', words.rule)) }
    function pick(id: string): void {
      const section = all.find((one) => one.id === id), line = lines.find((one) => one.id === section?.line)
      if (!section || !line) return
      own.pick(id)
      const a = nameOf(section.a), b = nameOf(section.b), go = (from: string, to: string) => button(words.section.toward(nameOf(to)), 'menu-primary', () => actions.onSection(line.id, from, to))
      card.replaceChildren(el('strong', '', chip(line), words.section.name(a, b)), el('p', '', section.state === 'lit' ? words.section.driven(section.times) + (section.isUnsure ? words.section.unsure : '') : section.state === 'watched' ? words.section.watched : words.section.never), el('div', 'book-go', go(section.a, section.b), go(section.b, section.a)))
    }
    function listLines(): void {
      own.focus(null)
      side.replaceChildren(card, el('div', 'book-lines', ...lines.map((line) => {
        const { name, sections } = line, done = sections.filter(({ state }) => state === 'lit').length, row = button('', 'book-line', () => listSections(line)), bar = el('i', '')
        bar.style.width = `${done / Math.max(1, sections.length) * 100}%`
        row.append(chip(line), el('span', 'book-bar', bar), el('span', '', words.line.count(done, sections.length)))
        row.setAttribute('aria-label', words.line.label(name, done, sections.length))
        return row
      })))
    }
    function listSections(line: BookLine): void {
      own.focus(line.id)
      const back = button(`‹ ${words.line.all}`, 'menu-secondary book-back', () => { rest(); listLines(); side.querySelector<HTMLElement>('.book-line')?.focus() }), list = el('div', 'book-sections', ...line.sections.map(({ id, a, b, state }) => {
        const row = button(words.section.name(nameOf(a), nameOf(b)), 'book-section', () => { pick(id); card.querySelector<HTMLElement>('button')?.focus() })
        row.dataset.state = state
        row.append(el('span', '', words.section.state[state]))
        return row
      }))
      list.setAttribute('role', 'group')
      list.setAttribute('aria-label', words.line.sections(line.name))
      side.replaceChildren(card, back, list)
      side.style.setProperty('--line', line.colour)
      back.focus()
    }
    rest()
    listLines()
    openLine = listSections
    body.replaceChildren(own.node, side)
    own.fit()
  }

  draw()
  return {
    show(next, names) { data = next; nameOf = names; draw() },
    problem(onRetry) { body.replaceChildren(status(words.failed), button(words.retry, 'menu-primary', () => { body.replaceChildren(status(words.loading)); onRetry() })) },
    close() { map?.close(); page.remove() },
  }
}

const status = (line: string): HTMLElement => { const node = el('p', 'book-empty', line); node.setAttribute('role', 'status'); return node }
function chip({ id, name, colour }: Pick<BookLine, 'id' | 'name' | 'colour'>): HTMLElement {
  const node = el('span', 'book-chip', text.atlas.short(id, name))
  node.style.setProperty('--line', colour)
  return node
}

function passportPage({ city, total, pages, others }: Passport, onLine: (line: BookLine) => void): HTMLElement {
  const of = words.stamps, done = pages.filter(({ kind }) => kind !== null).length
  return el('div', '', el('p', 'book-count', el('strong', '', of.sum(city, done, pages.length)), el('span', '', done === pages.length ? of.whole(city) : of.total(total))), el('ul', 'book-trains book-stamps', ...pages.map(({ line, kind, notes }) => {
    const row = el('li', '', el('strong', '', chip(line), kind === null ? of.none : of.kind[kind]), ...notes.map((note) => el('span', '', note)))
    if (kind !== null) row.classList.add('is-driven')
    else { const go = button(of.see, 'menu-link', () => onLine(line)); go.setAttribute('aria-label', of.seeLine(line.name)); row.append(go) }
    return row
  })), el('h2', 'book-others', of.others), el('ul', 'book-trips', ...others.map(({ name, of: all, stamps }) => el('li', '', el('strong', '', all === null ? of.never(name) : of.sum(name, stamps.length, all)), ' ', ...stamps.map(chip)))), el('p', 'book-rule', of.rule))
}

function bestTable(lines: readonly BookLine[]): HTMLElement {
  const { best } = words, head = (label: string): HTMLElement => { const node = el('th', '', label); node.scope = 'col'; return node }
  return el('div', 'book-table', el('table', '', el('thead', '', el('tr', '', ...[best.line, best.lit, best.stop, best.gap, best.trip].map(head))), el('tbody', '', ...lines.map((line) => {
    const first = el('th', '', chip(line))
    first.scope = 'row'
    first.setAttribute('aria-label', line.name)
    return el('tr', '', first, ...[words.line.count(line.sections.filter(({ state }) => state === 'lit').length, line.sections.length), line.stop, line.gap, line.trip].map((own) => el('td', '', own ?? best.none)))
  }))))
}

function tripList(trips: readonly BookTrip[], { onReplay, onAgain }: HandbookActions): HTMLElement {
  const of = words.trips
  if (trips.length === 0) return status(of.none)
  return el('ol', 'book-trips', ...trips.map((trip) => {
    const { id, when, line, from, to, facts, timed, isAuto, noReplay, samples, stops, duty, isLimitInferred } = trip, more = el('div', 'book-more')
    more.hidden = true
    const open = button(of.open, 'menu-secondary', () => {
      more.hidden = !more.hidden
      open.textContent = more.hidden ? of.open : of.close
      open.setAttribute('aria-expanded', String(!more.hidden))
      if (!more.hidden && !more.hasChildNodes()) more.append(...(duty ? [describeDuty({ legs: [duty] })] : []), createChart({ samples, stops, previous: null, isLimitInferred }))
    })
    open.setAttribute('aria-expanded', 'false')
    const replay = button(of.replay, 'menu-primary', () => onReplay(id))
    replay.hidden = noReplay !== null
    return el('li', '', el('div', 'book-trip', el('p', 'book-when', when), el('p', 'book-route', ...(line ? [chip(line)] : []), el('strong', '', of.route(from, to))), el('p', 'book-facts', [facts, ...(timed ? [timed] : []), ...(isAuto ? [of.auto] : [])].join(' · ')), el('div', 'book-go', replay, open, button(of.again, 'menu-secondary', () => onAgain(id)))), ...(noReplay ? [el('p', 'book-rule', noReplay)] : []), more)
  }))
}

function trainList(trains: readonly BookTrain[]): HTMLElement {
  const of = words.trains
  return el('div', '', el('p', 'book-count', el('strong', '', of.sum(trains.filter(({ times }) => times > 0).length, trains.length)), el('span', '', of.note)), el('ul', 'book-trains', ...trains.map(({ name, lines, cars, way, times }) => {
    const train = el('span', 'book-train', ...Array.from({ length: cars }, () => el('i', '')))
    train.setAttribute('aria-hidden', 'true')
    const row = el('li', '', el('strong', '', name), train, el('span', '', `${lines.join('、')} · ${way}`), el('span', 'book-times', times > 0 ? of.driven(times) : of.never))
    if (times > 0) row.classList.add('is-driven')
    return row
  })))
}
