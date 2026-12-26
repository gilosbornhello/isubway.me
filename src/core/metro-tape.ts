import type { MetroCommand } from './metro.ts'

// 全网驾驶的录带：每一步送进仿真的指令，一步不漏。照着再走一遍，位置和时刻逐位相同。
// 存的是「这样的变化连着几步」。手柄匀着走、一直不动都只占一条；写成文字时常见的一步只占一个字。

/** isAuto：这一步是系统在开 */
export interface TapeTurn { readonly command: MetroCommand; readonly isAuto: boolean }
/** 连着 count 步，每步手柄加 by，别的都是 flags */
interface Run { count: number; readonly by: number; readonly flags: number }

const DOORS = ['none', 'open', 'openLeft', 'openRight', 'close'] as const
const EMERGENCY = 1, CREEP = 2, ASSIST = 4, AUTO = 8, DOOR = 16
const FLAGS_END = DOOR * DOORS.length
const HANDLE_FULL = 1000
/** 单字：手柄加 -MIDDLE 到 +MIDDLE 走一步，其余和上一条相同 */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', MIDDLE = 31
const RADIX = 36
/** 一天的步数。再长就不是一趟车了 */
const MOST_TICKS = 86_400 * 50

const flagsOf = ({ command: { emergency, creep, assist, door }, isAuto }: TapeTurn): number =>
  (emergency ? EMERGENCY : 0) + (creep ? CREEP : 0) + (assist ? ASSIST : 0) + (isAuto ? AUTO : 0) + DOORS.indexOf(door) * DOOR

export interface MetroTape {
  /** 录了多少步 */
  readonly ticks: number
  add(command: MetroCommand, isAuto: boolean): void
  /** 只留前 ticks 步，重开时用 */
  cut(ticks: number): void
  write(): string
}

export function createMetroTape(text = ''): MetroTape {
  const runs = readRuns(text)
  let ticks = runs.reduce((sum, { count }) => sum + count, 0), handle = runs.reduce((sum, { count, by }) => sum + count * by, 0)
  return {
    get ticks() { return ticks },
    add(command, isAuto) {
      const by = command.handle - handle, flags = flagsOf({ command, isAuto }), last = runs.at(-1)
      if (last && last.by === by && last.flags === flags) last.count++
      else runs.push({ count: 1, by, flags })
      handle = command.handle
      ticks++
    },
    cut(most) {
      while (ticks > most) {
        const last = runs.at(-1)
        if (!last) return
        const gone = Math.min(last.count, ticks - most)
        last.count -= gone
        ticks -= gone
        handle -= gone * last.by
        if (last.count === 0) runs.pop()
      }
    },
    write() {
      let flags = 0
      return runs.map((run) => {
        const isShort = run.count === 1 && run.flags === flags && Math.abs(run.by) <= MIDDLE
        flags = run.flags
        return isShort ? LETTERS[run.by + MIDDLE] ?? '' : `(${run.count.toString(RADIX)},${run.by.toString(RADIX)},${run.flags.toString(RADIX)})`
      }).join('')
    },
  }
}

/** 逐步读出来。录带不合格抛 RangeError */
export function* readTape(text: string): Generator<TapeTurn> {
  let handle = 0
  for (const { count, by, flags } of readRuns(text)) {
    const door = DOORS[Math.floor(flags / DOOR)] ?? 'none', has = (flag: number): boolean => Math.floor(flags / flag) % 2 === 1
    const rest = { emergency: has(EMERGENCY), creep: has(CREEP), assist: has(ASSIST), door }, isAuto = has(AUTO)
    for (let i = 0; i < count; i++) {
      handle += by
      yield { command: { handle, ...rest }, isAuto }
    }
  }
}

function readRuns(text: string): Run[] {
  const runs: Run[] = []
  let flags = 0, at = 0, ticks = 0, handle = 0
  const bad = (why: string): never => { throw new RangeError(`录带第 ${at + 1} 个字：${why}`) }
  while (at < text.length) {
    let run: Run
    if (text[at] === '(') {
      const end = text.indexOf(')', at), [count, by, own, ...more] = text.slice(at + 1, end).split(',')
      if (end < 0 || count === undefined || by === undefined || own === undefined || more.length > 0) return bad('没有写全')
      run = { count: Number.parseInt(count, RADIX), by: Number.parseInt(by, RADIX), flags: Number.parseInt(own, RADIX) }
      at = end + 1
    } else {
      const by = LETTERS.indexOf(text[at] ?? '')
      if (by < 0) return bad('不认识')
      run = { count: 1, by: by - MIDDLE, flags }
      at++
    }
    if (!(run.count >= 1) || !(run.flags >= 0 && run.flags < FLAGS_END) || !Number.isInteger(run.by)) return bad('数不对')
    ticks += run.count
    handle += run.count * run.by
    if (ticks > MOST_TICKS || Math.abs(handle) > HANDLE_FULL) return bad('手柄或步数过了头')
    flags = run.flags
    runs.push(run)
  }
  return runs
}
