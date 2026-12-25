import { testLines } from './metro-audio.app.ts'

// 生产构建、真 Chrome：19 条线各开一段，量送往扬声器的信号。另一半在 metro-audio.lines-more.test.ts
testLines(4200, 0)
