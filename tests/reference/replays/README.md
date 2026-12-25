# 标准行程

六份录好的指令，用来确认内核在 Node、Chrome 和以后的移植版本里结果完全相同。格式见 `docs/02` 第 9 节。

| 文件 | 开法 | 结局 |
|---|---|---|
| `ideal.json` | 不超速，先惰行再制动，准点停准 | 到终点 |
| `speeding.json` | 站间一直满牵引，靠自动制动压速度 | 到终点 |
| `overrun.json` | 到衡山路完全不制动 | 越站失败 |
| `short-realign.json` | 两站都停短约 1 米，再用慢速前行补到位 | 到终点 |
| `emergency.json` | 第一区间拍一次紧急制动，停稳后缓解再开 | 到终点 |
| `restless.json` | 每 0.2 秒来回推拉手柄，并乱按开门、慢速前行和汽笛 | 到终点 |

载重 AW2，难度为正式司机，从徐家汇出发。开法写在 `trips.ts`，由它生成，不要手改 JSON：

```sh
~/.local/bin/ssd-run node --import tsx tests/reference/replays/generate.ts
```

**对不上时先查内核。** 只有线路包、车辆包、行程开法或物理规则经批准改动后，才重新生成，并在提交说明里写明原因。

移植时逐步核对哈希。状态的字段顺序、编号和 `null` 的写法见 `src/core/hash.ts`，按小端双精度排成字节后求 FNV-1a 64。
