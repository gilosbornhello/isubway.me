import { lineRides } from '../line/metro-rides.ts'
import { loadNetwork } from '../line/city-network-load.ts'
import type { MetroNetwork } from '../line/shanghai-schema.ts'
import { loadStationFacts } from '../line/station-facts-load.ts'
import type { StationFacts } from '../line/station-facts.ts'
import { openCard, type CardBook } from '../ui/station-card.ts'
import { text } from '../ui/text.zh.ts'

// 车站卡的正文和资料，单独一个脚本，由 parts.ts 登记。读过的留着，之后断网也能再打开。

let small: Promise<StationFacts> | null = null, whole: Promise<StationFacts> | null = null

/** 三站挑战的三座不用读线网。没读到的不记着，下次再试 */
const loadSmall = (): Promise<StationFacts> => (small ??= loadStationFacts(null).catch((error: unknown) => { small = null; throw error }))
const loadWhole = (network?: MetroNetwork): Promise<StationFacts> => (whole ??= Promise.resolve(network ?? loadNetwork()).then(loadStationFacts).catch((error: unknown) => { whole = null; throw error }))

function lineOf(line: string, network?: MetroNetwork): ReturnType<CardBook['lineOf']> {
  // 先只能看的线没有短程，名字到线网里找
  const own = lineRides().find(({ id }) => id === line), name = own?.name ?? network?.lines.find(({ id }) => id === line)?.name.zh
  return { label: name === undefined ? line : text.atlas.short(line, name), name: name ?? line, colour: own?.colour ?? '#59666c' }
}

/** 提前读好。读不到不作声 */
export const warm = (network?: MetroNetwork): void => { (network ? loadWhole(network) : loadSmall()).catch(() => undefined) }

export interface CardRequest { readonly station: string; readonly stations: readonly string[]; /** 不管 stations，全网的站都列出来 */ readonly isWhole?: boolean; readonly network?: MetroNetwork; readonly onClose: () => void }
export function openLoaded(root: HTMLElement, { station, stations, isWhole = false, network, onClose }: CardRequest): () => void {
  async function load(): Promise<CardBook> {
    if (isWhole) {
      const own = network ?? await loadNetwork(), { nameOf, cardOf } = await loadWhole(own)
      return { nameOf, cardOf, lineOf: (line) => lineOf(line, own), stations: own.lines.flatMap((line) => line.stations) }
    }
    const wanted = [station, ...stations], first = whole ?? (network ? loadWhole(network) : loadSmall()), facts = await first
    const { nameOf, cardOf } = wanted.every(facts.has) ? facts : await loadWhole(network)
    return { nameOf, cardOf, lineOf: (line) => lineOf(line, network) }
  }
  return openCard(root, { station, stations, load, onClose })
}
