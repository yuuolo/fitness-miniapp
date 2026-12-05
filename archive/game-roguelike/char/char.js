// 角色档案：装备衣柜持久化展示 + 会员间角色对比
// 数据源 wardrobeBoard（服务端聚合：member_wardrobe × members 身体评分）
const api = require('../../../utils/api')
const SP = require('../engine/sprites.js')   // 与游戏同源 hero() 绘制

// 词缀 → 视觉部位（与引擎 GEAR_SLOT 一致）
const GEAR_SLOT = {
  regen: 'head', luck: 'head',
  critd: 'chest',
  'aspd%': 'waist', 'atk%': 'waist', dr: 'waist',
  'hp%': 'wrist', 'spd%': 'wrist', range: 'wrist',
  leech: 'feet', crit: 'feet', cry: 'feet'
}
function gearVisualsOf (eq) {
  const g = {}
  for (const it of eq || []) {
    const s = GEAR_SLOT[it.k]
    if (s && !g[s]) g[s] = it.c
  }
  return g
}

Page({
  data: {
    me: null,
    others: [],
    loaded: false,
    err: ''
  },

  onShow() { this.load() },
  onPullDownRefresh() { this.load().then(() => wx.stopPullDownRefresh()).catch(() => wx.stopPullDownRefresh()) },

  async load() {
    try {
      const d = await api.call('wardrobeBoard', { silent: true })
      const rows = d.rows || []
      const mine = rows.find(r => r.mine) || null
      const others = rows.filter(r => !r.mine).map((r, i) => Object.assign({}, r, { rank: i + 1, eqCount: (r.eq || []).length }))
      this.setData({ me: mine, others, loaded: true, err: '' })
      if (mine) this.paintDoll(mine)
      else this._doll = null
    } catch (e) {
      this.setData({ loaded: true, err: e.message || '加载失败' })
    }
  },

  // 本人角色预览：hero() + 装备外观（与游戏内同一套绘制），呼吸动画
  paintDoll(me) {
    wx.createSelectorQuery().in(this)
      .select('#charDoll').fields({ node: true, size: true })
      .exec(res => {
        const r = res && res[0]
        if (!r || !r.node) return
        const node = r.node
        const w = r.width || 115, h = r.height || 150
        node.width = w * 2; node.height = h * 2   // 2 倍超采样
        const c = node.getContext('2d')
        const view = me.view || { fat: 0.4, muscle: 0.55, sex: 'm' }
        const wpn = me.weapons || {}
        const o = Object.assign({ fat: 0.4, muscle: 0.55, sex: 'm' }, view, {
          gear: gearVisualsOf(me.eq),
          weapon: (wpn.main && wpn.main.kind) || '',
          offWeapon: (wpn.off && wpn.off.kind) || ''
        })
        const draw = (t) => {
          c.setTransform(1, 0, 0, 1, 0, 0)
          c.clearRect(0, 0, node.width, node.height)
          c.setTransform(2, 0, 0, 2, 0, 0)
          c.fillStyle = 'rgba(255,255,255,0.05)'
          c.beginPath(); c.ellipse(w / 2, h * 0.94, w * 0.30, h * 0.04, 0, 0, 7); c.fill()
          try { SP.hero(c, w / 2, h * 0.56, h * 0.62, t, o) } catch (e) { /* 绘制失败不阻塞 */ }
        }
        draw(Date.now() / 1000)
        const loop = () => {
          if (this._dollStop) return
          draw(Date.now() / 1000)
          node.requestAnimationFrame(loop)
        }
        this._dollStop = false
        node.requestAnimationFrame(loop)
      })
  },

  onHide() { this._dollStop = true },
  onUnload() { this._dollStop = true }
})
