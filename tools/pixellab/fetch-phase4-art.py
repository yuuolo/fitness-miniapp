#!/usr/bin/env python3
"""
Download PixelLab-generated Phase 4 weapons (blade/staff/fist_w x 5 qualities),
Chapter 4 boss (zhanjiang), and Chapter 4 arena background (jinge_bg).
Also builds matching horizontal in-hand weapon sprites in public/xiu/char/weapon/
and updates public/xiu/char/meta.json (v: 17).
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent.parent
KEY = (Path.home() / ".pixellab_key").read_text(encoding="utf-8").strip()
ITEMS_DIR = ROOT / "deploy" / "server" / "public" / "xiu" / "items"
CHAR_W_DIR = ROOT / "deploy" / "server" / "public" / "xiu" / "char" / "weapon"
MJ_DIR = ROOT / "deploy" / "server" / "public" / "xiu" / "mj"
META_PATH = ROOT / "deploy" / "server" / "public" / "xiu" / "char" / "meta.json"

JOBS = {
    # Blade (刀) 0..4
    "weapon_blade_0": ("71e7971a-a76d-4b3c-8982-9b35b80a6b57", ITEMS_DIR / "weapon_blade_0.png"),
    "weapon_blade_1": ("59891d02-558e-46ad-9958-84dd5e756732", ITEMS_DIR / "weapon_blade_1.png"),
    "weapon_blade_2": ("54ad0b75-8ebe-4526-9219-5e4325f4b850", ITEMS_DIR / "weapon_blade_2.png"),
    "weapon_blade_3": ("d28e8833-22f6-4eb7-a780-bed08d4113d1", ITEMS_DIR / "weapon_blade_3.png"),
    "weapon_blade_4": ("3dd47790-79db-428e-8af0-7ac8fd446d56", ITEMS_DIR / "weapon_blade_4.png"),
    # Staff (长棍) 0..4
    "weapon_staff_0": ("584a8eba-9277-4ce8-8c84-5cef2e077bfc", ITEMS_DIR / "weapon_staff_0.png"),
    "weapon_staff_1": ("226c7595-2ed7-4e34-a197-6149273f9061", ITEMS_DIR / "weapon_staff_1.png"),
    "weapon_staff_2": ("9f3419d4-b58e-4c9e-b6a5-da7f29302b1f", ITEMS_DIR / "weapon_staff_2.png"),
    "weapon_staff_3": ("c422b414-413b-4e2c-923f-7b5400f0571c", ITEMS_DIR / "weapon_staff_3.png"),
    "weapon_staff_4": ("cd44cc14-c10e-48a2-acaa-45f2736a8da6", ITEMS_DIR / "weapon_staff_4.png"),
    # Gauntlets (拳套) 0..4
    "weapon_fist_w_0": ("9d20b41b-ca77-4d11-ae2a-832805f990aa", ITEMS_DIR / "weapon_fist_w_0.png"),
    "weapon_fist_w_1": ("d7e78847-0400-49c2-a8b9-d47167676784", ITEMS_DIR / "weapon_fist_w_1.png"),
    "weapon_fist_w_2": ("5d989adf-31b6-434d-955d-472404630601", ITEMS_DIR / "weapon_fist_w_2.png"),
    "weapon_fist_w_3": ("4dd3f122-c6d0-4d45-8d3b-b8fceb7aecea", ITEMS_DIR / "weapon_fist_w_3.png"),
    "weapon_fist_w_4": ("006cf75f-9f9a-42c1-9bfe-70d581acd36c", ITEMS_DIR / "weapon_fist_w_4.png"),
    # Chapter 4 Boss (战魂将军)
    "zhanjiang": ("9e4b6e3a-ae34-4764-857c-f827b33af4ba", MJ_DIR / "zhanjiang.png"),
}
BG_JOB = ("3ac7ae61-2ca6-4766-9ba4-63c21c1de70d", MJ_DIR / "jinge_bg.png")


def download_job(job_id: str, dst: Path, max_wait: int = 30) -> bool:
    url = f"https://api.pixellab.ai/mcp/images/{job_id}/download"
    deadline = time.time() + max_wait
    while True:
        req = urllib.request.Request(
            url,
            headers={
                "Authorization": f"Bearer {KEY}",
                "User-Agent": "curl/8.5.0",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = resp.read()
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(data)
            return True
        except urllib.error.HTTPError as e:
            if e.code == 423 and time.time() < deadline:
                time.sleep(4)
                continue
            print(f"  HTTP {e.code} for {job_id}: {e.reason}")
            return False


def make_hand_sprite(icon_path: Path, out_path: Path, kind: str):
    im = Image.open(icon_path).convert("RGBA")
    if kind in ("blade", "staff"):
        # Diagonal icon (bottom-left handle to top-right tip) -> rotate -45 deg clockwise -> horizontal right
        rot = im.rotate(-45, resample=Image.NEAREST, expand=True)
        bbox = rot.getbbox()
        if bbox:
            rot = rot.crop(bbox)
        target_w = 46 if kind == "blade" else 56
        ratio = target_w / max(1, rot.width)
        target_h = max(8, round(rot.height * ratio))
        spr = rot.resize((target_w, target_h), Image.NEAREST)
        spr.save(out_path)
        grip = [6, target_h // 2] if kind == "blade" else [target_w // 2 - 4, target_h // 2]
        return {"src": f"weapon/{out_path.name}", "grip": grip, "w": target_w, "h": target_h, "scale": 0.88}
    else:
        # fist_w gauntlet: crop tight and scale to compact armored fist on hand
        bbox = im.getbbox()
        if bbox:
            im = im.crop(bbox)
        target = 18
        spr = im.resize((target, target), Image.NEAREST)
        spr.save(out_path)
        return {"src": f"weapon/{out_path.name}", "grip": [target // 2, target // 2], "w": target, "h": target, "scale": 0.9}


def main():
    ok = 0
    for name, (jid, dst) in JOBS.items():
        if download_job(jid, dst, max_wait=20):
            print(f"  OK {name} -> {dst.name} ({dst.stat().st_size} bytes)")
            ok += 1
        else:
            print(f"  FAIL {name}")

    # Build in-hand weapon sprites & update meta.json
    meta = json.loads(META_PATH.read_text(encoding="utf-8"))
    weapons = meta.setdefault("weapons", {})
    for kind in ("blade", "staff", "fist_w"):
        weapons[kind] = {}
        for q in range(5):
            src = ITEMS_DIR / f"weapon_{kind}_{q}.png"
            out = CHAR_W_DIR / f"{kind}_{q}.png"
            if src.exists():
                weapons[kind][str(q)] = make_hand_sprite(src, out, kind)
    meta["v"] = max(17, int(meta.get("v", 16)) + 1)
    META_PATH.write_text(json.dumps(meta, separators=(",", ":")), encoding="utf-8")
    print(f"Updated meta.json -> v={meta['v']}, weapon types={list(weapons.keys())}")

    # Check if jinge_bg (create_image_pro) is ready
    bg_ready = download_job(BG_JOB[0], BG_JOB[1], max_wait=15)
    print(f"jinge_bg ready: {bg_ready}")
    print(f"Downloaded {ok}/{len(JOBS)} core assets")


if __name__ == "__main__":
    main()
