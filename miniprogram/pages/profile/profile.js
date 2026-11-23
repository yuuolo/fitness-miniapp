const api = require('../../utils/api')
const sfx = require('../../utils/sfx')

// tabBar 页面只能用 switchTab 回，普通页面用 reLaunch
const TAB_PAGES = ['/pages/index/index', '/pages/moments/moments', '/pages/mine/mine']

Page({

  data: {
    avatar: '',
    nickName: '',
    phone: '',
    uploading: false,
    saving: false,
    first: false,
    // force = 被资料门禁强行拉过来的：三项不填完不让走
    force: false,
    from: '',
    gotPhone: false,
    // 还缺哪几项（avatar / nickName / phone），用于页面上的提示
    missing: [],
    missText: '',
    needAvatar: false,
    needNick: false,
    needPhone: false
  },

  onLoad(query) {
    const q = query || {}
    const force = q.force === '1'
    this.setData({
      first: q.first === '1',
      force,
      from: q.from ? decodeURIComponent(q.from) : ''
    })
    if (force) wx.setNavigationBarTitle({ title: '完善资料' })

    // 打开就用服务端最新资料回填，保证「获取更新」
    api.call('home', {}, { silent: true }).then(res => {
      this.applyMe((res && res.me) || {})
    }, () => {})
  },

  applyMe(me) {
    const v = {
      avatar: me.avatar || '',
      nickName: me.nickName || '',
      phone: me.phone || ''
    }
    this.setData({
      avatar: v.avatar,
      nickName: v.nickName,
      phone: v.phone,
      gotPhone: !!v.phone
    })
    this.paintMissing(me.profileMissing || this.missingOf(v))
  },

  // 把「还缺什么」摊平成页面能直接渲染的字段（WXML 里不能调方法）
  paintMissing(list) {
    const keys = list || []
    const labels = { avatar: '头像', nickName: '昵称', phone: '手机号' }
    this.setData({
      missing: keys,
      missText: keys.map(k => labels[k] || k).join('、'),
      needAvatar: keys.indexOf('avatar') >= 0,
      needNick: keys.indexOf('nickName') >= 0,
      needPhone: keys.indexOf('phone') >= 0
    })
  },

  // 本地算一遍缺项，服务端没返回 profileMissing 时也有提示
  missingOf(v) {
    const miss = []
    if (!String(v.avatar || '').trim()) miss.push('avatar')
    if (!String(v.nickName || '').trim()) miss.push('nickName')
    if (!/^1\d{10}$/.test(String(v.phone || '').trim())) miss.push('phone')
    return miss
  },

  // 微信「头像昵称填写能力」：用户点一下才会把头像给到小程序
  onChooseAvatar(e) {
    const url = e.detail && e.detail.avatarUrl
    if (!url) return
    this.setData({ uploading: true })
    wx.showLoading({ title: '上传中', mask: true })
    const ext = (url.match(/\.[a-zA-Z0-9]+$/) || ['.jpg'])[0]
    api.upload(url, ext).then(fileID => {
      wx.hideLoading()
      this.setData({ avatar: fileID, uploading: false })
      // 选完立刻只保存头像：这时昵称/手机号可能还空着，带上空值会被整体校验拦掉
      this.savePart({ avatar: fileID })
    }, () => {
      wx.hideLoading()
      this.setData({ uploading: false })
      wx.showToast({ title: '头像上传失败', icon: 'none' })
    })
  },

  onNick(e) {
    this.setData({ nickName: e.detail.value })
  },

  onPhone(e) {
    this.setData({ phone: e.detail.value })
  },

  // 一键获取微信绑定手机号（需要小程序已认证）
  onGetPhone(e) {
    const detail = e.detail || {}
    if (!detail.code) {
      // 用户拒绝，或主体未认证 / 基础库不支持，都会走到这里
      const msg = String(detail.errMsg || '')
      if (msg.indexOf('deny') >= 0 || msg.indexOf('cancel') >= 0) {
        return wx.showToast({ title: '已取消授权', icon: 'none' })
      }
      return wx.showModal({
        title: '无法一键获取',
        content: '这个能力需要小程序完成微信认证。可以手动填写手机号，同样可以使用。',
        showCancel: false
      })
    }
    wx.showLoading({ title: '获取中', mask: true })
    api.call('bindPhone', { code: detail.code }, { silent: true }).then(me => {
      wx.hideLoading()
      this.setData({
        phone: me.phone,
        gotPhone: true
      })
      const left = me.profileMissing || this.missingOf({
        avatar: this.data.avatar, nickName: this.data.nickName, phone: me.phone
      })
      this.paintMissing(left)
      wx.showToast({ title: '手机号已获取' })
      // 三项都齐了才自动返回；还缺头像/昵称就留在本页继续补，避免回去又被门禁拉回来
      if (!this.data.force && !left.length) this.afterSaved()
    }, err => {
      wx.hideLoading()
      wx.showModal({
        title: '获取失败',
        content: (err && err.message ? err.message + '。' : '') + '可以直接手动填写手机号。',
        showCancel: false
      })
    })
  },

  // 局部保存：只提交传进来的字段，不校验其它项（选完头像自动存）
  savePart(patch) {
    return api.call('updateProfile', patch, { silent: true }).then(me => {
      if (me && me.profileMissing) this.paintMissing(me.profileMissing)
      else this.paintMissing(this.missingOf({
        avatar: this.data.avatar, nickName: this.data.nickName, phone: this.data.phone
      }))
      return me
    }, () => null)
  },

  save() {
    if (this.data.saving || this.data.uploading) return
    const avatar = String(this.data.avatar || '').trim()
    const nickName = String(this.data.nickName || '').trim()
    const phone = String(this.data.phone || '').trim()

    // 三项都必须有，逐项说清楚缺什么
    const miss = this.missingOf({ avatar, nickName, phone })
    if (miss.length) {
      const labels = { avatar: '头像', nickName: '昵称', phone: '手机号' }
      return wx.showToast({ title: '请先填写' + miss.map(k => labels[k]).join('、'), icon: 'none' })
    }

    this.setData({ saving: true })
    api.call('updateProfile', { nickName, phone, avatar }, { loading: '保存中' })
      .then(me => {
        this.setData({ saving: false })
        this.paintMissing((me && me.profileMissing) || this.missingOf({ avatar, nickName, phone }))
        this.afterSaved()
      }, () => this.setData({ saving: false }))
  },

  afterSaved() {
    sfx.playSave()
    wx.showToast({ title: '已保存' })
    setTimeout(() => this.leave(), 600)
  },

  // 保存成功后去哪儿：强制模式回原来那页，普通模式返回上一页
  leave() {
    if (!this.data.force) return this.back()
    const from = this.data.from
    const target = from && from.indexOf('/pages/profile/profile') !== 0 ? from : '/pages/index/index'
    const clean = target.split('?')[0]
    if (TAB_PAGES.indexOf(clean) >= 0) return wx.switchTab({ url: clean })
    wx.reLaunch({ url: target })
  },

  back() {
    const pages = getCurrentPages()
    if (pages.length > 1) wx.navigateBack()
    else wx.switchTab({ url: '/pages/index/index' })
  },

  later() {
    if (this.data.force) return
    this.back()
  }
})
