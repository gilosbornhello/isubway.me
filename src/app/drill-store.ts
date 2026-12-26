import type { StorageLike } from './store.ts'
import { cityKey } from './store-key.ts'

// 练习和值守的最好成绩，只存在本机。键和别的存档同一个开头，「清除本机数据」一起清掉。
// 只存一张「哪一项 → 一个数」的表，别的都不收。

/** 上海的。别的城的键见 store-key.ts */
export const DRILL_KEY = 'itrain:v1:drills'
const drillKey = (): string => cityKey('drills')
const NAME = /^(align|blind|eco|smooth|ontime|duty):[\w-]{1,12}(:rain)?$/

export interface DrillStore {
  best(name: string): number | null
  /** 更好才存。返回是不是更好、存没存下 */
  offer(name: string, score: number, isHigherBetter?: boolean): { readonly isBest: boolean; readonly isSaved: boolean }
}
function read(storage: StorageLike | null): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(drillKey()) ?? '{}')
    if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return {}
    return Object.fromEntries(Object.entries(saved).filter((own): own is [string, number] => NAME.test(own[0]) && typeof own[1] === 'number' && Number.isFinite(own[1]) && own[1] >= 0))
  } catch { return {} } // 坏的、读不了的都当没有
}
const local = (): StorageLike | null => { try { return window.localStorage } catch { return null } }

export function createDrillStore(storage: StorageLike | null = local()): DrillStore {
  return {
    best: (name) => read(storage)[name] ?? null,
    offer(name, score, isHigherBetter = false) {
      if (!NAME.test(name) || !Number.isFinite(score) || score < 0) throw new RangeError(`成绩不合格：${name} ${score}`)
      const all = read(storage), old = all[name]
      if (old !== undefined && (isHigherBetter ? score <= old : score >= old)) return { isBest: false, isSaved: true }
      try {
        if (!storage) return { isBest: true, isSaved: false }
        storage.setItem(drillKey(), JSON.stringify({ ...all, [name]: score }))
        return { isBest: true, isSaved: true }
      } catch { return { isBest: true, isSaved: false } }
    },
  }
}
