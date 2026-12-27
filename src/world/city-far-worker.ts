import { openCity } from '../line/city-facts.ts'
import type { FarOrder } from './city-far.ts'

// 后台线程：算好全城的示意街道、远处的楼和地块，分两次交回去。
// 先说好是哪座城，再载入要用资料的程序：有的资料一载入就按城市挑好了。

self.onmessage = ({ data }: MessageEvent<FarOrder>) => {
  if (data.facts) openCity(data.facts)
  import('./city-far.ts').then(({ answerFar }) => answerFar(data, (answer) => self.postMessage(answer)))
    .catch((error: unknown) => { setTimeout(() => { throw error }) }) // 抛到外面，主线程才听得见
}
