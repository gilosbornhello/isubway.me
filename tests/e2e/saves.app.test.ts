import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { useSite } from './metro-rides.app.ts'
import { fixSeed, makeAll, putSaved, readAll, shapeOf, type Read, type Saved } from './saves.app.ts'

// 存档互通：上线过的两版，正式构建各自开了几趟，存下的原样留在 tests/fixtures/saves/，连同它们自己读出来的样子。
// 这一版的正式构建打开它们，设置、成绩、挑错、手册、录像、练习、没开完的那趟，逐项都要读得一样；自己存的，键和类型也要一样，旧版才读得回去。
// 构建时换短了属性名（tools/short-names.ts），有一个漏进存档，这里就对不上。

const { visit } = useSite(4243, 'saves')
const LONG = { timeout: 240_000 }
interface Kept { readonly saved: Saved; readonly read: Read }
const kept = (name: string): Kept => JSON.parse(readFileSync(new URL(`../fixtures/saves/${name}.json`, import.meta.url), 'utf8')) as Kept

/** 后来多了线，全网一共几段、几站、几种车跟着变；这几样不比，玩家自己开出来的都比 */
const plain = (words: unknown): string => String(words).replace(/(点亮 \d+|到过 \d+|开过 \d+|上海 \d+)\/\d+/g, '$1')
/** 每一页只会多出后来的线，原来有的一句都不能少 */
function hasAll(now: unknown, before: unknown, what: string): void {
  const said = plain(now)
  for (const words of plain(before).split(/ (?=\S{1,3}还没盖章|还没开过|\d+ 节|\d+徐家汇|别的城|磁浮|手册只存在)/)) assert.ok(said.includes(words.trim()), `${what} 少了「${words}」`)
}
/** 全网一共几条线、上次看的哪条线，是读的时候补上的 */
function withoutTotals(value: unknown): unknown {
  const own = structuredClone(value) as Record<string, Record<string, unknown>>
  delete own['itrain:v1:line']
  delete own['itrain:v1:stamps']?.of
  const stamps = own.stamps?.shanghai as Record<string, unknown> | undefined
  if (stamps) delete stamps.of
  return own
}
const PAGES = ['点亮', '最近十趟', '各线成绩', '开过的车', '城市护照'], FILES = ['导出的手册', '又存了一遍']

describe('存档互通', { concurrency: 2 }, () => {
  for (const name of ['b6fa633e2', '6423c6af6']) test(`${name} 存下的，这一版逐项读得一样，再存一遍也一样`, LONG, async () => {
    const { saved, read } = kept(name), { page, end } = await visit('', { prepare: async (own) => { await fixSeed(own); await putSaved(own, saved) } }), now = await readAll(page)
    assert.deepEqual(Object.keys(now), Object.keys(read))
    for (const [what, before] of Object.entries(read)) {
      if (PAGES.includes(what)) hasAll(now[what], before, what)
      else if (FILES.includes(what)) assert.deepEqual(withoutTotals(now[what]), withoutTotals(before), what)
      else if (what === '接回来的样子') { const { message: _now, ...own } = now[what] as Record<string, unknown>, { message: _before, ...old } = before as Record<string, unknown>; assert.deepEqual(own, old, what) } // 提示的话会改
      else assert.deepEqual(now[what], before, what)
    }
    await end()
  })

  test('这一版自己存的，键和类型同 6423c6af6 的一个不差', LONG, async () => {
    const { page, end } = await visit('', { prepare: fixSeed })
    assert.deepEqual(shapeOf(await makeAll(page)), shapeOf(kept('6423c6af6').saved))
    await end()
  })
})
