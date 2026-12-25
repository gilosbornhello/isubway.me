# 车站卡的资料

| 文件 | 用途 |
|---|---|
| `cn-shanghai-1.json` | 三站挑战的完整内容，照 `docs/03-资料与证据.md` 写，数值与线路包一致 |
| `research.json` | 逐站查来的资料的精简版，打开卡片时才下载。**生成的，不要手改** |
| `sources.json` | 全部来源的汇总，给来源页用。**生成的，不要手改** |

其余车站不用写：卡片由 `data/shanghai/` 的线网、开门侧、车站造型和逐站查来的资料拼出来，没有的项显示「未知」。

## 一条资料

`{ "value": …, "level": "public", "source": "来源的键", "checked": "2026-12-22", "note": "…" }`

- `level` 只有 `measured`、`public`、`inferred`、`unknown`。`unknown` 的 `value` 必须是 `null`，其余不能是。
- `inferred` 必须在 `note` 写理由。来源是 `design`（本项目推定）的不能标公开。
- 每站的一句话、特色、小知识和说明合计不超过 180 字。
- 没有来源的事不写进来，写「未知」和差什么。

## 加逐站查来的资料

把 JSON 放进 `data/shanghai/research/`，再跑一遍下面的生成命令，不用改程序。认得的写法：

```json
{
  "sources": { "键": { "title": "", "publisher": "", "url": "https://…", "published": "", "accessed": "2026-12-24", "scope": "" } },
  "stations": { "2/lujiazui": { "opened": { "value": "2000-06-11", "level": "公开二手", "source": "键", "note": "" } } }
}
```

- `stations` 可以是按编号的表，也可以是带 `id` 的数组；也可以放在 `lines.<线路>.stations` 里。编号与 `network.json` 相同。
- 认得的项：`opened`、`transfers`、`structure`、`floors`、`depthM`、`platformLengthM`、`platformDoors`、`centreM`、`feature`、`trivia`。别的项不报错，也不显示。
- 标题、网址、查阅日期也可以直接写在事实上，不登记 `sources`。只在一个方向成立的写 `direction`。
- 也认一行一站的写法：`opened`、`structure`、`kmM`、`transfer`（或 `transfers`） 直接写原文，`level`、`source`（或 `sources`）写在整行上。值会换成本站写法，原文留在说明里。在建的线和换算不出的原文不显示。
- 开门侧一律读 `metro-doors.json`，不在这里另存。站台形式一律读 `metro-forms.json`，由 `src/line/station-form.ts` 的 `formOf` 换成卡片的写法。
- 查到的会填上未知、压过推定；几份说法不同就并列显示。

## 改完以后

```sh
~/.local/bin/ssd-run node --import tsx tools/station-research.ts  # 重写 research.json。改了 research/ 里的资料要跑
~/.local/bin/ssd-run node --import tsx tools/station-sources.ts   # 重写 sources.json。任何一份资料的来源变了都要跑
~/.local/bin/ssd-run npm run data:check                           # 没有来源、编号写错、总表过期都会报出来
```
