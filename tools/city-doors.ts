// 一座城开门侧和站台形式的更正：从地图站台面多量出来的，写在 data/<城市>/metro-fixes.json，重建时由这里套上。
// 开门侧那两份可能由别的脚本重写，写完只跑一遍 city-build 就回到更正后的样子。
// 只换那几段文字，不整份重排：线号是数字样子的键，JSON 读进来再写出去次序会变。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { cityUrl } from './city-network.ts'

type Rule = Readonly<Record<string, unknown>>
/** 连着的几条换成另外几条 */
export interface DoorFix { readonly line: string; readonly was: readonly Rule[]; readonly now: readonly Rule[] }
export interface CityFixes { readonly doors: readonly DoorFix[]; /** 站台形式里要写的说明 */ readonly forms: Readonly<Record<string, string>> }

/** 照文件里的缩进排，depth 是它在第几层 */
const layout = (own: object, depth: number): string => JSON.stringify(own, null, 2).replaceAll('\n', `\n${'  '.repeat(depth)}`)
const rulesText = (rules: readonly Rule[]): string => rules.map((rule) => layout(rule, 3)).join(',\n      ')

/** 套过的不再套。更正前后的样子都找不到，说明底下的资料变了，要人重新看，不猜 */
export function fixDoors(text: string, fixes: readonly DoorFix[]): string {
  return fixes.reduce((own, { line, was, now }) => {
    const [before, after] = [rulesText(was), rulesText(now)], count = own.split(before).length - 1
    if (own.includes(after)) return own
    if (count !== 1) throw new Error(`${line} 号线 ${JSON.stringify(was[0]?.['stations'])} 的开门侧和更正资料里写的更正前、更正后都不同，要重新看`)
    return own.replace(before, () => after)
  }, text)
}
export function fixForms(text: string, notes: CityFixes['forms']): string {
  const old = (JSON.parse(text) as { notes: Record<string, string> }).notes, before = `"notes": ${layout(old, 1)}`
  if (!text.includes(before)) throw new Error('站台形式的说明排版不同，套不上')
  return text.replace(before, () => `"notes": ${layout({ ...old, ...notes }, 1)}`)
}

/** 有更正资料的城，把开门侧和站台形式改好写回去；没有的什么都不动 */
export function applyFixes(city: string): void {
  if (!existsSync(cityUrl(city, 'metro-fixes.json'))) return
  const read = (name: string): string => readFileSync(cityUrl(city, `${name}.json`), 'utf8'), fixes = JSON.parse(read('metro-fixes')) as CityFixes
  const save = (name: string, change: (text: string) => string): void => { const old = read(name), text = change(old); if (text !== old) writeFileSync(cityUrl(city, `${name}.json`), text) }
  save('metro-doors', (text) => fixDoors(text, fixes.doors))
  save('metro-forms', (text) => fixForms(text, fixes.forms))
}
