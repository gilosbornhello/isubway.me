import { doorOf } from '../line/metro-doors.ts'
import type { MetroRoute, ShanghaiNetwork } from '../line/shanghai-schema.ts'
import { text } from '../ui/text.zh.ts'
import type { RouteLooks } from '../world/atlas.ts'
import type { BoardText } from '../world/exterior-boards.ts'

// 全网漫游的车站：站台在哪一侧，和全网驾驶一样问 doorOf。漫游每站都停，照普通车算；造型和颜色仍是中性示意。
// 列车停站也不开门。

export function roamLooks({ id }: MetroRoute): RouteLooks {
  return { id: 'roam', isShut: true, lookOf: (station) => ({ side: doorOf(id, station).side }) }
}

/** 站牌上写站名和开往哪里。环线没有终点，写内圈、外圈。不知道哪一侧的站两侧都画，牌子上说明白 */
export function roamBoards({ stations }: Pick<ShanghaiNetwork, 'stations'>): (route: MetroRoute, station: string) => BoardText {
  const names = new Map(stations.map(({ id, name }) => [id, name.zh])), nameOf = (id: string) => names.get(id) ?? id, words = text.atlas.board
  return ({ id, stops, loop }, station) => {
    const last = stops.at(-1)?.station ?? station
    return {
      title: nameOf(station), toward: loop ? words.loop[loop] : last === station ? words.last : words.toward(nameOf(last)),
      note: doorOf(id, station).side === null ? words.sideUnknown : words.note,
    }
  }
}
