#!/usr/bin/env python3
"""
Orman ve nehir verisi: harita görseli + arazi ızgarası (oynanış).

Girdi (depoda tutulmaz; bir klasöre indirin):
  NE1_50M_SR.tif                              https://naciscdn.org/naturalearth/50m/raster/NE1_50M_SR.zip
  ne_50m_rivers_lake_centerlines.geojson      github.com/nvkelso/natural-earth-vector (geojson/)
  (Natural Earth — kamu malı)

Çıktı:
  public/textures/forest.webp   2048x1024 gri: orman yoğunluğu (harita gölgelendiricisi)
  public/data/rivers.json       sadeleştirilmiş nehir hatları [{w, p:[lon,lat,…]}] (harita şeritleri)
  data/terrain.bin              mevcut sınıflara ek: 6 = orman (düz/tepelik + orman), bit 7 = nehir

Önce build_terrain_grid.py çalıştırılmalıdır (yükseklik sınıfları). Kullanım:
  python3 tools/topography/build_landcover.py <girdi_klasörü>
"""
from __future__ import annotations

import json
import pathlib
import sys

import numpy as np
from PIL import Image, ImageFilter

Image.MAX_IMAGE_PIXELS = None
W, H = 720, 360
FOREST, RIVER_BIT = 6, 0x80


def forest_density(src: pathlib.Path) -> Image.Image:
    """NE1 arazi örtüsü paletinde orman = koyu, yeşili kırmızıdan belirgin yüksek tonlar."""
    rgb = np.asarray(Image.open(src).convert("RGB"), dtype=np.float32)
    r, g = rgb[..., 0], rgb[..., 1]
    f = np.clip((g - r - 6.0) / 18.0, 0.0, 1.0) * np.clip((208.0 - r) / 26.0, 0.0, 1.0)
    return Image.fromarray((f * 255).astype(np.uint8), "L")


def main() -> None:
    src = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    root = pathlib.Path(__file__).resolve().parents[2]

    # ---- orman
    dens = forest_density(src / "NE1_50M_SR.tif")
    tex = dens.resize((2048, 1024), Image.LANCZOS).filter(ImageFilter.GaussianBlur(1.2))
    tex.save(root / "public/textures/forest.webp", quality=82, method=6)
    cell = np.asarray(dens.resize((W, H), Image.BOX), dtype=np.float32) / 255.0

    grid = np.frombuffer((root / "data/terrain.bin").read_bytes(), dtype=np.uint8).copy().reshape(H, W)
    grid &= 0x0F
    grid[grid == FOREST] = 1  # yeniden çalıştırılabilir olsun
    forest = (cell > 0.5) & ((grid == 1) | (grid == 2))
    grid[forest] = FOREST

    # ---- nehirler
    gj = json.loads((src / "ne_50m_rivers_lake_centerlines.geojson").read_text())
    rivers = []
    river_cells = np.zeros((H, W), dtype=bool)
    for f in gj["features"]:
        p = f["properties"]
        rank = p.get("scalerank") or 6
        geom = f["geometry"]
        if not geom:
            continue
        lines = geom["coordinates"] if geom["type"] == "MultiLineString" else [geom["coordinates"]]
        # Şerit genişliği sınıfı: büyük nehirler kalın
        width = 3 if rank <= 2 else 2 if rank <= 4 else 1
        for line in lines:
            pts = []
            for lon, lat in line:
                q = (round(lon, 2), round(lat, 2))
                if not pts or q != pts[-1]:
                    pts.append(q)
            if len(pts) < 2:
                continue
            rivers.append({"w": width, "p": [v for q in pts for v in q]})
            # Izgaraya işle: yalnızca büyük/orta nehirler savaş engelidir
            if rank <= 6:
                for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
                    n = max(2, int(max(abs(x1 - x0), abs(y1 - y0)) / 0.2) + 1)
                    for t in np.linspace(0.0, 1.0, n):
                        lon, lat = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
                        i, j = int((lon + 180.0) / 360.0 * W) % W, min(H - 1, max(0, int((90.0 - lat) / 180.0 * H)))
                        river_cells[j, i] = True
    grid[river_cells] |= RIVER_BIT
    (root / "public/data").mkdir(parents=True, exist_ok=True)
    (root / "public/data/rivers.json").write_text(json.dumps(rivers, separators=(",", ":")))
    (root / "data/terrain.bin").write_bytes(grid.tobytes())

    base = grid & 0x0F
    print(f"orman hücresi: {(base == FOREST).sum()} · nehir hücresi: {river_cells.sum()} · nehir hattı: {len(rivers)}")
    print(f"forest.webp {(root / 'public/textures/forest.webp').stat().st_size // 1024} KB · rivers.json {(root / 'public/data/rivers.json').stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
