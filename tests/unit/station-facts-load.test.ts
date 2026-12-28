import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loadNetwork } from '../../src/line/city-network-load.ts'
import { loadStationFacts } from '../../src/line/station-facts-load.ts'

const read = (url: string): Promise<unknown> => Promise.resolve(JSON.parse(readFileSync(new URL(url), 'utf8')))

test('逐站查来的资料：读到了不作声；读不到卡片照样有，控制台说一条', async (t) => {
  const said = t.mock.method(console, 'error', () => undefined), network = await loadNetwork(read)
  const whole = await loadStationFacts(network, read)
  assert.equal(said.mock.callCount(), 0)
  const less = await loadStationFacts(network, (url) => (url.endsWith('/research.json') ? Promise.reject(new Error('HTTP 404')) : read(url)))
  assert.equal(said.mock.callCount(), 1)
  assert.match(String(said.mock.calls[0]?.arguments[0]), /逐站查来的资料没有读到/)
  const count = (facts: typeof whole) => network.stations.reduce((sum, { id }) => sum + JSON.stringify(facts.cardOf(id)).length, 0)
  assert.ok(count(less) > 0 && count(less) < count(whole))
})
