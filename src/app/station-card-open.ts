import { RIDES } from '../line/metro-rides.ts'
import { loadShanghaiNetwork } from '../line/shanghai-load.ts'
import type { ShanghaiNetwork } from '../line/shanghai-schema.ts'
import { loadStationFacts } from '../line/station-facts-load.ts'
import type { StationFacts } from '../line/station-facts.ts'
import { openCard, type CardBook } from '../ui/station-card.ts'
import { text } from '../ui/text.zh.ts'

// 车站卡的正文和资料，单独一个脚本，由 parts.ts 登记。读过的留着，之后断网也能再打开。

let small: Promise<StationFacts> | null = null, whole: Promise<StationFacts> | null = null

/** 三站挑战的三座不用读线网。没读到的不记着，下次再试 */
const loadSmall = (): Promise<StationFacts> => (small ??= loadStationFacts(null).catch((error: unknown) => { small = null; throw error }))
const loadWhole = (network?: ShanghaiNetwork): Promise<StationFacts> => (whole ??= Promise.resolve(network ?? loadShanghaiNetwork()).then(loadStationFacts).catch((error: unknown) => { whole = null; throw error }))

function lineOf(line: string): ReturnType<CardBook['lineOf']> {
  const own = RIDES.find(({ id }) => id === line)
  return { label: own ? text.atlas.short(line, own.name) : line, name: own?.name ?? line, colour: own?.colour ?? '#59666c' }
}

/** 提前读好。读不到不作声 */
export const warm = (network?: ShanghaiNetwork): void => { (network ? loadWhole(network) : loadSmall()).catch(() => undefined) }

export interface CardRequest { readonly station: string; readonly stations: readonly string[]; readonly network?: ShanghaiNetwork; readonly onClose: () => void }
export function openLoaded(root: HTMLElement, { station, stations, network, onClose }: CardRequest): () => void {
  async function load(): Promise<CardBook> {
    const wanted = [station, ...stations], first = whole ?? (network ? loadWhole(network) : loadSmall()), facts = await first
    const { nameOf, cardOf } = wanted.every(facts.has) ? facts : await loadWhole(network)
    return { nameOf, cardOf, lineOf }
  }
  return openCard(root, { station, stations, load, onClose })
}
