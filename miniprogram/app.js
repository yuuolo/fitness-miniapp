// 后端已迁到自建服务器 https://gym.novrein.com（见 deploy/README.md）
// 这里不再需要 wx.cloud.init；订阅消息模板 ID 仍在小程序后台配置后填到 config.local.js
const config = require('./config')
const subscribe = require('./utils/subscribe')
const report = require('./utils/report')

App({
  globalData: {
    config
  },

  onLaunch() {
    // 错误报告：脚本报错、卡顿、内存告警、登录超时悄悄报给服务器（见 utils/report.js）
    report.init()
    // 预热订阅模板 ID：用户点「订阅」时要同步调用 wx.requestSubscribeMessage，
    // 中间不能夹异步请求，否则微信会报手势丢失（表现为「订阅未成功」）
    subscribe.prefetch()
  },

  onError(msg) {
    report.report('error', msg)
  },

  // 没人接的 Promise 报错：业务提示（服务端返回的「今天已经…」之类）不算程序问题
  onUnhandledRejection(r) {
    const e = r && r.reason
    if (e && e.fromApi) return
    report.report('reject', e || 'unknown')
  },

  onPageNotFound(r) {
    report.report('notfound', (r && r.path) || '')
    wx.switchTab({ url: '/pages/index/index' })
  }
})
