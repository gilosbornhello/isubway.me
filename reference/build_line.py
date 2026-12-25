"""生成线路包初稿 data/lines/cn-shanghai-1/line.seed.json。每个数值都带来源等级。"""
import json, pathlib
R = pathlib.Path(__file__).resolve().parent.parent
D = R/"data/lines/cn-shanghai-1"
al = json.loads((D/"alignment.seed.json").read_text())
S = {
 "wiki-l1": ["维基百科：上海轨道交通1号线", "https://zh.wikipedia.org/zh-hans/上海轨道交通1号线", "站表无逐项引注"],
 "wiki-01a06": ["维基百科：01A06型电动列车", "https://zh.wikipedia.org/zh-cn/上海地铁01A06型、01A07型、02A05型电动列车", "信息框无引注"],
 "wiki-01a03": ["维基百科：01A03型、01A04型电动列车", "https://zh.wikipedia.org/zh-hans/上海地铁01A03型、01A04型电动列车", "同线车型，不是 01A06"],
 "ato-2009": ["地铁列车自动运行系统的分析与设计", "https://c.chuandong.com/669/case_5336.html", "2009 年转载，描述旧系统"],
 "cab-2008": ["上海地铁一号线车载信号系统（上）", "http://www.gongkong.com/article/200806/2888.html", "2008 年，描述旧系统"],
 "osm": ["OpenStreetMap", al["sourceUrl"], "ODbL 1.0，须署名"],
 "search-01a06": ["01A06 参数搜索摘要（百科类页面）", "https://baike.baidu.com/item/上海轨道交通01A06型电动列车/52063138", "原页 403，只见摘要"],
 "design": ["本项目推定", "docs/03-资料与证据.md", "理由见该文件"],
}
def v(value, level, src, note=None):
    o = {"value": value, "level": level, "source": src}
    if note: o["note"] = note
    return o
stations = []
for sid, zh, en, ch, opened, lines in (("xujiahui", "徐家汇", "Xujiahui", 10957, "1993-05-28", ["1", "9", "11"]), ("hengshan-road", "衡山路", "Hengshan Road", 12430, "1995-04-10", ["1"]), ("changshu-road", "常熟路", "Changshu Road", 13586, "1995-04-10", ["1", "7"])):
    stations.append({"id": sid, "name": {"zh": zh, "en": en}, "centreM": v(ch, "public", "wiki-l1", "公开里程按站中心处理；这样三座站台都落在直线段"), "stopM": v(round(ch+94.21, 2), "inferred", "design", "车头停车点 = 站中心 + 半列车长"), "opened": v(opened, "public", "wiki-l1"), "platformType": v("island", "public", "wiki-l1"),
      "doorSide": v("left", "public", "wiki-l1"), "platformFromM": v(ch-93, "inferred", "design", "有效长 186 m 为推定"), "platformToM": v(ch+93, "inferred", "design"), "lines": v(lines, "public", "wiki-l1"),
      "platformDoors": v(None, "unknown", "design", "实地看：全高、半高还是没有"), "depthM": v(None, "unknown", "design"), "dwellS": v(35, "inferred", "design")})
line = {"schema": "itrain.line/1", "id": "cn-shanghai-1", "name": {"zh": "上海地铁 1 号线", "en": "Shanghai Metro Line 1"}, "status": "seed", "grade": "silver",
 "direction": {"zh": "往富锦路", "en": "Towards Fujin Road"}, "sources": {k: {"title": a, "url": b, "caveat": c, "accessed": "2026-12-22"} for k, (a, b, c) in S.items()},
 "stations": stations, "alignment": "alignment.seed.json",
 "curves": [{**c, "level": "inferred", "source": "osm", "note": "由开放地图折线拟合，非设计值"} for c in al["curvesFitted"]],
 "profile": v([[10700, 0], [11057, 0], [11693.5, -1.9095], [12330, 0], [12530, 0], [13008, -1.434], [13486, 0], [13900, 0]], "inferred", "design", "[里程 m, 相对高程 m]；3‰ 只为让手感有坡，不是实测"),
 "speedCodesKmh": v([0, 20, 30, 45, 55, 65, 80], "public", "ato-2009", "来源列六档；0 表示无码或停车，为本项目约定"),
 "blocks": v([{"fromM": a, "toM": b, "clearCodeKmh": c} for a, b, c in ((10700, 11060, 80), (11060, 11200, 80), (11200, 11440, 80), (11440, 11680, 80), (11680, 11920, 80), (11920, 12160, 80), (12160, 12340, 80), (12340, 12530, 80), (12530, 12800, 80), (12800, 13060, 65), (13060, 13280, 65), (13280, 13490, 65), (13490, 13690, 65), (13690, 13900, 65))], "inferred", "design", "分界和各段速度码均为推定"),
 "stationMarkersM": v([350, 150, 25, 8], "public", "ato-2009", "距停车点的距离"), "stopToleranceM": v(0.25, "public", "cab-2008"),
 "timetable": v([{"from": "xujiahui", "to": "hengshan-road", "runS": 110}, {"from": "hengshan-road", "to": "changshu-road", "runS": 100}], "inferred", "design", "参考算例加约 15 秒余量；实地计时后替换")}
veh = {"schema": "itrain.vehicle/1", "id": "sh-01a06", "name": {"zh": "01A06 型参数参考车", "en": "Reference train (01A06 data)"}, "sources": "../lines/cn-shanghai-1/line.seed.json#sources",
 "formation": v(["Tc", "Mp", "M", "Mp", "M", "M", "Mp", "Tc"], "public", "wiki-01a06"), "lengthM": v(188.42, "public", "search-01a06"), "carLengthM": v({"Tc": 24.4, "Mp": 22.8, "M": 22.8}, "public", "wiki-01a06", "2×24.4+6×22.8=185.6，与 188.42 相差 2.82 m，原因未核"),
 "widthM": v(3.0, "public", "wiki-01a06"), "heightM": v(3.8, "public", "wiki-01a06"), "motors": v({"count": 24, "kwEach": 190}, "public", "search-01a06"), "powerKW": v(4560, "public", "search-01a06"),
 "operatingMaxKmh": v(80, "public", "wiki-01a06"), "designMaxKmh": v(None, "unknown", "design", "一处写 80，另一处写 90"), "massAw0T": v(290, "inferred", "design"), "passengersAw2": v(2480, "public", "search-01a06"), "passengerKg": v(60, "inferred", "design"),
 "axles": v(32, "public", "wiki-01a06"), "rotaryFactor": v(0.08, "inferred", "design"), "frontAreaM2": v(11.4, "inferred", "design", "宽×高"), "startAccelMs2": v(0.92, "inferred", "wiki-01a03", "01A03 为 3.2 km/h/s≈0.89，取整到同量级"),
 "tractionEfficiency": v(0.95, "inferred", "design"), "fullServiceMs2": v(1.0, "inferred", "wiki-01a03", "3.6 km/h/s"), "emergencyMs2": v(1.3, "inferred", "wiki-01a03", "4.7 km/h/s≈1.306"), "jerkMs3": v(0.75, "inferred", "design"), "tunnelDragFactor": v(2.0, "inferred", "design")}
(D/"line.seed.json").write_text(json.dumps(line, ensure_ascii=False, indent=1)+"\n")
(R/"data/vehicles").mkdir(exist_ok=True); (R/"data/vehicles/sh-01a06.seed.json").write_text(json.dumps(veh, ensure_ascii=False, indent=1)+"\n")
def count(o, c):
    if isinstance(o, dict):
        if "level" in o: c[o["level"]] = c.get(o["level"], 0)+1
        for x in o.values(): count(x, c)
    elif isinstance(o, list):
        for x in o: count(x, c)
    return c
print("线路", count(line, {}), "车辆", count(veh, {}))
