import type { DoorDoubt, DoorSide } from './metro-doors.ts'
import type { ServiceId } from './metro-fleet.ts'
import type { InterchangeRow, TransferDispute, TransferSource } from './metro-transfers.ts'
import { STATION_FIELDS, type Name, type Provenance, type StationFact, type StationField, type StationPack } from './schema.ts'
import { createShanghaiRoutes, type ShanghaiRoutes } from './shanghai-route.ts'
import type { MetroNetwork, MetroRoute, Structure } from './shanghai-schema.ts'
import { formOf } from './station-form.ts'
import type { StyleFact } from './station-styles.ts'

// 车站卡的内容。写好的（data/stations、逐站查来的）优先，其余由线网、开门、造型三份资料拼出来，都没有就是未知。
// 只整理事实和出处，不写界面的话。

export type Level = Provenance['level']
/** 公开资料是当事单位自己的，还是百科、新闻转述的 */
export type Hand = 'first' | 'second'
export interface CardSource {
  readonly title: string
  readonly publisher: string | null
  readonly url: string
  /** 适用范围和毛病 */
  readonly caveat: string
  /** 资料自己的日期，不知道就是 null */
  readonly published: string | null
}
export interface CardFact {
  readonly field: StationField | 'nameEn' | 'lead'
  /** 只对这个方向或这种开法成立 */
  readonly scope: string | null
  readonly value: StationFact['value']
  readonly level: Level
  /** 不写是没有分过 */
  readonly hand?: Hand
  readonly note: string | null
  readonly source: CardSource | null
  readonly checked: string | null
}
export interface StationCard {
  readonly id: string
  readonly line: string
  readonly name: Name
  readonly nameEn: CardFact
  /** 一句话特色。null 是没有写过，界面用高架、换乘这些现成的项拼一句 */
  readonly lead: CardFact | null
  /** 每一项至少一条，不知道的也占一条。几份资料说法不同就并列 */
  readonly facts: Readonly<Record<StationField, readonly CardFact[]>>
}
/** 写好的一份资料，source 已换成来源本身 */
export interface WrittenStation { readonly id: string; readonly name: Name | null; readonly nameEn: CardFact | null; readonly lead: CardFact | null; readonly facts: readonly CardFact[] }

/** 开门侧和开法的查询。由调用方给，因为那两份资料没读到时整个脚本都装不上，只看三站的不该受连累 */
export type DoorBook = Pick<typeof import('./metro-doors.ts'), 'doorOf' | 'doorSourceOf' | 'stationFormOf'> & Pick<typeof import('./metro-fleet.ts'), 'servicesOf'>

export interface LinkedStations { readonly interchanges: readonly InterchangeRow[]; /** 几份资料说法不一的 */ readonly disputes?: readonly TransferDispute[]; sourceOf(key: string): TransferSource | null }
export interface StationFactsOptions {
  /** 不给就只有写好的几站 */
  readonly whole?: { readonly network: MetroNetwork; readonly doors: DoorBook; /** 站名不同的换乘，和它们的来源 */ readonly linked?: LinkedStations } | null
  /** 车站造型的依据，和这份依据的核对日期 */
  readonly styles?: { factOf(station: string): StyleFact | null; readonly checked: string } | null
  /** 前面的优先 */
  readonly written: readonly (readonly WrittenStation[])[]
}
export interface StationFacts {
  has(station: string): boolean
  nameOf(station: string): string
  cardOf(station: string): StationCard
}

/** metro-doors.md：监督者核对的日子 */
const DOORS_CHECKED = '2026-12-23'
const DOOR_DOUBTS: Readonly<Record<DoorDoubt, string>> = { variable: '要看停哪个站台', unstated: '站表没有写', conflict: '几份资料对不上', absent: '没有登记' }

export function writtenStations({ sources, stations }: StationPack): WrittenStation[] {
  const sourceOf = (key: string): CardSource | null => {
    const own = sources[key]
    return own ? { title: own.title, publisher: null, url: own.url, caveat: own.caveat, published: null } : null
  }
  const factOf = (field: CardFact['field'], { value, level, source, note, checked }: StationFact): CardFact => ({ field, scope: null, value, level, note: note ?? null, source: sourceOf(source), checked })
  return stations.map(({ id, name, nameEn, lead, facts }) => ({
    id, name, nameEn: factOf('nameEn', nameEn), lead: factOf('lead', lead),
    facts: STATION_FIELDS.flatMap((field) => { const fact = facts[field]; return fact ? [factOf(field, fact)] : [] }),
  }))
}

const unknownOf = (field: StationField, note: string | null = null, scope: string | null = null): CardFact => ({ field, scope, value: null, level: 'unknown', note, source: null, checked: null })
const isKnown = ({ value }: CardFact): boolean => value !== null
const keyOf = ({ scope, value }: CardFact): string => JSON.stringify([scope, value])

/** 只列了一部分线路的，不算另一种说法 */
const isPartOf = ({ value: part }: CardFact, { value: whole }: CardFact): boolean => Array.isArray(part) && Array.isArray(whole) && part.length < whole.length && part.every((item) => whole.includes(item))

/** 换乘：推定的比查到的多列了几条线，两条都留着 */
const addsLines = (fact: CardFact, found: readonly CardFact[]): boolean => fact.field === 'transfers' && fact.level === 'inferred' && found.length > 0 && found.every((other) => isPartOf(other, fact))

/** 查到的只说了别的方向，这个方向只有推定 */
const isOtherWay = ({ scope, level }: CardFact, found: readonly CardFact[]): boolean => level === 'inferred' && scope !== null && !found.some((other) => other.scope === null || other.scope === scope)

/** 查到的压过推定的；同一说法只留最前面的一条；不同说法并列，不替人选 */
export function mergeFacts(field: StationField, lists: readonly (readonly CardFact[])[]): readonly CardFact[] {
  const own = lists.map((list) => list.filter((fact) => fact.field === field)), known = own.flat().filter(isKnown)
  const found = known.filter(({ level }) => level !== 'inferred'), kept = found.length > 0 ? [...found, ...known.filter((fact) => addsLines(fact, found) || isOtherWay(fact, found))] : known, seen = new Set<string>()
  const rows = kept.filter((fact) => { const key = keyOf(fact); return !kept.some((other) => (other.level === 'inferred') === (fact.level === 'inferred') && isPartOf(fact, other)) && !seen.has(key) && Boolean(seen.add(key)) })
  // 有的方向知道、有的不知道，不知道的那个方向也要写出来
  const gaps = own.flat().filter((fact) => !isKnown(fact) && fact.scope !== null && !rows.some(({ scope }) => scope === null || scope === fact.scope))
  if (rows.length + gaps.length > 0) return [...rows, ...gaps]
  return [own.flat().find((fact) => !isKnown(fact) && fact.note !== null) ?? unknownOf(field)]
}

export function createStationFacts({ whole = null, styles = null, written }: StationFactsOptions): StationFacts {
  const books = written.map((list) => new Map(list.map((station) => [station.id, station] as const)))
  const auto = whole && createAuto(whole.network, whole.doors, styles, whole.linked)
  const writtenOf = (id: string): WrittenStation[] => books.flatMap((book) => book.get(id) ?? [])
  const has = (id: string): boolean => auto?.has(id) === true || writtenOf(id).some(({ name }) => name !== null)
  const nameOf = (id: string): Name => {
    const name = writtenOf(id).find((own) => own.name)?.name ?? auto?.nameOf(id)
    if (!name) throw new Error(`没有车站 ${id}`)
    return name
  }
  return {
    has, nameOf: (id) => nameOf(id).zh,
    cardOf(id) {
      const own = writtenOf(id), name = nameOf(id), lists = [...own.map(({ facts }) => facts), ...(auto?.has(id) ? [auto.factsOf(id)] : [])]
      return {
        id, line: id.slice(0, id.indexOf('/')), name,
        nameEn: own.find(({ nameEn }) => nameEn)?.nameEn ?? auto?.nameEnOf(id) ?? { ...unknownOf('trivia'), field: 'nameEn' },
        lead: own.find(({ lead }) => lead)?.lead ?? null,
        facts: Object.fromEntries(STATION_FIELDS.map((field) => [field, mergeFacts(field, lists)])) as unknown as StationCard['facts'], // 键来自同一张表
      }
    },
  }
}

// ---- 由现有资料拼 ----

interface Auto { has(id: string): boolean; nameOf(id: string): Name | undefined; nameEnOf(id: string): CardFact; factsOf(id: string): CardFact[] }
type Say = Pick<CardFact, 'value' | 'level'> & { readonly source: CardSource | null; readonly checked: string | null; readonly note?: string | null; readonly scope?: string | null }

function createAuto(network: MetroNetwork, doors: DoorBook, styles: StationFactsOptions['styles'], linked?: LinkedStations): Auto {
  const stations = new Map(network.stations.map((station) => [station.id, station])), routes = createShanghaiRoutes(network)
  const cite = (key: string): Pick<Say, 'source' | 'checked'> => {
    const own = network.sources[key]
    // 地图快照的说明里带着整段查询，卡片上只要前半句
    return { source: own ? { title: own.title, publisher: null, url: own.url, caveat: own.caveat.replace(/；查询：.*$/s, ''), published: null } : null, checked: own?.accessed ?? null }
  }
  const say = (field: StationField, { note = null, scope = null, ...rest }: Say): CardFact => ({ field, note, scope, ...rest })
  const stopping = (id: string): MetroRoute[] => network.routes.filter(({ stops }) => stops.some(({ station }) => station === id))
  const amended = (id: string) => network.amendments.find(({ kind, line, name }) => kind === 'stop-added' && line === stations.get(id)?.line && name.zh === stations.get(id)?.name.zh)

  const citeLink = (key: string, page?: string): Pick<Say, 'source' | 'checked'> => {
    const cited = linked?.sourceOf(key)
    return { source: cited ? { title: cited.title, publisher: cited.publisher, url: page ?? cited.url, caveat: cited.scope, published: null } : null, checked: cited?.accessed ?? null }
  }

  /** 同一座站，能不能不出站就换，几份资料说法不一：各占一条，不替人选 */
  function disputed(id: string): CardFact[] {
    return (linked?.disputes ?? []).filter(({ stations: group }) => group.includes(id)).flatMap(({ stations: group, claims }) => {
      const others = [...new Set(group.flatMap((other) => stations.get(other)?.line ?? []))].filter((line) => line !== stations.get(id)?.line)
      return claims.map(({ by, source, note }) => say('transfers', { scope: by, value: others, level: 'public', note, ...citeLink(source) }))
    })
  }
  /** 站名不同、公开资料写明能换的。一条一条写，走法各不相同 */
  function otherNames(id: string): CardFact[] {
    return (linked?.interchanges ?? []).filter(({ stations: group }) => group.includes(id)).flatMap(({ stations: group, walk, spreadM, level, source, page, note }) => {
      const here = stations.get(id), alike = network.nameGroups.find((own) => own.near && own.stations.includes(id))?.stations ?? [id], far = group.flatMap((other) => (alike.includes(other) ? [] : stations.get(other) ?? [])).filter(({ line }) => line !== here?.line)
      if (far.length === 0) return []
      const names = [...new Set(far.map(({ name }) => name.zh))], how = walk === 'inside' ? '站内能走通' : walk === 'outside' ? '要出站走过去' : '站内能不能走通未知'
      return [say('transfers', { scope: `到${names.join('、')}`, value: [...new Set(far.map(({ line }) => line))], level, note: `${names.includes(here?.name.zh ?? '') ? '同名的另一座站' : '站名不同'}，相距约 ${Math.round(spreadM)} m，${how}。${note}`, ...citeLink(source, page) })]
    })
  }
  /** 查到的会压过推定的，所以两种都有时，同名的那条也写明说的是哪几座站 */
  function transfers(id: string): CardFact[] {
    const others = [...disputed(id), ...otherNames(id)], alike = sameName(id)
    return others.length === 0 ? [alike] : [...(isKnown(alike) ? [{ ...alike, scope: '同名站' }] : []), ...others]
  }
  function sameName(id: string): CardFact {
    const own = stations.get(id)?.line, near = network.nameGroups.find((group) => group.near && group.stations.includes(id))
    const others = [...new Set(near?.stations.flatMap((other) => { const line = stations.get(other)?.line; return line === undefined || line === own ? [] : [line] }))]
    if (!near || others.length === 0) return unknownOf('transfers', '附近没有同名的别线车站，也没有查到站名不同的换乘')
    return say('transfers', { value: others, level: 'inferred', ...cite(near.source), note: `同名且相距约 ${Math.round(near.spreadM)} m；站内能不能直接走通未知` })
  }
  return {
    has: (id) => stations.has(id), nameOf: (id) => stations.get(id)?.name,
    nameEnOf(id) {
      const station = stations.get(id), isPublic = station?.nameEnLevel === 'public'
      return { field: 'nameEn', scope: null, value: station?.name.en ?? null, level: isPublic ? 'public' : 'inferred', note: isPublic ? null : '地图没有写，按同类站名推定', ...cite(isPublic ? amended(id)?.source ?? 'osm-metro' : 'sh01-design') }
    },
    factsOf(id) {
      const station = stations.get(id), own = stopping(id)
      if (!station) return []
      return [
        say('lines', { value: [station.line], level: 'public', ...cite(amended(id)?.source ?? 'osm-metro') }), ...transfers(id),
        ...structuresOf(id, own, routes).map(({ structure, level, source, scope }) => structure === 'unknown' ? unknownOf('structure', '地图标签看不出来', scope) : say('structure', { value: structure, level, ...cite(source), scope, note: '按轨道的隧道、桥梁标签' })),
        ...doorFacts(id, own, stations, doors), platformFact(id), ...featureFacts(id, styles, doors),
      ]
    },
  }

  function structuresOf(id: string, own: readonly MetroRoute[], all: ShanghaiRoutes): { structure: Structure; level: Level; source: string; scope: string | null }[] {
    const found = own.map((info) => {
      const route = all.route(info.id), { m } = route.stop(id), span = route.structures.find(({ toM }) => m < toM) ?? route.structures.at(-1)
      // 没有隧道和桥梁标签的按惯例当地面，可能是漏标，见 README「推定」
      return { info, structure: span?.structure ?? 'unknown' as const, level: span?.structure === 'surface' ? 'inferred' as const : span?.level ?? 'unknown' as const, source: 'osm-metro' }
    })
    const isSame = found.every(({ structure }) => structure === found[0]?.structure)
    return (isSame ? found.slice(0, 1) : found).map(({ info, ...rest }) => ({ ...rest, scope: isSame ? null : towardOf(info, stations) }))
  }
}

type Stations = ReadonlyMap<string, { readonly name: Name }>
/** 两条支线终点相同时，再写上从哪里来 */
function towardOf({ loop, stops }: MetroRoute, stations: Stations): string {
  if (loop) return loop === 'inner' ? '内圈' : '外圈'
  const nameOf = (id: string | undefined) => (id === undefined ? '' : stations.get(id)?.name.zh ?? id)
  return `${nameOf(stops[0]?.station)} → ${nameOf(stops.at(-1)?.station)}`
}

interface DoorRow { readonly info: MetroRoute; /** 只有一种开法时为 null */ readonly service: string | null }
function doorRows(id: string, own: readonly MetroRoute[], { doorOf, servicesOf }: DoorBook): (DoorRow & { readonly side: DoorSide | null; readonly fact: ReturnType<DoorBook['doorOf']> })[] {
  return own.flatMap((info) => {
    const services: readonly { readonly id: ServiceId; readonly name: string }[] = servicesOf(info.id).filter(({ stops }) => stops.includes(id)), list = services.length > 0 ? services : [{ id: 'all' as const, name: '' }]
    return list.map((service) => { const fact = doorOf(info.id, id, service.id); return { info, service: list.length === 1 ? null : service.name, side: fact.side, fact } })
  })
}
function doorFacts(id: string, own: readonly MetroRoute[], stations: Stations, doors: DoorBook): CardFact[] {
  const rows = doorRows(id, own, doors), isSame = rows.every(({ side, fact }) => side === rows[0]?.side && fact.claims === rows[0]?.fact.claims)
  return (isSame ? rows.slice(0, 1) : rows).map(({ info, service, side, fact }) => {
    const source = fact.source === null ? null : doors.doorSourceOf(fact.source), scope = isSame ? null : `${towardOf(info, stations)}${service === null ? '' : `，${service}`}`
    if (side === null || !source) return unknownOf('doorSide', fact.note ?? DOOR_DOUBTS[fact.why ?? 'absent'], scope)
    const [, seen] = /^(\S+) 访问$/.exec(source.date) ?? []
    return {
      field: 'doorSide' as const, scope, value: side, level: fact.level, note: (fact.note ?? (isSame && rows.length > 1 ? '按行车方向，各个方向都一样' : '按行车方向')) + (fact.also ? `；另有 ${fact.also.length} 份资料也这样写` : ''),
      source: { title: source.title, publisher: source.publisher, url: source.url, caveat: source.scope, published: seen ? null : source.date }, checked: seen ?? source.accessed ?? DOORS_CHECKED,
    }
  })
}

function platformFact(id: string): CardFact {
  const { form, ...rest } = formOf(id)
  return { field: 'platformType', scope: null, ...rest, value: form === 'unknown' ? null : form }
}

function featureFacts(id: string, styles: StationFactsOptions['styles'], { stationFormOf, doorSourceOf }: DoorBook): CardFact[] {
  const form = stationFormOf(id), style = styles?.factOf(id), out: CardFact[] = []
  if (form?.note !== undefined) {
    const source = doorSourceOf(form.source)
    out.push({ field: 'feature', scope: null, value: form.note, level: 'public', note: null, source: { title: source.title, publisher: source.publisher, url: source.url, caveat: source.scope, published: source.date }, checked: source.accessed ?? DOORS_CHECKED })
  }
  if (styles && style) {
    const { basis, limit, source } = style
    // 造型都是自己画的。出处公开，画成这样是推定
    out.push({ field: 'feature', scope: null, value: basis, level: 'inferred', note: limit, source: { title: source.title, publisher: source.publisher, url: source.url, caveat: source.scope, published: source.date }, checked: styles.checked })
  }
  return out
}
