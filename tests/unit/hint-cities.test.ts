import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createBrakeDesk } from '../../src/app/brake-desk.ts'
import type { MetroSnapshot } from '../../src/core/metro.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { adviceOf } from '../../src/ui/practice.ts'
import { limitText } from '../../src/ui/text.metro-limits.zh.ts'
import { practiceText } from '../../src/ui/text.practice.zh.ts'

// 上海试玩后改的停准说法和三句字只在上海用。别的城市逐字照旧，改上海时别带到它们。

const at = (x: number, v: number) => ({ x, v, stop: { index: 1, isLast: false, distanceM: 1000 - x, alignment: 'away' } }) as unknown as MetroSnapshot // 只用到这几样
const DATA = new URL('../../data/', import.meta.url), cabsOf = (city: string): URL => new URL(`${city}/metro-cabs.json`, DATA)
/** 有驾驶资料的别的城市，一座不漏 */
const others = readdirSync(DATA).filter((city) => city !== 'shanghai' && existsSync(cabsOf(city)))
function inCity<T>(id: string | null, run: (line: string) => T): T {
  if (id === null) return run('1')
  const cabs = JSON.parse(readFileSync(cabsOf(id), 'utf8')) as { readonly lines: Readonly<Record<string, unknown>> }
  try { resetCity({ id, files: { 'metro-cabs': cabs } }); return run(Object.keys(cabs.lines)[0] ?? '') } finally { resetCity() }
}

/** 三站都先停短两米，再慢慢挪准。返回开门时说的话、记给成绩单的第一次停下，和逐站表上写的 */
function stops(line: string, steps: readonly (readonly [number, number, number])[] = [[100, 15, 1000], [700, 15, -500], [998, 0, -200], [999, 0.5, 0], [1000, 0, 0]]): { readonly said: string; readonly offs: readonly number[]; readonly table: readonly (number | null)[] } {
  const page = globalThis as { document?: unknown }, before = page.document
  page.document = { createElement: () => ({ append() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {} }) } // 开关不看，只要建得出来
  try {
    const desk = createBrakeDesk(null)
    let said = ''
    desk.begin(line, true)
    for (const index of [1, 2, 3]) {
      desk.departed()
      for (const [x, v, handle] of steps) desk.note(at(x, v), handle)
      const now = at(1000, 0)
      said = desk.opened({ stop: { ...now.stop, index } })
    }
    const own = [0, 0, null, 0].map((errorM, i) => ({ m: i * 1000, station: `${i}`, name: '', errorM }))
    return { said, offs: [...desk.offs.values()], table: desk.first(own).map(({ errorM }) => errorM) }
  } finally { page.document = before }
}

test('先停短、再慢慢挪准：上海说第一次差多少，逐站表也写它，不算停准；别的城市照旧看开门时', () => {
  assert.deepEqual(inCity(null, stops), { said: '离站 300 米开始刹，一把停下，滑行 0 米，停短 200 厘米，再对准。', offs: [-2, -2, -2], table: [0, -2, -2, -2] })
  assert.ok(others.length >= 6)
  for (const city of others) assert.deepEqual(inCity(city, stops), { said: '离站 300 米开始刹，一把停下，滑行 0 米，正好停准。连着 3 站停在 30 厘米内。', offs: [], table: [0, 0, null, 0] }, city)
})

test('最后几米往前补一把再刹住：上海仍说从 300 米开始刹；别的城市照旧从头数', () => {
  const nudged = (line: string) => stops(line, [[100, 15, 1000], [700, 15, -500], [999.5, 0.6, 200], [999.8, 0.6, -200], [1000, 0, -200]]).said
  assert.match(inCity(null, nudged), /^离站 300 米开始刹，分 2 把/)
  for (const city of others) assert.match(inCity(city, nudged), /^离站 0 米开始刹，一把停下/, city)
})

test('连续对标、按时到站的建议、手机选线页的三句字：别的城市逐字照旧', () => {
  const words = () => [practiceText.say.align('第 1 次'), adviceOf('late'), limitText.autoOnly()]
  assert.deepEqual(inCity(null, words), ['第 1 次。按住 S 轻轻刹，快到时慢慢松，一次停准。', '晚了。早点推满，一次停准。', '选“手动驾驶”才能改。系统总是守限速。'])
  for (const city of others) assert.deepEqual(inCity(city, words), ['第 1 次。看着站台收制动，一次停准。', '晚了。前半段早一点推满，别离限速太远。', '只有“手动驾驶”能选。现在是照平时的方式开，系统总是守限速，不评分。'], city)
})

test('按时到站早了、最省电和最平稳开得太慢的建议：上海另说，别的城市逐字照旧', () => {
  const words = () => [adviceOf('early'), adviceOf('slow')]
  assert.deepEqual(inCity(null, words), ['早了。中间开慢一点。', '开得太慢。前半段再开快一点。'])
  for (const city of others) assert.deepEqual(inCity(city, words), ['早了。中间多滑一会儿。', '开得太慢。先推到离限速不远，再滑。'], city)
})
