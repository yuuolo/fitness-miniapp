// 炼体宗 · 法术：选带哪些法术（法术槽随境界开放）、花灵石升级、看五行相克
const api = require('../../utils/api')

const ELEM_COLOR = { 金: '#ffd66b', 木: '#8fd48a', 水: '#7ec8ff', 火: '#ff9a4d', 土: '#d9a86a' }

Page({
  data: { book: null, busy: false, ring: [] },

  onShow() { this.load() },

  load() {
    return api.call('xiuSpells', {}, { silent: !!this.data.book }).then(b => this.apply(b), () => {})
  },

  apply(b) {
    if (!b) return
    const spells = (b.spells || []).map(s => Object.assign({}, s, { color: ELEM_COLOR[s.elem] || '#ccc' }))
    const equipped = b.loadout.map(k => spells.find(s => s.key === k)).filter(Boolean)
    // 相克环：金 → 木 → 土 → 水 → 火 → 金
    const order = ['金', '木', '土', '水', '火']
    const ring = order.map(e => ({ e, color: ELEM_COLOR[e], beats: b.beats[e] }))
    const free = []
    for (let i = 0; i < b.slots - b.loadout.length; i++) free.push(i)
    this.setData({ book: Object.assign({}, b, { spells, equipped, free }), ring })
  },

  toggle(e) {
    const key = e.currentTarget.dataset.key
    const b = this.data.book
    if (!b || this.data.busy) return
    const s = b.spells.find(x => x.key === key)
    if (!s || !s.unlocked) return
    let keys = b.loadout.slice()
    if (keys.indexOf(key) >= 0) {
      if (keys.length <= 1) { wx.showToast({ title: '至少带一个法术', icon: 'none' }); return }
      keys = keys.filter(k => k !== key)
    } else {
      if (keys.length >= b.slots) { wx.showToast({ title: '法术槽已满，先卸下一个', icon: 'none' }); return }
      keys.push(key)
    }
    this.setData({ busy: true })
    api.call('xiuSpellEquip', { keys }, { silent: true }).then(nb => {
      this.setData({ busy: false })
      this.apply(nb)
    }, err => {
      this.setData({ busy: false })
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    })
  },

  upgrade(e) {
    this._doUpgrade(e.currentTarget.dataset.key, false)
  },

  upgradeScroll(e) {
    this._doUpgrade(e.currentTarget.dataset.key, true)
  },

  _doUpgrade(key, useScroll) {
    const b = this.data.book
    const s = b && b.spells.find(x => x.key === key)
    if (!s || this.data.busy) return
    if (s.level >= b.maxLv) return
    const stepPct = b.stepPct || 15
    if (useScroll) {
      if ((b.wallet.scrolls || 0) < 1) { wx.showToast({ title: '没有法术残卷了', icon: 'none' }); return }
    } else if (b.wallet.stones < s.cost) {
      wx.showToast({ title: '灵石不够：还差 ' + (s.cost - b.wallet.stones) + '。闭关、渡劫都能得灵石', icon: 'none', duration: 2500 }); return
    }
    wx.showModal({
      title: '升级' + s.name,
      content: (useScroll ? '消耗 1 卷法术残卷（免灵石）' : '花 ' + s.cost + ' 灵石') + '，升到 ' + (s.level + 1) + ' 级（效果 +' + stepPct + '%）',
      success: r => {
        if (!r.confirm) return
        this.setData({ busy: true })
        api.call('xiuSpellUpgrade', { key, useScroll }, { silent: true }).then(res => {
          this.setData({ busy: false })
          this.apply(res.book)
          wx.showToast({ title: s.name + ' 升到 ' + res.level + ' 级' })
        }, err => {
          this.setData({ busy: false })
          wx.showToast({ title: err.message || '升级失败', icon: 'none' })
        })
      }
    })
  }
})
