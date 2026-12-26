// 地图的停靠点和公开资料对不上时，由人写明剔掉哪座、补上哪座。只补地图漏画的站，不挪已有的站。
import type { CityStopAdd, CityStopDrop, CityStopEdit, CityStopList, CityStopNear } from '../src/line/city-pack.ts'
import type { RawElement } from './shanghai-source.ts'

/** 从前一站量和从后一站量，两个落点最多差这么远；和别的线同名的站最多离这么远 */
export const STOP_SPREAD_M = 50, SAME_NAME_M = 200
/** 落点差得再多，就按比例落，另拿公开位置核：地图和公开站距最多差一成；离同名的站、离路口（站体一半再加这么多）最多这么远 */
export const RATIO_GAP = 0.1, NEAR_STATION_M = 80, NEAR_CROSSING_M = 50, BODY_M = 100
/** 车站夹在两个路口之间的，站中心可能在的范围宽到这么多还算说得准；再宽，到第二个数为止，也落在正中，但整条线先只能看；更宽就报错 */
export const BETWEEN_M = 60, BETWEEN_MOST_M = 100
/** 只从一头量的，两个方向的落点最多差这么远。推定值 */
export const BOTH_WAYS_M = 30
/** 登记里写的画偏多少米，和算出来的最多差这么多 */
const OFF_M = 5
/** 补的停靠点在地图上没有编号，从这里起自己编，远大于地图现在的编号 */
export const ADDED_NODE = 900_000_000_000
const METRES_PER_DEG = 111_320
/** 停靠点画在轨道旁边、离轨道不超过这么远，就在轨道上最近的地方停；再远就报错 */
export const BESIDE_M = 20
/** 补在同一条轨道上、离得比这还近的同名点，就是同一个 */
const TWIN_M = 1

export type Place = { readonly lat: number; readonly lon: number }
type Member = { readonly type: string; readonly ref: number; readonly role: string }
export const metres = (a: Place, b: Place) => Math.hypot((b.lon - a.lon) * METRES_PER_DEG * Math.cos((a.lat + b.lat) / 2 * Math.PI / 180), (b.lat - a.lat) * METRES_PER_DEG)
const isDrop = (own: CityStopEdit): own is CityStopDrop => own.kind === 'drop', isAdd = (own: CityStopEdit): own is CityStopAdd => own.kind === 'add', isList = (own: CityStopEdit): own is CityStopList => own.kind === 'list'

/** 把写明没开的停靠点剔掉。编号或站名和地图对不上就报错，免得地图改了还照旧剔 */
export function dropStops(members: ReadonlyMap<number, readonly Member[]>, edits: readonly CityStopEdit[], nameOf: (node: number) => string | undefined): Map<number, readonly Member[]> {
  const drops = edits.filter(isDrop)
  for (const { node, name } of drops) {
    if (![...members.values()].some((own) => own.some(({ type, ref }) => type === 'node' && ref === node))) throw new Error(`要剔掉的停靠点 ${node} ${name} 不在这些关系里`)
    if (nameOf(node) !== name) throw new Error(`要剔掉的停靠点 ${node} 写作 ${name}，地图上是 ${nameOf(node) ?? '没有名称'}`)
  }
  const gone = new Set(drops.map(({ node }) => node))
  return new Map([...members].map(([id, own]) => [id, own.filter(({ type, ref }) => type !== 'node' || !gone.has(ref))]))
}

/** 停靠点画好了、就在这条关系自己的轨道上，只是关系漏列了。补进成员里，位置用地图的。补在中间的，点要落在前后两站之间的轨道上。写了 instead 的顶替离轨道太远的同名点，次序不变 */
export function listStops(members: ReadonlyMap<number, readonly Member[]>, edits: readonly CityStopEdit[], nameOf: (node: number) => string | undefined, nodesOf: (way: number) => readonly number[], placeOf?: (node: number) => Place): Map<number, readonly Member[]> {
  const listed = new Map(members)
  for (const { relation, node, name, at, instead } of edits.filter(isList)) {
    const own = listed.get(relation), fail = (why: string): never => { throw new Error(`关系 ${relation} 补列的 ${node} ${name}：${why}`) }
    if (!own) return fail('没有这个关系')
    if (own.some(({ type, ref }) => type === 'node' && ref === node)) fail('关系里已经有了，应删掉这条')
    if (nameOf(node) !== name) fail(`地图上是 ${nameOf(node) ?? '没有名称'}`)
    if (!own.some(({ type, ref }) => type === 'way' && nodesOf(ref).includes(node))) fail('不在这条关系的轨道上')
    const stop: Member = { type: 'node', ref: node, role: 'stop' }
    if (instead !== undefined) {
      const stops = own.filter(({ type }) => type === 'node'), i = stops.findIndex(({ ref }) => ref === instead)
      if (i < 0) fail(`关系里已经没有 ${instead}，应删掉这条`)
      if (nameOf(instead) !== name) fail(`要顶替的 ${instead} 在地图上是 ${nameOf(instead) ?? '没有名称'}，不同名`)
      if (!placeOf) return fail('没有给点的位置，核不了离轨道多远')
      const awayM = offTrackM(placeOf(instead), own.filter(({ type }) => type === 'way').map(({ ref }) => nodesOf(ref).map(placeOf)))
      if (awayM <= BESIDE_M) fail(`${instead} 离轨道只有 ${awayM.toFixed(0)} m，用得上，应删掉这条`)
      const before = stops[i - 1]
      if (at === 'first' ? i !== 0 : at === 'last' ? i !== stops.length - 1 : before === undefined || nameOf(before.ref) !== at.after) fail(`${instead} 不在写的位置上`)
      listed.set(relation, own.map((item) => (item.type === 'node' && item.ref === instead ? stop : item)))
      continue
    }
    if (typeof at === 'string') { listed.set(relation, at === 'first' ? [stop, ...own] : [...own, stop]); continue }
    const stops = own.filter(({ type }) => type === 'node'), befores = stops.filter(({ ref }) => nameOf(ref) === at.after), before = befores[0]
    if (!before || befores.length > 1) return fail(`关系里叫 ${at.after} 的站有 ${befores.length} 座，要正好一座`)
    const next = stops[stops.indexOf(before) + 1]
    if (!next) return fail(`${at.after} 已经是末一站，应写 last`)
    if (!between(own.filter(({ type }) => type === 'way').map(({ ref }) => nodesOf(ref)), before.ref, next.ref).includes(node)) fail(`不在 ${at.after} 和 ${nameOf(next.ref) ?? next.ref} 之间的轨道上`)
    listed.set(relation, own.flatMap((item) => (item === before ? [item, stop] : [item])))
  }
  return listed
}

/** 一个点离这些轨道最近多少米 */
export function offTrackM(at: Place, ways: readonly (readonly Place[])[]): number {
  const lonM = METRES_PER_DEG * Math.cos(at.lat * Math.PI / 180), flat = (own: Place) => [(own.lon - at.lon) * lonM, (own.lat - at.lat) * METRES_PER_DEG] as const
  return Math.min(...ways.flatMap((way) => way.slice(1).map((to, i) => {
    const [ax, ay] = flat(way[i] ?? to), [bx, by] = flat(to), long = (bx - ax) ** 2 + (by - ay) ** 2, share = long === 0 ? 0 : Math.min(1, Math.max(0, -(ax * (bx - ax) + ay * (by - ay)) / long))
    return Math.hypot(ax + share * (bx - ax), ay + share * (by - ay))
  })))
}

/** 沿这些轨道从一个点走到另一个点，中间经过的点，不含两头。走不通就是空的 */
function between(ways: readonly (readonly number[])[], from: number, to: number): number[] {
  const nextTo = new Map<number, number[]>(), cameFrom = new Map<number, number>([[from, from]]), queue = [from]
  for (const own of ways) own.slice(1).forEach((b, i) => { const a = own[i]; if (a !== undefined) for (const [p, q] of [[a, b], [b, a]] as const) nextTo.set(p, [...nextTo.get(p) ?? [], q]) })
  for (const at of queue) for (const near of nextTo.get(at) ?? []) if (!cameFrom.has(near)) { cameFrom.set(near, at); queue.push(near) }
  const path: number[] = []
  for (let at = cameFrom.get(to); at !== undefined && at !== from; at = cameFrom.get(at)) path.push(at)
  return path
}

/** 照公开站距在这条关系的轨道上落点，插进轨道和停靠点里。raw 就地改，返回每个补的点位置是怎么来的；位置没有定论的记进 unsettled */
export function addStops(raw: RawElement[], edits: readonly CityStopEdit[], unsettled = new Set<number>()): Map<number, string> {
  const notes = new Map<number, string>(), landed: { name: string; relation: number; place: Place; label: string }[] = []
  edits.filter(isAdd).forEach((edit, i) => {
    const label = `关系 ${edit.relation} 补的 ${edit.name}`, fail = (why: string): never => { throw new Error(`${label}：${why}`) }
    const relation = raw.find(({ type, id }) => type === 'relation' && id === edit.relation) ?? fail('没有这个关系'), members = relation.members ?? [], nodes = new Map(raw.filter(({ type }) => type === 'node').map((own) => [own.id, own])), nameOf = (id: number) => nodes.get(id)?.tags?.['name']
    const stops = members.filter(({ type }) => type === 'node').map(({ ref }) => ref)
    if (stops.some((ref) => nameOf(ref) === edit.name)) fail('地图上已经有这一站，应删掉这条')
    const at = stops.findIndex((ref) => nameOf(ref) === edit.after), prev = stops[at] ?? fail(`不停 ${edit.after}`), next = stops[at + 1] ?? fail(`${edit.after} 之后没有站`)
    if (nameOf(next) !== edit.before) fail(`${edit.after} 的下一站是 ${nameOf(next) ?? '没有名称'}，不是 ${edit.before}`)
    const ways = members.filter(({ type }) => type === 'way').flatMap(({ ref }) => raw.filter(({ type, id }) => type === 'way' && id === ref)), path = pathBetween(ways, prev, next) ?? fail('前后两站之间的轨道不连着')
    const openM = edit.afterM + edit.beforeM, spreadM = Math.abs(openM - path.lengthM), { near, oneEnd } = edit, ratioM = path.lengthM * edit.afterM / openM, between = near?.kind === 'between' ? betweenOf(path.steps, near, fail) : null, m = oneEnd ? (oneEnd.trust === 'after' ? edit.afterM : path.lengthM - edit.beforeM) : between?.m ?? (near ? ratioM : (edit.afterM + path.lengthM - edit.beforeM) / 2)
    if (!near && spreadM > STOP_SPREAD_M) fail(`从两头量的落点差 ${spreadM.toFixed(0)} m，超过 ${STOP_SPREAD_M} m`)
    if (near && spreadM <= STOP_SPREAD_M) fail(`从两头量的落点只差 ${spreadM.toFixed(0)} m，${oneEnd ? '不用只从一头量' : '不用按比例落'}`)
    if (!oneEnd && near && spreadM > openM * RATIO_GAP) fail(`地图两站之间 ${path.lengthM.toFixed(0)} m，公开 ${openM.toFixed(0)} m，相差超过一成`)
    if (oneEnd && Math.abs(spreadM - oneEnd.offM) > OFF_M) fail(`写着画偏 ${oneEnd.offM} m，算出来是 ${spreadM.toFixed(0)} m`)
    if (oneEnd && near?.kind !== 'crossing') fail('只从一头量的，要有路口核对')
    const step = path.steps.find(({ toM }) => toM >= m) ?? fail('落点不在两站之间'), share = (m - step.fromM) / (step.toM - step.fromM), { from, to } = step
    const place = { lat: from.lat + share * (to.lat - from.lat), lon: from.lon + share * (to.lon - from.lon) }
    // 同名的站在别的线上，应当是一座换乘站
    const others = raw.filter((own) => own.type === 'relation' && own.id !== edit.relation && own.tags?.['ref'] !== relation.tags?.['ref']).flatMap((own) => (own.members ?? []).filter(({ type, ref }) => type === 'node' && nameOf(ref) === edit.name)).map(({ ref }) => nodes.get(ref))
    for (const other of others) if (other?.lat !== undefined && other.lon !== undefined) { const awayM = metres(place, { lat: other.lat, lon: other.lon }); if (awayM > SAME_NAME_M) fail(`离别的线同名的站 ${awayM.toFixed(0)} m，超过 ${SAME_NAME_M} m`) }
    const places = others.flatMap((other) => other?.lat !== undefined && other.lon !== undefined ? [{ lat: other.lat, lon: other.lon }] : [])
    if (near && near.kind !== 'between') checkNear(place, near, places, fail)
    if (oneEnd && near?.kind === 'crossing') { const awayM = metres(place, near); if (awayM > NEAR_STATION_M) fail(`落点离${near.name} ${awayM.toFixed(0)} m，超过 ${NEAR_STATION_M} m`); landed.push({ name: edit.name, relation: edit.relation, place, label }) }
    // 两种走法共用这条轨道、都漏画同一站的，前一条已经补了点，认它，不另插一个重合的
    const twin = raw.find((own) => own.id > ADDED_NODE && own.type === 'node' && own.tags?.['name'] === edit.name && own.lat !== undefined && own.lon !== undefined && metres(place, { lat: own.lat, lon: own.lon }) < TWIN_M && step.way.nodes?.includes(own.id)), id = twin?.id ?? ADDED_NODE + i + 1
    if (between?.isLoose) unsettled.add(id)
    const whole = (own: number) => own.toFixed(0)
    const lengths = `${edit.after}到${edit.name}公开 ${whole(edit.afterM)} m、地图 ${whole(m)} m，${edit.name}到${edit.before}公开 ${whole(edit.beforeM)} m、地图 ${whole(path.lengthM - m)} m，开车用地图长度`
    if (near?.kind === 'between' && between) notes.set(id, `位置推定（按两个路口和站长定位），误差 ${whole(between.offM)} m。离${near.crossings.map((own) => `${own.name} ${whole(metres(place, own))} m`).join('、离')}${places.length > 0 ? `，离别的线同名的站 ${places.map((own) => `${whole(metres(place, own))} m`).join('、')}` : ''}。落在离${edit.after} ${whole(m)} m；按公开站距比例会落在 ${whole(ratioM)} m，没有用。${lengths}`)
    else if (oneEnd && near?.kind === 'crossing') {
      const [wrong, sure, sureM] = oneEnd.trust === 'after' ? [next, edit.after, edit.afterM] : [prev, edit.before, edit.beforeM]
      notes.set(id, `位置推定（只从一头量公开站距落点）。离${sure}公开 ${whole(sureM)} m，离${near.name} ${whole(metres(place, near))} m。${nameOf(wrong) ?? ''}在地图上画偏了约 ${whole(spreadM)} m，没有用它量`)
      unsettled.add(wrong); notes.set(wrong, `位置没有定论：用的是地图上的点，照公开站距算画偏了约 ${whole(spreadM)} m`)
    } else notes.set(id, near ? `位置推定（按公开站距比例落点），误差 ${whole(spreadM)} m。${near.kind === 'point' ? `离${near.points.map((point) => `${POINT_ZH[point.from]} ${whole(metres(place, point))} m`).join('、离')}。` : ''}${lengths}` : '位置按公开站距推定')
    if (!twin) {
      step.way.nodes?.splice(step.index + 1, 0, id); step.way.geometry?.splice(step.index + 1, 0, place)
      raw.push({ type: 'node', id, ...place, tags: { name: edit.name, 'name:en': edit.nameEn, railway: 'stop', public_transport: 'stop_position' } })
    }
    members.splice(members.findIndex(({ type, ref }) => type === 'node' && ref === prev) + 1, 0, { type: 'node', ref: id, role: 'stop' })
  })
  for (const own of landed) {
    const others = landed.filter(({ name, relation }) => name === own.name && relation !== own.relation), fail = (why: string): never => { throw new Error(`${own.label}：${why}`) }
    if (others.length === 0) fail('只从一头量的，两个方向都要登记')
    for (const { place } of others) { const apartM = metres(own.place, place); if (apartM > BOTH_WAYS_M) fail(`两个方向的落点差 ${apartM.toFixed(0)} m，超过 ${BOTH_WAYS_M} m`) }
  }
  return notes
}

/** 车站夹在两个路口中间，站体又有公开长度：站中心离两个路口都至少半个站体，取这个范围的正中 */
function betweenOf(steps: readonly Step[], { crossings, bodyM }: Extract<CityStopNear, { kind: 'between' }>, fail: (why: string) => never): { m: number; offM: number; isLoose: boolean } {
  const [from = 0, to = 0] = crossings.map((own) => alongOf(steps, own)).sort((a, b) => a - b), wideM = to - from - bodyM
  if (wideM < 0) fail(`两个路口沿轨道相隔 ${(to - from).toFixed(0)} m，放不下 ${bodyM} m 长的站`)
  if (wideM > BETWEEN_MOST_M) fail(`站中心可能在的范围宽 ${wideM.toFixed(0)} m，超过 ${BETWEEN_MOST_M} m`)
  return { m: (from + to) / 2, offM: wideM / 2, isLoose: wideM > BETWEEN_M }
}
/** 路口垂直投到轨道上，离起点多少米。直轨上折点可以隔一两百米，取最近的折点会差出很远 */
export function alongOf(steps: readonly Pick<Step, 'from' | 'to' | 'fromM' | 'toM'>[], at: Place): number {
  const k = Math.cos(at.lat * Math.PI / 180)
  return steps.map(({ from, to, fromM, toM }) => {
    const [dx, dy] = [(to.lon - from.lon) * k, to.lat - from.lat], long = dx * dx + dy * dy, share = long === 0 ? 0 : Math.min(1, Math.max(0, ((at.lon - from.lon) * k * dx + (at.lat - from.lat) * dy) / long))
    return { m: fromM + share * (toM - fromM), awayM: metres(at, { lat: from.lat + share * (to.lat - from.lat), lon: from.lon + share * (to.lon - from.lon) }) }
  }).sort((a, b) => a.awayM - b.awayM)[0]?.m ?? 0
}
const POINT_ZH = { article: '车站条目写的坐标', map: '地图上的车站点' } as const
/** 按比例落的点，离那个公开位置不能太远 */
function checkNear(place: Place, near: Exclude<CityStopNear, { kind: 'between' }>, others: readonly Place[], fail: (why: string) => never): void {
  if (near.kind === 'station' && others.length === 0) fail('别的线上没有同名的站，核不了')
  if (near.kind === 'point') {
    for (const [i, a] of near.points.entries()) for (const b of near.points.slice(i + 1)) { const apartM = metres(a, b); if (apartM > NEAR_STATION_M) fail(`车站条目和地图车站点写的坐标相差 ${apartM.toFixed(0)} m，超过 ${NEAR_STATION_M} m`) }
    for (const point of near.points) { const awayM = metres(place, point); if (awayM > NEAR_STATION_M) fail(`按比例落的点离${POINT_ZH[point.from]} ${awayM.toFixed(0)} m，超过 ${NEAR_STATION_M} m`) }
    return
  }
  const [name, marks, mostM] = near.kind === 'station' ? ['别的线同名的站', others, NEAR_STATION_M] as const : [near.name, [near], (near.bodyM ?? BODY_M) / 2 + NEAR_CROSSING_M] as const
  for (const mark of marks) { const awayM = metres(place, mark); if (awayM > mostM) fail(`按比例落的点离${name} ${awayM.toFixed(0)} m，超过 ${mostM.toFixed(0)} m`) }
}

interface Step { way: RawElement; /** 插在轨道第几个点之后 */ index: number; from: Place; to: Place; fromM: number; toM: number }
/** 沿这几条轨道从一个点走到另一个点最短的那条 */
export function pathBetween(ways: readonly RawElement[], start: number, end: number): { steps: Step[]; lengthM: number } | null {
  type Edge = { to: number; way: RawElement; index: number; a: Place; b: Place; m: number }
  const edges = new Map<number, Edge[]>(), put = (from: number, edge: Edge) => edges.set(from, [...edges.get(from) ?? [], edge])
  for (const way of ways) (way.nodes ?? []).forEach((node, i, all) => {
    const next = all[i + 1], a = way.geometry?.[i], b = way.geometry?.[i + 1]
    if (next === undefined || !a || !b) return
    const m = metres(a, b); put(node, { to: next, way, index: i, a, b, m }); put(next, { to: node, way, index: i, a: b, b: a, m })
  })
  const best = new Map<number, { m: number; from?: number; edge?: Edge }>([[start, { m: 0 }]]), open = new Set([start])
  while (open.size > 0) {
    const node = [...open].reduce((low, own) => ((best.get(own)?.m ?? Infinity) < (best.get(low)?.m ?? Infinity) ? own : low)), here = best.get(node)?.m ?? 0
    open.delete(node)
    if (node === end) break
    for (const edge of edges.get(node) ?? []) if (here + edge.m < (best.get(edge.to)?.m ?? Infinity)) { best.set(edge.to, { m: here + edge.m, from: node, edge }); open.add(edge.to) }
  }
  const lengthM = best.get(end)?.m
  if (lengthM === undefined) return null
  const steps: Step[] = []
  for (let own = best.get(end); own?.edge && own.from !== undefined; own = best.get(own.from)) steps.unshift({ way: own.edge.way, index: own.edge.index, from: own.edge.a, to: own.edge.b, fromM: own.m - own.edge.m, toM: own.m })
  return { steps, lengthM }
}
