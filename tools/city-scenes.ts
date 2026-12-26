// 用法：node --import tsx tools/city-scenes.ts <城市>
// 给上海以外的城市推一份沿途街景：每两站之间照离市中心多远、是不是露天挑一种示意街道。没有逐段查过，全部是推定。不联网。
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { CityEntry } from '../src/line/city-entry.ts'
import type { CityNetwork } from '../src/line/city-pack.ts'
import { createShanghaiRoutes, type RouteGeometry } from '../src/line/shanghai-route.ts'
import { pairKey, type SceneRow } from '../src/line/street-scenes.ts'
import { cityUrl } from './city-network.ts'
import { readCity } from './city-packs.ts'

/** 离市中心多远以内算市区、近郊 */
const INNER_M = 9000, SUBURB_M = 18_000
const STEP_M = 25
const BASIS: Readonly<Record<string, string>> = {
  centre: '离市中心近，按楼密、车多来摆', avenue: '高架轨道两边，按住宅和沿街店面来摆', estate: '离市中心不远，按成排的住宅来摆', town: '离市中心远，按楼高、间距大的新城来摆',
}
interface Row extends SceneRow { readonly facts: readonly string[]; readonly source: string; readonly basis: string }
interface Stretch { readonly kind: string; readonly awayKm: number; readonly isOpen: boolean; readonly isUnder: boolean }

export function scenesText(city: string, { centre }: Pick<CityEntry, 'centre'>): string {
  const network = readCity(city, 'network') as CityNetwork, routes = createShanghaiRoutes(network as never) // 只用轨道和停靠点
  const shanghai = JSON.parse(readFileSync(new URL('../data/shanghai/street-scenes.json', import.meta.url), 'utf8')) as { street: object; kinds: Record<string, object> }

  function stretch(route: RouteGeometry, fromM: number, toM: number): Stretch {
    const spots = Array.from({ length: Math.ceil((toM - fromM) / STEP_M) + 1 }, (_, i) => route.poseAt(Math.min(toM, fromM + i * STEP_M)))
    const awayM = spots.reduce((sum, { x, z }) => sum + Math.hypot(x - centre.x, z - centre.z), 0) / spots.length
    const isUnder = spots.some(({ structure }) => structure === 'underground'), isOpen = spots.some(({ structure }) => structure === 'elevated')
    return { kind: awayM < INNER_M ? 'centre' : awayM > SUBURB_M ? 'town' : isOpen ? 'avenue' : 'estate', awayKm: awayM / 1000, isOpen, isUnder }
  }
  const lines = Object.fromEntries(network.lines.map(({ id: line }) => {
    const rows: Row[] = [], seen = new Set<string>(), short = (station: string) => (station.startsWith(`${line}/`) ? station.slice(line.length + 1) : station)
    for (const { id, loop, stops: called } of network.routes.filter((own) => own.line === line && own.loop !== 'outer')) {
      // 环线最后一站还要接回第一站
      const [first] = called, stops = loop && first ? [...called, { ...first, m: routes.route(id).lengthM }] : called
      let run: { from: string; to: string; parts: Stretch[] } | null = null
      const flush = (): void => {
        const [lead] = run?.parts ?? []
        if (!run || !lead) return
        const km = run.parts.reduce((sum, { awayKm }) => sum + awayKm, 0) / run.parts.length
        rows.push({ from: short(run.from), to: short(run.to), kind: lead.kind, facts: [...(run.parts.some(({ isUnder }) => isUnder) ? ['underground'] : []), ...(run.parts.some(({ isOpen }) => isOpen) ? ['elevated'] : [])], source: 'network', basis: `离市中心平均约 ${Math.round(km)} 公里，按远近推的，没有逐段查` })
        run = null
      }
      stops.forEach(({ station, m }, i) => {
        const next = stops[i + 1]
        if (!next || seen.has(pairKey(station, next.station))) { flush(); return }
        seen.add(pairKey(station, next.station))
        const part = stretch(routes.route(id), m, next.m)
        // 整圈一种画法的环线，接回起点那段另写一行：两头同名的一段认不出是哪段
        if (run && (run.parts[0]?.kind !== part.kind || run.from === next.station)) flush()
        run = run ? { ...run, to: next.station, parts: [...run.parts, part] } : { from: station, to: next.station, parts: [part] }
      })
      flush()
    }
    return [line, rows]
  }))
  const used = new Set(Object.values(lines).flat().map(({ kind }) => kind))
  const kinds = Object.fromEntries(Object.entries(shanghai.kinds).filter(([id]) => used.has(id)).map(([id, kind]) => [id, { ...kind, basis: BASIS[id] }]))
  const head = {
    schema: 'itrain.city-streets/1', version: network.version,
    note: '沿途街景按哪一段画成什么样，由 tools/city-scenes.ts 推出，全部是示意，没有逐段查过。有真实街道资料的地方画真实街道，这里的只补没有的地方。段落按相邻两站登记，上下行共用。',
    sources: { network: { title: '本城线网包：站序、分层、位置', url: `data/${city}/network.json`, accessed: '2026-12-25', licence: network.license, level: 'inferred' }, project: { title: '本项目的示意约定，和上海同一套', url: 'data/shanghai/street-scenes.md', accessed: '2026-12-25', licence: '本项目整理', level: 'inferred' } },
    street: shanghai.street,
  }
  const blocks = (own: Readonly<Record<string, unknown>>) => Object.entries(own).map(([id, value]) => `    ${JSON.stringify(id)}: ${Array.isArray(value) ? `[\n${value.map((row) => `      ${JSON.stringify(row)}`).join(',\n')}\n    ]` : JSON.stringify(value)}`).join(',\n')
  return `{\n${Object.entries(head).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n')},\n  "kinds": {\n${blocks(kinds)}\n  },\n  "lines": {\n${blocks(lines)}\n  }\n}\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [city] = process.argv.slice(2)
  if (!city) throw new Error('要给城市名')
  const entry = Object.values(await import(`../src/line/cities/${city}.ts`) as Record<string, unknown>).find((own): own is CityEntry => typeof own === 'object') // 每个入口只有一个对象
  if (!entry) throw new Error(`${city} 没有入口`)
  const text = scenesText(city, entry)
  writeFileSync(cityUrl(city, 'street-scenes.json'), text)
  console.log(`street-scenes.json ${Buffer.byteLength(text)} 字节`)
}
