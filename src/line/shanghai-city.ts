// 城市和沿线数据的展开。坐标与驾驶画面一致：x 东、z 南（m）。
import type { Provenance } from './schema.ts'
import { unpackLine } from './shanghai-geo.ts'
import type { ShanghaiCorridor } from './shanghai-schema.ts'

export interface Building {
  way: number; name: string | null; kind: string
  /** 外框中心和东西、南北边长。原建筑多半不是正南北，外框会比实际占地大 */
  x: number; z: number; eastWestM: number; northSouthM: number
  levels: number | null
  /** 有公开高度用公开值，否则按层数或同类中位层数推定 */
  height: { value: number; level: Extract<Provenance['level'], 'public' | 'inferred'> }
}

export function pathPoints(packed: readonly number[]): { x: number; z: number }[] {
  return unpackLine(packed).map(([x, y]) => ({ x: x / 100, z: -y / 100 }))
}

export const buildingCount = (corridor: ShanghaiCorridor): number => corridor.buildings.rows.length

export function buildingAt({ buildings }: ShanghaiCorridor, index: number): Building {
  const row = buildings.rows[index]
  if (!row) throw new RangeError(`没有第 ${index} 栋建筑`)
  const [way, xCm, yCm, eastWestCm, northSouthCm, kind, levels, heightM] = row
  const storeys = levels ?? buildings.typicalLevels[kind] ?? 1
  return {
    way, name: buildings.names[way] ?? null, kind: buildings.kinds[kind] ?? 'yes',
    x: xCm / 100, z: -yCm / 100, eastWestM: eastWestCm / 100, northSouthM: northSouthCm / 100, levels,
    height: heightM === null ? { value: storeys * buildings.storeyM, level: 'inferred' } : { value: heightM, level: 'public' },
  }
}
