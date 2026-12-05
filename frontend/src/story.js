// 5 分钟路演导览：8 幕自动播放剧本
// 每一幕都同时驱动 3D 运镜、治理态、面板内容与字幕，主持人只需点「下一步」。
import { fmt, fmtRows } from "./panels.js";

const $ = (id) => document.getElementById(id);

export function buildBeats(data) {
  const k = data.k;
  const kx = data.kx;
  const prov = data.regions.find((r) => r.is_province);
  const cities = data.regions.filter((r) => !r.is_province);
  const cityTotal = cities.reduce((a, r) => a + r.total, 0);
  const hz = data.regionByName.get("杭州市");
  const bf = data.raw.backfill || {};

  const presetCompliance = data.presets.find((p) => p.id === "compliance");
  const presetTraffic = data.presets.find((p) => p.id === "traffic");
  const demoTable = presetCompliance.b_codes[0];
  const demoAudit = data.audit(demoTable);
  const demoDiff = data.diff(demoTable, 0);

  return [
    {
      id: "s1",
      title: "23,476 张表，我们先做了一次全库体检",
      text: `官方数据目录远端返回 <b>23,897</b> 条记录，按 <code>sourceCode</code> 去重后实得 <b>${fmt(k.total_tables)}</b> 张唯一表——其中有 <b>421</b> 条重复记录、<b>${kx.empty_tables}</b> 张空表、<b>${kx.abnormal_tables}</b> 张采集异常表。我们对 <b>${fmt(k.total_columns)}</b> 个字段逐一做了结构解析与敏感扫描。`,
      metrics: [
        { v: fmt(k.total_tables), l: "唯一数据表", c: "teal" },
        { v: fmt(k.total_columns), l: "已扫描字段", c: "" },
        { v: fmtRows(k.total_rows), l: "覆盖数据行数", c: "gold" },
        { v: fmt(kx.struct_missing_tables), l: "字段清单缺失表", c: "amber" },
      ],
      setup: async (ctx) => {
        ctx.setMode("raw", false);
        ctx.scene.setLinks([]);
        ctx.scene.selectRegion(null);
        ctx.scene.flyToOverview(true);
        ctx.clearMatch();
      },
    },
    {
      id: "s2",
      title: "反常识发现：受限数据 100% 集中在省级",
      text: `全库 <b>${fmt(k.open_b)}</b> 张 B 类受限表，<em>100% 来自浙江省级厅局</em>，占省级表的 <b>${(100 - prov.a_pct).toFixed(1)}%</b>；而全省 11 个地市的 <b>${fmt(cityTotal)}</b> 张表——含杭州 ${fmt(hz.total)} 张——<em>100% 是 A 类无条件开放</em>。这意味着「申请门槛」是省级机制，不是地市的。`,
      metrics: [
        { v: fmt(prov.b), l: "省级 B 类受限表", c: "red" },
        { v: `${(100 - prov.a_pct).toFixed(1)}%`, l: "占省级表比例", c: "red" },
        { v: fmt(cityTotal), l: "11 地市表（100% A 类）", c: "teal" },
        { v: fmt(hz.total), l: "其中杭州市", c: "teal" },
      ],
      setup: async (ctx) => {
        ctx.setMode("raw", false);
        ctx.scene.flyToRegion("浙江省", true);
        ctx.scene.selectRegion("浙江省");
      },
    },
    {
      id: "s3",
      title: "一键治理：从告警态到可信态",
      text: `治理前，省级总枢是<em>红色告警</em>，风险粒子在省域上空翻涌；切换治理态后，一道扫描波从总枢向外扫过全省，<b>${fmt(k.blocked_columns)}</b> 个字段被拦截、<b>${fmt(k.masked_columns)}</b> 个字段被不可逆脱敏，总枢套上青色合规护盾。`,
      metrics: [
        { v: fmt(k.blocked_columns), l: "Block 拦截字段", c: "red" },
        { v: fmt(k.masked_columns), l: "Mask 脱敏字段", c: "amber" },
        { v: fmt(k.citation_columns), l: "强制署名放行", c: "" },
        { v: fmt(k.high_risk_tables), l: "高危表", c: "red" },
      ],
      setup: async (ctx) => {
        ctx.setMode("clean", true);
        ctx.scene.flyToOverview(true);
        ctx.scene.selectRegion(null);
      },
    },
    {
      id: "s4",
      title: "合规熔断：21 个 PII 字段，一个都不出库",
      text: `以《浙里建-建筑市场监管-企业基本信息》为例：<b>${demoAudit.counts.total}</b> 个字段中，守卫层拦截 <b>${demoAudit.counts.block}</b> 个（含 9 个负责人身份证号与 ODS 同步噪声），脱敏 <b>${demoAudit.counts.mask}</b> 个法人商密字段。字段名与动作 <em>100% 来自真实扫描结果</em>，不是演示数据。`,
      metrics: [
        { v: demoAudit.counts.total, l: "字段总数", c: "" },
        { v: demoAudit.counts.block, l: "Block 拦截", c: "red" },
        { v: demoAudit.counts.mask, l: "Mask 脱敏", c: "amber" },
        { v: demoAudit.counts.cite, l: "强制署名", c: "" },
      ],
      setup: async (ctx) => {
        ctx.setMode("clean", false);
        await ctx.runPreset("compliance");
        ctx.selectTable(demoTable);
        ctx.setTab("audit");
        ctx.scene.flyToRegion("浙江省", true);
        ctx.scene.selectRegion("浙江省");
      },
    },
    {
      id: "s5",
      title: "真实样例行：官方预览仍返回明文商密",
      text: `这是官方预览接口<b>真实返回</b>的样例行。对这张 B 类受限表，官方已对身份证号做了掩码，但仍以<em>明文</em>返回「统一社会信用代码」「注册资本」等法人商密字段，以及 ODS 同步噪声。我们的守卫层把这一层补上：<b>${demoDiff.summary.block}</b> 个字段整体移除、<b>${demoDiff.summary.mask}</b> 个字段本层脱敏。`,
      metrics: [
        { v: demoDiff.summary.block, l: "拦截移除", c: "red" },
        { v: demoDiff.summary.mask, l: "本层脱敏", c: "amber" },
        { v: demoDiff.summary.premasked, l: "平台已脱敏", c: "" },
        { v: demoDiff.summary.total, l: "样例行字段数", c: "teal" },
      ],
      setup: async (ctx) => {
        ctx.selectTable(demoTable);
        ctx.setTab("diff");
        ctx.scene.flyToRegion("浙江省", true);
        ctx.scene.selectRegion("浙江省");
      },
    },
    {
      id: "s6",
      title: "空间选品：杭州亿级 A 类表，3D 溯源连线",
      text: `换一个真问题——「杭州网约车出行与高速桥梁通行安全有哪些高可靠数据源？」。系统召回富阳网约车营运数据 <b>3.66 亿行</b>、网约车订单 <b>8,148 万行</b>、省交通厅高速桥梁 <b>5.26 万行</b>，全部 A 类可直接调用；涉及放射物品运输通行证时自动熔断。`,
      metrics: [
        { v: "3.66 亿", l: "富阳网约车营运数据", c: "teal" },
        { v: "8,148 万", l: "网约车订单", c: "teal" },
        { v: "5.26 万", l: "省厅高速桥梁", c: "teal" },
        { v: "16", l: "通行证 PII 拦截", c: "red" },
      ],
      setup: async (ctx) => {
        await ctx.runPreset("traffic");
        ctx.setTab("audit");
        ctx.scene.flyToRegion("杭州市", true);
        ctx.scene.selectRegion("杭州市");
      },
    },
    {
      id: "s7",
      title: "确定性复跑：同输入，严格同输出",
      text: `每次撮合都生成 <code>run_id</code>、<code>input_hash</code> 与 <code>output_hash</code>。现场点「一键复跑」，系统用同一问题重新执行检索并比对 SHA-256——<em>毫秒级一致</em>。检索打分、排序与关联键推断全部是纯函数，无随机数、无外部模型调用。`,
      metrics: [
        { v: "SHA-256", l: "哈希算法", c: "" },
        { v: "纯函数", l: "无随机 / 无外部模型", c: "teal" },
        { v: "3", l: "关联键自动推断", c: "gold" },
      ],
      setup: async (ctx) => {
        ctx.setTab("replay");
        await ctx.runReplay();
      },
    },
    {
      id: "s8",
      title: "盲区闭合与长尾：80.9% → 99.8%",
      text: `体检中我们发现最大合规盲区：<b>${fmt(kx.struct_missing_tables)}</b> 张表（${kx.struct_missing_pct}%）的目录描述里没有可解析的字段清单，字段级守卫<b>完全覆盖不到</b>——宁波 2,066 张是 100%。我们补拉官方详情接口取真实表结构，把覆盖率从 <em>${bf.coverage_before_pct}% 提到 ${bf.coverage_after_pct}%</em>，新发现 <b>${bf.tables_with_hit}</b> 张表需要拦截或脱敏。赛后这条管道可以换城市、换数据源继续跑，也能封装成 MCP 供 OPC 的 Agent 直接调用。`,
      metrics: [
        { v: `${bf.coverage_before_pct}% → ${bf.coverage_after_pct}%`, l: "字段级守卫覆盖率", c: "amber" },
        { v: fmt(bf.fields_recovered), l: "恢复字段数", c: "teal" },
        { v: bf.tables_with_hit, l: "新发现需拦截/脱敏的表", c: "red" },
        { v: fmt(data.raw.review.cols), l: "疑似误判已标待复核", c: "" },
      ],
      setup: async (ctx) => {
        ctx.setMode("clean", false);
        ctx.scene.selectRegion(null);
        ctx.scene.setLinks([]);
        ctx.scene.flyToOverview(true);
        ctx.clearMatch();
        ctx.highlightPipeline();
      },
    },
  ];
}

export class Tour {
  constructor({ data, ctx }) {
    this.data = data;
    this.ctx = ctx;
    this.beats = buildBeats(data);
    this.index = -1;
    this.active = false;
  }

  start() {
    this.active = true;
    document.getElementById("app").classList.add("tour-on");
    $("tour").hidden = false;
    this.go(0);
  }

  stop() {
    this.active = false;
    document.getElementById("app").classList.remove("tour-on");
    $("tour").hidden = true;
    this.index = -1;
  }

  async go(i) {
    if (i < 0 || i >= this.beats.length) return;
    this.index = i;
    const appEl = document.getElementById("app");
    if (appEl) {
      appEl.scrollTop = 0;
      appEl.scrollLeft = 0;
    }
    const b = this.beats[i];

    $("tourStep").textContent = `${String(i + 1).padStart(2, "0")} / ${String(this.beats.length).padStart(2, "0")}`;
    $("tourTitle").textContent = b.title;
    $("tourText").innerHTML = b.text;
    $("tourMetrics").innerHTML = b.metrics
      .map((m) => `<span class="tm ${m.c || ""}"><b>${m.v}</b>${m.l}</span>`)
      .join("");

    const prog = $("tourProgress");
    prog.innerHTML = this.beats.map((_, k) => `<i class="${k < i ? "is-done" : k === i ? "is-now" : ""}"></i>`).join("");

    $("tourPrev").disabled = i === 0;
    $("tourNext").textContent = i === this.beats.length - 1 ? "完成导览" : "下一步";

    try {
      await b.setup(this.ctx);
    } catch (e) {
      console.error("[tour] setup failed", e);
    }
  }

  next() {
    if (this.index >= this.beats.length - 1) {
      this.stop();
      if (this.ctx.scene && this.ctx.scene.setVerticalShift) this.ctx.scene.setVerticalShift(0);
      return;
    }
    this.go(this.index + 1);
  }

  prev() {
    if (this.index > 0) this.go(this.index - 1);
  }
}
