import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createRiverBridge } from '../../src/line/river-bridge.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createRoutePath, type ExteriorPath } from '../../src/world/exterior.ts'
import { createRideLight, lightsAlong, trussShade, type RideLight } from '../../src/world/ride-light.ts'
import { readRise } from '../../tools/city-rise.ts'

// 整条线一段段扫：日光和送进着色器的每个量都得是有限的数。有一个不是，后期处理就会把整张画面弄黑。

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), bridge = createRiverBridge(routes) ?? assert.fail('没有桥'), heights = createTrackHeights(network, readRise('shanghai')), { size } = bridge
const pathOf = (id: string): ExteriorPath => ({ ...createRoutePath(routes.route(id), heights.along(id)), carries: bridge.carries, trussPanelM: size.lengthM / size.panels })
const LINE_5 = ['5-xinzhuang-to-fengxian-xincheng', '5-fengxian-xincheng-to-xinzhuang'] as const
/** 离桥头这么近的地方一米一步 */
const NEAR_M = 600

/** 数、向量，或它们的数组。向量和颜色都会交出自己的几个数 */
const isFiniteAll = (value: unknown): boolean => typeof value === 'number' ? Number.isFinite(value) : Array.isArray(value) ? value.every(isFiniteAll) : typeof value === 'object' && value !== null && 'toArray' in value ? (value as { toArray(): number[] }).toArray().every(Number.isFinite) : assert.fail(`不认得 ${String(value)}`)
const badIn = ({ uniforms, lamps }: RideLight): string[] => [uniforms, lamps].flatMap((all) => Object.entries(all).flatMap(([name, { value }]) => (isFiniteAll(value) ? [] : [name])))
/** 桥在这条交路的哪一段。先粗找再细找，没有桥的线不必一米米量 */
function bridgeOn({ frame }: ExteriorPath, lengthM: number): { readonly fromM: number; readonly toM: number } | null {
  let fromM = NaN, toM = NaN, startM = 0
  while (startM < lengthM && !bridge.carries(frame.at(startM))) startM += 100
  if (startM >= lengthM) return null
  for (let m = startM - 100; m < startM + NEAR_M; m++) if (bridge.carries(frame.at(m))) { if (Number.isNaN(fromM)) fromM = m; toM = m }
  return Number.isNaN(fromM) ? null : { fromM, toM }
}
function scan(id: string, isCab: boolean): { readonly bad: string[]; readonly onBridge: boolean } {
  const path = pathOf(id), { lengthM } = routes.route(id), light = createRideLight(), own = bridgeOn(path, lengthM), bad: string[] = []
  for (let m = 0; m < lengthM; m += own && m > own.fromM - NEAR_M && m < own.toM + NEAR_M ? 1 : 7) {
    light.update({ path, frontM: m, origin: path.frame.at(m), isCab, speedMs: 11 })
    const names = badIn(light)
    if (!(light.eyeSky >= 0 && light.eyeSky <= 1) || names.length > 0) bad.push(`${m} m 日光 ${light.eyeSky} ${names.join()}`)
  }
  return { bad, onBridge: own !== null }
}

test('全部交路、每个方向、整条线：驾驶室里的日光在 0 到 1 之间，送进着色器的都是有限的数', () => {
  let bridged = 0
  for (const { id } of network.routes) {
    const { bad, onBridge } = scan(id, true)
    if (onBridge) bridged++
    assert.equal(bad.length, 0, `${id} 有 ${bad.length} 处不是数，头一处 ${bad[0]}，末一处 ${bad.at(-1)}`)
  }
  assert.equal(bridged, 2)
})

test('车外看也一样：过桥的两个方向，处处都是有限的数', () => {
  for (const id of LINE_5) assert.deepEqual(scan(id, false).bad, [])
})

test('桁架的两头从远处到开过去始终在原处：同一根竖杆的明暗不跳', () => {
  for (const id of LINE_5) {
    const path = pathOf(id), own = bridgeOn(path, routes.route(id).lengthM) ?? assert.fail(), seen: { fromM: number; toM: number }[] = []
    // 与驾驶室、车外两种窗口相同，每 30 米重找一次
    for (const [behindM, aheadM] of [[60, 480], [240, 210]] as const) for (let cell = Math.floor((own.fromM - 1400) / 30); cell * 30 < own.toM + 1400; cell++) {
      const { trusses: [truss] } = lightsAlong(path, { fromM: cell * 30 - behindM, toM: cell * 30 + aheadM })
      if (truss) seen.push(truss)
    }
    const [first] = seen
    assert.ok(first && seen.length > 100)
    assert.ok(Math.abs(first.fromM - own.fromM) < 1.5 && Math.abs(first.toM - own.toM) < 1.5, `${id} 桁架 ${first.fromM}–${first.toM}，桥 ${own.fromM}–${own.toM}`)
    for (const { fromM, toM } of seen) assert.ok(Math.abs(fromM - first.fromM) < 0.02 && Math.abs(toM - first.toM) < 0.02, `${id} 桁架挪到了 ${fromM}–${toM}`)
    const panelM = size.lengthM / size.panels, bars = Array.from({ length: size.panels }, (_, i) => trussShade(first.fromM + 10 + i * panelM, { ...first, panelM }, 0))
    assert.ok(bars.every(Number.isFinite))
  }
})
