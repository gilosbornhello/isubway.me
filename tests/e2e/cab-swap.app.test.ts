import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Page } from 'playwright'
import { enterMetro, frames } from './metro.app.ts'
import { useSite } from './metro-rides.app.ts'

// 选线页连着换线：驾驶台搭到一半、着色器还在编的时候就换下一条。显卡不报警告，来回换几圈显存也不涨。

const { lines: LINES } = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as { lines: { name: { zh: string } }[] }
const { visit } = useSite(4238, 'cab-swap')
interface Live { readonly textures: number; readonly framebuffers: number; readonly programs: number; readonly early: number }

/** 在显卡接口上数还没删的。early 是刚交出去编、一次都没问过编好没有就删掉的着色器 */
const COUNT = `(() => {
  const gl = WebGL2RenderingContext.prototype, live = window.liveByTest = { textures: 0, framebuffers: 0, programs: 0, early: 0 }, asked = new WeakSet()
  for (const [one, name] of [['Texture', 'textures'], ['Framebuffer', 'framebuffers'], ['Program', 'programs']]) {
    const make = gl['create' + one], drop = gl['delete' + one]
    gl['create' + one] = function () { live[name]++; return make.call(this) }
    gl['delete' + one] = function (item) { if (item) { live[name]--; if (name === 'programs' && !asked.has(item)) live.early++ } drop.call(this, item) }
  }
  const { getProgramParameter } = gl
  gl.getProgramParameter = function (program, what) { const found = getProgramParameter.call(this, program, what); if (found) asked.add(program); return found }
})()`
const live = (page: Page): Promise<Live> => page.evaluate('({ ...window.liveByTest })')

test('连着换线：不报警告，没编好的着色器不删，来回几圈显存不涨', async (t) => {
  const { page, end } = await visit('', { prepare: (fresh) => fresh.addInitScript({ content: COUNT }) })
  await enterMetro(page)
  const lines = LINES.map(({ name }) => page.locator('.metro-pick').getByRole('button', { name: name.zh, exact: true })), [first] = lines
  assert.ok(first && lines.length >= 19, `${lines.length} 条线`)
  const laps: Live[] = []
  for (let lap = 0; lap < 4; lap++) {
    // 每换一条线走几帧各不相同，搭到哪一步被打断的都有
    for (const [i, line] of lines.entries()) { await line.click(); await frames(page, (i * 5 + lap * 3) % 8, 50) }
    await first.click()
    for (let i = 0; i < 60; i++) { await frames(page, 2, 250); await page.waitForTimeout(10) }
    laps.push(await live(page))
  }
  t.diagnostic(JSON.stringify(laps))
  const [, second, , last] = laps
  assert.ok(second && last && last.textures > 0 && last.programs > 0)
  assert.equal(last.early, 0, '有着色器没编好就删了')
  assert.deepEqual({ textures: last.textures, framebuffers: last.framebuffers, programs: last.programs }, { textures: second.textures, framebuffers: second.framebuffers, programs: second.programs })
  await end()
})
