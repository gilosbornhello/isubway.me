import type { RealRoad, RoadClass, StreetTile } from '../../src/line/street-tiles.ts'

// 手写的一小块街道，形状照 street-tiles.ts：两横两纵四个路口、一处丁字口、一对双向分开的大路和几条小路。只用来测画法和车流。

const road = (id: number, cls: RoadClass, points: readonly (readonly [number, number])[], ends: readonly [number, number], lanes: number, more: Partial<RealRoad> = {}): RealRoad =>
  ({ id, class: cls, points: points.map(([x, z]) => ({ x, z })), ends, lanes, lanesLevel: 'inferred', widthM: lanes * 3.3, oneway: false, bridge: false, tunnel: false, layer: 0, ...more })
/** 路口编号：1 至 4 是四个大路口，5 是丁字口，6 是小路口 */
export const SAMPLE: StreetTile = {
  key: 'sample', box: [-400, -400, 700, 700], buildings: [], areas: [],
  roads: [
    road(1, 'primary', [[-300, 0], [0, 0]], [-1, 1], 4, { name: '东西大街' }), road(2, 'primary', [[0, 0], [160, 8], [300, 0]], [1, 2], 4, { name: '东西大街' }), road(3, 'primary', [[300, 0], [620, 0]], [2, -1], 4, { name: '东西大街' }),
    road(4, 'secondary', [[-300, 280], [0, 280]], [-1, 3], 2, { name: '南街' }), road(5, 'secondary', [[0, 280], [300, 280]], [3, 4], 2, { name: '南街' }), road(6, 'secondary', [[300, 280], [620, 300]], [4, -1], 2, { name: '南街' }),
    road(7, 'secondary', [[0, -300], [0, 0]], [-1, 1], 4, { name: '西路' }), road(8, 'secondary', [[0, 0], [0, 280]], [1, 3], 4, { name: '西路' }), road(9, 'secondary', [[0, 280], [0, 530]], [3, -1], 4, { name: '西路' }),
    road(10, 'tertiary', [[300, -300], [300, 0]], [-1, 2], 2, { name: '东路' }), road(11, 'tertiary', [[300, 0], [300, 150]], [2, 6], 2, { name: '东路' }), road(12, 'tertiary', [[300, 150], [300, 280]], [6, 4], 2, { name: '东路' }),
    road(13, 'residential', [[300, 150], [520, 150]], [6, -1], 2, { name: '里弄路' }),
    // 双向分开的大路，和一条丁字相接的路
    road(14, 'trunk', [[-300, 600], [0, 594], [30, 594]], [-1, 5], 3, { oneway: true, name: '大道' }), road(15, 'trunk', [[30, 594], [620, 594]], [5, -1], 3, { oneway: true, name: '大道' }),
    road(16, 'trunk', [[620, 574], [30, 574]], [-1, 5], 3, { oneway: true, name: '大道' }), road(17, 'trunk', [[30, 574], [-300, 574]], [5, -1], 3, { oneway: true, name: '大道' }),
    road(18, 'secondary', [[30, 594], [36, 690]], [5, -1], 4, { name: '支路' }),
    road(19, 'service', [[150, 4], [150, 120]], [-1, -1], 1), road(20, 'footway', [[100, 280], [100, 180]], [-1, -1], 0),
  ],
  junctions: [1, 2, 3, 4, 5].map((id) => ({ id, at: ([[0, 0], [300, 0], [0, 280], [300, 280], [30, 584]] as const).map(([x, z]) => ({ x, z }))[id - 1] ?? { x: 0, z: 0 }, signals: true, crossings: 4 })),
  spots: [{ kind: 'busStop', at: { x: 120, z: 12 }, headingRad: Math.PI / 2 }, { kind: 'subwayEntrance', at: { x: 60, z: 16 }, headingRad: 0 }],
}
export const SIGNALS: ReadonlySet<number> = new Set(SAMPLE.junctions.filter((j) => j.signals).map((j) => j.id))
