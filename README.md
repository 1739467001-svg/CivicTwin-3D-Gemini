# 数图 · CivicTwin 3D（团队 No.5｜第五元素·杭州 AI × 数据创新赛）

> 浙江省公共数据可信治理管道 × 3D 城市数据孪生选品台
> 主攻赛道 **03｜AI 基础设施与可信数据**（兼容 02｜AI × 数据应用）

---

## 一、30 秒上手（路演现场直接用）

**双击 `frontend/index.html` 即可运行** —— 纯静态、零外链、断网可用。

- 不需要起服务器、不需要联网、不需要 `npm install`；
- 所有依赖（Three.js + 后处理 + 标签渲染）已打包进 `frontend/dist/app.js`（单文件 IIFE）；
- 数据以经典脚本形式注入（`data/bundle.js`、`data/geo.js`），不依赖 `fetch`，因此 `file://` 下也能加载；
- 哈希计算用纯 JS SHA-256，不依赖 `crypto.subtle`（非安全上下文会失效）。

如果想用本地服务器（推荐投影前自测）：

```bash
cd civictwin-3d
python3 -m http.server 8791 --bind 127.0.0.1 --directory frontend
# 浏览器打开 http://127.0.0.1:8791/
```

或者双击 `03_打开路演沙盘.command`。

### 现场操作要点

| 操作 | 说明 |
| --- | --- |
| **5 分钟路演导览** | 右上角按钮，8 幕自动驱动运镜 / 治理态 / 面板，主持人只需点「下一步」（也可用 ← → 或空格） |
| 治理前 / 治理后 | 顶部切换；扫描波从省级总枢向外扫过全省，是全场最强的视觉对比镜头 |
| 3 个标杆真问题 | 左栏一键触发，含飞镜 + 3D 溯源飞线 + A/B 选品 + 字段级审计 |
| 真实样例行 Diff | 右栏第二个 Tab，逐格对照「官方预览原值 vs 守卫后输出」 |
| 一键复跑 | 右栏第三个 Tab，现场验证「同输入严格同输出」 |
| 主办方价值 / 长尾复用 | 顶部两个按钮，全屏叙事页 |

---

## 二、数据管线（L1 → L4.5）

全部脚本为 **纯 Python 3 标准库**，无需安装第三方包。

```bash
cd civictwin-3d

# L1  目录采集（239 页全量分页拉取，断点续传）
python3 scripts/ingest_catalog.py

# L2  结构解析、噪声识别、8 大领域分类、洁净度打分
python3 scripts/clean_and_classify.py

# L2.5 字段清单补全（闭合「目录描述无字段清单」的合规盲区）
python3 scripts/backfill_fields.py

# L3  三级 PII 敏感扫描与 A/B 协议守卫规则
python3 scripts/pii_scanner.py

# L4  导出路演级前端数据包
python3 scripts/export_bundle_v2.py

# L4.5 标杆表真实样例行（用于「原始行 vs 守卫后行」Diff）
python3 scripts/fetch_demo_samples.py
```

改完规则后重跑 `clean_and_classify.py` → `pii_scanner.py` → `export_bundle_v2.py` → `node build.mjs` 即可刷新前端。

### 关键实测口径（口径一致性核对用）

| 指标 | 数值 | 来源 |
| --- | --- | --- |
| 唯一数据表 | **23,476**（远端 23,897 条去重，剔除重复 421 条） | `raw_tables` |
| 已扫描字段 | **223,670** | `table_columns` |
| A 类 / B 类 | 20,109（85.7%）/ 3,367（14.3%） | `raw_tables.open_type` |
| 省级 B 类占比 | 3,367 / 3,985 = **84.5%**（B 类 100% 集中在省级） | 同上 |
| 11 地市 | 19,491 张，**100% A 类**（杭州 3,686） | 同上 |
| 守卫动作 | Allow 157,651 / Require Citation 57,741 / **Block 5,738** / **Mask 2,540** | `table_columns.guard_action` |
| 高危表 | HIGH 2,272 / MEDIUM 3,648 / LOW 17,556 | `raw_tables.risk_level` |
| 噪声字段 | 3,321（ODS 同步 3,088 + 备用字段 233） | `table_columns.is_noise` |
| 字段清单缺失 | **4,489 张（19.1%）**，宁波 2,066 张为 100% | `raw_tables.col_count=0` |
| L2.5 补全后覆盖率 | **80.9% → 99.8%**（4,443/4,489 成功，恢复 37,392 字段） | `data/backfill_fields.jsonl` |
| 更新周期脏值 | **10,768 张（45.9%）** | `raw_tables.update_cycle` |
| 待人工复核字段 | 116 个（涉及 87 张表），规则引擎疑似语义误判 | 导出时计算 |

> 平均洁净度 **95.5** 含字段清单缺失表的保守基线 80 分；**已解析字段的表实际均值 99.26**。两个数字都公开，避免被误读。

---

## 三、目录结构

```
civictwin-3d/
├── frontend/                  ← 路演交付物（v2）
│   ├── index.html             双击即可运行
│   ├── css/app.css            视觉系统
│   ├── src/                   源码（ES Module）
│   │   ├── main.js            入口与状态编排
│   │   ├── scene.js           Three.js 3D 沙盘（版图/堆叠柱/总枢/粒子/扫描波/飞线/自适应画质）
│   │   ├── geo.js             经纬度 → 3D 投影
│   │   ├── data.js            数据访问 + 确定性检索引擎（同义词扩展）
│   │   ├── sha256.js          纯 JS SHA-256 + 规范化序列化
│   │   ├── panels.js          左/右栏、流水线、浮窗
│   │   ├── story.js           8 幕路演导览剧本
│   │   └── views.js           主办方价值 / 长尾复用全屏叙事
│   ├── data/
│   │   ├── bundle.js          真实全库数据包（3.9 MB，自动生成，勿手改）
│   │   └── geo.js             浙江 11 地市真实边界（已简化，52 KB）
│   └── dist/app.js            打包产物（含 Three.js，649 KB）
├── frontend_v1_legacy/        ← v1 前端（保留作兜底）
├── scripts/                   数据管线（见上）
├── data/
│   ├── civictwin.db           全库 SQLite（23,476 表 / 223,670 字段）
│   ├── demo_samples.json      11 张标杆表的官方真实预览行
│   ├── backfill_fields.jsonl  L2.5 字段补全结果（4,489 条）
│   ├── 3d_map_snapshot.json   L3 聚合快照
│   └── geo/                   原始 GeoJSON（DataV GeoAtlas 330000）
├── backend/main.py            FastAPI 接口骨架（可选实时模式）
├── build.mjs                  esbuild 打包脚本
└── package.json               three + esbuild（仅构建期需要）
```

### 重新构建前端

```bash
npm install          # 仅首次，安装 three + esbuild
node build.mjs       # 产出 frontend/dist/app.js
```

---

## 四、设计原则（为什么这么做）

1. **零外链、零 fetch、零 ES Module** —— 路演现场最怕「转圈」。数据以 `window.CT_DATA` 注入，脚本以 IIFE 加载，`file://` 双击可用。
2. **数字全部来自 SQLite 聚合** —— 前端不写死任何统计值；改规则重跑脚本即可刷新，口径可复现。
3. **确定性优先于智能** —— 检索打分、排序、关联键推断全部是纯函数，无随机数、无外部模型调用，因此「一键复跑」能给出哈希一致。
4. **诚实标注局限** —— 规则误判标「待人工复核」、覆盖率残留公开、洁净度双口径并列。合规评审最认这个。
5. **视觉服务叙事** —— 治理前/后不是换皮，而是「风险粒子翻涌 → 扫描波扫过 → 护盾合拢」的因果动画；领域堆叠柱直接编码「地区 × 领域」真实矩阵。

---

## 五、已知边界

- 敏感扫描按 **字段名关键词** 命中，存在语义误判（如「是否安装支持身份证…的门禁系统」被识别为 PII）。已把 116 个字段标为待人工复核，**不自动放行**。
- 46 张表的官方详情接口未返回预览字段结构，字段级守卫仍无法覆盖（占全库 0.2%）。根治需目录拥有者补全元数据。
- 本项目 **不做重型政务中台、不做底层密码学原语**，专注「Agent 调用公共数据的可信治理与可视化工程层」。
- 数据本身不落库、不二次分发，只缓存官方预览接口已公开返回的字段名与样例行。
