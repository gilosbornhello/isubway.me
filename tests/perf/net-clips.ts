import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { look } from '../e2e/metro.app.ts'
import { depart, driveNet, driving, home, press, sampleNet, toChooser, toRoam, turnToPlatform, until, wait, watching, zoomOf, type NetClip } from './net-ride.ts'
import { HUB, NET, ROAM, TRIPS, type NetName } from './net-scene.ts'
import { WARM_UP_S } from './ride.ts'

// 六个片段各怎么走到。从首页进去，采完停在原地，由外面关掉页面。

/** 换到选线页，发车，开到稳定车速 */
async function cruise(page: Page, trip: Parameters<typeof depart>[1], kmh = 74): Promise<void> {
  await toChooser(page)
  await depart(page, trip)
  await driveNet(page, (seen) => seen.kmh >= kmh)
}
/** 西渡还有 1350 m 时读数从 1.4 km 跳到 1.3 km，再走 100 m 跳到 1.2 km：这一段正好热身 5 秒，接着就是主桥北端 */
const BRIDGE_WARM_M = 1300, BRIDGE_CUE_M = 1200, BRIDGE_KMH = 71

export type Reach = (page: Page, shoot?: (name: string) => Promise<unknown>) => Promise<NetClip[]>
export const REACH: Readonly<Record<string, Reach>> = {
  async [NET.tunnel](page) {
    await cruise(page, TRIPS.tunnel)
    return [await sampleNet(page, NET.tunnel, driving(page))]
  },
  async [NET.elevated](page) {
    await cruise(page, TRIPS.elevated)
    return [await sampleNet(page, NET.elevated, driving(page))]
  },
  async [NET.bridge](page) {
    await toChooser(page)
    await depart(page, TRIPS.bridge)
    await driveNet(page, ({ distanceM }) => distanceM === BRIDGE_WARM_M, { cruiseKmh: BRIDGE_KMH, everyMs: 50 })
    const fromMs = Date.now()
    await driveNet(page, ({ distanceM }) => distanceM === BRIDGE_CUE_M, { cruiseKmh: BRIDGE_KMH, everyMs: 50 })
    assert.ok(Date.now() - fromMs > (WARM_UP_S - 0.3) * 1000, '热身不够')
    return [await sampleNet(page, NET.bridge, driving(page, { cruiseKmh: BRIDGE_KMH }), 0)]
  },
  async [NET.stop](page, shoot) {
    await toChooser(page)
    await depart(page, TRIPS.stop)
    const isOpen = await driveNet(page, ({ label, station, distanceM }) => label === '停在' && station === HUB && distanceM === null)
    assert.equal(isOpen.dialog, null)
    const letGo = await turnToPlatform(page), inCab = await sampleNet(page, NET.stop, watching())
    await shoot?.(NET.stop)
    await letGo()
    await page.keyboard.press('KeyC')
    await until(page, async () => await zoomOf(page) > 10, '到车外')
    return [inCab, await sampleNet(page, NET.stopOutside, watching())]
  },
  async [NET.chase](page) {
    await toRoam(page)
    await page.locator('.atlas-lines').getByRole('button', { name: ROAM.line }).first().click()
    await page.locator('.atlas-routes').getByRole('button', { name: ROAM.route, exact: true }).click()
    await page.locator('.atlas-stops').getByRole('button', { name: ROAM.station, exact: true }).click()
    await press(page, '回到车头')
    await until(page, async () => { const zoom = await zoomOf(page); return zoom > 0 && zoom < 30 }, '跟车视角')
    await wait(1500) // 镜头停稳
    await press(page, '播放')
    return [await sampleNet(page, NET.chase, watching())]
  },
  async [NET.whole](page) {
    await toRoam(page)
    await until(page, async () => await zoomOf(page) === 100, '拉到最远')
    await press(page, '播放')
    return [await sampleNet(page, NET.whole, watching())]
  },
}
export const NAMES = Object.keys(REACH) as NetName[]
export { home, look }
