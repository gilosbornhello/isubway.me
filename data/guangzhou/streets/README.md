# 广州沿线真实街道

还没进游戏，等城市框架。格式、清理办法、推定规则和 `covers()` 的标准同上海，见 `data/shanghai/streets/README.md`；取法同深圳。这里只写这座城自己的。

## 来源和许可

主要从 Overture Maps Foundation 2026-12-16.0 版的公开存储按范围读取，不用登录、不付费。Overture 不带的车道数、环岛、地铁出入口和“哪些轨道是正线”，从本机已有的 Geofabrik 广东提取包（数据到 2026-12-24，2026-12-25 取得）补上。整套数据按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。取法、字节数和 SHA-256 在 `source.json`，原始文件不入库。

| 层 | 原始来源 | 许可 | 署名 |
|---|---|---|---|
| 道路、轨道、用地、水面、设施、人画的楼 | OpenStreetMap，经 Overture | ODbL 1.0 | © OpenStreetMap contributors, Overture Maps Foundation |
| 车道数、环岛、出入口、线路关系 | OpenStreetMap，经 Geofabrik | ODbL 1.0 | © OpenStreetMap contributors |
| 机器认的楼 | [Qian Shi 等](https://doi.org/10.5281/zenodo.8174931) | CC BY 4.0 | Qian Shi 等（CC BY 4.0），经 Overture Maps Foundation |
| 农田、树林、草地的补充 | [ESA WorldCover 2020](https://esa-worldcover.org/) | CC BY 4.0 | © ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover consortium |

每一行自带的来源都核对过，建筑外框没有上面两家以外的。

Overture 分两次取：头一次东经 113.07–113.84，没包住佛山 2、3 号线的西段；后来从同一个版本补取了东经 112.985–113.07、北纬 22.96–23.17 的一条，在 `source.json` 里写作 `more` 和第二份外框、地表。交界处两份都有的要素只留一份。

## 取的范围

地面和高架段两侧 400 m，地上站周围 500 m，地下站周围 300 m。地下区间不取，所以市中心以外各站之间是断开的。

轨道和车站写在 `rails.json`，由构建生成。正线照 OpenStreetMap 里 network 写着“广州地铁”或“佛山地铁”的线路关系认；车辆段、联络线和别的城市的线不算，东莞和深圳的线不在里面。APM 线在地图上不是地铁，所以在 `source.json` 的 names 里点名才收；有轨电车没有收。逐条核过：线网 `network.json` 里的每条线都按正线取了，每个站都有；露天的股道每 10 m 量一点，和线网错开都不到 5 m。原点是北纬 23.0、东经 113.45，和 W4 的 `data/guangzhou/pack.json` 相同，**两边要一起改**；和它已有的 4 号线逐点比过，偏差 0.0 m。

**老城**：荔湾、越秀连沙面整片取，南到珠江北岸，站与站之间不再是示意楼；这一片里机器认的外框小于 40 m² 的不要。写在 `source.json` 的 `more`。

**天河、海珠西部**：同样整片取，天河东到五山一带，海珠东到广州大道南一带；机器认的外框小于 60 m² 的不要。

**大片空地**：离轨道 1400 m 以内的水面、公园、花园和广场也取，和水中的岛一起算作画全，不放示意楼；里面的楼不取，空着。剧院、会堂一类大楼，只要有一角在范围里就整栋收下。写在 `source.json` 的 `open`。

## 缺什么

- **名字**：楼和地的名字只写车站、公园、学校、商场、博物馆、教堂、体育场这类公众场所的，其余单位不写名字。
- **车道数**：车行路 3819 km 里有 769 km 是写明的，标 `public`；其余按道路等级推。路宽多半是推的。
- **信号灯、过街、行道树、公交站**标得不全，缺的不代表现场没有。信号灯只有几百个，明显偏少。
- **楼高**：写了高度或层数的约占 4%，其余是推的。机器认的楼占近八成，用途也多靠推。这座城的片区：老城的小楼按两到三层推，天河、海珠一带的城中村五层，其余各区的村宅三层；依据在 `source.json` 的 `heights`。
- 楼里的商铺和公共设施标签 Overture 不带。
- 地铁出入口 1374 个，只收站点中心 300 m 内的。
- 空白在哪里见 `coverage.md`。
