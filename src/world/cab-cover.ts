import { Color, Group, Mesh, type BufferGeometry, type Material } from 'three'
import { createSolids, roundedBox, roundedRect, slab, type CabReading, type SolidKind } from './cab.ts'
import { createTextQuads, digitRow, GAUGE_COLORS, setDigits } from './gauges.ts'
import type { Glyphs } from './materials.ts'

// 平时没有人开的车：操作台盖着，接手后盖板才收下去；观景车头平时连台面都没有。盖板的开法和样子是示意。

export interface CabCover {
  /** 返回打开了多少，0 盖着、1 全开。全开了台面才能点 */
  update(reading: Pick<CabReading, 'isAuto' | 'timeS' | 'speedKmh'>): number
  dispose(): void
}
export type CoverMaterials = Readonly<Record<SolidKind, Material>> & { readonly text: Material }

const OPEN_S = 0.7
/** 开合跟着仿真的时刻走，暂停就停住；重开时时刻往回跳，当场到位 */
function createOpening(): (isOpen: boolean, timeS: number) => number {
  let open: number | null = null, lastS = 0
  return (isOpen, timeS) => {
    const to = Number(isOpen), byS = timeS - lastS
    if (open === null || byS < 0 || byS > OPEN_S) open = to
    else open = to > open ? Math.min(to, open + byS / OPEN_S) : Math.max(to, open - byS / OPEN_S)
    lastS = timeS
    return open
  }
}
const ease = (t: number): number => t * t * (3 - 2 * t)

/** 盖在台面上的白板，比手柄的握把高。上面只留一条小显示 */
export function createLid(panel: Group, materials: CoverMaterials, glyphs: Glyphs): CabCover {
  const lid = new Group(), solids = createSolids(), topM = 0.112, white = 0xc3c9c6, opening = createOpening()
  solids.add('plastic', white, slab(roundedRect(1.3, 0.285, 0.03), 0.018, 0.007), { y: -0.012, z: topM })
  for (const y of [-0.147, 0.123]) solids.add('plastic', white, roundedBox(1.27, 0.014, 0.1, 0.004, 1), { y, z: 0.053 })
  for (const x of [-0.638, 0.638]) solids.add('plastic', white, roundedBox(0.014, 0.27, 0.1, 0.004, 1), { x, y: -0.012, z: 0.053 })
  // 拉手槽和一条本项目的青绿细线
  solids.add('dark', 0x14181a, slab(roundedRect(0.17, 0.022, 0.01), 0.002, 0.0005), { y: -0.118, z: topM + 0.0008 })
  solids.add('plastic', 0x1f8f86, roundedBox(1.16, 0.004, 0.002, 0.0008, 1), { y: -0.088, z: topM + 0.0004 })
  solids.add('dark', 0x14181a, slab(roundedRect(0.42, 0.058, 0.008), 0.002, 0.0005), { y: 0.082, z: topM + 0.0008 })
  lid.add(...solids.build(materials))
  const z = topM + 0.0016, quiet = new Color(GAUGE_COLORS.quiet)
  const readout = new Mesh<BufferGeometry>(createTextQuads([
    ...digitRow(glyphs, 3, 0.075, 0.082, 0.034, new Color(0xf6f8f4), z), { glyph: glyphs.of('unit'), x: 0.148, y: 0.078, z, color: quiet }, { glyph: glyphs.of('auto'), x: -0.115, y: 0.082, z, color: new Color(0x3fe08a) },
  ]), materials.text)
  readout.name = 'lid-readout'
  lid.add(readout)
  lid.name = 'lid'
  panel.add(lid)
  return {
    update({ isAuto = false, timeS, speedKmh }) {
      const open = opening(!isAuto, timeS), at = ease(open)
      lid.visible = open < 1
      // 贴着台面往司机这边收，收进台沿下面
      lid.position.set(0, -0.36 * at, -0.05 * at)
      setDigits(readout.geometry, glyphs, 0, 3, String(Math.round(speedKmh)))
      return open
    },
    dispose() { lid.traverse((item) => { if (item instanceof Mesh) (item as Mesh<BufferGeometry>).geometry.dispose() }) },
  }
}

/** 没有驾驶台的车：接手后小台子从下面升上来，这是游戏加的 */
export function createRisingDesk(panel: Group): CabCover {
  const opening = createOpening(), { y } = panel.position
  return {
    update({ isAuto = false, timeS }) {
      const open = opening(!isAuto, timeS)
      panel.visible = open > 0
      panel.position.y = y - 0.55 * (1 - ease(open))
      return open
    },
    dispose() { /* 没有自己的形体 */ },
  }
}
