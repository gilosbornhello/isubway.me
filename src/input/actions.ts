// 动作表与默认键位，见 docs/01 第 3.2 节。键用 KeyboardEvent.code，按位置认，中文输入法开着也能用。

export const DRIVE_ACTIONS = [
  'traction', 'brake', 'neutral', 'emergency', 'openLeft', 'openRight', 'close', 'creep', 'horn',
  // 这两个没有默认键，由画面上的按钮触发
  'requestOverride', 'releaseEmergency',
] as const
/** 不进内核指令，由 app 处理 */
export const SHELL_ACTIONS = ['view', 'report', 'pause'] as const
export const ACTIONS = [...DRIVE_ACTIONS, ...SHELL_ACTIONS] as const

export type DriveAction = (typeof DRIVE_ACTIONS)[number]
export type ShellAction = (typeof SHELL_ACTIONS)[number]
export type Action = DriveAction | ShellAction
export type Bindings = Readonly<Record<Action, readonly string[]>>

export const DEFAULT_BINDINGS: Bindings = {
  traction: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  neutral: ['KeyX'],
  emergency: ['Space'],
  openLeft: ['KeyQ'],
  openRight: ['KeyE'],
  close: ['KeyR'],
  creep: ['KeyF'],
  horn: ['KeyH'],
  requestOverride: [],
  releaseEmergency: [],
  view: ['KeyC'],
  report: ['KeyM'],
  pause: ['Escape', 'KeyP'],
}

/** 键盘不处理带修饰键的组合，绑了也按不出来 */
const UNUSABLE_CODE = /^(|Unidentified|(Meta|Control|Alt)(Left|Right))$/

export const isShellAction = (action: Action): action is ShellAction => SHELL_ACTIONS.some((shell) => shell === action)

export function actionFor(bindings: Bindings, code: string): Action | null {
  return ACTIONS.find((action) => bindings[action].includes(code)) ?? null
}

export type RebindResult =
  | { readonly ok: true; readonly bindings: Bindings }
  | { readonly ok: false; readonly reason: 'empty' }
  | { readonly ok: false; readonly reason: 'unusable'; readonly code: string }
  | { readonly ok: false; readonly reason: 'conflict'; readonly code: string; readonly usedBy: Action }

/** 用 codes 换掉这个动作原来的全部键。不成功时说明原因，原表不变 */
export function rebind(bindings: Bindings, action: Action, codes: readonly string[]): RebindResult {
  if (codes.length === 0 && DEFAULT_BINDINGS[action].length > 0) return { ok: false, reason: 'empty' }
  for (const code of codes) {
    if (UNUSABLE_CODE.test(code)) return { ok: false, reason: 'unusable', code }
    const usedBy = actionFor(bindings, code)
    if (usedBy && usedBy !== action) return { ok: false, reason: 'conflict', code, usedBy }
  }
  return { ok: true, bindings: { ...bindings, [action]: [...new Set(codes)] } }
}

export interface Conflict { readonly code: string; readonly actions: readonly Action[] }

/** 检查整张表。从存档读回的键位表没有经过 rebind，要用它核对 */
export function conflictsIn(bindings: Bindings): Conflict[] {
  const codes = new Set(ACTIONS.flatMap((action) => bindings[action]))
  return [...codes]
    .map((code) => ({ code, actions: ACTIONS.filter((action) => bindings[action].includes(code)) }))
    .filter(({ actions }) => actions.length > 1)
}
