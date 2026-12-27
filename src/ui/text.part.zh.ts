// 按需载入时的几句话。单放一份，别的线加模块不用改 text.zh.ts。

export const partText = {
  loading: (name: string) => `正在打开${name}…`,
  /** share 是 0 至 1，不知道是 null */
  slow: (name: string, share: number | null) => `网络较慢，还在下载${name}${share === null ? '' : ` ${Math.floor(share * 100)}%`}`,
  failed: (name: string) => `${name}没有载入。请检查网络，再试一次。`,
  retry: '重试',
  back: '返回',
  /** 旧浏览器会一直记着失败的那次，重试没有用，只能整页重开 */
  reopen: '重新打开网页',
} as const
