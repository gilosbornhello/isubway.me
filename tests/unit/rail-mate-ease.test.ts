import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createRoutePath, type ExteriorPath } from '../../src/world/exterior.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import { network, routes } from './metro-platforms.shared.ts'
import { matedPath } from './rail-mate.shared.ts'
import { readRise } from '../../tools/city-rise.ts'

// 地图上两股道画得太近：露天并排的，对向那股慢慢往外让到 3.4 m；同一股、上下叠着的不让，另外标出来。
afterEach(() => resetCity())
const isOpen = ({ groundY, frame }: ExteriorPath, m: number) => groundY - frame.at(m).y < 5
const cityPaths = (city: string): Map<string, { readonly path: ExteriorPath; readonly lengthM: number }> => {
  const own = JSON.parse(readFileSync(new URL(`../../data/${city}/network.json`, import.meta.url), 'utf8')) as ShanghaiNetwork, all = createShanghaiRoutes(own), heights = createTrackHeights(own, readRise(city))
  return new Map(own.routes.map(({ id }) => { const route = all.route(id), back = all.route(route.info.opposite); return [id, { path: withMate(createRoutePath(route, heights.along(id)), route, back, heights.along(back.id)), lengthM: route.lengthM }] }))
}

/** 露天同一股只有这几处：终到车经渡线停到对面一股。末项是离那一头多少米以内 */
const ONE_ENDS: readonly (readonly [route: string, atEnd: boolean, withinM: number])[] = [
  ['3-north-jiangyang-road-to-shanghai-south-railway-station', false, 300], ['3-shanghai-south-railway-station-to-north-jiangyang-road', true, 300],
  ['7-meilan-lake-to-huamu-road', false, 440], ['7-huamu-road-to-meilan-lake', true, 440],
]
test('上海：露天处处离对向 3.4 m 以上，最多让 1.15 m；进出都用 60 m 以上慢慢让，朝向不折', (t) => {
  let most = 0, eased = 0
  const wrong: string[] = []
  for (const { id, line } of network.routes) {
    if (line === 'maglev') continue
    const path = matedPath(id), { mate } = path, { lengthM } = routes.route(id)
    let zeroM = -Infinity, last: { readonly byM: number } | null = null
    for (let m = -390; m <= lengthM + 390; m += 5) {
      const offM = mate?.offsetAt(m) ?? null
      if (offM === null || !mate) { last = null; continue }
      const byM = mate.easedAt(m)
      const isOne = mate.oneAt(m) !== null
      if (isOpen(path, m) && isOne && !ONE_ENDS.some(([route, atEnd, withinM]) => route === id && (atEnd ? lengthM - m : m) < withinM)) wrong.push(`${id} ${m} 不该是同一股`)
      if (isOne && isOpen(path, m)) { last = null; continue }
      if (isOpen(path, m) && Math.abs(offM) < 3.39) wrong.push(`${id} ${m} 只有 ${offM}`)
      if (byM === 0) zeroM = m
      else { eased++; most = Math.max(most, byM) }
      if (last && !(Math.abs(byM - last.byM) / 5 < 0.027)) wrong.push(`${id} ${m} 让得太急`)
      // 从没让到让足，走了多远
      if (byM > 0.5 && m - zeroM < 60 && !(byM < 0.98 * Math.max(...Array.from({ length: 30 }, (_, i) => mate.easedAt(m + i * 5))))) wrong.push(`${id} ${m} 只走了 ${m - zeroM} m`)
      last = { byM }
    }
  }
  assert.deepEqual(wrong, [], `${wrong.length} 处`)
  t.diagnostic(`让开 ${(eased * 5 / 1000).toFixed(1)} km，最多 ${most.toFixed(2)} m`)
  assert.ok(most > 0.9 && most <= 1.15, `${most}`)
})

test('上海洞里的站：对向离本线不到 3.4 m 的，股道和车都收住不画，站台两头也不漏', () => {
  const wrong: string[] = []
  for (const { id, line } of network.routes) {
    if (line === 'maglev') continue
    const path = matedPath(id), { mate } = path, { lengthM } = routes.route(id)
    for (let m = 0; m <= lengthM; m += 2) {
      if (!mate || isOpen(path, m) || mate.boreAt(m) === 'alone' || mate.oneAt(m)) continue
      const offM = mate.offsetAt(m), there = mate.thereOf(m)
      if (offM !== null && Math.abs(offM) < 3.39) wrong.push(`${id} ${m} 股道 ${offM.toFixed(2)}`)
      else if (offM === null && there !== null && mate.trainAt(there, m)) { const own = path.frame.at(m), at = mate.trainAt(there, m); if (at && Math.hypot(at.x - own.x, at.z - own.z) < 3.39) wrong.push(`${id} ${m} 车`) }
    }
  }
  assert.deepEqual(wrong, [])
})

test('同一股、上下叠着的认得出来：整段到拉开为止，不去让它；并排画得挤的不算', () => {
  const moscow = cityPaths('moscow').get('4-kuntsevskaya-to-aleksandrovsky-sad') ?? assert.fail(), one = moscow.path.mate?.oneAt(200) ?? assert.fail()
  assert.ok(one.fromM < 100 && one.toM > 340 && one.toM < 500, JSON.stringify(one))
  assert.ok(moscow.path.mate?.easedAt(200) === 0)
  const beijing = cityPaths('beijing'), shang = beijing.get('s1-pingguoyuan-to-shichang') ?? assert.fail(), crowded = beijing.get('13-xizhimen-to-dongzhimen') ?? assert.fail()
  assert.ok(shang.path.mate?.oneAt(6500))
  for (let m = 8650; m < 9285; m += 20) { assert.equal(crowded.path.mate?.oneAt(m), null); assert.ok(Math.abs(crowded.path.mate?.offsetAt(m) ?? 0) >= 3.39) }
})

test('靠左走的四段：对向在右边，对向的车也压在右边那一股上', () => {
  const check = (path: ExteriorPath, fromM: number, toM: number, name: string): void => {
    let right = 0, count = 0
    for (let m = fromM; m <= toM; m += 10) {
      const offM = path.mate?.offsetAt(m) ?? null, there = path.mate?.thereOf(m) ?? null, train = there === null ? null : path.mate?.trainAt(there, m) ?? null, own = path.frame.at(m)
      if (offM === null || !train) continue
      count++
      const sideM = (train.x - own.x) * Math.cos(own.heading) + (train.z - own.z) * Math.sin(own.heading)
      if (offM > 0 && sideM > 0) right++
    }
    assert.ok(count > 40 && right === count, `${name}：${count} 点里 ${right} 点在右边`)
  }
  check(matedPath('10-hongqiao-railway-station-to-jilong-road'), 300, 3300, '上海 10 号线')
  const longest = ({ path, lengthM }: { readonly path: ExteriorPath; readonly lengthM: number }): readonly [number, number] => {
    let best: [number, number] = [0, 0], from = -1
    for (let m = 0; m <= lengthM; m += 10) { const offM = path.mate?.offsetAt(m) ?? null; if (offM !== null && offM > 1) { if (from < 0) from = m; if (m - from > best[1] - best[0]) best = [from, m] } else from = -1 }
    return best
  }
  for (const [city, id] of [['shenzhen', /^7-/], ['guangzhou', /^f2-/], ['beijing', /^1-.*universal-resort$/]] as const) {
    const all = [...cityPaths(city)].filter(([own]) => id.test(own)), found = all.map(([, one]) => ({ one, run: longest(one) })).sort((a, b) => b.run[1] - b.run[0] - a.run[1] + a.run[0])[0] ?? assert.fail(city)
    assert.ok(found.run[1] - found.run[0] > 800, `${city} 只有 ${found.run.join(' 到 ')}`)
    check(found.one.path, found.run[0], found.run[1], city)
  }
})
