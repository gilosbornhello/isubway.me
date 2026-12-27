import { openEntry, type CityEntry } from '../city-entry.ts'

// 广州的文件在哪里。地址要写成字面量，Vite 才会把它们当独立文件输出。

export const GUANGZHOU: CityEntry = {
  id: 'guangzhou',
  name: '广州',
  // 珠江新城，照线网里的站位取整
  centre: { x: -13_800, z: -13_500 },
  manifest: new URL('../../../data/guangzhou/manifest.json', import.meta.url).href,
  network: new URL('../../../data/guangzhou/network.json', import.meta.url).href,
  streets: new URL('../../../data/guangzhou/streets/index.json', import.meta.url).href,
  piers: new URL('../../../data/guangzhou/piers.json', import.meta.url).href,
  sources: new URL('../../../data/guangzhou/sources.json', import.meta.url).href,
  files: {
    'city-sights': new URL('../../../data/guangzhou/city-sights.json', import.meta.url).href,
    'city-trees': new URL('../../../data/guangzhou/city-trees.json', import.meta.url).href,
    'metro-cabs': new URL('../../../data/guangzhou/metro-cabs.json', import.meta.url).href,
    'metro-doors': new URL('../../../data/guangzhou/metro-doors.json', import.meta.url).href,
    'metro-fleets': new URL('../../../data/guangzhou/metro-fleets.json', import.meta.url).href,
    'metro-forms': new URL('../../../data/guangzhou/metro-forms.json', import.meta.url).href,
    'metro-limits': new URL('../../../data/guangzhou/metro-limits.json', import.meta.url).href,
    'metro-power': new URL('../../../data/guangzhou/metro-power.json', import.meta.url).href,
    'metro-rides': new URL('../../../data/guangzhou/metro-rides.json', import.meta.url).href,
    'metro-sound': new URL('../../../data/guangzhou/metro-sound.json', import.meta.url).href,
    'metro-stations': new URL('../../../data/guangzhou/metro-stations.json', import.meta.url).href,
    'metro-traffic': new URL('../../../data/guangzhou/metro-traffic.json', import.meta.url).href,
    'metro-transfers': new URL('../../../data/guangzhou/metro-transfers.json', import.meta.url).href,
    'sight-shapes': new URL('../../../data/guangzhou/sight-shapes.json', import.meta.url).href,
    'street-scenes': new URL('../../../data/guangzhou/street-scenes.json', import.meta.url).href,
    'street-style': new URL('../../../data/guangzhou/street-style.json', import.meta.url).href,
    'track-rise': new URL('../../../data/guangzhou/track-rise.json', import.meta.url).href,
  },
}
export const open = (): Promise<void> => openEntry(GUANGZHOU)
