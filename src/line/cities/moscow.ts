import { openEntry, type CityEntry } from '../city-entry.ts'

// 莫斯科的文件在哪里。地址要写成字面量，Vite 才会把它们当独立文件输出。

export const MOSCOW: CityEntry = {
  id: 'moscow',
  name: '莫斯科',
  // 中央环线是干线铁路，不都是地铁
  lineWord: '线路',
  cutsAlias: true,
  // 支线照当地的写法带俄文字母 А；中央环线没有号，键上写两个字
  shorts: { '4a': '4А', '8a': '8А', mcc: '环铁' },
  // 剧院广场附近，照线网里的站位取整
  centre: { x: 5_600, z: -1_400 },
  manifest: new URL('../../../data/moscow/manifest.json', import.meta.url).href,
  network: new URL('../../../data/moscow/network.json', import.meta.url).href,
  streets: new URL('../../../data/moscow/streets/index.json', import.meta.url).href,
  piers: new URL('../../../data/moscow/piers.json', import.meta.url).href,
  sources: new URL('../../../data/moscow/sources.json', import.meta.url).href,
  files: {
    'city-sights': new URL('../../../data/moscow/city-sights.json', import.meta.url).href,
    'city-trees': new URL('../../../data/moscow/city-trees.json', import.meta.url).href,
    'metro-cabs': new URL('../../../data/moscow/metro-cabs.json', import.meta.url).href,
    'metro-doors': new URL('../../../data/moscow/metro-doors.json', import.meta.url).href,
    'metro-fleets': new URL('../../../data/moscow/metro-fleets.json', import.meta.url).href,
    'metro-forms': new URL('../../../data/moscow/metro-forms.json', import.meta.url).href,
    'metro-limits': new URL('../../../data/moscow/metro-limits.json', import.meta.url).href,
    'metro-power': new URL('../../../data/moscow/metro-power.json', import.meta.url).href,
    'metro-rides': new URL('../../../data/moscow/metro-rides.json', import.meta.url).href,
    'metro-sound': new URL('../../../data/moscow/metro-sound.json', import.meta.url).href,
    'metro-stations': new URL('../../../data/moscow/metro-stations.json', import.meta.url).href,
    'metro-traffic': new URL('../../../data/moscow/metro-traffic.json', import.meta.url).href,
    'metro-transfers': new URL('../../../data/moscow/metro-transfers.json', import.meta.url).href,
    'sight-shapes': new URL('../../../data/moscow/sight-shapes.json', import.meta.url).href,
    'span-bridges': new URL('../../../data/moscow/span-bridges.json', import.meta.url).href,
    'street-scenes': new URL('../../../data/moscow/street-scenes.json', import.meta.url).href,
    'street-style': new URL('../../../data/moscow/street-style.json', import.meta.url).href,
    'track-rise': new URL('../../../data/moscow/track-rise.json', import.meta.url).href,
  },
}
export const open = (): Promise<void> => openEntry(MOSCOW)
