#!/usr/bin/env python3
"""
调 PixelLab MCP 工具的最小客户端（只依赖标准库）。

用法：python pl.py <工具名> '<JSON 参数>'      —— 打印工具返回的文本
密钥：环境变量 PIXELLAB_API_KEY，或用户目录下的 .pixellab_key 文件（都不要写进仓库）。
工具说明：python pl.py search_help '{"tool":"animate_character"}'（免费）；文档 https://api.pixellab.ai/mcp/docs
"""
import json
import os
import sys
import urllib.request


def call(tool, args=None, timeout=600):
    key = os.environ.get('PIXELLAB_API_KEY', '').strip()
    if not key:
        # 也可以放在用户目录的 .pixellab_key 文件里（一行，只有密钥本身；不要放进仓库）
        kf = os.path.join(os.path.expanduser('~'), '.pixellab_key')
        if os.path.exists(kf):
            key = open(kf, encoding='utf-8').read().strip()
    if not key:
        sys.exit('缺少 PixelLab 密钥：设环境变量 PIXELLAB_API_KEY，或在用户目录放 .pixellab_key 文件')
    body = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'tools/call',
                       'params': {'name': tool, 'arguments': args or {}}}).encode()
    req = urllib.request.Request('https://api.pixellab.ai/mcp', data=body, headers={
        'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream'})
    raw = urllib.request.urlopen(req, timeout=timeout).read().decode('utf-8')
    out = []
    for line in raw.splitlines():
        if not line.startswith('data: '):
            continue
        d = json.loads(line[6:])
        if 'error' in d:
            out.append('ERROR ' + json.dumps(d['error'], ensure_ascii=False))
            continue
        for c in d['result'].get('content', []):
            out.append(c['text'] if c.get('type') == 'text' else '[' + str(c.get('type')) + ']')
    return '\n'.join(out)


if __name__ == '__main__':
    print(call(sys.argv[1], json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}))
