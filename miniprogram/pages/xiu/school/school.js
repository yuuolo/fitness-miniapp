// 炼体宗 · 流派（二期）：剑修（万剑山剑阁）、阵修（山门藏经阁）
// 筑基起自选主修一门；入门 / 转修扣灵石（服务端 xiuSchoolJoin 算）。?s=jian|zhen 决定哪一门排在前面。
const api = require('../../../utils/api')

const PLACE = { jian: '万剑山 · 剑阁', zhen: '藏经阁 · 阵图' }

Page({
  data: {
    loaded: false,
    err: '',
    v: null,
    list: [],
    busy: ''
  },

  onLoad(q) {
    this.focus = q && (q.s === 'jian' || q.s === 'zhen') ? q.s : 'jian'
    wx.setNavigationBarTitle({ title: PLACE[this.focus] })
  },
  onShow() { this.load() },
  onPullDownRefresh() { this.load().then(() => wx.stopPullDownRefresh()) },

  show(v) {
    const list = (v.schools || []).slice().sort((a, b) => (a.key === this.focus ? -1 : 0) - (b.key === this.focus ? -1 : 0))
    this.setData({ loaded: true, err: '', v, list })
  },
  load() {
    return api.call('xiuSchool', {}, { silent: this.data.loaded }).then(v => this.show(v), err => {
      this.setData({ loaded: true, err: (err && err.message) || '没加载出来' })
    })
  },

  join(e) {
    const k = e.currentTarget.dataset.k
    const s = this.data.list.find(x => x.key === k)
    const v = this.data.v
    if (!s || !v || this.data.busy) return
    if (!v.open) { wx.showToast({ title: '到' + v.needName + '才能修', icon: 'none' }); return }
    const verb = s.switching ? '转修' : '入门'
    const price = s.cost ? '要 ' + s.cost + ' 灵石（你有 ' + v.stones + '）。' : '不收灵石。'
    const tail = s.switching ? '现在的流派会停下，以后转回来还要再付转修的灵石。' : '同时只能修一门。'
    wx.showModal({
      title: verb + s.name,
      content: '修' + s.art + verb + s.name + '，' + price + tail,
      confirmText: verb,
      success: r => {
        if (!r.confirm) return
        this.setData({ busy: k })
        api.call('xiuSchoolJoin', { school: k }).then(res => {
          this.setData({ busy: '' })
          this.show(res)
          wx.showToast({ title: '已' + verb + s.name + (res.charged ? '，灵石 -' + res.charged : ''), icon: 'none' })
        }, err => {
          this.setData({ busy: '' })
          wx.showToast({ title: (err && err.message) || verb + '没成功', icon: 'none' })
        })
      }
    })
  }
})
