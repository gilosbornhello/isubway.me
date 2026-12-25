import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { HintId } from '../../src/app/store.ts'
import { DEFAULT_BINDINGS } from '../../src/input/actions.ts'
import type { HudHint, HudOptions } from '../../src/ui/hud.ts'
import { createDriver, IDLE } from '../helpers/autodriver.ts'
import { checkLayout } from './drive.layout.ts'
import { createStage, openBench, running, settings, type Bench, type Difficulty, type Stage } from './drive.stage.ts'

// T08 第四步：操作反馈、三条首次提示、规章档确认。每个状态都由真内核开出来，不手写快照。

let bench: Bench
before(async () => { bench = await openBench() })
after(() => bench?.close())

/** 存储里的提示名和仪表用的必须是同一套，不合就过不了类型检查 */
export const hintsFromStore = (ids: readonly HintId[]): readonly HudHint[] => ids
export const hintToStore = (id: HudHint): HintId => id

const open = (options: Partial<Omit<HudOptions, 'line'>> = {}) => bench.call('open', { ...settings, ...options })
const takeCalls = () => bench.call<string[]>('takeCalls')
const button = (name: string) => bench.page.locator('.hud').getByRole('button', { name })
const isReady = (action: string) => bench.page.locator(`.key-${action}`).evaluate((node) => node.classList.contains('is-ready'))

/** 送入现在的画面，读回仪表上的那一句 */
async function read(stage: Stage): Promise<string> {
  await bench.call('show', stage.view(), stage.takeEvents())
  return bench.page.locator('.hud-message').innerText()
}
/** 哪一类：alarm 告警、caution 纠错、hint 首次提示、plain 平常状态 */
const tone = () => bench.page.locator('.hud-message').getAttribute('data-tone')
async function expect(stage: Stage, message: string, kind: string): Promise<void> {
  assert.equal(await read(stage), message)
  assert.equal(await tone(), kind, message)
}

/** 开到衡山路停下，aimM 为停车误差 */
function stopAtHengshan(aimM: number, difficulty?: Difficulty): Stage {
  const stage = createStage(difficulty)
  stage.until(createDriver({ aimM }), ({ phase }) => phase === 'stopped')
  return stage
}
/** 始发站关好门 */
function lockDoors(stage: Stage): void {
  stage.step({ door: 'close' })
  stage.until(() => IDLE, ({ doors }) => doors.locked)
}

const HINTS = { closeDoors: '按 R 关门。', start: '按住 W 起动。红针是限速，黄针是你的速度。', brake: '看到 350 米标，按住 S 拉到约七成。' }

test('三条首次提示：原文、先后、完成时机都照 §6.3；完成后各回调一次，不再出现', async () => {
  await open({ doneHints: [] })
  const stage = createStage()
  await expect(stage, HINTS.closeDoors, 'hint')
  stage.step({ door: 'close' })
  await expect(stage, '正在关门，等「门关好」灯亮。', 'plain')
  assert.deepEqual(await takeCalls(), [], '按了还不算，要等灯亮')
  stage.until(() => IDLE, ({ doors }) => doors.locked)
  await expect(stage, HINTS.start, 'hint')
  assert.deepEqual(await takeCalls(), ['hint:closeDoors'])

  stage.until(createDriver(), ({ train }) => train.v * 3.6 > 19)
  assert.ok(stage.now().train.v * 3.6 <= 20)
  await expect(stage, HINTS.start, 'hint')
  assert.deepEqual(await takeCalls(), [])
  stage.until(createDriver(), ({ train }) => train.v * 3.6 > 20)
  await expect(stage, HINTS.brake, 'hint')
  assert.deepEqual(await takeCalls(), ['hint:start'])
  const driver = createDriver()
  stage.until(driver, running(5))
  await expect(stage, HINTS.brake, 'hint')
  stage.until(driver, ({ phase }) => phase === 'stopped')
  assert.match(await read(stage), /停准了/)
  assert.deepEqual(await takeCalls(), ['hint:brake'])

  stage.until(driver, ({ phase, train }) => phase === 'running' && train.v > 8)
  await read(stage)
  assert.notEqual(await tone(), 'hint')
  assert.deepEqual(await takeCalls(), [])
})

test('提示从存下的进度接着来：看过的不再出现，全看过只留简短状态', async () => {
  await open({ doneHints: ['closeDoors'] })
  const stage = createStage()
  await expect(stage, '门开着。按 R 关门。', 'plain')
  lockDoors(stage)
  await expect(stage, HINTS.start, 'hint')
  await open()
  await expect(stage, '门关好了。按住 W 起动。', 'plain')
  stage.until(createDriver(), ({ train }) => train.v > 8)
  await expect(stage, '', 'plain')
  assert.deepEqual(await takeCalls(), [])
})

test('提示不盖告警：超速时先说超速，处理完提示才回来', async () => {
  await open({ doneHints: ['closeDoors', 'start'] })
  const stage = createStage()
  lockDoors(stage)
  stage.until(() => ({ ...IDLE, handle: 1000 }), ({ atc }) => atc.overspeed)
  stage.step({ handle: 1000 })
  await expect(stage, '超速，正在自动制动。按 X 回零。', 'alarm')
  stage.until(() => ({ ...IDLE, handle: 1000 }), ({ atc }) => atc.intervention === 'none')
  assert.equal(stage.now().atc.needHandleNeutral, true)
  await expect(stage, '车速已降下来。先按 X 回零，再按住 W 牵引。', 'caution')
  stage.step({ handle: 0 })
  await expect(stage, HINTS.brake, 'hint')
})

test('门没关好就推牵引：说明车不会动、该做什么；正在关时说等灯亮', async () => {
  await open({ doneHints: [] })
  const stage = createStage()
  stage.hold(1, { handle: 300 })
  assert.equal(stage.now().train.v, 0)
  await expect(stage, '门没关好，车不会动。按 R 关门。', 'caution')
  stage.step({ handle: 300, door: 'close' })
  await expect(stage, '门没关好，车不会动。等「门关好」灯亮。', 'caution')
  stage.step({ handle: 0 })
  await expect(stage, '正在关门，等「门关好」灯亮。', 'plain')
})

test('停短：全制动、慢速前行、回零、轻推、制动，照着做真的能补到停准', async () => {
  await open()
  const stage = stopAtHengshan(-1)
  const cm = Math.abs(stage.now().stop.errorM ?? NaN).toFixed(2)
  stage.step({ handle: 0 })
  await expect(stage, `停短 ${cm} m，门打不开。按住 S 拉到全制动，再按 F 慢速前行。`, 'caution')
  assert.equal(await isReady('creep'), false)
  stage.step({ handle: 0, door: 'openLeft' })
  await expect(stage, '还没停准，门打不开。先慢速前行补一段。', 'caution')
  stage.hold(4, { handle: -1000 })
  await expect(stage, `停短 ${cm} m。按 F 慢速前行。`, 'caution')
  assert.equal(await isReady('creep'), true)
  stage.step({ handle: -1000, creep: true })
  await expect(stage, '慢速前行已接通，限速 20 km/h。先按 X 回零，再按一两下 W。', 'caution')
  assert.equal(await isReady('creep'), false)
  stage.step({ handle: 0 })
  await expect(stage, '慢速前行已接通，限速 20 km/h。按一两下 W，轻轻推动。', 'caution')
  stage.until(() => ({ ...IDLE, handle: 100 }), ({ train }) => train.v > 0.1)
  await expect(stage, '慢速前行，限速 20 km/h。快到停车线时按住 S 停车。', 'caution')
  stage.until(({ stop }) => ({ ...IDLE, handle: stop.distanceM > 0.35 ? 100 : -500 }), ({ phase }) => phase === 'stopped')
  assert.equal(stage.now().stop.alignment, 'ok')
  assert.match(await read(stage), /^停准了，误差 [−+]?0\.\d\d m。可以开门。$/)
})

test('停过 0.8 米：普通开门不行，说明要授权；授权后门开，报到站', async () => {
  await open()
  const stage = stopAtHengshan(0.8)
  assert.equal(stage.now().stop.alignment, 'over')
  const cm = (stage.now().stop.errorM ?? NaN).toFixed(2)
  await expect(stage, `停过 ${cm} m。点「授权开门」，这站停准没有分。`, 'caution')
  assert.equal(await isReady('requestOverride'), true)
  stage.step({ door: 'openLeft' })
  await expect(stage, '停过了，直接开不了门。点「授权开门」。', 'caution')
  stage.step({ door: 'requestOverride' })
  await expect(stage, '正在开门。', 'plain')
  assert.equal(await isReady('requestOverride'), false)
  stage.until(() => IDLE, ({ phase }) => phase === 'dwell')
  await expect(stage, '衡山路到了。停站 35 秒，「关门」亮了再按 R。', 'plain')
})

test('停准后：错侧、多余的授权各有说法，4 秒后回到平常状态；提早关门说会扣分', async () => {
  await open()
  const stage = stopAtHengshan(0)
  const ok = await read(stage)
  assert.match(ok, /^停准了，误差 [−+]?0\.\d\d m。可以开门。$/)
  stage.step({ door: 'openRight' })
  await expect(stage, '站台在左侧。', 'caution')
  stage.hold(3.9, {})
  await expect(stage, '站台在左侧。', 'caution')
  stage.hold(0.2, {})
  await expect(stage, ok, 'plain')
  stage.step({ door: 'requestOverride' })
  await expect(stage, '已经停准，不用授权，直接开门。', 'caution')
  stage.step({ door: 'openLeft' })
  await expect(stage, '正在开门。', 'plain')
  stage.until(() => IDLE, ({ phase }) => phase === 'dwell')
  stage.hold(1, {})
  stage.step({ door: 'close' })
  await expect(stage, '关门早了，会扣分。等「门关好」灯亮。', 'caution')
  stage.until(() => IDLE, ({ doors }) => doors.locked)
  await expect(stage, '门关好了。按住 W 起动。', 'plain')
  stage.step({ door: 'openLeft' })
  await expect(stage, '门已关好，不能再开。', 'caution')
})

test('停够站：按钮亮，说可以关门；行驶中按开门说停稳后再开；开到终点报站', async () => {
  await open()
  const stage = stopAtHengshan(0), driver = createDriver()
  stage.until(driver, ({ doors }) => doors.closeReady)
  await expect(stage, '停站时间到了。按 R 关门。', 'plain')
  stage.until(driver, running(600))
  stage.step({ door: 'openLeft' })
  await expect(stage, '停稳后才能开门。', 'caution')
  stage.until(driver, ({ phase }) => phase === 'finished')
  await expect(stage, '常熟路到了。', 'plain')
})

test('紧急制动：停稳前说不能缓解；停稳后先拉到全制动，再松开空格点按钮；缓解后能接着开', async () => {
  await open()
  const stage = createStage()
  stage.until(createDriver(), running(900))
  stage.step({ emergency: true })
  await expect(stage, '紧急制动，停稳前不能缓解。', 'alarm')
  assert.equal(await isReady('releaseEmergency'), false)
  stage.step({ handle: -1000, releaseEmergency: true })
  assert.equal(stage.now().atc.intervention, 'emergency')
  await expect(stage, '紧急制动，停稳前不能缓解。', 'alarm')
  stage.until(() => IDLE, ({ train }) => train.v === 0)
  await expect(stage, '紧急制动，已停稳。按住 S 拉到全制动。', 'alarm')
  assert.equal(await isReady('releaseEmergency'), false)
  stage.step({ handle: -1000 })
  await expect(stage, '紧急制动，已停稳。松开空格，再点「缓解紧急」。', 'alarm')
  assert.equal(await isReady('releaseEmergency'), true)
  stage.step({ handle: -1000, releaseEmergency: true })
  await expect(stage, '', 'plain')
  assert.equal(await isReady('releaseEmergency'), false)
  stage.until(() => ({ ...IDLE, handle: 500 }), ({ train }) => train.v > 1)
  await expect(stage, '', 'plain')
})

const HALTED = '停在两站之间。按住 W 继续开。'
const FULL_BRAKE = { handle: -1000 }
/** 停稳的那一步先让仪表看到，从这里数起 */
async function haltBetweenStations(stage: Stage): Promise<void> {
  stage.until(() => ({ ...IDLE, ...FULL_BRAKE }), ({ train }) => train.v === 0)
  assert.equal(stage.now().phase, 'running')
  await expect(stage, '', 'plain')
}
const holdTicks = (stage: Stage, ticks: number) => { for (let i = 0; i < ticks; i++) stage.step(FULL_BRAKE) }

test('站间停车：按步数满 60 秒才提示可继续，暂停不计；开动、重开都重新数', async () => {
  await open()
  const drive = (waitS = 0) => {
    const stage = createStage()
    stage.hold(waitS, {})
    stage.until(createDriver(), running(900))
    return stage
  }
  const stage = drive()
  await haltBetweenStations(stage)
  holdTicks(stage, 2999)
  await expect(stage, '', 'plain')
  await bench.page.waitForTimeout(300) // 暂停：真实时间在走，步数不动
  for (let i = 0; i < 100; i++) await bench.call('show', stage.view(), [])
  await expect(stage, '', 'plain')
  holdTicks(stage, 1)
  await expect(stage, HALTED, 'plain')

  stage.until(() => ({ ...IDLE, handle: 500 }), ({ train }) => train.v > 1)
  await expect(stage, '', 'plain')
  await haltBetweenStations(stage)
  holdTicks(stage, 2999)
  await expect(stage, '', 'plain')
  holdTicks(stage, 1)
  await expect(stage, HALTED, 'plain')

  // 重开后停在同一处：上一趟停过的不算。第二趟晚发车 10 秒，只看位置分不出来
  await open()
  const first = drive(), again = drive(10)
  await haltBetweenStations(first)
  holdTicks(first, 3000)
  await expect(first, HALTED, 'plain')
  await haltBetweenStations(again)
  assert.equal(again.now().train.x, first.now().train.x)
  holdTicks(again, 2999)
  await expect(again, '', 'plain')
  holdTicks(again, 1)
  await expect(again, HALTED, 'plain')
})

test('站间停过 60 秒：紧急制动和操作提醒仍优先；紧急制动停着的时间也算在内', async () => {
  await open()
  const stage = createStage()
  stage.until(createDriver(), running(900))
  await haltBetweenStations(stage)
  holdTicks(stage, 3000)
  await expect(stage, HALTED, 'plain')
  stage.step({ ...FULL_BRAKE, door: 'openLeft' })
  await expect(stage, '这里没有站台，不能开门。', 'caution')
  holdTicks(stage, 200)
  await expect(stage, HALTED, 'plain')
  stage.step({ emergency: true })
  await expect(stage, '紧急制动，已停稳。按住 S 拉到全制动。', 'alarm')
  stage.step({ ...FULL_BRAKE, releaseEmergency: true })
  await expect(stage, HALTED, 'plain')
})

test('规章档：灯亮后要先确认，按钮可用键盘；再次开门后作废；另两档没有这一步', async () => {
  await open({ doneHints: ['closeDoors'] })
  const stage = createStage('rules'), confirm = button('确认门关好')
  await read(stage)
  assert.equal(await confirm.isVisible(), false)
  lockDoors(stage)
  await expect(stage, '「门关好」灯亮了吗？看清楚后点「确认门关好」。', 'caution')
  assert.equal(await confirm.isVisible(), true)
  assert.deepEqual(await takeCalls(), [], '没点之前不能算确认')
  // 接线层还没放行，内核里手柄没动，仪表上的实时手柄已经推了
  await bench.call('show', { ...stage.view(), handle: 200 })
  assert.equal(await bench.page.locator('.hud-message').innerText(), '还没确认「门关好」，牵引不起作用。点「确认门关好」。')
  await confirm.click()
  assert.deepEqual(await takeCalls(), ['confirmed:true'])
  assert.equal(await confirm.isVisible(), false)
  assert.equal(await bench.page.evaluate(() => document.activeElement?.closest('.hud') ?? null), null)
  await expect(stage, HINTS.start, 'hint')

  const driver = createDriver()
  stage.until(driver, running(600))
  await read(stage)
  assert.deepEqual(await takeCalls(), ['hint:start'], '开车途中一直有效')
  stage.until(driver, ({ phase }) => phase === 'stopped')
  await read(stage)
  assert.deepEqual(await takeCalls(), ['hint:brake', 'confirmed:false'])
  stage.until(driver, ({ phase }) => phase === 'readyToDepart')
  await read(stage)
  await confirm.focus()
  await bench.page.keyboard.press('Enter')
  assert.deepEqual(await takeCalls(), ['confirmed:true'])
  // 重开回到徐家汇发车前：步号倒退，要重新确认
  const again = createStage('rules')
  lockDoors(again)
  await read(again)
  assert.deepEqual(await takeCalls(), ['confirmed:false'])
  assert.equal(await confirm.isVisible(), true)

  for (const difficulty of ['easy', 'driver'] as const) {
    await open()
    const other = createStage(difficulty)
    lockDoors(other)
    await read(other)
    assert.equal(await confirm.isVisible(), false, difficulty)
  }
})

test('体验档：该拉七成时提示一次，拉到就消失，快停时不再催；另两档不提示；停准后说正在开门', async () => {
  for (const difficulty of ['easy', 'driver', 'rules'] as const) {
    await open()
    const stage = createStage(difficulty)
    const neededMs2 = () => stage.now().train.v ** 2 / 2 / stage.now().stop.distanceM
    stage.until((now) => ({ ...createDriver()(now), ...(now.phase === 'running' && { handle: now.train.v < 20 ? 1000 : 0 }) }), ({ train, stop }) => stop.distanceM < 900 && train.v ** 2 / 2 / stop.distanceM > 0.69)
    assert.ok(neededMs2() < 0.7)
    assert.equal(await read(stage), '', `${difficulty} 还早`)
    stage.until(() => IDLE, () => neededMs2() >= 0.7)
    assert.equal(await read(stage), difficulty === 'easy' ? '现在拉到约七成。' : '', difficulty)
    if (difficulty !== 'easy') continue
    stage.step({ handle: -650 })
    assert.equal(await read(stage), '现在拉到约七成。')
    stage.step({ handle: -700 })
    assert.equal(await read(stage), '')
    stage.step({ handle: -600 })
    assert.equal(await read(stage), '', '已经拉到过，不反复催')
  }
  await open()
  assert.match(await read(stopAtHengshan(0, 'easy')), /^停准了，误差 [−+]?0\.\d\d m。正在开门。$/)
})

test('改了键位，每句话都跟着变，不再出现默认键；没绑键就说按钮名', async () => {
  const keys = { ...DEFAULT_BINDINGS, traction: ['KeyI'], brake: ['KeyK'], neutral: ['KeyL'], close: ['Digit5'], creep: ['ArrowUp'], emergency: ['Enter'] }
  await open({ keys, doneHints: [] })
  const stage = createStage()
  assert.equal(await read(stage), '按 5 关门。')
  lockDoors(stage)
  assert.equal(await read(stage), '按住 I 起动。红针是限速，黄针是你的速度。')
  stage.until(createDriver(), ({ train }) => train.v > 8)
  assert.equal(await read(stage), '看到 350 米标，按住 K 拉到约七成。')
  stage.until(createDriver(), running(900))
  stage.step({ emergency: true })
  stage.until(() => IDLE, ({ train }) => train.v === 0)
  assert.equal(await read(stage), '紧急制动，已停稳。按住 K 拉到全制动。')
  stage.step({ handle: -1000 })
  assert.equal(await read(stage), '紧急制动，已停稳。松开回车，再点「缓解紧急」。')
  const short = stopAtHengshan(-1)
  short.step({ handle: 0 })
  assert.match(await read(short), /按住 K 拉到全制动，再按 ↑ 慢速前行。$/)
  short.step({ handle: -1000, creep: true })
  assert.match(await read(short), /先按 L 回零，再按一两下 I。$/)
  await open({ keys: { ...keys, close: [], traction: [] }, doneHints: [] })
  const unbound = createStage()
  assert.equal(await read(unbound), '点「关门」关门。')
  lockDoors(unbound)
  assert.match(await read(unbound), /^按住「牵引」起动。/)
})

test('版面：起步、超速、停短、慢速前行、紧急、规章确认在两种尺寸都放得下，不压画面', async () => {
  const shoot = async (name: string, stage: Stage) => {
    await read(stage)
    await checkLayout(bench.page, name, '.hud', 'step4')
    const [view, line, panel] = await Promise.all(['.hud-window', '.hud-guide', '.hud-panel'].map((selector) => bench.page.locator(selector).boundingBox()))
    assert.ok(view && line && panel)
    assert.ok(view.y + view.height <= line.y + 0.5 && line.y + line.height <= panel.y + 0.5, `${name} 三块上下相接`)
    for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 640 }]) {
      await bench.page.setViewportSize(size)
      const fits = await bench.page.evaluate(() => {
        const message = document.querySelector('.hud-message'), window = document.querySelector('.hud-window')
        return { isWhole: !!message && message.scrollWidth <= message.clientWidth && message.scrollHeight <= message.clientHeight, share: (window?.clientHeight ?? 0) / innerHeight }
      })
      assert.ok(fits.isWhole && fits.share > 0.5, `${name} ${size.width}：${JSON.stringify(fits)}`)
    }
  }
  await open({ doneHints: [] })
  const stage = createStage()
  await shoot('guide-depart', stage)
  lockDoors(stage)
  await shoot('guide-start', stage)
  stage.until(createDriver(), running(700))
  await read(stage) // 起动提示在这里完成
  await shoot('guide-running', stage)
  stage.until(() => ({ ...IDLE, handle: 1000 }), ({ atc }) => atc.overspeed)
  stage.step({ handle: 1000 })
  await shoot('guide-overspeed', stage)
  stage.step({ emergency: true })
  stage.until(() => ({ ...IDLE, handle: -1000 }), ({ train }) => train.v === 0)
  await shoot('guide-emergency', stage)

  await open()
  const short = stopAtHengshan(-1)
  short.step({ handle: 0 })
  await shoot('guide-short', short)
  short.step({ handle: -1000, creep: true })
  await shoot('guide-creep', short)
  await shoot('guide-over', stopAtHengshan(0.8))
  const rules = createStage('rules')
  lockDoors(rules)
  await shoot('guide-confirm', rules)
  assert.deepEqual(bench.problems, [])
})
