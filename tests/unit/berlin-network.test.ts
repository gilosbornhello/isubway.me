import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 柏林。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, network, pack, carOf } = testCityRows('berlin', { transfers: [25, 6], viewOnly: [], rows: [
  row('u1', "Warschauer Straße", "Uhlandstraße", 13, '8HK', 60, [0, 10, 3], 4, 1.5, 1.15),
  row('u2', "Pankow", "Ruhleben", 29, '8IK', 70, [0, 24, 5], 4, 1.5, 1.15),
  row('u3', "Warschauer Straße", "Krumme Lanke", 24, '8HK', 60, [0, 21, 3], 2, 1.5, 1.15),
  row('u4', "Nollendorfplatz", "Innsbrucker Platz", 5, '2G', 60, [0, 4, 1], 2, 1.5, 1.15),
  row('u5', "Hönow", "Hauptbahnhof", 26, '6H', 70, [0, 22, 4], 4, 1.5, 1.15),
  row('u6', "Kurt-Schumacher-Platz", "Alt-Mariendorf", 24, '6H', 70, [0, 22, 2], 2, 1.5, 1.15),
  row('u7', "Rathaus Spandau", "Rudow", 40, '6H', 70, [0, 36, 4], 2, 1.5, 1.15),
  row('u8', "Wittenau", "Hermannstraße", 24, '6H', 70, [0, 21, 3], 4, 1.5, 1.15),
  row('u9', "Osloer Straße", "Rathaus Steglitz", 18, '6F', 70, [1, 17, 0], 2, 1.5, 1.15)
] })

test('两种限界：U1 到 U4 是窄车，U5 到 U9 是宽车，第三轨一种从上面取电、一种从下面', () => {
  const { lines } = files.power as { lines: Record<string, { value: string; note?: string }> } // cityProblems 已核对
  for (const { id, line } of network.routes) {
    const isSmall = ['u1', 'u2', 'u3', 'u4'].includes(line), width = Number(carOf(id).widthM?.value)
    assert.ok(isSmall ? width < 2.5 : width === 2.65, id)
    assert.match(lines[line]?.note ?? '', isSmall ? /上面取电/ : /下面取电/, id)
  }
})

test('U6 北段停运大修：只收开着的一段，从库尔特·舒马赫广场起', () => {
  const order = pack.lines['u6']?.stationOrder.value ?? []
  assert.deepEqual([order[0], order.at(-1), order.length], ['Kurt-Schumacher-Platz', 'Alt-Mariendorf', 24])
  assert.match(pack.lines['u6']?.stationOrder.note ?? '', /停运大修/)
  assert.equal(pack.lines['u6']?.lengthKm.value, null)
})

test('U1 和 U3 从华沙大街到诺伦多夫广场站站相同', () => {
  const [one, three] = ['u1', 'u3'].map((id) => pack.lines[id]?.stationOrder.value ?? [])
  assert.deepEqual(one?.slice(0, 11), three?.slice(0, 11))
  assert.equal(one?.[9], 'Nollendorfplatz')
})
