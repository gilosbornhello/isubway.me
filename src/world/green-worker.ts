import { bakeGreen, type GreenOrder } from './green-bake.ts'

// 后台线程：算好树的贴图，整份交回去。

self.onmessage = ({ data }: MessageEvent<GreenOrder>) => {
  const work = bakeGreen(data)
  for (;;) {
    const step = work.next()
    if (!step.done) continue
    const { pieces, leaves, sheet, grain } = step.value
    self.postMessage(step.value, { transfer: [pieces.data.buffer as ArrayBuffer, leaves.buffer, sheet.buffer, grain.buffer] })
    return
  }
}
