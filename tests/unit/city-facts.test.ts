import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cityId, openCity, perCity, resetCity, type CityData } from '../../src/line/city-facts.ts'
import { doorOf } from '../../src/line/metro-doors.ts'
import { fleetOf } from '../../src/line/metro-fleet.ts'
import { limitsOf } from '../../src/line/metro-limits.ts'
import { rides } from '../../src/line/metro-rides.ts'
import { readCity } from '../../tools/city-packs.ts'

// 十份资料按现在开的城市取：没说就是上海，换城以后查到的全是那座城的，换回来和原来一样。
afterEach(() => resetCity())
const SHENZHEN: CityData = { id: 'shenzhen', files: { 'metro-doors': readCity('shenzhen', 'metro-doors'), 'metro-fleets': readCity('shenzhen', 'metro-fleets') } }
const OUT = '6-science-museum-to-songgang', HOME = '4-inner'

test('没说哪座城就是上海', () => {
  assert.equal(cityId(), 'shanghai')
  assert.equal(rides().length, 19)
  assert.equal(doorOf(OUT, '6/changzhen').why, 'absent')
})

test('换成深圳，查到的是深圳的；换回来还是原来那一份', () => {
  const before = fleetOf(HOME)
  resetCity(SHENZHEN)
  assert.equal(cityId(), 'shenzhen')
  assert.equal(doorOf(OUT, '6/changzhen').side, 'right')
  assert.equal(fleetOf(OUT).cars, 6)
  assert.throws(() => fleetOf(HOME), /4-inner 没有配车/)
  resetCity()
  assert.deepEqual(fleetOf(HOME), before)
})

test('那座城没有这份资料就说清楚，不拿上海的顶上', () => {
  resetCity(SHENZHEN)
  assert.throws(() => limitsOf(OUT), /shenzhen 没有 metro-limits/)
})

test('同一份资料只建一次表', () => {
  let times = 0
  const own = perCity('metro-doors', { a: 1 }, (raw) => { times++; return raw })
  own(); own()
  assert.equal(times, 1)
  resetCity(SHENZHEN)
  assert.equal(own(), SHENZHEN.files['metro-doors'])
  own()
  assert.equal(times, 2)
})

test('只能在读资料以前定一次，读过再换当场报错', () => {
  resetCity()
  openCity(SHENZHEN)
  assert.equal(cityId(), 'shenzhen')
  assert.throws(() => openCity({ id: 'beijing', files: {} }), /已经在开 shenzhen，要换成 beijing 得重新载入页面/)
  for (const look of [cityId, rides]) {
    resetCity()
    look()
    assert.throws(() => openCity(SHENZHEN), /已经在开 shanghai/)
    assert.equal(cityId(), 'shanghai')
  }
})
