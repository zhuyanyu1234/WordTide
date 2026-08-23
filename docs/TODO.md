# 词汐 WordTide · 一期 TODO 列表（周末集中开发 · AI 辅助）

> 版本：v1.1（融合初代词灵：两键两段式 / 造句模式 / 我的造句 / 内置词频书 / 深色模式 / 推送拼写）
> 节奏：每周末一个里程碑，共 **6 个周末**；周内碎片时间可做轻量任务。
> 用法：完成勾选；每个周末末尾跑一遍"验收清单"，全部通过才算里程碑完成。
> 配套：[需求文档](./requirements.md) · [技术细节文档](./technical-design.md)

---

## W1 · 地基：工程脚手架 + 数据库 + ECDICT（第 1 个周末）

### 环境
- [x] 安装/验证：Docker Desktop、Node 20 + pnpm、uv（Python 3.12）
- [x] `docker compose up -d` 起 PostgreSQL 16，pgAdmin 可连
- [x] ⚠️ 风险预留：Docker 起不来 → 改装本机 PG 16（不推进到下一步直到 DB 可用）

### 工程
- [x] 建仓：`wordtide/` 目录结构（backend / frontend / docs）
- [x] backend：`uv init`，依赖 fastapi uvicorn sqlalchemy asyncpg alembic pydantic fsrs chardet python-multipart openai httpx
- [x] frontend：`pnpm create next-app`（TS + Tailwind + App Router），装 shadcn/ui、framer-motion、next-themes、@tanstack/react-query、ky
- [x] `Makefile`：db / api / web / dev / seed 五命令可用
- [x] FastAPI `/healthz` 返回 ok；Next.js 首页可访问；CORS 配置 3000 端口

### 数据层
- [x] Alembic 初始化，建表：wordbooks / words / cards / review_logs / pending_words / sentences / settings / ecdict（DDL 见技术文档 §4.2）
- [x] `scripts/download_ecdict.py` 下载 ecdict CSV（磁盘紧先用 mini 版）
- [x] `scripts/import_ecdict.py` 批量导入 ecdict 表，抽查 `SELECT` resilient/abandon 有释义有音标

### 算法预研（为 W3 铺路）
- [x] 后端跑通 py-fsrs 最小示例：`Scheduler().review_card(Card(), Rating.Good, now)`，打印新 due/stability，确认 6.x API
- [x] 用 py-fsrs 验证三档映射的间隔数量级（Again 分钟级 / Hard 略短 / Good 天级）

**W1 验收清单**
- [x] `make dev` 一条命令起前后端，互 ping 通
- [x] ecdict 表行数 > 300 万（mini 版）或 > 700 万（全量）（2026-08-21 实测 3,402,564 行）
- [ ] alembic 迁移可重放（downgrade → upgrade）（未演练：downgrade 会清生产数据，需在副本库验证）

---

## W2 · 词库管线：导入 + 补全 + 内置词书 + 词书管理（第 2 个周末）✅

### 解析与导入（backend）
- [x] `import_service.py`：TXT 解析（`word` / `word|释义` / `word|例句|释义`，分隔符 `|` `:` `-`）
- [x] CSV 解析（表头 word,sentence,definition|meaning；无表头按列序；中文表头识别并提示）
- [x] JSON 解析（数组格式）；编码检测 UTF-8/GBK（chardet）
- [x] 规范化：小写、去空白、词书内去重保留首条 + 数据库去重跳过已有词
- [x] 异步任务：`POST /api/import` 返回 task_id；批量 INSERT words + 空卡片
- [x] `GET /api/import/{task_id}` 进度接口

### 释义补全
- [x] `ecdict.py`：逐词匹配回填 phonetic / definition_cn / senses / example / variants
- [x] 未命中写 pending_words；（可选）翻译 API Key 存在时调用兜底
- [x] 补全率统计接口（词书列表展示 已补全/待补全）

### 内置高频词书（F-FREQ，新增）
- [x] 收集 BNC/COCA 词频表前 3000（公开 word family lists，去重，文件随仓库分发）
- [x] `scripts/seed_freq_book.py`：建 `is_builtin=true` 词书 → 词频序插入 → 走 ECDICT 回填
- [x] `make seed` 一键灌入；wordbooks API 对内置书屏蔽改名/删除（403）

### 前端
- [x] `/wordbooks` 页：词书列表卡片 + 重命名/删除（二次确认）/设为当前；内置书带徽章且不可删改
- [x] 导入面板：文件上传 + 进度条 + 结果摘要（成功 n / 去重 n / 待补全 n）
- [x] 格式说明折叠面板（内嵌简版格式文档）
- [x] 词书详情：分页词表（单词/音标/释义/FSRS 状态/是否待补全）

**W2 验收清单（= 需求 F-IMPORT + F-FREQ 全部 AC）**
- [x] 导入 100 词纯英文 TXT ≤10s，≥95% 带中文释义+音标
- [x] 重复词只保留一条；GBK 编码文件可导入
- [x] ECDICT 查不到的词进入待补全列表不阻塞
- [x] 删除词书级联清掉 words/cards/logs
- [x] 全新环境 `make seed` 后内置词书就绪，3000 词全带释义

---

## W3 · 核心闭环：无限刷卡流 + 两键两段式 + FSRS 调度（第 3 个周末）★ 关键周末

### backend
- [x] `feed.py` 混排出队：到期优先（due 升序）+ 新词按词书顺序兜底 + exclude_ids 去重
- [x] `GET /api/feed`（卡片批次 + queue_info）
- [x] `POST /api/review`：py-fsrs 评分 → 写回 cards + review_logs（含 mode）
  - rating 映射：认识=Good(3) / 回忆模糊=Hard(2) / 继续=Again(1)；Easy(4) 数据层支持、UI 不暴露
  - 新词与复习卡同流程（两键天然覆盖自评语义，删掉独立 first_seen 分支）
- [x] 词书刷尽兜底：返回最早到期未来卡，标记 `early_review: true`
- [x] `scheduler.get_card_retrievability` 接入 FSRS 状态行数据

### 前端
- [x] `/study` 单卡流布局：正面（超大单词+音标）→ 两键 `认识 (E)` / `不认识 (W)`
- [x] 不认识 → 翻转答案面（词性分组释义 + 例句 + FSRS 状态行）→ 两键 `回忆模糊 (E)` / `继续 (空格)`
- [x] 认识 → 翻面确认（2026-08-21 定稿，防自欺设计）：展示答案面后空格=Good(3) 确认记对 / W=误记遗漏改判 Again(1)，需求 §5.2 已同步修订
- [x] Framer Motion 切卡动画 + TanStack Query prefetch 下一批
- [x] 键盘全局监听（输入态屏蔽）；`←` 只读回看上一张
- [x] 顶部会话进度：今日新学 / 今日复习 / 本会话
- [x] 断点续学：会话内 exclude_ids 本地持久（当日队列不重置）

**W3 验收清单（= 需求 F-FEED 全部 AC）**
- [ ] 连刷 200 张无卡顿，评分→出卡体感 <100ms
- [x] 到期卡永远先于新词出；当日"继续"(Again) 的卡短间隔后回流（2026-08-21 API 实测排序 + W6 走查 Again 10 分钟回流）
- [x] 三种评分路径（认识/回忆模糊/继续）抽 5 张用 py-fsrs 复算 due，与库中一致（verify_fsrs_replay.py 重放全部日志序列，三路径 0 偏差）
- [ ] 全键盘 50 张不碰鼠标
- [ ] 中途退出重进，进度延续

### W3 核验记录（2026-08-21 全项目体检）
- 新增 `scripts/verify_fsrs_replay.py`（只读）：按 review_logs 完整重放每张卡的评分序列，py-fsrs 复算最终 due 与库中逐一比对——Again/Hard/Good 三条路径全部 0 偏差
- 修复 feed.py ①层缺 `reps>0` 过滤：冷却过期新词(reps=0)曾因 due 更早逆序挤掉复习卡（违反"到期卡先于新词"），已修并经 API 实测（commit 5e9af2d）
- 「认识」路径已定稿（2026-08-21 用户拍板）：保留翻面确认式；TODO 与需求 §5.2 均按现状修订。同日决策：拼写 AC「连错 3 次同轮重现」接受现状替代方案（强制重打+错词重练），不再实现

---

## W4 · 辅助模式：快速浏览 + 拼写测试 + 设置 + 引导（第 4 个周末）

### 快速浏览（F-BROWSE）
- [x] `GET /api/browse` 游标分页（纯读）
- [x] `/browse` 页：一屏一词（词+音标+释义+例句），←/→ 翻页
- [x] 浏览位置记忆（localStorage 存 cursor）
- [x] "浏览模式不影响复习计划"文案提示

### 拼写测试（F-SPELL）
- [x] `GET /api/spell/session`：已学词优先出题批次
- [x] `POST /api/spell/check`：后端判分（trim + 忽略大小写 + ECDICT exchange 变体容错）
- [x] `/spell` 页：配置（题量 / 是否写回 FSRS）→ 答题（中文释义+音标提示，输入英文）→ 答错强制重打一遍
- [x] 答对绿/答错红反馈 + 正确答案展示
- [x] 写回逻辑：对=Good / 错=Again（mode=1）；开关关闭则纯练习
- [x] **推送拼写作废线判断（F-SETTINGS 联动）**：push_spell 开启时，刷卡流中"继续"(Again) 的词下一次出队以拼写题形式出
- [x] 结算页：正确率 + 错词列表 + "错词重练" + 错词造句入口（W5 接通）

### 设置项（F-SETTINGS，新增）
- [x] settings 表读写 API（GET/PUT `/api/settings`）
- [x] `/settings` 页：深色模式三态（浅/深/跟随系统，next-themes + Tailwind dark:）/ 造句开关 / 推送拼写 / 显示音标
- [x] 深色模式全页面覆盖（卡片、面板、表格逐一检查）
- [x] 显示音标开关联动卡片正面渲染

### 引导（F-ONBOARD）
- [x] 首次进 /study 弹 3 步引导（认识/不认识 → 回忆模糊/继续 → 困难词可造句），可跳过，localStorage 记忆

**W4 验收清单**
- [x] 浏览 100 词不产生 review_logs；重进回到上次位置
- [x] 拼写答错的词次日出现在刷卡流到期卡中（可手动改 due 验证）
- [x] 关闭写回后测试不影响 FSRS 状态
- [x] 推送拼写开启后困难词下轮变拼写题
- [x] 深色/浅色切换刷新后保持，全页面无漏网
- [x] 引导只出现一次

### W4 收尾：推送逻辑三层无缝降级（2026-08-20 定稿实施）
- [x] ① 到期卡（due<=now）按 due 升序，永远最高优先
- [x] ② 新词（state=0 且 due<=now）按 position 序补不足（限 due 防冷却卡提前拉走）
- [x] ③ 懒建卡 due=now+1 分钟冷却，补不足；冷却期新词卡不被提前拉走
- [x] ④ 全刷完（新词也空）→ 记忆率最低（retrievability 升序）未来卡，带 early_review 标记
- [x] 无完成页无弹窗，学习流永不中断；前端零改动

---

## W5 · 造句与沉淀：LLM 抽象 + 造句模式 + 我的造句（第 5 个周末）★ 新关键周末

### LLM 抽象层（技术文档 §7.4）
- [x] `llm.py`：OpenAI 兼容客户端（openai SDK 指向自定义 base_url）
- [x] 判句 prompt：必须含目标词 / 三档评级 0=有误 1=合格 2=完美 / 中文点评 ≤80 字 / JSON 输出
- [x] 环境变量 `LLM_BASE_URL / LLM_API_KEY / LLM_MODEL`；未配 Key 返回 `{available: false}`
- [x] 超时 15s + 一次重试；JSON 解析失败降级纯文本展示
- [x] `POST /api/sentences/evaluate`：判句 + 落库 sentences 表（含 model 留档）

### 造句模式（F-SENT）
- [x] 触发：刷卡流"不认识 → 继续(空格)"结束后自动弹造句面板（sentence_mode 开启时）
- [x] `SentencePanel.tsx`：`请用 "xxx" 造一个句子...` + 回车提交 + "我不想造句"跳过（跳过不写库）
- [x] 结果展示：评级徽章（完美绿/合格蓝/有误橙）+ 点评 + 翻译，`空格` 继续
- [x] 拼写测试结算页错词造句入口接通（Agent B：`错词造句（N）` 按钮 + SentencePanel 逐词串联）
- [x] 未配 LLM Key 时造句入口整体隐藏，学习流不受影响

### 我的造句（F-MYSENT）
- [x] `GET /api/sentences`（筛选：词书/评级[含"null"未评级]；搜索：单词）+ `DELETE /api/sentences/{id}`（Agent A）
- [x] `/sentences` 页：时间倒序列表 + 顶部统计（累计/完美/本周）+ 删除二次确认（Agent B）

**W5 验收清单（= 需求 F-SENT + F-MYSENT 全部 AC）**
- [x] "不认识→继续"自动弹造句；跳过不写库
- [x] 提交后 ≤10s 返回评级+点评+翻译（网络正常时，Ollama 热启动 5-8s；冷启动首次 ~13s 为模型加载）
- [x] 未配 Key 时主流程完全正常（本地规则降级 → 句子落库，grade=None）
- [x] 造句记录可查可删，筛选搜索 <500ms（实测 11-25ms）
- [x] LLM 返回非法 JSON 时不阻塞流程（`_parse_result` 降级纯文本点评）

---

## W6 · 收尾：数据面板 + 提醒 + 全流程走查（第 6 个周末）

### 数据面板（F-STATS）+ 提醒（F-REMIND）
- [x] `GET /api/stats/today`：今日新学/复习/待到期/连续天数/进度（从 review_logs 实时核算，注意 UTC 跨日）
- [x] 主页四宫格 + 今日任务条（待复习 n · 建议完成）
- [x] 待复习 >0 时"继续学习"按钮红点，清空后消失
- [x] 主页当前词书卡 + 三模式入口 + "我的造句"入口

### 打磨与验收
- [x] 全流程走查：`make seed` 用内置书 → 刷卡（两键）→ 造句 → 拼写 → 浏览 → 次日（改 due 模拟）复习回流
- [ ] 导入自己真实词库一本，实际学习一晚
- [ ] UI 走查对照 `docs/screenshots/` 词灵截图：层级、留白、键盘提示
- [x] 错误态：空词书进学习页、无当前词书、导入文件格式错误——均有友好提示
- [x] `README.md`：环境要求 + make 命令 + 首次启动步骤 + LLM Key 配置说明
- [x] 备份脚本：pg_dump 导出（数据安全习惯）
- [x] 缓冲：未完成的 W3-W5 尾巴在此清账

### W6 收尾实施记录（2026-08-20）
- stats/today 按服务器本地时区（Asia/Shanghai）核算今日边界与连续打卡，避免 UTC 跨日提前清零
- 主页重构：今日任务条（待复习>0 琥珀色 / 清空绿色）→ 四宫格 → 词书卡（进度条 + 继续学习按钮红点）→ 浏览/拼写/造句入口
- 修复：浏览页恢复位置后计数显示错位（改用 word.position）+ 恢复点无法向前翻页（补 backward 拉页）
- 修复：浏览器插件注入属性导致的 Hydration 警告（各页加载态 div 加 suppressHydrationWarning）
- 备份脚本 `scripts/backup.sh`（make backup）：自动探测 PG 容器（wordtide-db 或任意 5432 映射容器），gzip 导出保留 20 份
- 全流程走查通过：两键评分 → 造句（Ollama 判句 ~15s 含模型加载）→ 拼写 → 浏览 → Again 卡 10 分钟回流到期

**W6 验收清单（一期 Definition of Done）**
- [ ] 需求文档 §5 全部 AC 勾完
- [ ] 从零 clone 仓库 → `make db && make ecdict && make seed && make dev` → 可学习（README 按步骤可复现）
- [ ] 两键两段式 + 造句闭环连续使用 3 天体验顺滑

---

## P2 · 账号体系：多用户 + 游客模式（2026-08-20 完成）

### 数据层
- [x] users 表（邮箱/密码哈希/验证与重置 token）+ app_state 表（系统级 KV）
- [x] cards 唯一约束 word_id → (user_id, word_id)；settings 增 current_book_id（替代 wordbooks.is_current）
- [x] alembic 迁移：存量数据自动迁移，users 序列从 2 起（id=1 保留给游客）

### 认证（backend）
- [x] security.py：bcrypt 密码哈希 + JWT 签发/校验 + httpOnly Cookie（30 天）
- [x] /api/auth/*：注册（邮箱验证激活）/ verify / login / logout / me / 改密 / forgot / reset
- [x] SMTP 发信模块（QQ 邮箱授权码）；未配置时注册与找回自动关闭（503 + 明确文案）
- [x] 全部业务路由接入 Requester：数据按 user_id 隔离；词书可见性（内置共享 + 自建私有）

### 游客模式
- [x] user_id=1 游客：cards/review_logs/造句每日 0 点自动重置（词书/单词/设置保留）
- [x] 游客限制：禁导入词书；造句全局 20 次/日配额
- [x] 前端游客常驻横幅（"数据每日重置" + 注册引导）

### 前端
- [x] /login（登录+注册双 tab）、/verify（邮箱验证）、/forgot、/reset（密码重置）、/account（账号设置+改密）
- [x] AuthProvider 全局登录态 + SiteHeader 用户菜单（昵称/登出）
- [x] 新用户首访自动选中第一本内置词书（get_or_create_settings）

### 测试
- [x] `scripts/smoke_multiuser.py`（uv run python -m scripts.smoke_multiuser）：34 项全过
  - 页面可达 / 未登录接口行为 / 登录登出改密 / 数据隔离（复习记录按用户隔离、游客不可操作他人卡片）/ 邮箱验证 token 流程（含不可复用）/ 密码重置 token 流程
- [x] 游客每日重置已生效（app_state.guest_reset_date）

**P2 验收清单**
- [x] 游客体验 → 学习数据次日清零
- [x] 注册 → 邮箱验证 → 登录 → 新用户独立数据（token 流程已测，真实邮件待 SMTP 配置后走查）
- [x] 改密/找回/重置全链路
- [ ] 配置 SMTP 授权码后真实邮件走查一遍（QQ 邮箱：设置→账号→开启 SMTP）

---

## 二期路线（2026-08-23 排定优先级）

1. [ ] AI 题型：精做 1-2 个（语境选词义 + 完形填空，与刷卡流融合最深）；LLM 生成 + 缓存防重复计费；前置=确定 LLM 供给（本地 Ollama 或云 API key）
2. [ ] 部署上线：公网可访（HTTPS + COOKIE_SECURE=true + 限流已有基础），随时手机学习
3. [ ] 内容管理：词书导出、单词编辑、批量操作、内置查词面板

- [ ] AI 题型模式（仿 ClingAI 五题型：语境选词义/完形填空/情境回应/句子排列/英译汉，LLM 生成 + 缓存）
- [ ] 发音（初代 mp3 代理方案评估：/api/audio/word/{w}.mp3 + 美英切换）
- [ ] 造句"专业模型"开关激活（接口参数位已留）
- [ ] AI 提示生成（初代 /api/ai/generate-hint 同款：看释义想不起时的按需提示）
- [x] 打卡热力图 + 30 天趋势图（2026-08-23：/insights 页，含思考时长面板与困难词 Top；完整报告后续）
- [ ] 部署上线（海外免费 Serverless 或国内轻量云）
- [ ] 词书导出、单词编辑、批量操作
- [x] FSRS 参数优化（用 review_logs 喂 py-fsrs optimizer 训练个人权重）（2026-08-22 提前落地：后台任务自动训练 ≥400 条首次/每+1000 条重训，fsrs_params 表按用户生效，scripts/verify_fsrs_optimizer.py 8/8 验证）
- [ ] 长按/双击手势映射 Rating.Easy（两键流的三档数据收集后再评估）

---

## 周中碎片任务（可选，不占周末）

- 读 py-fsrs 官方 README 与 tests，熟悉 6.x API（为 W3 铺路）
- 下载 ECDICT CSV 放好（W1 直接用）
- 收集 BNC/COCA 词频表前 3000，清理格式（W2 直接用）
- 调研 LLM 厂商价格，注册一家拿 Key（DeepSeek/豆包，为 W5 铺路；推荐 DeepSeek V3）
- 整理自己的英文词库文件，清理格式（一行一词最稳）
- 看 Framer Motion 卡片动画示例，收藏 2-3 个动效参考

### 商业化可行性备忘（2026-08-23，暂不实施）
- 看广告得额度：技术可行但**不建议**——广告变现需接入穿山甲/优量汇（要企业主体+ICP备案），个人项目门槛高、收益极低
- 可行路径是**付费额度/兑换码**：初代 ClingWord 已有完整设计（`docs/clingword-v1-openapi.json` 的 /api/redeem、/api/recharge），LLM 判句/题型按次计费，游客免费额度=现有 GUEST_SENTENCE_DAILY_LIMIT 模式，抄过来即可
- 前置条件：先有公网部署+真实用户，再谈变现
