import { test } from 'node:test'

// 三站的 20 分钟耐久就是 tests/perf/soak.ts，这里只包一层，好让 browser-run 按文件排队：
//   browser-run --minutes 30 tests/perf/soak/three-stations.test.ts
// 放在子目录里，npm run test:perf 不会带上它。没跑满或没通过都会抛出来。

test('三站连玩 20 分钟，内存增长不超过一成', async () => { await import('../soak.ts') })
