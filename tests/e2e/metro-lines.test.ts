import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { berthOf, createRoutePath, isTrough } from '../../src/world/exterior-path.ts'
import { labelFaults, openHome } from './city.app.ts'
import { begin, enterMetro, frames, look, pick, pilot } from './metro.app.ts'
import { readRise } from '../../tools/city-rise.ts'

// 各种线路都用键盘真开一段：高架、环线、支线终点、下地坡道、浦江线、小窗口。几页同时开，互不相干。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/metro-lines` : null
// 数据包已由 data:check 校验
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai'))
const nameOf = (id: string | undefined): string => network.stations.find((station) => station.id === id)?.name.zh ?? assert.fail(`没有 ${id}`)
/** 顺着走第一处下地的引道，和它前后两站 */
function firstDescent(id: string) {
  const route = routes.route(id), path = createRoutePath(route, heights.along(id)), { stops } = route.info
  for (let m = 6; m < route.lengthM; m += 6) {
    if (!isTrough(path, m) || isTrough(path, m - 6) || path.frame.at(m + 30).y > path.frame.at(m).y) continue
    let endM = m
    while (isTrough(path, endM)) endM += 6
    const next = stops.findIndex((stop) => stop.m > endM), stop = stops[next] ?? assert.fail()
    return { from: nameOf(stops[next - 1]?.station), startsM: stop.m - m, endsM: stop.m - endM }
  }
  return assert.fail(`${id} 没有下地的地方`)
}

let server: PreviewServer | undefined
let browser: Browser | undefined
before(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
/** 有的按钮名字后面还跟着键名 */
const click = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}\\s*(C|Esc)?$`) }).first().click({ timeout: 5000 })
const zoomOf = async (page: Page) => Number(await page.getByRole('slider', { name: '镜头远近' }).getAttribute('aria-valuenow'))
async function open(size = { width: 1440, height: 900 }) {
  const opened = await openHome(browser, size)
  await enterMetro(opened.page)
  return { ...opened, async end() { assert.deepEqual(opened.problems, []); await opened.context.close() } }
}
/** 从起点关门、起步，开到离下一站这么远 */
const driveTo = (page: Page, distanceM: number) => pilot(page, (seen) => seen.kmh > 0 && seen.distanceM !== null && seen.distanceM <= distanceM)

describe('全网驾驶：各种线路', { concurrency: 3 }, () => {
  test('3 号线高架：开着车从驾驶室拉到全城再回来，一直能控制', async () => {
    const { page, end } = await open()
    await pick(page, { line: '3 号线', route: '上海南站 → 江杨北路', from: '虹口足球场' })
    await begin(page)
    await driveTo(page, 900)
    await shoot(page, '3号线-1驾驶室')
    let last = await look(page)
    for (const [name, shot] of [['看车外', '2跟车'], ['看街区', '3街区'], ['看全城', '4全城']] as const) {
      await click(page, name)
      await frames(page, 14)
      const now = await look(page)
      assert.ok(now.station === last.station && (now.distanceM ?? 0) < (last.distanceM ?? 0), `${name} 时车停了或跳了：${JSON.stringify([last, now])}`)
      assert.deepEqual(await labelFaults(page), [])
      last = now
      await shoot(page, `3号线-${shot}`)
    }
    // 在全城画面里照样拉制动
    await page.keyboard.press('KeyX')
    for (let i = 0; i < 8; i++) await page.keyboard.press('KeyS')
    await frames(page, 15)
    assert.ok((await look(page)).kmh < last.kmh, '车外制动不管用')
    await page.keyboard.press('Digit0')
    await frames(page, 20)
    assert.equal(await zoomOf(page), 0)
    const next = await pilot(page, ({ canClose }) => canClose)
    assert.equal(next.station, '赤峰路')
    await end()
  })

  test('4 号线：从任一站绕一圈，终点就是起点', async () => {
    const { page, end } = await open()
    await pick(page, { line: '4 号线', route: '内圈', from: '宜山路' })
    await shoot(page, '4号线-1选车')
    await begin(page)
    assert.match((await look(page)).count, /^第 1 \/ 27 站/)
    const next = await pilot(page, ({ canClose, station }) => canClose && station !== '宜山路')
    assert.match(next.count, /^第 2 \/ 27 站/)
    await shoot(page, '4号线-2到站')
    await end()
  })

  test('11 号线花桥支线：开到花桥，有终点画面，能反方向开回来', async () => {
    const { page, end } = await open(), stops = routes.route('11-disney-resort-to-huaqiao').info.stops
    await pick(page, { line: '11 号线', route: '迪士尼 → 花桥', from: nameOf(stops.at(-2)?.station) })
    await begin(page)
    await driveTo(page, 500)
    await shoot(page, '11号线-1去花桥')
    const over = await pilot(page, () => false)
    assert.equal(over.dialog, '花桥到了')
    await shoot(page, '11号线-2终点')
    await click(page, '反方向开')
    await frames(page, 5)
    const back = await look(page)
    assert.deepEqual([back.dialog, back.station, back.count.startsWith(`第 1 / ${stops.length} 站`)], [null, '花桥', true])
    await end()
  })

  test('1 号线从高架下到地下：引道、洞口、隧道', async () => {
    const { page, end } = await open(), { from, startsM, endsM } = firstDescent('1-fujin-road-to-xinzhuang')
    await pick(page, { line: '1 号线', route: '富锦路 → 莘庄', from })
    await begin(page)
    for (const [distanceM, name] of [[startsM + 120, '1坡道前'], [(startsM + endsM) / 2, '2引道'], [endsM + 25, '3洞口'], [endsM - 60, '4隧道']] as const) {
      assert.ok((await driveTo(page, distanceM)).distanceM)
      await shoot(page, `1号线下地-${name}`)
    }
    await page.keyboard.press('Escape')
    await click(page, '从上一站重新发车')
    await frames(page, 3)
    await driveTo(page, (startsM + endsM) / 2 + 60)
    await click(page, '看车外')
    await frames(page, 12)
    await shoot(page, '1号线下地-5跟车')
    await end()
  })

  // 地图上林恒路在地面、从隧道顶上过，芦恒路是地下二层，所以坡在站外就下完了。挡墙让到站台外面，上海没有这样的站，由 tests/unit/trough-walls.test.ts 查
  test('8 号线芦恒路：先下坡进洞，再进站', async () => {
    const id = '8-shendu-highway-to-shiguang-road', route = routes.route(id), path = createRoutePath(route, heights.along(id)), { stops } = route.info
    const at = stops.findIndex(({ station }) => nameOf(station) === '芦恒路'), stopM = stops[at]?.m ?? assert.fail(), lastM = stops[at - 1]?.m ?? assert.fail(), edgeM = stopM - berthOf(shapeOf(fleetOf(id))).behindM
    const open6M = Array.from({ length: Math.floor((stopM - lastM) / 6) }, (_, i) => lastM + i * 6).filter((m) => isTrough(path, m)), { page, end } = await open()
    assert.ok(open6M.length > 0, '进站前没有敞口的坡道')
    assert.ok((open6M.at(-1) ?? Infinity) + 6 < edgeM, `敞口到 ${open6M.at(-1)}，站台从 ${edgeM} 起`)
    assert.ok(path.groundY - path.frame.at(edgeM).y > 5, '站台起点还没进洞')
    await pick(page, { line: '8 号线', route: '沈杜公路 → 市光路', from: nameOf(stops[at - 1]?.station) })
    await begin(page)
    await driveTo(page, 350)
    await shoot(page, '8号线-1下坡')
    const next = await pilot(page, ({ canClose, station }) => canClose && station === nameOf(stops[at]?.station))
    assert.equal(next.kmh, 0)
    await shoot(page, '8号线-2停站')
    await click(page, '看车外')
    await frames(page, 12)
    await shoot(page, '8号线-3跟车')
    await end()
  })

  test('浦江线：说明是示意体验；开辅助也要自己起步，到终点能换线', async () => {
    const { page, end } = await open()
    await pick(page, { line: '浦江线', route: '沈杜公路 → 汇臻路' })
    assert.notEqual(await page.locator('.metro-line-note').textContent(), '')
    await shoot(page, '浦江线-1选车')
    await pick(page, { line: '浦江线', route: '汇臻路 → 沈杜公路', from: nameOf(routes.route('pujiang-huizhen-road-to-shendu-highway').info.stops.at(-2)?.station) })
    await begin(page)
    await page.keyboard.press('KeyG')
    await driveTo(page, 420)
    await shoot(page, '浦江线-2行驶')
    // 松开手柄惰行，一下制动也不拉，交给辅助进站
    await page.keyboard.press('KeyX')
    for (let i = 0; i < 900 && !(await look(page)).message.startsWith('停准了'); i++) await frames(page, 1)
    assert.match((await look(page)).message, /停准了/)
    const over = await pilot(page, () => false)
    assert.equal(over.dialog, '沈杜公路到了')
    await page.getByRole('dialog').getByRole('button', { name: /8 号线/ }).click()
    await frames(page, 3)
    assert.equal(await page.locator('.atlas-title').textContent(), '8 号线')
    await end()
  })

  test('1024×640：选车、驾驶台、车外和暂停都放得下，互不遮挡', async () => {
    const { page, end } = await open({ width: 1024, height: 640 })
    const faults = () => page.evaluate(`(() => {
      const shown = [...document.querySelectorAll('.metro button, .metro .hud-message, .metro-top > *, .metro-summary')].filter((node) => node.getClientRects().length > 0 && !node.closest('.atlas-stops, .metro-pick'))
      const box = (node) => node.getBoundingClientRect(), name = (node) => node.className + ' ' + node.textContent.slice(0, 12)
      const out = shown.filter((node) => { const b = box(node); return b.left < -1 || b.top < -1 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1 }).map((node) => name(node) + ' 出屏幕')
      const hits = shown.flatMap((one, i) => shown.slice(i + 1).filter((two) => { const a = box(one), b = box(two); return !one.contains(two) && !two.contains(one) && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1 }).map((two) => name(one) + ' 压着 ' + name(two)))
      return [...out, ...hits]
    })()`)
    await pick(page, { line: '10 号线', route: '新江湾城 → 航中路', from: '豫园' })
    await frames(page, 10)
    await shoot(page, '小窗口-1选车')
    assert.deepEqual(await faults(), [])
    await begin(page)
    await driveTo(page, 400)
    await shoot(page, '小窗口-2驾驶室')
    assert.deepEqual(await faults(), [])
    await click(page, '看车外')
    await frames(page, 14)
    await shoot(page, '小窗口-3车外')
    assert.deepEqual(await faults(), [])
    await page.keyboard.press('Escape')
    await shoot(page, '小窗口-4暂停')
    await end()
  })
})
