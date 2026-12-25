import { describe, test } from 'node:test'
import { useSite } from './metro-rides.app.ts'
import { rideAndLook } from './passengers.app.ts'

// 生产构建里的站台乘客。另一半在 passengers.basis.app.test.ts，两份可以同时跑。

const site = useSite(4194, 'passengers')

describe('站台乘客', { concurrency: 3 }, () => {
  // 露天到地下、高架侧式、有越行站
  for (const id of ['16', '1', '3']) test(`?ride=${id}：开到下一站，开门上下，关门，暂停就停住`, () => rideAndLook(site, id))
})
