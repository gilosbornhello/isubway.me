# 深圳沿线真实街道

还没进游戏，等城市框架。格式、清理办法、推定规则和 `covers()` 的标准同上海，见 `data/shanghai/streets/README.md`，这里只写不一样的。

## 来源和许可

主要从 Overture Maps Foundation 2026-12-16.0 版的公开存储按范围读取，不用登录、不付费。Overture 不带的车道数、环岛和地铁出入口，从 Geofabrik 的广东提取包（数据到 2026-12-24，2026-12-25 取得）补上。整套数据按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。取法、字节数和 SHA-256 在 `source.json`，原始文件不入库。

| 层 | 原始来源 | 许可 | 署名 |
|---|---|---|---|
| 道路、轨道 | OpenStreetMap。另有 648 段来自 TomTom，等级不明，没有用 | ODbL 1.0 | © OpenStreetMap contributors, Overture Maps Foundation |
| 车道数、环岛、地铁出入口 | OpenStreetMap，经 Geofabrik | ODbL 1.0 | © OpenStreetMap contributors |
| 用地、绿地、水面、地面设施 | OpenStreetMap | ODbL 1.0 | 同上 |
| 人画的楼 | OpenStreetMap | ODbL 1.0 | 同上 |
| 机器认的楼 | [Qian Shi 等](https://doi.org/10.5281/zenodo.8174931) | CC BY 4.0 | Qian Shi 等（CC BY 4.0），经 Overture Maps Foundation |
| 农田、树林、草地的补充 | [ESA WorldCover 2020](https://esa-worldcover.org/) | CC BY 4.0 | © ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover consortium |

依据是 [Overture 的署名说明](https://docs.overturemaps.org/attribution/)，2026-12-25 查阅；每一行自带的来源和许可也逐类核对过。

## 取的范围

地面和高架段两侧 400 m，地上站周围 500 m，地下站周围 300 m。地下区间不取，所以市中心以外各站之间是断开的。香港境内的轨道、有轨电车、云巴、车辆段和联络线不算在内。

## 和上海不同的地方

- **没有线网包**。轨道和车站也取自同一批数据，写在 `rails.json`，由构建生成。原点是北纬 22.6、东经 114.0，和 `data/shenzhen/pack.json` 相同，**两边要一起改**，不然对不上。
- 只有轨道，没有哪条线停哪些站，所以覆盖表按线名列单股道。有约 20 km 地上轨道没写线名。

**罗湖、福田**：市中心整片取，南到深圳河北岸，站与站之间不再是示意楼；这一片里机器认的外框小于 60 m² 的不要。写在 `source.json` 的 `more`。

**大片空地**：离轨道 1400 m 以内的水面、公园、花园和广场也取，和水中的岛一起算作画全，不放示意楼；里面的楼不取，空着。剧院、会堂一类大楼，只要有一角在范围里就整栋收下。写在 `source.json` 的 `open`。

## 缺什么

- **名字**：楼和地的名字只写车站、公园、学校、商场、博物馆、教堂、体育场这类公众场所的，其余单位不写名字。
- **地铁出入口**：1601 个，从广东提取包补的。取数仍按站点中心 300 m，更远的出入口不在里面。
- **车道数**：从广东提取包补，认路的办法是前后两个点的坐标都相同，不靠远近猜。车行路 3820 km 里有 1070 km 是写明的，标 `public`；其余按道路等级推，标 `inferred`。路宽多半是推的。
- **信号灯、过街、行道树、公交站有**，来自 OpenStreetMap，标得不全，缺的不代表现场没有。
- **楼高**：写了高度或层数的约占 7%，其余是推的。这座城的片区：城中村的小楼按六到七层推，零散的小楼按四层；依据在 `source.json` 的 `heights`。
- 楼里的商铺和公共设施标签 Overture 不带，用途比上海更多靠推。
