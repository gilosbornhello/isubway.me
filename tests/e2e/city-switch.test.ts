import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { CITIES, openCities } from '../../src/line/cities.ts'
import { COUNTERS, used } from './city.app.ts'
import { look, pilot } from './metro.app.ts'
import { arriveInCab, click, openMoscow, useSite } from './metro-rides.app.ts'

// 几座城：首页怎么选、怎么来回、从链接直接进、写错城市；深圳的界面只说深圳的话，只读深圳的资料。生产构建、真 Chrome。

const { visit, shoot, origin } = useSite(4196, 'city-switch')
/** 车站造型几座城内容逐字节相同，构建时合成一份，落在头一座城的目录里 */
const SAME = /\/metro-stations-[\w-]+\.json$/
const SIZES = [{ width: 1440, height: 900 }, { width: 740, height: 360 }] as const
/** 大字号存在设置里，两座城共用 */
const largeText = (page: Page) => page.addInitScript(() => { if (!localStorage.getItem('itrain:v1:settings')) localStorage.setItem('itrain:v1:settings', JSON.stringify({ largeText: true })) })
const openPick = async (page: Page) => { await page.locator('.home-city').click(); await page.locator('dialog.city-pick').waitFor() }
const cityKey = (page: Page, name: string) => page.locator('dialog.city-pick').getByRole('button', { name, exact: true })
const pickCity = async (page: Page, name: string) => { await openPick(page); await cityKey(page, name).click() }
const titled = (page: Page, name: string) => page.getByRole('heading', { name: `${name}轨道交通` }).waitFor()
const faultsOf = (page: Page) => page.locator('.start').evaluate((root) => {
  const out = root.scrollWidth > root.clientWidth ? ['横滚'] : [], [row, title] = ['.home-city', '.home-hero h1'].map((name) => { const node = root.querySelector(name), range = document.createRange(); if (!node) return undefined; range.selectNodeContents(node); return range.getBoundingClientRect() }) // 标题占满一行，只量字
  if (row && title && row.left < title.left + title.width && title.left < row.right && row.top < title.bottom && title.top < row.bottom) out.push('城市压住标题')
  for (const key of root.querySelectorAll('.home-key')) if (key.scrollWidth > key.clientWidth) out.push(`字出框：${key.textContent}`)
  for (const node of root.querySelectorAll('button, p, h1, h2, span, strong')) {
    const { width, height } = node.getBoundingClientRect(), words = node.textContent?.trim()
    if (!words || width === 0) continue
    if (Number.parseFloat(getComputedStyle(node).fontSize) < 12.9) out.push(`字太小：${words}`)
    if (node instanceof HTMLElement && !node.closest('.home-keys') && node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0) out.push(`裁字：${words}`)
    if (node.tagName === 'BUTTON' && (height < 44 || width < 44)) out.push(`太小：${words}`)
  }
  return out
})

describe('换城', { concurrency: 2 }, () => {
  for (const [name, query] of [['上海', ''], ['深圳', '?city=shenzhen'], ['广州', '?city=guangzhou'], ['北京', '?city=beijing'], ['东京', '?city=tokyo'], ['纽约', '?city=newyork'], ['莫斯科', '?city=moscow']] as const) test(`${name}首页：两种尺寸、大字号，主按钮都在第一屏，换城键不压标题`, async () => {
    for (const isLarge of [false, true]) {
      const { page, end } = await visit(query, { prepare: async (own) => { if (name === '莫斯科') await openMoscow(own); if (isLarge) await largeText(own) } })
      await titled(page, name)
      assert.equal(await page.getByRole('button', { name: `换城市，现在是${name}` }).innerText(), `城市 ${name} · 换城`)
      for (const size of SIZES) {
        await page.setViewportSize(size)
        assert.deepEqual(await faultsOf(page), [], `${size.width}×${size.height}${isLarge ? ' 大字号' : ''}`)
        const main = await page.locator('.start-metro').boundingBox()
        assert.ok(main && main.y >= 0 && main.y + main.height <= size.height, `主按钮在 ${JSON.stringify(main)}`)
        await shoot(page, `${name}-${size.width}x${size.height}${isLarge ? '-大字号' : ''}`)
      }
      await end()
    }
  })

  test('深圳首页：没有三站挑战，17 条线都有短程；只读深圳的资料，不出现上海的话', async () => {
    const { page, asked, end } = await visit('?city=shenzhen')
    await titled(page, '深圳')
    assert.equal(await page.locator('.start-trial, .start-begin').count(), 0)
    assert.equal(await page.locator('.home-keys button').count(), 17)
    assert.equal(await page.evaluate(() => document.activeElement?.className.includes('start-metro')), true, '键盘先到主按钮')
    assert.equal((await page.locator('.start').innerText()).replace(/^\s*上海\s*$/gm, '').includes('上海'), false)
    assert.match(await page.locator('.start-foot').innerText(), /限速按弯道半径推定，坡度没有查到/)
    assert.deepEqual(asked.filter((url) => /\/city\/shanghai\/|skyline-(?!plain)/.test(url)), [])
    await click(page, '资料来源')
    const list = page.locator('.source-list')
    await list.getByText('深圳地铁6号线', { exact: true }).waitFor()
    assert.match(await list.innerText(), /OpenStreetMap contributors/)
    await end()
  })

  test('上海首页不读别的城的任何文件；写错城市回到上海，说一次，刷新不再说', async () => {
    const { page, asked, end } = await visit('?city=nowhere&ride=3')
    await titled(page, '上海')
    await page.getByText('没有这座城市，先打开上海。').waitFor()
    assert.equal(page.url(), `${origin}/`)
    await page.reload()
    await titled(page, '上海')
    assert.equal(await page.locator('.home-missing').count(), 0)
    assert.deepEqual(asked.filter((url) => /shenzhen|guangzhou|beijing|tokyo|newyork/.test(url)), [])
    await end()
  })

  test('来回换城三次，内存不一直涨；回到上海还是原来的地址', { timeout: 120_000 }, async (t) => {
    const { page, end } = await visit()
    const cdp = await page.context().newCDPSession(page), sizes: number[] = []
    for (let i = 0; i < 3; i++) {
      await pickCity(page, '深圳')
      await titled(page, '深圳')
      assert.equal(page.url(), `${origin}/?city=shenzhen`)
      await pickCity(page, '上海')
      await titled(page, '上海')
      assert.equal(page.url(), `${origin}/`)
      await cdp.send('HeapProfiler.collectGarbage')
      sizes.push((await cdp.send('Runtime.getHeapUsage')).usedSize / 2 ** 20)
    }
    t.diagnostic(`三次回到上海：${sizes.map((size) => size.toFixed(1)).join('、')} MB`)
    assert.ok((sizes[2] ?? Infinity) < (sizes[0] ?? 0) * 1.1 + 1, sizes.join())
    await end()
  })

  test('直达深圳 6 号线：进驾驶室，资料条写坡度未知、限速推定；退出仍在深圳', { timeout: 60_000 }, async () => {
    const { page, asked, end } = await visit('?city=shenzhen&ride=6', { size: { width: 1280, height: 720 } })
    await arriveInCab(page)
    assert.equal((await look(page)).station, '光明大街')
    await page.keyboard.down('Tab')
    await page.clock.fastForward(100)
    const strip = await page.locator('.strip-list').innerText()
    assert.match(strip, /坡度[^]*未知/)
    assert.match(strip, /限速[^]*推定/)
    await shoot(page, '深圳-6-驾驶室')
    await page.keyboard.up('Tab')
    await page.keyboard.press('KeyC')
    await page.clock.fastForward(3000)
    await shoot(page, '深圳-6-车外')
    assert.deepEqual(asked.filter((url) => /\/city\/shanghai\//.test(url)), [])
    await end()
  })

  test('只收了一段的线：选线页和资料条都写实际通到哪里，别的线不写', { timeout: 60_000 }, async () => {
    // 开了的城里还没有这样的线，给深圳 6 号线的清单添一句
    const said = '实际已通到南昌东站，东延 9 站还没收，这里先开到辛家庵'
    const prepare = (page: Page) => page.route(/\/city\/shenzhen\/manifest[^/]*\.json/, async (route) => {
      const response = await route.fetch(), manifest = await response.json() as Record<string, unknown>
      await route.fulfill({ response, json: { ...manifest, partial: { 6: said } } })
    })
    for (const [size, touch] of [[{ width: 1280, height: 720 }, false], [{ width: 740, height: 360 }, true]] as const) {
      const drive = await visit('?city=shenzhen&ride=6', { size, touch, prepare })
      await arriveInCab(drive.page)
      await (touch ? drive.page.locator('.strip-key').tap() : drive.page.keyboard.down('Tab'))
      await drive.page.clock.fastForward(100)
      const line = drive.page.locator('.strip-list').getByText(said)
      await line.waitFor()
      const box = await line.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height, `资料条放得下 ${size.width}`)
      const [list, view] = await Promise.all(['.strip-list', '.metro .hud'].map((own) => drive.page.locator(own).first().boundingBox()))
      if (touch) assert.ok(list && view && list.y + list.height <= view.y + view.height, '手机上整张资料条都看得到')
      await shoot(drive.page, `只收了一段-资料条-${size.width}`)
      if (!touch) await drive.page.keyboard.up('Tab')
      await drive.end()
      const pick = await visit('?city=shenzhen&ride=network', { size, touch, prepare })
      await arriveInCab(pick.page)
      const lines = pick.page.locator('.metro-pick .atlas-lines button'), note = pick.page.locator('.metro-panel').getByText(said)
      await lines.filter({ hasText: /^6$/ }).click()
      await note.waitFor()
      await shoot(pick.page, `只收了一段-选线-${size.width}`)
      assert.equal(await pick.page.getByRole('button', { name: '开这趟车' }).isEnabled(), true)
      await lines.filter({ hasText: /^1$/ }).click()
      assert.equal(await note.count(), 0)
      await pick.end()
    }
  })

  test('深圳选线页：17 条线逐条说清推定的几样，开门侧没定论的写出来', { timeout: 60_000 }, async () => {
    const { page, end } = await visit('?city=shenzhen&ride=network', { size: { width: 1280, height: 720 } })
    await arriveInCab(page)
    const lines = page.locator('.metro-pick .atlas-lines button')
    assert.equal(await lines.count(), 17)
    for (let i = 0; i < 17; i++) {
      await lines.nth(i).click()
      assert.match(await page.locator('.metro-line-note').innerText(), /坡度没有查到，按平路开。限速按弯道半径推定。司机台是示意，不是这批车的样子。/)
      assert.equal(await page.getByRole('button', { name: '开这趟车' }).isEnabled(), true)
    }
    await shoot(page, '深圳-选线')
    assert.doesNotMatch(await page.locator('.metro-panel').innerText(), /上海/)
    await end()
  })

  test('广州首页和选线页：24 条线都有短程、都能开；来源页写明查到哪一天；不出现上海和深圳', { timeout: 60_000 }, async () => {
    const { page, asked, end } = await visit('?city=guangzhou')
    await titled(page, '广州')
    assert.equal(await page.locator('.home-keys button').count(), 24)
    assert.doesNotMatch((await page.locator('.start').innerText()).replace(/^\s*(上海|深圳)\s*$/gm, ''), /上海|深圳/)
    await click(page, '资料来源')
    await page.locator('.source-list').getByText('资料截至 2026 年 12 月 25 日').waitFor()
    await end()
    const drive = await visit('?city=guangzhou&ride=network', { size: { width: 1280, height: 720 } })
    await arriveInCab(drive.page)
    const lines = drive.page.locator('.metro-pick .atlas-lines button')
    assert.equal(await lines.count(), 24)
    for (let i = 0; i < 24; i++) {
      await lines.nth(i).click()
      assert.equal(await drive.page.getByRole('button', { name: '开这趟车' }).isEnabled(), true)
    }
    await shoot(drive.page, '广州-选线')
    assert.doesNotMatch(await drive.page.locator('.metro-panel').innerText(), /上海|深圳/)
    assert.deepEqual([...asked, ...drive.asked].filter((url) => /\/city\/(shanghai|shenzhen)\//.test(url) && !SAME.test(url)), [])
    await drive.end()
  })

  test('北京首页和选线页：27 条线能开，S1 线先只能看并说明原因；八通线点了就是 1 号线贯通的车；不出现别的城', { timeout: 60_000 }, async () => {
    const { page, asked, end } = await visit('?city=beijing')
    await titled(page, '北京')
    assert.equal(await page.locator('.home-keys button').count(), 27)
    assert.match(await page.locator('.start').innerText(), /28 条线路/)
    assert.doesNotMatch((await page.locator('.start').innerText()).replace(/^\s*(上海|深圳|广州)\s*$/gm, ''), /上海|深圳|广州/)
    await click(page, '资料来源')
    await page.locator('.source-list').getByText('资料截至 2026 年 12 月 25 日').waitFor()
    await end()
    const drive = await visit('?city=beijing&ride=network', { size: { width: 1280, height: 720 } })
    await arriveInCab(drive.page)
    const lines = drive.page.locator('.metro-pick .atlas-lines button'), begin = drive.page.getByRole('button', { name: '开这趟车' }), panel = drive.page.locator('.metro-panel')
    assert.equal(await lines.count(), 28)
    for (let i = 0; i < 28; i++) {
      await lines.nth(i).click()
      assert.equal(await begin.isEnabled(), i < 27)
      assert.equal(await lines.nth(i).getAttribute('aria-pressed'), 'true')
    }
    await panel.getByText('先只能看：车浮在轨道上，没有轮子').waitFor()
    await shoot(drive.page, '北京-只能看')
    await drive.page.getByRole('button', { name: '按时刻表开' }).click()
    assert.equal(await begin.isVisible(), true, '按时刻表也开不走')
    await lines.nth(1).click()
    await panel.getByText('1 号线、八通线').waitFor()
    await shoot(drive.page, '北京-选线')
    assert.doesNotMatch(await panel.innerText(), /上海|深圳|广州/)
    assert.deepEqual([...asked, ...drive.asked].filter((url) => /\/city\/(shanghai|shenzhen|guangzhou)\//.test(url) && !SAME.test(url)), [])
    await drive.end()
  })

  test('东京首页和选线页：14 行线都能开，都厅前两次停各选各的，站名带假名；不出现别的城', { timeout: 60_000 }, async () => {
    const { page, asked, end } = await visit('?city=tokyo')
    await titled(page, '东京')
    assert.equal(await page.locator('.home-keys button').count(), 14)
    assert.match(await page.locator('.start').innerText(), /14 条地铁/)
    assert.doesNotMatch((await page.locator('.start').innerText()).replace(/^\s*(上海|深圳|广州|北京)\s*$/gm, ''), /上海|深圳|广州|北京/)
    await click(page, '资料来源')
    await page.locator('.source-list').getByText('直通的车没有做').waitFor()
    await page.locator('.source-list').getByText('地标只画了一部分').waitFor()
    assert.equal(await page.getByText('tochomae').count(), 0, '来源页看不出两个编号')
    await click(page, '关闭')
    await page.getByRole('button', { name: /^练习和值守/ }).click()
    await page.getByText('这座城没有查到平时全自动开的线').waitFor()
    assert.equal(await page.locator('.practice-post').count(), 0)
    await end()
    const drive = await visit('?city=tokyo&ride=network', { size: { width: 1280, height: 720 } })
    await arriveInCab(drive.page)
    const lines = drive.page.locator('.metro-pick .atlas-lines button'), begin = drive.page.getByRole('button', { name: '开这趟车' }), panel = drive.page.locator('.metro-panel')
    assert.equal(await lines.count(), 14)
    for (let i = 0; i < 14; i++) {
      await lines.nth(i).click()
      assert.ok(await begin.isEnabled())
      assert.equal(await lines.nth(i).getAttribute('aria-pressed'), 'true')
    }
    const same = panel.getByRole('button', { name: /^都厅前/ }).and(drive.page.locator('.atlas-stop'))
    assert.equal(await same.count(), 2)
    await panel.getByText('とちょうまえ').first().waitFor()
    await same.nth(1).click()
    assert.deepEqual([await same.nth(0).getAttribute('aria-current'), await same.nth(1).getAttribute('aria-current')], [null, 'location'], '从第二次停的地方出发')
    await shoot(drive.page, '东京-选线')
    assert.doesNotMatch(await panel.innerText(), /上海|深圳|广州|北京/)
    assert.deepEqual([...asked, ...drive.asked].filter((url) => /\/city\/(shanghai|shenzhen|guangzhou|beijing)\//.test(url) && !SAME.test(url)), [])
    await drive.end()
  })

  test('纽约首页和选线页：30 个车次都能开，快车写尖括号；两家署名都看得到；不出现别的城', { timeout: 60_000 }, async () => {
    const { page, asked, end } = await visit('?city=newyork')
    await titled(page, '纽约')
    assert.equal(await page.locator('.home-keys button').count(), 30)
    assert.match(await page.locator('.start').innerText(), /30 个车次[^]*MTA 开放数据[^]*OpenStreetMap contributors/)
    assert.doesNotMatch(await page.locator('.start').innerText(), /上海|深圳|广州|北京|东京/)
    await click(page, '资料来源')
    const list = page.locator('.source-list')
    await list.getByText('只做工作日白天的走法').waitFor()
    await list.getByText('© OpenStreetMap contributors', { exact: true }).first().waitFor()
    await list.getByText('线路走向和站位来自上面这一家').waitFor()
    await shoot(page, '纽约-来源')
    await click(page, '关闭')
    await end()
    const drive = await visit('?city=newyork&ride=network', { size: { width: 1280, height: 720 } })
    await arriveInCab(drive.page)
    const lines = drive.page.locator('.metro-pick .atlas-lines button'), begin = drive.page.getByRole('button', { name: '开这趟车' })
    assert.equal(await lines.count(), 30)
    for (let i = 0; i < 30; i++) {
      await lines.nth(i).click()
      assert.ok(await begin.isEnabled())
    }
    assert.deepEqual((await lines.allInnerTexts()).filter((own) => own.startsWith('<')), ['<6>', '<7>', '<F>'])
    await shoot(drive.page, '纽约-选线')
    assert.doesNotMatch(await drive.page.locator('.metro-panel').innerText(), /上海|深圳|广州|北京|东京/)
    assert.deepEqual([...asked, ...drive.asked].filter((url) => /\/city\/(shanghai|shenzhen|guangzhou|beijing|tokyo)\//.test(url) && !SAME.test(url)), [])
    await drive.end()
  })

  test('莫斯科首页和选线页：18 条线都能开，支线带俄文字母；资料条列出中央环线的几种最高速度；不出现别的城', { timeout: 60_000 }, async () => {
    const { page, asked, end } = await visit('?city=moscow', { prepare: openMoscow })
    await titled(page, '莫斯科')
    assert.equal(await page.locator('.home-keys button').count(), 18)
    assert.match(await page.locator('.start').innerText(), /OpenStreetMap contributors/)
    assert.doesNotMatch(await page.locator('.start').innerText(), /上海|深圳|广州|北京|东京|纽约/)
    await click(page, '资料来源')
    await page.locator('.source-list').getByText('中央直径线是市郊铁路，没有收').waitFor()
    await shoot(page, '莫斯科-来源')
    await click(page, '关闭')
    await end()
    const drive = await visit('?city=moscow&ride=network', { prepare: openMoscow, size: { width: 1280, height: 720 } })
    await arriveInCab(drive.page)
    const lines = drive.page.locator('.metro-pick .atlas-lines button'), begin = drive.page.getByRole('button', { name: '开这趟车' })
    assert.equal(await lines.count(), 18)
    for (let i = 0; i < 18; i++) {
      await lines.nth(i).click()
      assert.ok(await begin.isEnabled())
    }
    assert.deepEqual((await lines.allInnerTexts()).filter((own) => !/^\d+$/.test(own)), ['4А', '8А', '环铁'])
    await shoot(drive.page, '莫斯科-选线')
    assert.doesNotMatch(await drive.page.locator('.metro-panel').innerText(), /上海|深圳|广州|北京|东京|纽约/)
    assert.deepEqual([...asked, ...drive.asked].filter((url) => /\/city\/(shanghai|shenzhen|guangzhou|beijing|tokyo|newyork)\//.test(url) && !SAME.test(url)), [])
    await drive.end()
    const ring = await visit('?city=moscow&ride=mcc', { prepare: openMoscow, size: { width: 1280, height: 720 } })
    await arriveInCab(ring.page)
    await ring.page.keyboard.down('Tab')
    await ring.page.clock.fastForward(100)
    assert.match(await ring.page.locator('.strip-list').innerText(), /最高速度[^]*80、110、120 km\/h，这里按 110 开[^]*推定/)
    await shoot(ring.page, '莫斯科-中央环线资料')
    await ring.end()
  })

  test('莫斯科先不开放：地址里写了也是上海，说一次；选城里没有它，不读它的资料', async () => {
    const { page, asked, end } = await visit('?city=moscow')
    await titled(page, '上海')
    await page.getByText('没有这座城市，先打开上海。').waitFor()
    await openPick(page)
    assert.equal(await cityKey(page, '上海').count(), 1)
    assert.equal(await cityKey(page, '莫斯科').count(), 0)
    assert.deepEqual(asked.filter((url) => /\/city\/moscow\//.test(url) && !SAME.test(url)), [])
    await end()
  })

  test('选城：按地区分组只列能开的城，三十座在 667 和 740 宽也不用滚；点一下就换', async () => {
    const { page, end } = await visit('?city=tokyo', { prepare: largeText })
    await titled(page, '东京')
    await openPick(page)
    const names = (region: string) => page.locator('dialog.city-pick').getByRole('group', { name: region }).getByRole('button').allInnerTexts()
    assert.deepEqual(await names('中国'), CITIES.filter(({ region, isOpen }) => isOpen && region === '中国').map(({ name }) => name))
    assert.equal((await names('中国'))[0], '上海')
    assert.equal(await page.locator('dialog.city-pick .city-key').count(), openCities().length)
    assert.equal(await cityKey(page, '东京').getAttribute('aria-pressed'), 'true')
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '东京', '一打开就在现在这座上')
    // 还没有开放的，照现有的键添上名字来量，凑满三十座
    await page.evaluate(() => {
      for (const [region = '', names = ''] of [['中国', '成都 武汉 西安 杭州 南京 苏州 无锡 宁波 合肥 南昌 沈阳 贵阳 长沙 济南 昆明 福州 香港'], ['亚洲', '大阪 首尔 新加坡 曼谷 吉隆坡'], ['欧洲', '伦敦 莫斯科'], ['美洲', '纽约']]) {
        const row = document.querySelector(`.city-group[aria-label="${region}"] .city-keys`) ?? document.querySelector('.city-group[aria-label="亚洲"]')?.cloneNode(true) as HTMLElement, isNew = !row.isConnected, keys = isNew ? row.querySelector('.city-keys') : row, key = keys?.querySelector('button')?.cloneNode() as HTMLElement
        if (isNew) { row.setAttribute('aria-label', region); (row.firstElementChild ?? row).textContent = region; keys?.replaceChildren(); document.querySelector('.city-list')?.append(row) }
        key.setAttribute('aria-pressed', 'false')
        for (const name of names.split(' ')) if (![...keys?.children ?? []].some((own) => own.textContent === name)) { const own = key.cloneNode() as HTMLElement; own.textContent = name; keys?.append(own) }
      }
    })
    assert.equal(await page.locator('.city-key').count(), 30)
    for (const size of [...SIZES, { width: 667, height: 375 }, { width: 1024, height: 640 }, { width: 844, height: 390 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size)
      const bad = await page.locator('.city-key, .city-close').evaluateAll((keys) => keys.filter((key) => {
        const { left, top, right, bottom, width, height } = key.getBoundingClientRect()
        return width < 44 || height < 44 || left < 0 || top < 0 || right > window.innerWidth || bottom > window.innerHeight || key.scrollWidth > key.clientWidth + 1 || document.elementFromPoint((left + right) / 2, (top + bottom) / 2) !== key
      }).map((key) => key.textContent))
      assert.deepEqual(bad, [], `${size.width}×${size.height}`)
      await shoot(page, `选城三十座-${size.width}x${size.height}`)
    }
    await end()
  })

  test('选城：方向键走得到，回车换城，Esc 关掉回到那颗键；手柄十字键和 A 也行', async () => {
    const { page, end } = await visit('?city=shenzhen', { size: { width: 740, height: 360 } })
    await titled(page, '深圳')
    const focused = () => page.evaluate(() => document.activeElement?.textContent), region = () => page.evaluate(() => document.activeElement?.closest('.city-group')?.getAttribute('aria-label'))
    await page.locator('.home-city').focus()
    await page.keyboard.press('Enter')
    await cityKey(page, '深圳').waitFor()
    assert.equal(await focused(), '深圳')
    await page.keyboard.press('ArrowDown')
    assert.notEqual(await region(), '中国', '往下走到下一排')
    await page.keyboard.press('ArrowUp')
    assert.equal(await region(), '中国')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('dialog.city-pick').count(), 0)
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'home-city')
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowRight')
    assert.equal(await focused(), '广州')
    await page.keyboard.press('Enter')
    await titled(page, '广州')
    // 手柄控制器：从主按钮往回走一格是换城键，按 A 打开，再走一格、按 A
    const press = async (index: number) => {
      for (const isDown of [false, true, false]) { // 刚接上就按着的键不算，先松着
        await page.evaluate(([at, down]) => {
          const pads = [{ connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ value: Number(down && i === at), pressed: down && i === at })) }]
          navigator.getGamepads = () => pads as unknown as Gamepad[] // 写成对象的属性，转译会给函数加名字，页面里没有那个工具
          window.dispatchEvent(new Event('gamepadconnected'))
        }, [index, isDown] as const)
        await page.clock.fastForward(100)
        await page.waitForTimeout(50)
      }
    }
    await page.locator('.start-metro').focus()
    await press(12)
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'home-city')
    await press(0)
    await cityKey(page, '广州').waitFor()
    await press(13)
    assert.equal(await focused(), '北京')
    await press(0)
    await titled(page, '北京')
    await end()
  })

  test('记住上次选的城：光开网址就进那座；带城市的网址不改它；选回上海也记住', async () => {
    const { page, end } = await visit()
    await titled(page, '上海')
    await pickCity(page, '东京')
    await titled(page, '东京')
    await page.goto(`${origin}/?city=shenzhen`)
    await titled(page, '深圳')
    await page.goto(`${origin}/`)
    await titled(page, '东京')
    assert.equal(page.url(), `${origin}/?city=tokyo`)
    await page.goto(`${origin}/?city=shanghai`)
    await titled(page, '上海')
    await page.goto(`${origin}/`)
    await titled(page, '东京')
    await pickCity(page, '上海')
    await titled(page, '上海')
    await page.reload()
    await titled(page, '上海')
    assert.equal(page.url(), `${origin}/`)
    await end()
  })

  test('在深圳开一段，换回上海开一段，来回三次：显存里的东西和内存都不一直涨', { timeout: 240_000 }, async (t) => {
    const { page, end } = await visit('', { size: { width: 1280, height: 720 }, prepare: (own) => own.addInitScript(COUNTERS) })
    const cdp = await page.context().newCDPSession(page), seen: Record<'上海' | '深圳', { buffers: number; textures: number; heapMb: number }[]> = { 上海: [], 深圳: [] }
    for (let i = 0; i < 3; i++) for (const [name, key] of [['深圳', '6 号线，'], ['上海', '3 号线，']] as const) {
      await pickCity(page, name)
      await titled(page, name)
      await page.locator('.home-keys').getByRole('button', { name: new RegExp(`^${key}`) }).click()
      await arriveInCab(page)
      const start = (await look(page)).distanceM
      await pilot(page, ({ distanceM, kmh }) => kmh > 40 && distanceM !== null && distanceM !== start)
      await cdp.send('HeapProfiler.collectGarbage')
      seen[name].push({ buffers: (await used(page)).buffers, textures: (await used(page)).textures, heapMb: (await cdp.send('Runtime.getHeapUsage')).usedSize / 2 ** 20 })
      await page.keyboard.press('Escape')
      await click(page, '返回首页')
      await titled(page, name)
    }
    for (const [name, rows] of Object.entries(seen)) {
      t.diagnostic(`${name}：${rows.map(({ buffers, textures, heapMb }) => `缓冲 ${buffers}、贴图 ${textures}、内存 ${heapMb.toFixed(0)} MB`).join('；')}`)
      const [first, , last] = rows
      assert.ok(first && last && last.buffers <= first.buffers * 1.05 && last.textures <= first.textures * 1.05 && last.heapMb <= first.heapMb * 1.1 + 2, `${name}：${JSON.stringify(rows)}`)
    }
    await end()
  })
})
