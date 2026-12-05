// 数据访问层 + 确定性检索引擎
// 原则：所有数字来自 window.CT_DATA（由 scripts/export_bundle_v2.py 从真实 SQLite 导出），前端零硬编码统计值。
import { sha256Short, canonical } from "./sha256.js";

// ── 检索词表（业务词 + 地区词），用于把自然语言问题拆成可解释的检索词 ──────────
const TERMS = [
  // 地区
  "杭州", "宁波", "温州", "嘉兴", "湖州", "绍兴", "金华", "衢州", "舟山", "台州", "丽水", "浙江", "省级", "厅局",
  "富阳", "西湖", "拱墅", "桐庐", "淳安", "临安", "余杭", "萧山", "滨江", "上城", "钱塘", "建德",
  // 交通基建
  "网约车", "滴滴", "出行", "高速", "公路", "桥梁", "隧道", "道路", "公交", "地铁", "轨交", "港口", "航运",
  "水运", "客运", "货运", "物流", "车辆", "驾驶", "停车", "充电桩", "民航", "铁路", "交通", "路段", "桩号", "GPS", "定位",
  // 生态环保
  "环保", "生态", "环境", "空气", "水质", "气象", "天气", "水库", "河道", "水利", "降水", "降雨", "防汛",
  "污染", "排放", "固废", "垃圾", "森林", "林业", "绿化", "自然资源", "地质", "海洋", "碳", "水情", "监测",
  // 医疗健康
  "医疗", "卫生", "健康", "医院", "诊所", "药品", "药监", "医保", "疾控", "疫苗", "医师", "护士", "病历",
  "门诊", "住院", "卫健", "体检", "急救",
  // 基层治理
  "行政处罚", "执法", "司法", "公安", "消防", "应急", "安全", "信访", "政务", "办案", "证据", "社区",
  "街道", "网格", "民政", "社会组织", "基金会", "婚姻", "户籍", "信用", "监管", "通行证", "放射",
  // 企服资质
  "企业", "公司", "法人", "工商", "市场监管", "资质", "许可", "审批", "建筑", "施工", "房地产", "园区",
  "科创", "高企", "专利", "商标", "知识产权", "招投标", "采购", "工业", "制造", "尽调", "营业执照", "注册资本",
  // 文体旅游
  "文旅", "旅游", "景区", "公园", "博物馆", "图书馆", "文化", "体育", "场馆", "非遗", "文物", "酒店",
  "民宿", "演出", "电影", "广电", "景点", "书店", "艺术",
  // 民生保障
  "教育", "学校", "幼儿园", "高校", "学生", "教师", "就业", "社保", "养老", "公积金", "住房", "保障房",
  "救助", "低保", "残联", "慈善", "公益", "水电", "燃气", "便民", "人口", "农业", "农村",
  // 商贸流通
  "商贸", "商务", "出口", "进口", "通关", "海关", "外贸", "跨境", "消费", "市场", "批发", "零售", "电商",
  "金融", "银行", "税务", "财政", "价格", "供应链", "大宗",
];

// 通用词不参与打分（几乎所有标题都含，会把无关表顶到前面）
const GENERIC = new Set(["数据", "信息", "统计", "名录", "档案", "实时", "历史", "年度", "月度", "小时", "系统", "平台", "管理"]);

// 同义词扩展：让「医院」能召回「医疗机构 / 诊疗 / 门诊」
const SYNONYMS = {
  医院: ["医疗", "医疗机构", "诊疗", "门诊", "住院", "卫生", "体检"],
  医保: ["医保", "医疗保障", "定点", "药店"],
  学校: ["教育", "学生", "教师", "高校", "幼儿园", "小学", "初中"],
  养老: ["养老", "社保", "老年", "退休金"],
  就业: ["就业", "招聘", "失业", "人才", "岗位"],
  停车: ["停车", "停车场", "泊位", "车位"],
  空气: ["空气", "大气", "环境空气", "PM"],
  水库: ["水库", "水情", "水位", "水利", "河道"],
  网约车: ["网约车", "滴滴", "出租", "营运", "订单"],
  桥梁: ["桥梁", "桥", "隧道", "涵洞", "桩号"],
  建筑: ["建筑", "施工", "建设", "工程", "资质"],
  企业: ["企业", "法人", "工商", "市场主体", "公司"],
  信用: ["信用", "诚信", "失信", "评级", "征信"],
  民宿: ["民宿", "酒店", "住宿", "旅游"],
  景区: ["景区", "景点", "旅游", "文旅"],
  垃圾: ["垃圾", "固废", "环卫", "废弃物"],
  消防: ["消防", "应急", "火灾", "救援"],
  公交: ["公交", "地铁", "轨交", "客运", "车辆"],
  高速: ["高速", "公路", "道路", "路段"],
  出行: ["出行", "交通", "客运", "运输"],
  天气: ["天气", "气象", "降水", "降雨", "温度"],
  排污: ["排污", "排放", "污染", "环保"],
  执法: ["执法", "行政处罚", "办案", "监管"],
  食品: ["食品", "餐饮", "食药", "药品"],
  住房: ["住房", "保障房", "公积金", "房产", "房地产"],
  人口: ["人口", "户籍", "常住", "流动人口"],
  农业: ["农业", "农村", "农户", "农产品"],
  能源: ["能源", "电力", "用电", "充电"],
};

const REGION_TERMS = new Set([
  "杭州", "宁波", "温州", "嘉兴", "湖州", "绍兴", "金华", "衢州", "舟山", "台州", "丽水", "浙江",
]);

const STOP = /[，。、？！：；（）()《》“”"'的了是有在和与及有哪些如何想做面向想请问帮我找一下能否可以什么哪些数据源表]/g;

// 关联键候选（按优先级），从命中表的真实字段名里推断
const JOIN_CANDIDATES = [
  ["统一社会信用代码", /统一社会信用代码|统一信用代码|信用代码/],
  ["行政区划编码", /行政区划|区划编码|地区编码|区域编码|街道编码|所在区县/],
  ["企业/机构名称", /企业名称|单位名称|机构名称|主体名称|基金会名称/],
  ["监测站点ID", /站点|监测点|点位|水站/],
  ["车辆/设备编码", /车牌|车辆编号|设备编码|设备唯一|牌照/],
  ["路段/桩号", /路段|桩号|线路/],
  ["经纬度坐标", /经度|纬度|坐标/],
  ["时间戳/日期", /时间|日期|年份|年度|时间戳/],
];

const DEFAULT_JOIN_KEYS = ["行政区划编码", "时间戳/日期", "机构/主体名称"];

const fmt = (n) => Number(n || 0).toLocaleString("zh-CN");

export class CivicData {
  constructor(raw) {
    this.raw = raw;
    this.k = raw.kpis;
    this.kx = raw.kpis_ext;
    this.pipeline = raw.pipeline || [];
    this.regions = raw.regions;
    this.domains = raw.domains;
    this.matrix = raw.matrix;
    this.presets = raw.presets;
    this.samples = raw.samples.samples || {};
    this.audits = raw.audits || {};
    this.dict = raw.dict;
    this.cols = raw.tables.cols;
    this.rows = raw.tables.rows;
    this.ci = Object.fromEntries(this.cols.map((c, i) => [c, i]));
    this._byCode = new Map();
    this.rows.forEach((r, i) => this._byCode.set(r[0], i));
    this.regionByName = new Map(this.regions.map((r) => [r.name, r]));
    this.domainByName = new Map(this.domains.map((d) => [d.name, d]));
  }

  // ── 行访问 ──────────────────────────────────────────────────────────
  row(i) {
    const r = this.rows[i];
    const c = this.ci;
    return {
      code: r[c.code],
      title: r[c.title],
      provider: this.dict.prov[r[c.prov]] || "",
      domain: this.dict.dom[r[c.dom]] || "",
      region: this.dict.reg[r[c.reg]] || "",
      open: this.dict.open[r[c.open]],
      rows: r[c.rows],
      hygiene: r[c.hyg],
      risk: this.dict.risk[r[c.risk]],
      ncol: r[c.ncol],
      pii: r[c.pii],
      noise: r[c.noise],
      spatial: r[c.spatial],
      cycleRaw: r[c.cyc_raw],
      cycleNorm: r[c.cyc_norm],
      cycleDirty: r[c.cyc_dirty],
      dtype: r[c.dtype],
      act: r[c.act], // [block, mask, cite, allow]
      _i: i,
    };
  }

  table(code) {
    const i = this._byCode.get(code);
    return i === undefined ? null : this.row(i);
  }

  // ── 字段级审计 ──────────────────────────────────────────────────────
  audit(code) {
    const t = this.table(code);
    if (!t) return null;
    const a = this.audits[code] || { b: [], m: [] };
    return {
      code,
      block: (a.b || []).map(([n, c, rv]) => ({ name: n, category: c, review: !!rv })),
      mask: (a.m || []).map(([n, c, rv]) => ({ name: n, category: c, review: !!rv })),
      full: (a.full || []).map(([n, act, cat, lvl, noise, ntype, rv]) => ({
        name: n,
        action: act,
        category: cat,
        level: lvl,
        isNoise: !!noise,
        noiseType: ntype || "",
        review: !!rv,
      })),
      hasFull: !!a.full,
      counts: { block: t.act[0], mask: t.act[1], cite: t.act[2], allow: t.act[3], total: t.ncol },
    };
  }

  // ── 检索词抽取 ──────────────────────────────────────────────────────
  /** 返回 { primary: [...], weighted: [{t, w}] } */
  extractTerms(question) {
    const q = (question || "").trim();
    const primary = [];
    const seen = new Set();
    for (const t of TERMS) {
      if (q.includes(t) && !seen.has(t) && !GENERIC.has(t)) {
        seen.add(t);
        primary.push(t);
      }
    }
    if (primary.length === 0) {
      const cleaned = q.replace(STOP, " ").replace(/\s+/g, " ").trim();
      for (let i = 0; i + 2 <= cleaned.length; i++) {
        const g = cleaned.slice(i, i + 2);
        if (g.trim().length === 2 && !seen.has(g) && !GENERIC.has(g)) {
          seen.add(g);
          primary.push(g);
        }
      }
    }
    const limited = primary.slice(0, 12);
    const weighted = [];
    const wseen = new Set();
    limited.forEach((t) => {
      if (!wseen.has(t)) {
        wseen.add(t);
        weighted.push({ t, w: 1 });
      }
      (SYNONYMS[t] || []).forEach((syn) => {
        if (!wseen.has(syn)) {
          wseen.add(syn);
          weighted.push({ t: syn, w: 0.6, from: t });
        }
      });
    });
    return { primary: limited, weighted };
  }

  // ── 确定性检索 ──────────────────────────────────────────────────────
  search(question, opts = {}) {
    const q = (question || "").trim();
    const preset = this.presets.find((p) => p.id === opts.presetId || (opts.presetId === undefined && p.question === q));
    const domainFilter = opts.domain || null;
    const regionFilter = opts.region || null;

    if (preset) {
      const a = preset.a_codes.map((c) => this.table(c)).filter(Boolean);
      const b = preset.b_codes.map((c) => this.table(c)).filter(Boolean);
      const terms = this.extractTerms(q).primary;
      return {
        preset: preset.id,
        question: q,
        terms,
        a,
        b,
        focusRegion: preset.focus_region,
        joinKeys: preset.join_keys,
        insight: preset.insight,
        matchedTotal: a.length + b.length,
      };
    }

    const { primary, weighted } = this.extractTerms(q);
    const terms = primary;
    const c = this.ci;
    const scored = [];
    const regionHint = primary.find((t) => REGION_TERMS.has(t));

    for (let i = 0; i < this.rows.length; i++) {
      const r = this.rows[i];
      if (domainFilter && this.dict.dom[r[c.dom]] !== domainFilter) continue;
      if (regionFilter && this.dict.reg[r[c.reg]] !== regionFilter) continue;

      const title = r[c.title];
      const prov = this.dict.prov[r[c.prov]] || "";
      const dom = this.dict.dom[r[c.dom]] || "";
      const reg = this.dict.reg[r[c.reg]] || "";
      let score = 0;
      const matched = [];
      for (const { t, w, from } of weighted) {
        let s = 0;
        if (title.includes(t)) s += 6;
        if (dom.includes(t)) s += 4;
        if (prov.includes(t)) s += 3;
        if (reg.includes(t)) s += 3;
        if (s > 0) {
          score += s * w;
          matched.push(from ? `${from}→${t}` : t);
        }
      }
      if (score === 0) continue;
      if (regionHint && reg.includes(regionHint)) score += 5;
      if (r[c.ncol] > 0) score += 1; // 结构已解析的表优先
      scored.push({ i, score, matched });
    }

    scored.sort((x, y) => {
      if (y.score !== x.score) return y.score - x.score;
      const dr = this.rows[y.i][c.rows] - this.rows[x.i][c.rows];
      if (dr !== 0) return dr;
      return this.rows[x.i][c.code] < this.rows[y.i][c.code] ? -1 : 1;
    });

    const top = scored.slice(0, 60).map((s) => ({ ...this.row(s.i), _score: s.score, _matched: s.matched }));
    const a = top.filter((t) => t.open === "A").slice(0, 4);
    const b = top.filter((t) => t.open === "B").slice(0, 3);

    const focusRegion = regionHint ? `${regionHint}市` : top[0]?.region || "浙江省";
    const validFocus = this.regionByName.has(focusRegion) ? focusRegion : "浙江省";

    return {
      preset: null,
      question: q,
      terms,
      a,
      b,
      focusRegion: validFocus,
      joinKeys: this.inferJoinKeys([...a, ...b]),
      insight: this.buildInsight(q, terms, a, b, scored.length),
      matchedTotal: scored.length,
    };
  }

  inferJoinKeys(tables) {
    const names = new Set();
    tables.forEach((t) => {
      const a = this.audits[t.code];
      if (a && a.full) a.full.forEach((f) => names.add(f[0]));
    });
    if (names.size === 0) return DEFAULT_JOIN_KEYS;
    const blob = [...names].join("|");
    const out = JOIN_CANDIDATES.filter(([, re]) => re.test(blob)).map(([label]) => label);
    return out.length ? out.slice(0, 3) : DEFAULT_JOIN_KEYS;
  }

  buildInsight(q, terms, a, b, total) {
    const parts = [];
    parts.push(`从全库 ${fmt(this.k.total_tables)} 张表中召回 ${fmt(total)} 张候选表`);
    if (a.length) parts.push(`其中 A 类无条件开放 ${a.length} 张可直接调用`);
    if (b.length) parts.push(`B 类受限 ${b.length} 张已触发守卫熔断`);
    const big = [...a, ...b].filter((t) => t.rows >= 1e8);
    if (big.length) parts.push(`含 ${big.length} 张亿级行表（最高 ${fmt(big[0].rows)} 行）`);
    return parts.join("，") + "。";
  }

  // ── 场景匹配 + Run Manifest ─────────────────────────────────────────
  match(question, opts = {}) {
    const res = this.search(question, opts);
    const core = {
      question: res.question,
      a_codes: res.a.map((t) => t.code),
      b_codes: res.b.map((t) => t.code),
      join_keys: res.joinKeys,
    };
    const inputHash = sha256Short(`${res.question}|${opts.presetId || ""}|${opts.domain || ""}|${opts.region || ""}`);
    const outputHash = sha256Short(canonical(core));
    const runId = `run_${outputHash.slice(0, 10)}`;

    const links = [];
    const seen = new Set();
    [...res.a, ...res.b].forEach((t) => {
      const src = this.regionByName.has(t.region) ? t.region : "浙江省";
      const key = `${res.focusRegion}->${src}:${t.open}`;
      if (!seen.has(key)) {
        seen.add(key);
        links.push({ from: res.focusRegion, to: src, open_type: t.open, title: t.title, code: t.code });
      }
    });

    return {
      ...res,
      run_id: runId,
      input_hash: inputHash,
      output_hash: outputHash,
      core,
      links,
      defaultAudit: res.b[0]?.code || res.a[0]?.code || null,
      agentCard: this.agentCard(res),
    };
  }

  /** 复跑：同一输入重新执行检索，比对输出哈希 */
  replay(manifest) {
    const t0 = performance.now();
    const again = this.match(manifest.question, manifest.opts);
    const ms = performance.now() - t0;
    return {
      ms,
      recomputed: again.output_hash,
      stored: manifest.output_hash,
      consistent: again.output_hash === manifest.output_hash,
      core: again.core,
    };
  }

  agentCard(res) {
    return {
      schema: "civictwin-agent-datacard/v1",
      generated_by: "数图 · CivicTwin 3D",
      question: res.question,
      safe_a_sources: res.a.map((t) => ({
        sourceCode: t.code,
        title: t.title,
        provider: t.provider,
        region: t.region,
        domain: t.domain,
        dataCount: t.rows,
        openType: "A",
        policy: "Allow + Require Citation（输出强制附带 sourceCode 溯源署名）",
      })),
      guarded_b_sources: res.b.map((t) => ({
        sourceCode: t.code,
        title: t.title,
        provider: t.provider,
        region: t.region,
        openType: "B",
        riskLevel: t.risk,
        blockedFields: t.act[0],
        maskedFields: t.act[1],
        policy: "Sandbox Only · Block/Mask 强制 · 严禁二次分发",
      })),
      join_keys: res.joinKeys,
      guard_contract: {
        citation_required: true,
        pii_block: true,
        no_redistribution: true,
        audit_trail: "run_id + input_hash + output_hash",
      },
    };
  }

  // ── 真实样例行脱敏 Diff ─────────────────────────────────────────────
  sample(code) {
    return this.samples[code] || null;
  }

  /** 生成「官方预览原始行 vs 守卫后安全行」逐格对照 */
  diff(code, rowIndex = 0) {
    const s = this.sample(code);
    if (!s) return null;
    const header = s.header;
    const rawRow = s.rows[rowIndex] || [];
    const cells = header.map((name, i) => {
      const g = s.guard[name] || { action: "Allow", pii_category: "public_safe", is_noise: 0 };
      const raw = rawRow[i] === undefined || rawRow[i] === null ? "" : String(rawRow[i]);
      const preMasked = raw.includes("*");
      let guarded = raw;
      let state = "keep";
      if (g.action === "Block") {
        guarded = "";
        state = "block";
      } else if (g.action === "Mask") {
        guarded = preMasked ? raw : maskValue(raw, g.pii_category);
        state = preMasked ? "premasked" : "mask";
      } else if (g.action === "Require Citation") {
        state = "cite";
      }
      return {
        name,
        raw,
        guarded,
        state,
        action: g.action,
        category: g.pii_category,
        preMasked,
        policy: g.policy_ref || "",
      };
    });

    const summary = {
      total: cells.length,
      block: cells.filter((c) => c.state === "block").length,
      mask: cells.filter((c) => c.state === "mask").length,
      premasked: cells.filter((c) => c.state === "premasked").length,
      cite: cells.filter((c) => c.state === "cite").length,
      keep: cells.filter((c) => c.state === "keep").length,
      leaked: cells.filter((c) => c.state !== "block" && c.state !== "mask" && c.state !== "premasked" && isSensitiveName(c.name)).length,
    };
    return { sample: s, cells, summary, rowIndex, rowCount: s.rows.length };
  }
}

function isSensitiveName(name) {
  return /统一社会信用代码|统一信用代码|身份证|证件号码|手机|联系电话|签名|公钥|oss地址|营业执照|注册资本|法定代表人/.test(name);
}

export function maskValue(v, category) {
  const s = String(v);
  const n = s.length;
  if (n === 0) return s;
  if (s.includes("*")) return s;
  if (n <= 4) return "*".repeat(n);
  if (category === "corp_sensitive") {
    return s.slice(0, 4) + "*".repeat(Math.max(4, n - 6)) + s.slice(-2);
  }
  if (category === "personal_pii") {
    return s.slice(0, 3) + "*".repeat(Math.max(4, n - 5)) + s.slice(-2);
  }
  return s.slice(0, 2) + "*".repeat(Math.max(2, n - 4)) + s.slice(-2);
}

export { fmt };
