import './drive.view.evidence.ts'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { BODY_RADIUS_M, CROWD_SIZES, peopleAt, planCrowd, ridersAt, visitsOf, type Person } from '../../src/world/crowd.ts'
import { originMAt, type Vec3 } from '../../src/world/frame.ts'
import { ISLAND, layoutTrain } from '../../src/world/station.ts'
import { createDriver, vehicle } from '../helpers/autodriver.ts'
import { createRide, type Ride } from './drive.trip.ts'
import { measureLocally, plans, type Spot } from './visual-station.shared.ts'
import { frame } from './visual-tunnel.shared.ts'

// T10 退回修改，F09：生产构建、默认入口、真的键盘，从徐家汇开到衡山路，看乘客下车和上车。
// 判据取页面交给显卡的人物矩阵：换回站内坐标，和同一趟内核事件算出的位置对账。另留截图。

const ORIGIN = 'http://127.0.0.1:4183'
const ROOT = process.env.OSSTACK_SCRATCH_ROOT
const SHOTS = ROOT ? `${ROOT}/app-shots` : null
const { doors } = layoutTrain(vehicle), stops = plans.map(({ stopM }) => stopM), second = plans[1] ?? assert.fail()
const crowd = planCrowd(second, { doors, total: CROWD_SIZES.normal })
/** 每种体型连同下车的人各几个 */
const EACH = [0, 1, 2].map((body) => [...crowd.people, ...crowd.riders].filter((person) => person.body === body).length)
/** 一个人的矩阵有多少个数 */
const MATRIX = 16

/**
 * 赶在页面脚本之前装上：每次绘制时看显卡当时绑着什么，不看缓冲区多长。
 * 算乘客要同时满足：矩阵四列都从同一个缓冲区逐实例取；同一次绘制还逐实例取步态（stance），影子、隧道环、列车都没有这一项。
 * 内容等到问的时候才从显存读回，读到的就是画的。
 */
const LISTENER = `(() => {
  const gl = WebGL2RenderingContext.prototype, G = WebGL2RenderingContext, drawn = new Map(), places = new WeakMap(), uploaded = new Map()
  let lastAt = NaN
  const placeOf = (context, program) => {
    if (!places.has(program)) places.set(program, { matrix: context.getAttribLocation(program, 'instanceMatrix'), stance: context.getAttribLocation(program, 'stance') })
    return places.get(program)
  }
  // 这一项是逐实例取的，就给出从哪个缓冲区、怎么取
  const perInstance = (context, at) => at >= 0 && context.getVertexAttrib(at, G.VERTEX_ATTRIB_ARRAY_ENABLED) && context.getVertexAttrib(at, G.VERTEX_ATTRIB_ARRAY_DIVISOR) === 1
    ? { buffer: context.getVertexAttrib(at, G.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING), size: context.getVertexAttrib(at, G.VERTEX_ATTRIB_ARRAY_SIZE), stride: context.getVertexAttrib(at, G.VERTEX_ATTRIB_ARRAY_STRIDE), offset: context.getVertexAttribOffset(at, G.VERTEX_ATTRIB_ARRAY_POINTER) } : null
  const note = (context, instances) => {
    lastAt = performance.now()
    if (!instances) return
    const { matrix, stance } = placeOf(context, context.getParameter(G.CURRENT_PROGRAM))
    if (matrix < 0 || !perInstance(context, stance)) return
    const columns = [0, 1, 2, 3].map((i) => perInstance(context, matrix + i)), buffer = columns[0]?.buffer
    if (!buffer || !columns.every((column, i) => column && column.buffer === buffer && column.size === 4 && column.stride === 64 && column.offset === i * 16)) return
    drawn.set(buffer, { context, instances, at: lastAt })
  }
  const wrap = (name, instancesOf) => { const real = gl[name]; gl[name] = function (...args) { note(this, instancesOf(args)); return real.apply(this, args) } }
  wrap('drawArrays', () => 0)
  wrap('drawElements', () => 0)
  wrap('drawArraysInstanced', (args) => args[3])
  wrap('drawElementsInstanced', (args) => args[4])
  // 只为报出有几个一样长的，不参与认乘客
  const { bufferData } = gl
  gl.bufferData = function (...args) {
    if (args[0] === G.ARRAY_BUFFER && args[1]?.length) uploaded.set(this.getParameter(G.ARRAY_BUFFER_BINDING), args[1].length)
    return bufferData.apply(this, args)
  }
  // 最近画的那一帧里的乘客，一种体型一项。测试里时钟停着，一帧之内时刻不变
  window.crowdByTest = () => [...drawn].filter(([, { at }]) => at === lastAt).map(([buffer, { context, instances }]) => {
    const data = new Float32Array(instances * ${MATRIX}), before = context.getParameter(G.COPY_READ_BUFFER_BINDING)
    context.bindBuffer(G.COPY_READ_BUFFER, buffer)
    const holds = context.getBufferParameter(G.COPY_READ_BUFFER, G.BUFFER_SIZE) / ${MATRIX * 4}
    context.getBufferSubData(G.COPY_READ_BUFFER, 0, data)
    context.bindBuffer(G.COPY_READ_BUFFER, before)
    return { holds, matrices: Array.from(data) }
  })
  window.lookalikesByTest = () => { const lengths = new Set([...drawn.keys()].map((buffer) => uploaded.get(buffer))); return [...uploaded].filter(([buffer, length]) => lengths.has(length) && !drawn.has(buffer)).length }
})()`
interface Drawn { readonly holds: number; readonly matrices: readonly number[] }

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

/** 页面这一帧画的 30 个人在站内哪里 */
async function drawnBy(page: Page, frontM: number): Promise<Spot[]> {
  const bodies = await page.evaluate<Drawn[]>('window.crowdByTest()'), buffers = bodies.map(({ matrices }) => matrices), sorted = (counts: readonly number[]) => [...counts].sort((a, b) => a - b)
  assert.equal(buffers.length, 3, '三种体型各一个实例缓冲区')
  assert.deepEqual(sorted(bodies.map(({ holds }) => holds)), sorted(EACH), '缓冲区装的人数不对')
  assert.deepEqual(sorted(buffers.map((data) => data.length / MATRIX)), sorted(EACH), '画出来的人数不对')
  const origin = frame.at(originMAt(frame, frontM))
  return buffers.flatMap((data) => Array.from({ length: data.length / MATRIX }, (_, i) => {
    const [x = NaN, y = NaN, z = NaN] = data.slice(i * MATRIX + 12, i * MATRIX + 15), at: Vec3 = [x + origin.x, y + origin.y, z + origin.z]
    return measureLocally(at, frontM - 20)
  }))
}

/** 页面画的和内核事件算出的是同一批人。页面在两步之间插值，最多差一步，也就是 3 cm */
async function compare(page: Page, ride: Ride): Promise<{ readonly riders: readonly Person[]; readonly boarders: readonly Person[] }> {
  const { clockS, train } = ride.now(), visit = visitsOf(ride.events(), stops).find(({ station }) => station === 1) ?? null
  const riders = ridersAt(crowd, visit, clockS, train.x), people = peopleAt(crowd, visit, clockS, train.x), spots = await drawnBy(page, train.x)
  for (const { m, lateral, height } of [...riders, ...people]) {
    assert.ok(spots.some((spot) => Math.hypot(spot.m - m, spot.lateral - lateral) < 0.035 && Math.abs(spot.height - height) < 0.02), `${clockS} 页面上没有画 ${m.toFixed(2)},${lateral.toFixed(2)} 的人`)
  }
  for (const [i, a] of spots.entries()) for (const b of spots.slice(i + 1)) assert.ok(Math.hypot(a.m - b.m, a.lateral - b.lateral) > 2 * BODY_RADIUS_M - 0.04, `${clockS} 重叠`)
  return { riders, boarders: people.filter((_, i) => crowd.people[i]?.route) }
}
const isInside = ({ lateral }: Person) => lateral > -vehicle.widthM / 2 + BODY_RADIUS_M
const isOut = ({ lateral }: Person) => lateral + BODY_RADIUS_M < ISLAND.edgeM

test('认乘客只看绘制时绑着什么：一样长的逐顶点数据、没有步态的实例、传了没画的、这一帧没画的都不算', async (t) => {
  assert.ok(browser)
  const page = await browser.newPage()
  await page.addInitScript({ content: LISTENER })
  await page.goto('about:blank')
  const found = await page.evaluate<{ first: Drawn[]; lookalikes: number; next: Drawn[] }>(`(() => {
    let now = 1
    performance.now = () => now // 和正式测试里停住的时钟一样
    const gl = document.createElement('canvas').getContext('webgl2')
    const build = (inputs, at) => {
      const program = gl.createProgram()
      for (const [kind, code] of [[gl.VERTEX_SHADER, inputs + ' void main() { gl_Position = ' + at + '; }'], [gl.FRAGMENT_SHADER, 'precision highp float; out vec4 color; void main() { color = vec4(1.0); }']]) {
        const shader = gl.createShader(kind)
        gl.shaderSource(shader, '#version 300 es\\n' + code)
        gl.compileShader(shader)
        gl.attachShader(program, shader)
      }
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
      return program
    }
    const person = build('in mat4 instanceMatrix; in vec4 stance;', 'instanceMatrix * stance'), shadow = build('in mat4 instanceMatrix;', 'instanceMatrix * vec4(1.0)'), sign = build('in float chainM;', 'vec4(chainM)')
    const filled = (length, value) => { const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(length).fill(value), gl.DYNAMIC_DRAW); return buffer }
    const bind = (program, [name, buffer, size, columns, divisor]) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      for (let i = 0; i < columns; i++) {
        const at = gl.getAttribLocation(program, name) + i
        gl.enableVertexAttribArray(at)
        gl.vertexAttribPointer(at, size, gl.FLOAT, false, size * columns * 4, i * 16)
        gl.vertexAttribDivisor(at, divisor)
      }
    }
    const draw = (program, instances, inputs) => {
      gl.bindVertexArray(gl.createVertexArray())
      gl.useProgram(program)
      for (const input of inputs) bind(program, input)
      if (instances) gl.drawArraysInstanced(gl.POINTS, 0, 1, instances)
      else gl.drawArrays(gl.POINTS, 0, 160)
    }
    const people = [1, 2, 3].map((value) => filled(160, value)), stance = filled(40, 0), show = (buffer, count) => draw(person, count, [['instanceMatrix', buffer, 4, 4, 1], ['stance', stance, 4, 1, 1]])
    draw(sign, 0, [['chainM', filled(160, 7), 1, 1, 0]]) // 站牌：每个顶点一个里程，正好也是 160 个数
    draw(shadow, 10, [['instanceMatrix', filled(160, 8), 4, 4, 1]]) // 影子：有矩阵，没有步态
    draw(person, 10, [['instanceMatrix', filled(160, 9), 4, 4, 0], ['stance', stance, 4, 1, 1]]) // 矩阵不是逐实例取的
    filled(160, 10) // 传了没画
    show(people[0], 10)
    show(people[1], 9)
    show(people[2], 10)
    const first = window.crowdByTest(), lookalikes = window.lookalikesByTest()
    now = 2
    show(people[1], 10)
    return { first, lookalikes, next: window.crowdByTest() }
  })()`)
  t.diagnostic(`另有 ${found.lookalikes} 个一样长的缓冲区，都没有当成乘客`)
  assert.equal(found.lookalikes, 4)
  assert.deepEqual(found.first.map(({ holds, matrices }) => [holds, matrices.length / MATRIX, matrices[0]]), [[10, 10, 1], [10, 9, 2], [10, 10, 3]], '少画一个人要看得出来')
  assert.deepEqual(found.next.map(({ matrices }) => [matrices.length / MATRIX, matrices[0]]), [[10, 2]], '这一帧没画的不算')
  await page.close()
})

test('衡山路：开门前车里的人站着不动；门开完先下后上，都走到位；暂停停住，继续接着走；重开区间不乱，从头再开回到当初', async (t) => {
  assert.ok(browser)
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } }), page = await context.newPage(), problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.addInitScript({ content: LISTENER })
  await page.clock.install({ time: 0 })
  await page.goto(ORIGIN)
  await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
  await page.clock.pauseAt(60_000)
  await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
  const ride = createRide(page), canvas = () => page.locator('.hud canvas').screenshot()
  const shoot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
  await ride.frame()
  await page.keyboard.press('KeyC')
  await ride.frame(20)
  const start = await canvas()

  await ride.drive(createDriver(), ({ phase, stop }) => phase === 'stopped' && stop.stationIndex === 1)
  await page.keyboard.press('KeyC')
  await ride.frame(20)
  const waiting = await compare(page, ride)
  t.diagnostic(`和乘客矩阵一样长、没有当成乘客的缓冲区：${await page.evaluate<number>('window.lookalikesByTest()')} 个`)
  assert.ok(waiting.riders.length === 6 && waiting.riders.every(isInside), '下车的人应当在车里等着')
  await shoot('衡山路-下车-0-门未开')

  await ride.key('openLeft')
  for (let i = 0; i < 28; i++) {
    await ride.frame()
    const { riders } = await compare(page, ride)
    assert.ok(riders.every((person, k) => Math.abs(person.m - (waiting.riders[k]?.m ?? NaN)) < 1e-9 && person.walkedM === 0), '门没开完就走了')
  }
  await shoot('衡山路-下车-1-门快开完')
  await ride.wait(0.4)
  const outs: number[] = []
  for (const second of [1, 2, 3]) {
    await ride.wait(1)
    outs.push((await compare(page, ride)).riders.filter(isOut).length)
    await shoot(`衡山路-下车-2-开完第${second}秒`)
  }
  assert.ok((outs[0] ?? NaN) < 6 && (outs[2] ?? NaN) > (outs[0] ?? NaN), `应当陆续走出来：${outs.join(' ')}`)
  // 走到一半暂停：先画一帧停住的样子，再过 3 秒，逐像素不变
  await page.keyboard.press('Escape')
  await page.getByRole('heading', { name: '已暂停' }).waitFor()
  await page.clock.fastForward(200)
  const paused = await canvas(), held = await drawnBy(page, ride.now().train.x)
  for (let i = 0; i < 30; i++) await page.clock.fastForward(100)
  assert.ok(paused.equals(await canvas()), '暂停时还在走')
  assert.deepEqual(await drawnBy(page, ride.now().train.x), held)
  await page.getByRole('button', { name: '继续' }).click()
  await page.clock.fastForward(20) // 继续后的第一帧只定时刻，不走步
  assert.ok((await compare(page, ride)).riders.some((person) => isOut(person) && person.stride > 0), '继续后应当接着走')
  await ride.wait(3)
  await compare(page, ride)
  await shoot('衡山路-下车-2-开完第6秒')
  await ride.wait(14)
  const settled = await compare(page, ride)
  assert.ok(settled.riders.every((person) => isOut(person) && person.stride === 0), '下车的人没有都走到位')
  assert.ok(settled.boarders.length === 12 && settled.boarders.every(isInside), '上车的人没有都进车')
  await shoot('衡山路-下车-3-上下完')

  // 发车后重开这一区间：内核回到衡山路发车前，下了车的人仍在站台原处
  await ride.drive(createDriver(), ({ phase, train }) => phase === 'running' && train.v > 3)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '重开这一区间' }).click()
  ride.restarted()
  await ride.frame(20)
  await page.keyboard.press('KeyC')
  await ride.frame(20)
  const again = await compare(page, ride)
  assert.deepEqual(again.riders.map(({ m, lateral }) => [m, lateral]), settled.riders.map(({ m, lateral }) => [m, lateral]))

  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '从头再开' }).click()
  await page.clock.fastForward(100)
  await page.keyboard.press('KeyC')
  await page.clock.fastForward(20)
  assert.ok(start.equals(await canvas()), '从头再开后徐家汇和当初不一样')
  assert.deepEqual(problems, [])
  await context.close()
})
