// 校验 data/ 下全部线路包和车辆包，打印验收要看的数值。任一不通过就抛错，以非零码退出。
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { deviation, MAX_DEVIATION_M } from '../src/line/fit.ts'
import { openLine, type AddedLine } from '../src/line/added-lines.ts'
import { resetCity } from '../src/line/city-facts.ts'
import { loadLine, loadVehicle } from '../src/line/load.ts'
import { doorOf, doorSourceOf, stationFormOf } from '../src/line/metro-doors.ts'
import { servicesOf } from '../src/line/metro-fleet.ts'
import type { StationPack } from '../src/line/schema.ts'
import type { MetroNetwork, ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { allCardProblems, stationProblems } from '../src/line/station-facts-check.ts'
import { unpackResearch } from '../src/line/station-facts-load.ts'
import { createStationFacts, writtenStations } from '../src/line/station-facts.ts'
import { createStationStyles } from '../src/line/station-styles.ts'
import { codeDrops } from '../src/line/validate.ts'
import { splitGroups, transferProblems, type TransferFile } from '../src/line/metro-transfers.ts'
import { markProblems } from '../src/line/stop-marks.ts'
import { checkCity, isCityPack } from './city-packs.ts'
import { riseText } from './city-rise.ts'
import { GAPS_URL, gapsOf, gapsText, measureGaps } from './gate-gaps.ts'
import { formatResearch, packResearch, readResearch, researchStations, RESEARCH_FILE } from './station-research.ts'
import { buildMarks, MARKS_URL, marksText } from './stop-marks.ts'
import { checkStreets } from './street-check.ts'
import { citySourcesFile, formatSources, readCityPacks, readPacks, sourceCities, sourceListOf, SOURCES_FILE } from './station-sources.ts'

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
for (const city of readdirSync(new URL('../data/', import.meta.url))) {
  const config = new URL(`../data/${city}/streets/source.json`, import.meta.url)
  if (existsSync(config)) console.log(await checkStreets(fileURLToPath(config)))
}
for (const city of readdirSync(new URL('../data/', import.meta.url)).filter(isCityPack)) console.log(await checkCity(city))
const shanghaiLinks = JSON.parse(readFileSync(new URL('../data/shanghai/metro-transfers.json', import.meta.url), 'utf8')) as TransferFile, shanghaiNetwork = JSON.parse(readFileSync(new URL('../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const linkGaps = transferProblems(shanghaiLinks, splitGroups(shanghaiNetwork, shanghaiLinks.splits ?? []))
if (linkGaps.length > 0) throw new Error(`上海的换乘不合格：\n${linkGaps.join('\n')}`)
const marks = readFileSync(MARKS_URL, 'utf8'), markGaps = markProblems(JSON.parse(marks), (JSON.parse(readFileSync(new URL('../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork).routes)
if (markGaps.length > 0) throw new Error(`上海的停车点不合格：\n${markGaps.join('\n')}`)
if (marks !== marksText(buildMarks().pack)) throw new Error('shanghai/stop-marks.json 与重算结果不同，请运行 node --import tsx tools/stop-marks-build.ts')
if (readFileSync(GAPS_URL, 'utf8') !== gapsText(gapsOf(await measureGaps()))) throw new Error('shanghai/gate-gaps.json 与重算结果不同，请运行 node --import tsx tools/gate-gaps.ts')
if (readFileSync(new URL('../data/shanghai/track-rise.json', import.meta.url), 'utf8') !== riseText('shanghai')) throw new Error('shanghai/track-rise.json 与重算结果不同，请运行 node --import tsx tools/city-rise.ts shanghai')
// 这份工具一引入就会重写文件，所以另起一个进程，用它自己的 --check 重算比对，约 5 秒
for (const name of ['maglev', 'airport']) execFileSync(process.execPath, ['--import', 'tsx', fileURLToPath(new URL(`./${name}.ts`, import.meta.url)), '--check'], { stdio: ['ignore', 'ignore', 'inherit'] })
// 上海和另外三城的桥墩整份重算比对，约半分钟
execFileSync(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./piers.ts', import.meta.url)), '--check'], { stdio: ['ignore', 'ignore', 'inherit'] })
execFileSync(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./road-decks.ts', import.meta.url)), '--check'], { stdio: ['ignore', 'ignore', 'inherit'] })
console.log('数据包全部通过')

/** 车站卡：写好的、逐站查来的都要有来源，全部车站都拼得出卡片，来源总表是最新的 */
function checkStations(): void {
  const stations = new URL('../data/stations/', import.meta.url), shanghai = new URL('../data/shanghai/', import.meta.url)
  // 后加的线照页面上的办法并进来，它们的站也要拼得出卡片；查完就放掉，后面几样仍查原来的线网
  const network = ['maglev', 'airport'].reduce<MetroNetwork>((all, name) => openLine(all, read(`${name}.json`, shanghai) as AddedLine), read('network.json', shanghai) as ShanghaiNetwork), styles = read('metro-stations.json', shanghai), known = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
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
  for (const city of sourceCities()) if (!existsSync(citySourcesFile(city)) || readFileSync(citySourcesFile(city), 'utf8') !== formatSources(sourceListOf(readCityPacks(city), city))) throw new Error(`${city} 的来源总表过期，运行 node --import tsx tools/station-sources.ts`)
  resetCity()
  console.log(`车站卡：${all.length} 站，写好 ${packs.length} 份，逐站查来 ${Object.keys(slim.stations).length} 站，来源 ${list.sources.length} 份`)
}
