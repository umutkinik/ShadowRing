#!/usr/bin/env python3
"""
III World War — gerçek topografya üretici.

AWS Open Data "Terrain Tiles" (Terrarium kodlaması, Mapzen/Tilezen; kaynaklar:
SRTM, GMTED2010, ETOPO1 — kamu malı / açık lisans) karolarını indirir, Web
Mercator'dan eşdikdörtgen (equirectangular, plate carrée) projeksiyona çevirir ve
oyunun kullandığı iki dokuyu üretir:

  public/textures/heightmap.png   8-bit gri:   0..127 = deniz (derin→sığ), 128..255 = kara (0 m → 7000 m, sqrt eğrisi)
  public/textures/normalmap.webp  RGB tanjant-uzayı normal haritası (kara + abartılı batimetri)

Kullanım:
  python3 tools/topography/build_heightmap.py [--zoom 4] [--width 4096] [--cache .cache/terrarium]

Shader tarafındaki çözümleme `src/engine/shaders/common.glsl` içindeki
`decodeHeight()` ile birebir aynı olmalıdır.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import io
import math
import pathlib
import urllib.request

import numpy as np
from PIL import Image

TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
MAX_LAND_M = 7000.0
MAX_SEA_M = 8000.0
MERCATOR_MAX_LAT = 85.0511287798


def fetch_tile(z: int, x: int, y: int, cache: pathlib.Path) -> np.ndarray:
    path = cache / f"{z}_{x}_{y}.png"
    if not path.exists():
        with urllib.request.urlopen(TILE_URL.format(z=z, x=x, y=y), timeout=60) as r:
            path.write_bytes(r.read())
    rgb = np.asarray(Image.open(path).convert("RGB"), dtype=np.float32)
    return rgb[..., 0] * 256.0 + rgb[..., 1] + rgb[..., 2] / 256.0 - 32768.0


def mosaic(z: int, cache: pathlib.Path) -> np.ndarray:
    n = 2**z
    out = np.zeros((n * 256, n * 256), dtype=np.float32)
    jobs = [(x, y) for x in range(n) for y in range(n)]
    with cf.ThreadPoolExecutor(max_workers=16) as pool:
        futs = {pool.submit(fetch_tile, z, x, y, cache): (x, y) for x, y in jobs}
        for done, fut in enumerate(cf.as_completed(futs), 1):
            x, y = futs[fut]
            out[y * 256 : (y + 1) * 256, x * 256 : (x + 1) * 256] = fut.result()
            if done % 32 == 0 or done == len(jobs):
                print(f"  karolar: {done}/{len(jobs)}")
    return out


def bilinear(img: np.ndarray, fx: np.ndarray, fy: np.ndarray) -> np.ndarray:
    h, w = img.shape
    x0 = np.floor(fx).astype(np.int64)
    y0 = np.clip(np.floor(fy).astype(np.int64), 0, h - 1)
    y1 = np.clip(y0 + 1, 0, h - 1)
    tx = fx - x0
    ty = np.clip(fy - y0, 0.0, 1.0)
    x0w = np.mod(x0, w)
    x1w = np.mod(x0 + 1, w)
    a = img[y0[:, None], x0w[None, :]]
    b = img[y0[:, None], x1w[None, :]]
    c = img[y1[:, None], x0w[None, :]]
    d = img[y1[:, None], x1w[None, :]]
    tx = tx[None, :]
    ty = ty[:, None]
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty


def to_equirect(merc: np.ndarray, width: int) -> np.ndarray:
    height = width // 2
    size = merc.shape[0]
    lat = 90.0 - (np.arange(height) + 0.5) * 180.0 / height
    lat = np.clip(lat, -MERCATOR_MAX_LAT, MERCATOR_MAX_LAT)
    lr = np.radians(lat)
    my = (1.0 - np.log(np.tan(lr) + 1.0 / np.cos(lr)) / math.pi) / 2.0 * size - 0.5
    mx = (np.arange(width) + 0.5) / width * size - 0.5
    return bilinear(merc, mx, my)


def encode_height(elev: np.ndarray) -> np.ndarray:
    land = elev >= 0.0
    v = np.empty(elev.shape, dtype=np.float32)
    v[land] = 128.0 + 127.0 * np.sqrt(np.clip(elev[land], 0.0, MAX_LAND_M) / MAX_LAND_M)
    v[~land] = 127.0 * (1.0 - np.sqrt(np.clip(-elev[~land], 0.0, MAX_SEA_M) / MAX_SEA_M))
    return np.clip(np.rint(v), 0, 255).astype(np.uint8)


def normal_map(elev: np.ndarray, sea_scale: float = 0.25) -> np.ndarray:
    h, w = elev.shape
    e = np.where(elev >= 0.0, elev, elev * sea_scale)
    lat = np.radians(90.0 - (np.arange(h) + 0.5) * 180.0 / h)
    m_per_px_y = 40_075_000.0 / 2.0 / h
    m_per_px_x = np.maximum(np.cos(lat), 0.05) * 40_075_000.0 / w
    exaggeration = 12.0
    dx = (np.roll(e, -1, axis=1) - np.roll(e, 1, axis=1)) / (2.0 * m_per_px_x[:, None])
    up = np.vstack([e[:1], e[:-1]])
    dn = np.vstack([e[1:], e[-1:]])
    dy = (dn - up) / (2.0 * m_per_px_y)
    nx = -dx * exaggeration
    ny = dy * exaggeration  # doku v ekseni güneye doğru; tanjant uzayında +Y kuzey
    nz = np.ones_like(nx)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    rgb = np.stack([nx * inv, ny * inv, nz * inv], axis=-1)
    return np.clip(np.rint((rgb * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)


def main() -> None:
    root = pathlib.Path(__file__).resolve().parents[2]
    ap = argparse.ArgumentParser()
    ap.add_argument("--zoom", type=int, default=4)
    ap.add_argument("--width", type=int, default=4096)
    ap.add_argument("--cache", type=pathlib.Path, default=root / ".cache" / "terrarium")
    ap.add_argument("--out", type=pathlib.Path, default=root / "public" / "textures")
    args = ap.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    args.out.mkdir(parents=True, exist_ok=True)

    print(f"Terrarium z={args.zoom} indiriliyor…")
    merc = mosaic(args.zoom, args.cache)
    print("Eşdikdörtgen projeksiyona çevriliyor…")
    elev = to_equirect(merc, args.width)
    print(f"  yükseklik aralığı: {elev.min():.0f} m … {elev.max():.0f} m")

    Image.fromarray(encode_height(elev), mode="L").save(args.out / "heightmap.png", optimize=True)
    Image.fromarray(normal_map(elev), mode="RGB").save(args.out / "normalmap.webp", quality=88, method=6)
    for f in ("heightmap.png", "normalmap.webp"):
        print(f"  yazıldı: {args.out / f} ({(args.out / f).stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
