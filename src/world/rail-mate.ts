import { isShanghai } from '../line/city-facts.ts'
import type { Range, Section, TrackFrame } from './frame.ts'
import { createBores, type Bore } from './rail-bore.ts'
import { clearOf, type Clear } from './rail-clear.ts'
import { WIDE_GAP, type WideRange } from './rail-wide.ts'

// 对向轨道：反方向交路自己的中线，换到本线的里程上来。
// 左右、远近都由两条中线量出来，不写死哪一边。中线来自公开地图；轨面标高本来就是示意，两股道共一座桥时跟本线取平。

/** 两股道相距这么近就共一座桥。单股桥面宽 9.4 m，再近两座桥就互相压住。全市那一份桥面取平也用这个数。示意 */
export const SHARED_M = 9.5
/** 岛式站两股道最多张开多远，桥面还连着；引道和洞里两股道最多离多远还算一对 */
export const ISLAND_M = 19.5
const SUNK_M = 14
/** 引道和它前面贴着地的一小段：走向差不多的两股道同在一个坑里，中间也铺满道砟。各开各的口，对向那股会从铺面底下穿过去 */
const LOW = { upM: 1, deepM: 5.2, wideM: 30, alongCos: 0.95 } as const
/** 一段里两个方向的中线最近不到这么多，整段就是同一股道：终点站折返停的那一股，或上下叠着的 */
const SAME_M = 0.5
/** 认出是同一股的那一段里，离得不到这么多的地方不画第二股，免得两股钢轨互相压着；再往外是道岔拉开的部分，照画 */
const ONCE_M = 1.5
/** 再远就不画近景，全市那一份里有它的桥 */
const MOST_M = 60
/** 从共用到各走各的，这么长一段顺着坡接上 */
const RAMP_M = 90
/**
 * 上海有几处分开的时候对向已经在爬坡，照 RAMP_M 一段补回来会陡到 70‰。改成离开共用桥面以后每米最多差出 grade，
 * 头 easeM 慢慢起，追上它自己的标高为止。推定
 */
const CATCH = { grade: 0.045, easeM: 20 } as const
/** 共用不共用按这么长一格判断；进岛式站越分越开的一段最多往外连这么远 */
export const MATE_CELL_M = 6
const FLARE_M = 480
const FIND_M = 6
/**
 * 露天并排的两股道，地图上常画得太近，两列车会互相插进去：对向那股往外让到 leastM。让出去的沿里程抹匀，
 * 每一头用两个 easeCells 格（72 m）慢慢过渡。本线不动。同一股的不让，见 oneAt。示意
 */
const ROOMY = { leastM: 3.4, deepM: 5, easeCells: 6, slackM: 0.03 } as const
/** 让开时朝向最多偏多少弧度 */
const MOST_TURN = 0.12
/** 上下客这一侧的站台不窄于这么多 */
const LEAST_PLATFORM_M = 3

/**
 * 洞里两条中线隔得不到一条轨距，两股钢轨就互相压着：不是地图画得太近，就是上下叠着的两层，地图只有平面，分不出高低。
 * 对向轨道在这一段不画，不能画在同一层。露天的照旧，桥和路基看得见，断开反而更假。
 */
export const STACKED = { nearM: 1.5, deepM: 5 } as const

/** 照对向中线摆的站台边离它多远。比本线的多让一点：资料是折线，6 m 一段的站台边在转角处会切进去 */
export const mateEdgeM = (nearM: number): number => Math.max(1.6, nearM) + 0.1

export interface MateStop extends Range {
  /**
   * across：两股道挨着，对面站台在对向轨道外侧。island：对向轨道在本站台的另一边。clear：离得远或者在站台背后，互不相干。
   * blocked：资料里对向中线从本站台上穿过，留不出站台，对向轨道只画到站台头。
   */
  readonly kind: 'across' | 'island' | 'clear' | 'blocked'
  /** 站台范围里对向中线离本线的平均、最近距离，左边为负 */
  readonly offM: number
  readonly leastM: number
}
export interface Mate {
  /** 里程、朝向都和本线一样，at 是对向中线上正对着本线那一处的点 */
  readonly frame: TrackFrame
  /** 对向中线在本线的左右多远，左边为负。没有、太远、画不下、洞里上下叠着时是 null */
  offsetAt(m: number): number | null
  /** 两股道共用桥面、路基、挡墙 */
  isShared(m: number): boolean
  stopAt(index: number, stopM: number): MateStop | null
  /** 反方向交路自己的里程换成本线的，取离 nearM 近的一圈。对向轨道不在旁边时是 null */
  ownOf(there: number, nearM: number): number | null
  /** 本线这一点正对着反方向交路的哪一处 */
  thereOf(m: number): number | null
  /** 地图上画得太近，对向轨道在这里往外让了多少米。平时是 0 */
  easedAt(m: number): number
  /** 洞里这一格怎么走：同在一个方箱，还是各走各的圆洞，见 rail-bore.ts */
  boreAt(m: number): Bore
  /** 这里两股道是同一股或上下叠着：连着的一整段，到重新拉开为止。对向车不能进来 */
  oneAt(m: number): Range | null
  /** 对向的车压在哪里：中线上的点，朝着它自己开的方向，标高和画出来的对向轨道一样 */
  trainAt(there: number, nearM: number): Section | null
}
export interface MateSource {
  readonly frame: TrackFrame
  readonly groundY: number
  readonly stopsM: readonly number[]
  readonly lapM?: number
  readonly bore?: WideRange
  readonly clear?: Clear
}
export interface MateSetting {
  /** 本线和反方向各多长，驶出两头的部分是顺着画直的 */
  readonly lengthM: number
  readonly oppositeM: number
  /** 同一座站在两个方向上的里程，照本线的次序。找对向的点从这里起步 */
  readonly pairs: readonly (readonly [m: number, there: number])[]
  readonly reach: { readonly behindM: number; readonly aheadM: number }
  /** 各站的站台不一样长时，第 index 座从停车点往后、往前各多长 */
  reachAt?(index: number): MateSetting['reach']
  readonly nearM: number
  /** 第 index 座站哪几侧有站台；是不是按岛式画 */
  platformsOf(index: number): { readonly sides: readonly (-1 | 1)[]; readonly isIsland: boolean }
}

export const memo = <T>(most: number, make: (m: number) => T): ((m: number) => T) => {
  const known = new Map<number, T>()
  return (m) => {
    const own = known.get(m)
    if (own !== undefined || known.has(m)) return own as T // 有这个键，取出来的就是 T
    const made = make(m)
    if (known.size > most) known.clear()
    known.set(m, made)
    return made
  }
}

/** 旁边一股在站台范围里离本线这么远，站台和它是什么关系。offs 不能是空的 */
export function mateStopOf(offs: readonly number[], { sides, isIsland }: ReturnType<MateSetting['platformsOf']>, nearM: number, range: Range): MateStop {
  const offM = offs.reduce((sum, v) => sum + v, 0) / offs.length, leastM = Math.min(...offs.map(Math.abs)), mostM = Math.max(...offs.map(Math.abs)), isSame = sides.some((side) => side === Math.sign(offM))
  const kind = isSame ? (leastM - nearM - mateEdgeM(nearM) < LEAST_PLATFORM_M ? 'blocked' : sides.length === 1 && mostM <= ISLAND_M ? 'island' : 'clear') : sides.length === 1 && !isIsland && Math.abs(offM) <= SHARED_M && mostM <= SUNK_M ? 'across' : 'clear'
  return { kind, offM, leastM, ...range }
}
interface Foot { readonly offM: number; readonly at: Section; readonly there: number }

export function createMate(path: MateSource, opposite: TrackFrame, setting: MateSetting): Mate {
  const { frame, groundY, stopsM, lapM, bore } = path, { lengthM, oppositeM, nearM, reach, reachAt = () => reach } = setting
  // 对向的里程倒着走。环线接着绕下去，数一直往小里减
  const anchors = setting.pairs.reduce<(readonly [number, number])[]>((out, [m, there]) => {
    const last = out.at(-1)
    return [...out, [m, lapM && last ? there - Math.ceil((there - last[1]) / oppositeM) * oppositeM : there]]
  }, [])
  const guess = (anyM: number): number => {
    const lap = lapM ? Math.floor(anyM / lapM) : 0, m = anyM - lap * (lapM ?? 0), next = anchors.findIndex(([own]) => own >= m), b = anchors[next], a = next < 0 ? anchors.at(-1) : anchors[next - 1]
    const there = a && b ? a[1] + (b[1] - a[1]) * (m - a[0]) / Math.max(1, b[0] - a[0]) : a ? a[1] - (m - a[0]) : b ? b[1] + b[0] - m : oppositeM - m
    return there - lap * oppositeM
  }
  const over = (m: number, longM: number) => (lapM ? 0 : Math.max(-m, m - longM, 0))
  /** 过本线这一点作垂线，和资料里的对向中线交在哪 */
  const datumAt = memo(6000, (m: number): Foot | null => {
    const own = frame.at(m), sin = Math.sin(own.heading), cos = Math.cos(own.heading)
    const search = (from: number): { offM: number; at: Section; there: number } | null => {
      let there = from
      for (let i = 0; i < 14; i++) {
        const at = opposite.at(there), dx = at.x - own.x, dz = at.z - own.z, alongM = dx * sin - dz * cos, turn = Math.cos(at.heading - own.heading), offM = dx * cos + dz * sin
        if (Math.abs(offM) > 1000 || Math.abs(turn) < 0.3) return null
        if (Math.abs(alongM) < 0.01) return turn < -0.6 && Math.abs(offM) < MOST_M && over(there, oppositeM) <= over(m, lengthM) + 30 ? { offM, at, there } : null
        there -= Math.max(-300, Math.min(300, alongM / turn))
      }
      return null
    }
    const start = guess(m)
    for (const by of [0, -120, 120, -300, 300]) { const found = search(start + by); if (found) return found }
    return null
  })
  /** 两条中线的资料都到头的地方。再往外各自顺着画直会交叉，对向那股改为和本线平行 */
  const endAt = ([[0, -1], [lengthM, 1]] as const).map(([endM, way]) => {
    if (lapM) return way * Infinity
    let m = endM
    for (let i = 0; i < 2; i++) { const there = datumAt(m)?.there; if (there !== undefined) m += way * Math.max(0, way > 0 ? there : oppositeM - there) }
    return m
  })
  const rawAt = memo(6000, (m: number): Foot | null => {
    const [startM = -Infinity, endM = Infinity] = endAt, lastM = Math.max(startM, Math.min(endM, m))
    const base = datumAt(lastM)
    if (lastM === m || !base) return base
    const own = frame.at(m), upM = base.at.y - frame.at(lastM).y
    return { offM: base.offM, there: base.there - (m - lastM), at: { ...base.at, x: own.x + Math.cos(own.heading) * base.offM, y: own.y + upM, z: own.z + Math.sin(own.heading) * base.offM, heading: own.heading + Math.PI } }
  })
  const rawOff = (cell: number): number | null => rawAt(cell * MATE_CELL_M)?.offM ?? null
  const isTight = (cell: number): boolean => Math.abs(rawOff(cell) ?? Infinity) < ROOMY.leastM
  /** 挨得太近的一段是不是同一股，一段只量一次 */
  const runs = new Map<number, Range | null>()
  const oneOf = (cell: number): Range | null => {
    if (!isTight(cell)) return null
    const known = runs.get(cell)
    if (known !== undefined) return known
    let from = cell, to = cell
    // 线路两头以外再认 400 m 就够了，和画出来的一样长。环线最多认一圈
    const [low, high] = lapM ? [cell - lapM / MATE_CELL_M, cell + lapM / MATE_CELL_M] : [-400 / MATE_CELL_M, (lengthM + 400) / MATE_CELL_M]
    while (from > low && isTight(from - 1)) from--
    while (to < high && isTight(to + 1)) to++
    let leastM = Infinity
    for (let k = from; k <= to; k++) leastM = Math.min(leastM, Math.abs(rawOff(k) ?? Infinity))
    const made = leastM < SAME_M ? { fromM: (from - 1) * MATE_CELL_M, toM: (to + 1) * MATE_CELL_M } : null
    for (let k = from; k <= to; k++) runs.set(k, made)
    return made
  }
  /** 只在格子起点量：后一格是同一股的，这一格里就已经在靠近，也算进去 */
  const oneAt = (m: number): Range | null => { const cell = Math.floor(m / MATE_CELL_M); return oneOf(cell) ?? oneOf(cell + 1) }
  /** 照这一格自己看要让多少；洞里看不见对向，不让 */
  const wantAt = memo(6000, (cell: number): number => {
    if (oneOf(cell) || oneOf(cell + 1) || groundY - frame.at(cell * MATE_CELL_M).y > ROOMY.deepM) return 0
    // 折线的转角常落在一格中间，每格多量两处
    return Math.max(0, ...[0, 1, 2].map((k) => ROOMY.leastM + ROOMY.slackM - Math.abs(rawAt((cell + k / 3) * MATE_CELL_M)?.offM ?? Infinity)))
  })
  const mostAt = memo(6000, (cell: number): number => { let most = 0; for (let k = -ROOMY.easeCells; k <= ROOMY.easeCells; k++) most = Math.max(most, wantAt(cell + k)); return most })
  /** 先取前后一截里最大的，再加权平均：处处不少于要让的，两头又是渐变的 */
  const easedOf = memo(6000, (cell: number): number => {
    let sum = 0, total = 0
    for (let k = -ROOMY.easeCells; k <= ROOMY.easeCells; k++) { const weight = 1 + Math.cos(Math.PI * k / (ROOMY.easeCells + 1)); sum += weight * mostAt(cell + k); total += weight }
    return sum / total
  })
  const easedAt = (m: number): number => { const at = m / MATE_CELL_M, cell = Math.floor(at), t = at - cell; return easedOf(cell) * (1 - t) + easedOf(cell + 1) * t }
  const middleOf = (cell: number) => (cell + 0.5) * MATE_CELL_M, cellOf = (m: number) => Math.floor(m / MATE_CELL_M)
  const bores = createBores({
    radiusM: clearOf(path).radiusM,
    ...(bore && { isWide: (cell: number) => { const m = middleOf(cell), awayM = Math.abs(rawAt(m)?.offM ?? 0); return m > bore.fromM && m < bore.toM && awayM > WIDE_GAP.leastM && awayM < WIDE_GAP.mostM } }),
    isCut: (cell) => groundY - frame.at(middleOf(cell)).y >= STACKED.deepM,
    isRoom: (cell) => stopsM.some((own, index) => { const { behindM, aheadM } = reachAt(index), by = middleOf(cell) - own, m = lapM === undefined ? by : by - Math.round(by / lapM) * lapM; return m > -behindM - MATE_CELL_M / 2 && m < aheadM + MATE_CELL_M / 2 }),
    offOf(cell) {
      const m = middleOf(cell), offM = rawAt(m)?.offM
      return offM === undefined || oneOf(cell) || oneOf(cell + 1) ? null : offM + (offM < 0 ? -1 : 1) * easedAt(m)
    },
  })
  /** 露天让开的，加上洞口方箱里拉开的 */
  const movedAt = (m: number): number => easedAt(m) + bores.spreadAt(m)
  /** 把资料里的一点往外让，朝向跟着偏一点，不折。进站前没收完的一下子收回去，那里看不见，朝向不跟着跳 */
  const easedFrom = (m: number, at: Section, side: number): Section => {
    const byM = movedAt(m)
    if (byM === 0) return at
    const { heading } = frame.at(m), turn = Math.max(-MOST_TURN, Math.min(MOST_TURN, Math.atan((movedAt(m + MATE_CELL_M) - movedAt(m - MATE_CELL_M)) / (2 * MATE_CELL_M))))
    return { ...at, x: at.x + Math.cos(heading) * side * byM, z: at.z + Math.sin(heading) * side * byM, heading: at.heading + side * turn }
  }
  /** 画出来的对向中线：资料加上让开的 */
  const footAt = memo(6000, (m: number): Foot | null => {
    const raw = rawAt(m)
    // 资料那一层照旧给出位置，好知道对向车在哪里收住
    if (!raw || (Math.abs(raw.offM) < ONCE_M && oneAt(m))) return null
    const side = raw.offM < 0 ? -1 : 1
    return { offM: raw.offM + side * movedAt(m), at: easedFrom(m, raw.at, side), there: raw.there }
  })

  const stopAt = (() => {
    const known = new Map<string, MateStop | null>()
    return (index: number, stopM: number): MateStop | null => {
      const key = `${index} ${stopM}`, own = known.get(key)
      if (own !== undefined) return own
      const { behindM, aheadM } = reachAt(index), fromM = stopM - behindM, toM = stopM + aheadM, offs: number[] = []
      for (let m = fromM; m <= toM; m += 6) { const foot = footAt(m); if (foot) offs.push(foot.offM) }
      const stop = offs.length === 0 ? null : mateStopOf(offs, setting.platformsOf(index), nearM, { fromM, toM })
      // 洞里两股近得两列车会叠在一起，站台在哪一侧都不画对向。4 号线南浦大桥就是上下两层，地图只有平面
      const made = stop && stop.leastM < ROOMY.leastM - ROOMY.slackM && groundY - frame.at(stopM).y >= STACKED.deepM ? { ...stop, kind: 'blocked' as const } : stop
      known.set(key, made)
      return made
    }
  })()
  /** m 附近各站的停车点，环线上取最近的一圈 */
  const stopsNear = (m: number, marginM: number): MateStop[] => stopsM.flatMap((own, index) => {
    const stopM = lapM === undefined ? own : own + Math.round((m - own) / lapM) * lapM, { behindM, aheadM } = reachAt(index)
    return m > stopM - behindM - marginM && m < stopM + aheadM + marginM ? stopAt(index, stopM) ?? [] : []
  })
  /** 洞里站厅按格算，两头各多盖到一格，对向也得多收一格，不然那几米里两股和两列车叠在一起 */
  const isBlocked = (m: number): boolean => { const moreM = groundY - frame.at(m).y >= STACKED.deepM ? MATE_CELL_M : 0; return stopsNear(m, moreM).some(({ kind, fromM, toM }) => kind === 'blocked' && m > fromM - moreM && m < toM + moreM) }

  /** 按格判断，画到哪里收住不会一段一段地闪 */
  const isStacked = memo(6000, (cell: number): boolean => { const m = middleOf(cell), foot = footAt(m); return foot !== null && Math.abs(foot.offM) < STACKED.nearM && groundY - frame.at(m).y > STACKED.deepM })
  /** 车站和它两头越分越开的一段，桥面一直连着，到两股道重新挨近为止 */
  const isFlared = (m: number): boolean => stopsNear(m, FLARE_M).some(({ kind, fromM, toM }) => {
    if (kind !== 'island' && kind !== 'across') return false
    const step = m < fromM ? MATE_CELL_M : -MATE_CELL_M, edgeM = m < fromM ? fromM : toM
    if (m > fromM && m < toM) return true
    for (let at = m; step > 0 ? at < edgeM : at > edgeM; at += step) { const foot = footAt(at); if (!foot || Math.abs(foot.offM) > ISLAND_M || Math.abs(foot.offM) <= SHARED_M) return false }
    // 张开的一段要真能收拢，收不拢的就让两座桥分开
    for (let at = m; Math.abs(at - edgeM) < FLARE_M; at -= step) { const foot = footAt(at); if (!foot || Math.abs(foot.offM) > ISLAND_M) return false; if (Math.abs(foot.offM) <= SHARED_M) return true }
    return false
  })
  const isPair = memo(6000, (cell: number): boolean => {
    const m = middleOf(cell), foot = footAt(m)
    if (!foot) return false
    const awayM = Math.abs(foot.offM)
    const depthM = groundY - frame.at(m).y
    return awayM <= SHARED_M || (awayM <= SUNK_M && depthM > 0) || (awayM <= LOW.wideM && Math.cos(foot.at.heading - frame.at(m).heading) < -LOW.alongCos && depthM > -LOW.upM && depthM < LOW.deepM) || (awayM <= ISLAND_M && isFlared(m))
  })
  /** 离两股共用的桥面多远，最多量到 mostM */
  const apartAt = (m: number, mostM: number): number => {
    const own = cellOf(m)
    let awayM = mostM
    for (let k = 0; k * MATE_CELL_M < mostM + MATE_CELL_M; k++) {
      if (isPair(own - k)) { awayM = Math.min(awayM, Math.max(0, m - (own - k + 1) * MATE_CELL_M)); break }
      if (isPair(own + k)) { awayM = Math.min(awayM, Math.max(0, (own + k) * MATE_CELL_M - m)); break }
    }
    return awayM
  }
  /** 对向画多高：共用桥面的地方跟本线取平，离开以后接到它自己的标高 y 上 */
  const heightAt = (m: number, ownY: number, y: number): number => {
    const upM = y - ownY
    if (isShanghai()) {
      const { grade, easeM } = CATCH, awayM = apartAt(m, Math.abs(upM) / grade + easeM), mostM = grade * (awayM < easeM ? awayM * awayM / (2 * easeM) : awayM - easeM / 2)
      return ownY + Math.sign(upM) * Math.min(Math.abs(upM), mostM)
    }
    const t = apartAt(m, RAMP_M) / RAMP_M
    return ownY + upM * (t * t * (3 - 2 * t))
  }
  const sections = memo(6000, (m: number): Section => {
    // 同一股刚岔开的那一格，起头照资料的位置，不拿本线顶替，不然一格里折出一两米
    const own = frame.at(m), foot = footAt(m) ?? rawAt(m)
    if (!foot) return own
    const { at } = foot, heading = at.heading + Math.PI, y = heightAt(m, own.y, at.y), east = Math.cos(heading), south = Math.sin(heading), place = (lateral: number, height: number) => [at.x + east * lateral, y + height, at.z + south * lateral] as const
    return { x: at.x, y, z: at.z, heading, cant: 0, slope: own.slope, place, placeOnTrack: place }
  })
  // 反查按 6 m 一格记下来再插值：里程只用来取标高、判断在不在旁边，左右位置始终照对向自己的中线
  const thereAt = memo(6000, (cell: number): number | null => footAt(cell * FIND_M)?.there ?? null)
  /** 环线上换到 nearM 附近的那一圈 */
  const lapped = (there: number, nearM: number): number => (lapM ? there + Math.round((guess(nearM) - there) / oppositeM) * oppositeM : there)
  function ownOf(there: number, nearM: number): number | null {
    const want = lapped(there, nearM), firstM = nearM + guess(nearM) - want
    const from = (startM: number): number | null => {
      let m = startM
      for (let i = 0; i < 12; i++) {
        const cell = Math.floor(m / FIND_M), a = thereAt(cell), b = thereAt(cell + 1)
        if (a === null || b === null || a <= b) return null
        const t = (a - want) / (a - b)
        m = (cell + t) * FIND_M
        if (t >= -1e-6 && t <= 1 + 1e-6) return m
      }
      return null
    }
    const found = from(firstM), one = found === null ? oneAt(firstM) : null
    // 第一眼落进同一股的那一段里，不等于车就在里面：从它两头往外再找
    return found ?? (one && (from(one.fromM - FIND_M) ?? from(one.toM + FIND_M)))
  }
  return {
    ownOf, easedAt,
    oneAt, boreAt: (m) => bores.boreOf(cellOf(m)),
    thereOf: (m) => footAt(m)?.there ?? null,
    trainAt(there, nearM) {
      const m = ownOf(there, nearM)
      if (m === null || isBlocked(m) || oneAt(m)) return null
      const [startM = -Infinity, endM = Infinity] = endAt, foot = footAt(m)
      const at = foot && (m < startM || m > endM) ? foot.at : easedFrom(m, opposite.at(lapped(there, nearM)), (foot?.offM ?? -1) < 0 ? -1 : 1), own = frame.at(m).y, y = heightAt(m, own, at.y), east = Math.cos(at.heading), south = Math.sin(at.heading), place = (lateral: number, height: number) => [at.x + east * lateral, y + height, at.z + south * lateral] as const
      return { ...at, y, place, placeOnTrack: place }
    },
    frame: { fromM: frame.fromM, toM: frame.toM, at: sections },
    offsetAt: (m) => (isBlocked(m) || isStacked(cellOf(m)) ? null : footAt(m)?.offM ?? null),
    isShared: (m) => isPair(cellOf(m)) && !isBlocked(m),
    stopAt,
  }
}

/** 从正中间看一对轨道：桥墩、墩帽立在两股道中间 */
export const betweenTracks = (frame: TrackFrame, offsetAt: (m: number) => number): TrackFrame => ({
  fromM: frame.fromM, toM: frame.toM,
  at(m) { const own = frame.at(m), by = offsetAt(m), place = (lateral: number, height: number) => own.place(lateral + by, height); return { ...own, place, placeOnTrack: place } },
})
