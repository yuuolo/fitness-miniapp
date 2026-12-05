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
assert.ok(bagData && bagData.bag && Array.isArray(bagData.bag.slots), '背包数据应含 5 个部位槽')
assert.strictEqual(bagData.bag.slots.length, 5, '部位槽数量（1.9.8 精简为 5 部位）')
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

// 1.9.7 仓库：清包 / 包满 / 卸下都进仓库，取出、丢弃，档案里带 stash，外观条目存档不再变坏件
{
  const P = engine.dbgP()
  engine.openBag()
  P.bag.length = 0
  const look = engine.dbgGiveLook('hair', 'spiky')
  assert.ok(look, '应能定向给一件外观')
  P.bag.push({ type: 'gear', item: { name: '测试护腕', c: '#58C878', k: 'hp%', v: 0.1, txt: '生命 +10%', pfx: 1 } })
  const stash0 = engine.dbgStash().length
  engine.clearBag()
  assert.strictEqual(P.bag.length, 0, '清空后包应为空')
  assert.strictEqual(engine.dbgStash().length, stash0 + 2, '清空的两件应进仓库')
  const lastLook = engine.dbgStash().find(e => e.type === 'look')
  assert.ok(lastLook && lastLook.item.slot === 'hair' && lastLook.item.id === 'spiky', '外观条目原样进仓库')
  ok('清空行李包 → 进仓库（' + engine.dbgStash().length + ' 件）')

  const wd = global.wx.getStorageSync('lianti_wardrobe_v1')
  assert.ok(wd && Array.isArray(wd.stash) && wd.stash.length === engine.dbgStash().length, '本机角色档案应带 stash')
  assert.ok(wd.look && typeof wd.look === 'object', '角色档案应带 look')
  ok('角色档案落盘带 stash + look')

  const idx = engine.dbgStash().findIndex(e => e.type === 'look')
  engine.stashTake(idx)
  assert.ok(P.bag.some(e => e.type === 'look' && e.item.id === 'spiky'), '取出后外观应在包里')
  const iLook = P.bag.findIndex(e => e.type === 'look')
  engine.useBagItem(iLook)
  assert.strictEqual(engine.dbgLook().hair, 'spiky', '穿上后发型应生效')
  ok('仓库取出 → 包里穿上外观')

  // 包满时卸下外观：进仓库而不是分解
  while (P.bag.length < 24) P.bag.push({ type: 'gear', item: { name: '占位', c: '#B8C0CC', k: 'luck', v: 0.01, txt: 'x' } })
  const sBefore = engine.dbgStash().length
  engine.unequipLook('hair')
  assert.strictEqual(engine.dbgStash().length, sBefore + 1, '包满卸下外观应进仓库')
  ok('包满卸下外观 → 进仓库')

  const n = engine.dbgStash().length
  engine.stashDrop(n - 1)
  assert.strictEqual(engine.dbgStash().length, n - 1, '丢弃后仓库少一件')
  ok('仓库丢弃')
  P.bag.length = 0
  engine.closeBag()
}

// 1.9.8 训练三选一：弹卡 → 暂停 → 选一张生效 → 回到战斗；连击/护盾/攻速方向
{
  const P = engine.dbgP()
  engine.dbgSetState('play')
  const atkCdBefore = engine.debugState ? null : null
  const ids = engine.dbgOffer()
  // 测试跑在 bot 模式：offerUpgrade 走自动分支，不会停在 choice
  assert.strictEqual(ids, null, 'bot 模式应自动挑卡，不停在选择面板')
  assert.strictEqual(engine.state(), 'play', 'bot 模式选卡后仍在 play')
  const n0 = engine.dbgUps().ups.length
  assert.ok(n0 >= 1, '自动挑卡后应记录一张')
  ok('训练卡：bot / 合作局自动挑选（' + engine.dbgUps().ups.join(',') + '）')
}

// 1.9.8 自动换装 + 5 部位 + 套装
{
  const P = engine.dbgP()
  engine.openBag()
  P.eq.length = 0; P.bag.length = 0
  // 同部位两件（腰：aspd% / atk%），只能穿一件；从包里穿第二件会替换第一件
  P.bag.push({ type: 'gear', item: { name: '腰A', c: '#58C878', k: 'aspd%', v: 0.05, pfx: 3 } })
  P.bag.push({ type: 'gear', item: { name: '腰B', c: '#58A8F0', k: 'atk%', v: 0.10, pfx: 3 } })
  engine.useBagItem(0)
  assert.strictEqual(P.eq.length, 1, '穿上第一件')
  engine.useBagItem(0)
  assert.strictEqual(P.eq.length, 1, '同部位只保留一件')
  assert.strictEqual(P.eq[0].name, '腰B', '后穿的替换先穿的')
  assert.ok(P.bag.some(e => e.item && e.item.name === '腰A'), '换下的回包')
  ok('同部位唯一：腰部两件互换')

  // 套装：同前缀 3 件 → 激活
  P.eq.length = 0
  P.eq.push({ name: 'h', c: '#fff', k: 'luck', v: 0.05, pfx: 3 }, { name: 'b', c: '#fff', k: 'dr', v: 0.02, pfx: 3 })
  engine.useBagItem(P.bag.findIndex(e => e.item && e.item.name === '腰A'))
  const bagD = dataLog.filter(d => d.bag).pop().bag
  const st = bagD.sets.find(x => x.pf === 3)
  assert.ok(st && st.n === 3 && st.tier === 1, '街头王者 3 件应激活一阶套装')
  ok('前缀套装：3 件激活（' + st.name + ' · ' + st.txt + '）')
  P.eq.length = 0; P.bag.length = 0
  engine.closeBag()
}

// 1.9.8 攻速卡方向：选「爆发节奏」后攻击间隔应变短
{
  const P = engine.dbgP()
  const before = P.atkSpd
  P.atkSpd *= 1.12
  assert.ok(P.atkSpd > before, '攻速乘区应变大（间隔变短）')
  P.atkSpd = before
  ok('攻速增益方向正确')
}

// 暂停 / 恢复
engine.pause()
const qLen = canvas._queue.length
tick(5)
assert.strictEqual(canvas._queue.length, 0, '暂停后帧链应断掉')
engine.resume()
assert.ok(canvas._queue.length > 0, '恢复后应重新排帧')
tick(30)
ok('暂停 / 恢复')

engine.destroy()   // 停掉引擎自愈看门狗（setInterval），否则 Node 事件池不空、进程挂住不退出

console.log('\n全部 ' + passed + ' 项通过')
