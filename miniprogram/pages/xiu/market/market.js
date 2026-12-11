// 炼体宗 · 青石坊市（NPC 善恶商铺 + 同门交易行 + 流派每日互助）
const api = require('../../../utils/api')

Page({
  data: {
    tab: 'shop',        // shop / trade / aid
    loaded: false,
    err: '',
    busy: '',
    isTest: false,
    realmName: '',
    karma: 0,
    stones: 0,
    herbs: 0,
    scrolls: 0,
    vendors: [],
    listings: [],
    bagItems: [],
    aid: null,
    // 上架表单
    sellOpen: false,
    sellKind: 'herbs',
    sellKey: 'herbs',
    sellQty: '1',
    sellPrice: '20',
    danOpts: [],
    fuOpts: []
  },

  onShow() { this.load() },

  applyView(d, extra) {
    const danNames = { huichun: '回春丹', kuangbao: '赤焰狂体丹', huxin: '玄甲护心丹' }
    const fuNames = { leihuo: '天雷火符', jindun: '金刚护身符', zhenyao: '镇妖定身符' }
    const danOpts = Object.keys(d.danPouch || {}).map(k => ({ key: k, name: danNames[k] || k, count: d.danPouch[k] }))
    const fuOpts = Object.keys(d.fuPouch || {}).map(k => ({ key: k, name: fuNames[k] || k, count: d.fuPouch[k] }))
    this.setData(Object.assign({ loaded: true, err: '', danOpts, fuOpts }, d, extra || {}))
  },

  load() {
    api.call('xiuMarket').then(d => {
      this.applyView(d)
    }).catch(e => {
      this.setData({ loaded: true, err: (e && e.message) || '青石坊市暂未开放' })
    })
  },

  tapTab(e) {
    this.setData({ tab: e.currentTarget.dataset.t })
  },

  talkVendor(e) {
    const npc = e.currentTarget.dataset.npc || 'laozhe'
    wx.navigateTo({ url: '/pages/xiu/legacy/legacy?tab=npc&npc=' + npc })
  },

  buyNpc(e) {
    const key = e.currentTarget.dataset.key
    const name = e.currentTarget.dataset.name
    const price = e.currentTarget.dataset.price
    if (!key || this.data.busy) return
    wx.showModal({
      title: '购买 ' + name,
      content: '确认消耗 ' + price + ' 灵石购买「' + name + '」？',
      confirmText: '购买',
      success: r => {
        if (!r.confirm) return
        this.setData({ busy: 'npc:' + key })
        api.call('xiuMarketNpcBuy', { key }).then(d => {
          this.applyView(d, { busy: '' })
          const extra = d.gotItem ? '（获得 ' + d.gotItem.qualityName + '·' + d.gotItem.name + '）' : ''
          wx.showToast({ title: '已购入' + extra, icon: 'success' })
        }).catch(err => {
          this.setData({ busy: '' })
          wx.showToast({ title: (err && err.message) || '购买失败', icon: 'none' })
        })
      }
    })
  },

  toggleSell() {
    this.setData({ sellOpen: !this.data.sellOpen })
  },

  pickSellKind(e) {
    const k = e.currentTarget.dataset.k
    let key = 'herbs'
    if (k === 'dan') key = (this.data.danOpts[0] && this.data.danOpts[0].key) || ''
    else if (k === 'fu') key = (this.data.fuOpts[0] && this.data.fuOpts[0].key) || ''
    else if (k === 'item') key = (this.data.bagItems[0] && this.data.bagItems[0].id) || ''
    this.setData({ sellKind: k, sellKey: key, sellQty: '1' })
  },

  pickSellKey(e) {
    this.setData({ sellKey: e.currentTarget.dataset.key })
  },

  onQtyInput(e) { this.setData({ sellQty: e.detail.value }) },
  onPriceInput(e) { this.setData({ sellPrice: e.detail.value }) },

  submitSell() {
    if (this.data.busy) return
    const { sellKind, sellKey, sellQty, sellPrice } = this.data
    if (!sellKey) { wx.showToast({ title: '没有可上架的对应物品', icon: 'none' }); return }
    const price = parseInt(sellPrice, 10) || 0
    const qty = sellKind === 'item' ? 1 : (parseInt(sellQty, 10) || 1)
    this.setData({ busy: 'sell' })
    api.call('xiuMarketList', { kind: sellKind, itemKey: sellKey, qty, price }).then(d => {
      this.applyView(d, { busy: '', sellOpen: false })
      wx.showToast({ title: '已上架寄售', icon: 'success' })
    }).catch(err => {
      this.setData({ busy: '' })
      wx.showToast({ title: (err && err.message) || '上架失败', icon: 'none' })
    })
  },

  cancelListing(e) {
    const id = e.currentTarget.dataset.id
    if (!id || this.data.busy) return
    this.setData({ busy: 'c:' + id })
    api.call('xiuMarketCancel', { id }).then(d => {
      this.applyView(d, { busy: '' })
      wx.showToast({ title: '已撤回并退回物品', icon: 'success' })
    }).catch(err => {
      this.setData({ busy: '' })
      wx.showToast({ title: (err && err.message) || '撤回失败', icon: 'none' })
    })
  },

  buyListing(e) {
    const id = e.currentTarget.dataset.id
    const name = e.currentTarget.dataset.name
    const price = e.currentTarget.dataset.price
    if (!id || this.data.busy) return
    wx.showModal({
      title: '同门交易',
      content: '确认花 ' + price + ' 灵石买下「' + name + '」？',
      confirmText: '买下',
      success: r => {
        if (!r.confirm) return
        this.setData({ busy: 'b:' + id })
        api.call('xiuMarketBuy', { id }).then(d => {
          this.applyView(d, { busy: '' })
          wx.showToast({ title: '成交！已入囊中', icon: 'success' })
        }).catch(err => {
          this.setData({ busy: '' })
          wx.showToast({ title: (err && err.message) || '购买失败', icon: 'none' })
        })
      }
    })
  },

  aidPeer(e) {
    const pid = e.currentTarget.dataset.pid
    if (!pid || this.data.busy) return
    this.setData({ busy: 'a:' + pid })
    api.call('xiuSchoolAid', { target: pid }).then(d => {
      this.applyView(d, { busy: '' })
      const msg = d.rewardStones > 0 ? (d.aidName + '成功！灵石 +' + d.rewardStones + ' · 善恶 +1') : (d.aidName + '成功！')
      wx.showToast({ title: msg, icon: 'none', duration: 2200 })
    }).catch(err => {
      this.setData({ busy: '' })
      wx.showToast({ title: (err && err.message) || '互助失败', icon: 'none' })
    })
  }
})
