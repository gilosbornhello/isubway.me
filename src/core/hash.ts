import type { AtcState, DoorState, Phase, SimProgress, SimState } from './types.ts'

// 状态哈希，规则见 docs/02 第 9 节。
// 字段顺序和下面的编号一改，已有回放就全部对不上；移植到别的语言时要照抄，字节序为小端。

const PHASE_CODES: Readonly<Record<Phase, number>> = { dwell: 0, readyToDepart: 1, running: 2, stopped: 3, finished: 4, failed: 5 }
const INTERVENTION_CODES: Readonly<Record<AtcState['intervention'], number>> = { none: 0, service: 1, emergency: 2 }
const DOOR_CODES: Readonly<Record<DoorState['state'], number>> = { closed: 0, open: 1, opening: 2, closing: 3 }
/** 代替 null。可以为空的几项都不会是负数 */
const NO_VALUE = -1

/** 可直接用于 sim.save() 的结果，得到 16 位小写十六进制 */
export function hashState(state: SimState): string {
  const { departure } = state
  const values = departure ? [...fieldsOf(state), 1, ...fieldsOf(departure)] : [...fieldsOf(state), 0]
  // 不同环境里 NaN 的字节可能不同，而且出现它就说明内核有错
  if (!values.every(Number.isFinite)) throw new RangeError('状态里有无效数值，不能求哈希')
  const normalized = Float64Array.from(values, (value) => value + 0) // 加 0 把 −0 归一成 0
  return fnv1a64(new Uint8Array(normalized.buffer))
}

function fieldsOf({ tick, phase, stationIndex, train, handle, atc, doors, marker, creepActive, realigned, emergencyCount, departedTick, arrivedTick }: SimProgress): number[] {
  return [
    tick, PHASE_CODES[phase], stationIndex,
    train.x, train.v, train.a, train.forceKN, handle,
    INTERVENTION_CODES[atc.intervention], atc.overspeedTick ?? NO_VALUE, Number(atc.needHandleNeutral),
    DOOR_CODES[doors.state], doors.ticks,
    marker ?? NO_VALUE, Number(creepActive), Number(realigned), emergencyCount,
    departedTick ?? NO_VALUE, arrivedTick ?? NO_VALUE,
  ]
}

/** 64 位值拆成高低两个 32 位整数。质数是 2^40 + 0x1b3，乘 2^40 等于把低位左移 8 位加到高位 */
export function fnv1a64(bytes: Uint8Array): string {
  let high = 0xcbf29ce4
  let low = 0x84222325
  for (const byte of bytes) {
    const mixed = (low ^ byte) >>> 0
    const product = mixed * 0x1b3 // 小于 2^41，双精度能精确表示
    low = product >>> 0
    high = (high * 0x1b3 + Math.floor(product / 0x1_0000_0000) + ((mixed << 8) >>> 0)) >>> 0
  }
  return hex32(high) + hex32(low)
}

const hex32 = (value: number): string => value.toString(16).padStart(8, '0')
