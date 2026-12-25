import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { frames, look } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'
import { rideAndLook } from './passengers.app.ts'

// 站台乘客的另一半，加上车站造型的依据和资料读不到时怎么办。

const site = useSite(4195, 'passengers'), { visit, shoot } = site

describe('站台乘客和车站造型', { concurrency: 2 }, () => {
  // 露天岛式、浦江线
  for (const id of ['17', 'pujiang']) test(`?ride=${id}：开到下一站，开门上下，关门，暂停就停住`, () => rideAndLook(site, id))

  test('选线页看得到车站造型的依据、限制和来源，写明乘客是虚构的', async () => {
    const { page, end } = await visit('?ride=3')
    await arriveInCab(page)
    await page.keyboard.press('Escape')
    await click(page, '选线')
    await frames(page, 5)
    await click(page, '车站造型依据')
    const words = await page.getByRole('dialog').innerText()
    for (const wanted of ['3 号线：车站造型', '都是示意', '人是虚构的', '宝山路', '候车室的样子是推定', '来源 1', '没有找到造型资料']) assert.ok(words.includes(wanted), wanted)
    await shoot(page, '车站造型依据')
    await end()
  })

  test('造型资料读不到：说明原因，再读一次照常进去', async () => {
    let isBroken = true
    const { page } = await visit('?ride=3', { prepare: (own) => own.route('**/metro-stations-*.json', (route) => (isBroken ? route.abort() : route.continue())) })
    await page.getByText('全网资料没有读到。').waitFor()
    isBroken = false
    await click(page, '再读一次')
    await arriveInCab(page)
    assert.equal((await look(page)).station, '虹口足球场')
    await page.context().close()
  })
})
