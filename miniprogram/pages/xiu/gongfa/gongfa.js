// 炼体宗 · 三期战斗功法（领悟 / 切换主修 / 精进升级 1~5 级）
const api = require('../../../utils/api')

Page({
  data: {
    loaded: false,
    err: '',
    busy: '',
    realm: 0,
    realmName: '',
    stones: 0,
    activeKey: '',
    active: null,
    maxLv: 5,
    list: []
  },

  onShow() {
    this.load()
  },

  load() {
    api.call('xiuGongfa').then(d => {
      this.setData(Object.assign({ loaded: true, err: '' }, d))
    }).catch(e => {
      this.setData({ loaded: true, err: (e && e.message) || '功法阁暂未开放' })
    })
  },

  learnOrEquip(e) {
    const key = e.currentTarget.dataset.key
    const item = (this.data.list || []).find(x => x.key === key)
    if (!item || this.data.busy || !item.unlocked || item.active) return
    const run = () => {
      this.setData({ busy: key })
      api.call('xiuGongfaLearn', { key }).then(d => {
        this.setData(Object.assign({ busy: '' }, d))
        wx.showToast({ title: d.switched ? '已换为主修' : '领悟成功', icon: 'success' })
      }).catch(err => {
        this.setData({ busy: '' })
        wx.showToast({ title: (err && err.message) || '操作失败', icon: 'none' })
      })
    }
    if (!item.learned && item.cost > 0) {
      wx.showModal({
        title: '领悟' + item.name,
        content: '消耗 ' + item.cost + ' 灵石领悟并设为主修功法？已领悟的功法随时免费切换、保留等级。',
        confirmText: '领悟',
        success: r => { if (r.confirm) run() }
      })
    } else {
      run()
    }
  },

  upgrade(e) {
    const key = e.currentTarget.dataset.key
    const item = (this.data.list || []).find(x => x.key === key)
    if (!item || this.data.busy || !item.learned || item.maxed) return
    wx.showModal({
      title: '精进' + item.name,
      content: '消耗 ' + item.upgradeCost + ' 灵石精进至 ' + (item.level + 1) + ' 级？\n升级后：' + item.nextText,
      confirmText: '精进',
      success: r => {
        if (!r.confirm) return
        this.setData({ busy: 'up:' + key })
        api.call('xiuGongfaUpgrade', { key }).then(d => {
          this.setData(Object.assign({ busy: '' }, d))
          wx.showToast({ title: '已精进至 ' + d.level + ' 级', icon: 'success' })
        }).catch(err => {
          this.setData({ busy: '' })
          wx.showToast({ title: (err && err.message) || '精进失败', icon: 'none' })
        })
      }
    })
  }
})
