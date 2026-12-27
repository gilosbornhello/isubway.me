import { openEntry, type CityEntry } from '../city-entry.ts'

// 东京的文件在哪里。地址要写成字面量，Vite 才会把它们当独立文件输出。

export const TOKYO: CityEntry = {
  id: 'tokyo',
  name: '东京',
  // 东京站附近，照线网里的站位取整
  centre: { x: 4_100, z: 2_000 },
  manifest: new URL('../../../data/tokyo/manifest.json', import.meta.url).href,
  network: new URL('../../../data/tokyo/network.json', import.meta.url).href,
  streets: new URL('../../../data/tokyo/streets/index.json', import.meta.url).href,
  piers: new URL('../../../data/tokyo/piers.json', import.meta.url).href,
  sources: new URL('../../../data/tokyo/sources.json', import.meta.url).href,
  files: {
    'city-sights': new URL('../../../data/tokyo/city-sights.json', import.meta.url).href,
    'city-trees': new URL('../../../data/tokyo/city-trees.json', import.meta.url).href,
    'metro-cabs': new URL('../../../data/tokyo/metro-cabs.json', import.meta.url).href,
    'metro-doors': new URL('../../../data/tokyo/metro-doors.json', import.meta.url).href,
    'metro-fleets': new URL('../../../data/tokyo/metro-fleets.json', import.meta.url).href,
    'metro-forms': new URL('../../../data/tokyo/metro-forms.json', import.meta.url).href,
    'metro-limits': new URL('../../../data/tokyo/metro-limits.json', import.meta.url).href,
    'metro-power': new URL('../../../data/tokyo/metro-power.json', import.meta.url).href,
    'metro-rides': new URL('../../../data/tokyo/metro-rides.json', import.meta.url).href,
    'metro-sound': new URL('../../../data/tokyo/metro-sound.json', import.meta.url).href,
    'metro-stations': new URL('../../../data/tokyo/metro-stations.json', import.meta.url).href,
    'metro-traffic': new URL('../../../data/tokyo/metro-traffic.json', import.meta.url).href,
    'metro-transfers': new URL('../../../data/tokyo/metro-transfers.json', import.meta.url).href,
    'sight-shapes': new URL('../../../data/tokyo/sight-shapes.json', import.meta.url).href,
    'street-scenes': new URL('../../../data/tokyo/street-scenes.json', import.meta.url).href,
    'street-style': new URL('../../../data/tokyo/street-style.json', import.meta.url).href,
    'track-rise': new URL('../../../data/tokyo/track-rise.json', import.meta.url).href,
  },
}
export const open = (): Promise<void> => openEntry(TOKYO)
