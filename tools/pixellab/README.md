# PixelLab 美术素材工具

炼体宗的像素美术用 [PixelLab](https://api.pixellab.ai/mcp/docs) 生成，成品放服务器
`deploy/server/public/xiu/`（小程序包里不放图）。这里是生成和打包用的脚本。

密钥只放环境变量，不要写进仓库：

```sh
export PIXELLAB_API_KEY=pixl_...
python tools/pixellab/pl.py get_balance
python tools/pixellab/pl.py search_help '{"tool":"animate_character"}'   # 任一工具的完整说明和价格，免费
```

## 纸娃娃角色（战斗页 pages/trib/fighter.js）

1. 下载：`python fetch_char.py <角色状态 id> src/bodies/<m|f>/<衣着档 0|1|2>`
   发型图层放 `src/hair/<key>/`（`<方向>.png` + `base_<方向>.png` + `body.txt`），见 build-char.py 说明。
2. 打包：`python build-char.py src deploy/server/public/xiu/char`（meta.json 的 v 自动 +1，小程序据此换缓存）
3. 检查：`python preview_char.py deploy/server/public/xiu/char idle,jab,cross preview.png`

法袍品质换色：源目录放 `recolor.json`（格式见 build-char.py），打包时生成 `<体型>/<档>q<品质>/` 换色版；
服务端战斗参数 `look.q` = 身上法袍品质，前端自动选对应颜色。开发版可用 `?q=0~4&hair=topknot_silver` 预览。
发色：`character_equipment(action="recolour", item_id=<发型>, colour=...)`（免费）后 `show` 拿各方向图层，放进 `src/hair/<发型>_<颜色>/`。

PixelLab 上的素材都放在文件夹「炼体宗」里（manage_project / add_to_project），角色打了 `lianti` 标签。

## 女修（体型 f）

角色 33310e44（参考）→ 状态 d01ab736「fairy-robe」（加披帛），长发画在身上（不做发型挂件：长发贴在头顶会在倒地时竖着）。
- 模板动作会把长裙画成裤腿：跑 / 直拳 / 上勾拳改用 skeleton-v3（hover / punch / uppercut，描述写明长裙盖住双腿），
  用游戏动作名 run / cross / upper 命名，fetch_char.py 会优先取它们。
- skeleton-v3 一次只排得进空闲槽位那么多方向，其余要用 animation_group_id 补（补的时候不能再传 move / poses）。
- 发色：recolor.json 的 "f/0".hair 按发色换色（lift 给银发提亮），打包出 `f/<档>[q<品质>]_<发色>/`，meta 记 hairTints；
  fighter.js 取发型 key 的后缀当发色（topknot_brown → brown）。
- 预览：`BODY=f TINT=0q4_silver python preview_char.py <输出目录> idle,run p.png sword 4`；开发版 `?body=f`。

## 兵器（剑）贴手

1. 招式动作用 skeleton-v3 动作库（slash / stab / rising_cut），**描述里必须写明空手**（"empty-handed … no sword, no weapon"），
   否则 PixelLab 会在手里自己画一把剑，和代码贴的剑重叠。北、东北方向偶尔会漏生成，用 animation_group_id 补。
2. 估手腕：`python skel_char.py src/bodies/m/0 slash,stab,rising,idle,run,hurt,cast,breathe`（每帧 0.1 次）→ `hand/<动作>.json`。
3. 兵器图：`create_1_direction_object(size=48, item_descriptions=[5 个品质])`，水平、柄在左；
   裁掉空白后放 `src/weapons/sword/<品质>.png`，`<品质>.json` 写握把位置 `{"grip": [x, y]}`。图标另做一组 64px 放 `public/xiu/items/weapon_<品质>.png`。
4. build-char.py 打包时：待机 / 跑 / 受击的持剑角度取每个方向的平均（手肘估得有噪声），出招逐帧平滑。
开发版预览：`?weapon=sword&wq=0~4`。

## 战斗特效（pages/trib/arena.js 的 playFx / drawFx）

用 `vfx_workbench`（订阅内免费）做，每个特效单独一个（飞行物和命中分开，游戏代码自己移动飞行物）：
`start` →（光环类加 `--sprite character:<id>:south` 以角色定大小）→ `add_part` → 看渲染 → `export`（光环类加 `--part <id>` 只导出特效本身）。
下载 export 给的 `effect.png`、`effect.json` 到 `src/<key>/`，再写一个 `info.json`（`{"name": "中文名", "loop": true}`），然后：

`python build-fx.py src deploy/server/public/xiu/fx`

现有 key：fire_fly / ice_fly（飞行，循环）、fire_hit / ice_hit / hit / hit_big / zap / spike / vine / thunder / poof / dash / slash（一次性）、
heal / guard / shield（光环，画在角色身后）。PixelLab 网站「My effects」里都以「炼体宗·」开头，可以拖滑杆再导出替换。

## 怪物动作（arena.js 的 monOf / monAct）

怪物原图（64px 小怪、128px 首领）用 `import_object`（免费，传 base64，不要给服务器网址）导入成单方向物件，
再 `animate_object(mode="v3")` 做三个动作，描述以动作名开头：`idle: …`（8 帧，保留首帧，循环）、`attack: …`（8 帧）、`hurt: …`（4 帧）。
64px 每个动作 1 次、128px 待机和出招各 2 次。

1. 下载：`python fetch_obj.py <object_id> src/<key>`（key：boss 名 / 秘境小怪 kind / minion）
2. 打包：`python build-mon.py src deploy/server/public/xiu/mon`
3. 只加一个动作 / 另起一张姿势图（不重新下载原来的帧）：`python add-mon-rows.py`（用法和赤鬃猪王 tusk / zhuwang_q 的来历写在脚本开头）。
   `<首领>_q` 这种另起的图战斗页会跟着首领一起加载，帧可以比站姿宽（引擎按宽高比画）。

## 音效、背景音乐与人声

升级 Tier 2 后，全部音频已由代码合成升级为 **PixelLab 音乐/音效 + 中文喊招人声**（原 `scripts/gen-xiu-audio.js` 保留作兜底）：

1. **PixelLab 音乐与音效**（`python tools/pixellab/build-audio.py`）：
   - **6 首无缝循环 BGM**（国风仙侠 + 16-bit 像素质感，80k 立体声，交叉淡化无缝循环）：`bgm_battle`、`bgm_boss`、`bgm_boss2`、`bgm_lingu`（灵谷）、`bgm_hantan`（寒潭）、`bgm_yanyu`（炎狱火山）。
   - **2 首洞府环境声**（64k 立体声，无底噪无缝循环）：`amb_day`、`amb_night`。
   - **59 个战斗 / 二期剑修阵修 / 洞府 UI / 首领吼叫 / 战斗喝声 SFX**（64k 单声道 22050Hz，去开头静音零延迟）：含新增 `sword_split`、`zhen_cast`、`zhen_break`、`boss_jiao`、`boss_chan`、`boss_mo`，以及男女修战斗喝声/受击声 `vox_<m|f>_{atk1,atk2,big,hurt}`。
2. **中文喊招配音**（`python scripts/gen-xiu-tts.py`）：
   - Edge TTS 生成男修（`zh-CN-YunjianNeural`）/ 女修（`zh-CN-XiaoyiNeural`）各 15 句招式喊招（`vox_<m|f>_<key>.mp3`），加轻微空间回声并统一响度。
3. **缓存与接入**：成品放 `deploy/server/public/xiu/audio/`；战斗页 `trib.js`（`AUDIO_V = 2`）按角色性别按需预加载人声并带人声互斥冷却与 BGM 压低；洞府页 `xiu.js`（`AMB_V = 4`）。

## 选型要点（2026-12 按官方文档核对）

- 动作：模板动画每方向 1 次；只生成南、东南、东、东北、北 5 个方向，西侧由代码镜像。
  模板没有的动作（施法、兵器招式、御剑、打坐）用 `animate_character(mode="skeleton-v3", move=...)`，每方向约 3 次。
- 衣着档：`create_character_state`（88px 人物 15 次）；颜色变体用 `pixelart_workbench` 的 `map_colors`（免费）。
- 发色：`character_equipment` 的 `recolour`（免费）。
- 特效：`vfx_workbench`（订阅内免费），导出序列帧 + JSON。
- 怪物动作：`import_object`（免费）+ `animate_object`（64px 每动作 1 次）。
- 大背景 288x512：`create_image_pro` 每张 25 次，先用 `create_image_pixen`（1 次）出草稿。
