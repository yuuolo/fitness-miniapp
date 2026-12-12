const api = require('../../../utils/api')
const sfx = require('../../../utils/sfx')
const features = require('../../../utils/features')

Page({

  // 训练记录私密（只有本人和教练能看）：没有点赞、海报和转发
  data: { m: null, loaded: false, error: '', isStaff: false, xiuOn: false },

  onLoad(query) {
    const q = query || {}
    if (wx.hideShareMenu) wx.hideShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
    api.call('home', {}, { silent: true }).then(res => {
      const role = res.me && res.me.role
      if (res && res.features) features.set(res.features)
      this.setData({
        isStaff: !!role && role !== 'member',
        xiuOn: features.enabled('xiuxian')
      })
    }, () => {})
    // 旧海报上的小程序码扫进来：scene 形如 s=xxxxxxxxxx（只有本人和教练打得开）
    if (q.scene) {
      const scene = decodeURIComponent(q.scene)
      const short = scene.replace(/^.*?s=/, '')
      if (!short) {
        this.setData({ loaded: true, error: '小程序码无效' })
        return
      }
      api.call('momentByShort', { short }).then(m => {
        this.id = m._id
        this.show(m)
        wx.setNavigationBarTitle({ title: m.authorName + ' 的训练记录' })
        this.resolveVideo(m)
      }, err => this.setData({ loaded: true, error: err.message }))
      return
    }
    this.id = q.id
    this.load()
  },

  load() {
    return api.call('momentDetail', { id: this.id }).then(m => {
      this.show(m)
      wx.setNavigationBarTitle({ title: m.authorName + ' 的训练记录' })
      this.resolveVideo(m)
    }, err => this.setData({ loaded: true, error: err.message }))
  },

  // 教练看得到哪几张是重复图
  show(m) {
    m.dupCount = (m.media || []).filter(x => x && x.dup).length
    this.setData({ m, loaded: true })
  },

  // 自建后端返回的就是 https 地址，video 组件可以直接用
  resolveVideo(m) {
    const hasVideo = (m.media || []).some(x => x.type === 'video')
    if (!hasVideo) return
    this.setData({
      m: Object.assign({}, m, {
        media: (m.media || []).map(x => x.type === 'video'
          ? Object.assign({}, x, { url: /^https?:\/\//.test(x.fileID) ? x.fileID : '' })
          : x)
      })
    })
  },

  // 点作者看会员资料
  goMember(e) {
    const openid = e.currentTarget.dataset.openid
    if (!openid) return
    wx.navigateTo({ url: '/pages/member/member?openid=' + openid })
  },

  // 教练确认这条打卡（服务端沿用点赞数据）：作者当天多得一次「教练确认」修为；再点一次撤销
  confirmCheckin() {
    const m = this.data.m
    if (!m) return
    api.call('likeMoment', { id: m._id }, { silent: true }).then(r => {
      this.setData({ m: Object.assign({}, m, { liked: r.liked, likeCount: r.likeCount }) })
      wx.showToast({ title: r.liked ? '已确认打卡' : '已撤销确认', icon: 'none' })
    }, err => wx.showToast({ title: (err && err.message) || '操作失败', icon: 'none' }))
  },

  remove() {
    wx.showModal({
      title: '删除训练记录',
      content: this.data.m.isMine ? '删除后这条记录就没有了，确定吗？' : '这是会员的训练记录，删除后对方也看不到了，确定吗？',
      confirmColor: '#d93a3a',
      success: r => {
        if (!r.confirm) return
        api.call('deleteMoment', { id: this.data.m._id }, { loading: '删除中' }).then(() => {
        sfx.playDelete()
          wx.showToast({ title: '已删除' })
          setTimeout(() => wx.navigateBack(), 500)
        })
      }
    })
  },

  // 炼体宗：教练 / 管理员把这条打卡判为无效（或撤销），作者修为自动重算
  toggleXiuVoid() {
    const m = this.data.m
    if (!m) return
    const voiding = !m.xiuVoided
    wx.showModal({
      title: voiding ? '判为无效打卡' : '撤销无效判定',
      content: voiding ? '这条记录将不再计打卡修为，作者的修为会扣回。确定吗？' : '恢复这条记录的打卡修为？',
      success: r => {
        if (!r.confirm) return
        api.call('xiuVoid', { id: m._id, void: voiding }, { loading: '处理中' }).then(() => {
          this.setData({ m: Object.assign({}, m, { xiuVoided: voiding }) })
          wx.showToast({ title: voiding ? '已判无效' : '已撤销' })
        })
      }
    })
  },

  previewMedia(e) {
    const i = Number(e.currentTarget.dataset.index)
    const md = (this.data.m.media || [])[i]
    if (!md) return
    if (md.type === 'video') {
      wx.previewMedia({ sources: [{ url: md.url || md.fileID, type: 'video' }] })
      return
    }
    wx.previewImage({
      current: md.fileID,
      urls: this.data.m.media.filter(x => x.type === 'image').map(x => x.fileID)
    })
  }
})
