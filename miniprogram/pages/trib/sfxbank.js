// 战斗音效库：整个小程序共用一个 WebAudioContext，每个音效下载、解码一次后常驻，之后每一仗都复用。
//
// 为什么：以前每进一次战斗页就新建约 50 个 useWebAudioImplement 的 InnerAudioContext、离开时全部销毁。
// 苹果手机上反复建 / 毁这么多音频对象会越用越卡，打完几仗退出时整个小程序卡死（模拟器用的是电脑的音频，看不出来）。
// 现在：同一个音频环境、每个音效一份解码好的数据，播放时只建一个很轻的 BufferSource（播完自动回收）。
let ctx = null
const bufs = {}      // key -> AudioBuffer（解码好）| 'loading'
const failed = {}

function audioCtx() {
  if (ctx) return ctx
  try { if (wx.createWebAudioContext) ctx = wx.createWebAudioContext() } catch (e) { ctx = null }
  return ctx
}

// 预加载：[[key, url], ...]；已经有的不重复下
function preload(list) {
  const c = audioCtx()
  if (!c) return
  list.forEach(([key, url]) => {
    if (bufs[key] || failed[key] > 2) return
    bufs[key] = 'loading'
    wx.request({
      url, responseType: 'arraybuffer',
      success: r => {
        if (r.statusCode !== 200 || !r.data) { delete bufs[key]; failed[key] = (failed[key] || 0) + 1; return }
        try {
          c.decodeAudioData(r.data, buf => { bufs[key] = buf }, () => { delete bufs[key]; failed[key] = (failed[key] || 0) + 1 })
        } catch (e) { delete bufs[key]; failed[key] = (failed[key] || 0) + 1 }
      },
      fail: () => { delete bufs[key]; failed[key] = (failed[key] || 0) + 1 }
    })
  })
}

// 播一声：音量 vol（0~1）、播放速度 rate（顺带变音高）；还没解码好就不响
function play(key, vol, rate) {
  const c = ctx
  const b = bufs[key]
  if (!c || !b || b === 'loading') return false
  try {
    const src = c.createBufferSource()
    src.buffer = b
    if (rate && src.playbackRate) src.playbackRate.value = rate
    const g = c.createGain()
    g.gain.value = Math.max(0, Math.min(1, vol))
    src.connect(g)
    g.connect(c.destination)
    src.start()
    return true
  } catch (e) { return false }
}

// 播一声并返回可提前停止的句柄（用于蓄力音效：松手或被打断时立刻掐断）
function playStoppable(key, vol, rate) {
  const c = ctx
  const b = bufs[key]
  if (!c || !b || b === 'loading') return null
  try {
    const src = c.createBufferSource()
    src.buffer = b
    if (rate && src.playbackRate) src.playbackRate.value = rate
    const g = c.createGain()
    g.gain.value = Math.max(0, Math.min(1, vol))
    src.connect(g)
    g.connect(c.destination)
    src.start()
    return () => { try { src.stop() } catch (e) {} }
  } catch (e) { return null }
}

// 战斗页隐藏 / 退出时挂起（不销毁，下一仗直接用）；回来时恢复
function suspend() { try { if (ctx && ctx.suspend) ctx.suspend() } catch (e) {} }
function resume() { try { if (ctx && ctx.resume) ctx.resume() } catch (e) {} }

module.exports = { preload, play, playStoppable, suspend, resume }
