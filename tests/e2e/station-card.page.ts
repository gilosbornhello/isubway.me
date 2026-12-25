import { openLoaded } from '../../src/app/station-card-open.ts'
import { loadShanghaiNetwork } from '../../src/line/shanghai-load.ts'

// 只在测试里用：由开发服务器交给本机 Chrome，把 523 张卡挨个打开，展开全部资料，量有没有出边。

export interface Swept { readonly count: number; readonly faults: string[] }
export async function sweep(): Promise<Swept> {
  const network = await loadShanghaiNetwork(), stations = network.lines.flatMap((line) => line.stations), [first] = stations, faults: string[] = []
  if (!first) throw new Error('没有车站')
  const close = openLoaded(document.body, { station: first, stations, network, onClose: () => undefined })
  while (!document.querySelector('.card-full')) await new Promise((done) => { setTimeout(done, 20) })
  const dialog = document.querySelector<HTMLDialogElement>('.station-card'), pick = dialog?.querySelector('select')
  if (!dialog || !pick) throw new Error('卡片没有打开')
  let count = 0
  for (const station of stations) {
    pick.value = station
    pick.dispatchEvent(new Event('change'))
    const full = dialog.querySelector('details'), name = network.stations.find(({ id }) => id === station)?.name.zh
    if (full) full.open = true
    const { left, right, top, bottom } = dialog.getBoundingClientRect(), wide = [...dialog.querySelectorAll<HTMLElement>('p, li, li > span, h1')].find((node) => node.getClientRects().length > 0 && node.getBoundingClientRect().right > right + 0.5)
    if (dialog.querySelector('h1')?.textContent !== name) faults.push(`${station} 的站名不对`)
    if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight || dialog.scrollWidth > dialog.clientWidth) faults.push(`${station} 出边`)
    const tight = [...dialog.querySelectorAll<HTMLElement>('.card-level')].find((node) => node.getClientRects().length > 0 && node.scrollWidth > node.clientWidth)
    if (tight) faults.push(`${station}：标签「${tight.textContent}」放不下`)
    if (wide) faults.push(`${station}：${wide.textContent} 出边`)
    if (dialog.querySelectorAll('.card-facts li').length < 14 || /undefined|null|NaN|\[object/.test(dialog.innerText)) faults.push(`${station} 的内容不对`)
    count++
  }
  close()
  return { count, faults }
}
