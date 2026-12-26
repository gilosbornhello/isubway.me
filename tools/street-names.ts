// 楼、地和公交站写不写名字。只有人人都能去的几类写，其余单位一律不写：
// 拿名单去挡，等于在公开的仓库里替人标出来，所以反过来只列能写的类别。
import type { Tags } from './street-pbf.ts'
import { nameOf } from './street-source.ts'

/** 本来就对外开放的，名字照写 */
const OPEN: Readonly<Record<string, readonly string[]>> = {
  railway: ['station', 'halt'], public_transport: ['station'], aeroway: ['terminal'],
  leisure: ['park', 'playground', 'water_park'],
  tourism: ['museum', 'gallery', 'zoo', 'aquarium', 'theme_park'],
  amenity: ['library', 'theatre', 'cinema', 'arts_centre', 'place_of_worship', 'marketplace', 'bus_station', 'ferry_terminal'],
  shop: ['mall', 'department_store'],
  building: ['train_station', 'museum', 'library', 'theatre', 'cinema', 'church', 'cathedral', 'chapel', 'mosque', 'temple', 'synagogue', 'shrine', 'monastery'],
}
/** 也对外，但同一个标签下混着内部单位的，或者会借单位的名字：学校、体育场、公交站、水面。大学里单栋楼的名字是院系和实验室，不是校名，不收 */
const MIXED: Readonly<Record<string, readonly string[]>> = {
  amenity: ['school', 'kindergarten', 'college', 'university'], leisure: ['garden', 'stadium', 'sports_centre', 'sports_hall', 'pitch', 'track', 'ice_rink', 'swimming_pool'],
  building: ['school', 'kindergarten', 'stadium', 'sports_centre', 'sports_hall'],
  highway: ['bus_stop', 'pedestrian'], public_transport: ['platform'],
  place: ['square'], natural: ['water'], waterway: ['river', 'canal', 'stream', 'riverbank'],
}
/** 有这几样标签的，不管还标了什么都不写 */
const CLOSED: readonly string[] = ['military', 'office', 'industrial', 'government', 'disused:military']
/** 说明单位性质的通用字，不是哪一家的名字 */
const INNER = /军|軍|警|公安|党校|行政学院|干部学院|академи|国防|防衛|自衛|部队|部隊|监狱|看守|拘留|保密|基地|公司|集团|研究所|研究中心|实验室|研究院|设计院|воен|войск|кадет|суворов|нахимов|оборон|полиц|росгвард|институт|завод|(?<!\p{L})(?:нии|кб)(?!\p{L})|駐屯|defen[cs]e|military|\barmy\b|\bnavy\b|naval|air force|\bpolice\b|prison|jail|correction|detention/iu

const isIn = (list: Readonly<Record<string, readonly string[]>>, tags: Tags): boolean => Object.entries(list).some(([key, values]) => values.includes(tags[key] ?? ''))

export function publicNameOf(tags: Tags): string | undefined {
  if (CLOSED.some((key) => tags[key] !== undefined && tags[key] !== 'no') || tags['landuse'] === 'military' || tags['landuse'] === 'industrial' || tags['amenity'] === 'prison') return undefined
  const name = nameOf(tags)
  if (name === undefined || isIn(OPEN, tags)) return name
  return isIn(MIXED, tags) && !INNER.test(name) ? name : undefined
}
