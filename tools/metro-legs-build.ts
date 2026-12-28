import { readFileSync, writeFileSync } from 'node:fs'
import { idealRunS, plannedRunS } from '../src/core/metro-score.ts'
import { openLine, type AddedLine } from '../src/line/added-lines.ts'
import { planTrip } from '../src/line/metro-drive.ts'
import { easesHere } from '../src/line/metro-dwell.ts'
import { fleetOf, rulesOf } from '../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../src/line/metro-limits.ts'
import { drillRides } from '../src/line/metro-practice.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'

// 专项练习里每条线练的那一段：到哪站、多少公里、参考时分。停车点、中线、限速、首页短程变了就重出。

const FILE = new URL('../data/shanghai/metro-legs.json', import.meta.url)
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
// 磁浮和市域机场线各另有一份资料，照页面上的办法并进来
const network = openLine(openLine(read('network') as ShanghaiNetwork, read('maglev') as AddedLine), read('airport') as AddedLine), routes = createShanghaiRoutes(network)
const nameOf = (station: string | undefined): string => { const own = network.stations.find(({ id }) => id === station); if (!own) throw new Error(`没有车站 ${station ?? ''}`); return own.name.zh }

const text = readFileSync(FILE, 'utf8'), rows = drillRides().map((ride) => {
  const route = routes.route(ride.route), plan = planTrip(route, ride.from), [fromM = 0, toM = 0] = plan.stopsM, rules = rulesOf(fleetOf(ride.route))
  const runS = plannedRunS(idealRunS(fromM, toM, { limits: tripLimits(limitsOf(ride.route), plan, route.loop), lengthM: fleetOf(ride.route).lengthM }, rules), easesHere().eased, rules)
  return `    ${JSON.stringify(ride.line)}: [${JSON.stringify(nameOf(plan.stations[1]))}, ${Number(((toM - fromM) / 1000).toFixed(1))}, ${runS}]`
}), start = text.indexOf('  "of": {')
if (start < 0) throw new Error('metro-legs.json 没有 of 一节')
writeFileSync(FILE, `${text.slice(0, start)}  "of": {\n${rows.join(',\n')}\n  }\n}\n`)
console.log(`metro-legs.json ${rows.length} 条线`)
