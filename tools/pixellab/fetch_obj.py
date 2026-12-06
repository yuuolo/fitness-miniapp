#!/usr/bin/env python3
"""
把 PixelLab 上一个单方向物件（怪物）的动作帧下载下来：<目标目录>/<动作名>/<帧号>.png，外加 base.png（原图）。

用法：python fetch_obj.py <object_id> <目标目录，如 src/fox>
动作名：ZIP 里的目录是动作描述的缩写，取第一个词 —— 所以 animate_object 的描述要以动作名开头（"idle: …"、"attack: …"）。
"""
import io
import os
import re
import sys
import urllib.request
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pl import call  # noqa: E402


def main(oid, dest):
    txt = call('get_object', {'object_id': oid, 'include_preview': False})
    # 动作组 id → 名字（ZIP 里的目录名可能是名字或组 id，两种都认）
    names = {}
    for m in re.finditer(r'^\s+(\S+) — .*?\[group: ([0-9a-f-]{36})\]', txt, re.M):
        names[m.group(2)] = m.group(1)
    req = urllib.request.Request('https://api.pixellab.ai/mcp/objects/%s/download' % oid, headers={'User-Agent': 'curl/8.0'})
    data = urllib.request.urlopen(req, timeout=120).read()
    os.makedirs(dest, exist_ok=True)
    if data[:4] != b'PK\x03\x04':
        open(os.path.join(dest, 'base.png'), 'wb').write(data)
        print('no animations yet')
        return
    z = zipfile.ZipFile(io.BytesIO(data))
    n = 0
    for f in z.namelist():
        if not f.endswith('.png'):
            continue
        parts = f.split('/')
        if parts[0] == 'rotations':
            open(os.path.join(dest, 'base.png'), 'wb').write(z.read(f))
        elif parts[0] == 'animations' and len(parts) >= 4:
            an = names.get(parts[1]) or parts[1].split('_')[0]
            idx = int(re.search(r'(\d+)', parts[-1]).group(1))
            os.makedirs(os.path.join(dest, an), exist_ok=True)
            open(os.path.join(dest, an, '%03d.png' % idx), 'wb').write(z.read(f))
            n += 1
    print('downloaded', n, 'frames:', sorted(os.listdir(dest)))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
