// 炼体宗 · 战斗页（渡劫 / 秘境共用）
// 渡劫（默认）：先看「渡劫条件」，点开始才向服务端领票（xiuTribStart），打完凭票结算（xiuTribFinish）
// 秘境（?mode=mijing&chapter=1）：看章节与今日次数 → 领票（xiuMijingStart）→ 首通剧情 → 5 层（顿悟 / 奇遇三选一由页面弹卡）
//   → 结算三星与奖励（xiuMijingFinish）
// 斗法（?mode=duel&target=<pid>）：看对手 → 领票（xiuDuelStart）→ 打分身 → 结算换位与灵石（xiuDuelFinish）
// 战斗由 arena.js 在 canvas 上跑。中途退出按失败结算。
const api = require('../../utils/api')
const { createArena, SPELL_DEF } = require('./arena')

const SPELL_UI = {
  dash: { label: '遁', name: '缩地成寸' },
  fireball: { label: '火', name: '火球术' },
  heal: { label: '春', name: '回春术' },
  ice: { label: '冰', name: '寒冰箭' },
  guard: { label: '刚', name: '金刚护体' },
  spike: { label: '刺', name: '地刺' },
  vine: { label: '藤', name: '青藤缠绕' },
  palm: { label: '雷', name: '掌心雷' },
  shield: { label: '幕', name: '水幕天华' },
  sword: { label: '剑', name: '御剑术' }
}
const ELEM_COLOR = { 金: '#ffd66b', 木: '#8fd48a', 水: '#7ec8ff', 火: '#ff9a4d', 土: '#d9a86a' }

function abs(p) {
  if (!p) return ''
  return /^https?:\/\//.test(p) ? p : api.base() + p
}

function isDevelop() {
  try { return wx.getAccountInfoSync().miniProgram.envVersion === 'develop' } catch (e) { return false }
}

Page({
  data: {
    safeTop: 20,
    stage: 'intro',     // intro / loading / fight / result
    info: null,         // xiuMe.trib
    status: null,
    hud: null,
    spellBtns: [],
    joy: null,          // { x, y, kx, ky } 摇杆位置（px）
    result: null,
    err: '',
    mode: 'trib',       // trib / mijing
    choice: null,       // 秘境：{ kind, title, options }
    story: null         // { lines, i }
  },

  onLoad(query) {
    this.query = query || {}
    this.MJ = this.query.mode === 'mijing'
    this.DUEL = this.query.mode === 'duel'
    this.chapter = Number(this.query.chapter) || 1
    this.target = String(this.query.target || '')
    this.setData({ mode: this.MJ ? 'mijing' : (this.DUEL ? 'duel' : 'trib') })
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
    const T = tier === 3
      ? { name: '雷火劫', targetName: '金丹', strikeDmg: 0.09, fire: true, shrink: true, boss: 'changgui', bossName: '馋鬼', bossElem: '水', bossHp: 105, bossDmg: 0.07, minions: [4, 5, 6], bossLine: '灵果都是我的！你也饿了吧？来一口嘛——' }
      : { name: '三九小天劫', targetName: '筑基', strikeDmg: 0.08, fire: false, shrink: false, boss: 'lanmo', bossName: '懒魔', bossElem: '木', bossHp: 90, bossDmg: 0.06, minions: [3, 4, 5], bossLine: '（打了个哈欠）练什么练，躺下多舒服……你越不动，我越有劲。' }
    const realm = tier - 1
    const atk = 20 + 5 * realm
    const st = this.data.status || {}
    return Object.assign({ id: '', tier, waves: 3, strikes: 27, reduction: 10, talisman: false, taunt: '这周你只练了 1 次，真扛得住天雷？' }, T, {
      bossHp: atk * T.bossHp, minionHp: atk * 3,
      player: { maxHp: 300 + 60 * realm, atk, spells: this.query.spells ? String(this.query.spells).split(',') : (tier === 3 ? ['fireball', 'heal', 'guard'] : ['fireball', 'heal']), portrait: (st.art && st.art.portrait) || '/xiu/realms/2.png' },
      art: { bg: '/xiu/trib/bg.png', boss: '/xiu/trib/' + T.boss + '.png', minion: '/xiu/trib/minion.png' }
    })
  },

  // 开发版秘境演示（?mode=mijing&chapter=1&demo=1）
  mjDemoParams(n) {
    const realm = n
    const atk = 20 + 5 * realm
    const C = n === 2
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

  loadInfo() {
    if (this.MJ) return this.loadMijing()
    if (this.DUEL) return this.loadDuel()
    const demo = isDevelop() && Number(this.query.demo)
    return api.call('xiuMe', {}, { silent: true }).then(r => {
      if (demo) {
        const p = this.demoParams(demo === 3 ? 3 : 2)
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

  onHide() { if (this.arena) this.arena.pause() },
  onShow() {
    if (this.arena && this.data.stage === 'fight') this.arena.resume()
    // 从法术页改完回来：刷新携带的法术
    if (this.data.stage === 'intro' && this._shownOnce) this.loadInfo()
    this._shownOnce = true
  },

  onUnload() {
    // 战斗中途离开：按失败结算（一张票只结算一次）
    if (this.ticket && this.ticket.id && !this.settled) {
      this.settled = true
      const hud = this.data.hud || {}
      if (this.MJ) api.call('xiuMijingFinish', { id: this.ticket.id, win: false, ms: 0, floor: hud.floor || 0, loot: hud.loot || 0, chest: !!hud.chest }, { silent: true }).catch(() => {})
      else if (this.DUEL) api.call('xiuDuelFinish', { id: this.ticket.id, win: false, ms: 0 }, { silent: true }).catch(() => {})
      else api.call('xiuTribFinish', { id: this.ticket.id, win: false, ms: 0 }, { silent: true }).catch(() => {})
    }
    if (this.arena) this.arena.destroy()
    this.arena = null
  },

  back() {
    if (this.data.stage === 'fight') {
      wx.showModal({
        title: this.MJ ? '离开秘境？' : (this.DUEL ? '认输离开？' : '放弃渡劫？'),
        content: this.MJ || this.DUEL ? '中途离开按失败结算，这次的次数不退，确定吗？' : '中途离开按渡劫失败处理（不掉修为），确定吗？',
        confirmText: '放弃',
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
    this.setData({ stage: 'loading' })
    const demo = isDevelop() && (this.MJ || this.DUEL ? !!this.query.demo : Number(this.query.demo))
    let ticket
    if (this.DUEL) ticket = demo ? Promise.resolve(this.duelDemoParams()) : api.call('xiuDuelStart', { target: this.target }, { silent: true })
    else if (this.MJ) ticket = demo ? Promise.resolve(this.mjDemoParams(this.chapter)) : api.call('xiuMijingStart', { chapter: this.chapter }, { silent: true })
    else ticket = demo ? Promise.resolve(this.demoParams(demo === 3 ? 3 : 2)) : api.call('xiuTribStart', {}, { silent: true })
    ticket.then(params => {
      this.ticket = params
      // 秘境首通：先讲两三句剧情
      const intro = (params.story && params.story.intro) || []
      if (this.MJ && intro.length && !(isDevelop() && this.query.bot)) {
        this.setData({ stage: 'story', story: { lines: intro, i: 0 } })
        return
      }
      return this.boot(params)
    }).catch(err => {
      this.setData({ stage: 'intro' })
      wx.showToast({ title: err.message || '开始失败', icon: 'none', duration: 2500 })
    })
  },

  boot(params) {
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
        const art = params.art || {}
        const want = {
          bg: abs(art.bg), boss: abs(art.boss), minion: abs(art.minion),
          player: abs(params.player && params.player.portrait)
        }
        if (params.opp && params.opp.portrait) want.opp = abs(params.opp.portrait)
        // 秘境各种小怪：m_<种类>
        Object.keys(art.minions || {}).forEach(k => { want['m_' + k] = abs(art.minions[k]) })
        this.loadImages(canvas, want).then(images => {
          const spells = ['dash'].concat(((params.player && params.player.spells) || []).map(x => (typeof x === 'string' ? x : x.key)))
          this.setData({
            stage: 'fight',
            spellBtns: spells.map((k, i) => {
              const def = SPELL_DEF[k] || {}
              return { k, i, label: (SPELL_UI[k] || {}).label || k, name: (SPELL_UI[k] || {}).name || k, cd: 0, color: ELEM_COLOR[def.elem] || '#5fd3c0' }
            })
          })
          this.arena = createArena({
            canvas, ctx, dpr, width: r.width, height: r.height, params, images,
            speedMul: isDevelop() && this.query.fast ? Number(this.query.fast) || 1 : 1,
            onHud: hud => this.onHud(hud),
            onEnd: res2 => this.onEnd(res2),
            onChoice: c => this.setData({ choice: c })
          })
          if (isDevelop() && this.query.bot) this.arena.setBot(true)
          this.arena.start()
          resolve()
        })
      })
    })
  },

  // 图片用 canvas.createImage 加载；单张失败不挡开局（引擎有兜底画法），最多等 8 秒
  loadImages(canvas, urls) {
    const out = {}
    const jobs = Object.keys(urls).filter(k => urls[k]).map(k => new Promise(done => {
      const img = canvas.createImage()
      const timer = setTimeout(done, 8000)
      img.onload = () => { clearTimeout(timer); out[k] = img; done() }
      img.onerror = () => { clearTimeout(timer); done() }
      img.src = urls[k]
    }))
    return Promise.all(jobs).then(() => out)
  },

  onHud(h) {
    const btns = this.data.spellBtns.map(b => Object.assign({}, b, { cd: (h.cds && h.cds[b.k]) || 0 }))
    this.setData({ hud: h, spellBtns: btns })
  },

  onEnd(res) {
    if (this.settled || !this.ticket) return
    this.settled = true
    if (this.MJ) return this.endMijing(res)
    if (this.DUEL) return this.endDuel(res)
    if (!this.ticket.id) {
      this.setData({ stage: 'result', result: { win: !!res.win, name: this.ticket.name, targetName: this.ticket.targetName, reward: 0, note: '演示模式，不结算', strikes: res.strikesTaken } })
      return
    }
    api.call('xiuTribFinish', { id: this.ticket.id, win: !!res.win, ms: res.ms }, { silent: true }).then(r => {
      this.setData({ stage: 'result', result: Object.assign({}, r, { hits: res.hits, strikes: res.strikesTaken }) })
    }, err => {
      this.setData({ stage: 'result', result: { win: false, note: err.message || '结算失败', name: this.ticket.name } })
    })
  },

  endMijing(res) {
    const local = () => {
      const stars = res.win ? 1 + (res.hpPct >= 50 ? 1 : 0) + (res.ms <= 180e3 ? 1 : 0) : 0
      return { mj: true, win: !!res.win, name: this.ticket.name, stars, note: '演示模式，不结算', rewards: { stones: 0, herbs: 0, scrolls: 0 }, story: [], floor: res.floor, loot: res.loot }
    }
    if (!this.ticket.id) { this.setData({ stage: 'result', result: local() }); return }
    api.call('xiuMijingFinish', {
      id: this.ticket.id, win: !!res.win, ms: res.ms, hpPct: res.hpPct, floor: res.floor, loot: res.loot, doubled: !!res.doubled, chest: !!res.chest
    }, { silent: true }).then(r => {
      const base = api.base()
      r.drops = (r.drops || []).map(d => Object.assign(d, { iconUrl: base + d.icon }))
      this.setData({ stage: 'result', result: Object.assign({ mj: true, floor: res.floor, loot: res.loot, doubled: res.doubled, ms: res.ms, hpPct: res.hpPct }, r) })
    }, err => {
      this.setData({ stage: 'result', result: Object.assign(local(), { note: err.message || '结算失败' }) })
    })
  },

  endDuel(res) {
    const name = (this.ticket.opp && this.ticket.opp.name) || '分身'
    if (!this.ticket.id) {
      this.setData({ stage: 'result', result: { duel: true, win: !!res.win, oppName: name, rewards: { stones: 0 }, note: '演示模式，不结算', hpPct: res.hpPct, oppHpPct: res.oppHpPct } })
      return
    }
    api.call('xiuDuelFinish', { id: this.ticket.id, win: !!res.win, ms: res.ms }, { silent: true }).then(r => {
      this.setData({ stage: 'result', result: Object.assign({ duel: true, oppName: name, hpPct: res.hpPct, oppHpPct: res.oppHpPct }, r) })
    }, err => {
      this.setData({ stage: 'result', result: { duel: true, win: false, oppName: name, rewards: { stones: 0 }, note: err.message || '结算失败' } })
    })
  },

  // 秘境：顿悟 / 奇遇 选一项
  tapChoice(e) {
    const i = Number(e.currentTarget.dataset.i)
    if (this.arena) this.arena.choose(i)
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
  tapSpell(e) {
    const k = e.currentTarget.dataset.k
    if (this.arena && k) this.arena.cast(k)
  },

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

  goAgain() {
    if (this.DUEL) { wx.navigateBack(); return }
    wx.redirectTo({ url: '/pages/trib/trib?mode=mijing&chapter=' + this.chapter })
  },

  // 失败后：去打卡
  goPost() {
    wx.redirectTo({ url: '/pages/moments/post/post' })
  }
})
