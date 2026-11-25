// 一次性工具：把 docs/rogue-sprites-lib.js 转成小程序可 require 的模块
// 用法：node scripts/build-sprites-module.js
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const src = fs.readFileSync(path.join(root, 'docs', 'rogue-sprites-lib.js'), 'utf8')
const lines = src.split('\n')

// 1-4 行：头注释 + clamp01；5-18 行：demo 画廊用的 makeCell（依赖 document，游戏不用）
const head = lines.slice(0, 4)
const body = lines.slice(18)
let text = head.concat(body).join('\n')

// 去掉文件头注释与 'use strict'（CommonJS 里由模块自身作用域兜底）
text = text.replace(/^\/\/.*\n/, '').replace(/^'use strict'\s*\n/, '')

const names = [...text.matchAll(/^function ([A-Za-z0-9_]+) *\(/gm)].map(m => m[1])
const uniq = [...new Set(names)]

const header = [
  '// 炼体者 · 程序化素材库（小程序版）',
  '// 由 scripts/build-sprites-module.js 从 docs/rogue-sprites-lib.js 生成，不要手改。',
  '// 仅去掉 HTML demo 画廊用的 makeCell（依赖 document），绘制函数签名与 H5 完全一致：',
  '//   fn(ctx, cx, cy, size, t, opts)',
  ''
].join('\n')

const footer = '\n\nmodule.exports = {\n  ' + uniq.join(', ') + ',\n  clamp01\n}\n'

fs.mkdirSync(path.join(root, 'miniprogram', 'pages', 'game', 'engine'), { recursive: true })
fs.writeFileSync(path.join(root, 'miniprogram', 'pages', 'game', 'engine', 'sprites.js'), header + text + footer)
console.log('已生成 sprites.js，导出函数', uniq.length, '个')
console.log(uniq.join(' '))
