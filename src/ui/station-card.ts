import { STATION_FIELDS } from '../line/schema.ts'
import type { CardFact, CardSource, StationCard } from '../line/station-facts.ts'
import { button, el, openDialog } from './start.ts'
import { stationText as words } from './text.stations.zh.ts'

// 车站卡，两层：先看一句话、线路和启用年份，点「全部资料」再看每一项和出处。见 docs/01 第 7 节。

/** 卡片要的资料 */
export interface CardBook {
  /** 资料读到了才知道有哪些站时，由它给，代替 CardOptions 里的 */
  readonly stations?: readonly string[]
  nameOf(station: string): string
  cardOf(station: string): StationCard
  lineOf(line: string): { readonly label: string; readonly name: string; readonly colour: string }
}
export interface CardOptions {
  /** 先看这一站 */
  readonly station: string
  /** 卡片里能换着看的站，依次。不含 station 时只看这一站 */
  readonly stations: readonly string[]
  /** 失败了可以再叫一次 */
  readonly load: () => Promise<CardBook>
  readonly onClose: () => void
}

/** 盖在最上层，资料没到先说正在读。Esc 只关这张卡，不碰底下的暂停和驾驶。返回值用来关掉，不会再叫 onClose */
export function openCard(root: HTMLElement, { station, stations, load, onClose }: CardOptions): () => void {
  const body = el('div', 'card-body'), pick = el('select', 'card-pick'), picker = el('label', 'card-choose', words.choose, pick)
  let isFull = false, isClosed = false
  picker.hidden = true
  const close = (): void => { isClosed = true; shut() }
  const shut = openDialog(root, 'station-card', words.open, [button(words.close, 'menu-secondary sources-close', onClose), picker, body], onClose)
  const dialog = body.closest('dialog'), title = dialog?.querySelector('h1')
  if (dialog) {
    dialog.tabIndex = -1 // 点了空白处焦点留在卡上，Esc 才还是关这张卡
    dialog.addEventListener('keydown', (event) => event.stopPropagation()) // 看卡片时按的键都不算驾驶
  }
  read()
  return close

  function read(): void {
    const note = el('p', '', words.loading)
    note.setAttribute('role', 'status')
    body.replaceChildren(note)
    load().then((book) => { if (!isClosed) fill(book) }, (error: unknown) => {
      if (isClosed) return
      console.error(error)
      const why = el('p', 'pause-why', words.failed)
      why.setAttribute('role', 'alert')
      body.replaceChildren(why, button(words.retry, 'menu-primary card-retry', read))
    }).catch(reportError) // 界面自己出的错，交给整页的出错处理
  }
  function fill(book: CardBook): void {
    const list = book.stations ?? stations
    /** 一条线上两座站台各有编号的同一座站（大江户线的都厅前），只列一次 */
    const lineAt = (id: string) => id.split('/')[0], firstOf = (id: string) => list.find((own) => lineAt(own) === lineAt(id) && book.nameOf(own) === book.nameOf(id)) ?? id, places = list.filter((id) => firstOf(id) === id)
    pick.replaceChildren(...choicesOf(book, places))
    picker.hidden = !list.includes(station) || places.length < 2
    pick.onchange = () => show(book, pick.value)
    show(book, firstOf(station))
  }
  function show({ cardOf, lineOf }: CardBook, id: string): void {
    const card = cardOf(id)
    pick.value = id
    if (title) title.textContent = card.name.zh
    dialog?.setAttribute('aria-label', words.openTitle(card.name.zh))
    dialog?.style.setProperty('--line', lineOf(card.line).colour)
    const full = el('details', 'card-full', el('summary', '', words.full), ...fullOf(card))
    full.open = isFull
    full.addEventListener('toggle', () => { isFull = full.open })
    body.replaceChildren(quickOf(card, lineOf), full)
    if (dialog) dialog.scrollTop = 0
  }
}

/** 不止一条线时按线分组，同名的换乘站才分得清 */
function choicesOf({ nameOf, lineOf }: CardBook, stations: readonly string[]): HTMLElement[] {
  const lines = new Map<string, HTMLElement[]>()
  for (const id of stations) {
    const option = el('option', '', nameOf(id)), line = id.split('/')[0] ?? ''
    option.value = id
    lines.set(line, [...lines.get(line) ?? [], option])
  }
  if (lines.size < 2) return [...lines.values()].flat()
  return [...lines].map(([line, options]) => { const group = el('optgroup', '', ...options); group.label = lineOf(line).name; return group })
}

const levelOf = (fact: CardFact): HTMLElement => { const node = el('span', 'card-level', words.level(fact)); node.dataset.level = fact.level; return node }
const listOf = ({ value }: CardFact): readonly string[] => (Array.isArray(value) ? value.map(String) : [])

function quickOf({ line, name: { local, kana }, nameEn, lead, facts }: StationCard, lineOf: CardBook['lineOf']): HTMLElement {
  const { feature: [feature], structure, transfers, lines: [lines], opened: [opened] } = facts, isFeatured = lead === null && feature !== undefined && feature.value !== null
  const nearby = [...new Set(transfers.flatMap(listOf))], said = lead ?? (isFeatured ? feature : null), [first] = structure
  // 分方向高低不同的，一句话里就不说
  const plain = words.plainLead(structure.length === 1 && typeof first?.value === 'string' ? first.value : null, nearby)
  const all = [...new Set([line, ...(lines ? listOf(lines) : []), ...nearby])]
  const chips = all.map((id) => { const { label, name, colour } = lineOf(id), chip = el('span', 'card-line', label); chip.style.setProperty('--line', colour); chip.title = name; chip.setAttribute('aria-label', name); chip.setAttribute('role', 'img'); return chip })
  return el('div', 'card-quick',
    el('p', 'card-en', [local, kana, nameEn.value].filter(Boolean).join(' · ')),
    el('p', 'card-lead', said ? words.value(said) : plain, said ? levelOf(said) : el('span', 'card-made', words.plainLeadNote)),
    el('div', 'card-brief', el('p', '', el('span', 'card-label', words.quick.lines), ...chips),
      el('p', '', el('span', 'card-label', words.quick.opened), el('strong', '', opened && typeof opened.value === 'string' ? words.year(opened.value) : words.unknown), ...(opened ? [levelOf(opened)] : []))),
  )
}

function fullOf({ nameEn, facts }: StationCard): HTMLElement[] {
  const cited: CardSource[] = []
  const numberOf = (source: CardSource): number => {
    const at = cited.findIndex(({ title, url }) => title === source.title && url === source.url)
    return at >= 0 ? at + 1 : cited.push(source)
  }
  const rows = [nameEn, ...STATION_FIELDS.flatMap((field) => facts[field])].map((fact, i, all) => {
    const { field, scope, note, source, checked } = fact, isRepeat = all[i - 1]?.field === field
    const says = [note, source && words.cite(numberOf(source)), checked && words.checked(checked)].filter(Boolean).join(' · ')
    return el('li', '', el('span', 'card-label', isRepeat ? '' : words.fields[field]), el('span', 'card-value', ...(scope ? [el('small', '', scope)] : []), words.value(fact)), levelOf(fact), el('span', 'card-note', says))
  })
  const sources = cited.map(({ title, publisher, url, caveat, published }) => el('li', '', el('strong', '', title), el('span', 'sources-url', url),
    el('span', '', [publisher, published && words.published(published), caveat].filter(Boolean).join(' · '))))
  return [el('ul', 'card-facts', ...rows), el('h2', '', words.sources), el('ol', 'card-sources', ...sources), el('p', 'card-levels', words.levelsNote)]
}
