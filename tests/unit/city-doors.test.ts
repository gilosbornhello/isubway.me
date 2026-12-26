// 广州开门侧的更正资料：重写过的两份套一遍，和仓库里的逐字节一致；套两遍不变；底下资料变了就报错。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fixDoors, fixForms, type CityFixes } from '../../tools/city-doors.ts'
import { cityUrl } from '../../tools/city-network.ts'

const read = (name: string) => readFileSync(cityUrl('guangzhou', `${name}.json`), 'utf8')
const fixes = JSON.parse(read('metro-fixes')) as CityFixes, doors = read('metro-doors'), forms = read('metro-forms')
const before = fixDoors(doors, fixes.doors.map(({ line, was, now }) => ({ line, was: now, now: was })))

test('更正前的开门侧和站台形式，套一遍就和仓库里的逐字节一致，再套一遍不变', () => {
  assert.notEqual(before, doors)
  for (const { was } of fixes.doors) for (const { note } of was) if (typeof note === 'string') assert.ok(before.includes(JSON.stringify(note)))
  assert.equal(fixDoors(before, fixes.doors), doors)
  assert.equal(fixDoors(doors, fixes.doors), doors)
  const bare = Object.entries(fixes.forms).reduce((text, [id, note]) => text.replace(`,\n    ${JSON.stringify(id)}: ${JSON.stringify(note)}`, ''), forms)
  assert.notEqual(bare, forms)
  assert.equal(fixForms(bare, fixes.forms), forms)
  assert.equal(fixForms(forms, fixes.forms), forms)
})

test('底下的资料变了，更正前后的样子都对不上，报错', () => {
  const [first] = fixes.doors
  assert.throws(() => fixDoors(before.replaceAll(JSON.stringify(first?.was[0]?.['note']), '"改过"'), fixes.doors), /更正前、更正后都不同，要重新看/)
})

test('量得的都是推定、写明来源，并列和未定的不给定论', () => {
  for (const { now } of fixes.doors) for (const rule of now) {
    if (rule['how'] === 'map') assert.deepEqual([rule['level'], rule['source']], ['inferred', 'osm-platforms'])
    if (rule['side'] === null) assert.ok(rule['level'] === 'unknown' && typeof rule['note'] === 'string')
  }
})
