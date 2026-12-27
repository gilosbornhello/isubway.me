import { groundProblems } from './ground-style-check.ts'
import type { StreetStyle } from './street-style.ts'

// 检查 street-style.json。只在测试和工具里用，不进网页。来源写没写全由 city-pack.ts 的 sourceGaps 查。

type Fields = Readonly<Record<string, unknown>>
/** 画法认识的名字，由用例从 src/world/ 里取来，这一层不去引用画面 */
export interface Known { readonly styles: readonly string[]; readonly uses: readonly string[]; readonly kinds: readonly string[]; readonly faces: readonly string[]; readonly fixtures: readonly string[] }
const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const isWithin = (value: unknown, from: number, to: number): boolean => typeof value === 'number' && value >= from && value <= to
const isHex = (value: unknown): boolean => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)
const RANGES = { share: [0.001, 20], bayM: [1, 10], storeyM: [2.4, 8], groundM: [0, 9], wide: [0.1, 0.98], sill: [0.05, 0.7], tall: [0.1, 0.85], recessM: [0.02, 0.6], lit: [0, 1], parapetM: [0, 3], wear: [0, 1] } as const
/** 每一项都要有等级、来源和怎么来的 */
const PARTS = [['buildings', 'panes'], ['shops'], ['roads'], ['roads', 'walk'], ['roads', 'rampFrom'], ['roads', 'curbFrom'], ['roads', 'sides'], ['roads', 'parking'], ['plates'], ['fixtures', 'habits'], ['fixtures', 'signal'], ['fixtures', 'shapesFrom'], ['cars']] as const
/** 不许出现的牌子和运营方，小写 */
const BANNED = /\b(mta|nyct|starbucks|mcdonald|walgreens|duane|cvs|7-eleven|usps|helvetica bold|familymart|lawson|suica|jr east)\b/

export function styleProblems(data: unknown, city: string, known: Known): string[] {
  if (!isRecord(data) || data.schema !== 'itrain.street-style/1' || data.city !== city) return [`${city} 的街道样子头不对`]
  if (data.status === 'unknown') return Object.keys(data).some((key) => !['schema', 'city', 'status', 'note'].includes(key)) ? [`${city} 没查过，不能写样子`] : []
  const { sources } = data, problems: string[] = [], say = (isBad: boolean, words: string): void => { if (isBad) problems.push(words) }
  if (data.status !== 'ready' || !isRecord(sources)) return [`${city} 的街道样子缺来源`]
  const ground = (own: unknown, name: string): void => say(!isRecord(own) || (own.level !== 'public' && own.level !== 'inferred') || !Object.hasOwn(sources, String(own.source)) || typeof own.note !== 'string', `${name} 没写等级、来源或怎么来的`)
  const isWhole = data.base === undefined
  say(!isWhole && data.base !== 'shanghai', 'base 只能是 shanghai')
  if (isWhole) for (const path of PARTS) ground(path.reduce<unknown>((own, key) => (isRecord(own) ? own[key] : undefined), data), path.join('.'))
  if (problems.length > 0) return problems
  const { buildings, shops, roads, plates, fixtures, cars } = data as unknown as StreetStyle, isInk = (own: unknown): boolean => own === 'wall' || own === 'trim' || own === 'sign' || isHex(own)

  for (const type of buildings.types) {
    ground(type, type.id)
    for (const [key, [from, to]] of Object.entries(RANGES)) say(!isWithin(type[key as keyof typeof RANGES], from, to), `${type.id} 的 ${key} 不在 ${from} 至 ${to}`)
    say(!isWithin(type.planM2?.[0] ?? 0, 0, 1e5) || !(type.within ?? []).every(([x, z, reachM]) => Number.isFinite(x) && Number.isFinite(z) && isWithin(reachM, 50, 9000)), `${type.id} 的范围不对`)
    say(!isWithin(type.deepM?.[0] ?? 0, 0, 100) || (type.deepM?.[1] ?? 1) <= (type.deepM?.[0] ?? 0), `${type.id} 的进深不对`)
    say(!isWithin(type.pitchDeepM ?? 19, 10, 60), `${type.id} 的坡屋顶进深不对`)
    say(!isWithin(type.farMostM ?? 9, 3, 60) || (type.farMostM !== undefined && type.alone !== true), `${type.id} 示意的楼高不对`)
    say(type.alone === true && !type.within, `${type.id} 要独占一片，得写明是哪一片`)
    say(!isWhole && type.share > 1, `${type.id} 的 share 是几成，不能过 1`)
    say(type.sill + type.tall > 0.98, `${type.id} 的窗高过楼板`)
    say(!known.styles.includes(type.draw) || !type.uses.every((use) => known.uses.includes(use)) || !type.tops.every((top) => ['flat', 'gable', 'hip'].includes(top)) || type.tops.length === 0, `${type.id} 的画法、用途或屋顶不认识`)
    say(![type.walls, type.trims, type.roofs].every((list) => list.length > 0 && list.every(isHex)), `${type.id} 的颜色不对`)
    say(!type.kit.every((name) => Object.hasOwn(buildings.wallKits, name)) || !type.roofKit.every((name) => Object.hasOwn(buildings.roofKits, name)), `${type.id} 用了没登记的附件`)
  }
  say(new Set(buildings.types.map(({ id }) => id)).size !== buildings.types.length, '楼的类有重名')
  // 哪种用途、多高都得有一类接着
  if (isWhole) for (const use of known.uses) for (let highM = 0; highM < 700; highM += 0.5) if (!buildings.types.some(({ uses, heightM: [from, to] }) => uses.includes(use) && highM >= from && highM < to)) { problems.push(`${use} ${highM} 米的楼没有合适的类`); break }
  for (const [name, kit] of Object.entries(buildings.wallKits)) {
    ground(kit, name)
    for (const piece of kit.pieces) say(!/^[012]+$/.test(piece.on) || !known.kinds.includes(piece.kind ?? 'plain') || ![piece.y, piece.w, piece.h].every((span) => span.length === 2 && span.every((v) => isWithin(v, -9, 9))) || !isWithin(piece.d, 0.02, 3) || !isWithin(piece.seenM, 20, 500) || !isInk(piece.color) || !isWithin(piece.share ?? 1, 0, 1), `${name} 有一件不对`)
  }
  for (const [name, kit] of Object.entries(buildings.roofKits)) {
    ground(kit, name)
    for (const { parts, share, most, perM2 } of kit.pieces) say(!isWithin(share, 0, 1) || !isWithin(most, 1, 20) || perM2 <= 0 || parts.length === 0 || !parts.every((part) => known.kinds.includes(part.kind ?? 'plain') && isInk(part.color) && isWithin(part.seenM, 20, 1500)), `${name} 有一件不对`)
  }
  for (const place of buildings.places ?? []) { ground(place, '某处的附件'); say(!isWithin(place.reachM, 10, 400) || !place.kit.every((name) => Object.hasOwn(buildings.wallKits, name)), '某处的附件没登记') }
  if (data.ground !== undefined) problems.push(...groundProblems(data.ground, sources))
  if (!isWhole) { say(Object.keys(data).some((key) => !['schema', 'city', 'status', 'base', 'note', 'sources', 'buildings', 'ground'].includes(key)), '只写几类楼的城，写了别的也不会画'); return problems }
  const { bridges } = data as unknown as StreetStyle
  if (bridges) {
    ground(bridges, 'bridges')
    for (const [name, { lowM: [middle, leg], sideM, farM, everyM, legs, edge, color, pier, ...own }] of Object.entries(bridges.kinds)) {
      ground(own, name)
      say(!['ties', 'ballast', 'slab'].includes(own.deck) || !isWithin(middle, 0.8, 4) || !isWithin(leg, middle, 9) || !isWithin(sideM, 1.5, 6) || !isWithin(farM, 0.8, 5) || !isWithin(everyM, 8, 60) || !isWithin(legs.outM, 0, 8) || !isWithin(legs.alongM, 0.2, 4) || !isWithin(legs.acrossM, 0.2, 5) || !isWithin(legs.beamM, 0, 3) || !isWithin(edge.topM, 0.3, 2) || ![color, pier, edge.color, edge.panel ?? color].every(isHex), `${name} 这种桥的数不对`)
      const { truss } = own
      if (truss) say(!isWithin(truss.topM, 5.5, 20) || !isWithin(truss.footM, 0.5, 4) || !isWithin(truss.halfM, 2.5, 8) || !isWithin(truss.panelM, 4, 25) || !truss.spansM.length || !truss.spansM.every((m) => isWithin(m, 20, 300)), `${name} 的桁架尺寸不对`)
    }
    say(!Object.hasOwn(bridges.kinds, bridges.usual) || Object.keys(bridges.kinds).length > 7, '平常的桥没登记，或者种类太多')
    const { streets } = bridges
    if (streets) {
      ground(streets, '没列到的街')
      say(!isWithin(streets.leastM, 10, 30) || !isWithin(streets.kerbM, 0.3, 1) || !isWithin(streets.apartM, 5, 14) || !isWithin(streets.mostM, 15, 40), '柱子站法的尺寸不对')
      for (const row of streets.rows) { ground(row, row.street); say(!['lane', 'kerb'].includes(row.at) || row.lines.length === 0, `${row.street} 的柱子站法不对`) }
    }
    for (const span of bridges.spans) { ground(span, `${span.line} 的一段桥`); say(!Object.hasOwn(bridges.kinds, span.kind), `${span.line} 的一段桥没登记`) }
  }
  say(shops.words.length !== 32 || new Set(shops.words).size !== 32, '店招要正好 32 个不同的词')
  say(![...shops.signs, ...shops.awnings, ...cars.paints, ...cars.taxi, roads.centre, roads.ramp, roads.curb, roads.walk.color, roads.walk.guide ?? roads.curb, plates.ground, plates.ink].every(isHex), '有一种颜色写得不对')
  say(!Object.values(shops.shares).every((share) => isWithin(share, 0, 1)) || !Object.values(roads.parking.shares).every((share) => isWithin(share, 0, 1)), '有一个比例不在 0 至 1')
  say(!['2', '3', '4', '5', '6', '7'].every((rank) => isWithin(roads.sides[rank]?.bikeM, 0, 4) && isWithin(roads.sides[rank]?.walkM, 0, 8)), '人行道要按六级路写全')
  for (const [name, rows] of Object.entries(fixtures.shapes)) say(!known.fixtures.includes(name) || !rows.every((row) => { const [ink, more] = row[0] === 'box' ? [row[4], row[5]] : [row[5], row[6]]; return (row[0] === 'box' || row[0] === 'post') && (isHex(ink) || isWithin(ink, 0, 7)) && known.faces.includes(more?.face ?? 'plain') }), `${name} 的零件不对`)
  const { wires } = fixtures
  if (wires) { ground(wires, '电线杆'); say(!isWithin(wires.everyM, 15, 60) || !isWithin(wires.outM, 0.1, 1.5) || !isWithin(wires.boxEvery, 2, 20) || !Object.values(wires.shares).every((share) => isWithin(share, 0, 1)) || !wires.bare.every(([, , reachM]) => isWithin(reachM, 50, 5000)) || !['wirePole', 'wireBox', 'wire'].every((name) => Object.hasOwn(fixtures.shapes, name)), '电线杆的数不对') }
  for (const [from] of plates.short) { try { new RegExp(from) } catch { problems.push(`路名缩写 ${from} 不是正则`) } }
  const words = JSON.stringify([shops.words, buildings.types.map(({ id }) => id)]).toLowerCase()
  say(BANNED.test(words), '出现了真实的牌子或运营方')
  return problems
}
