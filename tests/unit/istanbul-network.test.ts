import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 伊斯坦布尔。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, pack, network } = testCityRows('istanbul', { transfers: [21, 0], viewOnly: ['m7y'], rows: [
  row('m1a', "Yenikapı", "Atatürk Havalimanı", 18, '4ABB 轻轨车', 80, [0, 17, 1], 2, 1.3, 1.0),
  row('m1b', "Yenikapı", "Kirazlı", 13, '4ABB 轻轨车', 80, [0, 12, 1], 2, 1.3, 1.0),
  row('m2', "Yenikapı", "Hacıosman", 15, '8Hyundai Rotem（M2 型）', 80, [0, 14, 1], 2, 1.3, 1.0),
  row('m2s', "Sanayi Mahallesi", "Seyrantepe", 2, '4Hyundai Rotem（M2 型）', 80, [0, 2, 0], 2, 1.3, 1.0),
  row('m3', "Bakırköy Sahil", "Kayaşehir Merkez", 20, '4Alstom Metropolis', 80, [0, 20, 0], 2, 1.3, 1.0),
  row('m4', "Kadıköy", "Sabiha Gökçen Havalimanı", 23, '8CAF（M4 型）', 80, [0, 23, 0], 2, 1.3, 1.0),
  row('m5', "Üsküdar", "Sultanbeyli", 24, '6CAF 无人驾驶列车', 80, [0, 24, 0], 2, 1.3, 1.0),
  row('m6', "Levent", "Boğaziçi Üniversitesi/Hisarüstü", 4, '4Alstom Metropolis', 80, [0, 4, 0], 2, 1.3, 1.0),
  row('m7', "Mecidiyeköy", "Mahmutbey", 15, '4Hyundai Rotem 无人驾驶列车', 80, [0, 15, 0], 2, 1.3, 1.0),
  row('m7y', "Yıldız", "Mecidiyeköy", 3, '4Hyundai Rotem 无人驾驶列车', 80, [0, 0, 3], 2, 1.3, 1.0),
  row('m8', "Bostancı", "Parseller", 13, '4Hyundai Rotem 无人驾驶列车', 80, [0, 13, 0], 2, 1.3, 1.0),
  row('m9', "Ataköy", "Olimpiyat", 14, '4Alstom Metropolis', 80, [0, 14, 0], 2, 1.3, 1.0),
  row('m11', "Gayrettepe", "Halkalı", 15, '4中车株洲 120 km/h 列车', 120, [0, 15, 0], 2, 1.3, 1.0),
  row('m12', "60. Yıl Parkı", "Kâzım Karabekir", 9, '4Hyundai Rotem 无人驾驶列车', 80, [0, 9, 0], 2, 1.3, 1.0)
] })

test('M7 的耶尔德兹接驳段在一股道上来回开，是哪一股没有查到：三座站的门侧未知，先只能看', () => {
  const { lines } = files.doors as { lines: Record<string, { side: string | null; stations: string[] }[]> } // cityProblems 已核对
  assert.equal(pack.lines['m7y']?.viewReason?.kind, 'doors')
  assert.ok((lines['m7y'] ?? []).length > 0 && (lines['m7y'] ?? []).every(({ side }) => side === null))
})

test('M1A 往机场的关系里有两条轨道连着列了三遍，去掉重复的，登记写明是哪两条', () => {
  const orders = (pack.corrections ?? []).filter(({ tag }) => tag === 'ways:order')
  assert.deepEqual(orders.map(({ element }) => element), ['relation/305496'])
  for (const way of ['1501076304', '827128512']) assert.ok(orders[0]?.note?.includes(way), way)
})

test('资料日还没开的站不收：M11 的 2 号航站楼、M12 的两座计划站', () => {
  assert.deepEqual([pack.lines['m11']?.stationOrder.value?.length, pack.lines['m12']?.stationOrder.value?.length], [15, 9])
  assert.ok(!network.stations.some(({ name }) => /Terminal 2|Atakent|SBÜ/u.test(name.local ?? '')))
})

test('M8 的电压两种说法并列写，取 1500 V；M1 的最高速度也写了另一种说法', () => {
  assert.match(JSON.stringify(files.power), /土耳其文条目写 750 V/u)
  assert.match(pack.lines['m1a']?.maxSpeedKmh.note ?? '', /70/u)
})
