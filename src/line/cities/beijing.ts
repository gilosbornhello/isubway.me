import { openEntry, type CityEntry } from '../city-entry.ts'

// 北京的文件在哪里。地址要写成字面量，Vite 才会把它们当独立文件输出。

export const BEIJING: CityEntry = {
  id: 'beijing',
  name: '北京',
  // 里面有一条磁浮、一条有轨电车
  lineWord: '线路',
  // 天安门东，照线网里的站位取整
  centre: { x: 16_700, z: -11_800 },
  manifest: new URL('../../../data/beijing/manifest.json', import.meta.url).href,
  network: new URL('../../../data/beijing/network.json', import.meta.url).href,
  streets: new URL('../../../data/beijing/streets/index.json', import.meta.url).href,
  piers: new URL('../../../data/beijing/piers.json', import.meta.url).href,
  sources: new URL('../../../data/beijing/sources.json', import.meta.url).href,
  files: {
    'city-sights': new URL('../../../data/beijing/city-sights.json', import.meta.url).href,
    'city-trees': new URL('../../../data/beijing/city-trees.json', import.meta.url).href,
    'metro-cabs': new URL('../../../data/beijing/metro-cabs.json', import.meta.url).href,
    'metro-doors': new URL('../../../data/beijing/metro-doors.json', import.meta.url).href,
    'metro-fleets': new URL('../../../data/beijing/metro-fleets.json', import.meta.url).href,
    'metro-forms': new URL('../../../data/beijing/metro-forms.json', import.meta.url).href,
    'metro-limits': new URL('../../../data/beijing/metro-limits.json', import.meta.url).href,
    'metro-power': new URL('../../../data/beijing/metro-power.json', import.meta.url).href,
    'metro-rides': new URL('../../../data/beijing/metro-rides.json', import.meta.url).href,
    'metro-sound': new URL('../../../data/beijing/metro-sound.json', import.meta.url).href,
    'metro-stations': new URL('../../../data/beijing/metro-stations.json', import.meta.url).href,
    'metro-traffic': new URL('../../../data/beijing/metro-traffic.json', import.meta.url).href,
    'metro-transfers': new URL('../../../data/beijing/metro-transfers.json', import.meta.url).href,
    'sight-shapes': new URL('../../../data/beijing/sight-shapes.json', import.meta.url).href,
    'street-scenes': new URL('../../../data/beijing/street-scenes.json', import.meta.url).href,
    'street-style': new URL('../../../data/beijing/street-style.json', import.meta.url).href,
    'track-rise': new URL('../../../data/beijing/track-rise.json', import.meta.url).href,
  },
}
export const open = (): Promise<void> => openEntry(BEIJING)
