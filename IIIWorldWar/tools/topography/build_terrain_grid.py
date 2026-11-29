#!/usr/bin/env python3
"""
Yol bulma / çatışma ızgarası için arazi sınıfları: data/terrain.bin

  720 x 360 hücre (0,5° ≈ 55 km), satır 0 = kuzey (90°K), sütun 0 = 180°B.
  Her hücre 1 bayt:  1 düz · 2 tepelik · 3 dağlık · 4 yüksek dağ · 5 kutup/buzul
  (deniz/kara ayrımını motor, ülke ID raster'ından yapar; burada yalnızca yükseklik vardır.)

Kaynak: public/textures/heightmap.png (bkz. build_heightmap.py). Hücre ortalama yüksekliği ve
pürüzlülüğü (std) birlikte kullanılır: Alpler'in vadileri ortalamayı düşürse de pürüzlülük yüksektir.

Kullanım: python3 tools/topography/build_terrain_grid.py
"""
from __future__ import annotations

import pathlib

import numpy as np
from PIL import Image

W, H = 720, 360
MAX_LAND_M, MAX_SEA_M = 7000.0, 8000.0


def decode(b: np.ndarray) -> np.ndarray:
    b = b.astype(np.float32)
    land = b >= 128
    out = np.empty_like(b)
    t = (b[land] - 128.0) / 127.0
    out[land] = t * t * MAX_LAND_M
    t = 1.0 - b[~land] / 127.0
    out[~land] = -t * t * MAX_SEA_M
    return out


def main() -> None:
    root = pathlib.Path(__file__).resolve().parents[2]
    hm = np.asarray(Image.open(root / "public/textures/heightmap.png").convert("L"))
    elev = np.maximum(decode(hm), 0.0)
    h, w = elev.shape
    # Blok ortalaması ve standart sapma (her hücre ≈ 5.7 x 5.7 piksel)
    ys = (np.arange(H + 1) * h / H).astype(int)
    xs = (np.arange(W + 1) * w / W).astype(int)
    cls = np.zeros((H, W), dtype=np.uint8)
    for j in range(H):
        band = elev[ys[j]:ys[j + 1]]
        lat = 90.0 - (j + 0.5) * 180.0 / H
        for i in range(W):
            blk = band[:, xs[i]:xs[i + 1]]
            mean, rough = float(blk.mean()), float(blk.std())
            if abs(lat) > 66.0:
                c = 5
            elif mean > 3200 or (mean > 2200 and rough > 500):
                c = 4
            elif mean > 1400 or rough > 380:
                c = 3
            elif mean > 450 or rough > 140:
                c = 2
            else:
                c = 1
            cls[j, i] = c
    out = root / "data/terrain.bin"
    out.write_bytes(cls.tobytes())
    counts = {k: int((cls == k).sum()) for k in range(1, 6)}
    print(f"{W}x{H} → {out} ({out.stat().st_size // 1024} KB) sınıflar: {counts}")


if __name__ == "__main__":
    main()
