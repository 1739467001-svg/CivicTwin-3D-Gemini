// 数图 · CivicTwin 3D —— 应用入口
import { CivicData } from "./data.js";
import { TwinScene } from "./scene.js";
import * as P from "./panels.js";
import { renderValueView, renderLongtailView, renderCardView } from "./views.js";
import { Tour } from "./story.js";

const $ = (id) => document.getElementById(id);
const app = $("app");

// ───────────────────────── 数字滚动 ─────────────────────────
function animateNumber(el, target, { duration = 900, suffix = "", decimals = 0 } = {}) {
  const start = performance.now();
  const from = 0;
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const v = from + (target - from) * eased;
    el.textContent = (decimals ? v.toFixed(decimals) : Math.round(v).toLocaleString("zh-CN")) + suffix;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function boot() {
  const raw = window.CT_DATA;
  const geo = window.CT_GEO;
  if (!raw || !geo) {
    $("loading").innerHTML = `<div class="loading-inner"><div class="loading-text" style="color:#fca5a5">数据文件未加载：请确认 frontend/data/bundle.js 与 geo.js 存在。</div></div>`;
    return;
  }

  const data = new CivicData(raw);
  const k = data.k;
  const kx = data.kx;
  const bf = raw.backfill || {};

  const state = {
    match: null,
    selectedCode: null,
    mode: "clean",
    domain: null,
    region: null,
    tab: "audit",
    diffRow: 0,
    replayResult: null,
  };

  // ── 顶部 KPI ──
  const kpiEls = {
    tables: document.querySelector('[data-kpi="tables"]'),
    cols: document.querySelector('[data-kpi="cols"]'),
    openA: document.querySelector('[data-kpi="openA"]'),
    guard: document.querySelector('[data-kpi="guard"]'),
    cover: document.querySelector('[data-kpi="cover"]'),
  };
  animateNumber(kpiEls.tables, k.total_tables);
  animateNumber(kpiEls.cols, k.total_columns);
  animateNumber(kpiEls.openA, k.open_a);
  animateNumber(kpiEls.guard, k.blocked_columns + k.masked_columns);
  animateNumber(kpiEls.cover, bf.available ? bf.coverage_after_pct : kx.struct_parsed_pct, { decimals: 1, suffix: "%" });
  kpiEls.openA.parentElement.querySelector("span").textContent = `A 类无条件开放 · ${k.open_a_pct}%`;
  kpiEls.cover.parentElement.querySelector("span").textContent = bf.available
    ? `字段级守卫覆盖 · 补全前 ${bf.coverage_before_pct}%`
    : "字段级守卫覆盖";

  // ── 3D 场景 ──
  const stage = $("stage");
  const scene = new TwinScene({
    container: stage,
    data: raw,
    geo,
    onHover: (region, info) => {
      P.renderTooltip(data, region, info, stage.getBoundingClientRect());
    },
    onSelect: (region) => selectRegion(region),
  });

  scene.onQuality = (q, avg) => {
    app.classList.toggle("low-power", q >= 1);
    console.warn(`[quality] 帧时间 ${(avg * 1000).toFixed(1)}ms，已降至画质档 ${q}`);
  };

  // ── 面板初始化 ──
  P.renderPipeline(data);
  P.renderPresets(data, (p) => {
    P.setActivePreset(p.id);
    $("questionInput").value = p.question;
    runMatch(p.question, p.id);
  });
  P.renderDomainChips(data, (d) => {
    state.domain = d;
    P.setActiveDomain(d);
    scene.setDomainFilter(d);
    if (state.match) {
      runMatch(state.match.question, state.match.preset, { keepSelection: true });
    } else if (d) {
      // 尚无查询时，直接以该领域发起一次默认撮合，让图层立刻可用
      $("questionInput").value = `${d}领域有哪些高可靠数据源？`;
      P.setActivePreset(null);
      runMatch($("questionInput").value, null);
    }
  });

  // ── 核心流程 ──
  function setMode(mode, animate = true) {
    state.mode = mode;
    scene.setMode(mode, animate);
    document.querySelectorAll("#modeToggle .seg-btn").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.mode === mode);
    });
  }

  function clearMatch() {
    state.match = null;
    state.selectedCode = null;
    state.replayResult = null;
    $("insightCard").hidden = true;
    $("copyCardBtn").disabled = true;
    $("matchResults").innerHTML = `<div class="empty">点击上方任意<strong>标杆真问题</strong>，或自由输入问题，实时触发 <strong>3D 飞镜连线 · A 类选品 · B 类 PII 熔断审计</strong>。</div>`;
    $("tabAudit").innerHTML = `<div class="empty">点击左侧任意数据表，查看 <strong>SQLite 真实字段级清洗结果、PII 熔断清单与协议依据</strong>。</div>`;
    $("tabDiff").innerHTML = `<div class="empty">标杆表已缓存<strong>官方预览接口的真实样例行</strong>，可逐格对照「原始行 vs 守卫后安全行」。</div>`;
    $("tabReplay").innerHTML = `<div class="empty">先完成一次撮合，再来验证<strong>同输入严格同输出</strong>。</div>`;
    P.setActivePreset(null);
    scene.setLinks([]);
  }

  function runMatch(question, presetId = null, opts = {}) {
    const m = data.match(question, {
      presetId,
      domain: state.domain,
      region: state.region,
    });
    state.match = m;
    state.match.opts = { presetId, domain: state.domain, region: state.region };
    state.replayResult = null;
    if (!opts.keepSelection) {
      state.selectedCode = m.defaultAudit;
      state.diffRow = 0;
    }

    P.renderInsight(m);
    P.renderResults(m, state.selectedCode, selectTable);
    $("copyCardBtn").disabled = false;

    scene.setLinks(m.links);
    scene.flyToRegion(m.focusRegion, true);
    scene.selectRegion(m.focusRegion === "浙江省" ? "浙江省" : m.focusRegion);

    if (state.selectedCode) {
      renderAuditAndDiff();
    }
    P.renderReplay(m, null, runReplay);
    return m;
  }

  function renderAuditAndDiff() {
    P.renderAudit(data, state.selectedCode);
    P.renderDiff(data, state.selectedCode, state.diffRow, onDiffRowChange);
  }

  function onDiffRowChange(row) {
    state.diffRow = row;
    P.renderDiff(data, state.selectedCode, row, onDiffRowChange);
  }

  function selectTable(code) {
    state.selectedCode = code;
    state.diffRow = 0;
    document.querySelectorAll("#matchResults .tbl-card").forEach((c) => {
      c.classList.toggle("is-selected", c.dataset.code === code);
    });
    P.renderAudit(data, code);
    P.renderDiff(data, code, 0, onDiffRowChange);
    const t = data.table(code);
    if (t) scene.pulseRegion(t.region);
  }

  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll("#rightTabs .tab").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.tab === tab);
    });
    $("tabAudit").hidden = tab !== "audit";
    $("tabDiff").hidden = tab !== "diff";
    $("tabReplay").hidden = tab !== "replay";
  }

  function runReplay() {
    if (!state.match) return null;
    const r = data.replay({ question: state.match.question, opts: state.match.opts, output_hash: state.match.output_hash });
    state.replayResult = r;
    P.renderReplay(state.match, r, runReplay);
    P.showToast(r.consistent ? `复跑验证通过：${r.recomputed} === ${r.stored}（${r.ms.toFixed(1)} ms）` : "复跑哈希偏差，请检查检索确定性", 3200);
    return r;
  }

  function selectRegion(name) {
    if (!name) return;
    // 再次点击同一地区 → 取消筛选
    if (state.region === name) {
      state.region = null;
      scene.selectRegion(null);
      scene.flyToOverview(true);
      if (state.match) runMatch(state.match.question, state.match.preset, { keepSelection: true });
      P.showToast("已取消地区筛选");
      return;
    }
    state.region = name;
    scene.selectRegion(name);
    scene.flyToRegion(name, true);
    const reg = data.regionByName.get(name);
    P.showToast(
      name === "浙江省"
        ? `省级数据总枢：${P.fmt(reg.total)} 张表，B 类受限 ${P.fmt(reg.b)} 张（${(100 - reg.a_pct).toFixed(1)}%）`
        : `${name}：${P.fmt(reg.total)} 张表，A 类占比 ${reg.a_pct}%`
    );
    if (state.match) {
      runMatch(state.match.question, state.match.preset, { keepSelection: true });
    } else {
      runMatch(`${name}有哪些高可靠数据源？`, null, { keepSelection: false });
    }
  }

  // ── 事件绑定 ──
  document.querySelectorAll("#modeToggle .seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      setMode(b.dataset.mode, true);
      P.showToast(b.dataset.mode === "raw" ? "治理前：省级 B 类高危与噪声凸显" : "治理后：合规护盾合拢，11 地市 100% A 类可信态");
    });
  });

  $("matchBtn").addEventListener("click", () => {
    const q = $("questionInput").value.trim();
    if (!q) {
      P.showToast("请先输入一个真问题，或点击上方标杆场景");
      return;
    }
    P.setActivePreset(null);
    state.region = null;
    runMatch(q, null);
  });

  $("questionInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("matchBtn").click();
  });

  document.querySelectorAll("#rightTabs .tab").forEach((b) => {
    b.addEventListener("click", () => setTab(b.dataset.tab));
  });

  $("camOverview").addEventListener("click", () => {
    state.region = null;
    scene.selectRegion(null);
    scene.flyToOverview(true);
  });
  $("camHangzhou").addEventListener("click", () => {
    state.region = null;
    scene.selectRegion("杭州市");
    scene.flyToRegion("杭州市", true);
  });
  $("camProvince").addEventListener("click", () => {
    state.region = null;
    setMode("raw", true);
    scene.selectRegion("浙江省");
    scene.flyToRegion("浙江省", true);
    P.showToast("省级高敏区：3,367 张 B 类受限表 100% 集中于此");
  });

  $("copyCardBtn").addEventListener("click", async () => {
    if (!state.match) return;
    const text = JSON.stringify(state.match.agentCard, null, 2);
    const ok = await copyText(text);
    openCard(ok);
    P.showToast(ok ? "已复制 Agent / MCP 接入卡片 JSON" : "已打开卡片视图，请全选后手动复制", 2600);
  });

  function openCard(copied) {
    scene.setPaused(true);
    renderCardView(
      data,
      state.match,
      copied,
      () => {
        $("viewCard").hidden = true;
        scene.setPaused(false);
      },
      async () => {
        const ok = await copyText(JSON.stringify(state.match.agentCard, null, 2));
        P.showToast(ok ? "已复制" : "请全选 JSON 后按 ⌘C / Ctrl+C");
      }
    );
  }

  $("btnValue").addEventListener("click", () => {
    scene.setPaused(true);
    renderValueView(data, () => {
      $("viewValue").hidden = true;
      scene.setPaused(false);
    });
  });
  $("btnLongtail").addEventListener("click", () => {
    scene.setPaused(true);
    renderLongtailView(data, () => {
      $("viewLongtail").hidden = true;
      scene.setPaused(false);
    });
  });

  // ── 导览 ──
  const ctx = {
    scene,
    data,
    setMode,
    clearMatch,
    setTab,
    selectTable,
    runPreset: async (id) => {
      const p = data.presets.find((x) => x.id === id);
      if (!p) return;
      P.setActivePreset(p.id);
      $("questionInput").value = p.question;
      state.region = null;
      state.domain = null;
      P.setActiveDomain(null);
      scene.setDomainFilter(null);
      runMatch(p.question, p.id);
    },
    runReplay: async () => runReplay(),
    highlightPipeline: () => {
      const el = kpiEls.cover.parentElement;
      el.style.transition = "box-shadow .4s, border-color .4s";
      el.style.boxShadow = "0 0 0 3px rgba(245,158,11,0.35), 0 0 34px rgba(245,158,11,0.5)";
      el.style.borderColor = "#f59e0b";
      setTimeout(() => {
        el.style.boxShadow = "";
        el.style.borderColor = "";
      }, 3200);
    },
  };

  const tour = new Tour({ data, ctx });
  $("btnTour").addEventListener("click", () => {
    scene.setVerticalShift(92);
    tour.start();
  });
  $("tourNext").addEventListener("click", () => tour.next());
  $("tourPrev").addEventListener("click", () => tour.prev());
  $("tourExit").addEventListener("click", () => {
    tour.stop();
    scene.setVerticalShift(0);
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!$("viewValue").hidden) {
        $("viewValue").hidden = true;
        scene.setPaused(false);
        return;
      }
      if (!$("viewLongtail").hidden) {
        $("viewLongtail").hidden = true;
        scene.setPaused(false);
        return;
      }
      if (!$("viewCard").hidden) {
        $("viewCard").hidden = true;
        scene.setPaused(false);
        return;
      }
      if (tour.active) {
        tour.stop();
        scene.setVerticalShift(0);
        return;
      }
    }
    if (tour.active && (e.key === "ArrowRight" || e.key === " ")) {
      e.preventDefault();
      tour.next();
    }
    if (tour.active && e.key === "ArrowLeft") {
      e.preventDefault();
      tour.prev();
    }
  });

  // ── 启动 ──
  setTimeout(() => {
    app.classList.remove("is-loading");
    scene.flyToOverview(true);
    scene.setAutoRotate(true);
  }, 320);

  // 暴露给控制台，便于现场调试
  window.__CT = { data, scene, state, tour, runMatch, setMode, selectTable };
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {
    /* fallthrough */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    return false;
  }
}

function safeBoot() {
  try {
    boot();
  } catch (err) {
    console.error("[boot] 启动失败", err);
    const box = $("loading");
    if (box) {
      box.innerHTML = `<div class="loading-inner" style="max-width:760px;padding:0 24px">
        <div class="loading-text" style="color:#fca5a5;font-size:14px;margin-bottom:10px">启动失败：${String(err && err.message ? err.message : err)}</div>
        <div class="loading-text" style="color:#63748e;font-size:11.5px;white-space:pre-wrap;text-align:left;font-family:var(--mono)">${String(err && err.stack ? err.stack : "").slice(0, 900)}</div>
      </div>`;
    }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", safeBoot);
} else {
  safeBoot();
}
