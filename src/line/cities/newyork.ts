import { openEntry, type CityEntry } from '../city-entry.ts'

// 纽约的文件在哪里。地址要写成字面量，Vite 才会把它们当独立文件输出。

export const NEWYORK: CityEntry = {
  id: 'newyork',
  name: '纽约',
  // 里面有快车、接驳线和斯塔滕岛铁路，不是 30 条线
  runWord: '个车次',
  // 快车照当地的写法加尖括号；接驳线和岛上的铁路名字长，键上只写一半
  shorts: { af: 'A 远洛', '6x': '<6>', '7x': '<7>', fx: '<F>', gs: '42 街', fs: '富兰克林', h: '洛克威', si: '斯岛' },
  // 时报广场附近，照线网里的站位取整
  centre: { x: -5_700, z: -600 },
  manifest: new URL('../../../data/newyork/manifest.json', import.meta.url).href,
  network: new URL('../../../data/newyork/network.json', import.meta.url).href,
  streets: new URL('../../../data/newyork/streets/index.json', import.meta.url).href,
  piers: new URL('../../../data/newyork/piers.json', import.meta.url).href,
  sources: new URL('../../../data/newyork/sources.json', import.meta.url).href,
  files: {
    'city-sights': new URL('../../../data/newyork/city-sights.json', import.meta.url).href,
    'city-trees': new URL('../../../data/newyork/city-trees.json', import.meta.url).href,
    'metro-cabs': new URL('../../../data/newyork/metro-cabs.json', import.meta.url).href,
    'metro-doors': new URL('../../../data/newyork/metro-doors.json', import.meta.url).href,
    'metro-fleets': new URL('../../../data/newyork/metro-fleets.json', import.meta.url).href,
    'metro-forms': new URL('../../../data/newyork/metro-forms.json', import.meta.url).href,
    'metro-limits': new URL('../../../data/newyork/metro-limits.json', import.meta.url).href,
    'metro-power': new URL('../../../data/newyork/metro-power.json', import.meta.url).href,
    'metro-rides': new URL('../../../data/newyork/metro-rides.json', import.meta.url).href,
    'metro-sound': new URL('../../../data/newyork/metro-sound.json', import.meta.url).href,
    'metro-stations': new URL('../../../data/newyork/metro-stations.json', import.meta.url).href,
    'metro-transfers': new URL('../../../data/newyork/metro-transfers.json', import.meta.url).href,
    'sight-shapes': new URL('../../../data/newyork/sight-shapes.json', import.meta.url).href,
    'span-bridges': new URL('../../../data/newyork/span-bridges.json', import.meta.url).href,
    'street-scenes': new URL('../../../data/newyork/street-scenes.json', import.meta.url).href,
    'street-style': new URL('../../../data/newyork/street-style.json', import.meta.url).href,
    'track-rise': new URL('../../../data/newyork/track-rise.json', import.meta.url).href,
  },
}
export const open = (): Promise<void> => openEntry(NEWYORK)
