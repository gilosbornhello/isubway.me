import { AUTO_OFF, aimOf, autoAsk, closeInS, stepAuto, switchOff, switchOn, type AutoAim, type AutoAsk, type AutoPlan, type AutoState } from '../core/metro-auto.ts'
import type { MetroCommand, MetroSnapshot } from '../core/metro.ts'

// 一趟车旁边坐着的自动司机：开着时替玩家出手柄、开关门，玩家一动手柄就让开。
// 不碰页面。metro-run.ts 每一步在指令送进仿真之前叫它一次，仿真本身不知道有它。

/** 仿真一步多长 */
const STEP_S = 0.02

export interface PilotTurn {
  readonly timeMs: number
  /** 玩家自己的指令 */
  readonly command: MetroCommand
  /** 收这一步的按键之前，手柄在哪里 */
  readonly wasHandle: number
  readonly now: MetroSnapshot
  /** 见 MetroState */
  readonly drive: number
}
export interface AutoPilot {
  readonly plan: AutoPlan
  readonly isOn: boolean
  /** 等玩家做什么 */
  ask(now: MetroSnapshot): AutoAsk | null
  /** 停站还剩多少秒，见 metro-auto.ts */
  closeInS(now: MetroSnapshot): number | null
  /** 屏幕上的目标速度和目标距离。手动开时也有 */
  aim(now: MetroSnapshot): AutoAim
  readonly isHeld: boolean
  /** 到现在系统开了多久、玩家开了多久，秒。重开作废的不算 */
  driven(now: MetroSnapshot): { readonly autoS: number; readonly manualS: number }
  /** 按下主按钮，照现在等的那件事做。到了 timeMs 那一步才生效，帧率高低不影响结果 */
  confirm(timeMs: number): void
  /** 接手或交还 */
  toggle(timeMs: number): void
  step(turn: PilotTurn): MetroCommand
  /** 重开之后。开着的仍开着，从头等起 */
  rewind(now: MetroSnapshot, isTrip: boolean): void
  /** 谁开了哪几段和现在做到哪一步，可 JSON 往返。存下来，下次接着开时还给它 */
  save(): PilotMark
  restore(mark: PilotMark): void
}
export interface PilotMark { readonly state: AutoState; readonly turns: readonly { readonly tick: number; readonly isOn: boolean }[] }

export function createAutoPilot(plan: AutoPlan): AutoPilot {
  let state: AutoState = { ...AUTO_OFF, isOn: true }
  /** 从哪一步起换了谁开 */
  let turns: { readonly tick: number; readonly isOn: boolean }[] = [{ tick: 0, isOn: true }]
  const noteTurn = (tick: number): void => { if (turns.at(-1)?.isOn !== state.isOn) turns.push({ tick, isOn: state.isOn }) }
  let queue: { readonly does: 'confirm' | 'toggle'; readonly timeMs: number }[] = []
  return {
    plan,
    get isOn() { return state.isOn },
    get isHeld() { return state.isHeld },
    ask: (now) => autoAsk(state, now, plan),
    closeInS: (now) => (state.isOn ? closeInS(state, now, plan) : null),
    aim: (now) => aimOf(now, plan, state.isOn),
    driven({ tick }) {
      const sumS = (isOn: boolean): number => turns.reduce((sum, own, i) => sum + (own.isOn === isOn ? (turns[i + 1]?.tick ?? tick) - own.tick : 0), 0) * STEP_S
      return { autoS: sumS(true), manualS: sumS(false) }
    },
    confirm(timeMs) { queue.push({ does: 'confirm', timeMs }) },
    toggle(timeMs) { queue.push({ does: 'toggle', timeMs }) },
    step({ timeMs, command, wasHandle, now, drive }) {
      const due = queue.filter((item) => item.timeMs <= timeMs)
      queue = queue.filter((item) => item.timeMs > timeMs)
      // 等人对位时，按主键就是接手
      const isAligning = autoAsk(state, now, plan) === 'align'
      for (const { does } of due) if (does === 'toggle' || isAligning) state = state.isOn ? switchOff(state) : switchOn(state, now, command.handle)
      // 动了手柄或按了慢速对位，就是要自己开。紧急制动和开关门不算
      if (state.isOn && (command.handle !== wasHandle || command.creep)) state = switchOff(state)
      noteTurn(now.tick)
      if (!state.isOn) return command
      const next = stepAuto(state, now, drive, due.some(({ does }) => does === 'confirm'), plan)
      state = next.state
      return { ...next.command, emergency: command.emergency, door: next.command.door === 'none' ? command.door : next.command.door }
    },
    rewind(now, isTrip) {
      queue = []
      if (isTrip) state = { ...state, isChecked: false }
      if (state.isOn) state = switchOn(state, now, 0)
      turns = isTrip ? [] : turns.filter(({ tick }) => tick < now.tick)
      noteTurn(now.tick)
    },
    save: () => ({ state, turns }),
    restore(mark) {
      queue = []
      state = mark.state
      turns = [...mark.turns]
    },
  }
}
