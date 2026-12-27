// 一条线中途换车：乘客必须在换车站下来换，地图却画成一条关系。登记过的在那一站的站台截成两条线。
// 两头的车一样的，要有公开资料的原话。一头是绕回本站的圈、地图画成“6”字的，圈从自己的站台出、回同一个站台。
import type { CityTrim, CityTrimChange } from '../src/line/city-pack.ts'
import { walk } from './city-trims.ts'
import type { RawElement } from './shanghai-source.ts'

export interface ChangeWorld {
  /** 每条线的线号 */ readonly refs: Readonly<Record<string, string>>
  /** 每条线登记的车各几节 */ readonly cars: Readonly<Record<string, readonly (number | null)[]>>
  /** 照 corrections 改过的站名 */ readonly nameOf: (node: number) => string | undefined
}

type Paths = NonNullable<ReturnType<typeof walk>>
/** raw 就地改：一条关系换成两条，编号不变，靠线号分开。轨道和停靠点一个也不动，换车站两条都有；只有圈那一头不要连着支线的道岔。要放在别的登记都改完以后 */
export function splitAtChanges(raw: RawElement[], trims: readonly CityTrim[], { refs, cars, nameOf }: ChangeWorld): void {
  const changes = trims.filter((own): own is CityTrimChange => 'change' in own), find = (type: string, id: number) => raw.find((own) => own.type === type && own.id === id)
  const refsOf = (relation: number, type: string): number[] => (find('relation', relation)?.members ?? []).filter((own) => own.type === type).map(({ ref }) => ref)
  const namesOf = (relation: number): string[] => refsOf(relation, 'node').map((node) => nameOf(node) ?? String(node))
  const parts = changes.map((change): [RawElement, RawElement, RawElement] => {
    const { relation, change: name, lines, vehicles, at: cutAt, ring, quote } = change, fail = (why: string): never => { throw new Error(`关系 ${relation} 在 ${name} 截成两条：${why}`) }
    const own = find('relation', relation) ?? fail(`没有关系 ${relation}`), stops = refsOf(relation, 'node'), names = namesOf(relation), calls = names.flatMap((own, i) => (own === name ? [i] : [])), at = cutAt === undefined ? calls[0] ?? -1 : stops.indexOf(cutAt)
    if (calls.length === 0) fail(`站序里没有 ${name}`)
    if (calls.length > 1 && cutAt === undefined) fail(`${name} 停两次，要写在哪一个停靠点截`)
    if (cutAt !== undefined && names[at] !== name) fail(`停靠点 ${cutAt} 不是 ${name}`)
    if (at === 0 || at === names.length - 1) fail('换车站是头一站或末一站，应删掉这条')
    if (calls.length === 1 && (cutAt !== undefined || ring !== undefined)) fail(`${name} 只停一次，不用写在哪一个停靠点截`)
    // 圈在关系的末尾或开头，换车站另一次停的就是关系的末站或首站
    const ringAt = calls.length < 2 ? null : names.at(-1) === name ? 1 : names[0] === name ? 0 : fail('换车站停两次，却没有一次是头一站或末一站，不是圈加支线')
    if (ringAt !== null && !ring) fail(`${name} 停两次，要写圈的首末停在哪一个停靠点`)
    if (ringAt !== null && ring && ring.stop !== (ringAt === 1 ? stops.at(-1) : stops[0])) fail(`圈的首末不停在 ${ring.stop}`)
    if (vehicles[0] === vehicles[1] && !quote) fail('两头用一样的车，不用截。资料写明必须换站台的，把原话写进 quote')
    if (vehicles[0] !== vehicles[1] && quote !== undefined) fail('两头的车不一样，不用写原话')
    lines.forEach((line, i) => {
      if (refs[line] === undefined) fail(`没有线路 ${line}`)
      const own = cars[line] ?? [], wrong = own.find((count) => !vehicles[i]?.includes(` ${count} 节`))
      if (own.length === 0 || wrong !== undefined) fail(`${line} 登记的是 ${vehicles[i]}，车辆资料写 ${wrong ?? '不知几'} 节`)
    })
    // 对向各登各的，不拿一个方向推另一个
    const back = [...names].reverse().join(), isBack = (other: CityTrimChange) => other.relation !== relation && other.change === name && other.lines[0] === lines[1] && other.lines[1] === lines[0] && other.vehicles[0] === vehicles[1] && other.vehicles[1] === vehicles[0]
    if (!changes.some((other) => isBack(other) && namesOf(other.relation).join() === back && (other.at === undefined ? cutAt === undefined : refsOf(other.relation, 'node').indexOf(other.at) === names.length - 1 - at))) fail('对向那条没有登记，或站序不是正好倒过来')
    const node = stops[at] ?? fail('没有停靠点'), paths = walk(refsOf(relation, 'way'), (way) => find('way', way)?.nodes ?? []) ?? fail('轨道接不起来，先改好再截')
    const on = paths.flatMap(({ nodes }, i) => (nodes.includes(node) ? [i] : [])), [from = 0, to = from] = on
    if (on.length === 0) fail('停靠点不在轨道上')
    // 两条相接的轨道都有这个点，算经过一次
    if (on.length > 2 || (on.length === 2 && (to !== from + 1 || paths[from]?.nodes.at(-1) !== node))) fail('轨道不止一次经过这个停靠点')
    const part = (line: string, nodes: readonly number[], ways: typeof paths): RawElement => {
      const ref = refs[line] ?? line, [first = 0, last = 0] = [nodes[0], nodes.at(-1)], [start, end] = [first, last].map((id) => nameOf(id) ?? String(id)), kept = Object.entries(own.tags ?? {}).filter(([key]) => !key.startsWith('name') && !key.startsWith('official_name'))
      return { ...own, tags: { ...Object.fromEntries(kept), name: `${ref}: ${start} → ${end}`, ref, from: start ?? '', to: end ?? '' }, members: [...nodes.map((id) => ({ type: 'node', ref: id, role: 'stop' })), ...ways.map(({ way }) => ({ type: 'way', ref: way, role: '' }))] }
    }
    const half = (i: 0 | 1): RawElement => {
      const nodes = i === 0 ? stops.slice(0, at + 1) : stops.slice(at), ways = i === 0 ? paths.slice(0, from + 1) : paths.slice(to)
      if (i !== ringAt || !ring) return part(lines[i], nodes, ways)
      const kept = closed(ways, i) ?? fail('圈的轨道闭合不了'), calls = [ring.stop, ...nodes.slice(1, -1), ring.stop], lost = calls.find((id) => !kept.some((path) => path.nodes.includes(id)))
      if (lost !== undefined) fail(`圈上的 ${nameOf(lost) ?? lost} 不在剩下的轨道上`)
      const whole = part(lines[i], calls, kept)
      return { ...whole, tags: { ...whole.tags, name: ring.name, roundtrip: 'yes' } }
    }
    return [own, half(0), half(1)]
  })
  for (const [own, ...halves] of parts) raw.splice(raw.indexOf(own), 1, ...halves)
}

/** 圈在后一头的从前面去掉连着支线的轨道，在前一头的从后面去掉，直到头尾接上。接不上返回 null */
function closed(paths: Paths, i: 0 | 1): Paths | null {
  const [head, tail] = [paths[0]?.nodes[0], paths.at(-1)?.nodes.at(-1)]
  if (i === 1) { const from = paths.findIndex(({ nodes }) => nodes[0] === tail); return from < 0 ? null : paths.slice(from) }
  const to = paths.map(({ nodes }) => nodes.at(-1)).lastIndexOf(head)
  return to < 0 ? null : paths.slice(0, to + 1)
}
