import { BoxGeometry, CylinderGeometry } from 'three'
import type { CabRoom, createSolids, Placement } from './cab.ts'

// 驾驶室四周的小件：卷帘、断路器面板、除雾风口、扶手磨亮的地方、铭牌和检修盖。
// 都是示意，按钮不能按，也不写真实车辆的标识；读数和操作都在台面上，这里一样不碰。雨刮归天气那条线。
// 全并进驾驶室原有的四张网格里，不多一次绘制。

type Solids = ReturnType<typeof createSolids>
type Size = readonly [widthM: number, heightM: number, depthM: number]
const INK = { blind: 0x9a9480, hem: 0x4a4d4c, box: 0x59635f, lid: 0x6a7470, slot: 0x15191a, worn: 0xa9b1b0, toggle: 0xd9dcd6, red: 0xa83226, green: 0x2f7a56, amber: 0xb98524, plate: 0xb8bcb4, cord: 0x202426, scuff: 0x59615f } as const

export function addCabFittings(solids: Solids, room: CabRoom): void {
  const { leftM, rightM, frontM, topM, windshield, sideWindow } = room
  const box = (kind: 'plastic' | 'metal' | 'rubber' | 'dark', hex: number, [w, h, d]: Size, at: Placement): void => solids.add(kind, hex, new BoxGeometry(w, h, d), at)
  const rod = (hex: number, radiusM: number, longM: number, at: Placement): void => solids.add('metal', hex, new CylinderGeometry(radiusM, radiusM, longM, 8), at)

  // 除雾风口：前窗下沿一排斜着的缝
  const ventY = windshield.bottom + 0.012, ventZ = frontM + 0.05, spanM = windshield.right - windshield.left - 0.3
  box('dark', INK.slot, [spanM, 0.004, 0.034], { x: (windshield.left + windshield.right) / 2, y: ventY, z: ventZ })
  for (let i = 0; i < 24; i++) box('plastic', INK.box, [0.007, 0.007, 0.036], { x: windshield.left + 0.15 + spanM * (i + 0.5) / 24, y: ventY + 0.002, z: ventZ, turnY: 0.35 })

  for (const { wallX, into } of [{ wallX: leftM, into: 1 }, { wallX: rightM, into: -1 }]) {
    // 侧窗卷帘：收在上沿，放下来一小截，底边一根压条，中间一根拉绳
    const longM = sideWindow.back - sideWindow.front - 0.06, z = (sideWindow.front + sideWindow.back) / 2, y = sideWindow.top + 0.02, x = wallX + into * 0.035
    solids.add('plastic', INK.blind, new CylinderGeometry(0.021, 0.021, longM, 10), { x, y, z, turnX: Math.PI / 2 })
    box('plastic', INK.blind, [0.003, 0.09, longM - 0.02], { x: x + into * 0.012, y: y - 0.05, z })
    box('metal', INK.hem, [0.01, 0.012, longM - 0.01], { x: x + into * 0.012, y: y - 0.098, z })
    rod(INK.cord, 0.0016, 0.07, { x: x + into * 0.012, y: y - 0.135, z })
    for (const end of [-1, 1]) box('metal', INK.hem, [0.05, 0.055, 0.014], { x, y, z: z + end * (longM / 2 + 0.006) })
    // 窗下的墙板：两条缝、一只检修盖，四角螺钉
    box('dark', INK.slot, [0.003, 0.004, 1.1], { x: wallX + into * 0.001, y: sideWindow.bottom - 0.1, z: -0.4 })
    box('plastic', INK.lid, [0.006, 0.2, 0.3], { x: wallX + into * 0.003, y: sideWindow.bottom - 0.25, z: -0.45 })
    for (const [dy, dz] of [[-0.085, -0.135], [0.085, -0.135], [-0.085, 0.135], [0.085, 0.135]] as const) rod(INK.worn, 0.005, 0.003, { x: wallX + into * 0.0075, y: sideWindow.bottom - 0.25 + dy, z: -0.45 + dz, turnZ: Math.PI / 2 })
  }
  addBreakers(solids, room)
  if (!room.build) addScuffs(solids)
  // 前窗左上角一小块空白铭牌，右边一只小风扇罩
  box('metal', INK.plate, [0.12, 0.03, 0.002], { x: windshield.left + 0.2, y: Math.min(topM - 0.03, windshield.top + 0.035), z: frontM + 0.004 })
}

/** 前窗上沿右边的一条面板：八只小拨杆和三只指示灯，都是摆样子的 */
function addBreakers(solids: Solids, { rightM, frontM, topM, windshield }: CabRoom): void {
  const y = (topM + windshield.top) / 2 + 0.004, highM = Math.min(0.09, topM - windshield.top - 0.02), x = Math.min(rightM - 0.35, 1.1), z = frontM + 0.01
  if (highM < 0.04) return
  const put = (kind: 'plastic' | 'dark', hex: number, [w, h, d]: Size, dx: number, dy: number, dz: number): void => solids.add(kind, hex, new BoxGeometry(w, h, d), { x: x + dx, y: y + dy, z: z + dz })
  put('plastic', INK.box, [0.5, highM, 0.02], 0, 0, 0)
  for (let i = 0; i < 8; i++) {
    put('dark', INK.slot, [0.022, highM * 0.55, 0.003], -0.21 + i * 0.038, 0, 0.011)
    put('plastic', INK.toggle, [0.009, 0.014, 0.012], -0.21 + i * 0.038, 0.007, 0.016)
  }
  ;[INK.red, INK.amber, INK.green].forEach((hex, i) => put('plastic', hex, [0.014, 0.014, 0.006], 0.13 + i * 0.036, 0, 0.012))
}

/** 台面前沿和左翼有几处磨亮 */
function addScuffs(solids: Solids): void {
  for (const [at, longM] of [[-0.42, 0.15], [0.19, 0.22], [0.5, 0.09]] as const) solids.add('plastic', INK.scuff, new BoxGeometry(longM, 0.0012, 0.012), { x: at, y: -0.3792, z: -0.668 })
}
