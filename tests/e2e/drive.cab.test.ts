import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { openBench, type Bench } from './drive.stage.ts'
import type { Shot } from './drive.cab.page.ts'

// T08 衔接：场景接上 T11 的驾驶台。不选就没有，原来的画面一个像素都不变。

let bench: Bench
before(async () => { bench = await openBench('drive.cab.page.ts') })
after(() => bench?.close())
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => bench.call<T>(name, ...args)
interface Drawn { readonly calls: number; readonly triangles: number; readonly textures: number; readonly controls: Record<string, unknown> }

const TUNNEL_M = 11800, reading = { speedKmh: 45, limitKmh: 65, handle: 300 }
/** 挡风玻璃中间一块，和台面中间一块 */
const GLASS = [0.3, 0.15, 0.7, 0.55] as const, DESK = [0.2, 0.72, 0.8, 0.98] as const

test('不选驾驶台：前视没有，也没有可点的地方；给了读数也不画', async () => {
  await call('open', 1280, 720, false)
  const plain = await call<string>('picture', { frontM: TUNNEL_M })
  assert.ok(await call<string>('picture', { frontM: TUNNEL_M, cab: reading } satisfies Shot) === plain)
  assert.deepEqual((await call<Drawn>('measure', { frontM: TUNNEL_M, cab: reading })).controls, {})
})

test('选了驾驶台：前视画在世界上面，玻璃外仍是隧道；左侧视角不画；用量两遍合计，不超过 110 次', async (t) => {
  await call('open', 1280, 720, false)
  const plain = { front: await call<string>('picture', { frontM: TUNNEL_M }), left: await call<string>('picture', { frontM: 12000, gaze: { view: 'left' } }) }
  const world = await call<Drawn>('measure', { frontM: TUNNEL_M })
  await call('open', 1280, 720, true)
  const front = await call<string>('picture', { frontM: TUNNEL_M, cab: reading })
  const glass = await call<number>('difference', plain.front, front, GLASS), desk = await call<number>('difference', plain.front, front, DESK)
  t.diagnostic(`玻璃里平均差 ${glass.toFixed(2)}，台面处 ${desk.toFixed(2)}`)
  assert.ok(glass < 4 && desk > 20, `${glass} ${desk}`)
  assert.ok(await call<string>('picture', { frontM: 12000, gaze: { view: 'left' }, cab: reading }) === plain.left, '左侧视角里不该有驾驶台')
  assert.deepEqual((await call<Drawn>('measure', { frontM: 12000, gaze: { view: 'left' }, cab: reading })).controls, {})

  const both = await call<Drawn>('measure', { frontM: TUNNEL_M, cab: reading })
  t.diagnostic(`隧道里 ${world.calls} 次，加驾驶台 ${both.calls} 次、${both.triangles} 面`)
  assert.ok(both.calls > world.calls + 20 && both.triangles > world.triangles + 20_000, '只数了最后一遍')
  for (const frontM of [10700, 11950, 12650]) {
    const { calls } = await call<Drawn>('measure', { frontM, cab: reading })
    t.diagnostic(`${frontM} m：${calls} 次`)
    assert.ok(calls <= 110, `${frontM} ${calls}`)
  }
})

test('转头时台面跟着视线移，可点的地方也跟着；同样的输入逐像素相同；改尺寸、反复进出都正常', async () => {
  const ahead = await call<string>('picture', { frontM: TUNNEL_M, cab: reading }), { controls } = await call<Drawn>('measure', { frontM: TUNNEL_M, cab: reading })
  assert.equal(Object.keys(controls).length, 10)
  const turned = (await call<Drawn>('measure', { frontM: TUNNEL_M, cab: reading, gaze: { yaw: -0.3 } })).controls
  const leftOf = (all: Record<string, unknown>) => (all.close as { left: number }).left
  assert.ok(leftOf(turned) > leftOf(controls) + 0.1, '往左看，台面该往右移')
  assert.ok(await call<string>('picture', { frontM: TUNNEL_M, cab: reading }) === ahead)
  assert.ok(await call<string>('picture', { frontM: TUNNEL_M, cab: { ...reading, speedKmh: 46 } }) !== ahead)

  const memory = []
  for (let i = 0; i < 3; i++) {
    await call('open', 1024, 555, true)
    await call('draw', { frontM: TUNNEL_M, cab: reading })
    memory.push(await call('close'))
  }
  assert.deepEqual(memory[1], memory[0])
  assert.deepEqual(memory[2], memory[0])
  assert.deepEqual(bench.problems, [])
})
