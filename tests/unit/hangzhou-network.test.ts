import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 杭州全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city } = testCityRows('hangzhou', { transfers: [76, 7], rows: [
  row('1', '湘湖', '萧山国际机场', 33, '6B', 80, [0, 33, 0]),
  row('2', '朝阳', '良渚', 33, '6B', 80, [1, 32, 0]),
  row('3', '星桥', '吴山前村', 33, '6AH', 80, [1, 32, 0]),
  row('3b', '星桥', '石马', 28, '6AH', 80, [0, 28, 0]),
  row('4', '浦沿', '池华街', 32, '6B', 80, [2, 30, 0]),
  row('5', '南湖东', '姑娘桥', 40, '6AH', 80, [0, 40, 0]),
  row('6', '桂花西路', '枸桔弄', 33, '6AH', 100, [1, 32, 0]),
  row('6b', '双浦', '枸桔弄', 25, '6AH', 100, [0, 25, 0]),
  row('7', '江东二路', '吴山广场', 24, '6A', 100, [0, 24, 0]),
  row('8', '新湾路', '文海南路', 9, '6A', 100, [0, 9, 0]),
  row('9', '龙安', '观音塘', 21, '6B', 80, [1, 20, 0]),
  row('10', '逸盛路', '黄龙体育中心', 12, '6A', 80, [0, 12, 0]),
  row('16', '绿汀路', '九州街', 12, '4B', 120, [1, 11, 0]),
  row('19', '永盛路', '火车西站', 17, '6A', 120, [0, 17, 0]),
] })

const routes = createShanghaiRoutes(network)

test('支线的车接着开进主线：3 号线支线开到星桥，6 号线支线开到枸桔弄，共用的站同一侧开门，只有分岔的那一站相反', () => {
  for (const [branch, main, shared] of [['3b', '3', '西溪湿地南'], ['6b', '6', '美院象山']] as const) {
    const own = pack.lines[branch]?.stationOrder.value ?? [], whole = pack.lines[main]?.stationOrder.value ?? [], common = own.filter((name) => whole.includes(name))
    assert.ok(common.includes(shared) && common.length > 10, branch)
    const routeTo = (line: string, end: string) => network.routes.find((route) => route.line === line && city.nameOf(route.stops.at(-1)?.station ?? '') === end)?.id ?? assert.fail(end), end = branch === '3b' ? '星桥' : '枸桔弄'
    const sides = (line: string) => { const route = routeTo(line, end); return Object.fromEntries(city.stopsOf(route).filter((station) => common.includes(city.nameOf(station))).map((station) => [city.nameOf(station), city.sideOf(route, station)])) }
    // 只除外西溪湿地南、美院象山这两站。两条线从这里分岔，靠的是同一座站台的两边：站台在主线左边、支线右边，两股道隔着一座站台的宽度
    const { [shared]: own1, ...branchRest } = sides(branch), { [shared]: main1, ...mainRest } = sides(main)
    assert.deepEqual(branchRest, mainRest, branch)
    assert.deepEqual([main1, own1], ['left', 'right'], shared)
    const spotOf = (line: string) => {
      const route = routeTo(line, end), at = network.routes.find(({ id }) => id === route)?.stops.find(({ station }) => city.nameOf(station) === shared)?.m ?? assert.fail(shared), along = routes.route(route)
      const [back, here, ahead] = [along.poseAt(at - 1), along.poseAt(at), along.poseAt(at + 1)], long = Math.hypot(ahead.x - back.x, ahead.z - back.z)
      return { ...here, ux: (ahead.x - back.x) / long, uz: (ahead.z - back.z) / long }
    }
    /** 从这股道横着看过去，那股道在右边多少米，左边是负的 */
    const acrossM = (from: ReturnType<typeof spotOf>, to: ReturnType<typeof spotOf>) => from.ux * (to.z - from.z) - from.uz * (to.x - from.x)
    const [mainSpot, branchSpot] = [spotOf(main), spotOf(branch)]
    assert.ok(mainSpot.ux * branchSpot.ux + mainSpot.uz * branchSpot.uz > 0.99, `${shared} 两股道同方向`)
    for (const m of [-acrossM(mainSpot, branchSpot), acrossM(branchSpot, mainSpot)]) assert.ok(m > 8 && m < 20, `${shared} 两股道隔 ${m} m`)
    for (const [line, name] of [[branch, '支线'], [main, '主线']] as const) assert.deepEqual([pack.lines[line]?.name.zh.startsWith(`${main} 号线`), pack.lines[line]?.name.zh.includes('支线')], [true, name === '支线'], line)
  }
})

test('2 号线沈塘桥：往良渚的轨道误连了对面的停靠点，去掉后两个方向这一段一样长', () => {
  const legs = network.routes.filter(({ line }) => line === '2').map(({ stops }) => { const at = stops.findIndex(({ station }) => city.nameOf(station) === '沈塘桥'); return (stops[at + 1]?.m ?? 0) - (stops[at - 1]?.m ?? 0) }), [a = 0, b = 0] = legs
  assert.ok(Math.abs(a / b - 1) < 0.01, legs.join())
  assert.deepEqual(pack.extract.strays?.map(({ name }) => name), ['沈塘桥'])
})

test('没开的站都没有收：创明路、汤家村、苕溪和 10 号线北延', () => {
  for (const name of ['创明路', '汤家村', '苕溪']) assert.ok(!network.stations.some((station) => station.name.zh === name), name)
})
