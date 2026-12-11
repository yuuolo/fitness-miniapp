// 炼体宗 · 战斗页（渡劫 / 秘境共用）
// 渡劫（默认）：先看「渡劫条件」，点开始才向服务端领票（xiuTribStart），打完凭票结算（xiuTribFinish）
// 秘境（?mode=mijing&chapter=1）：看章节与今日次数 → 领票（xiuMijingStart）→ 首通剧情 → 5 层（第三层自动触发奇遇）
//   → 结算三星与奖励（xiuMijingFinish）
// 斗法（?mode=duel&target=<pid>）：看对手 → 领票（xiuDuelStart）→ 打分身 → 结算换位与灵石（xiuDuelFinish）
// 奇遇里的一仗（?mode=qiyu&key=<链>）：和斗法同一套打法，对手是 NPC；领参数 xiuQiyuFightStart，结算 xiuQiyuFightFinish，回奇遇页看结果
// 战斗由 arena.js 在 canvas 上跑。中途退出按失败结算。
const api = require('../../utils/api')
const { createHubClient } = require('../../utils/xiu-ws')
const { loadCanvasImage, loadJsonCached, getCachedPath, ensureCachedMedia } = require('../../utils/xiu-assets')
const { createArena, SPELL_DEF, sceneImages } = require('./arena')
const { loadPack, silhouette } = require('./fighter')
const sfxBank = require('./sfxbank')

// ---------- 声音 ----------
// 音效和背景音乐都在服务器 /xiu/audio/（v=2 升级为 PixelLab 音乐/音效 + 人声配音，见 tools/pixellab/build-audio.py）
const AUDIO_V = 5
const SFX_VOL = { pig: 0.85, boss_jiao: 0.9, boss_chan: 0.9, boss_zhanjiang: 0.9, boss_mo: 0.9, sword_split: 0.9, zhen_cast: 0.85, zhen_break: 0.85, charge_fire: 0.75, charge_ice: 0.75, slice: 1, slice_big: 1, punch: 0.8, punch_big: 0.9, whoosh: 0.45, swing: 0.55, hurt: 0.7, coin: 0.55, thunder: 0.85, boom: 0.8, crit: 0.6, thump: 0.85, kill: 0.9, freeze: 0.7 }
// 变体：同一个音效有几个版本，每次随机挑一个（不连着重复）
const SFX_VARIANTS = { punch: ['punch', 'punch_2', 'punch_3'], slice: ['slice', 'slice_2', 'slice_3'], hurt: ['hurt', 'hurt_2', 'hurt_3'], whoosh: ['whoosh', 'whoosh_2'], swing: ['swing', 'swing_2'] }
// 每次播放音高 ±6%、音量 ±10% 随机抖一下（乐音类不抖：回春、胜负、钟声、剑吟、阵法、蓄力）
const SFX_STEADY = { heal: 1, guard: 1, win: 1, lose: 1, coin: 1, shield: 1, sword_split: 1, zhen_cast: 1, zhen_break: 1, charge_fire: 1, charge_ice: 1 }
// 这些声音响时背景音乐让一让（音量压到 duck 倍，hold 秒后 0.6 秒回来）
const SFX_DUCK = { pig: [0.35, 0.5], boss_jiao: [0.35, 0.7], boss_chan: [0.35, 0.7], boss_zhanjiang: [0.35, 0.8], boss_mo: [0.35, 0.8], sword_split: [0.6, 0.35], kill: [0.3, 0.7], boom: [0.6, 0.2], thunder: [0.5, 0.4], thump: [0.6, 0.15] }
// 各首背景音乐的音量
const BGM_VOL = { bgm_hantan: 0.46, bgm_lingu: 0.42 }
// 普攻键上的字：兵器简称（剑 / 刀 / 棍 / 拳套）；空手为「拳」
const WEAPON_ABBR = { sword: '剑', blade: '刀', staff: '棍', fist_w: '拳' }
function atkLabelOf (w) { return (w && WEAPON_ABBR[w.type]) || '拳' }
const BGM_BASE = 0.4
// 同一个音效最短间隔（秒），一圈弹幕同时命中时不会叠成噪音
const SFX_GAP = 0.06
const SFX_KEYS = ['crit', 'thump', 'kill', 'freeze', 'punch_2', 'punch_3', 'slice_2', 'slice_3', 'hurt_2', 'hurt_3', 'whoosh_2', 'swing_2', 'pig', 'boss_jiao', 'boss_chan', 'boss_zhanjiang', 'boss_mo', 'whoosh', 'swing', 'punch', 'punch_big', 'slice', 'slice_big', 'sword_fly', 'sword_split', 'zhen_cast', 'zhen_break', 'charge_fire', 'charge_ice', 'dash', 'fire_cast', 'boom', 'ice_cast', 'shatter',
  'heal', 'guard', 'shield', 'zap', 'spike', 'vine', 'cast', 'thunder', 'hurt', 'poof', 'coin', 'win', 'lose']
// 男女修人声：战斗喝声/受击 + 中文喊招（按当前角色性别按需预加载）
const VOX_SUFFIXES = ['atk1', 'atk2', 'big', 'hurt', 'fireball', 'heal', 'ice', 'guard', 'spike', 'vine', 'palm', 'shield', 'sword', 'zhen', 'split', 'tianjian', 'bengshan', 'jianxuan', 'zhongquan', 'dan', 'dan_kb', 'dan_hx', 'fu', 'fu_jd', 'fu_zy', 'zhenhuo', 'yishan', 'yinlei', 'fatian', 'custom', 'dao', 'gun']
const VOX_GRUNT = { atk: 1, atk1: 1, atk2: 1, big: 1, hurt: 1 }
// 离屏 canvas（做半分辨率影子剪影）；单场限制数量上限防止多场累积耗尽移动端 GPU FBO 显存导致第 4/5 层丢贴图
let offBudget = 0
function resetOffscreenBudget() { offBudget = 0 }
function offscreen(w, h) {
  if (offBudget >= 16) return null
  try {
    const c = wx.createOffscreenCanvas ? wx.createOffscreenCanvas({ type: '2d', width: w, height: h }) : null
    if (c) offBudget++
    return c
  } catch (e) { return null }
}

const SPELL_UI = {
  dash: { label: '遁', name: '缩地成寸' },
  fireball: { label: '火', name: '火弹术' },
  heal: { label: '春', name: '回春术' },
  ice: { label: '冰', name: '玄冰锥' },
  guard: { label: '刚', name: '金刚护体' },
  spike: { label: '岩', name: '戊土锥' },
  vine: { label: '藤', name: '缚灵藤' },
  palm: { label: '雷', name: '掌心雷' },
  shield: { label: '罩', name: '玄水罩' },
  sword: { label: '剑', name: '御剑术' },
  zhenhuo: { label: '焰', name: '三昧真火' },
  yishan: { label: '岳', name: '移山术' },
  yinlei: { label: '霄', name: '引雷诀' },
  fatian: { label: '法', name: '法天象地' },
  zhen: { label: '阵', name: '布阵' },
  dan: { label: '丹', name: '战丹' },
  fu: { label: '符', name: '灵符' },
  custom: { label: '道', name: '道统' }
}
const ELEM_COLOR = { 金: '#ffd66b', 木: '#8fd48a', 水: '#7ec8ff', 火: '#ff9a4d', 土: '#d9a86a' }

function abs(p) {
  if (!p) return ''
  return /^https?:\/\//.test(p) ? p : api.base() + p
}

function isDevelop() {
  try { return wx.getAccountInfoSync().miniProgram.envVersion === 'develop' } catch (e) { return false }
}

// 页面参数不会自动解码（once:xxx 进来是 once%3Axxx）
function decodeKey(k) { try { return decodeURIComponent(String(k || '')) } catch (e) { return String(k || '') } }

Page({
  data: {
    atkLabel: '拳',
    safeTop: 20,
    stage: 'intro',     // intro / loading / fight / result
    info: null,         // xiuMe.trib
    status: null,
    hud: null,
    spellBtns: [],
    chargingKey: '',
    joy: null,          // { x, y, kx, ky } 摇杆位置（px）
    result: null,
    sparPeer: null,
    loadPct: 0,
    loadText: '',
    bootRetry: false,
    err: '',
    mode: 'trib',       // trib / mijing / duel / spar / dummy（木人桩）
    dummyN: 1,          // 木人桩：几个桩（1 / 3）
    story: null,        // { lines, i }
    canAuto: false,     // 自动战斗：只有重刷已通关的秘境可以开
    auto: false,
    // 试炼：不扣次数、不结算，可以临时换兵器和外观；会员只能选基础款（其余显示但灰掉），教练 / 管理员全部可选
    sound: true,        // 声音开关（存本地）
    canPractice: false,
    practiceFull: false,
    pr: { weapon: 'mine', q: 'mine', hair: 'mine', tier: 2 },
    prOpts: {
      // staff: true = 只有教练 / 管理员能选（会员看得到、选不了）；支持剑/刀/长棍/拳套四类兵器
      weapon: [
        { v: 'mine', n: '身上的' }, { v: 'none', n: '空手' },
        { v: 'sword:0', n: '铁剑' }, { v: 'blade:0', n: '铁刀' }, { v: 'staff:0', n: '齐眉棍' }, { v: 'fist_w:0', n: '铁指虎' },
        { v: 'sword:2', n: '青霜剑', staff: true }, { v: 'sword:4', n: '太乙仙剑', staff: true },
        { v: 'blade:2', n: '玄金刀', staff: true }, { v: 'blade:4', n: '赤霄仙刀', staff: true },
        { v: 'staff:2', n: '玄铁棍', staff: true }, { v: 'staff:4', n: '混元金箍棒', staff: true },
        { v: 'fist_w:2', n: '裂石臂拳', staff: true }, { v: 'fist_w:4', n: '霸王龙拳', staff: true }
      ],
      q: [{ v: 'mine', n: '身上的' }, { v: '0', n: '凡' }, { v: '1', n: '灵' }, { v: '2', n: '玄', staff: true }, { v: '3', n: '地', staff: true }, { v: '4', n: '天', staff: true }],
      hair: [{ v: 'mine', n: '身上的' }, { v: 'topknot', n: '黑' }, { v: 'topknot_brown', n: '棕' }, { v: 'topknot_silver', n: '银', staff: true }, { v: 'topknot_navy', n: '藏青', staff: true }],
      tier: [{ v: 2, n: '三九小天劫' }, { v: 3, n: '雷火劫' }, { v: 4, n: '天魔劫' }]
    }
  },

  onLoad(query) {
    this.query = query || {}
    this.MJ = this.query.mode === 'mijing'
    this.QIYU = this.query.mode === 'qiyu'
    this.SPAR = this.query.mode === 'spar'
    this.DUEL = this.query.mode === 'duel' || this.QIYU || this.SPAR
    this.DUMMY = this.query.mode === 'dummy'
    this.qkey = decodeKey(this.query.key)
    this.sparId = decodeKey(this.query.sparId)
    this.chapter = Number(this.query.chapter) || 1
    this.target = String(this.query.target || '')
    this.setData({ mode: this.MJ ? 'mijing' : (this.SPAR ? 'spar' : (this.DUEL ? 'duel' : (this.DUMMY ? 'dummy' : 'trib'))) })
    let top = 20
    try {
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      top = (info.statusBarHeight || 20) + 6
    } catch (e) {}
    this.setData({ safeTop: top })
    this.loadInfo()
  },

  // 开发版演示（?demo=2 三九 / ?demo=3 雷火）：本地造参数，不领票、不结算，只用来看战斗效果
  demoParams(tier) {
    const T = tier === 4
      ? { name: '天魔劫', targetName: '元婴', strikeDmg: 0.1, fire: true, shrink: true, boss: 'zuowang', bossName: '坐忘魔君', bossElem: '土', bossHp: 120, bossDmg: 0.08, minions: [5, 6, 7], bossLine: '坐下吧。懒一点、馋一点、再多坐一会儿……你们这些人，迟早都会坐回来的。' }
      : tier === 3
      ? { name: '雷火劫', targetName: '金丹', strikeDmg: 0.09, fire: true, shrink: true, boss: 'changgui', bossName: '馋鬼', bossElem: '水', bossHp: 105, bossDmg: 0.07, minions: [4, 5, 6], bossLine: '灵果都是我的！你也饿了吧？来一口嘛——' }
      : { name: '三九小天劫', targetName: '筑基', strikeDmg: 0.08, fire: false, shrink: false, boss: 'lanmo', bossName: '懒魔', bossElem: '木', bossHp: 90, bossDmg: 0.06, minions: [3, 4, 5], bossLine: '（打了个哈欠）练什么练，躺下多舒服……你越不动，我越有劲。' }
    const realm = tier - 1
    const atk = 20 + 5 * realm
    const st = this.data.status || {}
    return Object.assign({ id: '', tier, waves: 3, strikes: 27, reduction: 10, talisman: false, taunt: '这周你只练了 1 次，真扛得住天雷？' }, T, {
      bossHp: atk * T.bossHp, minionHp: atk * 3,
      player: { maxHp: 300 + 60 * realm, atk, spells: this.query.spells ? String(this.query.spells).split(',') : (tier >= 3 ? ['fireball', 'heal', 'guard'] : ['fireball', 'heal']), portrait: (st.art && st.art.portrait) || '/xiu/realms/2.png' },
      art: { bg: '/xiu/trib/bg.png', boss: '/xiu/trib/' + T.boss + '.png', minion: '/xiu/trib/minion.png' }
    })
  },

  // 开发版演示的流派（?school=jian|zhen|dan|fu&zmax=2&jianyi=1&oppschool=zhen）
  devSchool(params) {
    const q = this.query
    const set = (p, k) => {
      if (!p || (k !== 'jian' && k !== 'zhen' && k !== 'dan' && k !== 'fu')) return
      p.school = k
      p.zhenMax = k === 'zhen' ? Math.max(1, Math.min(3, Number(q.zmax) || 2)) : 0
      p.danMax = k === 'dan' ? 3 : 0
      p.danEquip = q.dan || 'huichun'
      p.danMasteryPct = k === 'dan' ? 35 : 0
      p.fuMax = k === 'fu' ? 4 : 0
      p.fuEquip = q.fu || 'leihuo'
      p.jianyi = k === 'jian' && !!q.jianyi
      if (k === 'jian' && !p.weapon) {
        p.weapon = { type: 'sword', q: 2 }
        p.look = Object.assign({ body: 'm' }, p.look, { weapon: p.weapon })
      }
    }
    set(params.player, q.school)
    set(params.opp, q.oppschool)
  },

  // 开发版秘境演示（?mode=mijing&chapter=1&demo=1）
  mjDemoParams(n) {
    const realm = n
    const atk = 20 + 5 * realm
    const C = n === 4
      ? { name: '金戈古战场', key: 'jinge', elem: '金', terrain: 'blade', boss: 'zhanjiang', bossName: '战魂将军', minionKinds: ['boar', 'firerat', 'glutton'], hpMul: 1.8, dmgMul: 1.45 }
      : n === 3
      ? { name: '炎狱火山', key: 'yanyu', elem: '火', terrain: 'lava', boss: 'chanwang', bossName: '赤焰蟾王', minionKinds: ['firerat', 'glutton', 'lazy'], hpMul: 1.5, dmgMul: 1.3 }
      : n === 2
      ? { name: '寒潭水府', key: 'hantan', elem: '水', terrain: 'ice', boss: 'jiao', bossName: '玄冰蛟', minionKinds: ['centipede', 'glutton', 'lazy'], hpMul: 1.25, dmgMul: 1.15 }
      : { name: '后山灵谷', key: 'lingu', elem: '木', terrain: '', boss: 'zhuwang', bossName: '赤鬃猪王', minionKinds: ['fox', 'boar', 'lazy'], hpMul: 1, dmgMul: 1 }
    const st = this.data.status || {}
    const minions = {}
    C.minionKinds.forEach(k => { minions[k] = k === 'lazy' ? '/xiu/trib/minion.png' : '/xiu/mj/' + k + '.png' })
    return Object.assign({ id: '', mode: 'mijing', chapter: n, bossElem: C.elem, first: true,
      story: { intro: ['（演示）师父：去秘境里看看。'], clear: ['（演示）通关剧情。'] } }, C, {
      minionHp: Math.round(atk * 2 * C.hpMul), eliteHp: Math.round(atk * 14 * C.hpMul), bossHp: Math.round(atk * 75 * C.hpMul),
      player: { maxHp: 300 + 60 * realm, atk, spells: this.query.spells ? String(this.query.spells).split(',') : ['fireball', 'heal'], portrait: (st.art && st.art.portrait) || '/xiu/realms/2.png' },
      art: { bg: '/xiu/mj/' + C.key + '_bg.png', boss: '/xiu/mj/' + C.boss + '.png', minions }
    })
  },

  // 开发版斗法演示（?mode=duel&demo=1）：和自己同样配置的分身打
  duelDemoParams() {
    const st = this.data.status || {}
    const sp = this.query.spells ? String(this.query.spells).split(',') : ['fireball', 'heal', 'guard']
    const p = { maxHp: 420 * 4, atk: 30, spells: sp.map(k => ({ key: k, lv: 1 })), elem: '火', portrait: (st.art && st.art.portrait) || '/xiu/realms/3.png' }
    return {
      id: '', mode: 'duel', name: '斗法 · 演示分身', timeLimit: 90, crossTier: false, canSwap: true,
      player: Object.assign({ name: '我' }, p),
      opp: Object.assign({}, p, { name: '演示分身', realmName: '筑基初期', spells: ['fireball', 'ice', 'heal'].map(k => ({ key: k, lv: 1 })), elem: '火', portrait: '/xiu/realms/f/3.png' }),
      art: { bg: '/xiu/duel/bg.png' }
    }
  },

  loadDuel() {
    const demo = isDevelop() && this.query.demo
    return api.call('xiuDuel', {}, { silent: true }).then(r => {
      const att = r.attempts || { left: 0, total: 0 }
      this.setData({ canPractice: !!r.canPractice, practiceFull: !!r.practiceFull })
      if (demo) {
        api.call('xiuMe', { lite: true }, { silent: true }).then(m => this.setData({ status: m.status }), () => {})
        this.setData({ info: { duel: true, oppName: '演示分身（演示）', realmName: '筑基初期', elem: '火', myElem: (r.me && r.me.elem) || '火', attempts: att, left: 9, ready: true, crossTier: false, canSwap: true, win: (r.rules || {}).win } })
        return
      }
      const o = (r.opponents || []).find(x => x.pid === this.target)
      if (!o) { this.setData({ err: '这位同门不在你能挑战的范围里了' }); return }
      const BEATS = { 金: '木', 木: '土', 土: '水', 水: '火', 火: '金' }
      const my = r.me && r.me.elem
      this.setData({
        info: {
          duel: true, oppName: o.name, realmName: o.realmName, elem: o.elem, myElem: my || '',
          edge: my && o.elem ? (BEATS[my] === o.elem ? '你的本命五行克它，伤害 +30%' : (BEATS[o.elem] === my ? '它的本命五行克你，换一套法术试试' : '五行不相克')) : '',
          crossTier: o.crossTier, canSwap: o.canSwap, myRank: r.me && r.me.rank, oppRank: o.rank,
          attempts: att, left: att.left, ready: att.left > 0, win: (r.rules || {}).win
        }
      })
    }, err => this.setData({ err: err.message || '读取失败' }))
  },

  // 奇遇：看看要打谁
  loadQiyu() {
    return api.call('xiuQiyu', { key: this.qkey }, { silent: true }).then(r => {
      if (!r.fight) { this.setData({ err: '这一仗已经打完了' }); return }
      this.setData({ info: { duel: true, qiyu: true, oppName: r.fight.foe, realmName: r.fight.title, elem: r.fight.elem, title: r.title, ready: true } })
    }, err => this.setData({ err: err.message || '读取失败' }))
  },

  // 木人桩：只要拜入了宗门（有体测）就能打；practiceFull 决定能不能换高阶兵器
  loadDummy() {
    return api.call('xiuMe', {}, { silent: true }).then(r => {
      if (r.noBody) { this.setData({ err: '无缘仙门：先去做一次体测，再来拜入炼体宗' }); return }
      this.setData({ status: r.status || null, practiceFull: !!r.practiceFull, info: { dummy: true, ready: true } })
    }, err => this.setData({ err: err.message || '读取失败' }))
  },

  // 山门切磋（真人实时切磋 / 巡游分身切磋）：点进即开打，不扣斗法次数、不改排名
  startSpar() {
    this.setData({ stage: 'loading', loadPct: 6, loadText: '正在登台切磋…', bootRetry: false, err: '' })
    return api.call('xiuSparStart', { targetPid: this.target, sparId: this.sparId }, { silent: true }).then(params => {
      if (this._dead) return
      this.ticket = params
      if (params.sparId) this.sparId = params.sparId
      if (params.live && params.opp) {
        this.setData({
          sparPeer: { name: params.opp.name || '同门', myHpPct: 100, oppHpPct: 100, done: false, win: false }
        })
      }
      this.connectSparWs(params)
      return this.boot(params)
    }).catch(err => {
      this.setData({ stage: 'intro', bootRetry: !!this.ticket, err: err.message || '切磋开局失败' })
    })
  },

  connectSparWs(params) {
    this.closeSparWs()
    if (!params || !params.live || !params.wsToken || !params.sparId) return
    const url = api.wsBase() + (params.wsPath || '/ws/xiu') +
      '?token=' + encodeURIComponent(params.wsToken) +
      '&ch=spar&sparId=' + encodeURIComponent(params.sparId)
    this._sparWs = createHubClient(url, {
      onMessage: msg => this.onSparMsg(msg)
    })
  },

  closeSparWs() {
    if (this._sparWs) {
      try { this._sparWs.close() } catch (e) {}
      this._sparWs = null
    }
  },

  onSparMsg(msg) {
    if (!msg || this._dead) return
    const oppName = (this.ticket && this.ticket.opp && this.ticket.opp.name) || '同门'
    const cur = this.data.sparPeer || { name: oppName, myHpPct: 100, oppHpPct: 100, done: false, win: false }
    if (msg.t === 'spar_welcome') {
      const p = msg.peer
      const next = Object.assign({}, cur, { name: msg.peerName || cur.name },
        p ? { myHpPct: p.myHpPct, oppHpPct: p.oppHpPct, done: !!p.done, win: !!p.win } : null)
      this.setData({ sparPeer: next })
    } else if (msg.t === 'spar_peer_hp') {
      const next = {
        name: cur.name,
        myHpPct: msg.myHpPct !== undefined ? msg.myHpPct : cur.myHpPct,
        oppHpPct: msg.oppHpPct !== undefined ? msg.oppHpPct : cur.oppHpPct,
        done: !!msg.done,
        win: !!msg.win
      }
      this.setData({ sparPeer: next })
    }
  },

  loadInfo() {
    if (this.DUMMY) return this.loadDummy()
    if (this.SPAR) return this.startSpar()
    if (this.QIYU) return this.loadQiyu()
    if (this.MJ) return this.loadMijing()
    if (this.DUEL) return this.loadDuel()
    const demo = isDevelop() && Number(this.query.demo)
    return api.call('xiuMe', {}, { silent: true }).then(r => {
      if (r.noBody) { this.setData({ err: '无缘仙门：先去做一次体测，再来拜入炼体宗' }); return }
      this.setData({ canPractice: !!r.canPractice, practiceFull: !!r.practiceFull })
      if (demo) {
        const p = this.demoParams(demo === 4 ? 4 : (demo === 3 ? 3 : 2))
        this.setData({ status: r.status || null })
        this.setData({ info: { tier: p.tier, name: p.name + '（演示）', bossName: p.bossName, targetName: p.targetName, bossElem: p.bossElem, elemHint: '心魔属' + p.bossElem, xpReady: true, hasChance: true, ready: true, fails: 0, reduction: 10, reductionNote: '演示模式：不领票、不结算' } })
        return
      }
      this.setData({ info: r.trib || null, status: r.status || null, err: r.trib ? '' : '现在还不需要渡劫' })
    }, err => this.setData({ err: err.message || '读取失败' }))
  },

  loadMijing() {
    const demo = isDevelop() && this.query.demo
    return api.call('xiuMijing', {}, { silent: true }).then(r => {
      this.setData({ canPractice: !!r.canPractice, practiceFull: !!r.practiceFull })
      const c = (r.chapters || []).find(x => x.n === this.chapter)
      if (!c) { this.setData({ err: '没有这一章' }); return }
      const left = demo ? 9 : r.attempts.left
      this.setData({
        info: {
          mj: true, n: c.n, name: c.name + (demo ? '（演示）' : ''), elem: c.elem, bossName: c.bossName, terrain: c.terrain,
          stars: c.stars, cleared: c.cleared, unlocked: demo || c.unlocked, unlockName: c.unlockName,
          attempts: r.attempts, left, ready: (demo || c.unlocked) && left > 0,
          elemHint: '本章属' + c.elem + '，' + ({ 木: '金', 水: '土', 火: '水', 金: '火', 土: '木' }[c.elem]) + '系法术克制'
        }
      })
      // 演示要用到立绘：顺便拿一下境界
      if (demo) api.call('xiuMe', { lite: true }, { silent: true }).then(m => this.setData({ status: m.status }), () => {})
    }, err => this.setData({ err: err.message || '读取失败' }))
  },

  onHide() {
    if (this.arena) this.arena.pause()
    if (this.bgm) this.bgm.pause()
    sfxBank.suspend()
  },
  onShow() {
    if (this.arena && this.data.stage === 'fight') { this.arena.resume(); sfxBank.resume(); if (this.bgm && this.data.sound) this.bgm.play() }
    // 从法术页改完回来：刷新携带的法术
    if (this.data.stage === 'intro' && this._shownOnce && !this.SPAR) this.loadInfo()
    this._shownOnce = true
  },

  onUnload() {
    this._dead = true
    clearTimeout(this._endWatch)
    clearTimeout(this._resultDelayTimer)
    clearTimeout(this._audioDelayTimer)
    if (this.SPAR && !this.settled && this.ticket && this.ticket.live && this._sparWs && this._sparWs.isOpen()) {
      const h = this.data.hud || {}
      this._sparWs.send({
        t: 'spar_hp',
        sparId: this.sparId,
        myHpPct: Math.round(h.hpPct || 0),
        oppHpPct: Math.round((h.boss && h.boss.pct) || 100),
        done: true,
        win: false,
        ms: 0
      })
    }
    this.closeSparWs()
    // 战斗中途离开：按失败结算（一张票只结算一次）
    if (this.ticket && this.ticket.id && !this.settled && !this.SPAR) {
      this.settled = true
      const hud = this.data.hud || {}
      if (this.MJ) api.call('xiuMijingFinish', { id: this.ticket.id, win: false, ms: 0, floor: hud.floor || 0, loot: hud.loot || 0, chest: !!hud.chest }, { silent: true }).catch(() => {})
      else if (this.QIYU) api.call('xiuQiyuFightFinish', { key: this.qkey, win: false, ms: 0 }, { silent: true }).catch(() => {})
      else if (this.DUEL) api.call('xiuDuelFinish', { id: this.ticket.id, win: false, ms: 0 }, { silent: true }).catch(() => {})
      else api.call('xiuTribFinish', { id: this.ticket.id, win: false, ms: 0 }, { silent: true }).catch(() => {})
    }
    if (this.arena) this.arena.destroy()
    this.arena = null
    this.stopAudio(true)
  },

  // ---------- 声音 ----------
  initAudio(params) {
    if (this._audioReady || this._dead) return
    this._audioReady = true
    let on = true
    try { on = wx.getStorageSync('xiuSound') !== 'off' } catch (e) {}
    this.setData({ sound: on })
    // 跟随手机静音键；和别的应用的声音混着放，不打断
    try { wx.setInnerAudioOption && wx.setInnerAudioOption({ obeyMuteSwitch: true, mixWithOther: true }) } catch (e) {}
    this.sfxAt = {}
    this._voxAt = 0
    const g = (params && params.player && params.player.look && params.player.look.body === 'f') ? 'f' : 'm'
    this._voxG = g
    const wType = (params && params.player && params.player.weapon && params.player.weapon.type) || 'fist'
    const prioSfx = (wType === 'sword' || wType === 'blade' || wType === 'staff')
      ? ['slice', 'slice_2', 'slice_3', 'slice_big', 'swing', 'swing_2', 'hurt', 'hurt_2', 'dash', 'crit', 'kill', 'coin', 'win', 'lose']
      : ['punch', 'punch_2', 'punch_3', 'punch_big', 'whoosh', 'whoosh_2', 'hurt', 'hurt_2', 'dash', 'crit', 'kill', 'coin', 'win', 'lose']
    const prioVox = ['vox_' + g + '_atk1', 'vox_' + g + '_atk2', 'vox_' + g + '_big', 'vox_' + g + '_hurt']
    const seen = {}
    const ordered = []
    prioSfx.concat(prioVox).forEach(k => { seen[k] = 1; ordered.push(k) })
    const voxKeys = VOX_SUFFIXES.map(s => 'vox_' + g + '_' + s)
    SFX_KEYS.concat(voxKeys).forEach(k => { if (!seen[k]) { seen[k] = 1; ordered.push(k) } })
    sfxBank.preload(ordered.map(k => [k, api.base() + '/xiu/audio/' + k + '.mp3?v=' + AUDIO_V]))
    sfxBank.resume()
    // 秘境与渡劫提前后台落盘缓存第 5 层首领战 BGM，避免打到第 5 层切歌时突然拉取 400KB 音频流阻塞渲染
    if (params && params.mode !== 'duel' && params.mode !== 'dummy') {
      ensureCachedMedia(api.base() + '/xiu/audio/bgm_boss.mp3?v=' + AUDIO_V)
      ensureCachedMedia(api.base() + '/xiu/audio/bgm_boss2.mp3?v=' + AUDIO_V)
    }
  },
  playSfx(k) {
    if (k === 'charge_stop') {
      if (this._stopChgSfx) { this._stopChgSfx(); this._stopChgSfx = null }
      return
    }
    if (!this.data.sound || !this._audioReady) return
    if (k === 'charge_fire' || k === 'charge_ice') {
      if (this._stopChgSfx) { this._stopChgSfx(); this._stopChgSfx = null }
      this._stopChgSfx = sfxBank.playStoppable(k, SFX_VOL[k] || 0.75, 1)
      return
    }
    const now = Date.now() / 1000
    // 角色人声通道（vox:<suffix>）：喊招与喝声互斥，避免人声叠话
    if (k && k.indexOf('vox:') === 0) {
      const sub = k.slice(4)
      const isGrunt = !!VOX_GRUNT[sub]
      const minGap = isGrunt ? 0.95 : 0.55
      if (now - (this._voxAt || 0) < minGap) return
      const g = this._voxG || 'm'
      let s = sub
      if (sub === 'atk') {
        s = this._lastAtkVox === 'atk1' ? 'atk2' : 'atk1'
        this._lastAtkVox = s
      }
      if (VOX_SUFFIXES.indexOf(s) < 0) return
      this._voxAt = now
      const key = 'vox_' + g + '_' + s
      if (!isGrunt) this.duckBgm(0.55, 0.55)
      const vol = isGrunt ? (sub === 'big' ? 0.8 : 0.65) : 0.88
      const rate = isGrunt ? 0.96 + Math.random() * 0.08 : 1
      sfxBank.play(key, vol, rate)
      return
    }
    if (SFX_KEYS.indexOf(k) < 0) return
    if (now - (this.sfxAt[k] || 0) < SFX_GAP) return
    this.sfxAt[k] = now
    if (k === 'win' || k === 'lose') this.fadeBgm(0, 0.5)
    else if (SFX_DUCK[k]) this.duckBgm(SFX_DUCK[k][0], SFX_DUCK[k][1])
    // 变体：随机挑一个，不和上一次一样
    let key = k
    const vs = SFX_VARIANTS[k]
    if (vs) {
      this._lastVar = this._lastVar || {}
      let j = Math.floor(Math.random() * vs.length)
      if (vs[j] === this._lastVar[k]) j = (j + 1) % vs.length
      key = this._lastVar[k] = vs[j]
    }
    // 乐音类（回春、胜负、钟声）不抖；其余音量 ±10%、音高 ±6%
    const steady = SFX_STEADY[k]
    const vol = (SFX_VOL[key] || SFX_VOL[k] || 0.7) * (steady ? 1 : 0.9 + Math.random() * 0.2)
    sfxBank.play(key, Math.min(1, vol), steady ? 1 : 0.94 + Math.random() * 0.12)
  },
  // ---- 背景音乐：音量渐变（交叉淡化 / 让一让 / 收尾淡出），一个 50ms 的小定时器统一推进 ----
  bgmVol(name) { return BGM_VOL[name] || BGM_BASE },
  rampTick() {
    if (this._rampTimer) return
    this._rampTimer = setInterval(() => {
      const now = Date.now()
      let busy = false
      for (const r of (this._ramps || [])) {
        if (r.done) continue
        const p = Math.min(1, Math.max(0, (now - r.t0) / r.ms))
        try { r.a.volume = r.v0 + (r.v1 - r.v0) * p } catch (e) {}
        if (p >= 1) { r.done = true; if (r.end) r.end() } else busy = true
      }
      this._ramps = (this._ramps || []).filter(r => !r.done)
      if (!busy && !this._ramps.length) { clearInterval(this._rampTimer); this._rampTimer = null }
    }, 50)
  },
  ramp(a, v1, sec, delay, end) {
    if (!a) return
    this._ramps = (this._ramps || []).filter(r => r.a !== a)
    let v0 = v1
    try { v0 = a.volume } catch (e) {}
    this._ramps.push({ a, v0, v1, t0: Date.now() + (delay || 0) * 1000, ms: Math.max(1, sec * 1000), end })
    this.rampTick()
  },
  duckBgm(level, hold) {
    const a = this.bgm
    if (!a || !this.data.sound) return
    const v = this.bgmVol(this.bgmName)
    try { a.volume = v * level } catch (e) {}
    this.ramp(a, v, 0.6, hold)
  },
  fadeBgm(v1, sec) {
    const a = this.bgm
    if (!a) return
    this.ramp(a, v1, sec, 0, v1 <= 0 ? () => { try { a.pause() } catch (e) {} } : null)
  },
  playBgm(name) {
    if (this._dead) return
    if (this.bgmName === name && this.bgm) { if (this.data.sound) this.bgm.play(); return }
    // 交叉淡化：旧曲 0.9 秒淡出后销毁，新曲从 0 淡入
    const old = this.bgm
    if (old) this.ramp(old, 0, 0.9, 0, () => { try { old.stop(); old.destroy() } catch (e) {} })
    this.bgmName = name
    try {
      const a = wx.createInnerAudioContext()
      const remoteUrl = api.base() + '/xiu/audio/' + name + '.mp3?v=' + AUDIO_V
      const localBgm = getCachedPath(remoteUrl)
      a.src = localBgm || remoteUrl
      if (!localBgm) ensureCachedMedia(remoteUrl)
      a.loop = true
      a.volume = old ? 0 : this.bgmVol(name)
      this.bgm = a
      if (this.data.sound) a.play()
      if (old) this.ramp(a, this.bgmVol(name), 1.0)
    } catch (e) { this.bgm = null }
  },
  stopAudio(destroyAll) {
    if (this._stopChgSfx) { this._stopChgSfx(); this._stopChgSfx = null }
    if (this._rampTimer) { clearInterval(this._rampTimer); this._rampTimer = null }
    ;(this._ramps || []).forEach(r => { if (r.a !== this.bgm) { try { r.a.stop(); r.a.destroy() } catch (e) {} } })
    this._ramps = []
    if (this.bgm) { try { this.bgm.stop(); if (destroyAll) this.bgm.destroy() } catch (e) {} }
    if (destroyAll) {
      this.bgm = null
      this.bgmName = ''
      // 音效库不销毁（下一仗接着用），只挂起
      sfxBank.suspend()
      this._audioReady = false
    }
  },
  toggleSound() {
    const on = !this.data.sound
    this.setData({ sound: on })
    try { wx.setStorageSync('xiuSound', on ? 'on' : 'off') } catch (e) {}
    if (this.bgm) { if (on && this.data.stage === 'fight') this.bgm.play(); else this.bgm.pause() }
  },

  back() {
    const ph = this.data.hud && this.data.hud.phase
    if (this.data.stage === 'fight' && ph !== 'win' && ph !== 'lose' && !this.DUMMY) {
      wx.showModal({
        title: this.MJ ? '离开秘境？' : (this.SPAR ? '结束切磋？' : (this.DUEL ? '认输离开？' : '放弃渡劫？')),
        content: this.QIYU ? '中途离开按输了算，故事会照输了往下走，确定吗？' : (this.SPAR ? '随时可以离开山门切磋，不扣斗法次数也不改名次，确定吗？' : (this.MJ || this.DUEL ? '中途离开按失败结算，这次的次数不退，确定吗？' : '中途离开按渡劫失败处理（不掉修为），确定吗？')),
        confirmText: this.SPAR ? '离开' : '放弃',
        confirmColor: '#E05A4E',
        success: r => { if (r.confirm) wx.navigateBack() }
      })
      return
    }
    wx.navigateBack()
  },

  // ---------- 开始：领票 → 加载图片 → 开打 ----------
  tapStart() {
    const info = this.data.info
    if (!info || !info.ready || this.data.stage !== 'intro') return
    if (this.data.bootRetry && this.ticket) {
      this.retryBoot()
      return
    }
    this.setData({ stage: 'loading', loadPct: 5, loadText: '正在准备战场…', bootRetry: false })
    const demo = isDevelop() && (this.MJ || this.DUEL ? !!this.query.demo : Number(this.query.demo))
    let ticket
    if (this.DUMMY) {
      // 木人桩：兵器可以像试炼一样临时换
      const pr = this.data.pr
      const data = { dummies: this.data.dummyN }
      if (pr.weapon !== 'mine') data.weapon = this.parsePrWeapon(pr.weapon)
      ticket = api.call('xiuDummyStart', data, { silent: true })
    } else if (this.QIYU) ticket = api.call('xiuQiyuFightStart', { key: this.qkey }, { silent: true })
    else if (this.DUEL) ticket = demo ? Promise.resolve(this.duelDemoParams()) : api.call('xiuDuelStart', { target: this.target }, { silent: true })
    else if (this.MJ) ticket = demo ? Promise.resolve(this.mjDemoParams(this.chapter)) : api.call('xiuMijingStart', { chapter: this.chapter }, { silent: true })
    else ticket = demo ? Promise.resolve(this.demoParams(demo === 4 ? 4 : (demo === 3 ? 3 : 2))) : api.call('xiuTribStart', {}, { silent: true })
    ticket.then(params => {
      if (demo) this.devSchool(params)
      this.ticket = params
      // 秘境首通：先讲两三句剧情
      const intro = (params.story && params.story.intro) || []
      if (this.MJ && intro.length && !(isDevelop() && this.query.bot)) {
        this.setData({ stage: 'story', story: { lines: intro, i: 0 } })
        return
      }
      return this.boot(params)
    }).catch(err => {
      this.setData({ stage: 'intro', bootRetry: !!this.ticket })
      wx.showToast({ title: err.message || '开始失败', icon: 'none', duration: 2500 })
    })
  },

  retryBoot() {
    if (!this.ticket) {
      if (this.SPAR) this.startSpar()
      return
    }
    this.setData({ stage: 'loading', loadPct: 8, loadText: '正在重新加载贴图…', bootRetry: false, err: '' })
    this.boot(this.ticket).catch(err => {
      this.setData({ stage: 'intro', bootRetry: true, err: err.message || '贴图加载超时，请点重试' })
      wx.showToast({ title: err.message || '加载失败，请再试一次', icon: 'none', duration: 2500 })
    })
  },

  neededAnimsOf(fighter) {
    const w = (fighter && fighter.weapon && fighter.weapon.type) || 'fist'
    const base = ['idle', 'run', 'cast', 'hurt', 'die']
    let atk = ['jab', 'cross', 'upper']
    if (w === 'sword') atk = ['slash', 'stab', 'rising']
    else if (w === 'blade') atk = ['slash', 'cross', 'rising']
    else if (w === 'staff') atk = ['slash', 'stab', 'upper']
    const sp = ((fighter && fighter.spells) || []).map(x => (typeof x === 'string' ? x : x.key))
    if (sp.indexOf('fireball') >= 0 || sp.indexOf('ice') >= 0) {
      base.push('charge', 'release', 'breathe')
    }
    return base.concat(atk)
  },

  neededFxOf(params) {
    const map = { dash: 1, hit: 1, hit_big: 1, poof: 1 }
    const addFighter = f => {
      if (!f) return
      const sp = (f.spells || []).map(x => (typeof x === 'string' ? x : x.key))
      sp.forEach(k => {
        if (k === 'fireball' || k === 'zhenhuo') { map.fire_fly = 1; map.fire_hit = 1 }
        else if (k === 'ice') { map.ice_fly = 1; map.ice_hit = 1 }
        else if (k === 'heal') map.heal = 1
        else if (k === 'guard') map.guard = 1
        else if (k === 'shield') map.shield = 1
        else if (k === 'spike' || k === 'yishan') map.spike = 1
        else if (k === 'vine') map.vine = 1
        else if (k === 'palm' || k === 'yinlei') { map.zap = 1; map.thunder = 1 }
        else if (k === 'sword') map.slash = 1
      })
      if (f.school === 'dan') map.heal = 1
      if (f.school === 'fu') { map.fire_hit = 1; map.shield = 1; map.thunder = 1 }
      if (f.customArt) { map.fire_hit = 1; map.thunder = 1; map.slash = 1 }
      const wt = f.weapon && f.weapon.type
      if (wt === 'sword' || wt === 'blade' || wt === 'staff') map.slash = 1
    }
    addFighter(params.player)
    addFighter(params.opp)
    // 秘境第 4 层精英「猛扑」用到 spike，各章首领与地形用到 ice_hit / fire_hit / slash / thunder，全部纳入开局预加载
    if (params.mode === 'mijing') {
      map.spike = 1
      if (params.boss === 'jiao' || params.key === 'hantan') { map.ice_fly = 1; map.ice_hit = 1 }
      if (params.boss === 'chanwang' || params.key === 'yanyu' || (params.minionKinds || []).indexOf('firerat') >= 0) { map.fire_fly = 1; map.fire_hit = 1 }
      if (params.boss === 'zhanjiang' || params.key === 'jinge') map.slash = 1
    } else if (params.mode !== 'duel' && params.mode !== 'dummy') {
      map.thunder = 1
      map.spike = 1
      if (params.fire) map.fire_hit = 1
    }
    return map
  },

  // 开局前将全部图片（含第 4 层精英特效、第 5 层首领大图与半分辨率剪影）预先在 GPU 画 1 像素预热显存，
  // 彻底消除移动端 Canvas 2D 在打到第 4/5 层首次 drawImage 时懒解码大纹理造成的卡顿与贴图延迟
  warmGpuTextures(ctx, images, rigs, fx, mon) {
    if (!ctx) return
    try {
      ctx.save()
      ctx.globalAlpha = 0.002
      const touch = img => { if (img) { try { ctx.drawImage(img, 0, 0, 2, 2) } catch (e) {} } }
      Object.keys(images || {}).forEach(k => touch(images[k]))
      Object.keys(fx || {}).forEach(k => touch(fx[k] && fx[k].img))
      Object.keys(mon || {}).forEach(k => {
        const m = mon[k]
        if (m) { touch(m.img); touch(m.sil) }
      })
      ;['player', 'opp'].forEach(rk => {
        const pk = rigs && rigs[rk]
        if (!pk) return
        if (pk.hair) { touch(pk.hair.img); touch(pk.hair.sil) }
        if (pk.weapon) touch(pk.weapon.img)
        Object.keys(pk.anims || {}).forEach(ak => {
          const a = pk.anims[ak]
          if (a) { touch(a.img); touch(a.sil) }
        })
      })
      ctx.restore()
      ctx.clearRect(0, 0, 4, 4)
    } catch (e) {}
  },

  boot(params) {
    // 开发版预览兵器：?weapon=sword&wq=0~4（招式和贴在手上的剑一起换）
    if (isDevelop() && this.query.weapon && params.player) {
      params.player.weapon = { type: String(this.query.weapon), q: Number(this.query.wq) || 0 }
      params.player.look = Object.assign({}, params.player.look, { weapon: params.player.weapon })
    }
    // 普攻键名：空手「拳」，装了兵器换成兵器简称
    this.setData({ atkLabel: atkLabelOf(params.player && params.player.weapon) })
    return new Promise((resolve, reject) => {
      const q = wx.createSelectorQuery()
      q.select('#arena').fields({ node: true, size: true }).exec(res => {
        const r = res && res[0]
        if (!r || !r.node) return reject(new Error('画布初始化失败'))
        const canvas = r.node
        let dpr = 2
        try {
          const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
          dpr = Math.min(2, info.pixelRatio || 2)
        } catch (e) {}
        canvas.width = r.width * dpr
        canvas.height = r.height * dpr
        const ctx = canvas.getContext('2d')
        resetOffscreenBudget()
        this._btnSig = ''
        const art = params.art || {}
        // 开局前把全章必需贴图（含视差层、第 4 层精英与第 5 层首领序列帧）一次性通过限并发缓存队列加载完再进场，战斗全程 0 贴图下载
        const coreWant = {
          bg: abs(art.bg), boss: abs(art.boss), minion: abs(art.minion),
          player: abs(params.player && params.player.portrait)
        }
        if (params.opp && params.opp.portrait) coreWant.opp = abs(params.opp.portrait)
        Object.keys(art.minions || {}).forEach(k => { coreWant['m_' + k] = abs(art.minions[k]) })
        const lay = sceneImages(art.bg)
        Object.keys(lay).forEach(k => { coreWant[k] = abs(lay[k]) })

        let doneSteps = 0
        const fxCount = Object.keys(this.neededFxOf(params)).length
        const animCount = this.neededAnimsOf(params.player).length + (params.opp ? this.neededAnimsOf(params.opp).length : 0) + 2
        const monCount = params.mode === 'duel' ? 0 : ((params.minionKinds ? params.minionKinds.length : 1) + (params.boss ? 2 : 0))
        const totalSteps = Object.keys(coreWant).filter(k => !!coreWant[k]).length + fxCount + animCount + monCount
        this.setData({ loadPct: 8, loadText: '正在准备场景与贴图…', bootRetry: false })
        const tickProgress = label => {
          if (this._dead || this.data.stage !== 'loading') return
          doneSteps++
          const pct = Math.min(98, Math.round((doneSteps / Math.max(1, totalSteps)) * 90) + 8)
          const now = Date.now()
          if (!this._progAt || now - this._progAt > 90 || pct >= 97) {
            this._progAt = now
            this.setData({ loadPct: pct, loadText: label || this.data.loadText })
          }
        }

        const images = {}
        Promise.all([
          this.loadImages(canvas, coreWant, images, 1, () => tickProgress('正在加载场景贴图…')),
          this.loadRigs(canvas, params, () => tickProgress('正在加载角色动作…')),
          this.loadFx(canvas, params, () => tickProgress('正在加载法术光效…')),
          this.loadMon(canvas, params, () => tickProgress('正在加载首领与妖兽…'))
        ]).then(([_, rigs, fx, mon]) => {
          // 加载中途已经退出页面：不再开打（以前会在已关掉的页面上起一个停不下来的战斗循环 + 循环背景音乐）
          if (this._dead) return resolve()
          if (!images.bg && !(rigs && rigs.player) && !images.player) {
            return reject(new Error('网络较慢，贴图未就绪，请点按钮重试'))
          }
          // 全部贴图（含第 5 层首领）开打前先预热上传至 GPU 显存
          this.warmGpuTextures(ctx, images, rigs, fx, mon)
          // 保险：同一页再开一场前，把上一场的循环停掉（不留后台循环）
          if (this.arena) { try { this.arena.destroy() } catch (e) {} this.arena = null }
          const spells = ['dash'].concat(((params.player && params.player.spells) || []).map(x => (typeof x === 'string' ? x : x.key)))
          // 流派专属键：阵修「布阵」/ 丹修「丹」/ 符修「符」
          if (params.player && params.player.school === 'zhen' && params.player.zhenMax > 0) spells.push('zhen')
          if (params.player && params.player.school === 'dan' && params.player.danMax > 0) spells.push('dan')
          if (params.player && params.player.school === 'fu' && params.player.fuMax > 0) spells.push('fu')
          if (params.player && params.player.customArt) spells.push('custom')
          const danLabelMap = { huichun: '回春丹', kuangbao: '狂体丹', huxin: '护心丹' }
          const fuLabelMap = { leihuo: '雷火符', jindun: '金盾符', zhenyao: '镇妖符' }
          const info = this.data.info || {}
          this.setData({
            stage: 'fight',
            canAuto: !!(this.MJ && info.cleared),
            auto: false,
            spellBtns: spells.map((k, i) => {
              const def = SPELL_DEF[k] || {}
              let name = (SPELL_UI[k] || {}).name || k
              let color = ELEM_COLOR[def.elem] || '#5fd3c0'
              let chg = 0
              if (k === 'dan') {
                name = danLabelMap[(params.player && params.player.danEquip) || 'huichun'] || '战丹'
                chg = (params.player && params.player.danMax) || 0
              } else if (k === 'fu') {
                name = fuLabelMap[(params.player && params.player.fuEquip) || 'leihuo'] || '灵符'
                chg = (params.player && params.player.fuMax) || 0
              } else if (k === 'custom' && params.player && params.player.customArt) {
                name = params.player.customArt.name || '道统'
                color = ELEM_COLOR[params.player.customArt.elem] || '#ffd66b'
              }
              return { k, i, label: (SPELL_UI[k] || {}).label || k, name, chg, cd: 0, color }
            })
          })
          this.arena = createArena({
            canvas, ctx, dpr, width: r.width, height: r.height, params, images, rigs, fx, mon, offscreen,
            speedMul: isDevelop() && this.query.fast ? Number(this.query.fast) || 1 : 1,
            onHud: hud => this.onHud(hud),
            onEnd: res2 => this.onEnd(res2),
            onSfx: k => this.playSfx(k),
            onMusic: k => this.playBgm(k)
          })
          if (isDevelop() && this.query.bot) this.arena.setBot(true)
          // 开发版：留一份素材，自动化测试能在别的尺寸的离屏画布上重建战场
          if (isDevelop()) this._devAssets = { params, images, rigs, fx, mon }
          this.arena.start()
          const chapterBgm = { lingu: 'bgm_lingu', hantan: 'bgm_hantan', yanyu: 'bgm_yanyu', jinge: 'bgm_jinge' }[params.key]
          this.playBgm(params.mode === 'duel' ? 'bgm_boss' : (params.mode === 'dummy' ? 'bgm_lingu' : (params.mode === 'mijing' && chapterBgm) || 'bgm_battle'))
          clearTimeout(this._audioDelayTimer)
          this._audioDelayTimer = setTimeout(() => { this.initAudio(params) }, 450)
          resolve()
        }).catch(reject)
      })
    })
  },

  // 图片用 canvas.createImage 加载；单张失败不挡开局（引擎有兜底画法），最多等 8 秒
  loadImages(canvas, urls, target, priority, onStep) {
    const out = target || {}
    const pri = priority || 1
    const jobs = Object.keys(urls).filter(k => urls[k]).map(k =>
      this.oneImage(canvas, urls[k], { priority: pri }).then(img => {
        if (img) out[k] = img
        if (onStep) onStep()
      })
    )
    return Promise.all(jobs).then(() => out)
  },

  // 服务器上的小 JSON（角色 / 特效的切图说明）：每 10 分钟换一次缓存参数，素材更新后很快生效
  getJson(path, ok) {
    return loadJsonCached(api.base(), path, ok)
  },
  // 单张图：统一进优先级队列 + 本地磁盘缓存 + 超时退避重试
  oneImage(canvas, url, opts) {
    return loadCanvasImage(canvas, url, opts)
  },

  // 战斗特效：本场所需全部特效（含第 4 层精英与第 5 层首领技能特效）统一在开局前加载就绪
  loadFx(canvas, params, onStep) {
    const base = api.base()
    const wantMap = this.neededFxOf(params || {})
    return this.getJson('/xiu/fx/fx.json', d => !!d.fx).then(m => {
      if (!m) return {}
      const out = {}
      const jobs = []
      Object.keys(m.fx).forEach(k => {
        if (!wantMap[k]) return
        const F = m.fx[k]
        jobs.push(this.oneImage(canvas, base + '/xiu/fx/' + F.src + '?v=' + m.v, { priority: 1 }).then(img => {
          if (img) out[k] = Object.assign({ img }, F)
          if (onStep) onStep()
        }))
      })
      return Promise.all(jobs).then(() => out)
    }).catch(() => ({}))
  },

  // 怪物动作序列帧：小怪与第 5 层首领全部在开局前加载并生成半分辨率剪影，杜绝第 4/5 层中途解码大图
  loadMon(canvas, params, onStep) {
    if (params.mode === 'duel') return Promise.resolve({})
    const base = api.base()
    const wantList = []
    if (params.mode === 'mijing') (params.minionKinds || []).forEach(k => wantList.push(k === 'lazy' ? 'minion' : k))
    else wantList.push('minion')
    if (params.boss) wantList.push(params.boss, params.boss + '_q')
    return this.getJson('/xiu/mon/mon.json', d => !!d.mon).then(m => {
      if (!m) return {}
      const out = {}
      const seen = {}
      const jobs = []
      wantList.forEach(k => {
        if (!k || seen[k] || !m.mon[k]) return
        seen[k] = 1
        const M = m.mon[k]
        jobs.push(this.oneImage(canvas, base + '/xiu/mon/' + M.src + '?v=' + m.v, { priority: 1 }).then(img => {
          if (img) out[k] = Object.assign({ img, sil: silhouette(img, offscreen) }, M)
          if (onStep) onStep()
        }))
      })
      return Promise.all(jobs).then(() => out)
    }).catch(() => ({}))
  },

  // 纸娃娃角色素材：按当前兵器裁剪后全部在开局前加载就绪，战斗全程不再动态解码角色大图
  loadRigs(canvas, params, onStep) {
    const base = api.base()
    const io = { image: (url, opts) => this.oneImage(canvas, url, opts), offscreen }
    const meta = this.getJson('/xiu/char/meta.json', d => !!d.bodies)
    const lookOf = p => {
      const lk = Object.assign({ body: 'm' }, p && p.look)
      if (isDevelop() && (this.query.body === 'f' || this.query.body === 'm')) lk.body = this.query.body
      if (isDevelop() && this.query.q !== undefined) lk.q = Number(this.query.q) || 0
      if (isDevelop() && this.query.hair) lk.hair = String(this.query.hair)
      return lk
    }
    return meta.then(m => {
      if (!m) return {}
      const pAnims = this.neededAnimsOf(params.player)
      const jobs = [
        loadPack(m, lookOf(params.player), base, io, {
          onlyAnims: pAnims,
          coreAnims: pAnims,
          priority: 1,
          onStep
        })
      ]
      if (params.opp) {
        const oAnims = this.neededAnimsOf(params.opp)
        jobs.push(loadPack(m, lookOf(params.opp), base, io, {
          onlyAnims: oAnims,
          coreAnims: oAnims,
          priority: 1,
          onStep
        }))
      }
      return Promise.all(jobs).then(([player, opp]) => ({ player, opp }))
    }).catch(() => ({}))
  },

  onHud(h) {
    // 首领登场：换紧张的背景音乐；打完停掉（胜负音效接上）
    if (h.phase === 'boss' && this.bgmName !== 'bgm_boss' && this.bgmName !== 'bgm_boss2') this.playBgm('bgm_boss')
    if ((h.phase === 'win' || h.phase === 'lose') && this.bgm && !this._bgmStopped) { this._bgmStopped = true; this.fadeBgm(0, 0.5) }
    if ((h.phase === 'win' || h.phase === 'lose') && !this._endWatch) {
      this._endWatch = setTimeout(() => {
        if (this._dead || this.settled) return
        this.onEnd({ win: h.phase === 'win', ms: 0, hpPct: h.hpPct || 0, oppHpPct: 0, floor: h.floor || 0, loot: h.loot || 0 })
      }, 6000)
    }
    if (h.phase !== 'win' && h.phase !== 'lose') this._bgmStopped = false
    const curBtns = this.data.spellBtns
    let sig = ''
    for (let i = 0; i < curBtns.length; i++) {
      const b = curBtns[i]
      const cd = (h.cds && h.cds[b.k]) || 0
      const chg = b.k === 'dash' ? (h.dashChg !== undefined ? h.dashChg : 2)
        : (b.k === 'dan' && h.danLeft >= 0 ? h.danLeft : (b.k === 'fu' && h.fuLeft >= 0 ? h.fuLeft : b.chg))
      const nm = b.k === 'zhen' && h.zhenLeft >= 0 ? ('布阵 ' + h.zhenLeft) : b.name
      sig += cd + ',' + chg + ',' + nm + '|'
    }
    if (sig !== this._btnSig) {
      this._btnSig = sig
      const btns = curBtns.map(b => Object.assign({}, b, { cd: (h.cds && h.cds[b.k]) || 0 },
        b.k === 'dash' ? { chg: h.dashChg !== undefined ? h.dashChg : 2 } : null,
        b.k === 'zhen' && h.zhenLeft >= 0 ? { name: '布阵 ' + h.zhenLeft } : null,
        b.k === 'dan' && h.danLeft >= 0 ? { chg: h.danLeft } : null,
        b.k === 'fu' && h.fuLeft >= 0 ? { chg: h.fuLeft } : null))
      this.setData({ hud: h, spellBtns: btns })
    } else {
      this.setData({ hud: h })
    }
    if (this.SPAR && this._sparWs && this._sparWs.isOpen() && !this.settled) {
      const now = Date.now()
      if (!this._sparHpAt || now - this._sparHpAt >= 400) {
        this._sparHpAt = now
        this._sparWs.send({
          t: 'spar_hp',
          sparId: this.sparId,
          myHpPct: Math.round(h.hpPct || 0),
          oppHpPct: Math.round((h.boss && h.boss.pct) || 0),
          done: false
        })
      }
    }
  },

  // 结算请求 10 秒没回来：先给结果页（能返回），服务端收到后照常结算
  finishCall(action, data) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('网络不太好，结果稍后会同步')), 10000)
      api.call(action, data, { silent: true }).then(r => { clearTimeout(t); resolve(r) }, e => { clearTimeout(t); reject(e) })
    })
  },

  // 结算展示统一延迟（默认 1 秒，后台参数 resultDelaySec 可调），与结算接口并发等待；
  // 延迟期间战斗画面继续收尾播放，时间到再暂停画布并弹出结算界面。
  resultDelayMs() {
    const cfg = this.ticket && this.ticket.combatCfg
    const sec = cfg && cfg.resultDelaySec !== undefined && Number.isFinite(Number(cfg.resultDelaySec))
      ? Number(cfg.resultDelaySec) : 1.0
    return Math.max(0, Math.round(sec * 1000))
  },

  revealResult(resultObj) {
    if (this._dead) return
    if (this.arena) this.arena.pause()
    this.setData({ stage: 'result', result: resultObj })
  },

  waitResultDelay(startedAt) {
    const left = Math.max(0, this.resultDelayMs() - (Date.now() - startedAt))
    if (!left) return Promise.resolve()
    return new Promise(resolve => {
      clearTimeout(this._resultDelayTimer)
      this._resultDelayTimer = setTimeout(resolve, left)
    })
  },

  onEnd(res) {
    if (this._dead || this.settled || !this.ticket) return
    this.settled = true
    clearTimeout(this._endWatch)
    const t0 = Date.now()
    if (this.MJ) return this.endMijing(res, t0)
    if (this.DUEL) return this.endDuel(res, t0)
    if (!this.ticket.id) {
      this.waitResultDelay(t0).then(() => {
        this.revealResult({ win: !!res.win, name: this.ticket.name, targetName: this.ticket.targetName, reward: 0, note: this.ticket.practice ? '试炼，不结算' : '演示模式，不结算', practice: !!this.ticket.practice, strikes: res.strikesTaken })
      })
      return
    }
    this.finishCall('xiuTribFinish', { id: this.ticket.id, win: !!res.win, ms: res.ms }).then(
      r => this.waitResultDelay(t0).then(() => this.revealResult(Object.assign({}, r, { hits: res.hits, strikes: res.strikesTaken }))),
      err => this.waitResultDelay(t0).then(() => this.revealResult({ win: false, note: err.message || '结算失败', name: this.ticket.name }))
    )
  },

  endMijing(res, t0) {
    const startedAt = t0 || Date.now()
    const local = () => {
      const stars = res.win ? 1 + (res.hpPct >= 50 ? 1 : 0) + (res.ms <= 180e3 ? 1 : 0) : 0
      return { mj: true, win: !!res.win, name: this.ticket.name, stars, note: this.ticket.practice ? '试炼，不结算' : '演示模式，不结算', practice: !!this.ticket.practice, rewards: { stones: 0, herbs: 0, scrolls: 0 }, story: [], floor: res.floor, loot: res.loot }
    }
    if (!this.ticket.id) {
      this.waitResultDelay(startedAt).then(() => this.revealResult(local()))
      return
    }
    this.finishCall('xiuMijingFinish', {
      id: this.ticket.id, win: !!res.win, ms: res.ms, hpPct: res.hpPct, floor: res.floor, loot: res.loot, doubled: !!res.doubled, chest: !!res.chest
    }).then(r => {
      const base = api.base()
      r.drops = (r.drops || []).map(d => Object.assign(d, { iconUrl: base + d.icon }))
      return this.waitResultDelay(startedAt).then(() => this.revealResult(Object.assign({ mj: true, floor: res.floor, loot: res.loot, doubled: res.doubled, ms: res.ms, hpPct: res.hpPct }, r)))
    }, err => {
      return this.waitResultDelay(startedAt).then(() => this.revealResult(Object.assign(local(), { note: err.message || '结算失败' })))
    })
  },

  endDuel(res, t0) {
    const startedAt = t0 || Date.now()
    const name = (this.ticket.opp && this.ticket.opp.name) || '分身'
    if (this.QIYU) {
      this.finishCall('xiuQiyuFightFinish', { key: this.qkey, win: !!res.win, ms: res.ms }).then(
        r => this.waitResultDelay(startedAt).then(() => this.revealResult({ qiyu: true, win: !!r.win, oppName: name, note: r.note || '', lines: (r.result && r.result.lines) || [], gains: (r.result && r.result.gains) || [], xpProgress: (r.result && r.result.xpProgress) || null, ending: r.ending || null, hpPct: res.hpPct, oppHpPct: res.oppHpPct })),
        err => this.waitResultDelay(startedAt).then(() => this.revealResult({ qiyu: true, win: false, oppName: name, note: err.message || '结算失败', lines: [], gains: [] }))
      )
      return
    }
    if (this.SPAR) {
      const live = !!(this.ticket && this.ticket.live)
      const myHpPct = Math.round(res.hpPct || 0)
      const oppHpPct = Math.round(res.oppHpPct || 0)
      if (this._sparWs && this._sparWs.isOpen()) {
        this._sparWs.send({
          t: 'spar_hp',
          sparId: this.sparId,
          myHpPct,
          oppHpPct,
          done: true,
          win: !!res.win,
          ms: res.ms || 0
        })
      }
      this.finishCall('xiuSparFinish', {
        sparId: this.sparId,
        win: !!res.win,
        hpPct: myHpPct,
        oppHpPct,
        ms: res.ms || 0
      }).then(
        r => this.waitResultDelay(startedAt).then(() => {
          if (r.peer) {
            const cur = this.data.sparPeer || { name }
            this.setData({
              sparPeer: {
                name: cur.name || name,
                myHpPct: r.peer.myHpPct,
                oppHpPct: r.peer.oppHpPct,
                done: !!r.peer.done,
                win: !!r.peer.win
              }
            })
          }
          this.revealResult({
            spar: true,
            live,
            win: !!res.win,
            oppName: name,
            hpPct: myHpPct,
            oppHpPct,
            rewards: r.rewards || { stones: 0 },
            note: r.note || ''
          })
        }),
        err => this.waitResultDelay(startedAt).then(() => this.revealResult({
          spar: true,
          live,
          win: !!res.win,
          oppName: name,
          hpPct: myHpPct,
          oppHpPct,
          rewards: { stones: 0 },
          note: err.message || '切磋结束'
        }))
      )
      return
    }
    if (!this.ticket.id) {
      this.waitResultDelay(startedAt).then(() => this.revealResult({ duel: true, win: !!res.win, oppName: name, rewards: { stones: 0 }, note: this.ticket.practice ? '试炼，不结算' : '演示模式，不结算', practice: !!this.ticket.practice, hpPct: res.hpPct, oppHpPct: res.oppHpPct }))
      return
    }
    this.finishCall('xiuDuelFinish', { id: this.ticket.id, win: !!res.win, ms: res.ms }).then(
      r => this.waitResultDelay(startedAt).then(() => this.revealResult(Object.assign({ duel: true, oppName: name, hpPct: res.hpPct, oppHpPct: res.oppHpPct }, r))),
      err => this.waitResultDelay(startedAt).then(() => this.revealResult({ duel: true, win: false, oppName: name, rewards: { stones: 0 }, note: err.message || '结算失败' }))
    )
  },

  // 首通剧情：点一下下一句，讲完开打
  tapStory() {
    const st = this.data.story
    if (!st) return
    if (st.i + 1 < st.lines.length) { this.setData({ 'story.i': st.i + 1 }); return }
    this.setData({ story: null, stage: 'loading' })
    this.boot(this.ticket).catch(err => {
      this.setData({ stage: 'intro' })
      wx.showToast({ title: err.message || '开始失败', icon: 'none' })
    })
  },

  // ---------- 操作：左半屏摇杆 + 右侧法术键 ----------
  onTouchStart(e) {
    if (!this.arena || this.data.stage !== 'fight') return
    for (const t of e.changedTouches || []) {
      if (this._joyId == null) {
        this._joyId = t.identifier
        this._joyO = { x: t.clientX, y: t.clientY }
        this.setData({ joy: { x: t.clientX, y: t.clientY, kx: t.clientX, ky: t.clientY } })
      }
    }
  },
  onTouchMove(e) {
    if (!this.arena || this._joyId == null) return
    for (const t of e.touches || []) {
      if (t.identifier !== this._joyId) continue
      const dx = t.clientX - this._joyO.x
      const dy = t.clientY - this._joyO.y
      const l = Math.hypot(dx, dy)
      const R = 46
      const k = l > R ? R / l : 1
      this.arena.setMove(l > 6 ? dx / Math.max(l, R) : 0, l > 6 ? dy / Math.max(l, R) : 0)
      // 摇杆圆点刷新做个节流，减少 setData
      const now = Date.now()
      if (!this._joyAt || now - this._joyAt > 40) {
        this._joyAt = now
        this.setData({ joy: { x: this._joyO.x, y: this._joyO.y, kx: this._joyO.x + dx * k, ky: this._joyO.y + dy * k } })
      }
      return
    }
  },
  onTouchEnd(e) {
    if (this._joyId == null) return
    for (const t of e.changedTouches || []) {
      if (t.identifier === this._joyId) {
        this._joyId = null
        if (this.arena) this.arena.setMove(0, 0)
        this.setData({ joy: null })
      }
    }
  },
  // ---------- 木人桩 ----------
  pickDummyN(e) {
    this.setData({ dummyN: Number(e.currentTarget.dataset.n) === 3 ? 3 : 1 })
  },
  tapDummyReset() {
    if (this.arena && this.arena.dummyReset) this.arena.dummyReset()
  },
  // ---------- 试炼（管理员）----------
  pickPr(e) {
    const { k, v, staff } = e.currentTarget.dataset
    if (staff && !this.data.practiceFull) { wx.showToast({ title: '这个只有教练能试', icon: 'none' }); return }
    this.setData({ ['pr.' + k]: k === 'tier' ? Number(v) : String(v) })
  },
  // 试炼结束：回到选装备那一页再来一场（战斗画布清掉重开）
  practiceAgain() {
    if (this.arena) { this.arena.destroy(); this.arena = null }
    this.stopAudio(false)
    this.ticket = null
    this.setData({ stage: 'intro', result: null, hud: null, auto: false })
  },
  parsePrWeapon(v) {
    if (!v || v === 'none') return null
    const parts = String(v).split(':')
    if (parts.length === 2) return { type: parts[0], q: Number(parts[1]) || 0 }
    return { type: 'sword', q: Number(v) || 0 }
  },
  tapPractice() {
    if (this.data.stage !== 'intro' && this.data.stage !== 'result') return
    const pr = this.data.pr
    const data = { practice: true }
    if (pr.weapon !== 'mine') data.weapon = this.parsePrWeapon(pr.weapon)
    if (pr.q !== 'mine') data.q = Number(pr.q)
    if (pr.hair !== 'mine') data.hair = pr.hair
    let fn = 'xiuTribStart'
    if (this.MJ) { fn = 'xiuMijingStart'; data.chapter = this.chapter } else if (this.DUEL) { fn = 'xiuDuelStart'; data.target = this.target } else data.tier = pr.tier
    this.settled = false
    clearTimeout(this._endWatch)
    this._endWatch = null
    this.setData({ stage: 'loading', result: null })
    api.call(fn, data, { silent: true }).then(params => {
      this.ticket = params
      return this.boot(params)
    }).catch(err => {
      this.setData({ stage: 'intro' })
      wx.showToast({ title: err.message || '开始失败', icon: 'none', duration: 2500 })
    })
  },

  // 普攻键：按下出拳，按住连击
  atkDown() {
    if (this.arena) this.arena.attack(true)
  },
  atkUp() {
    if (this.arena) this.arena.attack(false)
  },
  // 自动战斗开关（重刷已通关秘境）
  toggleAuto() {
    if (!this.arena || !this.data.canAuto) return
    const on = !this.data.auto
    this.arena.setBot(on)
    this.setData({ auto: on })
  },
  // 法术键用 touchstart 触发（多指安全）；满级火弹术 / 玄冰锥支持按住蓄力 + 拖动方向放出
  spellDown(e) {
    const k = e.currentTarget.dataset.k
    if (!this.arena || !k) return
    if (this.arena.canCharge && this.arena.canCharge(k)) {
      const t = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0])
      if (this.arena.startCharge(k)) {
        this._chgTouch = t ? { id: t.identifier, k, x: t.clientX, y: t.clientY } : { id: null, k, x: 0, y: 0 }
        this.setData({ chargingKey: k })
        try { wx.vibrateShort({ type: 'light' }) } catch (er) {}
      }
      return
    }
    if (this.arena.cast(k)) { try { wx.vibrateShort({ type: 'light' }) } catch (er) {} }
  },
  spellMove(e) {
    const c = this._chgTouch
    if (!c || !this.arena) return
    const list = e.touches || []
    let t = null
    for (let i = 0; i < list.length; i++) if (c.id === null || list[i].identifier === c.id) { t = list[i]; break }
    if (!t) return
    const dx = t.clientX - c.x
    const dy = t.clientY - c.y
    if (Math.hypot(dx, dy) > 12) this.arena.aimCharge(dx, dy)
  },
  spellUp() {
    if (!this._chgTouch) return
    this._chgTouch = null
    if (this.data.chargingKey) this.setData({ chargingKey: '' })
    if (this.arena && this.arena.releaseCharge && this.arena.releaseCharge()) {
      try { wx.vibrateShort({ type: 'medium' }) } catch (er) {}
    }
  },
  tapSpell(e) { this.spellDown(e) },

  noop() {},

  goSpells() {
    wx.navigateTo({ url: '/pages/spells/spells' })
  },

  goHome() {
    wx.navigateBack()
  },

  // 秘境：再来一次（重新进本页）
  goBag() {
    wx.redirectTo({ url: '/pages/bag/bag' })
  },

  goTribFromResult() {
    wx.redirectTo({ url: '/pages/trib/trib' })
  },

  goAgain() {
    if (this.DUEL) { wx.navigateBack(); return }
    wx.redirectTo({ url: '/pages/trib/trib?mode=mijing&chapter=' + this.chapter })
  },


})
