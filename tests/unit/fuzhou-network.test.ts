import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 福州全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, files } = testCityRows('fuzhou', { transfers: [14, 0], rows: [
  row('1', '象峰', '三江口', 25, '6B', 80, [0, 25, 0], 2, 1.2),
  row('2', '苏洋', '洋里', 22, '6B', 80, [0, 22, 0], 2, 1.2),
  row('4', '半洲', '帝封江', 23, '6B', 80, [0, 23, 0], 2, 1.2),
  row('5', '荆溪厚屿', '福州火车南站', 20, '6B', 80, [0, 20, 0], 2, 1.2),
  row('6', '潘墩', '十八孔闸', 19, '4B', 100, [0, 19, 0], 4, 1.2),
  row('F1', '福州火车站', '文岭', 12, '4市域A', 140, [0, 11, 1], 2, 1.2),
] })

test('三叉街是两座站，要出站换乘；闽都和水部也不算换乘站', () => {
  const names = network.stations.map(({ name }) => name.zh)
  for (const name of ['三叉街', '三叉街（滨海快线）', '闽都', '水部']) assert.equal(names.filter((own) => own === name).length, 1, name)
  assert.deepEqual(network.nameGroups.filter(({ name }) => /三叉街|闽都|水部/.test(name)), [])
})

test('首占开门侧说法打架，写未知，几种说法都在说明里', () => {
  const doors = files.doors as { lines: Record<string, { side: string | null; note: string; stations: string[] }[]> }
  const own = doors.lines['F1']?.find(({ stations }) => stations.some((id) => city.nameOf(id) === '首占'))
  assert.equal(own?.side, null)
  assert.match(own?.note ?? '', /站台图和公开地图.*正文说停 1、2 号站台.*未定/)
})

test('没开的站没有收，写明要重查；快车没有收', () => {
  const said = (line: string, kind: string) => pack.lines[line]?.missing?.filter((own) => own.kind === kind) ?? []
  for (const [line, name] of [['6', '莲花'], ['6', '壶井'], ['F1', '滨海西'], ['F1', '盖山'], ['F1', '莲花山']] as const) {
    assert.ok(said(line, 'station').some((own) => JSON.stringify(own).includes(name) && own.note?.includes('重查')), name)
    assert.ok(!network.stations.some((own) => own.line === line && own.name.zh === name), name)
  }
  assert.equal(said('F1', 'express').length, 2)
})

test('全网接触网：滨海快线是交流 25 千伏，别的线是直流 1500 伏', () => {
  const power = files.power as { lines: Record<string, { value: string; note: string }> }
  for (const line of Object.keys(pack.lines)) {
    assert.equal(power.lines[line]?.value, 'catenary', line)
    assert.match(power.lines[line]?.note ?? '', line === 'F1' ? /交流 25 kV/ : /直流 1500 V/, line)
  }
})
