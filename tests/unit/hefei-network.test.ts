import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 合肥全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { network, city } = testCityRows('hefei', { transfers: [20, 3], viewOnly: ['7'], rows: [
  row('1', '张洼', '九联圩', 26, '6B', 80, [26, 0, 0]),
  row('2', '南岗', '撮镇', 35, '6B', 80, [35, 0, 0]),
  row('3', '省儿童医院新区', '相城路', 40, '6B', 80, [40, 0, 0]),
  row('4', '烧脉岗', '综保区', 34, '6B', 80, [33, 1, 0]),
  row('5', '贵阳路', '汲桥路', 33, '6B', 80, [33, 0, 0]),
  row('6', '青龙岗', '龙塘', 21, '6B', 100, [21, 0, 0]),
  row('7', '省文化和非遗馆', '翡翠公园', 14, '6B', 80, [12, 2, 0]),
  row('8', '一里井', '北城高铁站', 12, '6B', 100, [11, 1, 0]),
  row('S1', '省中医院西区', '新桥2号航站楼', 10, '4B', 120, [10, 0, 0], 2, 1.2),
] })

test('6 号线：唐大楼照公开站距比例补上，写明误差；市博物馆暂缓开通不停', () => {
  const own = network.routes.filter(({ line }) => line === '6')
  assert.equal(own.length, 2)
  for (const { stops } of own) {
    const placed = stops.filter(({ placed: item }) => item !== undefined)
    assert.deepEqual(placed.map(({ station }) => city.nameOf(station)), ['唐大楼'])
    assert.match(placed[0]?.placed?.note ?? '', /^位置推定（按公开站距比例落点），误差 3\d\d m/)
    assert.equal(placed[0]?.placed?.unsettled, undefined)
    assert.ok(!stops.some(({ station }) => city.nameOf(station) === '市博物馆'))
  }
})

test('7 号线两个方向在地图上共用一条轨道，照先停的站定朝向，站序互为倒序', () => {
  const [a, b] = network.routes.filter(({ line }) => line === '7')
  assert.ok(a && b)
  assert.deepEqual(city.stopsOf(a.id), [...city.stopsOf(b.id)].reverse())
  assert.ok(Math.abs(a.lengthM / b.lengthM - 1) < 0.001)
})

test('没开的站都没有收，按线查：别的线上同名的站早就开了', () => {
  const linesAt = (name: string) => network.stations.filter((station) => station.name.zh === name).map(({ line }) => line)
  // S1 线五里墩 2026-12-26 才开，7 号线义城没有开
  assert.deepEqual(['五里墩', '义城', '紫云湖', '合肥四中'].map(linesAt), [['2'], ['5'], [], []])
})
