#!/usr/bin/env python3
"""从 Overture Maps 的公开存储按范围取一层数据，写成一行一个要素的 JSON。

用法（要先在仓库外建一个装了 duckdb 的环境）：
    python -I tools/street-overture.py <版本> <西> <南> <东> <北> <输出文件> [层] [只要哪一家]

几家混在一层、许可不同的，分开各存一份，才好分别署名。名字照每一行的 from。

层：
    buildings    OpenStreetMap 以外的建筑外框（不写层就是它）
    mapped       OpenStreetMap 的建筑
    segment      道路和轨道
    base         用地、地面、水面、地面设施，都来自 OpenStreetMap
    land_cover   卫星影像分出来的地表

不登录、不带任何身份信息，只读范围内的行。
坐标是 1e-7 度的整数，先纬后经。按编号排好，同一版本取两次得到同样的内容。Overture 只保留最近两个月的版本，所以取到的文件要自己存好。
"""
import json
import os
import sys

import duckdb

release, west, south, east, north, out = sys.argv[1], *map(float, sys.argv[2:6]), sys.argv[6]
layer = sys.argv[7] if len(sys.argv) > 7 else "buildings"
only = sys.argv[8] if len(sys.argv) > 8 else None
if not all(c.isdigit() or c in "-." for c in release):
    raise SystemExit("版本号不对")
db = duckdb.connect()
for name in ("httpfs", "spatial"):
    db.install_extension(name)
    db.load_extension(name)
db.execute("SET s3_region = 'us-west-2'; SET preserve_insertion_order = false; SET threads = 4")
BY_CORNER = "bbox.xmin BETWEEN $west AND $east AND bbox.ymin BETWEEN $south AND $north"
BY_TOUCH = "bbox.xmax >= $west AND bbox.xmin <= $east AND bbox.ymax >= $south AND bbox.ymin <= $north"


def read(path, columns, where):
    query = f"""
        SELECT id, list_distinct([s.dataset FOR s IN sources]) AS datasets, ST_AsGeoJSON(geometry) AS shape, {columns}
        FROM read_parquet('s3://overturemaps-us-west-2/release/{release}/{path}/*', hive_partitioning = 1) WHERE {where}"""
    answer = db.execute(query, {"west": west, "south": south, "east": east, "north": north})
    names = [column[0] for column in answer.description]
    return [dict(zip(names, row)) for row in answer.fetchall()]


def flat(points):
    return [round(value * 1e7) for point in points for value in (point[1], point[0])]


def pieces(shape):
    """面拆成一块一块，每块先外圈后洞；首尾不重复"""
    many = [shape["coordinates"]] if shape["type"] == "Polygon" else shape["coordinates"] if shape["type"] == "MultiPolygon" else []
    return [[flat(ring[:-1]) for ring in piece] for piece in many]


def full(row, **more):
    """留下有内容的字段"""
    return {key: value for key, value in {"id": row["id"], "from": "+".join(sorted(row["datasets"])), **more}.items() if value not in (None, [], {})}


def buildings(row, shape):
    if "OpenStreetMap" not in row["datasets"]:
        for rings in pieces(shape):
            yield {"id": row["id"], "from": "+".join(sorted(row["datasets"])), "height": row["height"], "floors": row["num_floors"], "class": row["class"] or row["subtype"], "rings": rings}


def mapped(row, shape):
    if "OpenStreetMap" in row["datasets"] and not row["is_underground"]:
        yield full(row, height=row["height"], floors=row["num_floors"], subtype=row["subtype"], kind=row["class"], level=row["level"], name=row["name"], pieces=pieces(shape))


def segment(row, shape):
    if shape["type"] == "LineString":
        keys = ("subtype", "class", "subclass", "name", "connectors", "road_flags", "rail_flags", "width_rules", "level_rules", "access_restrictions", "subclass_rules")
        yield full(row, line=flat(shape["coordinates"]), **{key: row[key] for key in keys})


def base(row, shape):
    if shape["type"] == "Point":
        place = {"point": flat([shape["coordinates"]])}
    elif shape["type"] == "LineString":
        place = {"line": flat(shape["coordinates"])}
    else:
        place = {"pieces": pieces(shape)}
    yield full(row, layer=row["layer"], kind=row["class"], level=row["level"], name=row["name"], tags=dict(row["source_tags"] or {}), **place)


def land_cover(row, shape):
    for rings in pieces(shape):
        yield full(row, kind=row["subtype"], rings=rings)


NAME = "names.primary AS name"
BASE = f"'%s' AS layer, class, level, source_tags, {NAME}"
LAYERS = {
    "buildings": (buildings, BY_CORNER, [("theme=buildings/type=building", "height, num_floors, subtype, class")]),
    "mapped": (mapped, BY_CORNER, [("theme=buildings/type=building", f"height, num_floors, subtype, class, level, is_underground, {NAME}")]),
    "segment": (segment, BY_TOUCH, [("theme=transportation/type=segment", f"subtype, class, subclass, connectors, road_flags, rail_flags, width_rules, level_rules, access_restrictions, subclass_rules, {NAME}")]),
    "base": (base, BY_TOUCH, [(f"theme=base/type={own}", BASE % own) for own in ("land_use", "land", "water", "infrastructure")]),
    # 细的一档，粗的是给小比例尺用的，和它重复
    "land_cover": (land_cover, BY_TOUCH + " AND cartography.min_zoom >= 8", [("theme=base/type=land_cover", "subtype")]),
}
shape_row, where, sources = LAYERS[layer]
counts, kept = {}, []
for path, columns in sources:
    for row in read(path, columns, where):
        key = "+".join(sorted(row["datasets"]))
        counts[key] = counts.get(key, 0) + 1
        if only is None or key == only:
            kept.extend(shape_row(row, json.loads(row["shape"])))
kept.sort(key=lambda row: (row["id"], json.dumps(row.get("rings", 0))))
with open(out + ".part", "w", encoding="utf-8") as file:
    for row in kept:
        file.write(json.dumps(row, ensure_ascii=False, separators=(",", ":"), default=str) + "\n")
os.replace(out + ".part", out)
print(json.dumps(counts, ensure_ascii=False, indent=1), len(kept))
