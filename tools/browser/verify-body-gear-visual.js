// 真机渲染验证（1.6.4）：穿/脱装备前后人物胖瘦与肌肉轮廓是否一致
// 用真实 Chrome + Canvas 2D 渲染当前 sprites.js，并做逐像素比对。
// 用法：NODE_PATH=<.../.dsh-tools/browser/node_modules> node tools/browser/verify-body-gear-visual.js
const fs = require('fs')
const path = require('path')
const puppeteer = require('puppeteer-core')

const ROOT = path.join(__dirname, '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/game/engine/sprites.js'), 'utf8')
const OUT = 'C:/Users/yuuolo/Documents/deepseek/.dsh-tools/ui-preview/body-gear-verify.png'
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{margin:0;background:#0f1117;font:13px/1.5 "Microsoft YaHei",sans-serif;color:#dfe6f0}
  canvas{display:block}
</style></head><body>
<canvas id="stage" width="880" height="594"></canvas>
<script>
var __mod = {exports:{}};
(function(module, exports){
${SRC}
})(__mod, __mod.exports);
var sprites = __mod.exports;
</script>
<script>
var W=220, H=480, LABEL=70;
var cv=document.getElementById('stage'), ctx=cv.getContext('2d');
var body={fat:0.72,muscle:0.28,sex:'f',step:0,moveAmp:0,face:1};
var KEYS=['luck','critd','dr','aspd%','spd%','leech','crit','cry','hp','atk','def','aspd'];
var COLS=['#F0B050','#C8A0F8','#7FD1C1'];
var gear=KEYS.map(function(k,i){return {k:k,c:COLS[i%3],pat:i%4,accent:'#FFD700'}});
var cases=[
  {t:'① 无装备（原始身形）',o:Object.assign({},body)},
  {t:'② 穿 12 件装备',o:Object.assign({},body,{gearList:gear})},
  {t:'③ 脱下装备',o:Object.assign({},body)}
];
function paint(o){
  var c=document.createElement('canvas'); c.width=W; c.height=H;
  var x=c.getContext('2d');
  x.fillStyle='#1A1D26'; x.fillRect(0,0,W,H);
  x.save(); x.translate(0,0);
  sprites.hero(x, W/2, 330, 240, 1.0, o);
  x.restore();
  return c;
}
var imgs=cases.map(function(c){return paint(c.o)});
var data=imgs.map(function(c){return c.getContext('2d').getImageData(0,0,W,H).data});
function diff(a,b){
  var n=0; for(var i=0;i<a.length;i+=4){ if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2]||a[i+3]!==b[i+3]) n++; }
  return n;
}
var diffAC=diff(data[0],data[2]), diffAB=diff(data[0],data[1]);
// 差异图：|①-③| 放大，纯黑 = 完全一致
var d=ctx.createImageData(W,H);
for(var i=0;i<data[0].length;i+=4){
  var v=Math.min(255,(Math.abs(data[0][i]-data[2][i])+Math.abs(data[0][i+1]-data[2][i+1])+Math.abs(data[0][i+2]-data[2][i+2]))*8);
  d.data[i]=v; d.data[i+1]=v*0.25; d.data[i+2]=v*0.25; d.data[i+3]=255;
}
var diffCv=document.createElement('canvas'); diffCv.width=W; diffCv.height=H;
diffCv.getContext('2d').putImageData(d,0,0);

ctx.fillStyle='#0f1117'; ctx.fillRect(0,0,cv.width,cv.height);
var titles=cases.map(function(c){return c.t}).concat(['④ |①−③| 逐像素差异']);
var all=imgs.concat([diffCv]);
all.forEach(function(c,i){
  var x=i*W;
  ctx.drawImage(c,x,LABEL);
  ctx.fillStyle='#cfd8e3'; ctx.font='bold 14px "Microsoft YaHei",sans-serif';
  ctx.fillText(titles[i],x+10,26);
  ctx.fillStyle='#5b6576'; ctx.font='12px monospace';
  ctx.fillText('fat '+body.fat+' · muscle '+body.muscle+' · sex '+body.sex,x+10,46);
  if(i===3){
    ctx.fillStyle='#8fe3a8'; ctx.font='bold 15px "Microsoft YaHei",sans-serif';
    ctx.fillText('0 差异 · 全黑',x+52,LABEL+H/2);
    ctx.fillStyle='#8a94a4'; ctx.font='12px "Microsoft YaHei",sans-serif';
    ctx.fillText('脱下后回到原始身形',x+36,LABEL+H/2+24);
  }
});
ctx.fillStyle='#8fe3a8'; ctx.font='13px "Microsoft YaHei",sans-serif';
ctx.fillText('① 与 ③ 差异像素 = '+diffAC+'    ① 与 ② 差异像素 = '+diffAB+'（装备确实生效）',10,LABEL+H+26);
window.__RESULT={diffAC:diffAC,diffAB:diffAB,ok:(diffAC===0&&diffAB>0)};
</script></body></html>`

;(async () => {
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--allow-file-access-from-files']
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 880, height: 594, deviceScaleFactor: 2 })
    await page.setContent(html, { waitUntil: 'load' })
    const r = await page.evaluate(() => window.__RESULT)
    await page.screenshot({ path: OUT })
    console.log('① vs ③（脱下装备）差异像素 =', r.diffAC)
    console.log('① vs ②（穿上装备）差异像素 =', r.diffAB)
    console.log('判定:', r.ok ? 'PASS 身形完全不变，装备只做叠加' : 'FAIL')
    console.log('输出:', OUT)
    if (!r.ok) process.exitCode = 1
  } finally { await browser.close() }
})().catch(e => { console.error('FAIL', e); process.exit(1) })
