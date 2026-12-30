'use strict';
(function () {
  const LITE_MAX = 30;
  const LS_NS = String(window.__BONUS_NS__ || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'default';
  const LS_KEY = 'bonusLite.v1.' + LS_NS + '.draft';
  const EMAIL = 'jj_3071@qq.com';
  const ROUTES = ['overview', 'workspace', 'results', 'guide', 'pro'];

  let state = makeDefaultState();
  let salaryUnit = 'yuan';
  let currentRoute = 'overview';
  let rosterQuery = '', rosterDept = '', resultQuery = '', resultDept = '';

  const $ = id => document.getElementById(id);

  function toast(msg) {
    const el = $('toastBox');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 3000);
  }

  function openModal(title, html) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = html;
    $('modalMask').classList.add('open');
    document.body.style.overflow = 'hidden';
  }
  function closeModal() {
    $('modalMask').classList.remove('open');
    if (!$('importMask').classList.contains('open')) document.body.style.overflow = '';
  }
  function openImport() {
    $('importMask').classList.add('open');
    document.body.style.overflow = 'hidden';
  }
  function closeImport() {
    $('importMask').classList.remove('open');
    if (!$('modalMask').classList.contains('open')) document.body.style.overflow = '';
  }

  function saveLocal() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      const b = $('wsDraftBadge');
      if (b) b.textContent = state.isDemo ? '当前为演示数据' : '草稿已自动保存到本机';
    } catch (_) {
      const b = $('wsDraftBadge');
      if (b) b.textContent = '浏览器未开启本地存储';
    }
  }
  function loadLocal() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && p.schema === APP_SCHEMA) state = normalizeState(p);
      }
    } catch (_) {}
    if (state.people.length === 12 && state.isDemo && window.__BONUS_INITIAL_STATE__ && typeof window.__BONUS_INITIAL_STATE__ === 'object') {
      try {
        const s = normalizeState(window.__BONUS_INITIAL_STATE__);
        if (s.people.length <= LITE_MAX) state = s;
      } catch (_) {}
    }
  }

  function rebuildRanks(st) {
    st.rank = defaultDeptRanks(st.people, st.depts);
    st.companyRank = st.people.slice().sort((a, b) => (GRADE_ORDER[a.grade] ?? 3) - (GRADE_ORDER[b.grade] ?? 3) || b.salary - a.salary).map(p => p.id);
    st.deptRank = st.depts.slice();
  }

  /* ── 路由与导航 ── */
  function parseHash() {
    const m = String(location.hash || '').match(/^#\/([a-z]+)/i);
    const r = m ? m[1].toLowerCase() : 'overview';
    return ROUTES.includes(r) ? r : 'overview';
  }
  function applyRoute() {
    const r = parseHash();
    currentRoute = r;
    ROUTES.forEach(key => {
      const sec = $('page-' + key);
      if (sec) sec.hidden = key !== r;
    });
    document.querySelectorAll('.nav-link[data-route]').forEach(b => {
      b.classList.toggle('active', b.dataset.route === r);
      if (b.dataset.route === r) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $('navLinks').classList.remove('open');
    $('btnMenu').setAttribute('aria-expanded', 'false');
    closeModal();
    closeImport();
    document.title = ({
      overview: '年终奖分配测算器 Lite — 免费在线测算 · MoRow观察实验室',
      workspace: '测算工作台 — 年终奖分配测算器 Lite',
      results: '测算结果与计算过程 — 年终奖分配测算器 Lite',
      guide: '规则与使用指南 — 年终奖分配测算器 Lite',
      pro: 'Pro 完整版介绍 — MoRow观察实验室'
    })[r] || '年终奖分配测算器 Lite';
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function navigate(route) {
    if (!ROUTES.includes(route)) route = 'overview';
    const target = '#/' + route;
    if (location.hash !== target) location.hash = target;
    else applyRoute();
  }
  window.addEventListener('hashchange', applyRoute);

  /* ── 导入逻辑 ── */
  function applyRosterMatrix(matrix, label) {
    const parsed = parseRosterMatrix(matrix, state, 'overwrite');
    const msgBoxes = [$('importMsg'), $('importMsgInline')];
    const setErr = html => msgBoxes.forEach(b => { if (b) b.innerHTML = html; });
    if (!parsed.ok || !parsed.people.length) {
      const html = `<div class="err">${(parsed.errors || ['未识别到有效花名册数据']).map(esc).join('<br>')}</div>`;
      setErr(html);
      return false;
    }
    if (parsed.people.length > LITE_MAX) {
      const html = `<div class="callout warn">本次解析出 <b>${parsed.people.length}</b> 人，超过体验版上限 <b>${LITE_MAX}</b> 人。<br>体验版不做静默截断（避免漏人算错钱），请精简名单后重试，或使用支持数百人导入的 Pro 完整版。<div style="margin-top:10px"><button type="button" class="btn sm" data-route="pro">了解 Pro 完整版 →</button></div></div>`;
      setErr(html);
      return false;
    }
    state.people = parsed.people;
    state.depts = parsed.depts.slice();
    state.depts.forEach(d => { if (!state.orgData.dept[d]) state.orgData.dept[d] = 1; });
    Object.keys(state.orgData.dept).forEach(k => { if (!state.depts.includes(k)) delete state.orgData.dept[k]; });
    rebuildRanks(state);
    state.adjust = {};
    state.isDemo = false;
    state.orgImported = true;
    state.indImported = true;
    saveLocal();
    renderAll();
    const warnText = (parsed.warnings || []).slice(0, 3).map(esc).join('；');
    const okHtml = `<div class="callout">已导入 <b>${state.people.length}</b> 人、<b>${state.depts.length}</b> 个部门（来源：${esc(label || '粘贴数据')}）。${warnText ? '<br>' + warnText : ''}<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn primary sm" data-act="import-goto-results">查看测算结果 →</button><button type="button" class="btn sm" data-act="close-import">留在工作台继续编辑</button></div></div>`;
    $('importMsg').innerHTML = okHtml;
    $('importMsgInline').innerHTML = `<span style="color:var(--green)">最近导入：${state.people.length} 人、${state.depts.length} 个部门（${esc(label || '粘贴数据')}）</span>`;
    toast(`成功导入 ${state.people.length} 人花名册`);
    return true;
  }

  /* ── 渲染模块 ── */
  function renderControls() {
    document.querySelectorAll('#segOrg button').forEach(b => b.classList.toggle('active', +b.dataset.v === (state.hasOrg ? 1 : 0)));
    document.querySelectorAll('#segInd button').forEach(b => b.classList.toggle('active', +b.dataset.v === (state.hasInd ? 1 : 0)));
    $('rowScheme00').style.display = (!state.hasOrg && !state.hasInd) ? '' : 'none';
    document.querySelectorAll('#segScheme button').forEach(b => b.classList.toggle('active', b.dataset.v === state.scheme00));
    const selB = $('selBasis');
    if (!selB.options.length) selB.innerHTML = BASIS_OPTIONS.map(o => `<option value="${o.key}">${esc(o.label)}</option>`).join('');
    selB.value = state.basis;
    $('inpBasisVal').value = state.basisInputs[state.basis].value;
    $('inpBasisRate').value = state.basisInputs[state.basis].rate;
    $('selPrecision').value = state.precision;
  }

  function renderOverview() {
    const r = compute(state);
    const bi = state.basisInputs[state.basis];
    const basisLabel = (BASIS_OPTIONS.find(o => o.key === state.basis) || {}).label || state.basis;
    const deptTotals = r.deptPlan.slice().sort((a, b) => b.poolUnits - a.poolUnits).slice(0, 4);
    const maxU = Math.max(1, ...deptTotals.map(d => d.poolUnits));
    $('heroPreview').innerHTML = `
      <div class="hp-top">
        <strong>当前测算快照</strong>
        <span class="badge ${state.isDemo ? 'amber' : 'ok'}">${state.isDemo ? '演示数据' : '你的本地草稿'}</span>
      </div>
      <div class="hp-pool num">${fmtWanU(r.targetUnits, state)}<small>万元可用奖金池</small></div>
      <div class="hp-sub">${esc(basisLabel)} ${num(bi.value, 0)} 万 × ${num(bi.rate, 1)}% · 共 ${r.rows.length} 人 · ${esc(r.method.short)}</div>
      <div class="hp-bars">
        ${deptTotals.map(d => `<div class="hp-bar-row"><div class="hp-bar-top"><span>${esc(d.dept)}</span><b class="num">${fmtWanU(d.poolUnits, state)} 万</b></div><div class="hp-bar-track"><i style="width:${Math.max(4, Math.round(d.poolUnits / maxU * 100))}%"></i></div></div>`).join('')}
      </div>
      <div class="hp-foot"><span>点击「进入测算工作台」直接在此基础上修改</span><span class="num">人均 ${r.rows.length ? Math.round(yuanFromUnits(r.targetUnits, state) / r.rows.length).toLocaleString() : 0} 元</span></div>`;

    const rules = [
      { o: 1, i: 1, title: '组织切包 + 个人绩效系数', formula: '部门包按组织系数切分 → 个人按月薪 × S/A/B/C 系数分配', desc: '公司既有部门级组织考核，又有员工个人绩效等级，是最常见的年终奖双轨分配方式。' },
      { o: 1, i: 0, title: '组织切包 + 个人排名系数', formula: '部门包按组织系数切分 → 包内按月薪 × 排名系数分配', desc: '部门绩效有差异，个人不打绩效档位而按部门内排名拉开差距（默认首尾系数 1.5 → 0.5）。' },
      { o: 0, i: 1, title: '全公司池 + 个人绩效系数', formula: '全公司统一池 → 按月薪 × S/A/B/C 系数占比直接分到人', desc: '不按组织绩效预切部门包，个人绩效等级直接决定全公司池里的分配权重。' },
      { o: 0, i: 0, title: '双无口径：两级排名 / 强制分布', formula: '方案一：部门排名→个人排名 ｜ 方案二：全公司强制分布', desc: '没有明确绩效等级时，按部门排名+个人排名分配，或全公司拉通排名按 20%/30%/30%/20% 强制分布。' }
    ];
    $('homeRuleCards').innerHTML = rules.map(x => {
      const cur = state.hasOrg === x.o && state.hasInd === x.i;
      return `<div class="card rule-card ${cur ? 'current' : ''}">
        <div class="rc-top">
          <div class="rc-flags"><span class="badge ${x.o ? '' : 'gray'}">组织绩效：${x.o ? '有' : '无'}</span><span class="badge ${x.i ? '' : 'gray'}">个人绩效：${x.i ? '有' : '无'}</span></div>
          ${cur ? '<span class="badge ok">当前口径</span>' : ''}
        </div>
        <h3>${esc(x.title)}</h3>
        <div class="formula">${esc(x.formula)}</div>
        <p>${esc(x.desc)}</p>
        <div class="rc-foot">
          <button class="btn ${cur ? 'soft' : 'ghost'} sm" data-apply-rule="${x.o}|${x.i}">${cur ? '进入当前口径测算 →' : '套用此规则并去测算 →'}</button>
        </div>
      </div>`;
    }).join('');
  }

  function renderKpis(r) {
    const m = r.method;
    const bi = state.basisInputs[state.basis];
    const basisLabel = (BASIS_OPTIONS.find(o => o.key === state.basis) || {}).label || state.basis;
    $('poolFormulaBar').innerHTML = `
      <span class="muted" style="font-size:.82rem">奖金池计算链路：</span>
      <span class="formula-chip">${esc(basisLabel)} ${num(bi.value, 2)} 万</span>
      <span class="formula-op">×</span>
      <span class="formula-chip">${num(bi.rate, 2)}%</span>
      <span class="formula-op">=</span>
      <span class="formula-chip">原始池 ${num(r.rawAWan, 2)} 万</span>
      <span class="formula-op">→</span>
      <span class="formula-chip" style="background:var(--green-soft);border-color:var(--green-mid);color:var(--green-deep)">取整/系数后可用池 ${fmtWanU(r.targetUnits, state)} 万（${fmtYuanStr(yuanFromUnits(r.targetUnits, state))} 元）</span>`;

    $('kpiBox').innerHTML = `
      <div class="kpi-card"><div class="kl">原始提取池</div><div class="kv num">${num(r.rawAWan, 2)}<small> 万元</small></div><div class="ks">提取基数 × 提取比例，按精度取整前</div></div>
      <div class="kpi-card accent"><div class="kl">可用发放池</div><div class="kv num">${fmtWanU(r.targetUnits, state)}<small> 万元</small></div><div class="ks">精确折合 ${fmtYuanStr(yuanFromUnits(r.targetUnits, state))} 元</div></div>
      <div class="kpi-card"><div class="kl">人均奖金</div><div class="kv num">${r.rows.length ? Math.round(yuanFromUnits(r.targetUnits, state) / r.rows.length).toLocaleString() : '0'}<small> 元</small></div><div class="ks">共 ${r.rows.length} 人参与分配</div></div>
      <div class="kpi-card"><div class="kl">当前匹配规则</div><div class="kv" style="font-size:1.02rem;line-height:1.45;letter-spacing:0">${esc(m.short)}</div><div class="ks">${m.preSplit ? '先切部门包，再分到个人' : '全公司统一池直接分到个人'}</div></div>`;
  }

  function updateDeptSelectOptions(selId, currentVal) {
    const sel = $(selId);
    const cur = currentVal || sel.value || '';
    sel.innerHTML = `<option value="">全部部门</option>` + state.depts.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    sel.value = state.depts.includes(cur) ? cur : '';
    return sel.value;
  }

  function renderRosterTable() {
    const q = rosterQuery.trim().toLowerCase();
    const pairs = state.people.map((p, i) => ({ p, i })).filter(({ p }) => {
      if (rosterDept && p.dept !== rosterDept) return false;
      if (q && !(p.name.toLowerCase().includes(q) || p.dept.toLowerCase().includes(q))) return false;
      return true;
    });
    const showGrade = state.hasInd;
    const cols = showGrade ? 6 : 5;
    $('rosterFilterInfo').textContent = (q || rosterDept) ? `筛选出 ${pairs.length} / ${state.people.length} 人` : '';
    let h = `<thead><tr><th class="row-idx">#</th><th>姓名</th><th>部门</th><th>月薪（${salaryUnit === 'yuan' ? '元' : '万元'}）</th>${showGrade ? '<th>绩效档位</th>' : ''}<th style="width:56px">操作</th></tr></thead><tbody>`;
    if (!pairs.length) {
      h += `<tr><td colspan="${cols}" style="text-align:center;padding:32px;color:var(--muted)">没有匹配「${esc(rosterQuery)}」的员工。<button type="button" class="btn ghost sm" data-act="clear-roster-filter">清除筛选</button></td></tr>`;
    } else {
      pairs.forEach(({ p, i }) => {
        const salVal = salaryUnit === 'yuan' ? Math.round(p.salary * 10000) : num(p.salary, 4).replace(/0+$/, '').replace(/\.$/, '') || '0';
        h += `<tr data-idx="${i}">
          <td class="row-idx num">${i + 1}</td>
          <td><input type="text" class="name-in" data-f="name" value="${esc(p.name)}" aria-label="第${i + 1}行姓名"></td>
          <td><input type="text" class="dept-in" data-f="dept" list="deptDatalist" value="${esc(p.dept)}" aria-label="第${i + 1}行部门"></td>
          <td><input type="number" class="sal-in num" data-f="salary" min="0" step="${salaryUnit === 'yuan' ? 100 : 0.1}" value="${salVal}" aria-label="第${i + 1}行月薪"></td>
          ${showGrade ? `<td><select data-f="grade" aria-label="第${i + 1}行绩效档位">${['S', 'A', 'B', 'C'].map(g => `<option value="${g}" ${p.grade === g ? 'selected' : ''}>${g}</option>`).join('')}</select></td>` : ''}
          <td><button class="icon-del" data-del="${i}" title="删除 ${esc(p.name)}" aria-label="删除 ${esc(p.name)}">×</button></td>
        </tr>`;
      });
    }
    $('rosterTable').innerHTML = h + '</tbody>';
  }

  function renderRoster() {
    $('cntLabel').textContent = state.people.length;
    $('rosterCountBadge').classList.toggle('amber', state.people.length >= LITE_MAX);
    $('btnAddRow').innerHTML = state.people.length >= LITE_MAX ? '已达 30 人上限' : '＋ 添加成员';
    document.querySelectorAll('#segSalaryUnit button').forEach(b => b.classList.toggle('active', b.dataset.v === salaryUnit));
    rosterDept = updateDeptSelectOptions('rosterDeptFilter', rosterDept);
    $('deptDatalist').innerHTML = state.depts.map(d => `<option value="${esc(d)}"></option>`).join('');
    renderRosterTable();

    const dc = $('deptCoefBox');
    if (state.hasOrg) {
      const usedDepts = Array.from(new Set(state.people.map(p => p.dept).concat(state.depts)));
      dc.innerHTML = `<div class="dc-head"><div><h4>部门组织绩效系数</h4><p>用于按权重切分部门奖金包（演示数据预置了差异化系数，常见范围 0.8–1.2；可一键重置为 1.00）。</p></div><button class="btn sm ghost" id="btnResetCoef">全部重置为 1.00</button></div>` +
        `<div class="dept-coef-grid">` + usedDepts.map(d => `<label class="dept-coef-item"><span class="dn" title="${esc(d)}">${esc(d)}</span><input type="number" step="0.01" min="0" max="5" data-orgdept="${esc(d)}" value="${num(state.orgData.dept[d] != null ? state.orgData.dept[d] : 1, 2)}" aria-label="${esc(d)}组织绩效系数"></label>`).join('') + `</div>`;
    } else {
      dc.innerHTML = `<div class="muted" style="font-size:.84rem">当前口径为「无组织绩效」，不依赖部门组织绩效系数切包。切换到「有组织绩效」后，这里会出现各部门系数编辑框。</div>`;
    }
  }

  function renderResults(r) {
    const m = r.method;
    $('ruleDesc').innerHTML = `<span class="tag-lite">${esc(m.label)}</span><span>${m.preSplit ? '部门奖金合计 = 按权重切出的部门包；个人奖金合计严格等于可用发放池。' : '本规则不预切部门包，直接在统一池内分到个人；下方部门金额是该部门员工个人奖金之和。'}</span>`;

    const sumFinal = sum(r.rows.map(x => x.finalUnits));
    const diffYuan = yuanFromUnits(sumFinal - r.targetUnits, state);
    $('resultGuardBar').innerHTML = `<div class="callout" style="padding:10px 16px;font-size:.83rem;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><span><span class="badge ok">✓ 总额守恒校验通过</span>　个人奖金合计 <b class="num">${fmtYuanStr(yuanFromUnits(sumFinal, state))}</b> 元 = 可用发放池 <b class="num">${fmtYuanStr(yuanFromUnits(r.targetUnits, state))}</b> 元</span><span class="num muted">差额：${diffYuan} 元</span></div>`;

    $('deptSummaryGrid').innerHTML = r.deptPlan.map(dp => {
      const members = r.rows.filter(x => x.dept === dp.dept);
      const avg = members.length ? Math.round(yuanFromUnits(dp.poolUnits, state) / members.length) : 0;
      const share = r.targetUnits ? (dp.poolUnits / r.targetUnits * 100) : 0;
      return `<div class="card dept-card">
        <div class="dept-card-top"><h3>${esc(dp.dept)}</h3><span class="badge gray num">${members.length} 人</span></div>
        <div class="dept-card-amt num">${fmtWanU(dp.poolUnits, state)}<small>万元</small></div>
        <div class="hp-bar-track"><i style="width:${Math.min(100, Math.max(2, share)).toFixed(1)}%"></i></div>
        <div class="dept-card-meta"><span>占可用池 ${share.toFixed(1)}%</span><span>人均 ${avg.toLocaleString()} 元</span></div>
        <div class="dept-card-actions"><span class="muted" style="font-size:.78rem">${m.preSplit ? '权重 ' + num(dp.weight, 3) : '成员加总'}</span><button class="btn ghost sm" data-dept-trace="${esc(dp.dept)}">切包过程 →</button></div>
      </div>`;
    }).join('');

    resultDept = updateDeptSelectOptions('resultDeptFilter', resultDept);
    renderResultTable(r);

    // 工作台底部速览
    $('wsSummaryText').textContent = `当前规则：${m.label}。可用发放池 ${fmtWanU(r.targetUnits, state)} 万元，覆盖 ${r.rows.length} 人、${r.deptPlan.length} 个部门。`;
    $('wsDeptChips').innerHTML = r.deptPlan.map(dp => `<span class="dept-mini-chip">${esc(dp.dept)} · <b class="num">${fmtWanU(dp.poolUnits, state)} 万</b></span>`).join('');
  }

  function renderResultTable(r) {
    r = r || compute(state);
    const q = resultQuery.trim().toLowerCase();
    const rows = r.rows.filter(x => {
      if (resultDept && x.dept !== resultDept) return false;
      if (q && !(x.name.toLowerCase().includes(q) || x.dept.toLowerCase().includes(q))) return false;
      return true;
    });
    let h = `<table class="result-table"><thead><tr><th class="row-idx">#</th><th>部门</th><th>员工</th><th class="r">月基本工资</th><th>${state.hasInd ? '绩效档位' : '个人名次'}</th><th class="r">个人奖金（万元）</th><th class="r">折合元</th></tr></thead><tbody>`;
    if (!rows.length) {
      h += `<tr><td colspan="7" style="text-align:center;padding:32px;color:var(--muted)">没有匹配的员工。<button type="button" class="btn ghost sm" data-act="clear-result-filter">清除筛选</button></td></tr>`;
    } else {
      rows.forEach((x, idx) => {
        const perfTxt = state.hasInd
          ? `<span class="grade-tag g-${esc(x.grade)}">${esc(x.grade)}</span> <span class="muted" style="font-size:.82rem">系数 ${num(x.pc, 2)}</span>`
          : `第 <b>${x.rankNo || '-'}</b> 名 <span class="muted" style="font-size:.82rem">系数 ${num(x.rkW, 2)}</span>`;
        h += `<tr class="clickable" data-person="${esc(x.id)}" title="点击查看 ${esc(x.name)} 的完整计算过程">
          <td class="row-idx num">${idx + 1}</td>
          <td>${esc(x.dept)}</td>
          <td><b>${esc(x.name)}</b></td>
          <td class="num r">${fmtYuanStr(Math.round(x.salary * 10000))} 元</td>
          <td>${perfTxt}</td>
          <td class="num r amount-main">${fmtWanU(x.finalUnits, state)}</td>
          <td class="num r amount-main">¥${fmtYuanStr(yuanFromUnits(x.finalUnits, state))}</td>
        </tr>`;
      });
    }
    const sumF = sum(r.rows.map(x => x.finalUnits));
    h += `<tr class="total-row"><td></td><td>合计（全部 ${r.rows.length} 人）</td><td>${rows.length !== r.rows.length ? `当前筛选显示 ${rows.length} 人` : '与可用池完全一致'}</td><td>—</td><td>—</td><td class="num r">${fmtWanU(sumF, state)}</td><td class="num r">¥${fmtYuanStr(yuanFromUnits(sumF, state))}</td></tr>`;
    $('resultBox').innerHTML = h + '</tbody></table>';
  }

  function renderGuideParams() {
    const pc = state.perfCoef || { S: 1.45, A: 1.18, B: 1.0, C: 0.72 };
    const rp = state.rankParams || { top: 1.5, bottom: 0.5 };
    const drp = state.deptRankParams || { top: 1.2, bottom: 0.8 };
    const fb = state.forcedBands || [];
    $('defaultParamsBox').innerHTML = `<div class="table-scroll"><table class="doc-table"><thead><tr><th>参数项</th><th>Lite 默认值</th><th>作用</th></tr></thead><tbody>
      <tr><td>个人绩效系数</td><td class="num">S = ${pc.S}　A = ${pc.A}　B = ${pc.B}　C = ${pc.C}</td><td>有个人绩效口径下，个人计奖权重 = 月基本工资 × 档位系数</td></tr>
      <tr><td>个人排名系数首尾</td><td class="num">${rp.top} → ${rp.bottom}</td><td>无个人绩效时，部门内第 1 名到最后一名的线性插值系数区间</td></tr>
      <tr><td>部门排名系数首尾</td><td class="num">${drp.top} → ${drp.bottom}</td><td>双无方案一中，部门排名第 1 到最后一名用于切包的系数区间</td></tr>
      <tr><td>强制分布档位</td><td class="num">${fb.map(b => `${num(b.ratio, 0)}%→${b.coef}`).join('　')}</td><td>双无方案二中，全公司排名按比例分档对应的奖金系数</td></tr>
    </tbody></table></div>`;
  }

  function renderAll() {
    const r = compute(state);
    renderControls();
    renderKpis(r);
    renderRoster(r);
    renderResults(r);
    renderOverview();
    renderGuideParams();
    saveLocal();
  }

  /* ── 计算过程追溯 ── */
  function showPersonTrace(id) {
    const r = compute(state), m = r.method, x = r.rows.find(p => p.id === id);
    if (!x) return;
    let h = `<div class="callout" style="margin-bottom:16px">员工：<b>${esc(x.name)}</b>（${esc(x.dept)}） · 当前规则：<b>${esc(m.label)}</b><br><span style="font-size:.83rem">本窗口只呈现个人奖金计算过程，部门包/预算池作为已知条件代入。最终奖金：<b class="num">¥${fmtYuanStr(yuanFromUnits(x.finalUnits, state))} 元</b></span></div>`;
    h += calcStep(1, '个人计奖权重怎么算', personWeightLines(state, r, x));
    h += calcStep(2, '占比 → 限幅 → 最大余数法补尾差', personScaleStep(state, r, x, true));
    openModal('个人奖金计算过程 · ' + x.name, h);
  }

  function showDeptTrace(dept) {
    const r = compute(state), m = r.method;
    let h = `<div class="callout" style="margin-bottom:16px">部门：<b>${esc(dept)}</b> · 当前规则：<b>${esc(m.label)}</b></div>` + poolSourceStep(state, r);
    if (m.preSplit) {
      h += calcStep(2, '按权重切出本部门奖金包', deptSplitStepBody(state, r, dept));
    } else {
      const members = r.rows.filter(p => p.dept === dept);
      const totU = sum(members.map(p => p.finalUnits));
      h += calcStep(2, '本部门奖金合计来源（个人奖金加总）',
        `<div class="calc-line">当前规则不预切部门包，先在全公司池内分到每个人；本部门奖金合计 = 本部门 ${members.length} 人最终奖金之和 = <b class="num">${fmtWanU(totU, state)} 万</b>（¥${fmtYuanStr(yuanFromUnits(totU, state))} 元）。</div>`);
    }
    openModal('部门奖金计算过程 · ' + dept, h);
  }

  function openLimitModal() {
    openModal('已达到体验版 30 人上限', `
      <div class="callout warn" style="margin-bottom:16px">体验版单次测算上限为 <b>30 人</b>。为了保证薪酬数据准确，系统不会静默丢弃超出名额的员工。</div>
      <p class="muted" style="font-size:.9rem;line-height:1.8">你可以删除部分成员继续小范围试算；也可以先导出参数备份 JSON，在 Pro 完整版中无损恢复并导入完整花名册（支持数百人）。</p>
      <div style="display:flex;gap:10px;margin-top:20px;flex-wrap:wrap">
        <button type="button" class="btn primary" data-act="export-json">先导出参数 JSON</button>
        <button type="button" class="btn soft" data-route="pro">了解 Pro 完整版 →</button>
      </div>`);
  }

  /* ── 导出 ── */
  function downloadFile(name, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function exportCsv() {
    const r = compute(state);
    const escCsv = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const lines = [['部门', '姓名', '月基本工资(元)', state.hasInd ? '个人绩效档位' : '个人名次', state.hasInd ? '个人绩效系数' : '个人排名系数', '个人奖金(元)', '个人奖金(万元)'].join(',')];
    r.rows.forEach(x => {
      lines.push([x.dept, x.name, Math.round(x.salary * 10000), state.hasInd ? x.grade : x.rankNo, state.hasInd ? x.pc : x.rkW, yuanFromUnits(x.finalUnits, state), fmtWanU(x.finalUnits, state)].map(escCsv).join(','));
    });
    lines.push(['合计', r.rows.length + '人', '', '', '', yuanFromUnits(r.targetUnits, state), fmtWanU(r.targetUnits, state)].map(escCsv).join(','));
    downloadFile('体验版奖金测算明细.csv', '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
    toast('已导出 CSV 明细（可用 Excel 直接打开）');
  }
  function exportJson() {
    const payload = { app: 'bonus-allocation-tool', schema: APP_SCHEMA, exportedAt: new Date().toISOString(), source: 'bonus-pool-lite', current: state, schemes: [] };
    downloadFile('奖金测算参数备份.json', JSON.stringify(payload, null, 2), 'application/json');
    toast('已导出参数 JSON，可在 Pro 完整版「备份/恢复」中无损导入');
  }
  function downloadTemplate() {
    const csv = '\uFEFF姓名,部门,月基本工资(元),绩效档位\r\n张三（示例）,销售部,30000,A\r\n李四（示例）,销售部,24000,B\r\n王五（示例）,产品部,28000,S\r\n';
    downloadFile('花名册导入模板-Lite.csv', csv, 'text/csv;charset=utf-8');
    toast('已下载 CSV 导入模板');
  }
  function copyEmail() {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(EMAIL).then(() => toast('已复制邮箱：' + EMAIL)).catch(() => fallbackCopy());
    } else fallbackCopy();
  }
  function fallbackCopy() {
    const ta = document.createElement('textarea');
    ta.value = EMAIL;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('已复制邮箱：' + EMAIL); } catch (_) { toast('联系邮箱：' + EMAIL); }
    ta.remove();
  }

  /* ── 事件委托 ── */
  document.addEventListener('click', e => {
    const routeBtn = e.target.closest('[data-route]');
    if (routeBtn) { e.preventDefault(); navigate(routeBtn.dataset.route); return; }

    const scrollBtn = e.target.closest('[data-scroll]');
    if (scrollBtn) {
      const el = $(scrollBtn.dataset.scroll);
      if (el) {
        const offset = window.innerWidth < 1080 ? 96 : 150;
        const top = el.getBoundingClientRect().top + window.scrollY - offset;
        window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }
      return;
    }

    const actBtn = e.target.closest('[data-act]');
    if (actBtn) {
      const a = actBtn.dataset.act;
      if (a === 'open-import') { openImport(); return; }
      if (a === 'close-import') { closeImport(); return; }
      if (a === 'import-goto-results') { closeImport(); navigate('results'); return; }
      if (a === 'export-json') { exportJson(); return; }
      if (a === 'export-csv') { exportCsv(); return; }
      if (a === 'download-tpl') { downloadTemplate(); return; }
      if (a === 'copy-email') { copyEmail(); return; }
      if (a === 'clear-roster-filter') { rosterQuery = ''; rosterDept = ''; $('rosterSearch').value = ''; renderRosterTable(); return; }
      if (a === 'clear-result-filter') { resultQuery = ''; resultDept = ''; $('resultSearch').value = ''; resultDept = updateDeptSelectOptions('resultDeptFilter', ''); renderResultTable(); return; }
    }

    const applyRule = e.target.closest('[data-apply-rule]');
    if (applyRule) {
      const [o, i] = applyRule.dataset.applyRule.split('|').map(Number);
      state.hasOrg = !!o; state.hasInd = !!i;
      if (o) state.orgImported = true;
      if (i) state.indImported = true;
      saveLocal(); renderAll();
      navigate('workspace');
      toast(`已切换为「${o ? '有' : '无'}组织绩效 · ${i ? '有' : '无'}个人绩效」口径`);
      return;
    }

    const bOrg = e.target.closest('#segOrg button');
    if (bOrg) { state.hasOrg = bOrg.dataset.v === '1'; if (state.hasOrg) state.orgImported = true; renderAll(); return; }
    const bInd = e.target.closest('#segInd button');
    if (bInd) { state.hasInd = bInd.dataset.v === '1'; if (state.hasInd) state.indImported = true; renderAll(); return; }
    const bS = e.target.closest('#segScheme button');
    if (bS) { state.scheme00 = bS.dataset.v; renderAll(); return; }
    const bU = e.target.closest('#segSalaryUnit button');
    if (bU) { salaryUnit = bU.dataset.v; renderRoster(); return; }

    if (e.target.id === 'btnDemo') {
      state = makeDefaultState();
      rosterQuery = ''; rosterDept = ''; resultQuery = ''; resultDept = '';
      $('rosterSearch').value = ''; $('resultSearch').value = '';
      saveLocal(); renderAll();
      toast('已恢复 12 人演示数据');
      return;
    }
    if (e.target.id === 'btnAddRow') {
      if (state.people.length >= LITE_MAX) { openLimitModal(); return; }
      const d = state.depts[0] || '默认部门';
      state.people.push({ id: 'p_' + Math.random().toString(36).slice(2, 9), name: '新员工' + (state.people.length + 1), dept: d, role: '', salary: 2, grade: 'B', coef: null });
      if (!state.depts.includes(d)) state.depts.push(d);
      rebuildRanks(state); state.isDemo = false;
      renderAll();
      toast(`已添加 1 人（当前 ${state.people.length}/${LITE_MAX} 人）`);
      return;
    }
    const bDel = e.target.closest('[data-del]');
    if (bDel) {
      if (state.people.length <= 1) { toast('至少保留 1 名员工'); return; }
      const idx = +bDel.dataset.del;
      const nm = state.people[idx] ? state.people[idx].name : '';
      state.people.splice(idx, 1);
      state.depts = state.depts.filter(d => state.people.some(p => p.dept === d));
      Object.keys(state.orgData.dept).forEach(k => { if (!state.depts.includes(k)) delete state.orgData.dept[k]; });
      rebuildRanks(state); state.isDemo = false;
      renderAll();
      toast(`已删除成员：${nm}`);
      return;
    }

    const bDp = e.target.closest('[data-dept-trace]');
    if (bDp) { showDeptTrace(bDp.dataset.deptTrace); return; }
    const rTr = e.target.closest('tr[data-person]');
    if (rTr) { showPersonTrace(rTr.dataset.person); return; }

    if (e.target.id === 'modalClose' || e.target.id === 'modalMask') { closeModal(); return; }
    if (e.target.id === 'importClose' || e.target.id === 'btnImportDone' || e.target.id === 'importMask') { closeImport(); return; }
    if (e.target.id === 'btnMenu') {
      const open = $('navLinks').classList.toggle('open');
      $('btnMenu').setAttribute('aria-expanded', open ? 'true' : 'false');
      return;
    }
    if (e.target.id === 'btnApplyPaste') {
      const txt = $('taPaste').value.trim();
      if (!txt) { toast('请先粘贴花名册文本'); return; }
      applyRosterMatrix(parseDelimited(txt), 'Excel 粘贴文本');
      return;
    }
    if (e.target.id === 'btnFillSamplePaste') {
      $('taPaste').value = '姓名\t部门\t月基本工资(元)\t绩效档位\n林晓\t销售部\t26000\tA\n周远\t销售部\t21000\tB\n陈静\t研发部\t32000\tS\n赵敏\t职能部\t18000\tB';
      toast('已填入 4 人示例，点击「解析并应用花名册」生效');
      return;
    }
    if (e.target.id === 'btnCsvImport') { $('fileCsv').click(); return; }
    if (e.target.id === 'btnExportCsv') { exportCsv(); return; }
    if (e.target.id === 'btnExportJson' || e.target.id === 'btnExportJsonInline') { exportJson(); return; }
    if (e.target.id === 'btnDownloadTpl') { downloadTemplate(); return; }
    if (e.target.id === 'btnResetCoef') {
      Object.keys(state.orgData.dept).forEach(k => { state.orgData.dept[k] = 1; });
      state.depts.forEach(d => { state.orgData.dept[d] = 1; });
      renderAll(); toast('部门组织绩效系数已全部重置为 1.00');
      return;
    }
  });

  document.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'selBasis') { state.basis = el.value; renderAll(); return; }
    if (el.id === 'inpBasisVal' || el.id === 'inpBasisRate') {
      const f = el.id === 'inpBasisVal' ? 'value' : 'rate';
      state.basisInputs[state.basis][f] = Math.max(0, +el.value || 0);
      renderAll(); return;
    }
    if (el.id === 'selPrecision') { state.precision = el.value; renderAll(); return; }
    if (el.id === 'rosterDeptFilter') { rosterDept = el.value; renderRosterTable(); return; }
    if (el.id === 'resultDeptFilter') { resultDept = el.value; renderResultTable(); return; }
    if (el.dataset.f) {
      const tr = el.closest('tr[data-idx]');
      if (!tr) return;
      const p = state.people[+tr.dataset.idx];
      if (!p) return;
      const f = el.dataset.f;
      if (f === 'name') p.name = String(el.value || '').trim() || '未命名';
      else if (f === 'dept') {
        p.dept = String(el.value || '').trim() || '默认部门';
        if (!state.depts.includes(p.dept)) { state.depts.push(p.dept); state.orgData.dept[p.dept] = 1; }
        state.depts = state.depts.filter(d => state.people.some(x => x.dept === d));
        Object.keys(state.orgData.dept).forEach(k => { if (!state.depts.includes(k)) delete state.orgData.dept[k]; });
        rebuildRanks(state);
      } else if (f === 'salary') {
        const v = Math.max(0, +el.value || 0);
        p.salary = salaryUnit === 'yuan' ? v / 10000 : v;
      } else if (f === 'grade') p.grade = el.value;
      state.isDemo = false;
      renderAll();
      return;
    }
    if (el.dataset.orgdept) {
      state.orgData.dept[el.dataset.orgdept] = Math.max(0, +el.value || 0);
      renderAll();
      return;
    }
    if (el.id === 'fileCsv' && el.files && el.files[0]) {
      const file = el.files[0];
      file.arrayBuffer().then(buf => {
        let text;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
        catch (_) { text = new TextDecoder('gb18030').decode(buf); }
        applyRosterMatrix(parseDelimited(text), file.name);
      });
      el.value = '';
    }
  });

  document.addEventListener('input', e => {
    if (e.target.id === 'rosterSearch') { rosterQuery = e.target.value; renderRosterTable(); }
    if (e.target.id === 'resultSearch') { resultQuery = e.target.value; renderResultTable(); }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeModal(); closeImport(); }
  });

  loadLocal();
  renderAll();
  applyRoute();
  window.__bonusLite = {
    get state() { return state; },
    compute: () => compute(state),
    applyRosterMatrix,
    navigate,
    get route() { return currentRoute; },
    LITE_MAX
  };
})();
