import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import type { QualityChoice } from '../../src/world/quality.ts'
import type { LampSeen, LightShot, Measured, mouths, Patch } from './metro-light.page.ts'

// 真 Chrome 里的全网灯光：量台面、隧道壁、车灯这些地方的亮度，看灯是不是真的在变。样张留给人看。

const PORT = 5196, shots = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/metro-light` : null
if (shots) mkdirSync(shots, { recursive: true })
const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] }, server: { port: PORT } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 1200, height: 750 } }), problems: string[] = []
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
page.on('pageerror', (e) => problems.push(String(e)))
await page.goto(`http://127.0.0.1:${PORT}`, { waitUntil: 'networkidle' })
after(async () => { await browser.close(); await server.close() })
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => page.evaluate<T>(`import('/tests/e2e/metro-light.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
/** 只量一块 */
const measure = async (shot: LightShot, patch: Patch): Promise<Measured> => (await call<Measured[]>('measure', shot, [patch]))[0] ?? assert.fail()
async function keep(name: string, shot: LightShot): Promise<string> {
  const png = await call<string>('shoot', shot)
  if (shots) writeFileSync(`${shots}/${name}.png`, Buffer.from(png.split(',')[1] ?? '', 'base64'))
  return png
}

/** 按钮和表之间没有字的台面；刻度上的 0 和 10，不含会反光的表圈和指针；车窗正中 */
const DESK: Patch = { x: 0.365, y: 0.72, w: 0.03, h: 0.22 }, DIAL: Patch = { x: 0.425, y: 0.8, w: 0.035, h: 0.07 }, WINDOW: Patch = { x: 0.3, y: 0.1, w: 0.4, h: 0.4 }
const LINE_1 = '1-xinzhuang-to-fujin-road', LINE_3 = '3-shanghai-south-railway-station-to-north-jiangyang-road'
// 停车点往前挪了 93 m，这里多退 93 m，看的还是原来那段隧道；灯隔 10 m 一盏，挪 3 m 就会从两次取样当中漏过去
const TUNNEL: LightShot = { route: LINE_1, station: '1/xujiahui', byM: -593, distanceM: 0, kmh: 40 }
/** 1 号线出莘庄方向的地面段，进洞的地方在这座站后面 */
const OPEN: LightShot = { route: LINE_3, station: '3/hongkou-football-stadium', byM: -300, distanceM: 0, kmh: 40 }

/** 一盏灯自己至少要有这么多个亮点，才算认得出 */
const LAMP_PX = 8

test('搭得起来', async () => { await call('open', 1200, 750) })

test('隧道里灯从台面上扫过；勾了减少闪烁就不扫；表盘的数字一直一样亮', async () => {
  const sweep = async () => { const out: Measured[][] = []; for (let by = 0; by < 10; by += 2) out.push(await call<Measured[]>('measure', { ...TUNNEL, byM: TUNNEL.byM + by }, [DESK, DIAL])); return out }
  const spread = (list: readonly number[]) => Math.max(...list) - Math.min(...list), deskOf = (list: readonly Measured[][]) => list.map(([desk]) => desk?.mean ?? NaN)
  const moving = await sweep()
  await call('setSteady', true)
  const steady = await sweep()
  await call('setSteady', false)
  assert.ok(spread(deskOf(moving)) > 0.006, `台面起伏只有 ${spread(deskOf(moving))}`)
  assert.ok(spread(deskOf(steady)) < spread(deskOf(moving)) * 0.35, `减少闪烁后还有 ${spread(deskOf(steady))} / ${spread(deskOf(moving))}`)
  const [, daylight] = await call<Measured[]>('measure', OPEN, [DESK, DIAL])
  for (const [, dial] of [...moving, ...steady]) assert.ok((dial?.top ?? 0) > (daylight?.top ?? 1) * 0.92, `表盘最亮处只有 ${dial?.top}，露天是 ${daylight?.top}`)
})

test('隧道比露天暗，但不是一片黑：灯旁和灯间分得开；露天的台面和窗外是日光', async () => {
  await keep('驾驶室-隧道', TUNNEL)
  await keep('驾驶室-高架', OPEN)
  const tunnel = await call<Measured[]>('measure', TUNNEL, [DESK, WINDOW]), open = await call<Measured[]>('measure', OPEN, [DESK, WINDOW])
  assert.ok((tunnel[1]?.mean ?? 1) < 0.45 && (tunnel[1]?.mean ?? 0) > 0.06, `隧道 ${tunnel[1]?.mean}`)
  assert.ok((open[1]?.mean ?? 0) > 0.5, `露天 ${open[1]?.mean}`)
  // 一个灯距里的平均，不拿灯正扫过的那一下比
  const desks: number[] = []
  for (let by = 0; by < 10; by += 2) desks.push((await measure({ ...TUNNEL, byM: TUNNEL.byM + by }, DESK)).mean)
  const inTunnel = desks.reduce((sum, own) => sum + own, 0) / desks.length
  assert.ok((open[0]?.mean ?? 0) > inTunnel * 1.15, `台面 ${open[0]?.mean} / ${inTunnel}`)
})

test('画布不透：台面上的字不会露出网页底色', async () => {
  for (const shot of [TUNNEL, OPEN]) assert.equal((await measure(shot, { x: 0, y: 0, w: 1, h: 1 })).clear, 0)
})

test('车外：车头两盏白灯、车尾两盏红灯，露天和地下都认得出；没有整幅变暗', async (t) => {
  // 地下从剖口上面往下看，镜头太低会被路面挡住
  for (const [name, base, look] of [['高架', OPEN, { distanceM: 46, turnRad: 2.75, riseRad: -0.25 }], ['地下', TUNNEL, { distanceM: 60, turnRad: 2.9, riseRad: 0.1 }]] as const) {
    const front: LightShot = { ...base, ...look }, rear: LightShot = { ...base, distanceM: 260, turnRad: 0, riseRad: 0 }
    const [ahead] = await call<Measured[]>('measure', front, [{ x: 0, y: 0, w: 1, h: 1 }]), [behind] = await call<Measured[]>('measure', rear, [{ x: 0, y: 0, w: 1, h: 1 }])
    await keep(`车外-${name}-车头`, front)
    await keep(`车外-${name}-车尾`, rear)
    assert.ok((ahead?.white ?? 0) > 0.00004, `${name}车头白灯 ${ahead?.white}`)
    assert.ok((behind?.red ?? 0) > 0.00002, `${name}车尾红灯 ${behind?.red}`)
    assert.ok((behind?.mean ?? 0) > 0.35, `${name}整幅只有 ${behind?.mean}`)
    // 整幅里的白点可能是路上的白车。所以再逐盏看：灯所在的那一小块要亮，关了光斑就不亮
    for (const [end, shot, first, colour] of [['车头', front, 0, 'white'], ['车尾', rear, 2, 'red']] as const) {
      const lit = await call<LampSeen[]>('lamps', shot, true), dark = await call<LampSeen[]>('lamps', shot, false)
      for (const i of [first, first + 1]) {
        const on = lit[i] ?? assert.fail(), off = dark[i] ?? assert.fail()
        t.diagnostic(`${name}${end}第 ${i - first + 1} 盏在 ${(on.x * 100).toFixed(1)}%、${(on.y * 100).toFixed(1)}%：亮 ${on[colour]} 点，关掉 ${off[colour]} 点`)
        assert.ok(on.x > 0 && on.x < 1 && on.y > 0 && on.y < 1, `${name}${end}的灯不在画面里`)
        assert.ok(on[colour] >= LAMP_PX && on[colour] >= off[colour] + LAMP_PX / 2, `${name}${end}第 ${i - first + 1} 盏亮 ${on[colour]} 点，关掉 ${off[colour]} 点`)
      }
    }
  }
})

test('调画质当场生效：低档画得小，中高档有光晕；来回换不变样，也不丢线路', async () => {
  const seen = new Map<QualityChoice, string>(), sizes = new Map<QualityChoice, readonly number[]>()
  for (const quality of ['low', 'medium', 'high', 'auto'] as const) {
    await call('setQuality', quality)
    seen.set(quality, await keep(`画质-${quality}`, TUNNEL))
    sizes.set(quality, await call<readonly number[]>('size'))
  }
  assert.equal(new Set([seen.get('low'), seen.get('medium'), seen.get('high')]).size, 3)
  assert.ok((sizes.get('low')?.[0] ?? 0) < (sizes.get('medium')?.[0] ?? 0) * 0.75)
  await call('setQuality', 'medium')
  assert.equal(await call<string>('shoot', TUNNEL), seen.get('medium'))
})

test('换一块新画布接着画，和原来一模一样：灯、驾驶台、后期都重新建好', async () => {
  const before = await call<string>('shoot', TUNNEL)
  await call('renew')
  assert.equal(await call<string>('shoot', TUNNEL), before)
})

test('站有亮有暗：同一个角度，两座站的站厅差得出来', async () => {
  const at = (route: string, station: string): LightShot => ({ route, station, byM: -60, distanceM: 0 })
  const levels: number[] = []
  for (const [route, station] of [[LINE_1, '1/xujiahui'], [LINE_1, '1/hengshan-road'], [LINE_1, '1/peoples-square'], [LINE_1, '1/shanghai-railway-station']] as const) {
    levels.push((await measure(at(route, station), WINDOW)).mean)
    await keep(`站厅-${station.split('/')[1]}`, at(route, station))
  }
  assert.ok(Math.max(...levels) - Math.min(...levels) > 0.03, levels.join())
  assert.ok(Math.min(...levels) > 0.15, levels.join())
})

test('进洞、出洞：台面跟着日光一点点暗、一点点亮，每 3 米不跳；折返方向也一样', async () => {
  for (const [name, route] of [['去', LINE_1], ['回', '1-fujin-road-to-xinzhuang']] as const) {
    const { into: [into = assert.fail()], out: [out = assert.fail()] } = await call<ReturnType<typeof mouths>>('mouths', route)
    // 减少闪烁打开，只看日光，不掺隧道灯的起伏
    await call('setSteady', true)
    for (const [way, at, sign] of [['进洞', into, 1], ['出洞', out, -1]] as const) {
      const levels: number[] = []
      for (let by = -24; by <= 60; by += 3) levels.push((await measure({ route, station: '', byM: 0, atM: at + by * sign, distanceM: 0, kmh: 60 }, DESK)).mean)
      const steps = levels.slice(1).map((own, i) => Math.abs(own - (levels[i] ?? own)))
      assert.ok((levels[0] ?? 0) > (levels.at(-1) ?? 1) * 1.15, `${name}${way} ${levels.map((v) => v.toFixed(3)).join()}`)
      assert.ok(Math.max(...steps) < 0.03, `${name}${way} 一步变了 ${Math.max(...steps)}`)
      for (const by of [-40, 6, 40]) await keep(`${name}-${way}${by}`, { route, station: '', byM: 0, atM: at + by * sign, distanceM: 0, kmh: 60 })
    }
    await call('setSteady', false)
  }
})

test('闵浦二桥下层比露天暗、比隧道亮；桥、站棚、乘客、街灯各留样张', async () => {
  const id = '5-xinzhuang-to-fengxian-xincheng', { truss: [[from, to] = assert.fail()] } = await call<ReturnType<typeof mouths>>('mouths', id), at = (m: number): LightShot => ({ route: id, station: '', byM: 0, atM: m, distanceM: 0, kmh: 60 })
  const deskAt = async (shot: LightShot) => (await measure(shot, DESK)).mean, inside = await deskAt(at((from + to) / 2)), before = await deskAt(at(from - 150)), tunnel = await deskAt({ ...TUNNEL, byM: TUNNEL.byM + 5 })
  assert.ok(inside < before * 0.96 && inside > tunnel, `${tunnel} / ${inside} / ${before}`)
  await keep('大桥-驾驶室', at((from + to) / 2))
  await keep('大桥-车外', { ...at((from + to) / 2), distanceM: 90, turnRad: 1.1 })
  const door = { side: 'left', sinceS: 6 } as const, hall = { byM: 0, door } as const
  await keep('高架站-驾驶室', { route: LINE_3, station: '3/hongkou-football-stadium', byM: -70, distanceM: 0, kmh: 30 })
  await keep('高架站-乘客', { route: LINE_3, station: '3/hongkou-football-stadium', ...hall, distanceM: 46, turnRad: 0 })
  await keep('地下站-乘客', { route: LINE_1, station: '1/xujiahui', ...hall, distanceM: 46, turnRad: 0 })
})

test('没有报错，拆掉不留画布', async () => {
  assert.equal(await call<number>('close'), 0)
  assert.deepEqual([...new Set(problems)], []) // 同一句每帧都会报，只留一句
})
