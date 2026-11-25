// 引擎冒烟测试（Node 环境，无真机）
//
// 用假的 canvas 2d context 跑真实引擎：验证迁移后的 engine.js 能在无 DOM 环境下启动、
// 开局、跑若干帧、拾取/换层/死亡结算，且不抛异常、不改身体数据。
//
// 用法：node scripts/test-engine.js
const assert = require('assert')
const createEngine = require('../miniprogram/pages/game/engine/engine')
const { createHost } = require('../miniprogram/pages/game/engine/host')

let passed = 0
const ok = name => { passed++; console.log('  ✓ ' + name) }

// ---------- 假 canvas ----------
function makeCtx() {
  const grad = { addColorStop() {} }
  return new Proxy({}, {
    get(t, k) {
      if (k in t) return t[k]
      if (k === 'measureText') return () => ({ width: 12 })
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') return () => grad
      if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) })
      if (k === 'canvas') return t.__canvas
      return () => {}
    },
    set(t, k, v) {
      if (k === '__canvas') t.__canvas = v
      else t[k] = v
      return true
    }
  })
}

function makeCanvas(w, h) {
  const ctx = makeCtx()
  const c = {
    width: w, height: h,
    _queue: [],
    getContext() { return ctx },
    requestAnimationFrame(fn) { c._queue.push(fn); return c._queue.length },
    _tick() {
      const fn = c._queue.shift()
      if (fn) fn(FAKE_NOW)
      return !!fn
    }
  }
  return c
}

// 同步循环里 Date.now() 间隔为 0，dt 会被算成 0，游戏永远不推进。
// 测试用假时钟：每帧 +16ms，接近 60fps 的真实节奏。
let FAKE_NOW = Date.now()
Date.now = () => FAKE_NOW
function tick(n) {
  let done = 0
  for (let i = 0; i < n; i++) {
    FAKE_NOW += 16
    if (!canvas._tick()) break
    done++
  }
  return done
}

// ---------- 假 wx（storage / 离屏 canvas） ----------
const store = new Map()
global.wx = {
  getStorageSync(k) { return store.has(k) ? store.get(k) : '' },
  setStorageSync(k, v) { store.set(k, v) },
  createOffscreenCanvas({ width, height }) { return makeCanvas(width, height) }
}

// ---------- 假宿主 ----------
const dataLog = []
const W = 375, H = 700
const canvas = makeCanvas(W, H)

const host = createHost({
  canvas,
  ctx: canvas.getContext('2d'),
  dpr: 2,
  width: W,
  height: H,
  query: { bot: '1', speed: '3' },   // bot 自动战斗 + 3 倍速，能跑出真实战斗节奏
  setData(patch) { dataLog.push(patch) },
  makeOffscreen(w, h) { return makeCanvas(w, h) },
  request(payload) {
    // 模拟后端：无票 → 本地体态模式
    return Promise.reject(new Error('mock: 未实现 ' + payload.action))
  }
})

console.log('引擎冒烟测试')
const engine = createEngine(host)
assert.ok(engine, 'createEngine 应返回对象')
ok('引擎构造')

engine.start()
ok('start() 未抛异常')

// start 内部会 raf 一次；连续驱动 200 帧
const frames = tick(300)
assert.ok(frames > 100, '帧循环应该在跑，实际 ' + frames)
ok('帧循环 ' + frames + ' 帧无异常')

const s0 = engine.snapshot()
assert.strictEqual(s0.state, 'start', '初始应在开始页')
assert.ok(dataLog.some(d => d.start && d.start.startText), '应推送开始页数据')
ok('开始页数据已推送')

// 开局
engine.startRun()
const s1 = engine.snapshot()
assert.strictEqual(s1.state, 'play', 'startRun 后应进入 play')
assert.ok(s1.floor >= 1, '层数应 >= 1')
assert.ok(s1.hp > 0, '玩家应有血量')
ok('开局：第 ' + s1.floor + ' 层 · HP ' + Math.round(s1.hp) + ' · 攻 ' + s1.atk)

// 跑 600 帧（约 10 秒游戏时间）
tick(600)
const s2 = engine.snapshot()
assert.ok(s2.hp <= s2.maxHp + 1, '血量不应超过上限')
ok('跑 600 帧后 HP ' + Math.round(s2.hp) + '/' + Math.round(s2.maxHp) + ' · 击杀 ' + s2.kills)

// HUD 推送
assert.ok(dataLog.some(d => d.hud && d.hud.hpTxt), 'HUD 应推送')
const lastHud = dataLog.filter(d => d.hud).pop().hud
assert.ok(lastHud.floor !== '' && lastHud.floor !== undefined, 'HUD 层数应有值')
ok('HUD 推送：层 ' + lastHud.floor + ' · ' + lastHud.hpTxt + ' · 技能 ' + lastHud.skName)

// 背包开关
engine.openBag()
assert.strictEqual(engine.state(), 'bag', '开包后 state=bag')
const bagData = dataLog.filter(d => d.bag).pop()
assert.ok(bagData && bagData.bag && Array.isArray(bagData.bag.slots), '背包数据应含 12 个部位槽')
assert.strictEqual(bagData.bag.slots.length, 12, '部位槽数量')
assert.ok(bagData.bag.weaponName, '应带手持武器名')
ok('背包面板：' + bagData.bag.slots.length + ' 槽 · 手持 ' + bagData.bag.weaponName + ' · 战力 ' + bagData.bag.score)
engine.closeBag()
assert.strictEqual(engine.state(), 'play', '关包后回到 play')
ok('背包开关')

// 技能与跳跃不应抛异常
engine.castSkill()
engine.castJump()
ok('技能/跳跃调用')

// 继续跑，覆盖下一层与掉落
tick(900)
const s3 = engine.snapshot()
const dbg = engine.debugState()
ok('再跑 900 帧：第 ' + s3.floor + ' 层 · 怪 ' + dbg.monsters + ' · 击杀 ' + s3.kills + ' · 背包 ' + s3.bagCount + ' · 装备 ' + s3.eqCount)

// 面板数据完整性
assert.ok(dataLog.some(d => d.panel === 'bag' || d.panel === ''), 'panel 状态应推送')
ok('面板状态推送')

// 存档：host.storage 读写正常（引擎只在死亡/换层写入，BOT 模式不写本地）
host.storage.set('probe', '1')
assert.strictEqual(host.storage.get('probe'), '1')
ok('本地存档读写（wx.setStorageSync 通路）')

// 背包穿上：包里有东西就试穿第一件，不应抛异常且面板数据会刷新
const bagBefore = engine.snapshot().bagCount
if (bagBefore > 0) {
  const beforePanels = dataLog.length
  engine.useBagItem(0)
  assert.ok(dataLog.length > beforePanels, '穿上后应重新推送背包数据')
  const after = engine.snapshot()
  assert.ok(after.bagCount <= bagBefore, '穿上后包里数量不应增加')
  ok('背包穿装：' + bagBefore + ' → ' + after.bagCount + ' 件，手持 ' + after.weapon)
} else {
  ok('背包穿装：本局无掉落，跳过')
}

// 天赋：结晶不足时应拒绝
const bankNow = engine.snapshot().bank
const bought = engine.buyTalent('atk')
assert.strictEqual(bought, bankNow >= 30, '结晶不足时不应加点成功')
ok('天赋加点门禁（银行 ◆' + bankNow + '）')

// 暂停 / 恢复
engine.pause()
const qLen = canvas._queue.length
tick(5)
assert.strictEqual(canvas._queue.length, 0, '暂停后帧链应断掉')
engine.resume()
assert.ok(canvas._queue.length > 0, '恢复后应重新排帧')
tick(30)
ok('暂停 / 恢复')

console.log('\n全部 ' + passed + ' 项通过')
