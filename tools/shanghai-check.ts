// 用法：node --import tsx tools/shanghai-check.ts [--report]
// 由事实子集重建并与仓库文件逐字节比对，再做结构校验。--report 另外逐线打印诊断和覆盖率。
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { validateCity, validateCorridor, validateNetwork } from '../src/line/shanghai-validate.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import { buildPacks, packUrl, type Packs } from './shanghai-packs.ts'

const packs = await buildPacks()
for (const [name, text] of Object.entries(packs.texts)) {
  const onDisk = readFileSync(packUrl(name), 'utf8')
  if (onDisk !== text) throw new Error(`${name}.json 与重建结果不同，请运行 shanghai-build.ts`)
  console.log(`${name}.json：${Buffer.byteLength(text)} 字节，gzip ${gzipSync(text).length} 字节`)
}
const parsed = (name: string): unknown => JSON.parse(readFileSync(packUrl(name), 'utf8'))
const problems = [...validateNetwork(parsed('network')), ...validateCity(parsed('city')), ...validateCorridor(parsed('corridor'))]
if (problems.length > 0) throw new Error(problems.map((p) => `[${p.rule}] ${p.path}：${p.message}`).join('\n'))
console.log('重建逐字节一致，结构校验通过')
if (process.argv.includes('--report')) report(packs)

function report({ network, city, corridor }: Packs): void {
  const routes = createShanghaiRoutes({ ...network, hash: undefined }), nameOf = new Map(network.stations.map((s) => [s.id, s.name.zh]))
  for (const line of [...network.lines, ...network.separateLines]) {
    console.log(`\n## ${line.name.zh}（${line.stations.length} 站）`)
    for (const id of line.routes) {
      const { info, structures, lengthM } = routes.route(id), c = info.checks
      const share = (kind: string) => (structures.filter((s) => s.structure === kind).reduce((sum, s) => sum + s.toM - s.fromM, 0) / lengthM * 100).toFixed(1)
      console.log(`${id}（关系 ${info.relation}）：${info.stops.length} 站，${(lengthM / 1000).toFixed(3)} km；站距 ${c.spacingMinM}–${c.spacingMaxM} m；最长直段 ${c.longestSegmentM} m；最大折角 ${c.sharpestTurnDeg}°；对向站位差 ${c.oppositeStopMaxM} m；地下 ${share('underground')}% 高架 ${share('elevated')}% 地面(推定) ${share('surface')}% 未知 ${share('unknown')}%`)
      console.log(`  ${info.stops.map((s) => nameOf.get(s.station)).join(' → ')}${info.loop ? '（闭合）' : ''}`)
    }
    for (const f of network.findings.filter((f) => f.line === line.id)) console.log(`  待看 [${f.kind}] ${f.note}`)
  }
  console.log('\n## 停靠站更正')
  for (const a of network.amendments) {
    console.log(`${a.id}（${a.line} 号线${a.name.zh}）：${a.note}\n  依据 ${[a.source, ...a.evidence].map((id) => `${id} ${network.sources[id]?.url}`).join('；')}\n  撤回条件：${a.undoWhen}`)
    for (const r of a.routes) {
      const offsetM = network.routes.find((x) => x.id === r.route)?.stops.find((s) => s.m === r.m)?.placed?.offsetM
      console.log(`  ${r.route}：里程 ${r.m} m${offsetM === undefined ? '' : `（推定，站中心离轨道 ${offsetM} m）`}，在 ${r.neighbours.map((id) => nameOf.get(id)).join('、')} 之间；${r.stopsBefore} → ${r.stopsAfter} 站；站距 ${r.spacingBeforeM.join(' + ')} → ${r.spacingAfterM.join(' + ')} m`)
    }
  }
  console.log('\n## 更正'); for (const c of network.corrections) console.log(`${c.node} ${c.raw} → ${c.used}：${c.evidence}`)
  console.log('\n## 单列服务'); for (const s of network.otherServices) console.log(`关系 ${s.relation} ${s.name}：${s.stops.length} 站，${s.note}`)
  console.log('\n## 同名站'); for (const g of network.nameGroups) console.log(`${g.name}：${g.stations.join('、')}，相距 ${g.spreadM} m${g.near ? '' : '，按异站'}`)
  const { sampleLink } = network
  console.log(`\n## 三站样板\n${sampleLink.pairs.length} 对里程；横向最多 ${sampleLink.maxLateralM} m，沿线错位最多 ${sampleLink.maxAlongM} m`)
  console.log(`\n## 城市\n江河 ${city.rivers.length}，海岸 ${city.coast.length} 段（闭合 ${city.coast.filter((c) => c.closed).length}），快速路 ${city.expressways.length} 段，公园 ${city.parks.length}，地标 ${city.landmarks.length}（无位置 ${city.landmarks.filter((l) => !l.at).length}）`)
  const { rows, kinds, typicalLevels } = corridor.buildings
  console.log(`沿线：道路 ${corridor.roads.length} 段，公园 ${corridor.parks.length}，水面 ${corridor.water.length}，建筑 ${rows.length}（有层数 ${rows.filter((r) => r[6] !== null).length}，有高度 ${rows.filter((r) => r[7] !== null).length}）；典型层数 ${kinds.map((k, i) => `${k}=${typicalLevels[i]}`).join(' ')}`)
  for (const c of [...city.coverage, ...corridor.coverage]) console.log(`覆盖 [${c.status}] ${c.what}：${c.note}`)
}
