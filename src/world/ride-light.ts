import { Vector2, Vector3, Vector4, type IUniform, type Matrix4 } from 'three'
import type { Roof, StationStyle } from '../line/station-styles.ts'
import { EYE_BEHIND_FRONT_M } from './camera.ts'
import { isCarried, isTrough, reachOf, type ExteriorPath } from './exterior-path.ts'
import type { Range, Section } from './frame.ts'
import { createLampUniforms, STEADY, turnLamps, type LampCount, type LampUniforms } from './lights.ts'
import { hallOf } from './station-hall.ts'
import { mix, smooth } from './zoom.ts'

// 全网的灯：哪里在洞里、日光照进多深、隧道灯、站灯、站棚、大桥的桁架和车灯，都按里程算好交给着色器。
// 线路、车站、列车、乘客和驾驶台用的是同一份，所以灯扫过它们是同一个时刻。不建真光源，不投影。
// 着色器里的式子在这里都有一份同样的算式，测试量的是这一份。

/** 看得见的隧道灯：两侧各一条，沿线每隔这么远亮一段。exterior-way.ts 照它画灯体 */
export const TUNNEL_LAMPS = { everyM: 10, lengthM: 1.5, lateral: 2.12, heightM: 3.42 } as const
/** 日光从洞口往里、站灯从站口往外，每走这么远剩 e 分之一 */
const DAY_FADE_M = 16, ROOM_FADE_M = 9
/** 窗口两头多看这么远，洞口进出窗口时早已没有影响 */
const PAD_M = 90
const SCAN_M = 3
/** 桁架的竖杆从桥头数起，两头都要量到，哪怕窗口只碰到一头。大桥不到 440 m，再往外量这么远一定够 */
const TRUSS_PAD_M = 600
const COVERS = 4, ROOMS = 2, ROOFS = 4, BERTHS = 2
/** 不用的格子放到这么远，着色器里永远够不到 */
const NOWHERE_M = 1e6

export interface LitRoom extends Range { readonly tint: readonly [number, number, number]; /** 灯带在左右多远 */ readonly laterals: readonly [number, number] }
export interface LitRoof extends Range { readonly leftM: number; readonly rightM: number }
export interface TrussSpan extends Range { readonly panelM: number }
/** 里程都是这条交路自己的 */
export interface RideLights { readonly covered: readonly Range[]; readonly rooms: readonly LitRoom[]; readonly roofs: readonly LitRoof[]; readonly trusses: readonly TrussSpan[]; /** 露天的站台从哪里到哪里，夜里整座都有灯，不只站棚底下 */ readonly berths: readonly Range[] }

// ---- 哪里有什么 ----

/** 站厅多亮：吊顶密的、管线外露的暗一些，拱顶亮一些。推定，按观感取 */
const ROOF_LEVEL: Partial<Record<Roof, number>> = { coffer: 0.98, louver: 0.84, pipes: 0.78, vault: 1.08, folded: 1.02, wave: 0.92 }
const NEUTRAL = [1, 0.99, 0.96] as const
export function roomLevel(style: Pick<StationStyle, 'roof' | 'seed'> | undefined): { readonly level: number; readonly tint: readonly [number, number, number] } {
  if (!style) return { level: 1, tint: NEUTRAL }
  // 同一种吊顶的站也有冷有暖，每个站名固定
  return { level: (ROOF_LEVEL[style.roof] ?? 1) * mix(0.97, 1.03, style.seed), tint: [mix(0.95, 1.02, style.seed), 0.99, mix(1.03, 0.9, style.seed)] }
}

/**
 * 一段段连着成立的里程，边界二分到 1 厘米。碰到窗口边上的当作一直延伸下去，那一头是无穷远：只能拿来比远近，不能拿来算位置。
 * 要按两头算位置的，用 beyondM 说最多往窗口外再量多远；量出来的两头总是有限的数，窗口挪了也还是同一处。
 */
function spansWhere(range: Range, isIn: (m: number) => boolean, beyondM = 0): Range[] {
  const out: { fromM: number; toM: number }[] = []
  const edge = (outside: number, inside: number): number => {
    let [a, b] = [outside, inside]
    while (Math.abs(a - b) > 0.01) { const middle = (a + b) / 2; if (isIn(middle)) b = middle; else a = middle }
    return b
  }
  /** 从窗口边上接着往外量，步子接着窗口里的走 */
  const endBeyond = (edgeM: number, stepM: number): number => {
    let inside = edgeM
    while (Math.abs(inside - edgeM) < beyondM) { if (!isIn(inside + stepM)) return edge(inside + stepM, inside); inside += stepM }
    return inside
  }
  let was = isIn(range.fromM), lastM = range.fromM
  if (was) out.push({ fromM: -Infinity, toM: Infinity })
  for (let m = range.fromM + SCAN_M; m <= range.toM; m += SCAN_M) {
    const now = isIn(m), last = out.at(-1)
    if (now && !was) out.push({ fromM: edge(m - SCAN_M, m), toM: Infinity })
    if (!now && was && last) last.toM = edge(m, m - SCAN_M)
    was = now
    lastM = m
  }
  const first = out[0], last = out.at(-1)
  if (beyondM > 0 && first?.fromM === -Infinity) first.fromM = endBeyond(range.fromM, -SCAN_M)
  if (beyondM > 0 && last?.toM === Infinity) last.toM = endBeyond(lastM, SCAN_M)
  return out
}

/** 这一段里有哪些洞、站厅、站棚和桁架 */
export function lightsAlong(path: ExteriorPath, { fromM, toM }: Range): RideLights {
  const { frame, groundY, carries, trussPanelM, stopsM, lapM, looks } = path, range = { fromM: fromM - PAD_M, toM: toM + PAD_M }
  const covered = spansWhere(range, (m) => groundY - frame.at(m).y > 1.2 && !isTrough(path, m)), isUnder = (m: number) => covered.some((own) => m > own.fromM && m < own.toM)
  const trusses = carries && trussPanelM ? spansWhere({ fromM: range.fromM - TRUSS_PAD_M, toM: range.toM + TRUSS_PAD_M }, (m) => isCarried(path, m), TRUSS_PAD_M).map((span) => ({ ...span, panelM: trussPanelM })) : []
  const rooms: LitRoom[] = path.halls.map(({ fromM: from, toM: to }) => ({ fromM: from, toM: to, tint: NEUTRAL, laterals: [-4.35, -8.45] })), roofs: LitRoof[] = [], berths: Range[] = []
  stopsM.forEach((own, index) => {
    const { behindM, aheadM } = reachOf(path, index)
    // 环线上每圈各有一个停车点
    for (let lap = lapM ? Math.ceil((range.fromM - aheadM - own) / lapM) : 0; ; lap++) {
      const stopM = own + lap * (lapM ?? 0), span = { fromM: stopM - behindM, toM: stopM + aheadM }
      if (span.fromM < range.toM && span.toM > range.fromM) {
        const hall = looks?.[index]?.design ? hallOf(path, index, stopM) : null, { level, tint: [r, g, b] } = roomLevel(hall?.design.style)
        const [near, far = near] = hall?.sides.map(({ side, nearM, farM }) => side * (nearM + farM) / 2) ?? [-4.3, 4.3]
        if (hall ? hall.isUnder : isUnder((span.fromM + span.toM) / 2)) rooms.push({ ...span, tint: [r * level, g * level, b * level], laterals: [near ?? -4.3, far ?? 4.3] })
        else berths.push(span)
        // 对面那座站台的棚也有灯
        if (hall && !hall.isUnder && !hall.isNarrow) for (const { side, nearM, farM, roof } of [...hall.sides, ...(hall.across ? [hall.across] : [])]) if (roof.toM > roof.fromM) roofs.push({ ...roof, leftM: side < 0 ? -farM - 0.3 : nearM + 1.2, rightM: side < 0 ? -nearM - 1.2 : farM + 0.3 })
      }
      if (!lapM || span.fromM > range.toM) break
    }
  })
  return { covered, rooms, roofs, trusses, berths }
}

// ---- 算式：每条在下面的着色器里都有同样的一份 ----

/** 1 是露天，洞里越深越接近 0 */
export function skyAt(m: number, covered: readonly Range[]): number {
  return covered.reduce((sky, { fromM, toM }) => (m > fromM && m < toM ? Math.min(sky, Math.exp(-Math.min(m - fromM, toM - m) / DAY_FADE_M)) : sky), 1)
}
/** 灯和墙的断面都左右对称，只算一边。toLampM 是离最近一盏灯的里程，0 至 5 */
export function lampWash(isLining: boolean, normalY: number, toLampM: number, steady: number): number {
  const sideways = Math.sqrt(Math.max(0, 1 - normalY * normalY)), n = isLining ? [-sideways, normalY] as const : [0, Math.max(normalY, 0.35)] as const
  const at = isLining ? [2.75 * sideways, 1.85 - 2.75 * normalY] as const : [0.75, 0] as const, near = mix(toLampM, EVEN_AT_M, steady)
  let sum = 0
  for (const side of [-1, 1]) for (const along of [near, TUNNEL_LAMPS.everyM - near]) {
    const x = side * TUNNEL_LAMPS.lateral - at[0], y = TUNNEL_LAMPS.heightM - at[1], across = x * x + y * y, square = across + along * along
    sum += Math.max(0, x * n[0] + y * n[1]) / Math.sqrt(square) / (square + 1.2) * across / square
  }
  return Math.min(1, Math.sqrt(sum * WASH_GAIN))
}
/** 抹匀时当作离灯这么远，大致是一个灯距里的平均亮度 */
const EVEN_AT_M = 2.4, WASH_GAIN = 1.3
/** 灯一秒扫过两次以内照实，到三次多就抹匀大半：再快就成了频闪 */
export const pulseOf = (speedMs: number, isSteady: boolean): number => (isSteady ? STEADY : 0.75 * smooth(2.2, 3.3, Math.abs(speedMs) / TUNNEL_LAMPS.everyM))
/** 上层公路盖着，光从桁架两侧进来，竖杆一根根挡过去 */
export function trussShade(m: number, truss: TrussSpan | undefined, steady: number): number {
  if (!truss) return 1
  const { fromM, toM, panelM } = truss, inside = smooth(fromM - 4, fromM + 4, m) * (1 - smooth(toM - 4, toM + 4, m)), t = (m - fromM) / panelM, f = t - Math.floor(t)
  return 1 - inside * (0.32 - 0.16 * mix(smooth(0, 0.2, f) * (1 - smooth(0.8, 1, f)), 0.8, steady))
}

const f = (x: number): string => x.toFixed(3)
/** s 是离车头的里程，往前为正 */
export const RIDE_GLSL = `
  uniform vec2 covers[${COVERS}]; uniform vec4 rooms[${ROOMS}]; uniform vec3 roomTint[${ROOMS}]; uniform vec4 truss; uniform vec3 headAt; uniform vec3 headTo; uniform float steady; uniform float lampPhaseM;
  float skyAt(float s) {
    float sky = 1.0;
    for (int i = 0; i < ${COVERS}; i++) if (s > covers[i].x && s < covers[i].y) sky = min(sky, exp(-min(s - covers[i].x, covers[i].y - s) / ${f(DAY_FADE_M)}));
    return sky;
  }
  vec3 roomAt(float s) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < ${ROOMS}; i++) sum += roomTint[i] * exp(-max(max(rooms[i].x - s, s - rooms[i].y), 0.0) / ${f(ROOM_FADE_M)});
    return sum;
  }
  float toLampM(float s) { return abs(fract((s + lampPhaseM) / ${f(TUNNEL_LAMPS.everyM)} + 0.5) - 0.5) * ${f(TUNNEL_LAMPS.everyM)}; }
  float washFrom(vec2 toLamp, vec2 n, float along) { float across = dot(toLamp, toLamp), square = across + along * along; return max(dot(toLamp, n), 0.0) / sqrt(square) / (square + 1.2) * across / square; }
  float lampWash(float isLining, float ny, float awayM) {
    float sideways = sqrt(max(0.0, 1.0 - ny * ny)), near = mix(awayM, ${f(EVEN_AT_M)}, steady), far = ${f(TUNNEL_LAMPS.everyM)} - near;
    vec2 n = mix(vec2(0.0, max(ny, 0.35)), vec2(-sideways, ny), isLining), at = mix(vec2(0.75, 0.0), vec2(2.75 * sideways, 1.85 - 2.75 * ny), isLining);
    vec2 left = vec2(${f(-TUNNEL_LAMPS.lateral)}, ${f(TUNNEL_LAMPS.heightM)}) - at, right = vec2(${f(TUNNEL_LAMPS.lateral)}, ${f(TUNNEL_LAMPS.heightM)}) - at;
    return min(1.0, sqrt((washFrom(left, n, near) + washFrom(right, n, near) + washFrom(left, n, far) + washFrom(right, n, far)) * ${f(WASH_GAIN)}));
  }
  float trussAt(float s) {
    float inside = smoothstep(truss.x - 4.0, truss.x + 4.0, s) * (1.0 - smoothstep(truss.y - 4.0, truss.y + 4.0, s)), bar = fract((s - truss.x) / truss.z);
    return 1.0 - inside * (0.32 - 0.16 * mix(smoothstep(0.0, 0.2, bar) * (1.0 - smoothstep(0.8, 1.0, bar)), 0.8, steady));
  }
  // 车灯：正前方一束，四周一圈散光；掠着照到的道床和钢轨也留一份
  float headLit(vec3 at, vec3 n) {
    vec3 ray = at - headAt; float far = max(length(ray), 0.1); ray /= far;
    float aim = dot(ray, headTo), cone = smoothstep(0.93, 0.998, aim) + 0.2 * smoothstep(0.3, 0.93, aim);
    return cone * (0.4 + 0.6 * max(dot(n, -ray), 0.0)) / (1.0 + far * far / 1700.0);
  }`

// ---- 每帧更新 ----

/** 车头两盏灯的正中，离轨面、伸出车头多远；对着前方这么远的轨道照。推定 */
const HEAD = { heightM: 1.36, outM: 0.1, aimM: 45, aimHeightM: 0.4 } as const
/** 站厅灯带离轨面多高，驾驶台受光用 */
const ROOM_LAMP_M = 4.3

export interface RideMoment { readonly path: ExteriorPath; readonly frontM: number; readonly origin: Pick<Section, 'x' | 'y' | 'z'>; readonly isCab: boolean; readonly speedMs: number }
export interface RideLight {
  readonly uniforms: Readonly<Record<string, IUniform>> & { readonly headAt: { value: Vector3 }; readonly headTo: { value: Vector3 }; readonly steady: { value: number } }
  /** 隧道灯和站灯，场景坐标；cab 是同一批灯换到驾驶室坐标 */
  readonly lamps: LampUniforms
  readonly cab: LampUniforms
  /** 眼睛那里有几分日光，大桥的桁架里略暗 */
  readonly eyeSky: number
  /** 减少闪烁开着 */
  readonly isSteady: boolean
  update(moment: RideMoment): void
  toCab(cabFromWorld: Matrix4, eyeM: number): void
  setSteady(isSteady: boolean): void
  setCount(count: LampCount): void
}

export function createRideLight(): RideLight {
  const lamps = createLampUniforms(), cab = createLampUniforms(lamps)
  const uniforms = {
    covers: { value: Array.from({ length: COVERS }, () => new Vector2(NOWHERE_M, NOWHERE_M)) }, rooms: { value: Array.from({ length: ROOMS }, () => new Vector4(NOWHERE_M, NOWHERE_M, 0, 0)) }, roomTint: { value: Array.from({ length: ROOMS }, () => new Vector3()) },
    roofs: { value: Array.from({ length: ROOFS }, () => new Vector4(NOWHERE_M, NOWHERE_M, 0, 0)) }, berths: { value: Array.from({ length: BERTHS }, () => new Vector2(NOWHERE_M, NOWHERE_M)) }, truss: { value: new Vector4(NOWHERE_M, NOWHERE_M, 1, 0) },
    headAt: { value: new Vector3() }, headTo: { value: new Vector3(0, 0, -1) }, frontM: { value: 0 }, frontAt: { value: new Vector3() }, lampPhaseM: { value: 0 }, steady: lamps.lampSteady,
  }
  let here: RideLights = { covered: [], rooms: [], roofs: [], trusses: [], berths: [] }, key = '', keyPath: ExteriorPath | null = null, isSteady = false, eyeSky = 1
  const places = new Map<number, readonly [number, number, number]>(), awayFrom = (m: number) => ({ fromM, toM }: Range) => Math.max(fromM - m, m - toM, 0)
  const nearest = <T extends Range>(list: readonly T[], m: number): T[] => { const away = awayFrom(m); return [...list].sort((a, b) => away(a) - away(b)) }
  /** 离车头多远；无穷远的换成够不到的大数 */
  const ahead = (m: number, frontM: number): number => Math.max(-NOWHERE_M, Math.min(NOWHERE_M, m - frontM))

  function setSpans(frontM: number): void {
    const { covered, rooms, roofs, trusses, berths } = here, inOrder = nearest(covered, frontM), halls = nearest(rooms, frontM), shades = nearest(roofs, frontM), [truss] = trusses
    uniforms.covers.value.forEach((spot, i) => { const own = inOrder[i]; spot.set(own ? ahead(own.fromM, frontM) : NOWHERE_M, own ? ahead(own.toM, frontM) : NOWHERE_M) })
    uniforms.rooms.value.forEach((spot, i) => {
      const own = halls[i]
      spot.set(own ? ahead(own.fromM, frontM) : NOWHERE_M, own ? ahead(own.toM, frontM) : NOWHERE_M, 0, 0)
      uniforms.roomTint.value[i]?.set(...own?.tint ?? [0, 0, 0])
    })
    uniforms.roofs.value.forEach((spot, i) => { const own = shades[i]; if (own) spot.set(ahead(own.fromM, frontM), ahead(own.toM, frontM), own.leftM, own.rightM); else spot.set(NOWHERE_M, NOWHERE_M, 0, 0) })
    const stops = nearest(berths, frontM)
    uniforms.berths.value.forEach((spot, i) => { const own = stops[i]; spot.set(own ? ahead(own.fromM, frontM) : NOWHERE_M, own ? ahead(own.toM, frontM) : NOWHERE_M) })
    if (truss) uniforms.truss.value.set(ahead(truss.fromM, frontM), ahead(truss.toM, frontM), truss.panelM, 0)
    else uniforms.truss.value.set(NOWHERE_M, NOWHERE_M, 1, 0)
  }
  function setHead({ frame }: ExteriorPath, frontM: number, origin: RideMoment['origin']): void {
    const front = frame.at(frontM), aim = frame.at(frontM + HEAD.aimM), sin = Math.sin(front.heading), cos = Math.cos(front.heading), { headAt, headTo, frontAt } = uniforms
    frontAt.value.set(front.x - origin.x, front.y - origin.y, front.z - origin.z)
    headAt.value.set(frontAt.value.x + sin * HEAD.outM, frontAt.value.y + HEAD.heightM, frontAt.value.z - cos * HEAD.outM)
    headTo.value.set(aim.x - origin.x, aim.y - origin.y + HEAD.aimHeightM, aim.z - origin.z).sub(headAt.value).normalize()
  }
  function setLamps({ frame }: ExteriorPath, frontM: number, origin: RideMoment['origin']): void {
    const { everyM, lateral, heightM } = TUNNEL_LAMPS, firstM = (Math.floor(frontM / everyM) - 6) * everyM, { covered, rooms } = here
    const isLit = (m: number) => covered.some((own) => m >= own.fromM && m < own.toM) && !rooms.some((own) => m >= own.fromM && m < own.toM)
    if (places.size > 400) places.clear()
    lamps.lampFromM.value = firstM
    lamps.lampAt.value.forEach((lamp, i) => {
      const m = firstM + i * everyM, [x, y, z] = places.get(m) ?? frame.at(m).place(-lateral, heightM)
      places.set(m, [x, y, z])
      lamp.set(x - origin.x, y - origin.y, z - origin.z, isLit(m) ? 1 : 0)
    })
    const [room] = nearest(rooms, frontM)
    if (!room) { // 没有站厅：挪到够不到的地方，那一份光就是 0
      for (const at of lamps.areaAt.value) at.set(0, 0, -1e4)
      lamps.areaAxis.value.set(0, 0, -1)
      lamps.areaHalfM.value = 1
      return
    }
    const middle = frame.at((room.fromM + room.toM) / 2)
    lamps.areaAt.value.forEach((at, i) => { const [x, y, z] = middle.place(room.laterals[i] ?? 0, ROOM_LAMP_M); at.set(x - origin.x, y - origin.y, z - origin.z) })
    lamps.areaAxis.value.set(Math.sin(middle.heading), 0, -Math.cos(middle.heading))
    lamps.areaHalfM.value = (room.toM - room.fromM) / 2
    lamps.areaTint.value.set(...room.tint)
  }

  return {
    uniforms, lamps, cab,
    get eyeSky() { return eyeSky },
    get isSteady() { return isSteady },
    update({ path, frontM, origin, isCab, speedMs }) {
      // 哪里有洞不必每帧重找，挪出 30 m 再看一次
      const cell = Math.floor(frontM / 30), nextKey = `${cell} ${isCab}`
      if (keyPath !== path) { keyPath = path; key = ''; places.clear() }
      if (key !== nextKey) { key = nextKey; here = lightsAlong(path, isCab ? { fromM: cell * 30 - 60, toM: cell * 30 + 480 } : { fromM: cell * 30 - 240, toM: cell * 30 + 210 }) }
      uniforms.frontM.value = frontM
      uniforms.lampPhaseM.value = frontM - Math.floor(frontM / TUNNEL_LAMPS.everyM) * TUNNEL_LAMPS.everyM
      lamps.lampSteady.value = pulseOf(speedMs, isSteady)
      setSpans(frontM)
      setHead(path, frontM, origin)
      if (!isCab) return
      setLamps(path, frontM, origin)
      const eyeM = frontM - EYE_BEHIND_FRONT_M
      eyeSky = skyAt(eyeM, here.covered) * trussShade(eyeM, here.trusses[0], lamps.lampSteady.value)
    },
    toCab(cabFromWorld, eyeM) { turnLamps(lamps, cab, cabFromWorld, eyeM) },
    setSteady(next) { isSteady = next },
    setCount(count) { lamps.lampCount.value = count },
  }
}
