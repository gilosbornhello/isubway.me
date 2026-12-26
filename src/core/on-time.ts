/** 到站和计划差这么多以内算准点，与 docs/01 第 5 节的满分线相同。游戏约定。单独一个文件：首页也要用，不能把整套排点带进去 */
export const ON_TIME_S = 5
export const isOnTime = (gapS: number): boolean => Math.abs(gapS) <= ON_TIME_S
