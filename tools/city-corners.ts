// 地图把两个方向画成一条很粗的线，弯道只有一两个折点，折角超过 60 度。登记过、只能看的线才放行，照地图原样画。
import type { CityCorner } from '../src/line/city-pack.ts'

/** 没登记的一律不许超过这么多；登记了也不许超过后一个 */
export const CORNER_DEG = 60, CORNER_MOST_DEG = 65
/** 登记的度数记到 0.1 */
const ROUNDING_DEG = 0.051

/** 折得急的几处逐个核。at 是这条关系上每个有编号的点折多少度，worst 是全程最急的 */
export function cornerNotes(relation: number, label: string, worst: number, at: ReadonlyMap<number, number>, corners: readonly CityCorner[], drawnAsOne: boolean): string[] {
  const own = corners.filter((corner) => corner.relation === relation), known = new Set(own.map(({ node }) => node))
  const over = [...at].filter(([node, deg]) => deg > CORNER_DEG && !known.has(node)).map(([, deg]) => deg), registered = own.map(({ node }) => at.get(node) ?? 0)
  // 超限的点没有编号，或有编号没登记，都照旧报错
  if (over.length > 0 || (worst > CORNER_DEG && !registered.some((deg) => Math.abs(deg - worst) < 1e-6))) throw new Error(`${label} 折角 ${Math.max(worst, ...over).toFixed(0)}°，疑似画错`)
  return own.map(({ node, turnDeg, note }) => {
    const fail = (why: string): never => { throw new Error(`${label} 登记的折角 ${node}：${why}`) }, deg = at.get(node) ?? fail('轨道上没有这个点，应删掉这条')
    if (!drawnAsOne) fail('只许用在两个方向画成一条、只能看的线上')
    if (deg <= CORNER_DEG) fail(`只折 ${deg.toFixed(1)}°，地图改好了，应删掉这条`)
    if (deg > CORNER_MOST_DEG) fail(`折 ${deg.toFixed(1)}°，超过 ${CORNER_MOST_DEG}°，登记了也不行`)
    if (Math.abs(deg - turnDeg) > ROUNDING_DEG) fail(`登记 ${turnDeg}°，算出来 ${deg.toFixed(1)}°`)
    return `折点 ${node} 折 ${turnDeg}°，照地图原样画。${note}`
  })
}
