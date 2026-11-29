#!/usr/bin/env python3
"""
III World War — Meshy ile birim modeli üretimi.

Akış (birim başına): preview (geometri) → refine (PBR doku) → GLB indir
→ gltf-transform ile optimize (meshopt + WebP 512px dokular) → public/models/units/<tür>.glb
→ public/models/units/manifest.json güncellenir. Oyun açılışta bu manifesti okur; model
yoksa kodla üretilen yedek modelleri kullanır.

Kullanım (repo kökünden):
  python3 IIIWorldWar/tools/meshy/units.py                 # 6 ana birim türü
  python3 IIIWorldWar/tools/meshy/units.py --only armor    # tek tür
  python3 IIIWorldWar/tools/meshy/units.py --all           # ek türler dahil (İHA, denizaltı, uçak gemisi)
  python3 IIIWorldWar/tools/meshy/units.py --force         # var olanları yeniden üret

API anahtarı sırasıyla: MESHY_API_KEY ortam değişkeni → bu klasördeki .env →
Golgehalka/tools/meshy/.env. Anahtar hiçbir dosyaya yazılmaz, commit edilmez.
Optimize adımı için Node (npx) gerekir. Yalnızca Python standart kütüphanesi kullanılır.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import subprocess
import sys
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
PROJECT = HERE.parents[1]  # IIIWorldWar/
REPO = PROJECT.parent
OUT_RAW = HERE / "output"
OUT_GAME = PROJECT / "public" / "models" / "units"
BASE = "https://api.meshy.ai"


def load_key() -> str:
    if os.environ.get("MESHY_API_KEY"):
        return os.environ["MESHY_API_KEY"].strip()
    for env in (HERE / ".env", REPO / "Golgehalka" / "tools" / "meshy" / ".env"):
        if env.exists():
            for line in env.read_text().splitlines():
                if line.startswith("MESHY_API_KEY="):
                    return line.split("=", 1)[1].strip()
    sys.exit("HATA: MESHY_API_KEY bulunamadı (ortam değişkeni, tools/meshy/.env ya da Golgehalka/tools/meshy/.env).")


KEY = load_key()


def api(method: str, path: str, payload: dict | None = None) -> dict:
    req = urllib.request.Request(BASE + path, method=method)
    req.add_header("Authorization", f"Bearer {KEY}")
    data = None
    if payload is not None:
        data = json.dumps(payload).encode()
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, data, timeout=60) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        sys.exit(f"HATA: Meshy API {e.code} — {e.read().decode(errors='replace')}")


def poll(task_id: str, label: str) -> dict:
    deadline = time.time() + 45 * 60
    last = -1
    while time.time() < deadline:
        t = api("GET", f"/openapi/v2/text-to-3d/{task_id}")
        if t.get("progress", 0) != last:
            last = t.get("progress", 0)
            print(f"  [{label}] {t.get('status')} %{last}", flush=True)
        if t.get("status") == "SUCCEEDED":
            return t
        if t.get("status") in ("FAILED", "CANCELED"):
            sys.exit(f"HATA: {label} {t.get('status')}: {t.get('task_error')}")
        time.sleep(15)
    sys.exit(f"HATA: {label} zaman aşımı")


def download(url: str, dest: pathlib.Path) -> None:
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=300) as r:
                dest.write_bytes(r.read())
            return
        except Exception as e:  # noqa: BLE001 — ağ hatalarında yeniden dene
            print(f"  indirme tekrar ({attempt + 1}): {e}", flush=True)
            time.sleep(4)
    sys.exit(f"HATA: indirme başarısız: {dest}")


def optimize(src: pathlib.Path, dest: pathlib.Path) -> None:
    """meshopt geometri sıkıştırma + WebP dokular (512px) → oyun için küçük GLB."""
    cmd = [
        "npx", "-y", "@gltf-transform/cli@4", "optimize", str(src), str(dest),
        "--compress", "meshopt", "--texture-compress", "webp", "--texture-size", "512",
    ]
    print("  optimize:", " ".join(cmd[3:5]), flush=True)
    if subprocess.run(cmd).returncode != 0:
        print("  UYARI: optimize başarısız, ham GLB kopyalanıyor", flush=True)
        dest.write_bytes(src.read_bytes())


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", help="tek birim türü (prompts/units.json anahtarı)")
    ap.add_argument("--all", action="store_true", help="ek türleri de üret")
    ap.add_argument("--force", action="store_true", help="var olan modelleri yeniden üret")
    ap.add_argument("--preview-only", action="store_true", help="doku (refine) adımını atla — daha az kredi")
    args = ap.parse_args()

    prompts = {k: v for k, v in json.loads((HERE / "prompts" / "units.json").read_text()).items() if not k.startswith("_")}
    kinds = [args.only] if args.only else [k for k, v in prompts.items() if args.all or not v.get("extra")]
    if args.only and args.only not in prompts:
        sys.exit(f"HATA: '{args.only}' yok. Seçenekler: {', '.join(prompts)}")

    OUT_RAW.mkdir(exist_ok=True)
    OUT_GAME.mkdir(parents=True, exist_ok=True)
    manifest_path = OUT_GAME / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"format": 1, "models": {}}

    print(f"Bakiye: {api('GET', '/openapi/v1/balance').get('balance')} kredi", flush=True)
    for kind in kinds:
        p = prompts[kind]
        final = OUT_GAME / f"{kind}.glb"
        if final.exists() and not args.force:
            print(f"{kind}: var, atlandı (--force ile yeniden üret)", flush=True)
            continue
        print(f"== {kind} — {p['display_name']} ==", flush=True)
        pid = api("POST", "/openapi/v2/text-to-3d", {
            "mode": "preview",
            "prompt": p["prompt"],
            "art_style": "realistic",
            "should_remesh": True,
            "topology": "triangle",
            "target_polycount": p.get("target_polycount", 6000),
        })["result"]
        task = poll(pid, "preview")
        if not args.preview_only:
            rid = api("POST", "/openapi/v2/text-to-3d", {"mode": "refine", "preview_task_id": pid, "enable_pbr": True})["result"]
            task = poll(rid, "refine")
        raw = OUT_RAW / f"{kind}.glb"
        download(task["model_urls"]["glb"], raw)
        optimize(raw, final)
        # yaw: modelin ön yüzünü oyunun +X yönüne çevirmek için derece (gerekirse elle düzeltin)
        prev = manifest["models"].get(kind, {})
        manifest["models"][kind] = {"file": f"{kind}.glb", "yaw": prev.get("yaw", 0), "task": task.get("id")}
        manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False))
        print(f"  ✓ {final.relative_to(REPO)} ({final.stat().st_size // 1024} KB)", flush=True)

    print(f"Kalan bakiye: {api('GET', '/openapi/v1/balance').get('balance')} kredi", flush=True)
    print("Sonraki adım: `npm run dev` ile yakın planda modelleri kontrol edin; ters duran modelin\n"
          "manifest.json içindeki 'yaw' değerini 90/180/270 yapın. Sonra public/models/units/ klasörünü commit edin.")


if __name__ == "__main__":
    main()
