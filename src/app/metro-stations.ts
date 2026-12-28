import { doorOf, platformOf, stationFormOf } from '../line/metro-doors.ts'
import { addedLine } from '../line/added-lines.ts'
import { berthKindOf, platformFormOf } from '../line/metro-forms.ts'
import { bareRows } from '../line/gate-gaps.ts'
import { longestAt } from '../line/metro-cabs.ts'
import { gateOf } from '../line/metro-gates.ts'
import { servicesOf, terminiOf, type ServiceId } from '../line/metro-fleet.ts'
import type { Transfer } from '../line/shanghai-route.ts'
import type { MetroNetwork, MetroRoute } from '../line/shanghai-schema.ts'
import type { StationStyles } from '../line/station-styles.ts'
import { text } from '../ui/text.zh.ts'
import type { RouteLooks } from '../world/atlas.ts'
import { LINE_COLOURS } from '../world/city-lines.ts'
import type { BoardText } from '../world/exterior-boards.ts'

// 全网驾驶的车站：把资料里的开门侧、站台号、站型和可换的线，换成画面要的样子和站牌上的字。

const FALLBACK = 0x59666c
const colourOf = (line: string): number => LINE_COLOURS[line] ?? FALLBACK
/** 画布和样式用的写法 */
export const inkOf = (line: string): string => `#${colourOf(line).toString(16).padStart(6, '0')}`

/** 给了 styles，各站才有自己的造型。beside 见 RouteLooks。hasGates 是 false 时不画站台门：回看站台门画出来以前的记录。isDrawn 见 RouteLooks */
export function looksFor(route: MetroRoute, service: ServiceId | undefined, styles?: StationStyles, beside?: string, hasGates = true, isDrawn = false): RouteLooks {
  return {
    id: service ?? 'all', ...(!hasGates && { isGateless: true }), ...(isDrawn && { isDrawn }), ...(beside !== undefined && { beside }), ...(styles && { styleOf: styles.styleOf }),
    lookOf(station) {
      // 磁浮的“又有岛又有侧”就是一岛两侧，两边都画。地铁的各有各的摆法，照旧只画停靠的那座
      const form = stationFormOf(station), { side } = doorOf(route.id, station, service), berth = styles && berthKindOf(route.id, station, side), gate = styles && hasGates && gateOf(station, route.id), longest = longestAt(route.line, station)
      return { side, colour: colourOf(route.line), ...(berth && { berth }), ...(berth && addedLine()?.line === route.line && platformFormOf(station).form === 'mixed' && { isTwin: true as const }), ...(gate && { gate }), ...(longest && { longest }), ...(form && { form: form.form }), ...(form?.with !== undefined && { mateColour: colourOf(form.with) }) }
    },
  }
}

/** 会伸进车体的几排站台门先不画，见 gate-gaps.ts */
export function withBareGates(route: string, looks: RouteLooks): RouteLooks {
  return { ...looks, lookOf(station) { const look = looks.lookOf(station), bareGates = look.gate ? bareRows(route, station) : []; return bareGates.length > 0 ? { ...look, bareGates } : look } }
}

/** 站牌：站名、开往哪里、站台号、可换的线，并写明是示意。transfersAt 给的是现有换乘点，不保证站内能走通，所以只写「附近」 */
export function boardsFor({ stations, lines }: Pick<MetroNetwork, 'stations' | 'lines'>, transfersAt: (station: string) => readonly Transfer[]): (route: MetroRoute, station: string, service?: string) => BoardText {
  const names = new Map(stations.map(({ id, name }) => [id, name.zh])), nameOf = (id: string) => names.get(id) ?? id, words = text.atlas.board, own = text.metro.board
  return (route, station, service) => {
    const { id, line, stops, loop } = route, called = servicesOf(id).find((own) => own.id === service), at = (own: string) => stops.findIndex((stop) => stop.station === own), end = terminiOf(route, called?.id)[1]
    // 折返点再往前的站，这趟车不到，照整条交路写
    const last = at(station) > at(end) ? terminiOf(route)[1] : end, platform = platformOf(id, station), others = new Set(transfersAt(station).map((transfer) => transfer.line).filter((other) => other !== line))
    return {
      title: nameOf(station), toward: loop ? words.loop[loop] : last === station ? words.last : words.toward(nameOf(last)), note: words.note,
      dress: {
        colour: inkOf(line), platform: platform && own.platform(platform.value), transferText: stationFormOf(station)?.form === 'same-level' ? own.sameLevel : own.nearby,
        transfers: lines.filter((other) => others.has(other.id)).map((other) => ({ label: text.atlas.short(other.id, other.name.zh), colour: inkOf(other.id) })),
      },
    }
  }
}
