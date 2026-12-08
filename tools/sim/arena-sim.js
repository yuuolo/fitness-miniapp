// 炼体宗 · 战斗平衡模拟：用引擎自带的自动驾驶（bot）在 node 里把渡劫 / 秘境 / 斗法各打若干局，看胜率、用时、剩血
//
// 用法：node tools/sim/arena-sim.js [trib|mj|duel|all] [局数]
// 画布是个什么都不画的假 ctx；数值和服务端下发的保持一致（改了 lib/xiu.js 的配置要同步这里）。
'use strict'
const path = require('path')
const { createArena } = require(path.join(__dirname, '../../miniprogram/pages/trib/arena.js'))

const noop = () => {}
const grad = () => ({ addColorStop: noop })
const ctx = new Proxy({ createRadialGradient: grad, createLinearGradient: grad }, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => { t[k] = v; return true } })

function play (params, maxSec) {
  let cb = null
  let res = null
  const canvas = { requestAnimationFrame: f => { cb = f; return 1 }, cancelAnimationFrame: noop }
  // SWORD=1：带剑打（假纸娃娃包，只为让御剑生效）
  let rigs
  if (process.env.SWORD && params.player) {
    params.player.weapon = { type: 'sword', q: 0 }
    rigs = { player: { body: { height: 60, cell: [1, 1], pivot: [0, 0] }, anims: {}, weapon: { img: {}, w: 10, h: 40, grip: [5, 35] } } }
  }
  // SCHOOL=jian|zhen：玩家的流派（阵修按 ZMAX 个阵眼，默认 2）；OPP_SCHOOL 同理给斗法分身（分身剑修要 OPP_SWORD=1）
  if (process.env.SCHOOL && params.player) Object.assign(params.player, { school: process.env.SCHOOL, zhenMax: Number(process.env.ZMAX || 2), jianyi: !!process.env.JIANYI })
  if (process.env.OPP_SCHOOL && params.opp) {
    Object.assign(params.opp, { school: process.env.OPP_SCHOOL, zhenMax: Number(process.env.ZMAX || 2) })
    if (process.env.OPP_SWORD) params.opp.weapon = { type: 'sword', q: 0 }
  }
  const a = createArena({ canvas, ctx, dpr: 2, width: 375, height: 700, params, images: {}, rigs, onHud: noop, onEnd: r => { res = r } })
  a.setBot(true)
  a.start()
  let ts = 0
  for (let i = 0; i < 60 * (maxSec || 600) && !a.isEnded(); i++) { ts += 1000 / 60; if (cb) cb(ts) }
  const d = a.debug()
  return { win: d.phase === 'win', t: Math.round(d.total), hp: Math.round(d.hp * 100 / d.maxHp), phase: d.phase, wave: d.wave, boss: d.boss, by: d.stats.by, splits: d.stats.splits || 0, zhen: d.stats.zhen || 0, res }
}
const L = (...k) => k.map(x => ({ key: x, lv: 1 }))
function summary (label, rs) {
  const w = rs.filter(r => r.win)
  const avg = f => w.length ? Math.round(w.reduce((s, r) => s + f(r), 0) / w.length) : '-'
  const lose = rs.filter(r => !r.win).map(r => r.phase + (r.boss ? ' boss' + Math.round(r.boss.hp * 100 / r.boss.maxHp) + '%' : '') + ' t' + r.t)
  // 受伤来源（所有局合计，按伤害排序前 5）
  const by = {}
  rs.forEach(r => Object.keys(r.by || {}).forEach(k => { by[k] = (by[k] || 0) + r.by[k] }))
  const top = Object.keys(by).sort((a, b) => by[b] - by[a]).slice(0, 5).map(k => k + ' ' + Math.round(by[k] / rs.length))
  console.log(label.padEnd(26), '胜', w.length + '/' + rs.length, '用时', avg(r => r.t) + 's', '剩血', avg(r => r.hp) + '%', lose.length ? '败: ' + lose.join(', ') : '')
  console.log(''.padEnd(26), '平均受伤来源：', top.join(' · '))
  if (process.env.SCHOOL) console.log(''.padEnd(26), '平均分剑', (rs.reduce((a, r) => a + r.splits, 0) / rs.length).toFixed(1), '次 · 布阵', (rs.reduce((a, r) => a + r.zhen, 0) / rs.length).toFixed(1), '个')
}

// 渡劫：和服务端 TRIBS 一致
function trib (n) {
  const T = {
    2: { name: '三九', strikes: 27, strikeDmg: 0.08, fire: false, shrink: false, boss: 'lanmo', bossName: '懒魔', bossElem: '木', bossHp: 90, bossDmg: 0.06, minions: [3, 4, 5], realm: 1 },
    3: { name: '雷火', strikes: 27, strikeDmg: 0.09, fire: true, shrink: true, boss: 'changgui', bossName: '馋鬼', bossElem: '水', bossHp: 105, bossDmg: 0.07, minions: [4, 5, 6], realm: 2 },
    4: { name: '天魔', strikes: 30, strikeDmg: 0.1, fire: true, shrink: true, boss: 'zuowang', bossName: '坐忘魔君', bossElem: '土', bossHp: 120, bossDmg: 0.08, minions: [5, 6, 7], realm: 3 }
  }
  for (const tier of (process.env.TIERS || '2,3,4').split(',').map(Number)) {
    for (const red of [0, 30]) {
      const t = T[tier]
      const atk = 20 + 5 * t.realm
      const rs = []
      for (let i = 0; i < n; i++) {
        rs.push(play(Object.assign({}, t, {
          waves: 3, bossHp: Math.round(atk * t.bossHp), minionHp: atk * 3, reduction: red,
          art: { bg: '/xiu/trib/bg.png' },
          player: { maxHp: 300 + 60 * t.realm, atk, spells: tier === 2 ? L('fireball', 'heal') : (tier === 4 ? L('fireball', 'heal', 'guard', 'shield') : L('fireball', 'heal', 'guard')) }
        })))
      }
      summary(t.name + (red ? ' 减伤' + red + '%' : ''), rs)
    }
  }
}

// 秘境：和服务端 MIJING 一致
function mijing (n) {
  const C = {
    1: { name: '灵谷', key: 'lingu', elem: '木', terrain: '', boss: 'zhuwang', bossName: '赤鬃猪王', minionKinds: ['fox', 'boar', 'lazy'], hpMul: 1, dmgMul: 1 },
    2: { name: '寒潭', key: 'hantan', elem: '水', terrain: 'ice', boss: 'jiao', bossName: '玄冰蛟', minionKinds: ['centipede', 'glutton', 'lazy'], hpMul: 1.25, dmgMul: 1.15 },
    3: { name: '炎狱', key: 'yanyu', elem: '火', terrain: 'lava', boss: 'chanwang', bossName: '赤焰蟾王', minionKinds: ['firerat', 'glutton', 'lazy'], hpMul: 1.5, dmgMul: 1.3 }
  }
  const cases = [[1, 1, '练气 火弹+回春', L('fireball', 'heal')], [1, 1, '练气 火弹+冰锥', L('fireball', 'ice')],
    [2, 2, '筑基 火弹+回春+金刚', L('fireball', 'heal', 'guard')], [2, 2, '筑基 土锥+缚藤+回春', L('spike', 'vine', 'heal')],
    [3, 3, '金丹 火弹+回春+金刚+玄水', L('fireball', 'heal', 'guard', 'shield')], [3, 3, '金丹 冰锥+回春+掌雷+御剑', L('ice', 'heal', 'palm', 'sword')]]
  const only = process.env.CH ? process.env.CH.split(',').map(Number) : null
  for (const [ch, realm, label, spells] of cases) {
    if (only && !only.includes(ch)) continue
    const c = C[ch]
    const atk = 20 + 5 * realm
    const rs = []
    for (let i = 0; i < n; i++) {
      rs.push(play(Object.assign({ mode: 'mijing', bossElem: c.elem }, c, {
        minionHp: Math.round(atk * 3 * c.hpMul), eliteHp: Math.round(atk * 14 * c.hpMul), bossHp: Math.round(atk * 75 * c.hpMul),
        art: { bg: '/xiu/mj/' + c.key + '_bg.png' }, player: { maxHp: 300 + 60 * realm, atk, spells }
      }), 900))
    }
    summary(c.name + ' ' + label, rs)
  }
}

// 斗法：镜像与五行克制
function duel (n) {
  const EL = { fireball: '火', heal: '木', ice: '水', guard: '金', spike: '土', vine: '木', palm: '木', shield: '水', sword: '金' }
  const main = sp => { const c = {}; sp.forEach(k => { c[EL[k]] = (c[EL[k]] || 0) + 1 }); return Object.keys(c).sort((a, b) => c[b] - c[a])[0] }
  const ZJ = { hp: 420, atk: 30 }
  const cases = [
    ['筑基镜像 火弹回春金刚', { ...ZJ, sp: ['fireball', 'heal', 'guard'] }, { ...ZJ, sp: ['fireball', 'heal', 'guard'] }],
    ['筑基 土锥缚藤回春 vs 火弹回春金刚', { ...ZJ, sp: ['spike', 'vine', 'heal'] }, { ...ZJ, sp: ['fireball', 'heal', 'guard'] }],
    ['越阶 练气寒冰回春 vs 筑基', { hp: 360, atk: 25, sp: ['ice', 'heal'] }, { hp: 410, atk: 29, sp: ['fireball', 'heal', 'guard'] }]
  ]
  for (const [label, me, op] of cases) {
    const rs = []
    for (let i = 0; i < n; i++) {
      rs.push(play({ mode: 'duel', name: 'x', timeLimit: 90, art: { bg: '/xiu/duel/bg.png' },
        player: { maxHp: me.hp * 4, atk: me.atk, spells: L(...me.sp), elem: main(me.sp) },
        opp: { name: '分身', maxHp: op.hp * 4, atk: op.atk, spells: L(...op.sp), elem: main(op.sp) } }, 120))
    }
    summary(label, rs)
  }
}

const what = process.argv[2] || 'all'
const n = Number(process.argv[3]) || 10
if (what === 'trib' || what === 'all') trib(n)
if (what === 'mj' || what === 'all') mijing(n)
if (what === 'duel' || what === 'all') duel(n)
