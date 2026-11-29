#!/usr/bin/env python3
"""
Natural Earth 1:50m Admin-0 ülke sınırlarını indirir ve oyun için inceltir.

Çıktı: data/geo/countries_50m.geojson
  - Yalnızca oyunun ihtiyaç duyduğu özellikler tutulur (ISO kodu, 5 dilde adlar, etiket noktası, nüfus/GSYİH).
  - Koordinatlar 4 ondalığa (~11 m) yuvarlanır.
  - Natural Earth kamu malıdır (public domain): https://www.naturalearthdata.com/about/terms-of-use/

Kullanım: python3 tools/geo/slim_countries.py
"""
from __future__ import annotations

import json
import pathlib
import urllib.request

SRC = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson"

# Oyunun desteklediği diller (src/i18n ile aynı). Natural Earth NAME_xx alanlarından okunur.
LANGS = ["en", "tr", "ru", "zh", "ar"]

KEEP = {
    "ADM0_A3": "iso3",
    "ISO_A2_EH": "iso2",
    "NAME": "name",
    "NAME_LONG": "name_long",
    "CONTINENT": "continent",
    "SUBREGION": "subregion",
    "POP_EST": "pop_est",
    "GDP_MD": "gdp_md",
    "LABEL_X": "label_lon",
    "LABEL_Y": "label_lat",
}


def rnd(coords):
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], 4), round(coords[1], 4)]
    return [rnd(c) for c in coords]


def main() -> None:
    root = pathlib.Path(__file__).resolve().parents[2]
    out = root / "data" / "geo" / "countries_50m.geojson"
    out.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(SRC, timeout=120) as r:
        src = json.load(r)

    feats = []
    for f in src["features"]:
        p = f["properties"]
        props = {dst: p.get(k) for k, dst in KEEP.items()}
        # İngilizce için kısa harita adı (NAME: "China"), diğerleri NAME_xx.
        props["names"] = {lang: (p["NAME"] if lang == "en" else p.get(f"NAME_{lang.upper()}")) or p["NAME"]
                          for lang in LANGS}
        if props["iso3"] in (None, "-99"):
            continue
        g = f["geometry"]
        feats.append({"type": "Feature", "properties": props,
                      "geometry": {"type": g["type"], "coordinates": rnd(g["coordinates"])}})
    feats.sort(key=lambda f: f["properties"]["iso3"])
    out.write_text(json.dumps({"type": "FeatureCollection", "features": feats},
                              ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(feats)} ülke → {out} ({out.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
