import { preview, type PreviewServer } from 'vite'

// 性能采样用的本机预览服务：文件还是 npm run build 出来的那一份，只多两个标准响应头。
// 网页的时间戳平时只到 0.1 ms，还带随机错动，60 Hz 的一格 16.67 ms 会记成 16.6 到 16.8。
// 页面和别的来源隔离以后，Chrome 给到 0.005 ms。只有这里加，vite.config.ts 和部署都不变，也不用特殊的浏览器开关。

export const ISOLATED = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } as const
export const serveIsolated = (): Promise<PreviewServer> => preview({ preview: { headers: ISOLATED } })

/** 时间戳最粗能接受到这里，ms。比 16.7 和 16.67 的差还要细得多 */
export const FINEST_STEP_MS = 0.01
/** 在页面里跑：连着看时钟，跳得最小的一下就是分辨率 */
export const CLOCK_STEP = `(() => {
  let step = Infinity
  for (let i = 0, last = performance.now(); i < 100000; i++) { const now = performance.now(); if (now > last) step = Math.min(step, now - last); last = now }
  return step
})()`
