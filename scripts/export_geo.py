#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
地理层 · 浙江省真实版图简化与导出

输入：data/geo/zhejiang_cities.json（11 地市，DataV GeoAtlas 330000_full）
      data/geo/zhejiang_outline.json（省域轮廓，330000）
输出：frontend/data/geo.js  ——  window.CT_GEO = {...}

处理：
  1. Douglas-Peucker 简化（容差 ~0.006° ≈ 600m），保留版图可辨识度同时压缩体积；
  2. 剔除面积极小的离岛（< 6 km²），但每个地市至少保留最大多边形；
  3. 保留原始经纬度（3 位小数），投影在浏览器端完成，便于Tooltip 展示真实经纬度；
  4. 计算每个地市的面积、bbox、质心（用于 3D 柱体锚点与标签锚点）。
"""
from __future__ import annotations

import json
import math
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_CITIES = os.path.join(ROOT, "data", "geo", "zhejiang_cities.json")
SRC_OUTLINE = os.path.join(ROOT, "data", "geo", "zhejiang_outline.json")
OUT = os.path.join(ROOT, "frontend", "data", "geo.js")

TOLERANCE = 0.006  # 度
MIN_AREA_DEG2 = 0.0006  # ≈ 6 km²
KM2_PER_DEG2 = 111.32 * 110.57  # 近似


def dp_simplify(points: list[list[float]], tol: float) -> list[list[float]]:
    """Douglas-Peucker（迭代版，避免递归爆栈）。"""
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        i, j = stack.pop()
        if j - i < 2:
            continue
        ax, ay = points[i]
        bx, by = points[j]
        dx, dy = bx - ax, by - ay
        denom = math.hypot(dx, dy)
        max_d, max_k = -1.0, -1
        for k in range(i + 1, j):
            px, py = points[k]
            if denom == 0:
                d = math.hypot(px - ax, py - ay)
            else:
                d = abs(dy * px - dx * py + bx * ay - by * ax) / denom
            if d > max_d:
                max_d, max_k = d, k
        if max_d > tol and max_k != -1:
            keep[max_k] = True
            stack.append((i, max_k))
            stack.append((max_k, j))
    return [p for p, k in zip(points, keep) if k]


def ring_area(ring: list[list[float]]) -> float:
    s = 0.0
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2.0


def ring_centroid(ring: list[list[float]]) -> tuple[float, float]:
    cx = cy = 0.0
    a = 0.0
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        cross = x1 * y2 - x2 * y1
        a += cross
        cx += (x1 + x2) * cross
        cy += (y1 + y2) * cross
    if abs(a) < 1e-12:
        xs = [p[0] for p in ring]
        ys = [p[1] for p in ring]
        return sum(xs) / len(xs), sum(ys) / len(ys)
    a *= 0.5
    return cx / (6 * a), cy / (6 * a)


def extract_rings(geom: dict) -> list[list[list[float]]]:
    """把 Polygon / MultiPolygon 统一成 ring 列表（只取外环）。"""
    t = geom.get("type")
    coords = geom.get("coordinates") or []
    if t == "Polygon":
        return [coords[0]] if coords else []
    if t == "MultiPolygon":
        return [poly[0] for poly in coords if poly]
    return []


def round_ring(ring: list[list[float]]) -> list[list[float]]:
    return [[round(p[0], 3), round(p[1], 3)] for p in ring]


def main() -> int:
    cities_raw = json.load(open(SRC_CITIES, encoding="utf-8"))
    outline_raw = json.load(open(SRC_OUTLINE, encoding="utf-8"))

    cities = []
    total_pts_before = total_pts_after = 0
    for ft in cities_raw["features"]:
        props = ft["properties"]
        rings = extract_rings(ft["geometry"])
        total_pts_before += sum(len(r) for r in rings)

        # 面积排序，保留最大环 + 面积达标环
        with_area = [(ring_area(r), r) for r in rings]
        with_area.sort(key=lambda x: -x[0])
        kept: list[list[list[float]]] = []
        for idx, (area, ring) in enumerate(with_area):
            if idx == 0 or area >= MIN_AREA_DEG2:
                simp = dp_simplify(ring, TOLERANCE)
                if len(simp) >= 4:
                    kept.append(round_ring(simp))
        if not kept and with_area:
            kept.append(round_ring(dp_simplify(with_area[0][1], TOLERANCE)))

        total_pts_after += sum(len(r) for r in kept)
        area_km2 = sum(a for a, _ in with_area) * KM2_PER_DEG2
        main_ring = kept[0]
        cx, cy = ring_centroid(main_ring)
        xs = [p[0] for r in kept for p in r]
        ys = [p[1] for r in kept for p in r]

        cities.append(
            {
                "name": props.get("name"),
                "adcode": props.get("adcode"),
                "center": props.get("center"),
                "centroid": props.get("centroid"),
                "area_km2": round(area_km2, 1),
                "rings": kept,
                "bbox": [round(min(xs), 3), round(min(ys), 3), round(max(xs), 3), round(max(ys), 3)],
                "geo_centroid": [round(cx, 3), round(cy, 3)],
            }
        )

    # 省域轮廓：只取最大若干环，避免 156 个小岛占体积
    o_rings = extract_rings(outline_raw["features"][0]["geometry"])
    o_area = sorted(((ring_area(r), r) for r in o_rings), key=lambda x: -x[0])
    outline = []
    for idx, (area, ring) in enumerate(o_area):
        if idx < 12 or area >= MIN_AREA_DEG2 * 4:
            simp = dp_simplify(ring, TOLERANCE * 1.2)
            if len(simp) >= 4:
                outline.append(round_ring(simp))

    payload = {
        "source": "DataV GeoAtlas · 330000_full / 330000（浙江省行政区划边界）",
        "tolerance_deg": TOLERANCE,
        "cities": cities,
        "outline": outline,
    }

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("// 自动生成：scripts/export_geo.py —— 浙江省真实行政区划边界（已简化）\n")
        f.write("window.CT_GEO = ")
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")

    size = os.path.getsize(OUT) / 1024
    print(f"[geo] 地市 {len(cities)} 个 ｜ 轮廓环 {len(outline)} 个")
    print(f"[geo] 顶点 {total_pts_before:,} → {total_pts_after:,}（简化 {100*(1-total_pts_after/max(total_pts_before,1)):.1f}%）")
    print(f"[geo] 输出 {OUT}  ({size:.0f} KB)")
    for c in cities:
        print(f"   {c['name']:<5} 环={len(c['rings']):<3} 面积={c['area_km2']:>9,.0f} km²  质心={c['geo_centroid']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
