// 炼体者 · 小程序宿主适配层
//
// H5 版直接操作 DOM：$(id).textContent / .style / .innerHTML / classList，
// 还用了 document.createElement、requestAnimationFrame、localStorage、fetch。
// 小程序里没有 DOM，这一层做三件事：
//   1. 提供"虚拟元素"：写法与 DOM 一致，值先落到内存，再由 flush() 推给页面 setData
//   2. 把 H5 的浏览器 API 映射到小程序：raf / storage / request / 离屏 canvas
//   3. 高频 HUD 合并节流，避免每帧 setData
//
// 这样 engine.js 几乎可以原样保留 H5 的代码（改动点集中在顶部 require 与个别 DOM 列表渲染）。

// ---------- 虚拟元素 ----------
function createElement(id) {
  const styles = {}
  const classes = new Set()
  const el = {
    id: id || '',
    _isVirtual: true,
    textContent: '',
    innerHTML: '',
    className: '',
    title: '',
    value: '',
    children: [],
    style: new Proxy(styles, {
      get(t, k) { return t[k] === undefined ? '' : t[k] },
      set(t, k, v) { t[k] = v; return true }
    }),
    classList: {
      add(n) { classes.add(n) },
      remove(n) { classes.delete(n) },
      contains(n) { return classes.has(n) },
      has(n) { return classes.has(n) },
      toggle(n, force) {
        const on = force === undefined ? !classes.has(n) : !!force
        if (on) classes.add(n); else classes.delete(n)
        return on
      }
    },
    appendChild(c) { this.children.push(c); return c },
    removeChild(c) {
      const i = this.children.indexOf(c)
      if (i >= 0) this.children.splice(i, 1)
      return c
    },
    remove() {
      if (this._parent) this._parent.removeChild(this)
    },
    querySelectorAll() { return [] },
    querySelector() { return null },
    addEventListener() {},
    removeEventListener() {},
    setAttribute(k, v) { this[k] = v },
    getAttribute(k) { return this[k] }
  }
  Object.defineProperty(el, 'firstChild', { get() { return this.children[0] || null } })
  Object.defineProperty(el, '_classes', { get() { return classes } })
  return el
}

function pad2(n) { return n < 10 ? '0' + n : String(n) }

/**
 * @param {object} opts
 *   canvas / ctx / dpr / width / height：由页面在 onReady 里取 canvas node 后传入
 *   query：页面参数（onLoad 的 options，补齐 get 方法）
 *   setData：页面 setData
 *   request：{action, data} => Promise  后端调用
 *   storage：{ get(k), set(k,v) }        存档
 *   onExit：需要页面做跳转时回调（如结算后返回）
 */
function createHost(opts) {
  const o = opts || {}
  const els = new Map()
  let pending = null          // 待推送的 HUD 快照
  let flushTimer = null
  let lastFlush = 0
  const FLUSH_GAP = 90        // 最多 ~11 次/秒，肉眼够用且省 setData

  const host = {
    canvas: o.canvas || null,
    ctx: o.ctx || null,
    dpr: Math.min(2, o.dpr || 2),
    width: o.width || 375,
    height: o.height || 667,
    wsBase: o.wsBase || '',        // 合作 WebSocket 基址（play.js 传 api.base()）
    setData: o.setData || function () {},
    onExit: o.onExit || function () {},
    _started: false,

    // ---- 虚拟 DOM ----
    el(id) {
      if (!els.has(id)) {
        const e = createElement(id)
        e._parent = createElement('__root')
        els.set(id, e)
      }
      return els.get(id)
    },
    createEl(tag) { return createElement(tag) },
    raw(id) { return els.get(id) || null },

    // ---- 参数 ----
    query: {
      get(k) {
        const v = (o.query || {})[k]
        return v === undefined || v === null ? null : String(v)
      }
    },

    // ---- 存储 ----
    storage: {
      get(k) {
        try { return wx.getStorageSync('game:' + k) || null } catch (e) { return null }
      },
      set(k, v) {
        try { wx.setStorageSync('game:' + k, v) } catch (e) { /* 超限就放弃，不影响本局 */ }
      }
    },

    // ---- 后端请求：H5 用 fetch(DATA.api)，这里换成 wx.request ----
    request(payload) {
      if (o.request) return o.request(payload)
      return Promise.reject(new Error('未配置后端请求'))
    },

    // ---- 帧循环 ----
    // ⚠ 微信真机的调度源都不可单独信任：
    //   · canvas.requestAnimationFrame：iOS 在 onHide/onShow、页面切换后会静默丢弃回调（不报错，链条断掉）
    //   · setTimeout：PC/工具上稳定，但部分 iOS 环境与屏幕合成存在同步风险
    //   策略：每帧优先挂 canvas rAF（它能保证与合成器同步上屏），同时挂 300ms 看门狗——
    //   rAF 正常回调就清掉看门狗；rAF 被吞（无回调）则由看门狗用 setTimeout 接管。
    //   引擎侧另有秒级自愈看门狗（见 engine.js scheduleFrame），双保险。
    raf(fn) {
      const c = this.canvas
      if (c && typeof c.requestAnimationFrame === 'function') {
        let done = false
        let watch = null
        const finish = () => {
          if (done) return
          done = true
          if (watch) clearTimeout(watch)
          // 统一用 Date.now() 计时：rAF 回调的时间戳在不同运行环境单位不一致
          // （有的是相对页面启动的 ms，有的是 epoch ms），混用会让 dt 变成 ±10^9 级，
          // 物理彻底失控（冷却暴涨/顿帧卡死）。rAF 只负责对齐合成器节拍，时刻一律 Date.now()。
          fn(Date.now())
        }
        try { c.requestAnimationFrame(() => finish()) } catch (e) { /* 看门狗兜底 */ }
        watch = setTimeout(() => finish(), 300)
        return
      }
      return setTimeout(() => fn(Date.now()), 16)
    },

    // ---- 离屏 canvas（幽灵怪染色用） ----
    // 基础库 2.16.1+ 支持 createOffscreenCanvas；老版本返回 null，engine 会降级成"不染色"画法
    offscreen(w, h) {
      try {
        if (typeof wx !== 'undefined' && wx.createOffscreenCanvas) {
          return wx.createOffscreenCanvas({ type: '2d', width: w, height: h })
        }
      } catch (e) { /* 落到下面的兜底 */ }
      if (typeof o.makeOffscreen === 'function') return o.makeOffscreen(w, h)
      return null
    },

    // ---- 音频：预生成 WAV + wx.createInnerAudioContext 池 ----
    // 小程序运行时没有 WebAudio，引擎的程序化合成无法直译；
    // 改为播放 miniprogram/audio/ 下的预合成音效（scripts/gen-game-audio.js 生成）。
    // 每个音效复用一个 InnerAudioContext（重播 = stop→seek(0)→play）。
    _sfxPool: null,
    _bgm: null,
    _bgmTrack: '',        // 1.8.2：当前 BGM 轨道 'field' | 'boss'
    _bgmWanted: false,    // 1.8.2：游戏希望 BGM 在播（切后台 / 静音时不覆盖）
    _muted: false,

    sfx(name) {
      if (this._muted) return
      if (typeof wx === 'undefined' || !wx.createInnerAudioContext) return
      try {
        if (!this._sfxPool) this._sfxPool = {}
        let a = this._sfxPool[name]
        if (!a) {
          a = wx.createInnerAudioContext()
          a.src = '/audio/' + name + '.wav'
          a.obeyMuteSwitch = false
          a.volume = 0.8
          a.onError(() => { /* 音频失败静默（不打断游戏） */ })
          this._sfxPool[name] = a
        }
        a.stop()
        a.seek(0)
        a.play()
      } catch (e) { /* 音频异常不影响游戏 */ }
    },

    // 1.8.2 双轨 BGM：field（普通层，暗黑氛围）/ boss（每 5 层与特殊首领，紧张）
    // act: 'start'（首次/重开，从头播）| 'play'（确保该轨在播，同轨不打断）| 'pause' | 'resume' | 'stop'
    bgm(act, track) {
      if (typeof wx === 'undefined' || !wx.createInnerAudioContext) return
      try {
        if (act === 'pause') { this._bgmWanted = false; if (this._bgm) this._bgm.pause(); return }
        if (act === 'stop') { this._bgmWanted = false; if (this._bgm) this._bgm.stop(); return }
        this._bgmWanted = true
        // 未显式传 track 的旧调用（pause/resume）保持当前轨，避免把 boss 曲切回 field
        const tr = (track === 'boss' || track === 'field') ? track : (this._bgmTrack || 'field')
        // 切轨：销毁旧 context 再按新 src 重建（InnerAudioContext 换 src 在部分基础库会串音）
        if (this._bgm && this._bgmTrack !== tr) {
          try { this._bgm.stop(); this._bgm.destroy() } catch (e) {}
          this._bgm = null
        }
        let fresh = false
        if (!this._bgm) {
          const b = wx.createInnerAudioContext()
          b.src = tr === 'boss' ? '/audio/bgm_boss.wav' : '/audio/bgm.wav'
          b.loop = true
          b.volume = tr === 'boss' ? 0.42 : 0.32
          b.obeyMuteSwitch = false
          b.onError(() => { /* 静默 */ })
          this._bgm = b; this._bgmTrack = tr; fresh = true
        }
        if (this._muted) return                 // 静音时不播；解除静音由 setMuted 收尾
        const b = this._bgm
        if (act === 'start' || fresh) { b.seek(0); b.play() }
        else if (act === 'resume') { b.play() }
        else { try { if (b.paused) b.play() } catch (e) {} }   // 'play'：同轨换层不打断
      } catch (e) { /* 静默 */ }
    },

    setMuted(m) {
      this._muted = !!m
      if (this._bgm) {
        try {
          if (m) this._bgm.pause()
          else if (this._bgmWanted) this._bgm.play()
        } catch (e) { /* 静默 */ }
      }
    },

    destroyAudio() {
      try {
        if (this._bgm) { this._bgm.stop(); this._bgm.destroy(); this._bgm = null }
        this._bgmTrack = ''; this._bgmWanted = false
        if (this._sfxPool) {
          for (const k in this._sfxPool) { this._sfxPool[k].destroy() }
          this._sfxPool = null
        }
      } catch (e) { /* 静默 */ }
    },

    // ---- UI 推送 ----
    // patch：直接合并到页面 data（低频，弹窗/列表用）
    ui(patch) {
      if (!patch) return
      try { host.setData(patch) } catch (e) { console.warn('setData failed', e) }
    },

    // HUD 每帧都会改虚拟元素，这里做合并 + 节流
    flush(extra, force) {
      pending = HUD_SNAPSHOT(els, extra || null)
      const now = Date.now()
      if (force || now - lastFlush >= FLUSH_GAP) {
        lastFlush = now
        const data = pending
        pending = null
        if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
        host.setData(data)
      } else if (!flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null
          lastFlush = Date.now()
          if (pending) { const d = pending; pending = null; host.setData(d) }
        }, FLUSH_GAP)
      }
    },

    get(id, prop) {
      const e = els.get(id)
      if (!e) return ''
      if (prop === 'style' || prop === 'width' || prop === 'height') return e.style[prop]
      return e[prop]
    },
    hasClass(id, name) {
      const e = els.get(id)
      return e ? e.classList.has(name) : false
    }
  }

  return host
}

// 把虚拟元素里 HUD 关心的字段抽成一个快照对象，键名对应 wxml 里的 data.hud
function HUD_SNAPSHOT(els, extra) {
  const t = id => {
    const e = els.get(id)
    return e ? e.textContent : ''
  }
  const s = (id, k) => {
    const e = els.get(id)
    return e ? (e.style[k] || '') : ''
  }
  const show = id => {
    const e = els.get(id)
    return e ? e.style.display !== 'none' : false
  }
  const has = (id, c) => {
    const e = els.get(id)
    return e ? e.classList.has(c) : false
  }
  const hud = {
    floor: t('hFloor'),
    kills: t('hKill'),
    cry: t('hCry'),
    weap: t('hWeap'),
    data: t('hData'),
    hpW: s('hpBar', 'width') || '0%',
    hpTxt: t('hpTxt'),
    skName: t('skName'),
    skType: t('skType'),
    skFill: s('skFill', 'height') || '0%',
    skCd: t('skCdTxt'),
    skCdShow: show('skCdTxt'),
    skReady: has('btnSkill', 'ready'),
    sk2Name: t('sk2Name'),
    sk2Type: t('sk2Type'),
    sk2Fill: s('sk2Fill', 'height') || '0%',
    sk2Cd: t('sk2CdTxt'),
    sk2CdShow: show('sk2CdTxt'),
    sk2Ready: has('btnSkill2', 'ready'),
    jpName: t('jpName'),
    jpFill: s('jpFill', 'height') || '0%',
    jpCd: t('jpCdTxt'),
    jpCdShow: show('jpCdTxt'),
    jpReady: has('btnJump', 'ready'),
    bagCnt: t('bagCnt'),
    bagMax: t('bagMaxN'),
    dbg: t('dbg'),          // bot 调试行（?bot=1 时有值：状态/怪数/帧数/节奏）
    mute: t('btnMute') || '🔊'
  }
  if (extra) Object.assign(hud, extra)
  return { hud }
}

module.exports = { createHost, createElement, pad2 }
