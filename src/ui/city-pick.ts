import type { CityChoice } from '../line/cities.ts'
import { button, el, openDialog } from './start.ts'
import { text } from './text.zh.ts'

// 首页右上角换城：一颗键，点开一层，按地区分组列出能开的城，点一下就换。

const words = text.home.cities
/** stamped 是这座城盖了几个章、能开几条线。没去过的不写 */
export type Shown = Pick<CityChoice, 'id' | 'name' | 'region'> & { readonly stamped?: { readonly count: number; readonly of: number } | null }
const tally = ({ stamped }: Partial<Shown>): HTMLElement[] => (stamped ? [el('small', '', words.stamped(stamped.count, stamped.of))] : [])
const REGIONS: readonly CityChoice['region'][] = ['中国', '亚洲', '欧洲', '美洲']

/** 方向键往那边最近的一颗：左右按次序，上下按位置 */
function moveTo(keys: readonly HTMLElement[], code: string): void {
  const at = keys.findIndex((key) => key === document.activeElement), now = keys[at]
  if (!now) return
  if (code === 'ArrowLeft' || code === 'ArrowRight') { keys.at((at + (code === 'ArrowLeft' ? -1 : 1)) % keys.length)?.focus(); return }
  const own = now.getBoundingClientRect(), sign = code === 'ArrowUp' ? -1 : 1
  const far = (key: HTMLElement): number => { const { top, left } = key.getBoundingClientRect(), down = (top - own.top) * sign; return down < 1 ? Infinity : down * 100 + Math.abs(left - own.left) }
  const [near] = keys.filter((key) => far(key) < Infinity).sort((a, b) => far(a) - far(b))
  near?.focus()
}

function openPick(root: HTMLElement, { now, all }: { readonly now: string; readonly all: readonly Shown[] }, onCity: (id: string) => void): void {
  const keyOf = (own: Shown): HTMLButtonElement => {
    const { id, name } = own
    const key = button(name, 'city-key', () => { if (id === now) close(); else onCity(id) })
    key.setAttribute('aria-pressed', String(id === now))
    if (own.stamped) {
      // 读屏先读城名，章数当说明
      key.setAttribute('aria-label', name)
      key.setAttribute('aria-description', words.stampedLabel(own.stamped.count, own.stamped.of).slice(1))
      key.append(...tally(own))
    }
    return key
  }
  const groups = REGIONS.map((region) => {
    const node = el('div', 'city-group', el('span', '', region), el('div', 'city-keys', ...all.filter((own) => own.region === region).map(keyOf)))
    node.setAttribute('role', 'group')
    node.setAttribute('aria-label', region)
    return node
  }).filter((node) => node.querySelector('button'))
  const list = el('div', 'city-list', ...groups), keys = [...list.querySelectorAll('button')]
  list.addEventListener('keydown', (event) => { if (event.code.startsWith('Arrow')) { event.preventDefault(); moveTo(keys, event.code) } })
  const close = openDialog(root, 'city-pick', words.title, [button(words.close, 'menu-secondary city-close', () => close()), list, ...(all.some(({ stamped }) => stamped) ? [el('p', 'city-rule', words.rule)] : [])], () => close())
  keys.find((key) => key.getAttribute('aria-pressed') === 'true')?.focus()
}

/** 首页上的那颗键 */
export function cityButton(cities: { readonly now: string; readonly all: readonly Shown[] }, onCity: (id: string) => void): HTMLButtonElement {
  const own = cities.all.find(({ id }) => id === cities.now), name = own?.name ?? '', key = button('', 'home-city', () => openPick(key.closest<HTMLElement>('.start')?.parentElement ?? document.body, cities, onCity))
  key.append(words.city, el('b', '', name), ...tally(own ?? {}), words.change)
  key.setAttribute('aria-label', words.label(name) + (own?.stamped ? words.stampedLabel(own.stamped.count, own.stamped.of) : ''))
  key.setAttribute('aria-haspopup', 'dialog')
  return key
}
