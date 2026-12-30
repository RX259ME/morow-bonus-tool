/* ════════════════════════════════════════════════════════════════
   奖金分配工作台 · 核心数据与计算引擎（纯函数，无副作用）
   金额内部以「最小单位整数」运算（unitUnits），保证任意精度下总额守恒。
   ════════════════════════════════════════════════════════════════ */
const APP_SCHEMA = 1;
const EPS = 1e-9;
const PERF_COEF = { S: 1.45, A: 1.18, B: 1.00, C: 0.72 };
const GRADE_ORDER = { S: 0, A: 1, B: 2, C: 3 };
const LS_NS = String((typeof window !== 'undefined' && window.__BONUS_NS__) || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'default';
const LS_DRAFT = 'bonusTool.v1.' + LS_NS + '.draft';
const LS_SCHEMES = 'bonusTool.v1.' + LS_NS + '.schemes';

const UNITS = {
  wan:     { key: 'wan',     wan: 1,      dec: 0, yuan: 10000, label: '1 万元',           short: '按万元取整（1万）' },
  wan01:   { key: 'wan01',   wan: 0.1,    dec: 1, yuan: 1000,  label: '0.1 万元（1千元）', short: '精确到千元（0.1万）' },
  wan001:  { key: 'wan001',  wan: 0.01,   dec: 2, yuan: 100,   label: '0.01 万元（百元）', short: '精确到百元（0.01万）' },
  yuan:    { key: 'yuan',    wan: 0.0001, dec: 4, yuan: 1,     label: '1 元',             short: '精确到元（1元）' }
};

const BASIS_OPTIONS = [
  { key: 'revenue', label: '总营业额', unit: '万元' },
  { key: 'sales', label: '销售收入', unit: '万元' },
  { key: 'profit', label: '盈利（净利润）', unit: '万元' },
  { key: 'gross', label: '毛利', unit: '万元' }
];

const RULES = {
  '1|1': { id: 'orgThenInd', label: '按组织绩效分配部门包 → 按个人绩效系数分配个人', short: '组织分部门包 · 个人绩效系数',
    desc: '按照组织绩效（各部门组织绩效系数）分配部门奖金包，再按个人绩效系数在部门包内分配个人奖金（计奖权重 = 月基本工资 × 个人绩效系数）。',
    poolByOrg: true, splitDept: 'orgCoef', person: 'basePc', deptCoefInPerson: false },
  '1|0': { id: 'orgThenRank', label: '按组织绩效系数分部门包 → 排名系数×月基本工资', short: '组织分部门包 · 排名系数',
    desc: '先按组织绩效系数分配部门奖金包，个人奖金再按部门内个人排名给定的奖金系数计算：个人奖金按「月基本工资 × 排名系数」在所属部门包内分配。',
    poolByOrg: true, splitDept: 'orgCoef', person: 'rankBase', deptCoefInPerson: false },
  '0|1': { id: 'indCoefSalary', label: '个人绩效系数 × 工资基数', short: '个人绩效系数 × 工资基数',
    desc: '无组织绩效，不预切部门包；个人奖金按「个人绩效系数 × 工资基数（月基本工资）」确定计奖权重，从基准奖金包 A 中按权重占比分配（合计等于可用池）。',
    poolByOrg: false, splitDept: 'none', person: 'basePc', deptCoefInPerson: false },
  '0|0': null
};
const SCHEME_00 = [
  { id: 'twoRank', label: '方案一：先部门排名定部门系数，再个人排名定个人系数', short: '方案一 · 部门排名→个人排名',
    desc: '先按部门排名给出部门奖金系数并切出部门奖金包，再按部门内个人排名给出个人奖金系数，个人奖金 = 月基本工资 × 个人排名系数（在所属部门包内分配）。',
    poolByOrg: false, splitDept: 'deptRankCoef', person: 'rankBase', deptCoefInPerson: false },
  { id: 'forcedDist', label: '方案二：打破部门全公司排名，按排名强制分布给系数', short: '方案二 · 全公司排名强制分布',
    desc: '不按部门分包，将不同部门员工放在一起全公司统一排名，按名次强制分布区间给出奖金系数，个人奖金 = 月基本工资 × 强制分布系数（在统一池内分配）。',
    poolByOrg: false, splitDept: 'none', person: 'forcedCoef', deptCoefInPerson: false }
];

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sum = a => a.reduce((x, y) => x + y, 0);
const num = (n, d = 1) => Number(n || 0).toFixed(d);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const clone = x => JSON.parse(JSON.stringify(x));

let _uidSeq = 1;
function uid(prefix = 'p') {
  _uidSeq += 1;
  return prefix + Date.now().toString(36) + _uidSeq.toString(36) + Math.floor(Math.random() * 1296).toString(36);
}
function unitOf(st) { return UNITS[st.precision] || UNITS.wan; }
function wanFromUnits(units, st) { const u = unitOf(st); return Math.round(units * u.yuan) / 10000; }
function yuanFromUnits(units, st) { const u = unitOf(st); return Math.round(units * u.yuan); }
function fmtWanU(units, st) {
  const u = unitOf(st);
  let s = (yuanFromUnits(units, st) / 10000).toFixed(u.dec);
  if (u.dec > 0 && s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}
function fmtWanNum(w, dec = 4) {
  let s = Number(w || 0).toFixed(dec);
  if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}
function fmtYuanStr(y) { return Math.round(y || 0).toLocaleString('zh-CN'); }
function fmtU(units, st) { return `¥${fmtWanU(units, st)} 万`; }
/* 最小单位个数的人类可读表达：1 万元精度 → “1 万元”；1 元精度 → “20 元” */
function fmtUnitCount(nUnits, st) {
  const u = unitOf(st);
  if (u.yuan === 1) return `${Math.round(nUnits)} 元`;
  return `${fmtWanNum(nUnits * u.wan, 4)} 万元`;
}

function defaultDeptRanks(people, depts) {
  const rank = {};
  depts.forEach(d => {
    rank[d] = people.filter(p => p.dept === d)
      .sort((a, b) => (GRADE_ORDER[a.grade] ?? 3) - (GRADE_ORDER[b.grade] ?? 3) || b.salary - a.salary)
      .map(p => p.id);
  });
  return rank;
}

function makeDemoPeople() {
  return [
    { id: 'p1', name: '林岚', dept: '销售部', role: '销售总监', grade: 'A', coef: null, salary: 3.8 },
    { id: 'p2', name: '周凯', dept: '销售部', role: '大客户经理', grade: 'S', coef: null, salary: 3.2 },
    { id: 'p3', name: '许诺', dept: '销售部', role: '销售专员', grade: 'B', coef: null, salary: 1.8 },
    { id: 'p4', name: '陈默', dept: '产品技术部', role: '技术负责人', grade: 'S', coef: null, salary: 4.5 },
    { id: 'p5', name: '沈知', dept: '产品技术部', role: '架构师', grade: 'A', coef: null, salary: 3.8 },
    { id: 'p6', name: '顾言', dept: '产品技术部', role: '产品经理', grade: 'A', coef: null, salary: 3.2 },
    { id: 'p7', name: '罗成', dept: '产品技术部', role: '研发工程师', grade: 'B', coef: null, salary: 2.4 },
    { id: 'p8', name: '苏晴', dept: '客户成功部', role: '客户成功主管', grade: 'A', coef: null, salary: 2.8 },
    { id: 'p9', name: '何舟', dept: '客户成功部', role: '客户成功经理', grade: 'B', coef: null, salary: 2.0 },
    { id: 'p10', name: '唐悦', dept: '客户成功部', role: '客户成功经理', grade: 'A', coef: null, salary: 2.2 },
    { id: 'p11', name: '叶青', dept: '职能部', role: '财务主管', grade: 'A', coef: null, salary: 2.6 },
    { id: 'p12', name: '郑一', dept: '职能部', role: '行政专员', grade: 'B', coef: null, salary: 1.5 }
  ];
}

function makeDefaultState() {
  const people = makeDemoPeople();
  const depts = ['销售部', '产品技术部', '客户成功部', '职能部'];
  const companyRank = people.slice()
    .sort((a, b) => (GRADE_ORDER[a.grade] ?? 3) - (GRADE_ORDER[b.grade] ?? 3) || b.salary - a.salary)
    .map(p => p.id);
  return {
    schema: APP_SCHEMA,
    view: 'design',
    hasOrg: true, hasInd: true,
    scheme00: 'twoRank',
    orgImported: true, indImported: true,
    isDemo: true,
    orgData: { company: 1.00, dept: { 销售部: 1.12, 产品技术部: 1.06, 客户成功部: 0.94, 职能部: 0.88 } },
    perfCoef: { ...PERF_COEF }, guard: { min: 0.55, max: 1.75 },
    precision: 'wan',
    basis: 'revenue',
    basisInputs: {
      revenue: { value: 20000, rate: 0.5 },
      sales: { value: 20000, rate: 0.5 },
      profit: { value: 1000, rate: 10 },
      gross: { value: 5000, rate: 2 }
    },
    focus: '全部', showPeople: true, sort: 'default', q: '', tableDept: '全部', showAllRows: false,
    adjust: {}, // id -> 锁定金额（最小单位整数）
    rankParams: { top: 1.5, bottom: 0.5 },
    deptRankParams: { top: 1.2, bottom: 0.8 },
    depts: depts.slice(),
    deptRank: depts.slice(),
    forcedBands: [{ ratio: 20, coef: 1.5 }, { ratio: 30, coef: 1.2 }, { ratio: 30, coef: 1.0 }, { ratio: 20, coef: 0.6 }],
    rank: defaultDeptRanks(people, depts),
    companyRank,
    people
  };
}

function normalizeState(raw) {
  const def = makeDefaultState();
  if (!raw || typeof raw !== 'object') return def;
  const s = Object.assign({}, def, clone(raw));
  // 基础枚举与数值校验
  if (!['design', 'compare'].includes(s.view)) s.view = 'design';
  s.hasOrg = !!s.hasOrg; s.hasInd = !!s.hasInd;
  s.isDemo = !!s.isDemo;
  s.scheme00 = s.scheme00 === 'forcedDist' ? 'forcedDist' : 'twoRank';
  s.precision = UNITS[s.precision] ? s.precision : 'wan';
  s.basis = BASIS_OPTIONS.some(o => o.key === s.basis) ? s.basis : 'revenue';
  s.basisInputs = Object.assign({}, def.basisInputs, s.basisInputs || {});
  BASIS_OPTIONS.forEach(o => {
    const bi = s.basisInputs[o.key] || {};
    s.basisInputs[o.key] = { value: clamp(+bi.value || 0, 0, 1e8), rate: clamp(+bi.rate || 0, 0, 100) };
  });
  s.perfCoef = Object.assign({}, PERF_COEF, s.perfCoef || {});
  ['S', 'A', 'B', 'C'].forEach(g => { s.perfCoef[g] = clamp(+s.perfCoef[g] || PERF_COEF[g], 0.05, 10); });
  s.guard = { min: clamp(+(s.guard && s.guard.min) || 0, 0, 1), max: clamp(+(s.guard && s.guard.max) || 2, 1, 10) };
  if (s.guard.min > 1) s.guard.min = 1;
  if (s.guard.max < 1) s.guard.max = 1;
  s.rankParams = { top: clamp(+(s.rankParams && s.rankParams.top) || 1.5, 0, 10), bottom: clamp(+(s.rankParams && s.rankParams.bottom) || 0.5, 0, 10) };
  if (s.rankParams.bottom > s.rankParams.top) s.rankParams.bottom = s.rankParams.top;
  s.deptRankParams = { top: clamp(+(s.deptRankParams && s.deptRankParams.top) || 1.2, 0, 10), bottom: clamp(+(s.deptRankParams && s.deptRankParams.bottom) || 0.8, 0, 10) };
  if (s.deptRankParams.bottom > s.deptRankParams.top) s.deptRankParams.bottom = s.deptRankParams.top;
  s.forcedBands = Array.isArray(s.forcedBands) && s.forcedBands.length >= 2 ? s.forcedBands.slice(0, 8) : def.forcedBands;
  s.forcedBands = s.forcedBands.map(b => ({ ratio: clamp(+b.ratio || 0, 0, 100), coef: clamp(+b.coef || 0, 0, 10) }));

  // 部门集合：s.depts 与人员部门取并集，保持顺序
  const depts = [];
  (Array.isArray(s.depts) ? s.depts : []).forEach(d => {
    const name = String(d || '').trim();
    if (name && !depts.includes(name)) depts.push(name);
  });
  s.people = (Array.isArray(s.people) ? s.people : []).map(p => {
    const obj = {
      id: String(p.id || uid('p')),
      name: String(p.name || '未命名').trim() || '未命名',
      dept: String(p.dept || '').trim(),
      role: String(p.role || '').trim(),
      grade: ['S', 'A', 'B', 'C'].includes(String(p.grade || '').toUpperCase()) ? String(p.grade).toUpperCase() : 'B',
      coef: (p.coef != null && p.coef !== '' && Number.isFinite(+p.coef)) ? clamp(+p.coef, 0, 20) : null,
      salary: clamp(+p.salary || 0, 0, 1000)
    };
    if (obj.dept && !depts.includes(obj.dept)) depts.push(obj.dept);
    return obj;
  });
  if (!depts.length) depts.push('默认部门');
  s.depts = depts;
  s.people.forEach(p => { if (!s.depts.includes(p.dept)) p.dept = depts[0]; });

  // 去重 id
  const seen = new Set();
  s.people.forEach(p => { if (seen.has(p.id)) p.id = uid('p'); seen.add(p.id); });
  const idSet = new Set(s.people.map(p => p.id));

  s.orgData = s.orgData && typeof s.orgData === 'object' ? s.orgData : { company: 1, dept: {} };
  s.orgData.company = clamp(+s.orgData.company || 1, 0.05, 10);
  const od = {};
  depts.forEach(d => { od[d] = clamp(+((s.orgData.dept || {})[d]) || 1, 0.05, 10); });
  s.orgData.dept = od;

  s.deptRank = (Array.isArray(s.deptRank) ? s.deptRank : []).filter(d => depts.includes(d));
  depts.forEach(d => { if (!s.deptRank.includes(d)) s.deptRank.push(d); });

  const cleanOrder = (arr, pool) => {
    const out = [];
    (Array.isArray(arr) ? arr : []).forEach(id => { if (pool.has(id) && !out.includes(id)) out.push(id); });
    return out;
  };
  s.rank = s.rank && typeof s.rank === 'object' ? s.rank : {};
  depts.forEach(d => { s.rank[d] = cleanOrder(s.rank[d], new Set(s.people.filter(p => p.dept === d).map(p => p.id))); });
  s.companyRank = cleanOrder(s.companyRank, idSet);
  const adj = {};
  Object.keys(s.adjust || {}).forEach(id => {
    if (idSet.has(id) && Number.isFinite(+s.adjust[id])) adj[id] = Math.max(0, Math.round(+s.adjust[id]));
  });
  s.adjust = adj;
  if (s.focus !== '全部' && !depts.includes(s.focus)) s.focus = '全部';
  if (s.tableDept !== '全部' && !depts.includes(s.tableDept)) s.tableDept = '全部';
  s.q = String(s.q || '');
  return s;
}

function comboKey(st) { return `${st.hasOrg ? 1 : 0}|${st.hasInd ? 1 : 0}`; }
function currentMethod(st) {
  const key = comboKey(st);
  const base = key === '0|0' ? (SCHEME_00.find(x => x.id === st.scheme00) || SCHEME_00[0]) : RULES[key];
  return Object.assign({}, base, { preSplit: base.splitDept !== 'none' });
}

function exactScaleUnits(weights, totalUnits, equalIfZero = false) {
  const total = Math.round(totalUnits);
  const n = weights.length;
  if (total <= 0 || !n) return weights.map(() => 0);
  let w = weights.slice();
  if (sum(w) <= EPS) {
    if (!equalIfZero) return weights.map(() => 0); // 部门切包权重全 0（如空部门）不分钱
    w = weights.map(() => 1); // 个人分池全 0 时等额分配，保证池不残留
  }
  const norm = sum(w);
  const ideals = w.map(v => v * total / norm);
  const floors = ideals.map(v => Math.floor(v + 1e-7));
  const order = w.map((_, i) => i).sort((a, b) => (ideals[b] - floors[b]) - (ideals[a] - floors[a]) || a - b);
  const left = total - sum(floors);
  for (let k = 0; k < left; k++) floors[order[k % order.length]] += 1;
  return floors;
}

function indCoefOf(st, p) {
  if (p.coef != null && Number.isFinite(+p.coef)) return +p.coef;
  return st.perfCoef[p.grade] != null ? st.perfCoef[p.grade] : st.perfCoef.B;
}
function indLabelOf(st, p) {
  if (p.coef != null) return `自定义 ×${num(p.coef, 2)}`;
  return `${p.grade} 档 · ${num(st.perfCoef[p.grade] ?? 1, 2)}`;
}
function deptRankList(st, d) {
  const members = st.people.filter(p => p.dept === d).map(p => p.id);
  const set = new Set(members);
  const cur = [];
  (st.rank[d] || []).forEach(id => { if (set.has(id) && !cur.includes(id)) cur.push(id); });
  const rest = st.people.filter(p => p.dept === d && !cur.includes(p.id))
    .sort((a, b) => (GRADE_ORDER[a.grade] ?? 3) - (GRADE_ORDER[b.grade] ?? 3) || b.salary - a.salary);
  rest.forEach(p => cur.push(p.id));
  return cur;
}
function companyRankList(st) {
  const set = new Set(st.people.map(p => p.id));
  const cur = [];
  (st.companyRank || []).forEach(id => { if (set.has(id) && !cur.includes(id)) cur.push(id); });
  st.people.forEach(p => { if (!cur.includes(p.id)) cur.push(p.id); });
  return cur;
}
function deptOrderList(st) {
  const cur = [];
  (st.deptRank || []).forEach(d => { if (st.depts.includes(d) && !cur.includes(d)) cur.push(d); });
  st.depts.forEach(d => { if (!cur.includes(d)) cur.push(d); });
  return cur;
}
function rankWeightAt(st, idx, count) {
  const top = st.rankParams.top, bottom = st.rankParams.bottom;
  if (count <= 1) return top;
  return top - (top - bottom) * (idx / (count - 1));
}
function deptCoefAt(st, idx, count) {
  const top = st.deptRankParams.top, bottom = st.deptRankParams.bottom;
  if (count <= 1) return top;
  return top - (top - bottom) * (idx / (count - 1));
}
function getForcedBandInfo(n, st) {
  const bands = st.forcedBands;
  const totalRatio = Math.max(EPS, sum(bands.map(b => b.ratio)));
  let cum = 0, prevCount = 0;
  return bands.map((b, idx) => {
    const startPct = cum;
    cum += b.ratio;
    const endPct = cum;
    const cumCount = idx === bands.length - 1 ? n : clamp(Math.round(endPct / totalRatio * n), prevCount, n);
    const s = prevCount + 1, e = cumCount;
    prevCount = cumCount;
    const label = idx === 0 ? `前 ${num(endPct / totalRatio * 100, 0)}%` : (idx === bands.length - 1 ? `后 ${num(b.ratio / totalRatio * 100, 0)}%` : `${num(startPct / totalRatio * 100, 0)}%–${num(endPct / totalRatio * 100, 0)}%`);
    return { idx, ratio: b.ratio, coef: b.coef, label, startRank: s, endRank: e, count: Math.max(0, e - s + 1) };
  });
}

/* 统一计算引擎：可传入任意 state 快照（用于方案对比），纯计算不改动入参 */
function compute(st = state) {
  const m = currentMethod(st);
  const u = unitOf(st);
  const bi = st.basisInputs[st.basis];
  const rawAWan = (bi.value || 0) * (bi.rate || 0) / 100;
  const AUnits = Math.max(0, Math.round(rawAWan / u.wan));
  const A = yuanFromUnits(AUnits, st) / 10000;
  const companyCoef = st.hasOrg ? (+st.orgData.company || 1) : 1;
  const rawTargetWan = A * (m.poolByOrg && st.hasOrg ? companyCoef : 1);
  const targetUnits = Math.max(0, Math.round(rawTargetWan / u.wan));
  const target = yuanFromUnits(targetUnits, st) / 10000;
  const deptC = d => st.hasOrg ? (+st.orgData.dept[d] || 1) : 1;

  const rankMeta = {};
  if (m.preSplit) {
    st.depts.forEach(d => {
      const ord = deptRankList(st, d);
      ord.forEach((id, k) => { rankMeta[id] = { rkW: rankWeightAt(st, k, ord.length), rankNo: k + 1, rankSize: ord.length }; });
    });
  } else {
    const ord = companyRankList(st);
    ord.forEach((id, k) => { rankMeta[id] = { rkW: rankWeightAt(st, k, ord.length), rankNo: k + 1, rankSize: ord.length }; });
  }

  const rows = st.people.map(p => {
    const rm = rankMeta[p.id] || { rkW: 1, rankNo: 1, rankSize: 1 };
    return Object.assign({}, p, { pc: st.hasInd ? indCoefOf(st, p) : 1, dc: deptC(p.dept), rkW: rm.rkW, rankNo: rm.rankNo, rankSize: rm.rankSize, finalUnits: 0, final: 0 });
  });

  let forcedInfo = null;
  if (m.person === 'forcedCoef') {
    forcedInfo = getForcedBandInfo(rows.length, st);
    rows.forEach(r => {
      const b = forcedInfo.find(x => r.rankNo >= x.startRank && r.rankNo <= x.endRank) || forcedInfo[forcedInfo.length - 1];
      if (b) { r.rkW = b.coef; r.rkBand = b.label; }
    });
  }

  const personWeight = r => {
    switch (m.person) {
      case 'basePc': return r.salary * r.pc;
      case 'rankBase':
      case 'forcedCoef': return r.salary * r.rkW;
      default: return 1;
    }
  };
  const useGuard = m.person === 'basePc'; // 仅个人绩效系数规则使用人均护栏（与 V9 一致）

  const scaleGroup = (idxs, budgetUnits, raws) => {
    if (!idxs.length) return;
    const normSum = sum(raws);
    const effSum = normSum > EPS ? normSum : Math.max(1, idxs.length);
    const initUnitsArr = normSum > EPS ? raws.map(w => w * budgetUnits / normSum) : idxs.map(() => budgetUnits / idxs.length);
    let scaled = initUnitsArr.slice();
    const lo = budgetUnits / idxs.length * st.guard.min, hi = budgetUnits / idxs.length * st.guard.max;
    if (useGuard) {
      for (let it = 0; it < 4; it++) {
        scaled = scaled.map(v => clamp(v, lo, hi));
        const diff = budgetUnits - sum(scaled);
        if (Math.abs(diff) < 1e-7) break;
        const flex = scaled.map((v, i) => (v > lo + EPS && v < hi - EPS) ? i : -1).filter(i => i >= 0);
        if (!flex.length) break;
        const fs = sum(flex.map(i => scaled[i]));
        flex.forEach(i => { scaled[i] = clamp(scaled[i] + diff * scaled[i] / Math.max(EPS, fs), lo, hi); });
      }
    }
    const fixedIdx = [], freeIdx = [];
    idxs.forEach((ri, k) => { if (st.adjust[rows[ri].id] != null) fixedIdx.push(k); else freeIdx.push(k); });
    const fin = new Array(idxs.length).fill(0);
    const reqFixed = fixedIdx.map(k => clamp(Math.round(st.adjust[rows[idxs[k]].id] || 0), 0, budgetUnits));
    const usedReq = sum(reqFixed);
    let overCompressed = false;
    if (!fixedIdx.length) {
      exactScaleUnits(scaled, budgetUnits).forEach((v, k) => { fin[k] = v; });
    } else if (usedReq <= budgetUnits) {
      fixedIdx.forEach((k, j) => { fin[k] = reqFixed[j]; });
      const rest = budgetUnits - usedReq;
      const freeR = exactScaleUnits(freeIdx.map(k => scaled[k]), rest, true);
      freeIdx.forEach((k, j) => { fin[k] = freeR[j]; });
    } else {
      overCompressed = true;
      const compressed = exactScaleUnits(reqFixed, budgetUnits);
      fixedIdx.forEach((k, j) => { fin[k] = compressed[j]; });
    }
    const freeGSum = freeIdx.length ? sum(freeIdx.map(k => scaled[k])) : 0;
    const restBudgetUnits = Math.max(0, budgetUnits - (overCompressed ? sum(fin) : usedReq));
    idxs.forEach((ri, k) => {
      rows[ri].finalUnits = fin[k];
      rows[ri].final = yuanFromUnits(fin[k], st) / 10000;
      rows[ri].trace = {
        budgetUnits, restBudgetUnits, freeGSum, groupSize: idxs.length,
        w: raws[k], sumW: normSum || effSum, initUnits: initUnitsArr[k], guardUnits: scaled[k],
        locked: st.adjust[rows[ri].id] != null, overCompressed, guardUsed: useGuard,
        lo, hi, unitWan: u.wan
      };
    });
  };

  let deptPlan = [];
  if (m.splitDept !== 'none') {
    const dCoefMap = {};
    const dOrder = deptOrderList(st);
    if (m.splitDept === 'deptRankCoef') dOrder.forEach((d, i) => { dCoefMap[d] = deptCoefAt(st, i, dOrder.length); });
    const srcDepts = m.splitDept === 'deptRankCoef' ? dOrder : st.depts;
    const plan = srcDepts.map(d => {
      const idxs = rows.map((r, i) => r.dept === d ? i : -1).filter(i => i >= 0);
      const dc = deptC(d);
      const deptRankCoef = m.splitDept === 'deptRankCoef' ? dCoefMap[d] : 0;
      const weight = m.splitDept === 'orgCoef' ? idxs.length * dc : idxs.length * deptRankCoef;
      return { dept: d, idxs, dc, weight, sumW: 0, idealPool: 0, deptRankCoef, deptRankNo: dOrder.indexOf(d) + 1, poolUnits: 0, pool: 0 };
    });
    const sumWAll = sum(plan.map(x => x.weight)) || 1;
    const poolsUnits = exactScaleUnits(plan.map(p => p.weight), targetUnits);
    plan.forEach((p, k) => {
      p.poolUnits = poolsUnits[k];
      p.pool = yuanFromUnits(p.poolUnits, st) / 10000;
      p.sumW = sumWAll;
      p.idealPool = p.weight / sumWAll * target;
      scaleGroup(p.idxs, p.poolUnits, p.idxs.map(i => personWeight(rows[i])));
    });
    deptPlan = plan;
  } else {
    scaleGroup(rows.map((_, i) => i), targetUnits, rows.map(r => personWeight(r)));
    deptPlan = st.depts.map(d => {
      const idxs = rows.map((r, i) => r.dept === d ? i : -1).filter(i => i >= 0);
      const poolUnits = sum(idxs.map(i => rows[i].finalUnits));
      return { dept: d, idxs, dc: deptC(d), poolUnits, pool: yuanFromUnits(poolUnits, st) / 10000, weight: 0, share: targetUnits > 0 ? poolUnits / targetUnits * 100 : 0 };
    });
  }
  const preSplit = m.preSplit;
  return { rows, AUnits, targetUnits, A, target, companyCoef, rawAWan, rawTargetWan, deptPlan, method: m, preSplit, forcedInfo, unit: u };
}

function deptStats(st, rows, r) {
  const targetUnits = r ? r.targetUnits : 1;
  return st.depts.map(d => {
    const g = rows.filter(x => x.dept === d);
    const totalUnits = sum(g.map(x => x.finalUnits));
    const u = unitOf(st);
    const total = yuanFromUnits(totalUnits, st) / 10000;
    return {
      dept: d, rows: g, totalUnits, total,
      count: g.length, avg: g.length ? total / g.length : 0,
      avgUnitsFloat: g.length ? totalUnits / g.length : 0,
      grades: ['S', 'A', 'B', 'C'].map(gr => [gr, g.filter(x => x.grade === gr && x.coef == null).length]).filter(x => x[1]),
      coef: st.hasOrg ? (st.orgData.dept[d] || 1) : 1,
      share: targetUnits > 0 ? totalUnits / targetUnits * 100 : 0
    };
  });
}

/* ── 计算过程文案（返回纯 HTML 字符串） ── */
function calcStep(n, title, inner) {
  return `<div class="calc-step"><h4><span class="step-no">${n}</span>${esc(title)}</h4>${inner}</div>`;
}
function poolSourceStep(st, r) {
  const m = r.method, bi = st.basisInputs[st.basis];
  const biLabel = (BASIS_OPTIONS.find(o => o.key === st.basis) || {}).label || st.basis;
  const unitTxt = `（按当前取整精度「${r.unit.short}」）`;
  let h = `<div class="calc-line">${esc(biLabel)} ¥${num(bi.value, 2)} 万 × 提取比例 ${num(bi.rate, 2)}% = ¥${fmtWanNum(r.rawAWan, 4)} 万</div>`;
  h += `<div class="calc-line">取整到最小金额单位${unitTxt} → 基准奖金包 A = <b>¥${fmtWanU(r.AUnits, st)} 万</b>（折合 ¥${fmtYuanStr(yuanFromUnits(r.AUnits, st))} 元）</div>`;
  if (m.poolByOrg && st.hasOrg) {
    h += `<div class="calc-line">乘全公司组织绩效系数：¥${fmtWanU(r.AUnits, st)} 万 × ${num(r.companyCoef, 2)} = ¥${fmtWanNum(r.rawTargetWan, 4)} 万，取整后为 <b>可用池 ¥${fmtWanU(r.targetUnits, st)} 万</b>（¥${fmtYuanStr(yuanFromUnits(r.targetUnits, st))} 元）</div>`;
  }
  return calcStep(1, '奖金总池怎么来', h);
}
function deptCoefVal(p) { return p.deptRankCoef ? p.deptRankCoef : p.dc; }
function deptWeightFormula(p) {
  if (p.deptRankCoef) return `部门人数 ${p.idxs.length} 人 × 部门排名系数 ${num(p.deptRankCoef, 2)}（部门第 ${p.deptRankNo} 名）= <b class="num">${num(p.weight, 3)}</b>`;
  return `部门人数 ${p.idxs.length} 人 × 组织绩效系数 ${num(p.dc, 2)} = <b class="num">${num(p.weight, 3)}</b>`;
}
/* 在最小单位空间内计算最大余数法细节，保证 floors*单位 与实际取整完全一致 */
function maxRemainderMeta(values, totalUnits) {
  const total = Math.round(totalUnits);
  const vsum = sum(values);
  const eff = vsum > 1e-12 ? values : values.map(() => 1);
  const norm = sum(eff) || 1;
  const ideals = eff.map(v => v * total / norm); // 以最小单位计的浮点值
  const floors = ideals.map(v => Math.floor(v + 1e-7));
  const floorSum = sum(floors);
  const left = Math.max(0, total - floorSum);
  const order = floors.map((f, i) => i).sort((a, b) => (ideals[b] - floors[b]) - (ideals[a] - floors[a]) || a - b);
  const rankOf = new Array(values.length).fill(0);
  order.forEach((idx, pos) => { rankOf[idx] = pos + 1; });
  return { ideals, floors, floorSum, left, rankOf, rem: i => ideals[i] - floors[i], unitToWan: 1 };
}

function deptSplitStepBody(st, r, focusDept) {
  const plan = r.deptPlan;
  const dp = plan.find(p => p.dept === focusDept);
  const sumW = sum(plan.map(p => p.weight)) || 1;
  const mr = maxRemainderMeta(plan.map(p => p.weight), r.targetUnits);
  let h = '';
  if (dp) {
    const i = plan.indexOf(dp);
    const terms = plan.map(p => num(p.weight, 3));
    const wExpr = plan.length <= 10 ? terms.join(' + ') : `${terms[0]} + ${terms[1]} + … + ${terms[terms.length - 1]}（共 ${plan.length} 项）`;
    h += `<div class="calc-line">① ${esc(focusDept)} 切包权重 = ${deptWeightFormula(dp)}</div>`;
    h += `<div class="calc-line">② 全部部门切包权重合计：ΣW = ${wExpr} = <b class="num">${num(sumW, 3)}</b></div>`;
    if (plan.length <= 8) {
      h += `<div class="calc-sub">ΣW 每一项怎么来：${plan.map(p => `${esc(p.dept)}（${p.idxs.length}人×${num(deptCoefVal(p), 2)}=${num(p.weight, 3)}）`).join(' ＋ ')}</div>`;
    } else {
      h += `<details class="w-detail"><summary>ΣW 每一项怎么来 · 共 ${plan.length} 个部门，合计权重 ${num(sumW, 3)}</summary>
        <div class="w-scroll"><table class="calc-mini"><thead><tr><th>部门</th><th class="r">计算式</th><th class="r">权重 W</th></tr></thead><tbody>${plan.map(p => `<tr><td>${esc(p.dept)}</td><td class="r num">${p.idxs.length} × ${num(deptCoefVal(p), 2)}</td><td class="r num">${num(p.weight, 3)}</td></tr>`).join('')}</tbody></table></div></details>`;
    }
    h += `<div class="calc-line">③ 本部门占比 = 本部门权重 ÷ ΣW = ${num(dp.weight, 3)} ÷ ${num(sumW, 3)} = ${num(dp.weight / sumW, 6)} = <b class="num">${num(dp.weight / sumW * 100, 2)}%</b></div>`;
    h += `<div class="calc-line">④ 本部门理论金额 = 可用池 ×（本部门权重 ÷ ΣW）= <b class="num">¥${fmtWanNum(dp.idealPool, 4)} 万</b>（精确值 ¥${fmtYuanStr(dp.idealPool * 10000)} 元）</div>`;
    h += `<div class="calc-line">⑤ 向下取整到最小单位（每单位 = ${r.unit.label}）：先分得 ¥${fmtWanU(mr.floors[i], st)} 万，小数余数（以最小单位计）为 ${num(mr.rem(i), 4)}，在 ${plan.length} 个部门中余数排第 ${mr.rankOf[i]} 名</div>`;
    h += `<div class="calc-line">⑥ 最大余数法补差：各部门向下取整合计 ¥${fmtWanU(mr.floorSum, st)} 万，距离可用池还差 <b>${mr.left} 个最小单位</b>（即 ${fmtUnitCount(mr.left, st)}），补给余数前 ${mr.left} 名（${mr.rankOf[i] <= mr.left ? `本部门排第 ${mr.rankOf[i]} 名 → 补 ${r.unit.label}` : `本部门排第 ${mr.rankOf[i]} 名 → 不补`}）→ <b>${esc(focusDept)} 部门奖金包 = ¥${fmtWanU(dp.poolUnits, st)} 万</b></div>`;
    h += `<div class="calc-line">部门人均参考 = ¥${fmtWanU(dp.poolUnits, st)} 万 ÷ ${dp.idxs.length} 人 = <b class="num">¥${num(dp.idxs.length ? dp.pool / dp.idxs.length : 0, 2)} 万/人</b></div>`;
  }
  h += `<div class="w-scroll" style="max-height:300px;margin-top:8px"><table class="calc-mini"><thead><tr><th>部门</th><th class="r">权重算式</th><th class="r">理论金额</th><th class="r">取整+余数补差</th><th class="r">部门奖金包</th></tr></thead><tbody>${
    plan.map((p, k) => `<tr class="${p.dept === focusDept ? 'hl-row' : ''}"><td>${esc(p.dept)}</td><td class="r num" style="font-size:.74rem">${p.idxs.length}×${num(deptCoefVal(p), 2)}=${num(p.weight, 2)}</td><td class="r num">¥${fmtWanNum(p.idealPool, 4)} 万</td><td class="r num">${fmtWanU(mr.floors[k], st)}${p.poolUnits !== mr.floors[k] ? ' + ' + fmtUnitCount(p.poolUnits - mr.floors[k], st) : ''}</td><td class="r num"><b>¥${fmtWanU(p.poolUnits, st)} 万</b></td></tr>`).join('')
  }</tbody></table></div>`;
  return h;
}

function personWeightLines(st, r, x) {
  const m = r.method, t = x.trace || {};
  const w = t.w != null ? t.w : x.salary;
  const wTxt = `¥${num(x.salary, 2)} 万/月 × ${num(m.person === 'basePc' ? x.pc : x.rkW, m.person === 'rankBase' ? 4 : 2)} = <b class="num">${num(w, 4)}</b>`;
  if (m.person === 'basePc') {
    return `<div class="calc-line">个人绩效结果：${esc(indLabelOf(st, x))}（个人绩效系数 ${num(x.pc, 4)}）</div>
      <div class="calc-line">计奖权重 w = 月基本工资 × 个人绩效系数 = ${wTxt}</div>`;
  }
  if (m.person === 'rankBase') {
    const scope = m.preSplit ? `<b>${esc(x.dept)}</b> 内部` : '<b>全公司</b>';
    const coefLine = x.rankSize > 1
      ? `${num(st.rankParams.top, 2)} - (${num(st.rankParams.top, 2)} - ${num(st.rankParams.bottom, 2)}) × (${x.rankNo}-1) ÷ (${x.rankSize}-1) = <b class="num">${num(x.rkW, 4)}</b>`
      : `<b class="num">${num(x.rkW, 2)}</b>`;
    return `<div class="calc-line">个人排名：在 ${scope} 第 <b>${x.rankNo}</b> 名（共 ${x.rankSize} 人）</div>
      <div class="calc-line">排名系数（线性递减）= ${coefLine}</div>
      <div class="calc-line">计奖权重 w = 月基本工资 × 排名系数 = ${wTxt}</div>`;
  }
  const b = (r.forcedInfo || []).find(b => b.label === x.rkBand);
  return `<div class="calc-line">全公司跨部门统一排名：第 <b>${x.rankNo}</b> 名（共 ${x.rankSize} 人，打破部门界限）</div>
    <div class="calc-line">强制分布落档：${b ? `区间「${esc(b.label)}」对应第 ${b.startRank}–${b.endRank} 名（本档 ${b.count} 人）→ 奖金系数 <b>×${num(b.coef, 2)}</b>` : `区间系数 ×${num(x.rkW, 2)}`}</div>
    <div class="calc-line">计奖权重 w = 月基本工资 × 强制分布系数 = ${wTxt}</div>`;
}

function personScaleStep(st, r, x, showGroup) {
  const m = r.method, u = r.unit;
  const t = x.trace || { budgetUnits: r.targetUnits, restBudgetUnits: r.targetUnits, groupSize: r.rows.length, w: x.salary, sumW: 1, initUnits: x.finalUnits, guardUnits: x.finalUnits, lo: 0, hi: 0, guardUsed: false, locked: false };
  const peers = r.rows.filter(p => m.preSplit ? p.dept === x.dept : true);
  const wOf = p => p.trace ? p.trace.w : 0;
  const sumW = sum(peers.map(wOf)) || t.sumW || 1;
  const coefOf = p => num(m.person === 'basePc' ? p.pc : p.rkW, m.person === 'rankBase' ? 4 : 2);
  const coefName = m.person === 'basePc' ? '个人绩效系数' : (m.person === 'forcedCoef' ? '强制分布系数' : '排名系数');
  const unitFloat = units => fmtWanNum(units * u.wan, Math.max(2, u.dec + 1));

  let h = `<div class="calc-line">分配池预算 = <b>${fmtU(t.budgetUnits, st)}</b>（¥${fmtYuanStr(yuanFromUnits(t.budgetUnits, st))} 元，${m.preSplit ? '所属部门奖金包' : '全公司统一池'}），本池共 ${t.groupSize} 人参与分配</div>`;
  const wTerms = peers.map(p => num(wOf(p), 3));
  const wExpr = peers.length <= 8 ? wTerms.join(' + ') : `${wTerms[0]} + ${wTerms[1]} + … + ${wTerms[wTerms.length - 1]}（共 ${peers.length} 项相加）`;
  h += `<div class="calc-line">池内计奖权重合计：Σw = ${wExpr} = <b class="num">${num(sumW, 4)}</b></div>`;
  h += `<details class="w-detail" ${peers.length <= 6 ? 'open' : ''}><summary>Σw 每一项怎么来（月基本工资 × ${coefName}）· 共 ${peers.length} 项，合计 ${num(sumW, 4)}</summary>
    <div class="w-scroll"><table class="calc-mini"><thead><tr><th>员工</th><th class="r">计算式（月薪 × ${coefName}）</th><th class="r">权重 w</th><th class="r">权重占比</th></tr></thead><tbody>${
      peers.map(p => `<tr class="${p.id === x.id ? 'hl-row' : ''}"><td>${esc(p.name)}</td><td class="r num">${num(p.salary, 2)} × ${coefOf(p)}</td><td class="r num">${num(wOf(p), 4)}</td><td class="r num">${num(wOf(p) / sumW * 100, 2)}%</td></tr>`).join('')
    }</tbody></table></div></details>`;
  h += `<div class="calc-line">个人权重占比 = w ÷ Σw = ${num(t.w, 4)} ÷ ${num(sumW, 4)} = ${num(t.w / sumW, 6)} = <b class="num">${num(t.w / sumW * 100, 2)}%</b></div>`;
  h += `<div class="calc-line">按占比初算金额 = 池预算 × 权重占比 = <b class="num">${unitFloat(t.initUnits)} 万</b>（约 ¥${fmtYuanStr(t.initUnits * u.yuan)} 元）</div>`;
  if (t.guardUsed) {
    h += `<div class="calc-line">人均护栏区间：人均 ${unitFloat(t.budgetUnits / Math.max(1, t.groupSize))} 万的 ${num(st.guard.min, 2)}–${num(st.guard.max, 2)} 倍 = ¥${unitFloat(t.lo)} 万 ～ ¥${unitFloat(t.hi)} 万</div>`;
    h += Math.abs(t.guardUnits - t.initUnits) > 1e-4
      ? `<div class="calc-line">触发护栏限幅并在池内重新校准：${unitFloat(t.initUnits)} 万 → <b class="num">¥${unitFloat(t.guardUnits)} 万</b></div>`
      : `<div class="calc-line">未触发护栏限幅，保持初算比例（取整前 ¥${unitFloat(t.guardUnits)} 万）</div>`;
  }
  if (t.locked) {
    h += `<div class="calc-line">该员工当前为<b>手动锁定金额</b>：直接取 ¥${fmtWanU(x.finalUnits, st)} 万（¥${fmtYuanStr(yuanFromUnits(x.finalUnits, st))} 元）${t.overCompressed ? '；因锁定总额超过池预算，已按比例压缩至池内' : '；其余未锁定同事在剩余预算内按权重分配'}。</div>`;
  } else {
    const freePeers = peers.filter(p => !(p.trace && p.trace.locked));
    const mr = maxRemainderMeta(freePeers.map(p => p.trace ? p.trace.guardUnits : 0), t.restBudgetUnits);
    const fi = freePeers.findIndex(p => p.id === x.id);
    if (fi >= 0) {
      h += `<div class="calc-line">向下取整到最小单位（${u.label}）= ¥${fmtWanU(mr.floors[fi], st)} 万（取整前 ¥${unitFloat(t.guardUnits)} 万，小数余数 ${num(mr.rem(fi), 4)}，未锁定成员中余数排第 ${mr.rankOf[fi]} 名）</div>`;
      h += `<div class="calc-line">最大余数法补差：剩余预算 ¥${fmtWanU(t.restBudgetUnits, st)} 万，向下取整合计 ¥${fmtWanU(mr.floorSum, st)} 万，余数前 ${mr.left} 名各补 ${r.unit.label}（${mr.rankOf[fi] <= mr.left ? `本人获补 ${r.unit.label}` : '本人未获补'}）→ <b>最终个人奖金 = ¥${fmtWanU(x.finalUnits, st)} 万</b></div>`;
    } else {
      h += `<div class="calc-line">与同池成员按最大余数法补齐小数差额 → <b>最终个人奖金 = ¥${fmtWanU(x.finalUnits, st)} 万</b></div>`;
    }
  }
  h += `<div class="calc-result"><span>最终个人奖金</span><span class="num">¥${fmtWanU(x.finalUnits, st)} 万 <small style="font-weight:600">（¥${fmtYuanStr(yuanFromUnits(x.finalUnits, st))} 元）</small></span></div>`;
  if (showGroup) {
    h += `<div class="muted" style="font-size:.78rem;margin:10px 0 4px">同池成员对照（共 ${peers.length} 人，可滚动查看；点击其他行切换计算过程）：</div>
      <div class="w-scroll" style="max-height:260px"><table class="calc-mini"><thead><tr><th>员工</th><th>系数依据</th><th class="r">计奖权重</th><th class="r">权重占比</th><th class="r">初算金额</th><th class="r">最终奖金</th></tr></thead><tbody>${
        peers.slice().sort((a, b) => b.finalUnits - a.finalUnits).map(p => `<tr class="${p.id === x.id ? 'hl-row' : ''}" ${p.id !== x.id ? `data-calc-person="${p.id}" style="cursor:pointer" title="点击查看该员工计算过程"` : ''}><td>${esc(p.name)}</td><td class="muted">×${num(m.person === 'basePc' ? p.pc : p.rkW, 2)}</td><td class="r num">${num(wOf(p), 3)}</td><td class="r num">${num(wOf(p) / sumW * 100, 1)}%</td><td class="r num">¥${num((p.trace ? p.trace.initUnits : 0) * u.wan, u.dec + 1)} 万</td><td class="r num"><b>¥${fmtWanU(p.finalUnits, st)} 万</b></td></tr>`).join('')
      }</tbody></table></div>`;
  }
  return h;
}

/* ── 导出数据构造（纯二维数组，供 XLSX 或 CSV 使用） ── */
function buildExportData(st) {
  const r = compute(st), m = r.method, u = r.unit;
  const lockedIds = Object.keys(st.adjust || {});
  const ordered = r.preSplit
    ? st.depts.flatMap(d => deptRankList(st, d).map(id => r.rows.find(x => x.id === id)).filter(Boolean))
    : companyRankList(st).map(id => r.rows.find(x => x.id === id)).filter(Boolean);
  const personRows = ordered.map((x, i) => [
    i + 1, x.name, x.dept, x.role,
    yuanFromUnits(Math.round(x.salary * 10000 / u.wan), st) * 0 + Math.round(x.salary * 10000), // 月基本工资(元)
    st.hasInd ? indLabelOf(st, x) : '无个人绩效',
    st.hasInd ? +num(x.pc, 4) : '',
    st.hasOrg ? +num(x.dc, 4) : '',
    !st.hasInd ? x.rankNo : '',
    !st.hasInd ? +num(x.rkW, 4) : '',
    r.preSplit ? yuanFromUnits((r.deptPlan.find(p => p.dept === x.dept) || {}).poolUnits || 0, st) : '',
    yuanFromUnits(x.finalUnits, st),
    +fmtWanU(x.finalUnits, st) || 0,
    +(r.targetUnits > 0 ? (x.finalUnits / r.targetUnits * 100) : 0).toFixed(4),
    st.adjust[x.id] != null ? '手动锁定' : ''
  ]);
  const personHead = ['序号', '姓名', '部门', '岗位', '月基本工资(元)', '个人绩效档位/系数', '个人绩效系数', '部门组织绩效系数', '排名', '排名/分布系数', '所在部门奖金包(元)', '个人奖金(元)', '个人奖金(万元)', '占可用池(%)', '备注'];
  const personTotal = ['合计', `${ordered.length} 人`, '', '',
    sum(ordered.map(x => Math.round(x.salary * 10000))), '', '', '', '', '', '',
    sum(personRows.map(row => row[11])), sum(personRows.map(row => row[12])), +personRows.reduce((a, row) => a + row[13], 0).toFixed(2), ''
  ];
  const personAOA = [personHead, ...personRows, personTotal];

  const ds = deptStats(st, r.rows, r);
  const deptAOA = [
    ['部门', '人数', '组织绩效系数', '切包权重', '部门奖金包(元)', '占可用池(%)', '部门人均(元)', '部门月基本工资总额(元)'],
    ...ds.map(d => {
      const dp = r.deptPlan.find(p => p.dept === d.dept) || { poolUnits: d.totalUnits, weight: 0 };
      const pu = r.preSplit ? dp.poolUnits : d.totalUnits;
      return [d.dept, d.count, st.hasOrg ? +num(d.coef, 4) : '', r.preSplit ? +num(dp.weight, 3) : '', yuanFromUnits(pu, st), +(r.targetUnits > 0 ? pu / r.targetUnits * 100 : 0).toFixed(4), d.count ? Math.round(yuanFromUnits(pu, st) / d.count) : 0, Math.round(sum(d.rows.map(x => x.salary)) * 10000)];
    }),
    ['合计', r.rows.length, '', '', yuanFromUnits(r.preSplit ? sum(r.deptPlan.map(p => p.poolUnits)) : sum(ds.map(d => d.totalUnits)), st), 100, r.rows.length ? Math.round(yuanFromUnits(r.targetUnits, st) / r.rows.length) : 0, Math.round(sum(r.rows.map(x => x.salary)) * 10000)]
  ];

  const bi = st.basisInputs[st.basis];
  const condText = `${st.hasOrg ? '有组织绩效' : '无组织绩效'} · ${st.hasInd ? '有个人绩效' : '无个人绩效'}`;
  const paramAOA = [
    ['参数项', '内容'],
    ['导出时间', new Date().toLocaleString('zh-CN')],
    ['绩效情形', condText],
    ['分配规则', m.label],
    ['规则说明', m.desc],
    ['提取基准', (BASIS_OPTIONS.find(o => o.key === st.basis) || {}).label || st.basis],
    ['提取基数(万元)', bi.value],
    ['提取比例(%)', bi.rate],
    ['基准奖金包A(元)', yuanFromUnits(r.AUnits, st)],
    ['全公司组织绩效系数', st.hasOrg ? st.orgData.company : '不适用'],
    ['可用奖金池(元)', yuanFromUnits(r.targetUnits, st)],
    ['金额取整精度', u.short],
    ['个人绩效系数表', ['S', 'A', 'B', 'C'].map(g => `${g}=${st.perfCoef[g]}`).join('，')],
    ['人均护栏倍数', `${st.guard.min} - ${st.guard.max}`],
    ['个人排名系数首尾', m.person === 'rankBase' ? `${st.rankParams.top} → ${st.rankParams.bottom}` : '不适用'],
    ['部门排名系数首尾', m.splitDept === 'deptRankCoef' ? `${st.deptRankParams.top} → ${st.deptRankParams.bottom}` : '不适用'],
    ['强制分布区间', m.person === 'forcedCoef' ? getForcedBandInfo(r.rows.length, st).map(b => `${b.label} ×${b.coef}（${b.count}人）`).join('；') : '不适用'],
    ['手动锁定人数', lockedIds.length],
    ...st.depts.map(d => [`部门「${d}」内部名次`, deptRankList(st, d).map(id => (st.people.find(p => p.id === id) || {}).name).filter(Boolean).join(' > ')]),
    ['全公司名次（统一排名用）', companyRankList(st).map(id => (st.people.find(p => p.id === id) || {}).name).filter(Boolean).join(' > ')]
  ];
  return { personAOA, deptAOA, paramAOA, ruleLabel: m.label };
}

/* ── CSV / 粘贴文本解析（兼容逗号、Tab、中文逗号与引号） ── */
function parseDelimited(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let cur = [''], inQ = false;
  const pushRow = () => {
    const cleaned = cur.map(s => s.trim());
    if (cleaned.some(s => s !== '')) rows.push(cleaned);
    cur = [''];
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQ) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cur[cur.length - 1] += '"'; i++; } else inQ = false;
      } else cur[cur.length - 1] += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === '\t' || ch === ',' || ch === '，') {
      cur.push('');
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      pushRow();
    } else {
      cur[cur.length - 1] += ch;
    }
  }
  pushRow();
  return rows;
}

function parseNumLike(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const s = String(v == null ? '' : v).replace(/[¥￥,\s]/g, '').replace(/万元?|\/月/g, '');
  if (!s) return NaN;
  return Number(s);
}
function parseGradeOrCoef(raw, st) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return { empty: true };
  const g = s.toUpperCase();
  if (['S', 'A', 'B', 'C'].includes(g)) return { grade: g, coef: null };
  const cnMap = { '优秀': 'S', '卓越': 'S', '良好': 'A', '合格': 'B', '称职': 'B', '中等': 'B', '待改进': 'C', '不合格': 'C', '不称职': 'C' };
  if (cnMap[s]) return { grade: cnMap[s], coef: null };
  const n = parseNumLike(s);
  if (Number.isFinite(n) && n >= 0 && n <= 20) return { grade: null, coef: +num(n, 4) };
  return { invalid: s };
}

/* 解析花名册二维表（第一行为表头或位置列） */
function parseRosterMatrix(matrix, st, mode) {
  const errors = [], warnings = [];
  const rowsIn = (matrix || []).map(r => Array.isArray(r) ? r : []).filter(r => r.some(c => String(c == null ? '' : c).trim() !== ''));
  if (!rowsIn.length) return { ok: false, errors: ['文件中没有可识别的数据行'], people: [] };
  const first = rowsIn[0].map(c => String(c).trim().toLowerCase());
  const looksHeader = first.some(h => h.includes('姓名') || h === 'name' || h === '员工');
  const findIdx = preds => {
    for (const p of preds) {
      const i = first.findIndex(h => typeof p === 'string' ? h === p : p.test(h));
      if (i >= 0) return i;
    }
    return -1;
  };
  let cName, cDept, cRole, cSalaryWan, cSalaryYuan, cGrade, cCoef, startRow;
  if (looksHeader) {
    cName = findIdx(['姓名', '员工姓名', '员工', 'name']);
    cDept = findIdx(['部门', '所属部门', 'dept', 'department']);
    cRole = findIdx(['岗位', '职位', '职务', 'role']);
    cSalaryYuan = first.findIndex(h => (h.includes('基本工资') || h.includes('月薪') || h.includes('薪资')) && h.includes('元') && !h.includes('万元'));
    cSalaryWan = first.findIndex(h => (h.includes('基本工资') || h.includes('月薪') || h.includes('薪资')) && !h.includes('元'));
    cGrade = findIdx(['个人绩效档位', '绩效档位', '个人绩效', '绩效等级', '档位', '等级', '绩效', 'grade']);
    cCoef = findIdx(['个人系数', '个人绩效系数', '绩效系数', '系数', 'coef']);
    startRow = 1;
    if (cName < 0) return { ok: false, errors: ['表头中找不到「姓名」列，请核对模板'], people: [] };
  } else {
    cName = 0; cDept = 1; cRole = 2; cSalaryWan = 3; cGrade = 4; cSalaryYuan = -1; cCoef = -1; startRow = 0;
    warnings.push('未识别到表头，已按「姓名, 部门, 岗位, 月基本工资(万), 个人绩效」位置解析');
  }
  const target = mode === 'merge' ? st.people.map(p => Object.assign({}, p)) : [];
  const depts = mode === 'merge' ? st.depts.slice() : [];
  let added = 0, updated = 0, skipped = 0;
  rowsIn.slice(startRow).forEach((row, idx) => {
    const lineNo = idx + startRow + 1;
    const name = String(row[cName] == null ? '' : row[cName]).trim();
    if (!name) { warnings.push(`第 ${lineNo} 行姓名为空，已跳过`); skipped++; return; }
    const deptRaw = cDept >= 0 ? String(row[cDept] == null ? '' : row[cDept]).trim() : '';
    const role = cRole >= 0 ? String(row[cRole] == null ? '' : row[cRole]).trim() : '';
    let salary;
    if (cSalaryYuan >= 0 && String(row[cSalaryYuan] ?? '').trim() !== '') {
      const v = parseNumLike(row[cSalaryYuan]);
      salary = Number.isFinite(v) ? +(v / 10000).toFixed(6) : NaN;
    } else if (cSalaryWan >= 0) {
      salary = parseNumLike(row[cSalaryWan]);
    }
    const gRaw = cGrade >= 0 ? row[cGrade] : '';
    const cRaw = cCoef >= 0 ? String(row[cCoef] == null ? '' : row[cCoef]).trim() : '';
    let grade = 'B', coef = null;
    if (cRaw) {
      const cn = parseNumLike(cRaw);
      if (Number.isFinite(cn) && cn >= 0 && cn <= 20) coef = +num(cn, 4);
      else warnings.push(`第 ${lineNo} 行「${name}」个人系数无效，已忽略`);
    }
    if (coef == null && String(gRaw == null ? '' : gRaw).trim() !== '') {
      const pg = parseGradeOrCoef(gRaw, st);
      if (pg.grade) grade = pg.grade;
      else if (pg.coef != null) coef = pg.coef;
      else if (pg.invalid) { warnings.push(`第 ${lineNo} 行「${name}」绩效值「${pg.invalid}」无法识别，暂按 B 档`); }
    }

    if (mode === 'merge') {
      const matchIdx = target.findIndex(p => p.name === name && (!deptRaw || p.dept === deptRaw));
      if (matchIdx >= 0) {
        const p = target[matchIdx];
        p.name = name;
        if (deptRaw) p.dept = deptRaw;
        if (role) p.role = role;
        if (salary !== undefined) {
          if (Number.isFinite(salary) && salary >= 0 && salary <= 500) p.salary = salary;
          else { errors.push(`第 ${lineNo} 行「${name}」月薪无效：${row[cSalaryYuan >= 0 ? cSalaryYuan : cSalaryWan]}`); }
        }
        if (coef != null) p.coef = coef;
        else if (String(gRaw || '').trim() !== '') { p.grade = grade; if (!pgHasCustom(gRaw)) p.coef = null; }
        updated++;
        return;
      }
    }
    if (salary === undefined) { salary = 2.0; warnings.push(`第 ${lineNo} 行「${name}」未填月薪，默认按 2.00 万/月`); }
    if (!Number.isFinite(salary) || salary < 0 || salary > 500) { errors.push(`第 ${lineNo} 行「${name}」月薪无效，已跳过该员工`); skipped++; return; }
    const assignedDept = deptRaw || (mode === 'merge' ? (st.depts[0] || '默认部门') : '默认部门');
    if (!deptRaw) warnings.push(`第 ${lineNo} 行「${name}」未填部门，归入「${assignedDept}」`);
    target.push({ id: uid('p'), name, dept: assignedDept, role, grade, coef, salary: +num(salary, 4) });
    added++;
  });
  // 部门列表：覆盖模式只取本次花名册实际部门；合并模式取原有与新增并集
  const outDepts = mode === 'merge' ? depts.slice() : [];
  target.forEach(p => { if (!outDepts.includes(p.dept)) outDepts.push(p.dept); });
  if (!outDepts.length) outDepts.push('默认部门');
  return { ok: target.length > 0 || mode === 'merge', errors, warnings, people: target, depts: outDepts, added, updated, skipped };
}
function pgHasCustom(v) { const pg = parseGradeOrCoef(v); return pg && pg.coef != null; }

/* 组织绩效解析：支持表头 范围/部门,系数 或无表头 CSV */
function parseOrgMatrix(matrix, st) {
  const rows = (matrix || []).map(r => Array.isArray(r) ? r : []).filter(r => r.some(c => String(c ?? '').trim() !== ''));
  const errors = [], warnings = [];
  if (!rows.length) return { ok: false, errors: ['没有可解析的数据行'] };
  let start = 0;
  const h0 = String(rows[0][0] || '').trim();
  if (/范围|部门|组织|项目/.test(h0) && isNaN(Number(rows[0][1]))) start = 1;
  let company = null;
  const dept = Object.assign({}, st.orgData.dept);
  const depts = st.depts.slice();
  let count = 0;
  for (let i = start; i < rows.length; i++) {
    const a = String(rows[i][0] || '').trim(), b = rows[i][1];
    if (!a) continue;
    const line = i + 1;
    if (a === '全公司' || a === '公司' || a === '整体') {
      const c = parseNumLike(b);
      if (!Number.isFinite(c) || c <= 0 || c > 10) { errors.push(`第 ${line} 行全公司系数无效：${b}`); continue; }
      company = c; count++;
    } else {
      const pg = parseGradeOrCoef(b, st);
      const c = pg.grade ? st.perfCoef[pg.grade] : pg.coef;
      if (c == null) { errors.push(`第 ${line} 行「${a}」系数无效：${b}`); continue; }
      dept[a] = c;
      if (!depts.includes(a)) { depts.push(a); warnings.push(`部门「${a}」不在现有部门列表中，已新建（当前 0 人）`); }
      count++;
    }
  }
  if (!count) errors.push('未解析到任何有效系数行');
  if (company == null) { company = st.orgData.company; warnings.push('未填写「全公司」系数，保持当前值 ' + num(company, 2)); }
  depts.forEach(d => { if (dept[d] == null) dept[d] = 1; });
  return { ok: errors.length === 0 || count > 0, company, dept, depts, errors, warnings, count };
}

/* 个人绩效导入解析：姓名,档位或系数（可选部门列消歧） */
function parseIndMatrix(matrix, st) {
  const rows = (matrix || []).map(r => Array.isArray(r) ? r : []).filter(r => r.some(c => String(c ?? '').trim() !== ''));
  const errors = [], warnings = [];
  const updates = new Map();
  if (!rows.length) return { ok: false, errors: ['没有可解析的数据行'] };
  let start = 0, cName = 0, cVal = 1, cDept = -1;
  const first = rows[0].map(c => String(c || '').trim().toLowerCase());
  if (first.some(h => h.includes('姓名') || h === '员工')) {
    cName = first.findIndex(h => h.includes('姓名') || h === '员工');
    cVal = first.findIndex(h => h.includes('绩效') || h.includes('档位') || h.includes('等级') || h.includes('系数'));
    if (cVal < 0) cVal = cName === 0 ? 1 : 0;
    cDept = first.findIndex(h => h.includes('部门'));
    start = 1;
  }
  rows.slice(start).forEach((r, idx) => {
    const line = idx + start + 1;
    const name = String(r[cName] || '').trim(), val = r[cVal];
    if (!name) return;
    const dept = cDept >= 0 ? String(r[cDept] || '').trim() : '';
    let matches = st.people.filter(p => p.name === name);
    if (dept) matches = matches.filter(p => p.dept === dept);
    if (!matches.length) { errors.push(`第 ${line} 行未找到员工「${name}」${dept ? '（' + dept + '）' : ''}`); return; }
    if (matches.length > 1) { errors.push(`第 ${line} 行「${name}」有同名多人，请加「部门」列消歧`); return; }
    const pg = parseGradeOrCoef(val, st);
    if (pg.empty || pg.invalid) { errors.push(`第 ${line} 行「${name}」档位/系数无效：${val}`); return; }
    updates.set(matches[0].id, pg.grade ? { grade: pg.grade, coef: null } : { grade: matches[0].grade, coef: pg.coef });
  });
  if (!updates.size) errors.push('没有匹配到任何有效员工');
  return { ok: updates.size > 0, updates, errors, warnings, count: updates.size };
}

/* ── 本地存储（全部 try/catch，受限环境下仍可正常使用内存态） ── */
let storageOK = (() => {
  try { const k = '__bt_test__'; window.localStorage.setItem(k, '1'); window.localStorage.removeItem(k); return true; }
  catch (_) { return false; }
})();
function saveDraft(st) {
  if (!storageOK) return false;
  try { window.localStorage.setItem(LS_DRAFT, JSON.stringify(st)); return true; } catch (_) { return false; }
}
function saveSchemesList(list) {
  if (!storageOK) return false;
  try { window.localStorage.setItem(LS_SCHEMES, JSON.stringify(list)); return true; } catch (_) { return false; }
}
function loadWorkspace() {
  let st = null, schemes = [];
  try {
    if (storageOK) {
      const raw = window.localStorage.getItem(LS_DRAFT);
      if (raw) { const parsed = JSON.parse(raw); if (parsed && parsed.schema === APP_SCHEMA) st = normalizeState(parsed); }
      const sr = window.localStorage.getItem(LS_SCHEMES);
      if (sr) { const arr = JSON.parse(sr); if (Array.isArray(arr)) schemes = arr.filter(x => x && x.id && x.state).map(x => Object.assign({}, x, { state: normalizeState(x.state) })); }
    }
  } catch (_) { st = null; }
  let injected = false;
  if (!st && typeof window !== 'undefined' && window.__BONUS_INITIAL_STATE__ && typeof window.__BONUS_INITIAL_STATE__ === 'object') {
    try { st = normalizeState(window.__BONUS_INITIAL_STATE__); injected = !!st; } catch (_) { st = null; }
  }
  return { state: st || makeDefaultState(), schemes, restored: !!st && !injected, injected };
}
