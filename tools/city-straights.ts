// 地图上很长一段没有折点，多半是画错了；有公开站距证明确实差不多是直的，由人登记放行。只放行，不动线形。
import type { CityBlankStraight, CityStraight } from '../src/line/city-pack.ts'

/** 超过这么远没有折点，多半是跨着跳线 */
export const JUMP_M = 3000
/** 登记过的最长也只能到这里；两站之间地图和公开站距最多差这么多 */
export const STRAIGHT_MOST_M = 4000, STRAIGHT_GAP = 0.01
/** 整段在一条隧道里、隧道多长有公开数的，放到这里；也不能比隧道还长 */
export const TUNNEL_MOST_M = 5000
/** 只给看的那种，最长也只能到这里。地图和公开站距都有数时最多差 5%，这个数是协调者定的推定值 */
export const BLANK_MOST_M = 5000, BLANK_GAP = 0.05
/** 登记的长度记到 1 米 */
const LONG_ROUNDING_M = 1
/** 站的里程先舍入到厘米。长直段正好从停靠点开始时，两个数会差几毫米，不能当成在站外 */
const ROUNDING_M = 0.01
const within = (startM: number, fromM: number, toM: number, endM: number): boolean => startM <= fromM + ROUNDING_M && toM <= endM + ROUNDING_M

/** 核这条关系上每一段太长的，返回要写进线网说明的话。along 是每个折点离起点多少米，stops 照行车次序 */
export function straightNotes(relation: number, label: string, along: readonly number[], stops: readonly { readonly name: string; readonly m: number }[], straights: readonly (CityStraight | CityBlankStraight)[]): string[] {
  const own = straights.filter((item) => item.relation === relation), used = new Set<CityStraight | CityBlankStraight>()
  const notes = along.slice(1).flatMap((toM, i) => {
    const fromM = along[i] ?? toM, longM = toM - fromM
    if (longM <= JUMP_M) return []
    const legs = stops.slice(1).map((after, k) => ({ before: stops[k] ?? after, after })), leg = legs.find(({ before, after }) => within(before.m, fromM, toM, after.m))
    const item = own.find(({ from, to }) => leg?.before.name === from && leg.after.name === to)
    if (!leg || !item) throw new Error(`${label} 有 ${longM.toFixed(0)} m 没有折点，疑似画错`)
    const where = `${label} 的 ${item.from}到${item.to}`, mapM = leg.after.m - leg.before.m
    if ('viewOnly' in item) { used.add(item); return [blankNote(item, where, longM, mapM)] }
    const mostM = item.tunnel ? TUNNEL_MOST_M : STRAIGHT_MOST_M
    if (longM > mostM) throw new Error(`${where} 有 ${longM.toFixed(0)} m 没有折点，超过 ${mostM} m，登记了也不行`)
    if (item.tunnel && longM > item.tunnel.lengthM) throw new Error(`${where} 有 ${longM.toFixed(0)} m 没有折点，比${item.tunnel.name} ${item.tunnel.lengthM} m 还长`)
    if (Math.abs(mapM / item.publicM - 1) > STRAIGHT_GAP) throw new Error(`${where} 地图 ${mapM.toFixed(0)} m，公开 ${item.publicM} m，相差超过 1%，不能当直的`)
    used.add(item)
    return [`${item.from}到${item.to}公开站距 ${item.publicM} m，地图 ${mapM.toFixed(0)} m。${item.note}`]
  })
  for (const item of own) if (!used.has(item)) throw new Error(`${label} 的 ${item.from}到${item.to} 没有超过 ${JUMP_M} m 不带折点的地方了，应删掉这条登记`)
  return notes
}

/** 线形没有查到、只给看的那种。能开的规则一条也不放宽，这里另核一遍 */
function blankNote({ from, to, longM: saidM, publicM, note }: CityBlankStraight, where: string, longM: number, mapM: number): string {
  if (longM > BLANK_MOST_M) throw new Error(`${where} 有 ${longM.toFixed(0)} m 没有折点，超过 ${BLANK_MOST_M} m，只给看也不行`)
  if (Math.abs(longM - saidM) > LONG_ROUNDING_M) throw new Error(`${where} 有 ${longM.toFixed(0)} m 没有折点，登记的是 ${saidM} m`)
  if (publicM !== null && Math.abs(mapM / publicM - 1) > BLANK_GAP) throw new Error(`${where} 地图 ${mapM.toFixed(0)} m，公开 ${publicM} m，相差超过 5%，只给看也不行`)
  return `${from}到${to}公开站距${publicM === null ? '未知' : ` ${publicM} m`}，地图 ${mapM.toFixed(0)} m${publicM === null ? '' : `，差 ${Math.abs((mapM / publicM - 1) * 100).toFixed(1)}%`}。这条线先只能看。${note}`
}

/** 线形未知的那几段（在隧道里的、只给看的），从多少米到多少米。资料条上半径写未知，不当成已知的直线 */
export function unshapedSpans(relation: number, along: readonly number[], stops: readonly { readonly name: string; readonly m: number }[], straights: readonly (CityStraight | CityBlankStraight)[]): [number, number][] {
  const tunnels = straights.filter((item) => item.relation === relation && ('viewOnly' in item || item.tunnel)), nameAt = (name: string) => stops.find((own) => own.name === name)?.m ?? NaN
  return along.slice(1).flatMap((toM, i): [number, number][] => {
    const fromM = along[i] ?? toM
    return toM - fromM > JUMP_M && tunnels.some(({ from, to }) => within(nameAt(from), fromM, toM, nameAt(to))) ? [[Math.round(fromM * 100) / 100, Math.round(toM * 100) / 100]] : []
  })
}
