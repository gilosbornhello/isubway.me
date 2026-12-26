# 苏州沿线真实街道

还没进游戏。格式、清理办法、推定规则和 `covers()` 的标准同上海，见 `data/shanghai/streets/README.md`。这里只写这座城自己的。

## 来源和许可

主要从 Overture Maps Foundation 2026-12-16.0 版的公开存储按范围读取，不用登录、不付费。Overture 不带的车道数、环岛和地铁出入口，从本机已有的 Geofabrik 江苏提取包（数据到 2026-12-23，2026-12-25 取得）补上。整套数据按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。取法、字节数和 SHA-256 在 `source.json`，原始文件不入库。

| 层 | 原始来源 | 许可 | 署名 |
|---|---|---|---|
| 道路、用地、水面、设施、人画的楼 | OpenStreetMap，经 Overture | ODbL 1.0 | © OpenStreetMap contributors, Overture Maps Foundation |
| 车道数、环岛、出入口 | OpenStreetMap，经 Geofabrik | ODbL 1.0 | © OpenStreetMap contributors |
| 机器认的楼 | [Qian Shi 等](https://doi.org/10.5281/zenodo.8174931) | CC BY 4.0 | Qian Shi 等（CC BY 4.0），经 Overture Maps Foundation |
| 农田、树林、草地的补充 | [ESA WorldCover 2020](https://esa-worldcover.org/) | CC BY 4.0 | © ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover consortium |

## 取的范围

地面和高架段两侧 400 m，地上站周围 500 m，地下站周围 300 m。地下区间不取，所以各站之间是断开的。

轨道和车站直接用 `data/suzhou/network.json`，这里不另存一份。线网改了要重出街道。对位的结果在 `coverage.md`。

**大片空地**：离轨道 1400 m 以内的水面、公园、花园和广场也取，和水中的岛一起算作画全，不放示意楼；里面的楼不取，空着。剧院、会堂一类大楼，只要有一角在范围里就整栋收下。写在 `source.json` 的 `open`。

## 缺什么

- **名字**：楼和地的名字只写车站、公园、学校、商场、博物馆、教堂、体育场这类公众场所的，其余单位不写名字。
- **车道数**：车行路 1085 km 里有 240 km 是写明的，标 `public`；其余按道路等级推。路宽多半是推的。
- **信号灯、过街、行道树、公交站**标得不全，缺的不代表现场没有。地铁出入口也偏少，九条线只有两百多个。
- **楼高**：写了高度或层数的约占 不到 1%，其余是推的。机器认的楼占 76%，用途也多靠推。这座城的片区：古城里的小房子按两层推，没有查到明文规定；依据在 `source.json` 的 `heights`。
- 楼里的商铺和公共设施标签 Overture 不带。
- 地铁出入口 232 个，只收站点中心 300 m 内的。
- 没有国铁的股道，Overture 不带股道的用途和道岔。
- **3 号线和 11 号线**在线网里贯通成一条，覆盖表里两行的数相同，是整条贯通线的。
- 空白在哪里见 `coverage.md`。
