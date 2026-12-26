import { isTurned, stepTurn, TURN_START, turnShare, type TurnStep, type TurnStepId } from '../core/turnback.ts'
import type { TurnPanel } from '../ui/duty-end.ts'
import { openPart } from '../ui/part.ts'
import type { MetroVisit } from '../world/metro-crowd.ts'
import { dutyEndPart } from './trip-desk.ts'

// 到终点换到另一头：步骤一样一样按，镜头跟着从这头转到那头。规则在 core/turnback.ts，这里只管时间和画面。

const STEP_S = 0.02
/** 干等的几步放快些，钟也跟着走快。游戏约定 */
const RATE: Readonly<Record<TurnStepId, number>> = { close: 1, neutral: 1, remove: 3, walk: 25, switch: 3, activate: 3 }

export interface TurnDeskOptions {
  readonly root: HTMLElement
  readonly station: string
  readonly steps: readonly TurnStep[]
  readonly isSystem: boolean
  /** 到站时几点，null 是不按时刻表 */
  readonly clockS: number | null
  readonly plan: string
  /** 镜头绕着车转多少弧度 */
  readonly onOrbit: (rad: number) => void
  /** 全做完、玩家按了「往回开」。elapsedS 是到站以后过了多久 */
  readonly onTurned: (elapsedS: number) => void
  readonly onLeave: () => void
}
export interface TurnDesk {
  step(seconds: number): void
  readonly doorProgress: number
  /** 站台上的人要知道门什么时候关 */
  visits(own: readonly MetroVisit[], timeS: number): readonly MetroVisit[]
  /** 已经转过去的角度，换到反方向的交路时减掉 */
  readonly turnedRad: number
  close(): void
}

export function openTurnDesk({ root, station, steps, isSystem, clockS, plan, onOrbit, onTurned, onLeave }: TurnDeskOptions): TurnDesk {
  let state = TURN_START, isPressed = false, waitingS = 0, turnedRad = 0, closedAtS: number | null = null, panel: TurnPanel | null = null
  const elapsedS = (): number => state.tick * STEP_S, show = (): void => panel?.update(state, clockS === null ? null : clockS + elapsedS())
  const close = openPart(root, dutyEndPart, ({ openTurn }) => {
    panel = openTurn(root, { station, steps, isSystem, plan }, {
      onPress() { if (isTurned(state, steps)) onTurned(elapsedS()); else if (!state.isDoing) isPressed = true },
      onLeave,
    })
    show()
    return panel.close
  }, { onBack: onLeave })
  const turnId = isSystem ? 'switch' : 'walk'
  return {
    step(seconds) {
      if (!panel || isTurned(state, steps)) return
      waitingS += seconds * (state.isDoing || isPressed ? RATE[steps[state.index]?.id ?? 'close'] : 1)
      while (waitingS >= STEP_S && !isTurned(state, steps)) {
        waitingS -= STEP_S
        const { index } = state
        state = stepTurn(state, isPressed, steps)
        isPressed = false
        if (state.index !== index) { waitingS = 0; break } // 多出来的不带进下一步，快慢不一样
      }
      const at = steps.findIndex(({ id }) => id === turnId), share = state.index > at ? 1 : state.index === at ? turnShare(state, steps) : 0, goal = share * share * (3 - 2 * share) * Math.PI
      if (goal !== turnedRad) { onOrbit(goal - turnedRad); turnedRad = goal }
      show()
    },
    get doorProgress() { return state.index > 0 ? 0 : 1 - turnShare(state, steps) },
    visits(own, timeS) {
      if (closedAtS === null && (state.index > 0 || state.isDoing)) closedAtS = timeS
      return closedAtS === null ? own : own.map((visit, i) => (i === own.length - 1 ? { ...visit, closeS: closedAtS } : visit))
    },
    get turnedRad() { return turnedRad },
    close,
  }
}
