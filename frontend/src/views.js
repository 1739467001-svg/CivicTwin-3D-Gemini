// 全屏叙事视图：主办方价值 / 长尾复用
// 所有数字均来自 window.CT_DATA（真实 SQLite 聚合），文案中的判断标注了依据来源。
import { fmt, esc } from "./panels.js";

const $ = (id) => document.getElementById(id);

function closeBtn() {
  return `<button class="view-close" data-close>关闭 ✕</button>`;
}

export function renderValueView(data, onClose) {
  const k = data.k;
  const kx = data.kx;
  const bf = data.raw.backfill || {};
  const prov = data.regions.find((r) => r.is_province);
  const cities = data.regions.filter((r) => !r.is_province);
  const cityTotal = cities.reduce((a, r) => a + r.total, 0);

  const el = $("viewValue");
  el.innerHTML = `
    <div class="view-head">
      <div class="vh-text">
        <div class="view-eyebrow">给主办方生态的三份交付</div>
        <h2>我们做了什么，对你们有什么用</h2>
        <p>
          本项目把「浙江省公共数据能不能给 AI 用」这件事，从一次性的目录检索变成一条
          <b>可复现、可审计、可复用</b>的治理管道。下面三张卡片分别对应
          DN 杭州 OPC 社区、杭州市人才集团、杭州数据交易所各自最关心的那件事。
        </p>
      </div>
      ${closeBtn()}
    </div>

    <div class="factbar">
      <div class="fact teal"><b>${fmt(k.total_tables)}</b><span>张唯一数据表完成全库体检（去重后）</span></div>
      <div class="fact amber"><b>${bf.available ? `${bf.coverage_before_pct}% → ${bf.coverage_after_pct}%` : "80.9%"}</b><span>字段级守卫覆盖率（L2.5 字段补全后）</span></div>
      <div class="fact red"><b>${fmt(k.blocked_columns + k.masked_columns)}</b><span>个字段被拦截或不可逆脱敏</span></div>
      <div class="fact violet"><b>${fmt(kx.cycle_dirty_tables)}</b><span>张表的更新周期脏值已规范化（占 ${kx.cycle_dirty_pct}%）</span></div>
    </div>

    <div class="vsection">
      <h4>三方价值</h4>
      <div class="vgrid vgrid-3">
        <div class="vcard">
          <div class="vc-who">DN 杭州 · 杭创营 OPC 社区</div>
          <h3>把「找不到能用的数据」变成 1 分钟的确定性动作</h3>
          <div class="vc-lead">社区核心理念是 <b>Driven by questions, not tasks</b>——本产品的输入恰好就是一个真问题，而不是一个任务。</div>
          <div class="vc-list">
            <div class="vc-item"><span class="vi-dot">1</span><span>50+ OPC 与小团队的共同短板是：面对 ${fmt(k.total_tables)} 张目录，<b>找不到可合法直接落地的数据源</b>。现在输入一句话，1 分钟内得到 A 类主表、B 类预警、关联键与可直接粘贴的 Agent 接入卡片。</span></div>
            <div class="vc-item"><span class="vi-dot">2</span><span>为社区筹建的<b>「新全球概览（活的问题地图）」</b>提供数据底座：每次撮合沉淀一条「真问题 → 黄金数据组合」，带 <code>run_id</code> 与哈希，<b>可复跑、可审计</b>，能直接进社区开源仓库。</span></div>
            <div class="vc-item"><span class="vi-dot">3</span><span>把 3D 沙盘做成社区的<b>路演语言</b>：任何 OPC 都能用同一套视觉，把「我的项目用了哪些政府数据、合规边界在哪」讲清楚。</span></div>
          </div>
          <div class="vc-kpi"><b>${fmt(cityTotal)}</b><span>张地市表 100% 为 A 类无条件开放 —— OPC 冷启动的黄金矿区</span></div>
        </div>

        <div class="vcard accent-amber">
          <div class="vc-who">杭州市人才集团</div>
          <h3>让「能力清单」升级为「能力 × 数据」双清单</h3>
          <div class="vc-lead">《AI+OPC 107 项能力清单》回答「谁会什么」；本项目回答「这些能力背后有没有可调用的真实数据」。</div>
          <div class="vc-list">
            <div class="vc-item"><span class="vi-dot">1</span><span>每项能力都能映射到具体数据表：<b>哪几张 A 类表可直接调用、哪几张 B 类表需要走守卫</b>，把清单从描述性变成可验证。</span></div>
            <div class="vc-item"><span class="vi-dot">2</span><span>为项目/人才评估补上一个硬指标——<b>数据可获得性</b>：不看项目方自述，用全库实测结果核验其数据依赖是否成立。</span></div>
            <div class="vc-item"><span class="vi-dot">3</span><span>识别「有想法但数据不成立」的早期项目，避免资源错配。</span></div>
          </div>
          <div class="vc-kpi"><b>${fmt(k.spatial_tables)}</b><span>张强空间表可支撑 3D 孪生类项目，是最容易被低估的能力底座</span></div>
        </div>

        <div class="vcard accent-cyan">
          <div class="vc-who">杭州数据交易所</div>
          <h3>一份可复算的数据目录体检单</h3>
          <div class="vc-lead">把目录治理从人工抽查变成全量扫描，输出每个数据集的洁净度、噪声字段、PII 命中与元数据缺陷。</div>
          <div class="vc-list">
            <div class="vc-item"><span class="vi-dot">1</span><span><b>实测结构特征</b>：${fmt(prov.b)} 张 B 类受限表 <b>100% 集中在省级厅局</b>（占省级表 ${(100 - prov.a_pct).toFixed(1)}%），而 11 个地市 ${fmt(cityTotal)} 张表 <b>100% 为 A 类</b>。这是设计分级授权机制前必须先知道的事实。</span></div>
            <div class="vc-item"><span class="vi-dot">2</span><span><b>元数据缺陷定位</b>：${fmt(kx.struct_missing_tables)} 张表（${kx.struct_missing_pct}%）目录描述缺字段清单，其中宁波 ${fmt(kx.struct_missing_by_region["宁波市"]?.missing || 0)} 张为 100%、台州 ${fmt(kx.struct_missing_by_region["台州市"]?.missing || 0)} 张为 ${kx.struct_missing_by_region["台州市"]?.pct || 0}%。这是平台侧可立即修复的问题。</span></div>
            <div class="vc-item"><span class="vi-dot">3</span><span><b>上市前体检</b>：任何数据产品接入 Agent 前先跑一遍字段级守卫，输出拦截/脱敏清单与协议依据，作为交易前的合规凭证。</span></div>
          </div>
          <div class="vc-kpi"><b>${fmt(k.noise_columns)}</b><span>个 ODS/CDS 同步噪声与无语义备用字段被识别并剔除</span></div>
        </div>
      </div>
    </div>

    <div class="vsection">
      <h4>边界与诚实声明（我们没做到的）</h4>
      <div class="limit-list">
        <div class="limit-item">
          <span class="li-tag">规则误判</span>
          <span>敏感扫描按<b>字段名关键词</b>命中，存在语义误判（例如「是否安装支持身份证、手机等开启的门禁系统」这类布尔标志被识别为 PII）。全库已把 <b>${data.raw.review.cols} 个字段（涉及 ${data.raw.review.tables} 张表）标记为「待人工复核」</b>，不自动放行。</span>
        </div>
        <div class="limit-item">
          <span class="li-tag">覆盖残留</span>
          <span>${bf.available ? `${bf.target - bf.ok} 张表` : "少量表"}的官方详情接口未返回预览字段结构，字段级守卫仍无法覆盖（占全库 ${(100 - (bf.coverage_after_pct || 99.8)).toFixed(1)}%）。根治需要目录拥有者补全元数据。</span>
        </div>
        <div class="limit-item">
          <span class="li-tag">口径说明</span>
          <span>全库平均洁净度 <b>${k.avg_hygiene}</b> 含字段清单缺失表的保守基线 80 分；<b>已解析字段的表实际均值为 ${kx.hygiene_parsed_avg}</b>。两个数字都公开，避免被误读为「全部表都很干净」。</span>
        </div>
        <div class="limit-item">
          <span class="li-tag">能力边界</span>
          <span>本项目<b>不做重型政务中台、不做底层密码学原语</b>，专注「Agent 调用公共数据的可信治理与可视化工程层」。数据本身不落库、不二次分发，只缓存官方预览接口已公开返回的字段名与样例行。</span>
        </div>
      </div>
    </div>
  `;
  el.hidden = false;
  el.querySelector("[data-close]").addEventListener("click", onClose);
  el.scrollTop = 0;
}

export function renderLongtailView(data, onClose) {
  const k = data.k;
  const bf = data.raw.backfill || {};
  const el = $("viewLongtail");
  el.innerHTML = `
    <div class="view-head">
      <div class="vh-text">
        <div class="view-eyebrow">赛后可复用资产</div>
        <h2>长尾效应：一次比赛，四件能长期用的东西</h2>
        <p>
          比赛只开三天，但治理管道、守卫规则、问题地图与接入卡片都可以继续生长。
          关键在于：<b>我们交付的不是一个大屏，而是一条能被反复调用的管道</b>。
        </p>
      </div>
      ${closeBtn()}
    </div>

    <div class="vsection" style="margin-top:0;">
      <h4>四件可复用资产</h4>
      <div class="vgrid vgrid-2">
        <div class="vcard">
          <div class="vc-who">资产 01 · 可移植</div>
          <h3>治理管道本身：换城市、换数据源都能跑</h3>
          <div class="vc-lead">L1 采集 → L2 清洗 → L2.5 字段补全 → L3 守卫 → L4 交付，全部是脚本化纯函数，无重型依赖。</div>
          <div class="vc-list">
            <div class="vc-item"><span class="vi-dot">→</span><span>换一个省份或换一个数据平台，只需替换 <b>API 端点 + 领域词表 + 敏感规则</b>三处配置；核心逻辑不变。</span></div>
            <div class="vc-item"><span class="vi-dot">→</span><span>断点续跑、字典编码压缩、纯 JS 哈希，全部为离线可用而设计，<b>现场断网也能演示</b>。</span></div>
            <div class="vc-item"><span class="vi-dot">→</span><span>已有实测规模：${fmt(k.total_tables)} 张表 / ${fmt(k.total_columns)} 个字段 / ${fmt(k.total_rows)} 行数据画像。</span></div>
          </div>
          <div class="vc-kpi"><b>5</b><span>个脚本化阶段，全部可独立重跑</span></div>
        </div>

        <div class="vcard accent-violet">
          <div class="vc-who">资产 02 · 可分发</div>
          <h3>把守卫层做成 MCP Server</h3>
          <div class="vc-lead">OPC 的 Agent 不需要各自实现一遍合规判断——直接调用同一个守卫服务。</div>
          <div class="vc-list">
            <div class="vc-item"><span class="vi-dot">→</span><span>工具形态：<code>search_tables</code> / <code>audit_table</code> / <code>guard_row</code> / <code>verify_run</code> 四个 MCP 工具。</span></div>
            <div class="vc-item"><span class="vi-dot">→</span><span><b>治理能力随调用分发</b>：每多一个 Agent 接入，就多一次合规拦截被真实执行。</span></div>
            <div class="vc-item"><span class="vi-dot">→</span><span>每次调用都产生 <code>run_id</code> 与哈希，天然形成<b>可审计的调用日志</b>。</span></div>
          </div>
          <div class="vc-kpi"><b>4</b><span>个 MCP 工具即可覆盖「找表 → 体检 → 脱敏 → 复跑」闭环</span></div>
        </div>

        <div class="vcard accent-amber">
          <div class="vc-who">资产 03 · 可沉淀</div>
          <h3>真问题地图：社区的活资产</h3>
          <div class="vc-lead">每撮合一次，就多一条「真问题 → 黄金数据组合 → 合规边界」的记录。</div>
          <div class="vc-list">
            <div class="vc-item"><span class="vi-dot">→</span><span>记录结构：问题原文、命中的 A/B 类表、关联键、守卫动作、<code>run_id</code>、输入输出哈希。</span></div>
            <div class="vc-item"><span class="vi-dot">→</span><span>沉淀到社区开源仓库后，<b>新入驻的 OPC 直接检索历史真问题</b>，不用从零开始试错。</span></div>
            <div class="vc-item"><span class="vi-dot">→</span><span>高频真问题会反向暴露<b>数据供给缺口</b>——这是给数据交易所最有价值的信号。</span></div>
          </div>
          <div class="vc-kpi"><b>1</b><span>次撮合 = 1 条可复跑、可审计的社区资产</span></div>
        </div>

        <div class="vcard accent-cyan">
          <div class="vc-who">资产 04 · 可交易</div>
          <h3>数据合规体检报告</h3>
          <div class="vc-lead">把同一套扫描能力从公共数据目录，延伸到企业私有数据与数据产品上市前体检。</div>
          <div class="vc-list">
            <div class="vc-item"><span class="vi-dot">→</span><span>输入一张表（或一批表），输出：<b>洁净度分、噪声字段清单、PII 命中与动作建议、元数据缺陷</b>。</span></div>
            <div class="vc-item"><span class="vi-dot">→</span><span>可作为数据交易所的<b>交易前合规凭证</b>，也可作为企业数据资产盘点的一环。</span></div>
            <div class="vc-item"><span class="vi-dot">→</span><span>规则库可持续迭代：本次已把 ${data.raw.review.cols} 个疑似误判字段纳入复核队列，形成人工反馈闭环。</span></div>
          </div>
          <div class="vc-kpi"><b>${fmt(k.blocked_columns + k.masked_columns)}</b><span>个字段级动作可直接作为报告条目输出</span></div>
        </div>
      </div>
    </div>

    <div class="vsection">
      <h4>推进节奏（赛后）</h4>
      <div class="timeline">
        <div class="tl-item">
          <div class="tl-when">T + 2 周</div>
          <h5>问题地图开源</h5>
          <p>把本次 3 个标杆场景与撮合记录整理成结构化 JSON，连同守卫规则一起放进社区仓库。</p>
          <span class="tl-tag">社区可立即使用</span>
        </div>
        <div class="tl-item">
          <div class="tl-when">T + 1 个月</div>
          <h5>MCP Server 上线</h5>
          <p>封装 4 个工具，让 OPC 的 Agent 通过 MCP 直接调用守卫层；先在社区内测。</p>
          <span class="tl-tag">治理能力随调用分发</span>
        </div>
        <div class="tl-item">
          <div class="tl-when">T + 3 个月</div>
          <h5>目录缺陷反馈</h5>
          <p>把 ${fmt(data.kx.struct_missing_tables)} 张字段清单缺失表与 ${fmt(data.kx.cycle_dirty_tables)} 张更新周期脏值表整理成清单，回流给平台侧修复。</p>
          <span class="tl-tag">对平台有直接价值</span>
        </div>
        <div class="tl-item">
          <div class="tl-when">T + 6 个月</div>
          <h5>体检报告产品化</h5>
          <p>把扫描能力延伸到企业私有数据，形成可交付的合规体检报告，探索与数据交易所的合作模式。</p>
          <span class="tl-tag">商业化路径</span>
        </div>
      </div>
    </div>

    <div class="vsection">
      <h4>复用飞轮</h4>
      <div class="vgrid vgrid-4">
        <div class="vcard"><div class="vc-who">① 输入</div><h3>一个真问题</h3><div class="vc-lead">来自 OPC、政府业务处室或社区运营。</div></div>
        <div class="vcard accent-cyan"><div class="vc-who">② 撮合</div><h3>A/B 选品 + 守卫</h3><div class="vc-lead">1 分钟内给出可用表、合规边界与关联键。</div></div>
        <div class="vcard accent-amber"><div class="vc-who">③ 交付</div><h3>Agent 接入卡片</h3><div class="vc-lead">可直接粘贴进 Agent / MCP 配置，含溯源与哈希。</div></div>
        <div class="vcard accent-violet"><div class="vc-who">④ 回流</div><h3>新的真问题</h3><div class="vc-lead">上线后暴露的新需求，回到①，形成飞轮。</div></div>
      </div>
    </div>
  `;
  el.hidden = false;
  el.querySelector("[data-close]").addEventListener("click", onClose);
  el.scrollTop = 0;
}


/** Agent / MCP 接入卡片视图（同时作为剪贴板不可用时的兜底） */
export function renderCardView(data, match, copied, onClose, onCopy) {
  const el = $("viewCard");
  const card = match.agentCard;
  const json = JSON.stringify(card, null, 2);
  el.innerHTML = `
    <div class="view-head">
      <div class="vh-text">
        <div class="view-eyebrow">交付物 · Agent / MCP 接入卡片</div>
        <h2>这一份可以直接粘进 Agent 配置</h2>
        <p>
          卡片把「哪些表能直接用、哪些表必须走守卫、关联键是什么、守卫契约是什么」固化下来，
          并附带 <code>run_id</code> 与输入/输出哈希，Agent 侧可独立复算校验。
          ${copied ? `<br/><b style="color:var(--teal-3)">✓ 已复制到剪贴板</b>` : `<br/><b style="color:var(--amber-2)">⚠ 浏览器未授权剪贴板，请全选下方 JSON 后按 ⌘C / Ctrl+C</b>`}
        </p>
      </div>
      <div style="display:flex;gap:8px;flex:none">
        <button class="view-close" id="cardCopyBtn">${copied ? "再次复制" : "复制 JSON"}</button>
        <button class="view-close" data-close>关闭 ✕</button>
      </div>
    </div>

    <div class="vgrid vgrid-3" style="margin-bottom:14px">
      <div class="vcard">
        <div class="vc-who">A 类可直接调用</div>
        <h3>${card.safe_a_sources.length} 张</h3>
        <div class="vc-lead">${card.safe_a_sources.map((t) => esc(t.title)).join("<br/>") || "无"}</div>
      </div>
      <div class="vcard accent-red">
        <div class="vc-who">B 类必须走守卫</div>
        <h3>${card.guarded_b_sources.length} 张</h3>
        <div class="vc-lead">${card.guarded_b_sources.map((t) => `${esc(t.title)}<br/><span style="color:var(--mute)">拦截 ${t.blockedFields} · 脱敏 ${t.maskedFields}</span>`).join("<br/>") || "无"}</div>
      </div>
      <div class="vcard accent-amber">
        <div class="vc-who">关联键与守卫契约</div>
        <h3>${card.join_keys.length} 个关联键</h3>
        <div class="vc-lead">${card.join_keys.map((k) => esc(k)).join(" · ")}<br/><span style="color:var(--mute)">强制署名 · PII 拦截 · 禁止二次分发 · 全链路留痕</span></div>
      </div>
    </div>

    <div class="vsection" style="margin-top:0">
      <h4>JSON（schema: ${esc(card.schema)}）</h4>
      <textarea class="card-json" id="cardJson" readonly spellcheck="false">${esc(json)}</textarea>
    </div>
  `;
  el.hidden = false;
  el.scrollTop = 0;
  el.querySelector("[data-close]").addEventListener("click", onClose);
  el.querySelector("#cardCopyBtn").addEventListener("click", onCopy);
  const ta = el.querySelector("#cardJson");
  if (ta) ta.select();
}
