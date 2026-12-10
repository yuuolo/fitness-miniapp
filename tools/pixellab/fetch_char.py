#!/usr/bin/env python3
"""
把 PixelLab 上一个角色状态的站姿和动作帧下载成 build-char.py 要的源目录结构。

用法：python fetch_char.py <character_id> <目标目录，如 src/bodies/m/0>
只取 5 个方向（南、东南、东、东北、北）；动作按模板名换成 fighter.js 的动作名。
"""
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pl import call  # noqa: E402
from sprite import dl  # noqa: E402

# PixelLab 动作名（模板 id 或我们起的 animation_name）→ 游戏里的动作名
NAMES = {
    'fight-stance-idle-8-frames': 'idle', 'running-6-frames': 'run', 'lead-jab': 'jab', 'cross-punch': 'cross',
    'surprise-uppercut': 'upper', 'fireball': 'cast', 'taking-punch': 'hurt', 'falling-back-death': 'die',
    'breathing-idle': 'breathe',
    # skeleton-v3 自定义动作直接用游戏动作名命名
    'cast': 'cast', 'charge': 'charge', 'release': 'release', 'die': 'die', 'slash': 'slash', 'stab': 'stab', 'rising': 'rising',
    # 女修长裙：跑 / 直拳 / 上勾拳的模板会把裙子画成裤腿，改用 skeleton-v3 自定义（同名覆盖模板）
    'run': 'run', 'cross': 'cross', 'upper': 'upper',
    # 洞府打坐（只做了朝南）
    'meditate': 'meditate', 'meditate2': 'meditate2'
}
DIRS = ['south', 'south-east', 'east', 'north-east', 'north']


def main(cid, dest):
    txt = call('get_character', {'character_id': cid})
    jobs = []
    for d in DIRS:
        u = re.search(r'^  ' + re.escape(d) + r': (\S+)', txt, re.M).group(1)
        jobs.append((u, os.path.join(dest, 'rot', d + '.png')))
    # 直接用游戏动作名命名的（skeleton-v3 等自定义动作）优先于同名的模板动作
    custom = set(re.findall(r'^  (\S+) — ', txt, re.M)) & set(NAMES.values())
    cur = None
    for line in txt.splitlines():
        m = re.match(r'^  (\S+) — ', line)
        if m:
            nm = m.group(1)
            cur = nm if nm in custom else (NAMES.get(nm) if NAMES.get(nm) not in custom else None)
            continue
        m = re.match(r'^    (\S+): (\S+) \(i=0\.\.(\d+)\)', line)
        if m and cur and m.group(1) in DIRS:
            for i in range(int(m.group(3)) + 1):
                jobs.append((m.group(2).replace('{i}', str(i)), os.path.join(dest, 'anim', cur, '%s_%d.png' % (m.group(1), i))))
    with ThreadPoolExecutor(8) as ex:
        list(ex.map(lambda j: dl(*j), jobs))
    print('downloaded', len(jobs), 'files')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
