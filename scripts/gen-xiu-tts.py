#!/usr/bin/env python3
"""
炼体宗 · 中文喊招配音生成器（Edge TTS + ffmpeg 轻混响/裁剪/统一响度）
输出到 deploy/server/public/xiu/audio/vox_<m|f>_<key>.mp3
"""
import asyncio
import os
import subprocess
import sys
from pathlib import Path
import edge_tts
import imageio_ffmpeg

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
OUT_DIR = Path(__file__).resolve().parent.parent / "deploy" / "server" / "public" / "xiu" / "audio"
TMP_DIR = Path(__file__).resolve().parent.parent / ".tmp" / "xiu-tts"

VOICES = {
    "m": {"voice": "zh-CN-YunjianNeural", "rate": "+18%", "pitch": "+2Hz"},
    "f": {"voice": "zh-CN-XiaoyiNeural", "rate": "+16%", "pitch": "+4Hz"},
}

LINES = {
    "fireball": "火弹术！",
    "heal": "回春术！",
    "ice": "玄冰锥！",
    "guard": "金刚护体！",
    "spike": "戊土锥！",
    "vine": "缚灵藤！",
    "palm": "掌心雷！",
    "shield": "玄水罩！",
    "sword": "御剑术！",
    "zhen": "布阵！",
    "split": "剑分三光！",
    "tianjian": "天剑坠！",
    "bengshan": "崩山！",
    "jianxuan": "剑旋！",
    "zhongquan": "重拳！",
    # 三期流派：丹修 / 符修
    "dan": "丹火回元！",
    "dan_kb": "赤焰狂体！",
    "dan_hx": "玄甲护心！",
    "fu": "天雷火符！",
    "fu_jd": "金刚护身！",
    "fu_zy": "镇妖定身！",
    # 元婴新法术与四期自创仙术 / 新兵器
    "zhenhuo": "三昧真火！",
    "yishan": "移山术！",
    "yinlei": "引雷诀！",
    "fatian": "法天象地！",
    "custom": "道统仙术！",
    "dao": "断山斩！",
    "gun": "横扫千军！",
}


async def synth_one(gender: str, key: str, text: str):
    cfg = VOICES[gender]
    raw_mp3 = TMP_DIR / f"raw_{gender}_{key}.mp3"
    out_mp3 = OUT_DIR / f"vox_{gender}_{key}.mp3"
    if out_mp3.exists() and out_mp3.stat().st_size > 1000 and "--force" not in sys.argv:
        return out_mp3.name, out_mp3.stat().st_size

    comm = edge_tts.Communicate(
        text,
        voice=cfg["voice"],
        rate=cfg["rate"],
        pitch=cfg["pitch"],
    )
    await comm.save(str(raw_mp3))

    # 裁剪前后静音 + 轻微仙侠空间感（极短回声）+ 统一响度 + 22050Hz 单声道 64k 轻量 MP3
    af = (
        "silenceremove=start_periods=1:start_threshold=-40dB:start_silence=0.02,"
        "areverse,silenceremove=start_periods=1:start_threshold=-40dB:start_silence=0.03,areverse,"
        "highpass=f=120,"
        "aecho=0.85:0.75:45:0.18,"
        "loudnorm=I=-15:TP=-1.5:LRA=8"
    )
    cmd = [
        FFMPEG, "-y", "-v", "error",
        "-i", str(raw_mp3),
        "-af", af,
        "-ac", "1", "-ar", "22050", "-b:a", "64k",
        str(out_mp3),
    ]
    subprocess.run(cmd, check=True)
    return out_mp3.name, out_mp3.stat().st_size


async def main():
    TMP_DIR.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    tasks = []
    for g in ("m", "f"):
        for k, txt in LINES.items():
            tasks.append(synth_one(g, k, txt))
    results = await asyncio.gather(*tasks)
    total = sum(sz for _, sz in results)
    print(f"Generated {len(results)} TTS voice clips ({total/1024:.1f} KB total) in {OUT_DIR}")


if __name__ == "__main__":
    asyncio.run(main())
