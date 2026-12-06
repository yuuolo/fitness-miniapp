#!/usr/bin/env python3
"""
给角色每一帧估骨骼，记下右手（拿兵器的手）的手腕、手肘位置和前后层次，供兵器贴手用。

用法：python skel_char.py <源目录 src/bodies/m/0> idle,run,slash,...
结果：<源目录>/hand/<动作>.json = {方向: [[腕x, 腕y, 肘x, 肘y, 手在身前 1/0], ...每帧]}（88px 画布的像素坐标）
每帧 estimate_skeleton 0.1 次；已经估过的帧跳过。
"""
import base64
import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pl import call  # noqa: E402

DIRS = ['south', 'south-east', 'east', 'north-east', 'north']


def submit(path):
    for _ in range(60):
        r = call('estimate_skeleton', {'image': 'data:image/png;base64,' + base64.b64encode(open(path, 'rb').read()).decode()})
        m = re.search(r'job_id: ([0-9a-f-]{36})', r)
        if m:
            return m.group(1)
        time.sleep(5)
    raise RuntimeError('submit failed: ' + r[:200])


def read(jid, size=88):
    for _ in range(120):
        r = call('estimate_skeleton', {'job_id': jid})
        m = re.search(r'keypoints: (\[.*\])', r)
        if m:
            k = {p['label']: p for p in json.loads(m.group(1))}
            w, e, n = k['RIGHT ARM'], k['RIGHT ELBOW'], k['NECK']
            return [round(w['x'] * size, 1), round(w['y'] * size, 1), round(e['x'] * size, 1), round(e['y'] * size, 1),
                    1 if w.get('z_index', 0) >= n.get('z_index', 0) else 0]
        if 'failed' in r:
            return None
        time.sleep(3)
    return None


def main(src, anims):
    os.makedirs(os.path.join(src, 'hand'), exist_ok=True)
    for an in anims:
        out = os.path.join(src, 'hand', an + '.json')
        res = json.load(open(out)) if os.path.exists(out) else {}
        todo = []
        for d in DIRS:
            fs = sorted([f for f in os.listdir(os.path.join(src, 'anim', an)) if f.startswith(d + '_')], key=lambda f: int(f.rsplit('_', 1)[1].split('.')[0]))
            res.setdefault(d, [None] * len(fs))
            todo += [(d, i, os.path.join(src, 'anim', an, f)) for i, f in enumerate(fs) if res[d][i] is None]
        # 一次最多 6 个在跑（PixelLab 同时 8 个任务）
        while todo:
            batch, todo = todo[:6], todo[6:]
            jobs = [(d, i, submit(p)) for d, i, p in batch]
            for d, i, j in jobs:
                res[d][i] = read(j)
            json.dump(res, open(out, 'w'))
        print(an, 'done', sum(1 for d in DIRS for x in res[d] if x), 'frames')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2].split(','))
