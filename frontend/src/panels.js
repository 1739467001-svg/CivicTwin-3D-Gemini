// 面板渲染：左栏（选品）、右栏（审计 / Diff / 复跑）、底部流水线、悬停浮窗
import { DOMAIN_COLORS } from "./scene.js";

const $ = (id) => document.getElementById(id);
export const fmt = (n) => Number(n || 0).toLocaleString("zh-CN");

/** 行数友好显示：亿 / 万 */
export const fmtRows = (n) => {
  const v = Number(n || 0);
  if (v >= 1e8) return `${(v / 1e8).toFixed(v >= 1e10 ? 0 : 1)} 亿`;
  if (v >= 1e4) return `${(v / 1e4).toFixed(v >= 1e7 ? 0 : 1)} 万`;
  return fmt(v);
};
const esc = (s) =>
  String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const CAT_LABEL = {
  personal_pii: "个人隐私",
  corp_sensitive: "法人商密",
  security_cred: "安全凭证",
  noise_filtered: "噪声字段",
  restricted_general: "受限一般",
  public_safe: "公开安全",
};

// ───────────────────────── 左栏 ─────────────────────────
export function renderPresets(data, onPick) {
  const el = $("presetList");
  el.innerHTML = "";
  data.presets.forEach((p, i) => {
    const b = document.createElement("button");
    b.className = "preset-btn";
    b.dataset.id = p.id;
    b.innerHTML = `
      <span class="pb-idx">${i + 1}</span>
      <span class="pb-text">
        <div class="pb-title">${esc(p.label)}</div>
        <div class="pb-sub">${esc(p.question)}</div>
      </span>
    `;
    b.addEventListener("click", () => onPick(p));
    el.appendChild(b);
  });
}

export function renderDomainChips(data, onPick) {
  const el = $("domainChips");
  el.innerHTML = "";
  const all = document.createElement("button");
  all.className = "domain-chip is-active";
  all.dataset.domain = "";
  all.innerHTML = `<i style="background:linear-gradient(135deg,#2dd4bf,#38bdf8)"></i>全部领域`;
  all.addEventListener("click", () => onPick(null));
  el.appendChild(all);

  data.domains.forEach((d) => {
    const b = document.createElement("button");
    b.className = "domain-chip";
    b.dataset.domain = d.name;
    b.innerHTML = `<i style="background:${DOMAIN_COLORS[d.name]}"></i>${esc(d.name)}<span class="dc-n">${fmt(d.total)}</span>`;
    b.addEventListener("click", () => onPick(d.name));
    el.appendChild(b);
  });
}

export function setActiveDomain(name) {
  document.querySelectorAll("#domainChips .domain-chip").forEach((c) => {
    c.classList.toggle("is-active", (c.dataset.domain || null) === (name || null));
  });
}

export function setActivePreset(id) {
  document.querySelectorAll("#presetList .preset-btn").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.id === id);
  });
}

export function renderInsight(match) {
  const card = $("insightCard");
  if (!match) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  $("insightText").textContent = match.insight;
  $("insightTerms").innerHTML = (match.terms || [])
    .slice(0, 10)
    .map((t) => `<span class="term-chip">${esc(t)}</span>`)
    .join("");
  $("joinKeys").innerHTML = (match.joinKeys || []).map((k) => `<span class="join-chip">关联键 · ${esc(k)}</span>`).join("");
}

function tableCard(t, cls, selectedCode) {
  const openBadge =
    t.open === "A"
      ? `<span class="badge badge-a">A 类无条件开放</span>`
      : `<span class="badge badge-b">B 类受限 · ${t.act[0]} 拦截 / ${t.act[1]} 脱敏</span>`;
  const why = (t._matched || []).length
    ? `<div class="tbl-why">命中检索词：${t._matched.slice(0, 5).map((m) => `<b>${esc(m)}</b>`).join(" · ")}</div>`
    : "";
  return `
    <div class="tbl-card ${cls} ${t.code === selectedCode ? "is-selected" : ""}" data-code="${esc(t.code)}">
      <div class="tbl-title">${esc(t.title)}</div>
      <div class="tbl-meta">
        ${openBadge}
        <span class="badge badge-hyg">洁净度 ${t.hygiene}</span>
        <span class="badge badge-num">${fmt(t.rows)} 行</span>
        <span class="badge badge-hyg">${esc(t.region)}</span>
        ${t.ncol === 0 ? `<span class="badge badge-warn">字段清单缺失</span>` : ""}
      </div>
      ${why}
    </div>
  `;
}

export function renderResults(match, selectedCode, onSelect) {
  const box = $("matchResults");
  if (!match) return;
  let html = "";
  if (match.a.length) {
    html += `<div class="group-title safe">A 类无条件开放主表 <span class="gt-n">${match.a.length} 张 · 可直接调用</span></div>`;
    html += match.a.map((t) => tableCard(t, "safe-card", selectedCode)).join("");
  }
  if (match.b.length) {
    html += `<div class="group-title warn">B 类受限预警表 <span class="gt-n">${match.b.length} 张 · 触发守卫熔断</span></div>`;
    html += match.b.map((t) => tableCard(t, "warn-card", selectedCode)).join("");
  }
  if (!html) {
    html = `<div class="empty">未命中相关表，换一组关键词试试（如：杭州、桥梁、建筑、空气、基金会、网约车）。</div>`;
  }
  box.innerHTML = html;
  box.querySelectorAll(".tbl-card").forEach((c) => {
    c.addEventListener("click", () => onSelect(c.dataset.code));
  });
}

// ───────────────────────── 右栏 · 审计 ─────────────────────────
export function renderAudit(data, code) {
  const panel = $("tabAudit");
  const t = data.table(code);
  const a = data.audit(code);
  if (!t || !a) {
    panel.innerHTML = `<div class="empty">未查到该表的字段级审计记录。</div>`;
    return;
  }

  const cycleDirty = t.cycleDirty === 1;
  const reviewCount = a.block.filter((x) => x.review).length + a.mask.filter((x) => x.review).length;

  let html = `
    <div class="audit-head">
      <h3>${esc(t.title)}</h3>
      <div class="audit-code">sourceCode · ${esc(t.code)}</div>
      <div class="audit-code">${esc(t.provider)} · ${esc(t.region)} · ${esc(t.domain)}</div>
      <div class="audit-metrics">
        <div class="am teal"><b>${t.hygiene}</b><span>洁净度分</span></div>
        <div class="am red"><b>${a.counts.block}</b><span>Block 拦截</span></div>
        <div class="am amber"><b>${a.counts.mask}</b><span>Mask 脱敏</span></div>
        <div class="am violet"><b>${a.counts.cite}</b><span>强制署名</span></div>
      </div>
      <div class="audit-metrics" style="grid-template-columns:repeat(3,1fr);margin-top:6px;">
        <div class="am"><b>${fmt(t.ncol)}</b><span>字段总数</span></div>
        <div class="am"><b>${fmt(t.rows)}</b><span>数据行数</span></div>
        <div class="am"><b>${esc(t.risk)}</b><span>风险等级</span></div>
      </div>
  `;

  const notes = [];
  if (t.ncol === 0) {
    notes.push(
      `<b>字段清单缺失</b>：该表目录描述不含可解析字段清单，L2 基线无法覆盖；已由 <b>L2.5 字段补全</b>从官方详情接口取真实表结构后纳入守卫。`
    );
  }
  if (cycleDirty) {
    notes.push(
      `<b>更新周期脏值</b>：原始值 <code>${esc(t.cycleRaw || "(空)")}</code> 为哨兵值/中文字符串，已规范化为 <b>${esc(t.cycleNorm)}</b>。`
    );
  }
  if (reviewCount > 0) {
    notes.push(
      `<b>${reviewCount} 个字段待人工复核</b>：规则引擎按字段名关键词命中，疑似语义误判（布尔标志/统计量），不自动放行。`
    );
  }
  notes.forEach((n) => (html += `<div class="audit-note">${n}</div>`));
  html += `</div>`;

  if (!a.block.length && !a.mask.length) {
    html += `
      <div class="audit-note" style="margin-top:14px;border-color:rgba(45,212,191,0.3);background:rgba(45,212,191,0.07);color:#b8f0e6;">
        <b>该表未命中任何敏感字段</b>：${fmt(a.counts.total)} 个字段中，${fmt(a.counts.cite)} 个按「强制署名」放行、${fmt(a.counts.allow)} 个公开安全放行，无需拦截或脱敏。
      </div>
    `;
  }

  // 拦截
  if (a.block.length) {
    html += `<div class="group-title warn">已拦截字段 <span class="gt-n">${a.block.length} 个 · 禁止出库</span></div><div class="col-list">`;
    a.block.slice(0, 40).forEach((c) => {
      html += `
        <div class="col-item block">
          <span class="ci-name">${esc(c.name)}</span>
          ${c.review ? `<span class="ci-rv">待复核</span>` : ""}
          <span class="ci-act">BLOCK</span>
        </div>
        <div class="col-policy">${esc(CAT_LABEL[c.category] || c.category)} · ${
          c.category === "noise_filtered"
            ? "数据清洗规则：自动剔除无语义备用字段或 ODS/CDS 同步噪声"
            : c.category === "security_cred"
            ? "安全红线：禁止将加密证书、签名凭证或内部存储路径暴露给大模型或外部接口"
            : "隐私红线：个人/联系人敏感信息（PII）在受限开放(B类)表中禁止明文出库"
        }</div>
      `;
    });
    if (a.block.length > 40) html += `<div class="col-policy">… 另有 ${a.block.length - 40} 个拦截字段</div>`;
    html += `</div>`;
  }

  // 脱敏
  if (a.mask.length) {
    html += `<div class="group-title" style="color:var(--amber-2);margin-top:14px;">自动脱敏字段 <span class="gt-n">${a.mask.length} 个 · 不可逆脱敏</span></div><div class="col-list">`;
    a.mask.slice(0, 30).forEach((c) => {
      html += `
        <div class="col-item mask">
          <span class="ci-name">${esc(c.name)}</span>
          ${c.review ? `<span class="ci-rv">待复核</span>` : ""}
          <span class="ci-act">MASK</span>
        </div>
        <div class="col-policy">${esc(CAT_LABEL[c.category] || c.category)} · 商密合规：法人与企业登记敏感字段须遵循开放分级边界，B 类表需脱敏并强制标注数据出处</div>
      `;
    });
    html += `</div>`;
  }

  // 放行 / 署名
  if (a.hasFull) {
    const cite = a.full.filter((f) => f.action === "Require Citation");
    const allow = a.full.filter((f) => f.action === "Allow");
    if (cite.length) {
      html += `<div class="group-title" style="color:#7dd3fc;margin-top:14px;">强制署名放行 <span class="gt-n">${cite.length} 个 · 输出须附 sourceCode</span></div><div class="col-list">`;
      cite.slice(0, 18).forEach((c) => {
        html += `<div class="col-item cite"><span class="ci-name">${esc(c.name)}</span><span class="ci-act">CITE</span></div>`;
      });
      if (cite.length > 18) html += `<div class="col-policy">… 另有 ${cite.length - 18} 个署名放行字段</div>`;
      html += `</div>`;
    }
    if (allow.length) {
      html += `<div class="group-title safe" style="margin-top:14px;">公开安全放行 <span class="gt-n">${allow.length} 个</span></div><div class="col-list">`;
      allow.slice(0, 14).forEach((c) => {
        html += `<div class="col-item allow"><span class="ci-name">${esc(c.name)}</span><span class="ci-act">ALLOW</span></div>`;
      });
      if (allow.length > 14) html += `<div class="col-policy">… 另有 ${allow.length - 14} 个放行字段</div>`;
      html += `</div>`;
    }
  } else {
    html += `<div class="audit-note" style="margin-top:14px;">该表未进入精选深度审计集，仅展示拦截/脱敏清单（共 ${a.counts.total} 个字段，其中署名放行 ${a.counts.cite} 个、公开放行 ${a.counts.allow} 个）。</div>`;
  }

  panel.innerHTML = html;
  panel.scrollTop = 0;
}

// ───────────────────────── 右栏 · 真实样例行 Diff ─────────────────────────
export function renderDiff(data, code, rowIndex = 0, onRowChange) {
  const panel = $("tabDiff");
  const d = data.diff(code, rowIndex);
  if (!d) {
    panel.innerHTML = `<div class="empty">该表未缓存官方预览样例行。<br/>标杆场景的 11 张核心表已全部缓存，可点击左侧场景卡片查看。</div>`;
    return;
  }
  const s = d.sample;
  const sum = d.summary;

  // 官方预览以明文返回、且属于法人商密/安全凭证的字段（本层已脱敏）
  const SENSITIVE = /统一社会信用代码|统一信用代码|营业执照|注册资本|法定代表人|签名|公钥|oss地址|身份证|证件号码|手机|联系电话/;
  const plaintext = d.cells.filter((c) => c.state === "mask" && SENSITIVE.test(c.name));
  const leakCite = d.cells.filter((c) => c.state === "cite" && SENSITIVE.test(c.name));

  let html = `
    <div class="diff-head">
      <h3>${esc(s.title)}</h3>
      <div class="diff-sub">
        数据来源：官方 <code>/api/tables/{sourceCode}</code> 预览接口真实返回的样例行（非合成数据）<br/>
        开放分级：<b style="color:${s.open_type === "A" ? "var(--teal-3)" : "#fca5a5"}">${s.open_type} 类</b>
        · 提供方：${esc(s.provider)} · 官方字段数 ${s.official_field_count}
      </div>
    </div>
  `;

  if (plaintext.length && s.open_type === "B") {
    html += `
      <div class="leak-callout">
        <div class="lc-title">实测合规缺口 · 官方预览明文出库</div>
        这张 <b>B 类受限表</b>的官方预览以<b>明文</b>返回 <b>${plaintext.length}</b> 个法人商密字段
        （${plaintext.slice(0, 3).map((c) => `<b>${esc(c.name)}</b>`).join("、")}${plaintext.length > 3 ? " 等" : ""}），
        平台侧仅对个人身份证号做了掩码。本项目守卫层把这一层补上：执行 <b>Mask 不可逆脱敏</b>，
        使 Agent 调用时不再发生商密明文出库。
        ${leakCite.length ? `<br/>另有 <b>${leakCite.length}</b> 个敏感字段按「强制署名」放行（${leakCite.slice(0, 2).map((c) => esc(c.name)).join("、")}），须在输出中附 sourceCode。` : ""}
      </div>
    `;
  }

  html += `
    <div class="diff-summary">
      <div class="ds block"><b>${sum.block}</b><span>拦截移除</span></div>
      <div class="ds mask"><b>${sum.mask}</b><span>本层脱敏</span></div>
      <div class="ds pre"><b>${sum.premasked}</b><span>平台已脱敏</span></div>
      <div class="ds cite"><b>${sum.cite}</b><span>强制署名</span></div>
      <div class="ds keep"><b>${sum.keep}</b><span>原样放行</span></div>
    </div>
    <div class="diff-row-nav">
      <button data-row="${Math.max(0, rowIndex - 1)}" ${rowIndex === 0 ? "disabled" : ""}>上一行</button>
      <button data-row="${Math.min(d.rowCount - 1, rowIndex + 1)}" ${rowIndex >= d.rowCount - 1 ? "disabled" : ""}>下一行</button>
      <span class="drn-pos">样例行 ${rowIndex + 1} / ${d.rowCount}</span>
    </div>
    <table class="diff-table">
      <thead><tr><th>字段（按守卫动作分组）</th><th>官方预览原值</th><th>守卫后输出</th><th>动作</th></tr></thead>
      <tbody>
  `;

  const ORDER = { mask: 0, block: 1, premasked: 2, cite: 3, keep: 4 };
  const sorted = [...d.cells].sort((a, b) => (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9));
  sorted.forEach((c) => {
    const actLabel =
      c.state === "block" ? "BLOCK" : c.state === "mask" ? "MASK" : c.state === "premasked" ? "MASK*" : c.state === "cite" ? "CITE" : "ALLOW";
    const safeText =
      c.state === "block" ? "（字段整体移除）" : c.state === "premasked" ? `${esc(c.guarded)} · 平台已脱敏` : esc(c.guarded);
    html += `
      <tr class="s-${c.state}">
        <td class="d-name">${esc(c.name)}</td>
        <td class="d-raw">${c.raw === "" ? "—" : esc(c.raw)}</td>
        <td class="d-safe">${safeText}</td>
        <td class="d-act"><span class="badge ${
          c.state === "block" ? "badge-b" : c.state === "mask" || c.state === "premasked" ? "badge-warn" : "badge-hyg"
        }">${actLabel}</span></td>
      </tr>
    `;
  });

  html += `
      </tbody>
    </table>
    <div class="diff-legend">
      <span><i style="background:#ef4444"></i>拦截：字段整体移除，不进入 Agent 上下文</span>
      <span><i style="background:#f59e0b"></i>脱敏：本层不可逆掩码</span>
      <span><i style="background:#a78bfa"></i>平台已脱敏：官方预览已掩码，本层不重复处理</span>
      <span><i style="background:#38bdf8"></i>署名：原值放行但输出强制附 sourceCode</span>
    </div>
  `;

  panel.innerHTML = html;
  panel.scrollTop = 0;
  panel.querySelectorAll(".diff-row-nav button").forEach((b) => {
    b.addEventListener("click", () => onRowChange(Number(b.dataset.row)));
  });
}

// ───────────────────────── 右栏 · 复跑 ─────────────────────────
export function renderReplay(match, result, onReplay) {
  const panel = $("tabReplay");
  if (!match) {
    panel.innerHTML = `<div class="empty">先完成一次撮合，再来验证<strong>同输入严格同输出</strong>。</div>`;
    return;
  }
  let html = `
    <div class="manifest">
      <div class="mf-row"><span class="mf-lbl">RUN ID</span><span class="mf-val">${esc(match.run_id)}</span></div>
      <div class="mf-row"><span class="mf-lbl">INPUT HASH</span><span class="mf-val">${esc(match.input_hash)}</span></div>
      <div class="mf-row"><span class="mf-lbl">OUTPUT HASH</span><span class="mf-val">${esc(match.output_hash)}</span></div>
      <div class="mf-row"><span class="mf-lbl">QUESTION</span><span class="mf-val">${esc(match.question)}</span></div>
      <div class="mf-actions">
        <button class="btn btn-primary" id="replayBtn">一键复跑验证</button>
        <span class="mf-val" style="color:var(--mute)">SHA-256 · 确定性核心载荷</span>
      </div>
    </div>
  `;

  if (result) {
    html += `
      <div class="replay-stamp">
        <div class="rs-big">${result.consistent ? "哈希一致 · 可复现" : "哈希偏差 · 需排查"}</div>
        <div class="rs-sub">${esc(result.recomputed)} ${result.consistent ? "===" : "!=="} ${esc(result.stored)} · ${result.ms.toFixed(1)} ms</div>
      </div>
    `;
  }

  html += `
    <div class="group-title" style="margin-top:16px;color:var(--dim);">确定性核心载荷（参与哈希计算）</div>
    <div class="core-json">${esc(JSON.stringify(match.core, null, 2))}</div>
    <div class="audit-note" style="margin-top:12px;">
      <b>为什么可复现</b>：检索打分、排序与关联键推断全部为纯函数，无随机数、无外部模型调用；
      哈希基于键排序后的规范化 JSON，因此同输入必然得到同输出，可供第三方独立复算。
    </div>
  `;

  panel.innerHTML = html;
  const btn = $("replayBtn");
  if (btn) btn.addEventListener("click", onReplay);
}

// ───────────────────────── 底部流水线 ─────────────────────────
export function renderPipeline(data) {
  const el = $("pipeline");
  el.innerHTML = data.pipeline
    .map((p) => {
      const alert = p.id === "L2.5" || p.id === "L3";
      return `
        <div class="pipe-stage ${alert ? "is-alert" : ""}" title="${esc(p.detail)}">
          <div class="ps-top"><span class="ps-id">${esc(p.id)}</span><span class="ps-name">${esc(p.name)}</span></div>
          <div class="ps-metric">${esc(p.metric)}</div>
          <div class="ps-sub">${esc(p.sub)}</div>
        </div>
      `;
    })
    .join("");
}

// ───────────────────────── 悬停浮窗 ─────────────────────────
export function renderTooltip(data, regionName, info, stageRect) {
  const tip = $("tooltip");
  if (!regionName) {
    tip.hidden = true;
    return;
  }
  const reg = data.regionByName.get(regionName);
  if (!reg) {
    tip.hidden = true;
    return;
  }

  const topDomains = Object.entries(reg.domains)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  tip.innerHTML = `
    <div class="tt-name">${esc(reg.name)}</div>
    <div class="tt-tag">${reg.is_province ? "省级数据总枢 · 厅局直供" : "地市开放数据节点"}</div>
    <div class="tt-row"><span>数据表总量</span><b>${fmt(reg.total)}</b></div>
    <div class="tt-row"><span>A 类无条件开放</span><b class="teal">${fmt(reg.a)}（${reg.a_pct}%）</b></div>
    <div class="tt-row"><span>B 类受限</span><b class="${reg.b ? "red" : ""}">${fmt(reg.b)}</b></div>
    <div class="tt-sep"></div>
    <div class="tt-row"><span>高危表 / 拦截字段</span><b class="red">${fmt(reg.high)} / ${fmt(reg.pii_cols)}</b></div>
    <div class="tt-row"><span>强空间 3D 候选表</span><b>${fmt(reg.spatial)}</b></div>
    <div class="tt-row"><span>数据总行数</span><b>${fmt(reg.rows)}</b></div>
    <div class="tt-row"><span>字段清单缺失</span><b class="${reg.struct_missing_pct > 50 ? "amber" : ""}">${fmt(reg.struct_missing)}（${reg.struct_missing_pct}%）</b></div>
    <div class="tt-dom">${topDomains.map(([n, c]) => `<span>${esc(n)} ${fmt(c)}</span>`).join("")}</div>
    ${info && info.domain ? `<div class="tt-row" style="margin-top:6px;"><span>当前柱段</span><b>${esc(info.domain)}</b></div>` : ""}
  `;

  tip.hidden = false;
  const pad = 16;
  let x = (info?.x ?? stageRect.width / 2) + pad;
  let y = (info?.y ?? stageRect.height / 2) + pad;
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  if (x + tw > stageRect.width - 12) x = (info?.x ?? 0) - tw - pad;
  if (y + th > stageRect.height - 12) y = Math.max(12, (info?.y ?? 0) - th - pad);
  tip.style.left = `${Math.max(12, x)}px`;
  tip.style.top = `${Math.max(12, y)}px`;
}

export function showToast(msg, ms = 2600) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  el.style.animation = "none";
  void el.offsetWidth;
  el.style.animation = "";
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

export { esc, CAT_LABEL };
