// 上海全网共用的平面坐标：x 东、y 北（m），与 alignment.seed.json 同一原点、同一换算。

export interface Geo { lat: number; lon: number }
export interface Local { x: number; y: number }
export type Pair = [a: number, b: number]
export interface Projection { origin: Geo; toLocal(p: Geo): Local; toGeo(p: Local): Geo }

// 取自 reference/build_seed.py。三站样板已按它生成，换别的投影会与驾驶线形错位
const METRES_PER_DEGREE_LON_AT_EQUATOR = 111320
const METRES_PER_DEGREE_LAT = 110900

export function createProjection({ lat, lon }: Geo): Projection {
  const eastM = METRES_PER_DEGREE_LON_AT_EQUATOR * Math.cos((lat * Math.PI) / 180)
  return {
    origin: { lat, lon },
    toLocal: (p) => ({ x: (p.lon - lon) * eastM, y: (p.lat - lat) * METRES_PER_DEGREE_LAT }),
    toGeo: (p) => ({ lat: lat + p.y / METRES_PER_DEGREE_LAT, lon: lon + p.x / eastM }),
  }
}

/** 首点原值，其后存与前一点的差；全为整数，还原没有误差 */
export function packLine(points: readonly Readonly<Pair>[]): number[] {
  let last: Readonly<Pair> = [0, 0]
  return points.flatMap((point) => {
    if (!point.every(Number.isInteger)) throw new Error(`折线坐标必须是整数：${point.join(',')}`)
    const step = [point[0] - last[0], point[1] - last[1]]
    last = point
    return step
  })
}

export function unpackLine(flat: readonly number[]): Pair[] {
  if (flat.length % 2 !== 0) throw new Error('压缩折线的数字必须成对')
  const points: Pair[] = []
  let a = 0, b = 0
  for (let i = 0; i < flat.length; i += 2) {
    a += flat[i] ?? 0
    b += flat[i + 1] ?? 0
    points.push([a, b])
  }
  return points
}
