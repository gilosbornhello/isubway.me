import { CITIES, openCities } from '../line/cities.ts'
import { button, el, openDialog } from './start.ts'
import { type CategoryName, type LevelName, resultText } from './text.result.zh.ts'
import { text } from './text.zh.ts'

// 挑错：记一条、看列表、导出、删除，见 docs/01 第 6.4 节。玩家写的字只当文字放进页面。

/** 与本机存储的挑错记录同形 */
export interface Report {
  readonly lineId: string; readonly lineHash: string
  /** 旧记录没有，算上海 */
  readonly city?: string
  readonly category: CategoryName; readonly note: string
  readonly clockS: number; readonly x: number; readonly speedMs: number
  readonly evidence: readonly Evidence[]
  readonly screenshot: string | null
  readonly madeAt?: string
  readonly place?: { readonly line: string; readonly route: string | null; readonly station: string; readonly aheadM: number }
}
/** field 用类别的名字，选了哪一类就说明哪一项 */
export interface Evidence { readonly field: string; readonly level: LevelName; readonly value?: string }
/** 自动记下的部分 */
export type ReportFacts = Omit<Report, 'category' | 'note'>
export type SaveResult = 'saved' | 'full' | 'unavailable'

export interface ReportActions {
  readonly list: () => readonly Report[]
  readonly onSave: (report: Report) => SaveResult
  /** 换成这几条。没存成返回 false */
  readonly onReplace: (reports: readonly Report[]) => boolean
  readonly onClose: () => void
}

const words = resultText.report
const CATEGORIES = Object.keys(words.categories) as CategoryName[] // 键就是全部类别
const MAX_NOTE = 500
const levelOf = (evidence: readonly Evidence[], category: CategoryName): LevelName | null => evidence.find(({ field }) => field === category)?.level ?? null

/** 弹框。onClose 时由调用方用返回值关掉 */
export function openReport(root: HTMLElement, facts: ReportFacts, actions: ReportActions): () => void {
  let category: CategoryName = 'speedLimit', closeList: (() => void) | null = null
  const trust = el('p', 'report-trust'), notice = el('div', 'menu-notice')
  trust.setAttribute('role', 'status')
  notice.setAttribute('role', 'alert')
  const showTrust = (): void => { trust.textContent = words.trust(category, levelOf(facts.evidence, category)) }
  const choices = CATEGORIES.map((name) => {
    const input = el('input', '')
    input.type = 'radio'
    input.name = 'report-category'
    input.checked = name === category
    input.addEventListener('change', () => { category = name; showTrust() })
    return el('label', '', input, words.categories[name])
  })
  const note = el('textarea', 'report-note')
  note.maxLength = MAX_NOTE
  note.rows = 2
  note.placeholder = words.notePlaceholder

  const finish = (): void => actions.onClose() // 由外面关掉，见 close
  function save(screenshot: string | null): void {
    const result = actions.onSave({ ...facts, screenshot, category, note: note.value.trim() })
    if (result === 'saved') { finish(); return }
    notice.replaceChildren(el('p', '', words[result]), ...(result === 'full' && screenshot !== null ? [button(words.withoutShot, 'menu-secondary', () => save(null))] : []))
    showCount()
  }
  const see = button('', 'menu-link', () => {
    closeList = openReportList(root, actions, () => { closeList?.(); closeList = null; showCount() })
  })
  function showCount(): void {
    const count = actions.list().length
    see.hidden = count === 0
    see.textContent = words.see(count)
  }
  showTrust()
  showCount()
  const closeDialog = openDialog(root, 'report', words.title, [
    el('p', 'report-lead', words.lead),
    el('div', 'report-facts', facts.screenshot ? pictureOf(facts.screenshot) : el('p', 'report-shot is-missing', words.noShot),
      el('div', '', ...describeFacts(facts), el('ul', 'report-evidence', ...facts.evidence.flatMap(({ field, value, level }) => { const name = CATEGORIES.find((own) => own === field); return name ? [el('li', '', words.evidence(name, value, level))] : [] })))),
    el('fieldset', 'report-kinds', el('legend', '', words.kind), ...choices), trust,
    el('label', 'report-words', words.note, note, el('span', '', words.privacy)),
    notice,
    el('div', 'result-actions', button(words.save, 'menu-primary', () => save(facts.screenshot)), button(words.cancel, 'menu-secondary', finish), see),
  ], finish)
  const release = keepAllKeys(trust)
  function close(): void {
    closeList?.()
    release()
    closeDialog()
  }
  return close
}

/** 列表。能导出、逐条删、全部删。onClose 时由调用方用返回值关掉 */
export function openReportList(root: HTMLElement, { list, onReplace }: Pick<ReportActions, 'list' | 'onReplace'>, onClose: () => void): () => void {
  const items = el('ol', 'report-list'), empty = el('p', '', words.empty), notice = el('p', 'report-notice')
  notice.setAttribute('role', 'status')
  const save = button(words.export, 'menu-primary', () => download(words.fileName, exportOf(list())))
  const remove = (reports: readonly Report[]): void => {
    notice.textContent = onReplace(reports) ? words.removed : words.notRemoved
    show()
    ;(save.disabled ? shut : save).focus() // 刚按的按钮已经没了
  }
  const all = confirmed(words.removeAll, () => remove([])), shut = button(words.close, 'menu-secondary', onClose)
  function show(): void {
    const reports = list()
    empty.hidden = reports.length > 0
    save.disabled = all.disabled = reports.length === 0
    // 新的在前
    items.replaceChildren(...reports.map((report, i) => el('li', '', ...(report.screenshot ? [pictureOf(report.screenshot)] : [el('p', 'report-shot is-missing', words.noShot)]),
      el('div', '', el('strong', '', words.categories[report.category]), el('p', 'report-said', report.note || words.noNote), ...describeFacts(report), el('p', 'report-trust', words.trust(report.category, levelOf(report.evidence, report.category)))),
      confirmed(words.remove, () => remove(list().filter((_, own) => own !== i))))).reverse())
  }
  show()
  const closeDialog = openDialog(root, 'report is-list', words.listTitle, [notice, empty, items, el('div', 'result-actions', save, all, shut)], onClose)
  const release = keepAllKeys(items)
  function close(): void {
    release()
    closeDialog()
  }
  return close
}

/** 导出的内容：只挑登记过的字段，多出来的不带 */
export const exportOf = (reports: readonly Report[]): string => JSON.stringify({
  format: 'itrain.reports/1',
  reports: reports.map(({ lineId, lineHash, category, note, clockS, x, speedMs, evidence, screenshot, madeAt, place, city }) => ({ madeAt, city, lineId, lineHash, place, clockS, x, speedMs, category, note, evidence, screenshot })),
}, null, 2)

/** 旧记录没有城市，都是上海的 */
const cityOf = (id = 'shanghai'): string => CITIES.find((own) => own.id === id)?.name ?? id
function describeFacts({ place, clockS, speedMs, x, madeAt, city }: Omit<ReportFacts, 'evidence'>): HTMLElement[] {
  return [
    ...(place ? [el('p', 'report-line', `${openCities().length > 1 ? `${cityOf(city)} · ` : ''}${words.where(place.line, place.route)}`), el('p', '', words.at(text.hud.time(clockS), place.station, place.aheadM, speedMs * 3.6))] : []),
    el('p', 'report-when', [words.mileage(x), ...(madeAt ? [new Date(madeAt).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })] : [])].join(' · ')),
  ]
}

/** 按两次才算，免得误删 */
function confirmed(label: string, onConfirm: () => void): HTMLButtonElement {
  let isAsking = false
  const reset = (): void => { isAsking = false; node.textContent = label }
  const node = button(label, 'menu-secondary report-remove', () => {
    if (isAsking) { reset(); onConfirm(); return }
    isAsking = true
    node.textContent = words.confirm
  })
  node.addEventListener('blur', reset)
  return node
}

/** 内容安全策略不许 <img> 用 data: 地址，所以自己解开画上去。图坏了就空着 */
function pictureOf(screenshot: string): HTMLElement {
  const canvas = el('canvas', 'report-shot')
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', words.shot)
  void (async () => {
    const bytes = Uint8Array.from(atob(screenshot.slice(screenshot.indexOf(',') + 1)), (letter) => letter.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes]))
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
    bitmap.close()
  })().catch(() => { canvas.classList.add('is-missing') })
  return canvas
}

function download(name: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' })), link = el('a', '')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000) // 等浏览器开始存
}

/** 弹框开着时，按键一律不传给开车的键盘：打字时的 W、P、空格都不能动车 */
function keepAllKeys(inside: HTMLElement): () => void {
  const dialog = inside.closest('dialog'), stop = (event: Event): void => event.stopPropagation()
  dialog?.addEventListener('keydown', stop)
  return () => dialog?.removeEventListener('keydown', stop)
}
