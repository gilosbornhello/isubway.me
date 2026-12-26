import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Box3, Mesh, MeshBasicMaterial, Vector3, type BufferGeometry, type Object3D } from 'three'
import { CAB_KEYS, CAB_LAMPS, cabLabels, createConsole, handleAngle, HANDLE, IDLE_READING, KEY_AREAS, type CabReading, type CabWords, type ConsoleMaterials } from '../../src/world/cab.ts'
import { DIGIT_LABELS, layoutLabels, type KeyMaterial } from '../../src/world/materials.ts'

// T11 台面：手柄、按钮、指示灯的位置和状态。材质换成记录用的替身，只看几何和收到的亮度。

export const words: CabWords = {
  keys: { traction: '牵引 W', neutral: '回零 X', brake: '制动 S', openLeft: '左门 Q', close: '关门 R', openRight: '右门 E', requestOverride: '授权开门', creep: '慢速前行 F', releaseEmergency: '缓解紧急', emergency: '紧急制动 空格' },
  lamps: { overspeed: '超速', aligned: '停准', locked: '门关好', braking: '制动' },
  detents: { traction: '全牵引', coast: '惰行', brake: '全制动' },
  unit: 'km/h', limit: '限速', ahead: '前方', aheadLimit: 'm 限速', plate: '早期车载信号风格',
}
const plain = new MeshBasicMaterial()
const glyphs = layoutLabels(cabLabels(words))

function open() {
  const glows = new Map<string, { glow: number; litHex: number }>()
  const key = (id: string): KeyMaterial => ({ material: plain, setGlow(glow, litHex = 0) { glows.set(id, { glow, litHex }) }, dispose: () => undefined })
  const materials: ConsoleMaterials = { plastic: plain, metal: plain, rubber: plain, dark: plain, text: plain, lens: plain, key }
  const console = createConsole(materials, glyphs)
  const set = (changes: Partial<CabReading>) => console.update({ ...IDLE_READING, ...changes })
  set({})
  return { console, set, glowOf: (id: string) => glows.get(id)?.glow ?? NaN, colourOf: (id: string) => glows.get(id)?.litHex ?? NaN }
}
const named = (root: Object3D, name: string): Object3D => root.getObjectByName(name) ?? assert.fail(`没有 ${name}`)
/** 在台面坐标里的包围盒 */
function boxOf(root: Object3D, name: string): Box3 {
  root.updateMatrixWorld(true)
  return new Box3().setFromObject(named(root, name), true).applyMatrix4(root.matrixWorld.clone().invert())
}
const centre = (box: Box3) => box.getCenter(new Vector3())

test('手柄只跟手柄值：0 在正中，牵引往前往上、制动往下，一格一格都分得开，两端对称', () => {
  const { console, set } = open()
  const yAt = (handle: number) => {
    set({ handle })
    return centre(boxOf(console.object, 'grip')).y
  }
  const zero = yAt(0), steps = Array.from({ length: 41 }, (_, i) => yAt(-1000 + i * 50))
  steps.slice(1).forEach((next, i) => assert.ok(next - (steps[i] ?? NaN) > 0.002, `第 ${i} 格只动了 ${next - (steps[i] ?? NaN)}`))
  assert.ok(Math.abs(zero - HANDLE.y) < 1e-3)
  assert.ok(Math.abs((steps[40] ?? NaN) + (steps[0] ?? NaN) - 2 * zero) < 1e-3)
  assert.ok(Math.abs(handleAngle(500) - handleAngle(1000) / 2) < 1e-12 && handleAngle(0) === 0)
  // 灯上说在制动，手柄没动就不动：它不是实际力
  set({ handle: 0, lamps: { ...IDLE_READING.lamps, braking: true } })
  assert.ok(Math.abs(centre(boxOf(console.object, 'grip')).y - zero) < 1e-9)
})

test('握把够一只手抓，从槽里伸出来；全行程不碰到别的按钮和表', () => {
  const { console, set } = open()
  for (const handle of [-1000, 0, 1000]) {
    set({ handle })
    const grip = boxOf(console.object, 'grip'), size = grip.getSize(new Vector3())
    assert.ok(size.x > 0.07 && size.y > 0.02 && size.y < 0.05, JSON.stringify(size))
    assert.ok(grip.min.z > 0.02, '握把陷进台面里')
    assert.ok(grip.min.x > boxOf(console.object, 'bezel').max.x && grip.max.x < boxOf(console.object, 'key-emergency').min.x)
  }
})

test('按钮凸出台面，按下去陷 3 毫米以上，松开回来；只动这一个', () => {
  const { console, set } = open()
  for (const key of ['openLeft', 'close', 'openRight', 'requestOverride', 'creep', 'releaseEmergency', 'emergency'] as const) {
    set({})
    const up = boxOf(console.object, `key-${key}`), others = CAB_KEYS.filter((other) => other !== key && console.object.getObjectByName(`key-${other}`))
    const before = others.map((other) => boxOf(console.object, `key-${other}`).max.z)
    assert.ok(up.max.z > 0.008, `${key} 不够高`)
    set({ pressed: [key] })
    const down = boxOf(console.object, `key-${key}`)
    assert.ok(up.max.z - down.max.z > 0.003 && down.max.z > 0.003, `${key} ${up.max.z} → ${down.max.z}`)
    assert.deepEqual(others.map((other) => boxOf(console.object, `key-${other}`).max.z), before)
  }
  set({ lamps: { ...IDLE_READING.lamps, emergency: true } })
  const latched = boxOf(console.object, 'key-emergency').max.z
  set({})
  assert.ok(boxOf(console.object, 'key-emergency').max.z - latched > 0.003, '紧急制动没缓解前，蘑菇钮留在按下的位置')
})

test('能用的按钮亮，按着的也有反应，其余不亮', () => {
  const { set, glowOf } = open()
  set({ ready: ['close'], pressed: ['openLeft'] })
  assert.equal(glowOf('close'), 1)
  assert.ok(glowOf('openLeft') > 0 && glowOf('openLeft') < 1)
  assert.deepEqual([glowOf('openRight'), glowOf('creep')], [0, 0])
})

test('四个灯各管各的；紧急制动时制动灯变红并闪，减少闪烁时常亮，暂停时停在那一刻', () => {
  const { set, glowOf, colourOf } = open(), off = IDLE_READING.lamps
  const lit = () => CAB_LAMPS.map((lamp) => glowOf(lamp))
  assert.deepEqual(lit(), [0, 0, 0, 0])
  CAB_LAMPS.forEach((lamp, i) => {
    set({ lamps: { ...off, [lamp]: true } })
    assert.deepEqual(lit(), CAB_LAMPS.map((_, k) => Number(k === i)), lamp)
  })
  set({ lamps: { ...off, braking: true } })
  const amber = colourOf('braking')
  const emergencyAt = (timeS: number, isSteady: boolean) => {
    set({ lamps: { ...off, braking: true, emergency: true }, timeS, isSteady })
    return glowOf('braking')
  }
  const flashing = Array.from({ length: 20 }, (_, i) => emergencyAt(i / 10, false))
  assert.ok(flashing.includes(1) && flashing.some((glow) => glow < 0.3), flashing.join())
  const changes = flashing.slice(1).filter((glow, i) => glow !== flashing[i]).length
  assert.ok(changes <= 4, `2 秒里闪了 ${changes} 下，太快`)
  assert.equal(emergencyAt(1.7, false), emergencyAt(1.7, false), '时刻不动就不变')
  assert.ok(Array.from({ length: 20 }, (_, i) => emergencyAt(i / 10, true)).every((glow) => glow === 1))
  assert.notEqual(colourOf('braking'), amber)
})

test('可点的区域：盖住按钮，互不相叠；手柄三段照上中下排', () => {
  const { console } = open(), areas = CAB_KEYS.map((key) => ({ key, ...KEY_AREAS[key] }))
  areas.forEach((a, i) => areas.slice(i + 1).forEach((b) => {
    const isApart = Math.abs(a.x - b.x) >= (a.widthM + b.widthM) / 2 - 1e-9 || Math.abs(a.y - b.y) >= (a.heightM + b.heightM) / 2 - 1e-9
    assert.ok(isApart, `${a.key} 和 ${b.key} 相叠`)
  }))
  for (const { key, x, y, widthM, heightM } of areas) {
    if (!console.object.getObjectByName(`key-${key}`)) continue
    const { min, max } = boxOf(console.object, `key-${key}`)
    assert.ok(min.x >= x - widthM / 2 - 1e-6 && max.x <= x + widthM / 2 + 1e-6 && min.y >= y - heightM / 2 - 1e-6 && max.y <= y + heightM / 2 + 1e-6, `${key} 有一部分点不到`)
  }
  assert.ok(KEY_AREAS.traction.y > KEY_AREAS.neutral.y && KEY_AREAS.neutral.y > KEY_AREAS.brake.y)
})

/** 读数层上依次写了什么 */
function readout(root: Object3D, name: string): string {
  const mesh = named(root, name)
  assert.ok(mesh instanceof Mesh)
  const { uv } = (mesh as Mesh<BufferGeometry>).geometry.attributes
  assert.ok(uv)
  const cells = [...glyphs.cells].filter(([id]) => id.startsWith('digit-'))
  return Array.from({ length: uv.count / 4 }, (_, i) => cells.find(([, { u0, v0 }]) => Math.abs(u0 - uv.getX(i * 4)) < 1e-6 && Math.abs(v0 - uv.getY(i * 4)) < 1e-6)?.[0].slice(6) ?? ' ').join('')
}

test('手柄百分比带正负号；前方限速在时显示距离和数值，不在时整行熄灭', () => {
  const { console, set } = open()
  for (const [handle, label] of [[1000, '+100%'], [0, '0%'], [-450, '−45%'], [-1000, '−100%']] as const) {
    set({ handle })
    assert.equal(readout(console.object, 'handle-readout').trim(), label)
  }
  assert.equal(named(console.object, 'next-readout').visible, false)
  set({ next: { aheadM: 187.6, codeKmh: 65 } })
  assert.equal(named(console.object, 'next-readout').visible, true)
  assert.equal(readout(console.object, 'next-readout').replaceAll(' ', ''), '18865')
  set({ next: { aheadM: -0.4, codeKmh: 45 } })
  assert.equal(readout(console.object, 'next-readout').replaceAll(' ', ''), '045')
})

test('台面有厚度，边是圆的；换算到显卡的负担有数', (t) => {
  const { console } = open()
  let triangles = 0, meshes = 0
  console.object.traverse((item) => {
    if (!(item instanceof Mesh)) return
    const { index, attributes } = (item as Mesh<BufferGeometry>).geometry
    triangles += (index?.count ?? attributes.position?.count ?? 0) / 3
    meshes++
  })
  t.diagnostic(`台面 ${meshes} 个网格，${triangles} 个三角形`)
  assert.ok(meshes <= 32 && triangles < 40_000)
  const panel = boxOf(console.object, 'solid-plastic')
  assert.ok(panel.max.z - panel.min.z > 0.04)
})

test('字都在图集里，按钮上的键名跟着给的字走', () => {
  const texts = glyphs.labels.map(({ text }) => text)
  for (const text of [...Object.values(words.keys), ...Object.values(words.lamps), ...Object.values(words.detents), words.plate]) assert.ok(texts.includes(text), text)
  assert.ok(DIGIT_LABELS.every(({ id }) => glyphs.cells.has(id)))
})

test('触屏时画的按钮、手柄和蘑菇钮都收起；前方限速挪到右边那块板上，速度表不动；换回键盘原样回来', () => {
  const { console, set } = open(), next = { aheadM: 320, codeKmh: 55 }, shown = (name: string) => named(console.object, name).visible
  set({ next })
  const home = boxOf(console.object, 'next-readout'), drawn = ['key-openLeft', 'key-close', 'key-creep', 'key-emergency', 'handle-readout', 'labels']
  for (const [cover, hasLamps] of [['keys', true], ['all', false]] as const) {
    set({ next, cover })
    assert.deepEqual(drawn.filter(shown), [], cover)
    assert.deepEqual(CAB_LAMPS.map((lamp) => shown(`lamp-${lamp}`)), CAB_LAMPS.map(() => hasLamps), cover)
    const box = boxOf(console.object, 'next-readout')
    assert.ok(shown('next-readout') && shown('bezel') && box.min.x > HANDLE.x - 0.12 && box.max.x < HANDLE.x + 0.12 && box.min.y > 0.07 && box.max.y < 0.113, JSON.stringify(box))
  }
  set({ next, cover: null })
  assert.deepEqual(drawn.filter((name) => !shown(name)), [])
  assert.ok(boxOf(console.object, 'next-readout').equals(home))
})
