// 首页脚本还没到时的几句话。单放一份：守着载入的那一小段要尽快下载到，不能带上整份文字。
export const bootText = {
  /** 平时来不及看到；看得到就是网慢 */
  slow: (done: number, all: number) => `网络较慢，还在下载（${done} / ${all}）`,
  again: (tries: number) => `网络断了，正在重新连接（第 ${tries} 次）`,
  failed: '网页没有载入完。请检查网络，再试一次。',
  retry: '再试一次',
} as const
