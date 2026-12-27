import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 香港。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, network, city, pack } = testCityRows('hongkong', { transfers: [31, 0], viewOnly: [], rows: [
  row('twl', "荃灣", "中環", 16, '8Q-Train', 80, [14, 1, 1], 2, 1.4, 0.9),
  row('ktl', "黃埔", "調景嶺", 17, '8Q-Train', 80, [14, 3, 0], 4, 1.4, 0.9),
  row('isl', "堅尼地城", "柴灣", 17, '8Q-Train', 80, [12, 5, 0], 2, 1.4, 0.9),
  row('tkl', "北角", "寶琳", 7, '8K-Stock', 80, [6, 1, 0], 2, 1.4, 1),
  row('tkb', "北角", "康城", 6, '8K-Stock', 80, [5, 1, 0], 4, 1.4, 1),
  row('tcl', "香港", "東涌", 8, '8Adtranz-CAF', 135, [6, 1, 1], 4, 1.35, 1.1),
  row('ael', "香港", "博覽館", 5, '8Adtranz-CAF', 135, [3, 1, 1], 2, 1.35, 1.1),
  row('drl', "欣澳", "迪士尼", 2, '4M-Train', 80, [0, 1, 1], 2, 1.4, 1),
  row('sil', "金鐘", "海怡半島", 5, '3S-Train', 80, [3, 1, 1], 2, 1.4, 1),
  row('eal', "金鐘", "羅湖", 14, '9R-Train', 120, [7, 6, 1], 4, 1.35, 1),
  row('elm', "金鐘", "落馬洲", 14, '9R-Train', 120, [7, 7, 0], 2, 1.35, 1),
  row('tml', "烏溪沙", "屯門", 27, '8TML-C', 130, [22, 5, 0], 2, 1.35, 1)
] })

test('东铁线、屯马线是交流 25 kV，别的是直流 1500 V，都是架空线', () => {
  const { lines } = files.power as { lines: Record<string, { value: string; note?: string }> } // cityProblems 已核对
  const alternating = Object.keys(lines).filter((id) => /25/.test(lines[id]?.note ?? '')).sort()
  assert.deepEqual([alternating, new Set(Object.values(lines).map(({ value }) => value))], [['eal', 'elm', 'tml'], new Set(['catenary'])])
})

test('马场站只有赛马日停，不在站序里，写在没收的里', () => {
  assert.ok(!network.stations.some(({ name }) => name.en === 'Racecourse'))
  assert.ok(pack.lines['eal']?.missing?.some(({ kind }) => kind === 'branch'))
})

test('机场快线和东涌线各停各的站：共用轨道，中途只有香港、九龙、青衣同停', () => {
  const express = new Set(city.stopsOf('ael-hong-kong-to-asiaworld-expo').map(city.nameOf)), local = city.stopsOf('tcl-hong-kong-to-tung-chung').map(city.nameOf)
  assert.deepEqual(local.filter((name) => express.has(name)), ['香港', '九龙', '青衣'])
})

test('地图登记的更正不超过 6 处，和 docs/07 的表一样', () => {
  const doc = readFileSync(new URL('../../docs/07-城市包格式.md', import.meta.url), 'utf8'), { extract, corrections } = pack
  const kinks = new Set((extract.kinks ?? []).map(({ node }) => node)).size, orders = (corrections ?? []).filter(({ tag }) => tag === 'ways:order').length
  assert.deepEqual([extract.joins, extract.stops, extract.strays, extract.straights, extract.swaps].map((own) => own?.length ?? 0), [0, 0, 0, 0, 0])
  assert.deepEqual([kinks, orders], [2, 1])
  assert.ok(doc.includes(`| 香港 | 0 | 0 | 0 | 0 | 0 | ${kinks} | ${orders} |`))
})
