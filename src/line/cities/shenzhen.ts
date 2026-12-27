import { openEntry, type CityEntry } from '../city-entry.ts'

// 深圳的文件在哪里。地址要写成字面量，Vite 才会把它们当独立文件输出。

export const SHENZHEN: CityEntry = {
  id: 'shenzhen',
  name: '深圳',
  // 市民中心附近，照线网里的站位取整
  centre: { x: 5800, z: 6300 },
  manifest: new URL('../../../data/shenzhen/manifest.json', import.meta.url).href,
  network: new URL('../../../data/shenzhen/network.json', import.meta.url).href,
  streets: new URL('../../../data/shenzhen/streets/index.json', import.meta.url).href,
  piers: new URL('../../../data/shenzhen/piers.json', import.meta.url).href,
  sources: new URL('../../../data/shenzhen/sources.json', import.meta.url).href,
  files: {
    'city-sights': new URL('../../../data/shenzhen/city-sights.json', import.meta.url).href,
    'city-trees': new URL('../../../data/shenzhen/city-trees.json', import.meta.url).href,
    'metro-cabs': new URL('../../../data/shenzhen/metro-cabs.json', import.meta.url).href,
    'metro-doors': new URL('../../../data/shenzhen/metro-doors.json', import.meta.url).href,
    'metro-fleets': new URL('../../../data/shenzhen/metro-fleets.json', import.meta.url).href,
    'metro-forms': new URL('../../../data/shenzhen/metro-forms.json', import.meta.url).href,
    'metro-limits': new URL('../../../data/shenzhen/metro-limits.json', import.meta.url).href,
    'metro-power': new URL('../../../data/shenzhen/metro-power.json', import.meta.url).href,
    'metro-rides': new URL('../../../data/shenzhen/metro-rides.json', import.meta.url).href,
    'metro-sound': new URL('../../../data/shenzhen/metro-sound.json', import.meta.url).href,
    'metro-stations': new URL('../../../data/shenzhen/metro-stations.json', import.meta.url).href,
    'metro-traffic': new URL('../../../data/shenzhen/metro-traffic.json', import.meta.url).href,
    'metro-transfers': new URL('../../../data/shenzhen/metro-transfers.json', import.meta.url).href,
    'sight-shapes': new URL('../../../data/shenzhen/sight-shapes.json', import.meta.url).href,
    'street-scenes': new URL('../../../data/shenzhen/street-scenes.json', import.meta.url).href,
    'street-style': new URL('../../../data/shenzhen/street-style.json', import.meta.url).href,
    'track-rise': new URL('../../../data/shenzhen/track-rise.json', import.meta.url).href,
  },
}
export const open = (): Promise<void> => openEntry(SHENZHEN)
