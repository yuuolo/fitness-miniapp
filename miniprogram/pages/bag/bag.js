// 炼体宗 · 储物袋：五个部位的法宝穿戴、卸下、分解（法宝来自秘境）
const api = require('../../utils/api')

Page({
  data: { b: null, busy: false, base: '' },

  onShow() { this.setData({ base: api.base() }); this.load() },

  load() {
    return api.call('xiuBag', {}, { silent: !!this.data.b }).then(b => {
      this.setData({ b })
      if (b.migrated) wx.showModal({ title: '旧装备熔炼', content: '你在旧版闯关里穿的 ' + b.migrated + ' 件装备，已经熔炼成同部位、同品质的法宝，放进了储物袋。', showCancel: false })
    }, () => {})
  },

  apply(p) {
    this.setData({ busy: true })
    return p.then(b => { this.setData({ b, busy: false }); return b }, err => {
      this.setData({ busy: false })
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    })
  },

  equip(e) {
    if (this.data.busy) return
    this.apply(api.call('xiuItemEquip', { id: e.currentTarget.dataset.id }, { silent: true })).then(b => { if (b) wx.showToast({ title: '已穿上' }) })
  },

  unequip(e) {
    if (this.data.busy || !Number(e.currentTarget.dataset.has)) return
    this.apply(api.call('xiuItemUnequip', { slot: e.currentTarget.dataset.slot }, { silent: true }))
  },

  salvage(e) {
    const d = e.currentTarget.dataset
    if (this.data.busy) return
    wx.showModal({
      title: '分解' + d.name + '？',
      content: '分解后得灵石 ' + d.stones + '，法宝就没了。',
      confirmText: '分解',
      confirmColor: '#E05A4E',
      success: r => {
        if (!r.confirm) return
        this.apply(api.call('xiuItemSalvage', { ids: [d.id] }, { silent: true })).then(b => { if (b && b.salvaged) wx.showToast({ title: '灵石 +' + b.salvaged.stones, icon: 'none' }) })
      }
    })
  },

  // 一键分解所有凡品
  salvageLow() {
    const b = this.data.b
    const ids = (b && b.items || []).filter(i => i.quality === 0).map(i => i.id)
    if (!ids.length) { wx.showToast({ title: '没有凡品可分解', icon: 'none' }); return }
    wx.showModal({
      title: '分解全部凡品',
      content: '共 ' + ids.length + ' 件，得灵石 ' + ids.length * 5 + '。',
      confirmText: '分解',
      success: r => {
        if (!r.confirm) return
        this.apply(api.call('xiuItemSalvage', { ids }, { silent: true })).then(nb => { if (nb && nb.salvaged) wx.showToast({ title: '灵石 +' + nb.salvaged.stones, icon: 'none' }) })
      }
    })
  },

  goMijing() { wx.redirectTo({ url: '/pages/mijing/mijing' }) }
})
