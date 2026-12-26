import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { StreetIndex } from '../../src/line/street-tiles-load.ts'
import type { SourceList } from '../../src/ui/source-list.ts'
import { streetIndexes } from '../../tools/station-sources.ts'
import { creditsOf, noticeOf } from '../../tools/street-city.ts'
import { readConfig } from '../../tools/street-source.ts'

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const keyOf = ({ name, author }: { name: string; author: string }): string => `${name} ${author}`

test('街道署名：配置里用到几家，目录里就有几家，一句话的署名由它们连成', () => {
  for (const city of ['shanghai', 'shenzhen', 'guangzhou', 'beijing', 'tokyo', 'newyork', 'moscow', 'nanjing', 'hangzhou', 'suzhou']) {
    const { config } = readConfig(new URL(`../../data/${city}/streets/source.json`, import.meta.url).pathname), index = read(`${city}/streets/index.json`) as StreetIndex
    assert.deepEqual(index.credits, creditsOf(config), city)
    assert.equal(index.credits.length, 1 + config.footprints.length + config.landCover.length)
    assert.equal(index.attribution, index.credits.map(noticeOf).join('；'))
    for (const credit of index.credits) {
      for (const field of ['what', 'name', 'author', 'license', 'changes'] as const) assert.notEqual(credit[field].trim(), '', `${credit.name} ${field}`)
      for (const url of [credit.url, credit.licenseUrl]) assert.match(url, /^https:\/\//)
      assert.match(credit.changes, /化简/)
    }
  }
})

test('街道署名：进了构建的各城，目录里的每一家都在来源页的总表里', () => {
  const list = read('stations/sources.json') as SourceList, wanted = new Set(streetIndexes().flatMap(({ credits }) => credits.map(keyOf)))
  assert.ok(streetIndexes().some(({ city }) => city === 'shanghai'))
  assert.deepEqual(new Set(list.credits.map(keyOf)), wanted)
  assert.equal(list.credits.length, wanted.size, '同一家列了两次')
})
