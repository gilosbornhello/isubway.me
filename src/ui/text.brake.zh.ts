// 手动线的刹车提示，每站停稳后说怎么停的，出站后说这一段什么样。只说做了什么，不评价人。

const metres = (m: number): number => Math.round(m / 10) * 10
export const brakeText = {
  choose: '提示什么时候刹车',
  note: (left: number) => (left > 0 ? `这条线平时由司机自己开。再提示 ${left} 趟，以后自己看` : '不提示时自己看着距离刹，超速照样报警'),
  row: (stops: number) => `连着 ${stops} 站停在 30 厘米内。`,
  /** 出站后说这一段：特别长，或中途换了敷设方式 */
  ahead: (station: string, km: number | null, laid: readonly ('underground' | 'elevated' | 'surface')[]) =>
    `到${station}${km === null ? '' : `有 ${km.toFixed(1)} 公里`}${laid.length > 1 ? `${km === null ? '' : '，'}一路${laid.map((own, i) => (i === 0 ? { underground: '先走地下', elevated: '先走高架', surface: '先走地面' } : { underground: '再进地下', elevated: '再上高架', surface: '再到地面' })[own]).join('，')}` : ''}。`,
  /** offM 是第一次停下时差多少，正为停过了。moved 是后来又挪过 */
  stopped: ({ fromM, pulls, coastM, offM, moved }: { readonly fromM: number; readonly pulls: number; readonly coastM: number; readonly offM: number; readonly moved?: boolean }) =>
    `离站 ${metres(fromM)} 米开始刹，${pulls === 1 ? '一把停下' : `分 ${pulls} 把`}，滑行 ${metres(coastM)} 米，${Math.abs(offM) < 0.005 ? '正好停准' : `停${offM > 0 ? '过' : '短'} ${Math.abs(offM * 100).toFixed(0)} 厘米`}${moved ? '，再对准' : ''}。`,
} as const
