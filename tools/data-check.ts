// 校验 data/ 下全部线路包和车辆包，打印验收要看的数值。任一不通过就抛错，以非零码退出。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { deviation, MAX_DEVIATION_M } from '../src/line/fit.ts'
import { loadLine, loadVehicle } from '../src/line/load.ts'
import { doorOf, doorSourceOf, stationFormOf } from '../src/line/metro-doors.ts'
import { servicesOf } from '../src/line/metro-fleet.ts'
import type { StationPack } from '../src/line/schema.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { allCardProblems, stationProblems } from '../src/line/station-facts-check.ts'
import { unpackResearch } from '../src/line/station-facts-load.ts'
import { createStationFacts, writtenStations } from '../src/line/station-facts.ts'
import { createStationStyles } from '../src/line/station-styles.ts'
import { codeDrops } from '../src/line/validate.ts'
import { formatResearch, packResearch, readResearch, researchStations, RESEARCH_FILE } from './station-research.ts'
import { formatSources, readPacks, sourceListOf, SOURCES_FILE } from './station-sources.ts'

const lines = new URL('../data/lines/', import.meta.url)
const vehicles = new URL('../data/vehicles/', import.meta.url)
const read = (name: string, dir: URL) => JSON.parse(readFileSync(new URL(name, dir), 'utf8'))

function countLevels(data: object): string {
  const counts: Record<string, number> = {}
  JSON.stringify(data, (key, value) => {
    if (key === 'level') counts[value] = (counts[value] ?? 0) + 1
    return value
  })
  return JSON.stringify(counts)
}

const lineNames = readdirSync(lines).filter((name) => existsSync(new URL(`${name}/line.json`, lines)))
const vehicleNames = readdirSync(vehicles).filter((name) => name.endsWith('.json') && !name.endsWith('.seed.json'))
if (lineNames.length === 0 || vehicleNames.length === 0) throw new Error('没有找到线路包或车辆包，先运行 data:build')

for (const name of lineNames) {
  const line = await loadLine(read(`${name}/line.json`, lines))
  const path = line.samples.map(([x, y, heading, curvaturePerKm]) => ({ x, y, heading, curvature: curvaturePerKm / 1000 }))
  const { maxM, atM, rmsM } = deviation(read(`${name}/${line.alignment.seed}`, lines).polyline, path, line.alignment.fromM)
  console.log(`线路 ${line.id}：${line.grade}，等级 ${countLevels(line)}，采样 ${line.samples.length}，哈希 ${line.hash}`)
  console.log(`  最大横向偏差 ${maxM.toFixed(3)} m（里程 ${atM}），均方根 ${rmsM.toFixed(3)} m，上限 ${MAX_DEVIATION_M} m`)
  line.stations.forEach((station, i) => {
    const next = line.stations[i + 1]
    if (next) console.log(`  停车点 ${station.name.zh} → ${next.name.zh}：${(next.stopM.value - station.stopM.value).toFixed(2)} m`)
  })
  for (const curve of line.curves) console.log(`  弯道 ${curve.id}：${curve.fromM}–${curve.toM}，半径 ${curve.radiusM} m，转角 ${curve.turnDeg}°`)
  for (const { atM: dropM, fromKmh, toKmh, needM, haveM, limit } of codeDrops(line)) {
    console.log(`  里程 ${dropM} 降码 ${fromKmh}→${toKmh}：需 ${needM.toFixed(1)} m，到${limit}有 ${haveM.toFixed(1)} m，余 ${(haveM - needM).toFixed(1)} m`)
  }
  if (maxM > MAX_DEVIATION_M) throw new Error('横向偏差超出上限')
}
for (const name of vehicleNames) {
  const vehicle = await loadVehicle(read(name, vehicles))
  console.log(`车辆 ${vehicle.id}：等级 ${countLevels(vehicle)}，哈希 ${vehicle.hash}`)
}
checkStations()
console.log('数据包全部通过')

/** 车站卡：写好的、逐站查来的都要有来源，全部车站都拼得出卡片，来源总表是最新的 */
function checkStations(): void {
  const stations = new URL('../data/stations/', import.meta.url), shanghai = new URL('../data/shanghai/', import.meta.url)
  const network = read('network.json', shanghai) as ShanghaiNetwork, styles = read('metro-stations.json', shanghai), known = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  const packs = readdirSync(stations).filter((name) => name.endsWith('.json') && name !== 'sources.json' && name !== 'research.json').map((name) => ({ name, data: read(name, stations) as unknown }))
  const found = readResearch(), slim = packResearch(found)
  const problems = [
    ...packs.flatMap(({ name, data }) => stationProblems(data, known).map((words) => `${name}：${words}`)),
    ...found.flatMap(({ name, data }) => researchStations(data).problems.map((words) => `${name}：${words}`)),
    ...Object.keys(slim.stations).filter((id) => !known.has(id)).map((id) => `逐站资料：没有车站 ${id}`),
  ]
  if (problems.length > 0) throw new Error(`车站资料不合格：\n${problems.join('\n')}`)
  const facts = createStationFacts({ whole: { network, doors: { doorOf, doorSourceOf, stationFormOf, servicesOf } }, styles: { factOf: createStationStyles(styles).factOf, checked: styles.accessed }, written: [...packs.map(({ data }) => writtenStations(data as StationPack)), unpackResearch(slim)] })
  const all = network.lines.flatMap((line) => line.stations), bad = allCardProblems(facts, all)
  if (bad.length > 0) throw new Error(`车站卡不合格：\n${bad.join('\n')}`)
  if (!existsSync(RESEARCH_FILE) || readFileSync(RESEARCH_FILE, 'utf8') !== formatResearch(slim)) throw new Error('逐站资料的精简版过期，运行 node --import tsx tools/station-research.ts')
  const list = sourceListOf(readPacks())
  if (!existsSync(SOURCES_FILE) || readFileSync(SOURCES_FILE, 'utf8') !== formatSources(list)) throw new Error('来源总表过期，运行 node --import tsx tools/station-sources.ts')
  console.log(`车站卡：${all.length} 站，写好 ${packs.length} 份，逐站查来 ${Object.keys(slim.stations).length} 站，来源 ${list.sources.length} 份`)
}
