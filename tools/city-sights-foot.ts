// 用法：OSM_CACHE=<目录> DEM_CACHE=<目录> node --import tsx tools/city-sights-foot.ts <城市>
// 游戏的地是平的，山要画的是高出山脚多少，不是海拔。由本机的 Copernicus GLO-90 高程和 OpenStreetMap 测高点推每座山的山脚海拔，
// 写进 data/<城市>/source/hill-feet.json。原件不入库，city-sights.ts 只读这份结果。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { readFacts } from './city-sights.ts'
import type { Fact, HillFoot } from './city-sights-schema.ts'
import { readPbf } from './street-pbf.ts'

interface Geo { readonly lat: number; readonly lon: number }
export interface Survey extends Geo { readonly osm: string; readonly m: number }
export interface Grid90 { readonly wide: number; readonly high: number; readonly heights: Float32Array }

/** 高程量的是地表面，树和楼会抬高，所以山脚取一圈里偏低的一成，不取单点 */
const LOW_SHARE = 0.1
/** 山坡按 1:4 取，山脚在海拔的四倍远处；在那前后各两成的一圈里取数 */
const RUN = 4, BAND = [0.8, 0.9, 1, 1.1, 1.2] as const, BEARINGS = 72
/** 测高点和高程数据差过这么多就列出来 */
export const APART_M = 15
const EAST_M = 111_320, NORTH_M = 110_900

/** TIFF 的浮点差分：每行先把四个字节分开存，再逐字节存差 */
export function undoFloatPredictor(row: Uint8Array, wide: number): Float32Array {
  const bytes = Uint8Array.from(row)
  for (let i = 1; i < bytes.length; i++) bytes[i] = ((bytes[i] ?? 0) + (bytes[i - 1] ?? 0)) & 255
  const view = new DataView(new ArrayBuffer(4))
  return Float32Array.from({ length: wide }, (_, x) => { for (let k = 0; k < 4; k++) view.setUint8(k, bytes[k * wide + x] ?? 0); return view.getFloat32(0) })
}

/** 只认这批文件的写法：小端、分块、DEFLATE、浮点差分。别的写法直接报错，不猜 */
export function readGrid(file: Buffer): Grid90 {
  if (file.toString('latin1', 0, 2) !== 'II' || file.readUInt16LE(2) !== 42) throw new Error('不是小端 TIFF')
  const at = file.readUInt32LE(4), tags = new Map<number, number[]>()
  for (let i = 0; i < file.readUInt16LE(at); i++) {
    const entry = at + 2 + i * 12, kind = file.readUInt16LE(entry + 2), count = file.readUInt32LE(entry + 4), size = kind === 3 ? 2 : kind === 4 ? 4 : 0
    if (size === 0) continue
    const start = size * count > 4 ? file.readUInt32LE(entry + 8) : entry + 8
    tags.set(file.readUInt16LE(entry), Array.from({ length: count }, (_, k) => (size === 2 ? file.readUInt16LE(start + k * 2) : file.readUInt32LE(start + k * 4))))
  }
  const one = (tag: number) => tags.get(tag)?.[0] ?? 0, wide = one(256), high = one(257), tileWide = one(322), tileHigh = one(323)
  if (one(258) !== 32 || one(339) !== 3 || one(317) !== 3 || ![8, 32946].includes(one(259)) || tileWide === 0) throw new Error('这份 TIFF 的写法没见过')
  const heights = new Float32Array(wide * high), across = Math.ceil(wide / tileWide)
  ;(tags.get(324) ?? []).forEach((offset, i) => {
    const raw = inflateSync(file.subarray(offset, offset + (tags.get(325)?.[i] ?? 0))), left = (i % across) * tileWide, top = Math.floor(i / across) * tileHigh
    for (let y = 0; y < tileHigh && top + y < high; y++) heights.set(undoFloatPredictor(raw.subarray(y * tileWide * 4, (y + 1) * tileWide * 4), tileWide).subarray(0, wide - left), (top + y) * wide + left)
  })
  return { wide, high, heights }
}

/** 一度一块，左上角那格的中心在西北角上 */
function heightsFrom(cache: string): (geo: Geo) => number {
  const grids = new Map<string, Grid90>()
  return ({ lat, lon }) => {
    const key = `N${Math.floor(lat)}_00_E${String(Math.floor(lon)).padStart(3, '0')}`, path = join(cache, 'glo-90', `${key}.tif`)
    if (!grids.has(key)) { if (!existsSync(path)) throw new Error(`没有 ${key} 这一块高程`); grids.set(key, readGrid(readFileSync(path))) }
    const { wide, high, heights } = grids.get(key) ?? { wide: 1, high: 1, heights: new Float32Array(1) }
    const x = Math.min(wide - 1, Math.round((lon - Math.floor(lon)) * wide)), y = Math.min(high - 1, Math.round((Math.floor(lat) + 1 - lat) * high))
    return heights[y * wide + x] ?? 0
  }
}

/** 山脚海拔：一圈里偏低的数。圈上有测高点、那里又确实是低处的，以最低的测高点为准；半山腰的步道标高不算山脚 */
export function footOf(top: Geo & { readonly m: number }, heightAt: (geo: Geo) => number, surveys: readonly Survey[]): Omit<HillFoot, 'id'> {
  const ringM = top.m * RUN, east = EAST_M * Math.cos(top.lat * Math.PI / 180)
  const heights = BAND.flatMap((share) => Array.from({ length: BEARINGS }, (_, i) => { const turn = i * 2 * Math.PI / BEARINGS; return heightAt({ lat: top.lat + Math.cos(turn) * ringM * share / NORTH_M, lon: top.lon + Math.sin(turn) * ringM * share / east }) })).sort((a, b) => a - b)
  const gridM = Math.max(0, Math.round(heights[Math.floor(heights.length * LOW_SHARE)] ?? 0)), awayM = (own: Geo) => Math.hypot((own.lat - top.lat) * NORTH_M, (own.lon - top.lon) * east)
  const marks = surveys.map((own) => ({ osm: own.osm, m: own.m, gridM: Math.round(heightAt(own)), awayM: Math.round(awayM(own)) })).filter(({ awayM: m }) => m >= ringM * BAND[0] && m <= ringM * (BAND.at(-1) ?? 1)).sort((a, b) => a.m - b.m)
  const survey = marks.find((own) => own.gridM <= gridM + APART_M)
  const footM: Fact = survey
    ? { value: survey.m, level: 'inferred', why: `取山脚一圈里最低的测高点 ${survey.osm}，离山顶 ${survey.awayM} m`, other: [{ value: gridM, source: 'dem', note: '一圈里偏低的一成' }] }
    : { value: gridM, level: 'inferred', source: 'dem', why: `按 Copernicus 90 m 高程，取离山顶约 ${Math.round(ringM)} m 一圈里偏低的一成` }
  return { footM, gridM, ...(survey ? { survey } : {}), apart: marks.filter((own) => Math.abs(own.m - own.gridM) > APART_M) }
}

export function buildFeet(city: string, osmCache: string, demCache: string): HillFoot[] {
  const facts = readFacts(join(import.meta.dirname, '../data', city)), [w, s, e, n] = facts.box, heightAt = heightsFrom(demCache)
  const { nodes } = readPbf(join(osmCache, facts.extract), { node: (tags) => tags['ele'] !== undefined, way: () => false, relation: () => false }, { south: s, west: w, north: n, east: e })
  const marks = nodes.map(({ id, lat, lon, tags }) => ({ osm: `node/${id}`, lat, lon, m: Number(tags['ele']), isTop: ['peak', 'saddle'].includes(tags['natural'] ?? '') })).filter(({ m }) => Number.isFinite(m)), surveys = marks.filter(({ isTop }) => !isTop)
  return facts.hills.map(({ id, osm, topM }) => {
    const top = marks.find((own) => own.osm === osm), m = topM?.value ?? top?.m
    if (!top || m === undefined) throw new Error(`${id} 没有高程`)
    return { id, ...footOf({ lat: top.lat, lon: top.lon, m }, heightAt, surveys) }
  })
}
export const feetText = (feet: readonly HillFoot[]): string => `[\n${feet.map((own) => JSON.stringify(own)).join(',\n')}\n]\n`

if (process.argv[1] === import.meta.filename) {
  const city = process.argv[2] ?? '', osmCache = process.env['OSM_CACHE'], demCache = process.env['DEM_CACHE']
  if (!osmCache || !demCache) throw new Error('要设 OSM_CACHE 和 DEM_CACHE，原件不在仓库里')
  const feet = buildFeet(city, osmCache, demCache)
  writeFileSync(join(import.meta.dirname, '../data', city, 'source/hill-feet.json'), feetText(feet))
  for (const { id, footM, gridM, survey, apart } of feet) console.log(id, footM.value, gridM, survey ? `用测高点 ${survey.osm}` : '', apart.map((own) => `${own.osm} ${own.m}/${own.gridM}`).join(' '))
}
