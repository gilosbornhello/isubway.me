import { InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Sphere, DoubleSide, type Material, type Object3D } from 'three'
import { rowIdOf } from '../line/gate-gaps.ts'
import { isAtGate } from '../line/metro-gates.ts'
import type { ExteriorMoment } from './exterior.ts'
import type { ExteriorPath } from './exterior-path.ts'
import { panel } from './exterior-train.ts'
import type { Section, TrackFrame } from './frame.ts'
import { mateEdgeM } from './rail-mate.ts'
import type { Hall } from './station-hall.ts'
import type { Kit } from './station-pen.ts'
import type { Paint } from './station-walls.ts'
import { DOOR, layoutTrain, TRAIN, type VehicleShape } from './station.ts'
import { createSurfaceMesh } from './track-mesh.ts'

// 站台门。立在站台边内侧，门口对着停准时的车门，车停到哪里都不跟着挪。
// 不动的框和车站一起画，另放一块网格；门扇和玻璃各一批实例。门扇滑到旁边的玻璃后面。样子、颜色是示意，不仿哪一座城。

/** 门中线离站台边多远；框多厚；不开门的一头多伸出去多长 */
export const GATE_HALF_M = 0.07
const AT_M = 0.17, HALF_M = GATE_HALF_M, END_M = 1.6, POST_M = 0.12
/** 高的上面一条横楣，下面一道踢脚；半高的只有踢脚和扶手 */
const HEAD_M = 0.42, KICK_M = { high: 0.14, half: 0.3 } as const, HAND_M = 0.08
/** 地下揭开顶以后，站台上的东西留到剖面以上这么高，和 exterior.ts 的裁法一致 */
const CUT = { lidM: 6, keepM: 1.05 } as const
const MOST = 900

/** 一排门：照哪条中线摆、往右多远、站台在它的哪一边。自己这一侧才会跟着自己的车门开 */
export interface Row { readonly frame: TrackFrame; readonly lateral: number; readonly into: number; readonly side: -1 | 1; readonly isOwn: boolean; readonly centresM: readonly number[]; /** 对向的车停在它自己交路的哪里 */ readonly thereM: number | null }

const openingM = (hall: Hall): number => DOOR.widthM + 2 * (hall.gate?.toleranceM ?? 0)
/** 门口在哪。对面那一排照对向的车停的地方摆；不知道停在哪，就照站台前后对称 */
export function gateRows(path: Pick<ExteriorPath, 'frame' | 'mate' | 'facing'>, hall: Hall, doors: readonly number[]): Row[] {
  const { gate, sides, stopM, mate, across, fromM, toM } = hall, there = path.facing?.get(stopM)
  if (!gate || hall.isNarrow) return []
  const inside = (all: number[]) => all.filter((m) => m > fromM + 1 && m < toM - 1).sort((a, b) => a - b), rows: Row[] = [], frontM = there === undefined ? null : path.mate?.ownOf(there, stopM) ?? null
  // 对向的车停不进这座站的，照站台前后对称摆，一直关着
  const actual = frontM === null ? [] : inside(doors.map((m) => frontM + m)), isKnown = actual.length > doors.length * 0.8, facing = isKnown ? actual : inside(doors.map((m) => fromM + toM - stopM + m)), thereM = isKnown && there !== undefined ? there : null
  for (const { side, nearM, farM, isIsland } of sides) {
    rows.push({ frame: path.frame, lateral: side * (nearM + AT_M), into: side, side, isOwn: true, centresM: inside(doors.map((m) => stopM - m)), thereM: null })
    // 同层换乘的另一边是别的线，它的门照它自己的资料，这里不替它编
    if (isIsland && hall.look.form !== 'same-level') rows.push(mate ? { frame: mate.frame, lateral: -side * (mateEdgeM(nearM) + AT_M), into: -side, side, isOwn: false, centresM: facing, thereM } : { frame: path.frame, lateral: side * (farM - AT_M), into: -side, side, isOwn: false, centresM: facing, thereM })
  }
  if (across) rows.push({ frame: mate?.frame ?? path.frame, lateral: across.side * (across.nearM + AT_M - (mate ? Math.abs(hall.trackM ?? 0) : 0)), into: across.side, side: across.side, isOwn: false, centresM: facing, thereM })
  return rows
}
/** 真的画出来的几排：会伸进车体的先不画 */
export const drawnRows = (path: Pick<ExteriorPath, 'frame' | 'mate' | 'facing'>, hall: Hall, doors: readonly number[]): Row[] => gateRows(path, hall, doors).filter((row) => !hall.bare.includes(rowIdOf(row)))
/** 门口之间一段一段不动的 */
function fixedOf({ centresM }: Row, wideM: number): (readonly [number, number])[] {
  const first = centresM[0], last = centresM.at(-1)
  return first === undefined || last === undefined ? [] : [[first - wideM / 2 - END_M, first - wideM / 2], ...centresM.slice(1).map((m, i) => [(centresM[i] ?? m) + wideM / 2, m - wideM / 2] as const), [last + wideM / 2, last + wideM / 2 + END_M]]
}

/** 不动的框 */
export function drawGates(kit: Kit, mateKit: Kit | undefined, path: ExteriorPath, hall: Hall, doors: readonly number[], paint: Paint): void {
  const { gate, topM } = hall
  if (!gate) return
  const { isHigh, heightM } = gate, high = topM + heightM, wideM = openingM(hall)
  for (const row of drawnRows(path, hall, doors)) {
    const pen = row.frame === path.frame ? kit : mateKit, lat = [row.lateral - HALF_M, row.lateral + HALF_M] as const, fixed = fixedOf(row, wideM), start = fixed[0]?.[0], end = fixed.at(-1)?.[1], face = row.lateral + row.into * (HALF_M + 0.012)
    if (!pen || start === undefined || end === undefined) continue
    const stripe = (fromM: number, toM: number) => pen.sheet({ fromM, toM }, [[face, high - 0.07], [face, high - 0.01]], [paint.line])
    for (const [fromM, toM] of fixed) {
      pen.box({ fromM, toM }, lat, [topM, topM + (isHigh ? KICK_M.high : KICK_M.half)], paint.metal)
      for (const m of [fromM, toM - POST_M]) pen.box({ fromM: m, toM: m + POST_M }, lat, [topM, high], paint.metal)
      if (!isHigh) { pen.box({ fromM, toM }, lat, [high - HAND_M, high], paint.metal); stripe(fromM, toM) }
    }
    if (isHigh) { pen.box({ fromM: start, toM: end }, [lat[0] - 0.03, lat[1] + 0.03], [high - HEAD_M, high], paint.metal); stripe(start, end) }
  }
}

type Now = Pick<ExteriorMoment, 'frontM' | 'doorProgress' | 'doorSide' | 'origin' | 'lidM' | 'others'> & { readonly halls: readonly Hall[] }
export interface Gates { readonly objects: readonly Object3D[]; update(now: Now): void; dispose(): void }
/** 这一排开了几分：自己的车要停准；对面的看对向来车。others 只给画出来了的，不然门会对着空轨道开 */
function openOf(row: Row, { stopM, gate }: Hall, { frontM, doorProgress, doorSide = null, others = [] }: Now): number {
  if (row.isOwn) return isAtGate(gate?.toleranceM ?? 0, frontM - stopM) && (doorSide === null || doorSide === 'both' || (doorSide === 'left') === row.side < 0) ? doorProgress : 0
  return row.thereM === null ? 0 : others.find((train) => train.way === 'opposite' && Math.abs(train.frontM - (row.thereM ?? 0)) < 1)?.door ?? 0
}

export function createGates(path: ExteriorPath, vehicle: VehicleShape, material: Material): Gates {
  const { doors } = layoutTrain(vehicle), surface = createSurfaceMesh(4, material), clear = new MeshBasicMaterial({ color: 0x3d5058, transparent: true, opacity: 0.24, depthWrite: false, side: DoubleSide }), pane = new PlaneGeometry(1, 1).rotateY(Math.PI / 2).translate(0, -0.5, 0)
  // 一扇门是个扁框，高一米、宽一米，顶在零点，摆的时候再拉成要的大小
  surface.refill({ x: 0, y: 0, z: 0 } as Section, new Sphere(), (pen) => { for (const [z0, z1, y0, y1] of [[-0.5, -0.43, -1, 0], [0.43, 0.5, -1, 0], [-0.43, 0.43, -1, -0.88], [-0.43, 0.43, -0.05, 0]] as const) panel(pen, [[0, y0, z0], [0, y0, z1], [0, y1, z1], [0, y1, z0]], TRAIN.leaf) })
  const leaves = new InstancedMesh(surface.mesh.geometry, material, MOST), panes = new InstancedMesh(pane, clear, MOST), meshes = [leaves, panes], matrix = new Matrix4(), rowsOf = new WeakMap<Hall, Row[]>()
  leaves.name = 'gates'
  panes.name = 'gate-panes'
  for (const mesh of meshes) mesh.frustumCulled = false // 散在整座站里
  let drawn = '', base: Section | null = null
  const put = (mesh: InstancedMesh, row: Row, m: number, wideM: number, topM: number, highM: number, by: number): void => {
    if (!base || mesh.count >= MOST || highM <= 0.05) return
    const own = row.frame.at(m), [x, y, z] = own.place(row.lateral + by, topM), e = matrix.makeRotationY(-own.heading).elements
    for (let i = 4; i < 7; i++) e[i] = (e[i] ?? 0) * highM
    for (let i = 8; i < 11; i++) e[i] = (e[i] ?? 0) * wideM
    mesh.setMatrixAt(mesh.count++, matrix.setPosition(x - base.x, y - base.y, z - base.z))
  }
  return {
    objects: meshes,
    update(now) {
      const halls = now.halls.filter(({ gate }) => gate), rows = halls.flatMap((hall) => { const own = rowsOf.get(hall) ?? drawnRows(path, hall, doors); rowsOf.set(hall, own); return own.map((row) => ({ hall, row, open: openOf(row, hall, now) })) })
      for (const mesh of meshes) mesh.visible = rows.length > 0
      const first = halls[0]
      if (!first) return
      // 门没有动，剖面没有动，就不重摆
      const key = `${halls.map(({ stopM }) => stopM).join()} ${now.lidM < CUT.lidM ? now.lidM.toFixed(3) : ''} ${rows.map(({ open }) => open.toFixed(4)).join()}`
      if (key !== drawn) {
        drawn = key
        base = path.frame.at(first.stopM)
        for (const mesh of meshes) mesh.count = 0
        for (const { hall, row, open } of rows) {
          const { gate, topM, isUnder } = hall
          if (!gate) continue
          const { isHigh, heightM } = gate, wideM = openingM(hall), leafM = wideM / 2, cutM = isUnder && now.lidM < CUT.lidM ? now.lidM + CUT.keepM : Infinity
          const glassM = topM + heightM - (isHigh ? HEAD_M : HAND_M), leafTopM = Math.min(cutM, isHigh ? glassM : topM + heightM), paneTopM = Math.min(cutM, glassM), kickM = topM + (isHigh ? KICK_M.high : KICK_M.half)
          for (const m of row.centresM) for (const by of [-1, 1]) { const at = m + by * leafM * (0.5 + open); put(leaves, row, at, leafM, leafTopM, leafTopM - topM, -row.into * 0.02); put(panes, row, at, leafM * 0.86, leafTopM, (leafTopM - topM) * 0.88, -row.into * 0.02) }
          for (const [fromM, toM] of fixedOf(row, wideM)) put(panes, row, (fromM + toM) / 2, toM - fromM - 2 * POST_M, paneTopM, paneTopM - kickM, row.into * 0.03)
        }
        for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true
      }
      if (base) for (const mesh of meshes) { mesh.position.set(base.x - now.origin.x, base.y - now.origin.y, base.z - now.origin.z); mesh.updateMatrixWorld() }
    },
    dispose() {
      for (const mesh of meshes) { mesh.geometry.dispose(); mesh.dispose() }
      clear.dispose()
    },
  }
}
