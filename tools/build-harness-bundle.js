// 一次性工具：把 engine 目录四个模块打包成 docs/harness-bundle.js（浏览器测试壳用）
// 用法：node tools/build-harness-bundle.js
const fs = require('fs')
const path = require('path')
const root = path.join(__dirname, '..')
const dir = path.join(root, 'miniprogram', 'pages', 'game', 'engine')
const wrap = 'var __m={};function __define(n,f){var module={exports:{}};f(module,module.exports,function(p){return __m[p.replace(/^\\.\\/|\\.js$/g,"")]});__m[n]=module.exports}\n'
const def = (n, f) => '__define("' + n + '",function(module,exports,require){\n' + fs.readFileSync(path.join(dir, f), 'utf8') + '\n});\n'
const out = wrap
  + def('sprites', 'sprites.js')
  + def('host', 'host.js')
  + def('icons', 'icons.js')
  + def('coop', 'coop.js')
  + def('engine', 'engine.js')
fs.writeFileSync(path.join(root, 'docs', 'harness-bundle.js'), out)
console.log('harness-bundle.js bytes:', out.length)
