// 肉鸽小游戏《炼体者》入口页
//
// 链路：小程序签 5 分钟一次性 game_token → web-view 打开 https://<域名>/game/?t=…
//       H5 拿票换 2 小时 game_session，之后所有数据请求带 session。
// 这里不做任何游戏逻辑，只负责「拿到带票地址」和异常兜底。
const api = require('../../utils/api')

Page({
  data: {
    stage: 'intro',       // intro → play（web-view 全屏）
    url: '',
    tokenLeft: 0,         // 票据剩余秒数（提示用）
    err: '',
    busy: false
  },

  onLoad() {
    this.mint()
  },

  onShow() {
    // 票 5 分钟一次性：停在介绍页太久再进来，重新签一张，避免点进去才发现过期
    if (this.data.stage === 'intro' && this.data.url && Date.now() - (this._mintAt || 0) > 240e3) {
      this.mint()
    }
  },

  onUnload() {
    if (this._timer) clearInterval(this._timer)
  },

  mint() {
    if (this.data.busy) return
    this.setData({ busy: true, err: '' })
    api.call('gameTokenMint', {}, { silent: true }).then(r => {
      if (!r || !r.url) throw new Error('游戏地址未配置')
      this._mintAt = Date.now()
      this._ttl = Number(r.ttl) || 300
      this.setData({ url: r.url, busy: false, tokenLeft: this._ttl })
      this.tick()
      // 只在介绍页倒计时；已经进游戏就交给 H5 自己管会话
      if (this._timer) clearInterval(this._timer)
      this._timer = setInterval(() => {
        if (this.data.stage !== 'intro') return
        const left = Math.max(0, this._ttl - Math.round((Date.now() - this._mintAt) / 1000))
        this.setData({ tokenLeft: left })
        if (left === 0) { clearInterval(this._timer); this._timer = null }
      }, 1000)
    }).catch(e => {
      this.setData({ busy: false, err: e.message || '暂时无法进入游戏' })
    })
  },

  tick() {
    const left = Math.max(0, this._ttl - Math.round((Date.now() - this._mintAt) / 1000))
    this.setData({ tokenLeft: left })
  },

  retry() {
    this.mint()
  },

  enter() {
    if (!this.data.url) { this.mint(); return }
    if (this.data.tokenLeft <= 0) {
      wx.showToast({ title: '票据已过期，正在重新签发', icon: 'none' })
      this.mint()
      return
    }
    // 会话密钥在地址栏里只出现一次（H5 换完立即 replaceState 抹掉）
    this.setData({ stage: 'play' })
  },

  back() {
    wx.navigateBack({ delta: 1 })
  },

  // web-view 内部报错（域名未配置/证书问题）时，退回介绍页并给出可执行的提示
  onWebError(e) {
    console.error('web-view error', e && e.detail)
    this.setData({ stage: 'intro', err: '页面加载失败：请确认 gym.novrein.com 已加入小程序业务域名' })
  },

  copyUrl() {
    if (!this.data.url) return
    wx.setClipboardData({
      data: this.data.url,
      success: () => wx.showToast({ title: '链接已复制（5 分钟内有效）', icon: 'none' })
    })
  }
})
