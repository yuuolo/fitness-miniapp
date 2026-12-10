#!/usr/bin/env python3
"""
炼体宗 · PixelLab 音频下载、无缝循环裁剪与转码脚本
把 PixelLab 生成的 6 首 BGM、2 首洞府环境声、49 个战斗/界面/首领/人声音效
下载到 .tmp/pixellab-audio/ 并转码到 deploy/server/public/xiu/audio/*.mp3
"""
import concurrent.futures
import json
import subprocess
import time
import urllib.request
from pathlib import Path
import imageio_ffmpeg

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
ROOT = Path(__file__).resolve().parent.parent.parent
TMP_DIR = ROOT / ".tmp" / "pixellab-audio"
OUT_DIR = ROOT / "deploy" / "server" / "public" / "xiu" / "audio"

BGM = {
    "bgm_battle": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/559ca114-e6c7-4598-81d1-777c0a95e7f3/bgm-battle.mp3",
    "bgm_boss": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/bf0868b1-e423-424d-866d-40bf61dd9763/bgm-boss.mp3",
    "bgm_boss2": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/f9c1e79b-040f-4d27-9f84-8b0e17e88aba/bgm-boss2.mp3",
    "bgm_lingu": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/b5a7322c-3240-4e2d-9620-f8cba3b19a81/bgm-lingu.mp3",
    "bgm_hantan": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/9ec7cc3c-99e7-4843-97df-74a95b40ee03/bgm-hantan.mp3",
    "bgm_yanyu": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/5e4a2c84-94fa-4194-a403-145832fb2c7f/bgm-yanyu.mp3",
    "bgm_shanmen": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/35fec5c7-2f85-40b7-8e8b-602898ccf893/bgm-shanmen.mp3",
}

AMBIENCE = {
    "amb_day": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/8e3413af-e24b-4f08-85d4-e98fc321f0ab/amb-day.wav",
    "amb_night": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/dce4dd2f-c400-4dc1-be0f-1b0d3b28456a/amb-night.wav",
}

SFX = {
    "punch": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/ae2b69d3-d3a0-49dd-a200-554c7958a554/1-punch.wav",
    "punch_2": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/026d4b37-b3db-40be-852b-ec50519c3023/2-punch-2.wav",
    "punch_3": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/b30c069c-43ee-4b46-8fd2-591aaccd300b/3-punch-3.wav",
    "punch_big": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/09167af6-02b4-4947-883e-cc70f487057b/punch-big.wav",
    "slice": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/19df8a62-bbd2-49d7-9fa1-5148398d0575/1-slice.wav",
    "slice_2": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/9127dd66-ce91-4b78-a21b-7afd0431a20f/2-slice-2.wav",
    "slice_3": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/04749542-c7c6-46bf-915d-db53f9b0f8a7/3-slice-3.wav",
    "slice_big": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/8895178d-8a2b-4e33-a074-06cdbc89cea7/slice-big.wav",
    "whoosh": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/03e879d8-caca-4408-a460-8806c2f3a284/1-whoosh.wav",
    "whoosh_2": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/6d2febe2-fc9e-4906-94e1-37486534c121/2-whoosh-2.wav",
    "swing": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/05800b3c-0de5-4ac8-936c-6e9f39c45d56/1-swing.wav",
    "swing_2": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/f99bdd0d-afaa-48df-810d-30a9a109ffe1/2-swing-2.wav",
    "hurt": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/c6cb20cb-85f9-46da-a87d-9a9dde61f12f/1-hurt.wav",
    "hurt_2": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/257385dd-a0ff-4c81-8034-e49b3e3adc0e/2-hurt-2.wav",
    "hurt_3": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/fc8c9233-8411-444f-88b5-62b57e4ee84a/3-hurt-3.wav",
    "crit": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/4725edbb-59b8-433e-8630-1dbdc2f43b5c/crit.wav",
    "thump": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/b564bf1e-1699-4228-959b-aae0c7e11dbb/thump.wav",
    "kill": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/7074b8a8-01a5-4d66-a394-1346ecca0d40/kill.wav",
    "freeze": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/c66d07ae-002e-4269-9cde-c6e619ac84d4/freeze.wav",
    "shatter": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/2c8d8673-4ebf-4a5a-916b-998b2307af2f/shatter.wav",
    "dash": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/9e85d7b4-2acd-4293-a589-2285a043a815/dash.wav",
    "poof": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/a0e7445e-a5b5-473e-a671-7155b53eeb2e/poof.wav",
    "fire_cast": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/2a475036-e15a-44f3-9ac3-f50450a71f9c/fire-cast.wav",
    "boom": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/1ae00d8e-dec7-4a78-9226-10e269d56c31/boom.wav",
    "ice_cast": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/d8257b01-66d2-46ea-8e9a-c0a409f9104a/ice-cast.wav",
    "heal": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/86b9dc76-4a38-45b8-8f33-764ae9cb65c6/heal.wav",
    "guard": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/8729f129-0cf1-4039-8c0e-2924cfdeba5a/guard.wav",
    "shield": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/054e6c11-7404-430f-9b4d-6944b3699e89/shield.wav",
    "zap": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/20ba4718-3e57-4f27-b425-cabb31c617b9/zap.wav",
    "spike": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/dd9ac595-b91b-4399-ae5a-08b1fa18c0f5/spike.wav",
    "vine": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/1a46a40d-d306-43ee-a775-9e44f839be5c/vine.wav",
    "thunder": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/957b7292-3d57-4f71-bc16-55a617b3e3d8/thunder.wav",
    "sword_fly": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/6b63103c-8143-44d5-99e2-783367116cbe/sword-fly.wav",
    "sword_split": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/42b2d094-1163-40ea-9e04-227998bfc46a/sword-split.wav",
    "zhen_cast": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/df0ac033-d7c5-4f99-a24f-6f8760a514bd/zhen-cast.wav",
    "zhen_break": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/462fe1a8-bde1-401e-b13e-2cc05f21bb59/zhen-break.wav",
    "cast": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/9cd0bb20-3ebe-479c-883c-6b742e6c8ae1/cast.wav",
    "coin": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/8d0f3ac0-68a8-415f-8bd4-7b2aca0ddd97/coin.wav",
    "win": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/e69f591f-0343-4a09-9e4d-531bced794f2/win.wav",
    "lose": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/a8e2fe7a-63ee-4ef0-bbc1-db430496451c/lose.wav",
    "ui_tap": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/d7947a5d-f6bf-4746-8314-cd5086230a3d/ui-tap.wav",
    "gain": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/2da54ec4-8b37-46b8-99de-dedaf76dd899/gain.wav",
    "levelup": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/bc70090d-3ecf-4ad9-b68a-5ad4589bb35b/levelup.wav",
    "look_pick": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/7fd80c79-5cd7-49ff-8cc6-b22a016dc056/look-pick.wav",
    "look_save": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/ab16fd67-8e65-4d0a-b2e9-f66671b2bd1b/look-save.wav",
    "eyes": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/3aa18a31-48f9-4230-a8d4-fb16332ceae3/eyes.wav",
    "mote": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/c159f0c4-e3c4-4c5a-af11-8b80d8c4e43c/mote.wav",
    "crane": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/bb6e1bf5-8e0a-494c-a31e-0bad9d85ae03/crane.wav",
    "dragon_roar": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/f31eb44f-a1dd-4866-87a1-28397474e1a1/dragon-roar.wav",
    "step_run": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/6ae88086-0120-4805-9cfc-c241cfd3b0a3/step-run.wav",
    "charge_fire": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/101b703e-1e95-46da-bc7e-08f5f9af6e09/charge-fire.wav",
    "charge_ice": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/720e829e-3005-4e4b-88ad-2d875f6c6939/charge-ice.wav",
    "pig": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/e036522a-fbe0-4eb9-b37a-0cd663a6563a/pig.wav",
    "boss_jiao": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/214e383d-88eb-46c4-acd8-d164ec9ce35f/boss-jiao.wav",
    "boss_chan": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/8c4da4bd-14be-4759-9149-fb2f09f6ed37/boss-chan.wav",
    "boss_mo": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/ae6741e3-7fd9-4db6-a516-60303c7c9693/boss-mo.wav",
    "vox_m_atk1": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/68336e71-b9c2-40d0-abd2-5e796499cede/1-vox-m-atk1.wav",
    "vox_m_atk2": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/d66d7ffb-bc9a-467e-af76-5e10cd3ed0c4/2-vox-m-atk2.wav",
    "vox_m_big": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/e3eecf81-63bc-4da3-819d-23f16ca114bc/vox-m-big.wav",
    "vox_m_hurt": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/4afca636-834a-456c-a6c7-c8865ddcf0c8/vox-m-hurt.wav",
    "vox_f_atk1": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/639b0d69-cb70-4111-9480-d22f880e4556/1-vox-f-atk1.wav",
    "vox_f_atk2": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/f74a698c-8160-44b6-8148-295048a61419/2-vox-f-atk2.wav",
    "vox_f_big": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/a281d661-ec3c-409f-8e8d-0d82138c92e0/vox-f-big.wav",
    "vox_f_hurt": "https://backblaze.pixellab.ai/file/pixellab-characters/audio/7340afb9-436e-4b0b-b321-ba63d554b818/fbef0641-ad7d-4ee6-b61b-5de7babf5fd7/vox-f-hurt.wav",
}


def download(key: str, url: str, ext: str) -> Path:
    dst = TMP_DIR / f"{key}.{ext}"
    if dst.exists() and dst.stat().st_size > 1000:
        return dst
    last_err = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "PixelLab-AudioBuilder/1.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
            dst.write_bytes(data)
            return dst
        except Exception as e:
            last_err = e
            time.sleep(0.8 * (attempt + 1))
    raise last_err


def probe_duration(path: Path) -> float:
    # Use ffmpeg -i stderr parsing (ffprobe may not be bundled with imageio_ffmpeg)
    res = subprocess.run([FFMPEG, "-i", str(path)], capture_output=True, text=True)
    for line in res.stderr.splitlines():
        if "Duration:" in line:
            part = line.split("Duration:")[1].split(",")[0].strip()
            h, m, s = part.split(":")
            return int(h) * 3600 + int(m) * 60 + float(s)
    return 40.0


def process_loop(key: str, src: Path, out: Path, trim_start: float, trim_end: float, xfade: float, lufs: int, bitrate: str, extra_af: str = ""):
    dur = probe_duration(src)
    body_dur = max(10.0, dur - trim_start - trim_end)
    # 截取主体 [trim_start, trim_start + body_dur]，再把末尾 xfade 秒叠到开头做成无缝循环
    # body 长度 = body_dur - xfade
    seg_len = body_dur - xfade
    fc = (
        f"[0:a]atrim=start={trim_start:.3f}:duration={body_dur:.3f},asetpts=PTS-STARTPTS"
        f"{(',' + extra_af) if extra_af else ''},asplit=2[a][b];"
        f"[a]atrim=start=0:duration={seg_len:.3f},asetpts=PTS-STARTPTS,"
        f"afade=t=in:st=0:d={xfade:.3f}:curve=qsin[main];"
        f"[b]atrim=start={seg_len:.3f}:duration={xfade:.3f},asetpts=PTS-STARTPTS,"
        f"afade=t=out:st=0:d={xfade:.3f}:curve=qsin[tail];"
        f"[main][tail]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,"
        f"loudnorm=I={lufs}:TP=-1.5:LRA=9[out]"
    )
    cmd = [
        FFMPEG, "-y", "-v", "error",
        "-i", str(src),
        "-filter_complex", fc,
        "-map", "[out]",
        "-ac", "2", "-ar", "44100", "-b:a", bitrate,
        str(out),
    ]
    subprocess.run(cmd, check=True)
    return key, out.stat().st_size


def process_sfx(key: str, src: Path, out: Path):
    af = (
        "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.012,"
        "areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.05,areverse,"
        "loudnorm=I=-14:TP=-1.5:LRA=11"
    )
    cmd = [
        FFMPEG, "-y", "-v", "error",
        "-i", str(src),
        "-af", af,
        "-ac", "1", "-ar", "22050", "-b:a", "64k",
        str(out),
    ]
    subprocess.run(cmd, check=True)
    return key, out.stat().st_size


def run_item(kind: str, key: str, url: str):
    ext = "mp3" if kind == "bgm" else "wav"
    src = download(key, url, ext)
    out = OUT_DIR / f"{key}.mp3"
    if kind == "bgm":
        if key == "bgm_shanmen":
            # 山门背景音乐播完一遍自然淡出停止，然后切换为人物跑步声
            dur = probe_duration(src)
            fade_st = max(10.0, dur - 2.5)
            af = f"afade=t=in:st=0:d=0.6,afade=t=out:st={fade_st:.2f}:d=2.2,loudnorm=I=-16:TP=-1.5:LRA=9"
            subprocess.run([FFMPEG, "-y", "-v", "error", "-i", str(src), "-af", af, "-ac", "2", "-ar", "44100", "-b:a", "80k", str(out)], check=True)
            return key, out.stat().st_size
        return process_loop(key, src, out, trim_start=1.2, trim_end=1.8, xfade=2.0, lufs=-16, bitrate="80k")
    if kind == "amb":
        return process_loop(key, src, out, trim_start=0.5, trim_end=0.5, xfade=2.0, lufs=-22, bitrate="64k", extra_af="highpass=f=80")
    if key == "step_run":
        return process_loop(key, src, out, trim_start=0.1, trim_end=0.1, xfade=0.35, lufs=-16, bitrate="64k", extra_af="highpass=f=90")
    return process_sfx(key, src, out)


def main():
    TMP_DIR.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    jobs = [("bgm", k, u) for k, u in BGM.items()]
    jobs += [("amb", k, u) for k, u in AMBIENCE.items()]
    jobs += [("sfx", k, u) for k, u in SFX.items()]

    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        futs = [ex.submit(run_item, kind, k, u) for kind, k, u in jobs]
        for f in concurrent.futures.as_completed(futs):
            results.append(f.result())

    total = sum(sz for _, sz in results)
    print(f"Processed {len(results)} PixelLab audio files ({total/1024:.1f} KB total) -> {OUT_DIR}")


if __name__ == "__main__":
    main()
