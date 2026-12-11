-- 自建后端完整表结构（幂等：服务启动时会再执行一次，必须全部使用 IF NOT EXISTS）
-- 所有时间字段都存 epoch 毫秒（bigint），与云开发后端返回给小程序的值完全一致；
-- 所有业务日期存 'YYYY-MM-DD' 文本（北京时间），避免时区换算。

create table if not exists config (
  key    text primary key,
  value  jsonb not null default '{}'::jsonb
);

create table if not exists members (
  openid         text primary key,
  nick_name      text not null default '',
  phone          text not null default '',
  role           text not null default 'member',
  no_show        int  not null default 0,
  block_until    bigint not null default 0,
  avatar         text not null default '',
  gender         text not null default '',
  height         numeric(5,1) not null default 0,
  is_body_public boolean not null default false,
  best_lift      jsonb not null default '{}'::jsonb,
  sbd_total      numeric(7,1) not null default 0,
  latest_body    jsonb,
  created_at     bigint not null default 0
);











create table if not exists body_records (
  id                      text primary key,
  openid                  text not null references members(openid) on delete cascade,
  date                    text not null,
  measured_at             bigint not null default 0,
  weight                  numeric(5,1) not null default 0,
  height                  numeric(5,1) not null default 0,
  bmi                     numeric(5,1) not null default 0,
  gender                  text not null default '',
  body_fat                numeric(4,1),
  heart_rate              numeric(5,1),
  muscle                  numeric(5,1),
  muscle_rate             numeric(5,1),
  protein                 numeric(5,1),
  protein_rate            numeric(5,1),
  water                   numeric(5,1),
  water_rate              numeric(5,1),
  bone_mass               numeric(5,1),
  bone_rate               numeric(5,1),
  fat_mass                numeric(6,1),
  skeletal_muscle         numeric(5,1),
  visceral                numeric(4,1),
  waist_hip_ratio         numeric(4,2),
  body_age                numeric(5,1),
  skeletal_muscle_index   numeric(6,1),
  recommended_calories    numeric(7,1),
  bmr                     numeric(6,1),
  fat_free_mass           numeric(6,1),
  device_score            numeric(5,1),
  segment_fat             jsonb not null default '{}'::jsonb,
  segment_muscle          jsonb not null default '{}'::jsonb,
  body_shape              text not null default '',
  body_type               text not null default '',
  device_name             text not null default '',
  report_image            text not null default '',
  score                   numeric(5,0),
  detail                  jsonb not null default '[]'::jsonb,
  source                  text not null default 'staff',
  operator                text not null default '',
  created_at              bigint not null default 0
);
create index if not exists idx_body_openid_time on body_records (openid, measured_at desc);

create table if not exists strength_records (
  id         text primary key,
  openid     text not null references members(openid) on delete cascade,
  lift       text not null,
  weight     numeric(5,1) not null default 0,
  reps       int  not null default 1,
  one_rm     numeric(6,1) not null default 0,
  date       text not null,
  operator   text not null default '',
  created_at bigint not null default 0,
  video_url   text not null default '',
  video_thumb text not null default ''
);
create index if not exists idx_strength_openid on strength_records (openid, created_at desc);

create table if not exists activity_records (
  id         text primary key,
  openid     text not null references members(openid) on delete cascade,
  date       text not null,
  type       text not null default 'other',
  steps      int  not null default 0,
  distance   numeric not null default 0,
  duration   int  not null default 0,
  calories   int  not null default 0,
  avg_hr     int  not null default 0,
  source     text not null default 'staff',
  external_id text not null default '',
  operator   text not null default '',
  created_at bigint not null default 0
);
create index if not exists idx_activity_openid on activity_records (openid, date desc);
-- 对接手机/手环/手表时用来去重（同来源同外部 ID 只留一条）
alter table activity_records add column if not exists external_id text not null default '';
create index if not exists idx_activity_external on activity_records (external_id);

create table if not exists moments (
  id          text primary key,
  openid      text not null,
  author_name text not null default '',
  content     text not null default '',
  media       jsonb not null default '[]'::jsonb,
  type        text not null default 'text',
  coach_id    text not null default '',
  coach_name  text not null default '',
  liked_by    jsonb not null default '[]'::jsonb,
  short       text not null default '',
  poster_qr   text not null default '',
  status      text not null default 'normal',
  date        text not null,
  created_at  bigint not null default 0
);
create index if not exists idx_moments_time on moments (status, created_at desc);
create unique index if not exists uq_moments_short on moments (short) where short <> '';

-- 小程序/海报等静态媒体（自建后端自己的文件存储，替代云存储 fileID）
create table if not exists media (
  id         text primary key,
  mime       text not null default 'image/jpeg',
  bytes      bytea not null,
  created_at bigint not null default 0
);

-- ---------- 排行榜项目（可增删） ----------
create table if not exists lift_items (
  key        text primary key,
  name       text not null,
  metric     text not null default 'oneRM',   -- oneRM 估算1RM / maxWeight 最大重量 / reps 次数 / volume 单组容量
  unit       text not null default 'kg',
  enabled    boolean not null default true,
  sort       int  not null default 0,
  created_at bigint not null default 0
);

-- 默认项目不在这里插入：schema.sql 每次启动都会执行，
-- 放在这里会导致管理员删掉的项目被重启自动补回来。
-- 首次启动的空表初始化由 lib/lift-items.js 的 ensureSeed() 负责，
-- 想找回删掉的项目用管理页「恢复默认五项」。

-- ---------- 竞赛（教练/店员发起，有起止时间和奖品） ----------
create table if not exists competitions (
  id              text primary key,
  title           text not null,
  descr           text not null default '',
  kind            text not null default 'lift',   -- lift 举铁项目 / game 炼体者闯关（成绩由游戏自动登记）
  lift_key        text not null default '',
  lift_name       text not null default '',
  metric          text not null default 'oneRM',
  unit            text not null default 'kg',
  base_snapshot   jsonb not null default '{}'::jsonb, -- game 类：建赛时 { openid: bestFloor } 基线
  start_at        bigint not null default 0,
  end_at          bigint not null default 0,
  prize           text not null default '',
  rules           text not null default '',
  status          text not null default 'active',  -- active / ended / cancelled
  created_by      text not null default '',
  created_by_name text not null default '',
  created_at      bigint not null default 0
);
create index if not exists idx_competitions_status on competitions (status, end_at desc);
create index if not exists idx_competitions_kind on competitions (kind, status);

-- ---------- 竞赛成绩（每个参赛者可以有多条，取最好的一条参与排名） ----------
create table if not exists competition_entries (
  id             text primary key,
  competition_id text not null references competitions(id) on delete cascade,
  openid         text not null,
  member_name    text not null default '',
  value          numeric(8,2) not null default 0,
  weight         numeric(6,2) not null default 0,
  reps           int  not null default 0,
  note           text not null default '',
  video_url      text not null default '',
  video_thumb    text not null default '',
  operator       text not null default '',
  extra          jsonb not null default '{}'::jsonb, -- game 类：{ floor, base, kills, delta }
  recorded_at    bigint not null default 0,
  created_at     bigint not null default 0
);
create index if not exists idx_entries_comp on competition_entries (competition_id, value desc);
create index if not exists idx_entries_member on competition_entries (competition_id, openid);

-- 早期库补列：竞赛类型与游戏赛基线 / 成绩附加信息
alter table competitions add column if not exists kind          text  not null default 'lift';
alter table competitions add column if not exists base_snapshot jsonb not null default '{}'::jsonb;
alter table competition_entries add column if not exists extra  jsonb not null default '{}'::jsonb;

-- 早期骨架版本建的 members 表缺这些列：补列保证旧库可以平滑升级
alter table members add column if not exists no_show        int  not null default 0;
alter table members add column if not exists block_until    bigint not null default 0;
alter table members add column if not exists avatar         text not null default '';
alter table members add column if not exists gender         text not null default '';
alter table members add column if not exists height         numeric(5,1) not null default 0;
alter table members add column if not exists is_body_public boolean not null default false;
alter table members add column if not exists best_lift      jsonb not null default '{}'::jsonb;
alter table members add column if not exists sbd_total      numeric(7,1) not null default 0;
alter table members add column if not exists latest_body    jsonb;

-- 「前台」角色已移除：历史 staff 账号一次性迁移成管理员（幂等）
update members set role = 'admin' where role = 'staff';

-- 运动数据补「距离」列（骑行/跑步/游泳用），老库升级用
alter table activity_records add column if not exists distance numeric not null default 0;

-- 媒体引用排查用到的列：早期骨架建的库可能缺，补齐后删挑战时的「是否还有人引用」检查才跑得通
alter table body_records add column if not exists report_image text not null default '';
alter table moments add column if not exists media      jsonb not null default '[]'::jsonb;
alter table moments add column if not exists poster_qr  text not null default '';


-- ---------- 会员挑战（裁判制） ----------
create table if not exists challenges (
  id             text primary key,
  challenger     text not null,
  opponent       text not null,
  referee        text not null default '',
  lift_key       text not null default '',
  metric         text not null default 'absolute',
  trash_talk     text not null default '',
  status         text not null default 'pending',
  referee_state  text not null default 'invited',   -- invited / accepted / declined
  judge_result   text not null default '',          -- win_challenger / win_opponent / draw
  judge_note     text not null default '',
  judge_history  jsonb not null default '[]'::jsonb,
  judged_at      bigint not null default 0,
  expire_at      bigint not null default 0,         -- 应战截止
  submit_by      bigint not null default 0,         -- 视频提交截止
  judge_by       bigint not null default 0,         -- 裁判判决截止
  created_at     bigint not null default 0,
  finished_at    bigint not null default 0,
  archived_at    bigint not null default 0            -- 移入历史的时间，0 = 正常列表
);
-- 老库升级：终态挑战可由管理员手动归档，不再自动删除
alter table challenges add column if not exists archived_at bigint not null default 0;
create index if not exists idx_challenges_archived on challenges (archived_at, created_at desc);
create index if not exists idx_challenges_opponent on challenges (opponent, status);
create index if not exists idx_challenges_challenger on challenges (challenger, status);
create index if not exists idx_challenges_referee on challenges (referee, status);
create index if not exists idx_challenges_created on challenges (created_at desc);

create table if not exists challenge_videos (
  id           text primary key,
  challenge_id text not null references challenges(id) on delete cascade,
  openid       text not null,
  video_url    text not null,
  video_thumb  text not null default '',
  uploaded_by  text not null default '',
  cheat_flag   boolean not null default false,
  cheat_reason text not null default '',
  created_at   bigint not null default 0
);
create index if not exists idx_challenge_videos on challenge_videos (challenge_id);

create table if not exists challenge_comments (
  id           text primary key,
  challenge_id text not null references challenges(id) on delete cascade,
  openid       text not null,
  content      text not null,
  like_count   int not null default 0,
  status       text not null default 'normal',
  created_at   bigint not null default 0
);
create index if not exists idx_challenge_comments on challenge_comments (challenge_id, created_at);

-- 会员的挑战相关状态：作弊次数 + 禁赛截止
alter table members add column if not exists challenge_cheat_count int not null default 0;
alter table members add column if not exists challenge_ban_until bigint not null default 0;

-- 评论点赞（一人一次，可取消）
create table if not exists challenge_comment_likes (
  comment_id text not null references challenge_comments(id) on delete cascade,
  openid     text not null,
  created_at bigint not null default 0,
  primary key (comment_id, openid)
);

-- 判定时的成绩快照（「以下克上」徽章用）
alter table challenges add column if not exists judge_snapshot jsonb not null default '{}'::jsonb;

-- 「内容更新通知」订阅票（一次授权一张票，发一条扣一张）
create table if not exists notify_subscriptions (
  openid     text not null,
  topic      text not null,
  tickets    int not null default 0,
  updated_at bigint not null default 0,
  primary key (openid, topic)
);

-- ---------- 视频列自愈（老库恢复备份后可能缺列，create table if not exists 补不上） ----------
alter table strength_records add column if not exists video_url text not null default '';
alter table strength_records add column if not exists video_thumb text not null default '';
alter table competition_entries add column if not exists video_url text not null default '';
alter table competition_entries add column if not exists video_thumb text not null default '';
alter table moments add column if not exists status text not null default 'normal';
alter table moments add column if not exists short text not null default '';

-- ---------- 游戏进度（M2）：游戏只写这张表，业务表一律只读 ----------
create table if not exists game_saves (
  openid     text primary key,
  data       jsonb not null default '{}'::jsonb,
  version    int not null default 1,
  updated_at bigint not null default 0
);

-- ---------- 角色档案（装备衣柜）：游戏内穿戴的持久化 + 会员间角色对比 ----------
create table if not exists member_wardrobe (
  openid     text primary key,
  eq         jsonb not null default '[]'::jsonb,   -- 已穿装备（≤12 件，词缀/颜色/评分）
  weapon     text  not null default '',            -- 主手武器名（展示用，兼容旧客户端）
  weapons    jsonb not null default '{}'::jsonb,   -- 双持武器档案 {main:{kind,rar,bon}, off:{...}|null}
  score      int   not null default 0,             -- 战力评分（主手+副手50%+部位）
  updated_at bigint not null default 0
);

-- 1.7.0 幂等迁移：老库补列（ensureSchema 每次启动执行，可重复运行）
alter table member_wardrobe add column if not exists weapons jsonb not null default '{}'::jsonb;
-- 1.9.7：五官时装（已穿造型 {slot:id}）与仓库（跨局永久保存的未穿物品，≤60 件）
alter table member_wardrobe add column if not exists look  jsonb not null default '{}'::jsonb;
alter table member_wardrobe add column if not exists stash jsonb not null default '[]'::jsonb;

-- ---------- 周赛（异步步赛 M-R1）：统一种子竞速成绩 ----------
-- id = openid:week；每周一 00:00（北京时间）轮换期号，只保留每人当期最佳一条
create table if not exists race_results (
  id           text primary key,
  openid       text not null,
  week         int  not null,
  floor        int  not null,                      -- 到达层数
  kills        int  not null,
  duration_ms  bigint not null,
  score        int  not null,                      -- 服务端计算 floor*10000 + kills*50
  created_at   bigint not null,
  updated_at   bigint not null
);
create unique index if not exists uq_race_member_week on race_results (openid, week);
create index if not exists idx_race_board on race_results (week, floor desc, kills desc, duration_ms asc);

-- ---------- 周赛 M-R2：一局一票（runId 去重） ----------
create table if not exists race_runs (
  run_id       text primary key,
  openid       text not null,
  week         int  not null,
  floor        int  not null,
  kills        int  not null,
  duration_ms  bigint not null,
  created_at   bigint not null
);
create index if not exists idx_race_runs_member on race_runs (openid, week);

-- ---------- 炼体者成就与排行榜 ----------
-- 成就解锁：id = openid:成就 id；progress 为计数型成就的当前值，达标即写 unlocked_at
create table if not exists member_achievements (
  id          text primary key,
  openid      text not null,
  ach         text not null,
  progress    int  not null default 0,
  unlocked_at bigint not null default 0,
  updated_at  bigint not null default 0
);
create index if not exists idx_ach_member on member_achievements (openid);
create index if not exists idx_ach_unlocked on member_achievements (ach, unlocked_at desc);

-- 跨局累计统计（排行榜数据源）：每次局末上报后累加/取最大
create table if not exists game_stats (
  openid       text primary key,
  best_floor   int    not null default 0,
  total_kills  int    not null default 0,
  boss_kills   int    not null default 0,
  runs         int    not null default 0,
  coop_runs    int    not null default 0,
  coop_max     int    not null default 0,
  max_gear     int    not null default 0,
  best_power   int    not null default 0,
  play_days    int    not null default 0,
  last_day     text   not null default '',   -- 北京时间 YYYY-MM-DD，用于去重计天
  best_floor_at bigint not null default 0,
  updated_at   bigint not null default 0
);
create index if not exists idx_stats_floor on game_stats (best_floor desc, best_floor_at asc);
create index if not exists idx_stats_kills on game_stats (total_kills desc);

-- 局记录：runId 主键去重，同一局重复上报只结算一次（防刷）
create table if not exists game_runs (
  run_id     text primary key,
  openid     text not null,
  floor      int  not null default 0,
  kills      int  not null default 0,
  boss       int  not null default 0,
  coop       int  not null default 0,
  created_at bigint not null
);
create index if not exists idx_game_runs_member on game_runs (openid, created_at desc);

-- ---------- 炼体宗 · 修为与境界（修仙版第一步） ----------
-- 修为账本：由业务表推导（lib/xiu.js），id = 会员:来源:日期或记录 id，同一来源同一天 / 同一条记录只有一条；
-- 原记录删除后重新同步会把对应条目删掉（= 修为扣回）。date 为业务日期（北京时间），week 为该日期所在周的周一。
create table if not exists xiu_ledger (
  id         text primary key,
  openid     text not null,
  source     text not null,
  ref        text not null default '',
  amount     int  not null,
  date       text not null,
  week       text not null,
  note       text not null default '',
  created_at bigint not null default 0
);
create index if not exists idx_xiu_ledger_member on xiu_ledger (openid, date desc);
create index if not exists idx_xiu_ledger_week on xiu_ledger (week, openid);

-- 会员修为汇总 + 已经看过的突破动画（seen_level = 境界 * 3 + 层；welcomed = 看过「入宗」补算动画）
create table if not exists xiu_state (
  openid     text primary key,
  total      int    not null default 0,
  seen_level int    not null default 0,
  welcomed   boolean not null default false,
  synced_at  bigint not null default 0
);
-- 会员自选的修士形象：m 男修 / f 女修 / '' 跟随资料里的性别（不改 members.gender，体测评分要用它）
alter table xiu_state add column if not exists figure text not null default '';
-- 形象定制：发色（发型 key：topknot / topknot_brown / topknot_silver / topknot_navy，空 = 默认黑）、改形象次数（前 3 次免费）
alter table xiu_state add column if not exists hair text not null default '';
alter table xiu_state add column if not exists look_changes int not null default 0;
-- 第二步：洞府闭关从这个时间点开始累积（0 = 还没开始，第一次打开修炼页时设为当前时间）
alter table xiu_state add column if not exists idle_from bigint not null default 0;
alter table xiu_state add column if not exists idle_method text not null default '';
alter table xiu_state add column if not exists idle_books jsonb not null default '{}';
alter table xiu_state add column if not exists idle_saved jsonb not null default '{}';

-- 收获与花费流水：闭关收取、（以后的）秘境 / 斗法奖励、学法术花费……
-- xp > 0 的行会作为修为条目并入账本（来源 = kind）；灵石 / 灵草余额 = 各自求和（花费记负数）。
-- ref 唯一，用来防重复领取（如 idle:openid:时间戳）。
create table if not exists xiu_claims (
  id         text primary key,
  openid     text not null,
  kind       text not null,
  xp         int  not null default 0,
  stones     int  not null default 0,
  herbs      int  not null default 0,
  note       text not null default '',
  ref        text not null default '',
  created_at bigint not null default 0
);
create index if not exists idx_xiu_claims_member on xiu_claims (openid, created_at desc);
create unique index if not exists uq_xiu_claims_ref on xiu_claims (ref) where ref <> '';

-- 第二步 · 渡劫：已渡过天劫解锁到的最高大境界（-1 = 还没初始化；上线时按当时修为一次性定好，老会员不降级）
alter table xiu_state add column if not exists realm_cap int not null default -1;
alter table xiu_state add column if not exists cap_at    text not null default '';   -- 上次突破大境界的日期：之后拿到的机缘才可用
alter table xiu_state add column if not exists trib_fails int not null default 0;   -- 连续渡劫失败次数
alter table xiu_state add column if not exists talisman  int not null default 0;    -- 护体雷符（连败 3 次送一道）
alter table xiu_state add column if not exists last_fail_at bigint not null default 0;

-- 渡劫记录：开始时发一张票（id），结束时凭票结算，一票只结算一次
create table if not exists xiu_trib (
  id          text primary key,
  openid      text not null,
  tier        int  not null,            -- 目标大境界（2 = 筑基 三九小天劫，3 = 金丹 雷火劫）
  status      text not null default 'started',   -- started / win / lose
  ms          int  not null default 0,
  note        text not null default '',
  params      jsonb not null default '{}'::jsonb,
  started_at  bigint not null default 0,
  finished_at bigint not null default 0
);
create index if not exists idx_xiu_trib_member on xiu_trib (openid, started_at desc);
create index if not exists idx_xiu_trib_win on xiu_trib (status, finished_at desc);

-- 第二步 · 法术：已升级的法术等级（没有行 = 1 级）+ 当前携带的法术
create table if not exists xiu_spells (
  openid     text not null,
  key        text not null,
  level      int  not null default 1,
  updated_at bigint not null default 0,
  primary key (openid, key)
);
alter table xiu_state add column if not exists loadout jsonb not null default '[]'::jsonb;

-- 第二步 · 秘境：法术残卷（可代替灵石升一级法术）也记在收获流水里
alter table xiu_claims add column if not exists scrolls int not null default 0;
create table if not exists xiu_mijing (
  id          text primary key,
  openid      text not null,
  chapter     int  not null,
  status      text not null default 'started',   -- started / win / lose
  stars       int  not null default 0,
  ms          int  not null default 0,
  hp_pct      int  not null default 0,
  floor       int  not null default 0,
  note        text not null default '',
  date        text not null,                       -- 北京时间，按天数次数
  params      jsonb not null default '{}'::jsonb,
  started_at  bigint not null default 0,
  finished_at bigint not null default 0
);
create index if not exists idx_xiu_mijing_member on xiu_mijing (openid, date);

-- 第二步 · 斗法台：排名梯子（有修为的会员自动入榜，分身由 AI 代打）+ 道号 + 每场记录
create table if not exists xiu_ladder (
  openid      text primary key,
  rank        int  not null,
  daohao      text not null default '',
  wins        int  not null default 0,
  losses      int  not null default 0,
  defends     int  not null default 0,     -- 分身守住的次数
  def_seen_at bigint not null default 0,   -- 最后一次看防守记录的时间（之后的算「新」）
  updated_at  bigint not null default 0
);
create index if not exists idx_xiu_ladder_rank on xiu_ladder (rank);
create table if not exists xiu_duel (
  id          text primary key,
  openid      text not null,               -- 挑战者
  defender    text not null,
  status      text not null default 'started',   -- started / win / lose
  chal_rank   int  not null default 0,
  def_rank    int  not null default 0,
  cross_tier  boolean not null default false,
  ms          int  not null default 0,
  note        text not null default '',
  date        text not null,
  params      jsonb not null default '{}'::jsonb,
  started_at  bigint not null default 0,
  finished_at bigint not null default 0
);
create index if not exists idx_xiu_duel_member on xiu_duel (openid, date);
create index if not exists idx_xiu_duel_def on xiu_duel (defender, finished_at desc);

-- 第二步 · 法宝：头冠 / 法袍 / 护臂 / 腰坠 / 战靴，每个部位穿一件；储物袋上限 30 件
create table if not exists xiu_items (
  id         text primary key,
  openid     text not null,
  slot       text not null,               -- head / body / arms / waist / legs
  quality    int  not null default 0,     -- 0 凡品 1 灵品 2 玄品 3 地品 4 天品
  name       text not null,
  stats      jsonb not null default '{}'::jsonb,   -- { atk, hp, cd, elem, spd }（百分比）
  equipped   boolean not null default false,
  source     text not null default '',    -- mijing / chest / legacy
  created_at bigint not null default 0
);
create index if not exists idx_xiu_items_member on xiu_items (openid, equipped);
-- 旧肉鸽装备是否已熔炼成法宝（一次性）
alter table xiu_state add column if not exists legacy_done boolean not null default false;

-- 被教练 / 管理员判为无效的打卡动态（不计打卡、不计点赞修为）
create table if not exists xiu_void (
  moment_id  text primary key,
  openid     text not null,
  operator   text not null default '',
  reason     text not null default '',
  created_at bigint not null default 0
);

-- ---------- 打卡防刷 ----------
-- 上传文件的内容指纹：sha256 精确比对 + dhash（64 位差值哈希）感知比对；moment_id = 用在哪条动态里
create table if not exists media_prints (
  url        text primary key,
  openid     text not null default '',
  kind       text not null default 'image',   -- image / video（视频的 dhash 取封面帧）
  sha256     text not null default '',
  dhash      bigint,
  moment_id  text not null default '',
  created_at bigint not null default 0
);
create index if not exists idx_media_prints_sha on media_prints (sha256) where sha256 <> '';
create index if not exists idx_media_prints_moment on media_prints (moment_id) where moment_id <> '';
-- 动态可见范围：all 所有会员 / coach 仅教练及以上（和作者本人）可见，照样计打卡修为
alter table moments add column if not exists visibility text not null default 'all';
-- 2026-12 兵器改名：寒霜剑 → 青霜剑（和紫电剑凑成《滕王阁序》「紫电青霜」）；幂等，只动兵器栏
update xiu_items set name = '青霜剑' where slot = 'weapon' and name = '寒霜剑';

-- 奇遇（文字修仙第一期试水）：善恶值、五个势力声望；事件链进度；每次奇遇的记录；NPC 记忆
alter table xiu_state add column if not exists karma int not null default 0;
alter table xiu_state add column if not exists rep jsonb not null default '{}'::jsonb;
create table if not exists xiu_event_runs (
  openid     text not null,
  chain      text not null,
  scene      text not null default '',
  status     text not null default 'active',     -- active 进行中 / fight 有一仗没打 / done 已结局
  ready_date text not null default '',           -- 这天起下一节可以继续
  need_train boolean not null default false,     -- 还要在 last_date 之后再练一次
  cont       boolean not null default false,     -- 当场接着演的下一幕（不占当天次数）
  last_date  text not null default '',
  ending     text not null default '',
  last       jsonb not null default '{}'::jsonb, -- 上一步的结果文字，页面回来时接着展示
  fight      jsonb not null default '{}'::jsonb, -- 待打的仗：场景、选项、对手、战斗参数、开打时间
  started_at bigint not null default 0,
  updated_at bigint not null default 0,
  primary key (openid, chain)
);
create table if not exists xiu_event_log (
  id         text primary key,
  openid     text not null,
  chain      text not null,
  scene      text not null default '',
  choice     int  not null default 0,
  cont       boolean not null default false,
  date       text not null,
  created_at bigint not null default 0
);
create index if not exists idx_xiu_event_log_member on xiu_event_log (openid, date);
create table if not exists xiu_npc (
  openid     text not null,
  npc        text not null,
  rel        int  not null default 0,             -- 好感 -100~100
  marks      jsonb not null default '[]'::jsonb,  -- 记住的事：救过他、抢过他……
  updated_at bigint not null default 0,
  primary key (openid, npc)
);

-- 2026-12 不能锻炼也有得玩：奇遇不只靠训练推动
--   静修轻打卡（拉伸 / 放松 / 冥想，一天一次，不涨修为，只供奇遇）
create table if not exists xiu_calm (
  openid     text not null,
  date       text not null,
  kind       text not null,
  created_at bigint not null default 0,
  primary key (openid, date)
);
--   给同门打气：点赞别人的动态、在挑战下评论（只记哪天打过气，供奇遇用）
create table if not exists xiu_cheer (
  openid     text not null,
  date       text not null,
  ref        text not null,
  kind       text not null default '',
  created_at bigint not null default 0,
  primary key (openid, date, ref)
);
--   养伤：本人或教练开启；期间奇遇链不用等训练、单次奇遇换成养伤池；解除后有一次「伤愈出关」
alter table xiu_state add column if not exists injured_since text not null default '';
alter table xiu_state add column if not exists injured_by    text not null default '';
alter table xiu_state add column if not exists heal_ready    boolean not null default false;

-- 2026-12 二期流派：主修（'' / jian 剑修 / zhen 阵修，筑基起可选）+ 修过的流派（转修时保留）
alter table xiu_state add column if not exists school  text  not null default '';
alter table xiu_state add column if not exists schools jsonb not null default '[]'::jsonb;

-- 2026-12 客户端错误报告：脚本报错、卡顿（JS 线程停住几秒）、内存告警、登录超时……
-- 带当时的页面、最近 20 步操作（换页 / 请求）、机型和版本，用来查真机上才出现的问题
create table if not exists client_logs (
  id         text primary key,
  openid     text not null,
  kind       text not null,
  msg        text not null default '',
  route      text not null default '',
  info       jsonb not null default '{}'::jsonb,
  ver        text not null default '',
  device     text not null default '',
  at         bigint not null default 0,     -- 客户端发生时间
  created_at bigint not null default 0
);
create index if not exists idx_client_logs_time on client_logs (created_at desc);
create index if not exists idx_client_logs_member on client_logs (openid, created_at desc);

-- 2026-12 宗门任务：每周一批由代码按周算出，领奖记 xiu_claims（kind = 'task'，ref = task:openid:周一:key）
--   教练发的「长老亲发」任务：每周全宗一条
create table if not exists xiu_task_elder (
  week       text primary key,               -- 本周周一（北京时间）
  kind       text not null,
  target     int  not null,
  note       text not null default '',
  by_openid  text not null default '',
  by_name    text not null default '',
  created_at bigint not null default 0
);

-- 2026-12 元婴天劫（天魔劫）上线：一次性迁移——已经在元婴及以上的人（渡过雷火劫、修为够元婴）不降级
create table if not exists xiu_migrations (
  key text primary key,
  at  bigint not null default 0
);
with m as (
  insert into xiu_migrations (key, at) values ('trib4', (extract(epoch from now()) * 1000)::bigint)
  on conflict (key) do nothing returning key
)
update xiu_state set realm_cap = 4
 where exists (select 1 from m) and realm_cap = 3
   and total >= coalesce((select (value->'thresholds'->>4)::int from config where key = 'xiu_rules'), 10000);

-- 2026-12 测试账号管理：is_test 标记 + 移入测试账号前的完整人物数值快照（移出时 100% 还原）
alter table members add column if not exists is_test boolean not null default false;
create index if not exists idx_members_is_test on members (is_test) where is_test = true;
create table if not exists test_account_snapshots (
  openid       text primary key references members(openid) on delete cascade,
  snapshot     jsonb not null default '{}'::jsonb,
  moved_in_at  bigint not null default 0,
  moved_in_by  text not null default '',
  note         text not null default ''
);

-- 2026-12 炼体宗一次性修为收益：凝元丹余额（xiu_claims.pills）、闭关顿悟保底计数、活动礼包表
alter table xiu_claims add column if not exists pills int not null default 0;
alter table xiu_state add column if not exists enlighten_miss int not null default 0;
alter table xiu_state add column if not exists enlighten_last_date text not null default '';
create table if not exists xiu_gifts (
  code       text primary key,
  title      text not null,
  pills      int  not null default 1,
  note       text not null default '',
  active     boolean not null default true,
  created_at bigint not null default 0
);

-- 2026-12 第三期：战斗功法 + 丹修（炼丹行囊/战丹装配/每周自炼凝元丹标记）+ 符修（符箓行囊/灵符装配）
alter table xiu_state add column if not exists gongfa       text  not null default '';
alter table xiu_state add column if not exists gongfa_books jsonb not null default '{}'::jsonb;
alter table xiu_state add column if not exists dan_pouch    jsonb not null default '{}'::jsonb;
alter table xiu_state add column if not exists dan_equip    text  not null default 'huichun';
alter table xiu_state add column if not exists dan_ny_week  text  not null default '';
alter table xiu_state add column if not exists fu_pouch     jsonb not null default '{}'::jsonb;
alter table xiu_state add column if not exists fu_equip     text  not null default 'leihuo';

-- 2026-12 青石坊市（同门交易行 / NPC 善恶商铺限购 / 流派每日互助）
alter table xiu_state add column if not exists aid_buff jsonb not null default '{}'::jsonb;
create table if not exists xiu_market_listings (
  id         text primary key,
  seller     text not null,
  kind       text not null,                -- herbs / dan / fu / item
  item_key   text not null default '',
  item_name  text not null,
  item_meta  jsonb not null default '{}'::jsonb,
  qty        int  not null default 1,
  price      int  not null,
  status     text not null default 'open', -- open / sold / cancelled
  buyer      text not null default '',
  created_at bigint not null default 0,
  sold_at    bigint not null default 0
);
create index if not exists idx_xiu_market_status on xiu_market_listings (status, created_at desc);
create index if not exists idx_xiu_market_seller on xiu_market_listings (seller, status);

create table if not exists xiu_npc_shop_log (
  openid   text not null,
  date     text not null,
  good_key text not null,
  qty      int  not null default 0,
  primary key (openid, date, good_key)
);

create table if not exists xiu_aid (
  id          text primary key,
  from_openid text not null,
  to_openid   text not null,
  school      text not null default '',
  kind        text not null,
  note        text not null default '',
  date        text not null,
  created_at  bigint not null default 0
);
create index if not exists idx_xiu_aid_from_date on xiu_aid (from_openid, date);
create index if not exists idx_xiu_aid_to_date on xiu_aid (to_openid, date);

-- 2026-12 第四期：元婴自创仙术与蓬莱遗府道统碑 + 核心 NPC 对话日志
alter table xiu_state add column if not exists custom_art_id text not null default '';
alter table xiu_state add column if not exists custom_arts_learned jsonb not null default '[]'::jsonb;
create table if not exists xiu_custom_arts (
  id            text primary key,
  creator       text not null unique,
  creator_name  text not null,
  creator_realm int  not null default 4,
  name          text not null,
  elem          text not null default '金',
  form          text not null default 'slash',   -- slash / blast / ward / seal
  bonus         text not null default 'crit',    -- crit / stun / heal / shield
  motto         text not null default '',
  learners      int  not null default 0,
  ascended      boolean not null default false,
  created_at    bigint not null default 0,
  updated_at    bigint not null default 0
);
create index if not exists idx_xiu_custom_arts_learners on xiu_custom_arts (learners desc, created_at desc);

create table if not exists xiu_npc_chat_log (
  id         text primary key,
  openid     text not null,
  npc        text not null,
  user_msg   text not null,
  reply      text not null,
  used_llm   boolean not null default false,
  date       text not null,
  created_at bigint not null default 0
);
create index if not exists idx_xiu_npc_chat_member on xiu_npc_chat_log (openid, npc, created_at desc);
create index if not exists idx_xiu_npc_chat_day on xiu_npc_chat_log (openid, date);
