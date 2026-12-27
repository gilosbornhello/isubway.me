import { CITIES } from '../../src/line/cities.ts'

// 比瘦身前后画面用的入口。先定好是哪座城，再读别的：各城的资料在模块载入时就挑好了。
// 三站示范段是另一套画面，不经过城市。

const open = async (id: string): Promise<unknown> => {
  if (id === '三站') return import('./drive.view.page.ts')
  const city = CITIES.find((own) => own.id === id)
  if (!city) throw new Error(`没有 ${id} 这座城`)
  await city.open?.()
  return import('./slim.page.ts')
}
Object.assign(globalThis, { openSlim: open })
