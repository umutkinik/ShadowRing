#!/usr/bin/env python3
"""
Şehirler: data/cities.json (oynanış: zafer puanı, şehir savunması; harita: işaret + ad).

Girdi: ne_50m_populated_places.geojson (Natural Earth, kamu malı)
  https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_50m_populated_places.geojson
Seçim: her ülkenin başkenti + nüfusa göre en büyük şehirleri (ülke başına en çok 8, başkent
dışındakiler ≥ 300 bin). Zafer puanı: başkent 5 · ≥ 5 Mn 3 · ≥ 1 Mn 2 · diğer 1.

Kullanım: python3 tools/data/build_cities.py <ne_50m_populated_places.geojson>
"""
from __future__ import annotations

import collections
import json
import pathlib
import sys

MAX_PER_COUNTRY = 8
MIN_POP = 300_000


def main() -> None:
    src = pathlib.Path(sys.argv[1])
    root = pathlib.Path(__file__).resolve().parents[2]
    feats = json.loads(src.read_text())["features"]
    by_country: dict[str, list[dict]] = collections.defaultdict(list)
    for f in feats:
        p = f["properties"]
        if p["ADM0_A3"] == "ATA":
            continue
        pop = int(p.get("POP_MAX") or 0)
        capital = bool(p.get("ADM0CAP"))
        if not capital and pop < MIN_POP:
            continue
        lon, lat = f["geometry"]["coordinates"]
        vp = 5 if capital else 3 if pop >= 5_000_000 else 2 if pop >= 1_000_000 else 1
        names = {k: p.get(f"NAME_{k.upper()}") for k in ("en", "tr", "ru", "zh", "ar")}
        by_country[p["ADM0_A3"]].append(
            {
                "name": p["NAME"],
                "names": {k: v for k, v in names.items() if v and v != p["NAME"]},
                "iso3": p["ADM0_A3"],
                "lon": round(lon, 3),
                "lat": round(lat, 3),
                "pop": pop,
                "capital": capital,
                "vp": vp,
            }
        )
    out = []
    for iso, cities in sorted(by_country.items()):
        cities.sort(key=lambda c: (not c["capital"], -c["pop"], c["name"]))
        out.extend(cities[:MAX_PER_COUNTRY])
    dst = root / "data/cities.json"
    dst.write_text(json.dumps({"format": 1, "cities": out}, ensure_ascii=False, separators=(",", ":")))
    print(f"{len(out)} şehir, {len(by_country)} ülke → {dst} ({dst.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
