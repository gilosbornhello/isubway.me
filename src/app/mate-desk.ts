import type { MetroEvent, MetroSnapshot } from '../core/metro.ts'
import type { PastCurve } from '../ui/result.ts'
import { createMateSwitch, describeMate } from '../ui/mate.ts'
import { button, el } from '../ui/start.ts'
import { mateText as words } from '../ui/text.mate.zh.ts'
import type { TripRecord, TripSetup } from './journal.ts'
import type { JournalStore } from './journal-store.ts'
import { gapsOf, isBetter, mateKeyOf, mateScore, pointsOf, widestOf, type Mate } from './mate.ts'

// 和自己比的接线：选线页放不放开关、每站开门说一句、到站页列出来，再决定留哪一遍。

export interface MateDesk {
  readonly node: HTMLElement
  /** 选线页每画一次叫一次；选的没变就什么也不做 */
  offer(setup: TripSetup): void
  /** isFair 是 false 时不比也不记：练习、值守、路上有事 */
  begin(setup: TripSetup, isTimed: boolean, isFair: boolean): void
  /** 这趟从头重开 */
  again(): void
  /** 开门时返回要说的话 */
  onEvent(event: MetroEvent, now: MetroSnapshot): string | null
  /** 资料条上那一行。没在比为空 */
  readonly note: readonly (readonly [string, string])[]
  /** 开完了。hash 是现在的资料，total 是成绩单的总分；系统开过的不比也不记 */
  finish(record: TripRecord, own: { readonly hash: string; readonly total: number | null }): { readonly node: HTMLElement; readonly previous: PastCurve | null; readonly name: string } | null
}

export function createMateDesk(store: JournalStore | null, nameOf: (station: string) => string): MateDesk {
  const choice = createMateSwitch()
  let offered = '', trip = '', isTimed = false, isFair = false, mate: Mate | null = null, startS = 0, opens: (number | null)[] = [], gapS: number | null = null

  function again(): void {
    mate = isFair && choice.isOn ? store?.loadMate(trip) ?? null : null
    startS = 0
    opens = []
    gapS = null
    offered = ''
  }
  function keep(next: Mate): HTMLElement {
    const box = el('p', 'mate-kept')
    box.setAttribute('role', 'status')
    const ask = (): void => {
      const old = store?.oldestMate(next.trip)
      box.replaceChildren(words.full, ...(old ? [button(words.swap(old.from, old.to), 'menu-secondary', () => { store?.dropMate(old); if (store?.saveMate(next)) box.textContent = words.swapped; else ask() })] : []))
    }
    if (store && !store.saveMate(next)) ask()
    return box
  }

  return {
    node: choice.node,
    offer(setup) {
      const keys = [false, true].map((own) => mateKeyOf(setup, own)), all = keys.join()
      if (all === offered) return
      offered = all
      choice.show(keys.flatMap((key) => { const own = store?.loadMate(key); return own ? [own.score] : [] }))
    },
    begin(setup, timed, fair) {
      isFair = fair
      isTimed = timed
      trip = mateKeyOf(setup, timed)
      again()
    },
    again,
    onEvent(event, { timeS }) {
      if (event.type === 'departed' && event.stop === 0) { startS = timeS; opens = [0] }
      if (event.type !== 'doorOpened' || event.stop === 0) return null
      const at = opens[event.stop] = timeS - startS, before = mate?.stops[event.stop]?.atS ?? null
      if (!mate || before === null) return null
      gapS = at - before
      return words.live(mate.score, gapS)
    },
    get note() { return mate && gapS !== null ? [[words.choose, words.live(mate.score, gapS)] as const] : [] },
    finish(record, { hash, total }) {
      if (!store || !isFair || record.autoS > 0) return null
      const { stops, at, setup } = record, old = store.loadMate(trip), isStale = old !== null && old.hash !== hash
      const next: Mate = {
        trip, hash, at, from: nameOf(setup.from), to: nameOf(setup.to), score: mateScore({ isTimed, stops }, total), points: pointsOf(record.points),
        stops: stops.map(({ station, errorM }, i) => { const atS = opens[i]; return { station, atS: atS == null ? null : Math.round(atS * 10) / 10, errorM } }),
      }
      const isKept = old === null || isStale || isBetter(next, old), kept = isKept ? keep(next) : el('p', 'mate-kept', words.kept)
      if (isKept && kept.textContent === '') kept.textContent = isStale ? words.stale : old === null || old.score === null ? words.first : words.better
      if (!mate || !old || isStale) return { node: kept, previous: null, name: '' }
      const gaps = gapsOf(next, old), rows = next.stops.map(({ station, errorM }, i) => { const before = old.stops[i]?.errorM ?? null; return { name: nameOf(station), gapS: gaps[i] ?? null, offM: errorM === null || before === null ? null : Math.abs(errorM) - Math.abs(before) } })
      return {
        node: el('div', '', describeMate({ score: old.score, day: new Date(old.at).toLocaleDateString('sv'), rows, widest: widestOf(gaps) }), kept),
        previous: { samples: old.points.map(([m, speedKmh, atS]) => ({ m, speedKmh, limitKmh: null, handle: 0, atS })), isStale: false }, name: words.name(old.score),
      }
    },
  }
}
