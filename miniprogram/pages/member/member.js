const api = require('../../utils/api')
// 六边形能力图：和首页共用一套取值规则，这里画两条（我 + TA）
const radar = require('../../utils/radar')

// 比对页的配色和首页对调：对方用主色橙，我用辅色蓝（图例与表格列序一致：左 TA 右我）
const PK_COLOR_THEIRS = radar.COLOR_ME
const PK_COLOR_ME = radar.COLOR_OTHER

// 设备报告里的指标，有值才显示
const METRICS = [
  { key: 'weight', name: '体重', unit: 'kg' },
  { key: 'bodyFat', name: '体脂率', unit: '%' },
  { key: 'muscle', name: '肌肉量', unit: 'kg' },
  { key: 'muscleRate', name: '肌肉率', unit: '%' },
  { key: 'protein', name: '蛋白质量', unit: 'kg' },
  { key: 'water', name: '体水分量', unit: 'kg' },
  { key: 'boneMass', name: '骨盐量', unit: 'kg' },
  { key: 'fatMass', name: '脂肪量', unit: 'kg' },
  { key: 'skeletalMuscle', name: '骨骼肌量', unit: 'kg' },
  { key: 'visceral', name: '内脏脂肪', unit: '级' },
  { key: 'heartRate', name: '心率', unit: '次/分' },
  { key: 'bmi', name: 'BMI', unit: '' },
  { key: 'waistHipRatio', name: '腰臀比', unit: '' },
  { key: 'bodyAge', name: '身体年龄', unit: '岁' },
  { key: 'bmr', name: '基础代谢', unit: 'kcal' },
  { key: 'fatFreeMass', name: '去脂体重', unit: 'kg' }
]

// ---------- 和「我」对比 ----------
// dir: high 越高越好 / low 越低越好 / none 只显示差值不分胜负
const PK_METRICS = [
  { key: 'weight', name: '体重', unit: 'kg', dir: 'none' },
  { key: 'bodyFat', name: '体脂率', unit: '%', dir: 'low' },
  { key: 'muscle', name: '肌肉量', unit: 'kg', dir: 'high' },
  { key: 'skeletalMuscle', name: '骨骼肌量', unit: 'kg', dir: 'high' },
  { key: 'visceral', name: '内脏脂肪', unit: '级', dir: 'low' },
  { key: 'bmi', name: 'BMI', unit: '', dir: 'none' },
  { key: 'score', name: '身体评分', unit: '分', dir: 'high' }
]

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10
}

// 生成对比数据；两边都要有最新身体数据才有意义
function buildPk(mine, theirs) {
  const a = (mine && mine.latestBody) || null
  const b = (theirs && theirs.latestBody) || null
  if (!a || !b) return { ready: false, hasMine: !!a, hasTheirs: !!b }

  const rows = []
  let myWins = 0
  let theirWins = 0
  for (const m of PK_METRICS) {
    const av = m.key === 'score' ? a.score : a[m.key]
    const bv = m.key === 'score' ? b.score : b[m.key]
    if (av == null || bv == null || av === '' || bv === '') continue
    const diff = round1(Number(bv) - Number(av))      // 对方 - 我
    let win = ''                                      // '' 不计胜负 / 'me' / 'them' / 'tie'
    if (m.dir === 'high') {
      win = diff > 0.05 ? 'them' : (diff < -0.05 ? 'me' : 'tie')
    } else if (m.dir === 'low') {
      win = diff < -0.05 ? 'them' : (diff > 0.05 ? 'me' : 'tie')
    }
    if (win === 'me') myWins++
    else if (win === 'them') theirWins++
    rows.push({
      key: m.key,
      name: m.name,
      unit: m.unit,
      dir: m.dir,
      mine: av,
      theirs: bv,
      diff: Math.abs(diff),
      win,
      // 差值文本：带方向符号
      diffText: m.dir === 'none' ? (diff === 0 ? '一样' : (diff > 0 ? 'TA 多 ' + Math.abs(diff) : '我多 ' + Math.abs(diff)))
        : (win === 'tie' ? '持平' : (win === 'me' ? '我胜 ' + Math.abs(diff) : 'TA 胜 ' + Math.abs(diff)))
    })
  }

  const myScore = a.score == null ? 0 : a.score
  const theirScore = b.score == null ? 0 : b.score

  // 六边形：两张图叠在一张里，TA 画在下层、我画在上层，用颜色区分
  // 比对页配色与首页相反：对方用主色（橙），我用辅色（蓝），以图例为准
  let radarSvg = ''
  let radarEstimated = false
  try {
    const theirsAxes = radar.axesOf(theirs)
    const mineAxes = radar.axesOf(mine)
    radarEstimated = theirsAxes.estimated || mineAxes.estimated
    if (!theirsAxes.empty || !mineAxes.empty) {
      radarSvg = radar.toSvg([
        { values: theirsAxes.values, color: PK_COLOR_THEIRS, fillOpacity: 0.16 },
        { values: mineAxes.values, color: PK_COLOR_ME, fillOpacity: 0.22 }
      ], { size: 150, font: 12 })
    }
  } catch (e) {}

  return {
    ready: rows.length > 0,
    hasMine: true,
    hasTheirs: true,
    rows,
    myWins,
    theirWins,
    myScore,
    theirScore,
    scoreGap: round1(theirScore - myScore),
    verdict: myScore === theirScore ? 'tie' : (myScore > theirScore ? 'me' : 'them'),
    myDate: a.date || '',
    theirDate: b.date || '',
    radar: radarSvg,
    radarEstimated
  }
}

Page({
  data: {
    loaded: false,
    openid: '',
    member: null,
    f: null,
    hasBody: false,
    score: 0,
    scoreDetail: [],
    metrics: [],
    bestList: [],
    strengthList: [],
    bodyList: [],
    actList: [],
    showAllHistory: false,
    pk: null
  },

  onLoad(query) {
    this.setData({ openid: (query && query.openid) || '' })
    this.load()
  },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh(), () => wx.stopPullDownRefresh())
  },

  load() {
    const openid = this.data.openid
    if (!openid) {
      return Promise.resolve().then(() => this.setData({ loaded: true }))
    }
    wx.showLoading({ title: '加载中', mask: true })
    return Promise.all([
      api.call('memberProfile', { openid }, { silent: true }),
      api.call('memberFitness', { openid }, { silent: true }).catch(() => null),
      // 自己的最新身体数据，用来和对方 PK
      api.call('myFitness', {}, { silent: true }).catch(() => null)
    ]).then(([member, f, mine]) => {
      wx.hideLoading()
      wx.setNavigationBarTitle({ title: (member && member.nickName) || '会员资料' })
      const latest = (f && f.latestBody) || null
      const history = (f && f.bodyHistory) || []
      this.setData({
        loaded: true,
        member,
        f,
        pk: member && member.isMe ? null : buildPk(mine, f),
        hasBody: !!latest,
        score: latest && latest.score != null ? latest.score : 0,
        scoreDetail: (latest && latest.detail) || [],
        metrics: latest ? METRICS.filter(m => latest[m.key] != null && latest[m.key] !== '').map(m => ({
          key: m.key, name: m.name, unit: m.unit, value: latest[m.key]
        })) : [],
        bestList: ((f && f.lifts) || []).map(l => {
          const b = f.bestLift[l.key]
          return { key: l.key, name: l.name, oneRM: b ? b.oneRM : 0, has: !!b }
        }),
        // 力量成绩历史：所有会员都能看，每条带当时的视频
        strengthList: ((f && f.strengthHistory) || []).map(s => {
          const l = ((f && f.lifts) || []).find(x => x.key === s.lift) || {}
          const best = f && f.bestLift ? f.bestLift[s.lift] : null
          return {
            id: s._id,
            liftName: l.name || s.lift,
            isReps: l.metric === 'reps',
            date: s.date,
            weight: s.weight,
            reps: s.reps,
            oneRM: s.oneRM,
            videoUrl: s.videoUrl || '',
            isBest: !!(best && Number(best.oneRM) === Number(s.oneRM))
          }
        }),
        actList: ((f && f.activity) || []).map(a => {
          const names = { walk: '步行', run: '跑步', cycling: '骑行', swim: '游泳', strength: '力量训练', class: '团课', other: '其他' }
          const parts = []
          if (a.distance > 0) parts.push(a.distance + ' 公里')
          if (a.duration > 0) parts.push(a.duration + ' 分钟')
          if (a.steps > 0) parts.push(a.steps + ' 步')
          if (a.calories > 0) parts.push(a.calories + ' 千卡')
          return { id: a._id, date: a.date, typeName: names[a.type] || '运动', detail: parts.join(' · ') }
        }),
        bodyList: history.map(b => ({
          id: b._id,
          date: b.date,
          weight: b.weight == null ? '-' : b.weight,
          bodyFat: b.bodyFat == null ? '-' : b.bodyFat,
          muscle: b.muscle == null ? '-' : b.muscle,
          bmi: b.bmi == null ? '-' : b.bmi,
          score: b.score == null ? '-' : b.score,
          reportImage: b.reportImage || ''
        }))
      })
    }).catch(err => {
      wx.hideLoading()
      this.setData({ loaded: true })
      wx.showToast({ title: err.message || '加载失败', icon: 'none' })
    })
  },

  // 报告图全屏查看
  previewReport(e) {
    const src = (e && e.currentTarget && e.currentTarget.dataset.src) ||
      (this.data.f && this.data.f.latestBody && this.data.f.latestBody.reportImage)
    if (!src) return
    wx.previewImage({ current: src, urls: [src] })
  },

  toggleHistory() {
    this.setData({ showAllHistory: !this.data.showAllHistory })
  },

  // 力量成绩对应的视频（任何会员都能看）
  playStrengthVideo(e) {
    const src = e && e.currentTarget && e.currentTarget.dataset.src
    if (!src) return
    wx.previewMedia({ sources: [{ url: src, type: 'video' }] })
  }
})
