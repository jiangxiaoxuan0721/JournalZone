/* ============================================================
 * JournalZone · 期刊会议分区检索  (纯离线, 零依赖)
 * ------------------------------------------------------------
 * 数据来源 assets/js/data.js (window.JZ_DATA), 字段说明见该文件头注释。
 * 期刊: { n,z,a,i,e,c,o,p,l, mg, ca{...}, jc{...}, jq, xr{...}, cf{...}, t, ws }
 * 会议: { n, a, cf{r,f,u}, xr{z,t,u} }
 * ============================================================ */
(function () {
  'use strict';

  /* ---------------- 小工具 ---------------- */
  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    if (s === null || s === undefined) return '';
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  var store = {
    get: function (k, dft) {
      try {
        var v = localStorage.getItem(k);
        return v === null ? dft : JSON.parse(v);
      } catch (e) { return dft; }
    },
    set: function (k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 隐私模式等 */ }
    }
  };

  function fmtNum(n) {
    if (n === null || n === undefined || isNaN(n)) return '';
    return Number(n).toLocaleString('zh-CN');
  }

  function fmtIf(f) {
    if (f === null || f === undefined || isNaN(f)) return '';
    return (f >= 100 ? Math.round(f) : Math.round(f * 10) / 10).toString();
  }

  var _reCache = {};
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function hl(text) {
    var s = esc(text);
    var terms = state.terms;
    if (!terms || !terms.length) return s;
    var key = terms.join('\u0001');
    var re = _reCache[key];
    if (!re) {
      var alts = [];
      for (var i = 0; i < terms.length; i++) {
        if (terms[i]) alts.push(escRe(esc(terms[i])));
      }
      if (!alts.length) return s;
      re = _reCache[key] = new RegExp('(' + alts.join('|') + ')', 'gi');
    }
    return s.replace(re, function (m) { return '<mark>' + m + '</mark>'; });
  }

  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0;left:-999px';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast(okMsg || '已复制'); }
      catch (e) { toast('复制失败，请手动复制'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { toast(okMsg || '已复制'); },
        fallback);
    } else fallback();
  }

  /* ---------------- Toast ---------------- */
  function toast(msg) {
    var box = $('toastBox');
    if (!box) return;
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, 1900);
    setTimeout(function () { el.remove(); }, 2250);
  }

  /* ---------------- 主题 ---------------- */
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    var use = $('themeIc');
    if (use) use.setAttribute('href', t === 'dark' ? '#i-moon' : '#i-sun');
    store.set('jz_theme_v1', t);
  }
  function initTheme() {
    var saved = store.get('jz_theme_v1', null);
    if (saved !== 'dark' && saved !== 'light') {
      saved = (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches)
        ? 'light' : 'dark';
    }
    applyTheme(saved);
    var btn = $('themeBtn');
    if (btn) btn.addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(cur);
    });
  }

  /* ---------------- 数据装载 ---------------- */
  var RAW = window.JZ_DATA || null;
  var items = [];          // 统一条目 (期刊+会议)
  var stxt = [];           // 与 items 平行的搜索文本 (小写)
  var byId = {};           // id -> item
  var stats = { J: 0, C: 0, ca: 0, jc: 0, xr: 0, cf: 0, t: 0 };
  var majorList = [];      // 大类 (按条目数排序)
  var majorCount = {};
  var fieldList = [];      // CCF 领域
  var fieldCount = {};
  var dist = {
    caz: { 1: 0, 2: 0, 3: 0, 4: 0 }, xrz: { 1: 0, 2: 0, 3: 0, 4: 0 },
    jq: { 1: 0, 2: 0, 3: 0, 4: 0 }, ccf: { A: 0, B: 0, C: 0 },
    wos: { SCIE: 0, SSCI: 0, AHCI: 0, ESCI: 0 },
    casTop: 0, xrTop: 0, warn: 0, oa: 0
  };

  function slug(s) {
    return String(s || '').toUpperCase().replace(/[^0-9A-Z\u4e00-\u9fff]/g, '');
  }

  function derive(it) {
    // 稳定 id (重建数据也不失效)
    it.id = (it.kind === 'J' ? 'j:' : 'c:') + slug(it.n);
    // JCR 最佳分区
    if (it.jc && it.jc.c && it.jc.c.length) {
      var mq = null;
      for (var k = 0; k < it.jc.c.length; k++) {
        var q = it.jc.c[k][1];
        if (q && (mq === null || q < mq)) mq = q;
      }
      it.jq = mq;
    }
    // 综合影响力评分 (默认排序)
    var sc = 0;
    if (it.ca && it.ca.z) sc += (5 - it.ca.z) * 100 + (it.ca.t ? 60 : 0);
    if (it.jc && it.jc.f) sc += Math.min(it.jc.f, 100);
    if (it.cf) sc += ({ 'A': 30, 'B': 20, 'C': 10 }[it.cf.r] || 0);
    if (it.xr && it.xr.z) sc += (5 - it.xr.z) * 20 + (it.xr.t ? 12 : 0);
    if (it.t) sc += ({ 'T1': 25, 'T2': 15, 'T3': 8 }[it.t] || 0);
    it._sc = sc;
    it._cz = (it.ca && it.ca.z) || 9;
    it._xz = (it.xr && it.xr.z) || 9;
    it._if = (it.jc && it.jc.f) || -1;
    it._nm = String(it.n || '').toLowerCase();
    // 搜索文本
    var parts = [it.n, it.z, it.a, it.i, it.e, it.c, it.p, it.mg, it.t];
    if (it.cf) parts.push(it.cf.f, it.cf.r === 'A' ? 'ccf a类' : it.cf.r === 'B' ? 'ccf b类' : it.cf.r === 'C' ? 'ccf c类' : '');
    if (it.ca) parts.push(it.ca.m, it.ca.w);
    if (it.xr) { parts.push(it.xr.m, it.xr.me, it.xr.db); }
    if (it.kind === 'J') {
      if (it.ca && it.ca.s) for (var i = 0; i < it.ca.s.length; i++) parts.push(it.ca.s[i][0], it.ca.s[i][1]);
      if (it.jc && it.jc.c) for (var j = 0; j < it.jc.c.length; j++) parts.push(it.jc.c[j][0]);
    } else {
      parts.push('会议 conference');
    }
    stxt.push((' ' + parts.filter(Boolean).join(' ') + ' ').toLowerCase());
  }

  function ingest() {
    if (!RAW || !RAW.journals) return false;
    var js = RAW.journals, cs = RAW.conferences || [];
    var i;
    for (i = 0; i < js.length; i++) {
      var r = js[i];
      r.kind = 'J';
      items.push(r);
      stats.J++;
      if (r.ca) stats.ca++;
      if (r.jc) stats.jc++;
      if (r.xr) stats.xr++;
      if (r.cf) stats.cf++;
      if (r.t) stats.t++;
      if (r.mg) majorCount[r.mg] = (majorCount[r.mg] || 0) + 1;
    }
    for (i = 0; i < cs.length; i++) {
      var c = cs[i];
      c.kind = 'C';
      c.mg = null;
      items.push(c);
      stats.C++;
      if (c.cf) { stats.cf++; if (c.cf.f) fieldCount[c.cf.f] = (fieldCount[c.cf.f] || 0) + 1; }
      if (c.xr) stats.xr++;
    }
    // 期刊的 CCF 领域也计入领域下拉
    for (i = 0; i < js.length; i++) {
      if (js[i].cf && js[i].cf.f) fieldCount[js[i].cf.f] = (fieldCount[js[i].cf.f] || 0) + 1;
    }
    for (i = 0; i < items.length; i++) { items[i]._ix = i; derive(items[i]); }
    majorList = Object.keys(majorCount).sort(function (a, b) { return majorCount[b] - majorCount[a]; });
    fieldList = Object.keys(fieldCount).sort(function (a, b) { return fieldCount[b] - fieldCount[a]; });
    for (i = 0; i < items.length; i++) {
      var o0 = items[i];
      if (byId[o0.id]) o0.id = o0.id + '~' + i;
      byId[o0.id] = o0;
    }
    for (i = 0; i < items.length; i++) {
      var o = items[i];
      if (o.kind === 'J') {
        if (o.ca && o.ca.z) dist.caz[o.ca.z]++;
        if (o.xr && o.xr.z) dist.xrz[o.xr.z]++;
        if (o.jq) dist.jq[o.jq]++;
        if (o.ca && o.ca.t) dist.casTop++;
        if (o.xr && o.xr.t) dist.xrTop++;
        if (o.ca && o.ca.wn) dist.warn++;
        if (o.ca && o.ca.oa) dist.oa++;
        if (o.ws) for (var w in dist.wos) if (o.ws.indexOf(w) !== -1) dist.wos[w]++;
      }
      if (o.cf && o.cf.r && dist.ccf[o.cf.r] !== undefined) dist.ccf[o.cf.r]++;
    }
    return items.length > 0;
  }

  /* ---------------- 收藏 / 对比 状态 ---------------- */
  var favs = store.get('jz_fav_v1', []);
  var favSet = {};
  favs.forEach(function (id) { favSet[id] = true; });
  var cmpList = store.get('jz_cmp_v1', []);

  function saveFavs() { store.set('jz_fav_v1', favs.filter(function (id) { return favSet[id]; })); }
  function saveCmp() { store.set('jz_cmp_v1', cmpList); }

  /* ---------------- 筛选状态 ---------------- */
  var F = {
    kind: 'all',
    src: {},            // {ca:bool, jc:bool, xr:bool, cf:bool, t:bool}
    srcN: 0,
    caz: {}, cazN: 0, casTop: false, warn: false,
    xrz: {}, xrzN: 0, xrTop: false,
    jq: {}, jqN: 0, ifMin: null, ifMax: null,
    ccfr: {}, ccfrN: 0, ccfField: '',
    wos: {}, wosN: 0,
    oa: 'any',
    major: '',
    favOnly: false
  };
  var state = {
    q: '',
    sort: 'smart',
    listMode: false,
    results: [],
    rendered: 0,
    lastMs: 0,
    terms: []
  };
  var PAGE = 60;

  function resetFilters() {
    F.kind = 'all';
    F.src = {}; F.srcN = 0;
    F.caz = {}; F.cazN = 0; F.casTop = false; F.warn = false;
    F.xrz = {}; F.xrzN = 0; F.xrTop = false;
    F.jq = {}; F.jqN = 0; F.ifMin = null; F.ifMax = null;
    F.ccfr = {}; F.ccfrN = 0; F.ccfField = '';
    F.wos = {}; F.wosN = 0;
    F.oa = 'any'; F.major = ''; F.favOnly = false;
  }

  function matches(it) {
    if (F.kind !== 'all' && it.kind !== F.kind) return false;
    if (F.srcN) {
      var ok = false;
      if (F.src.ca && it.ca) ok = true;
      else if (F.src.jc && it.jc) ok = true;
      else if (F.src.xr && it.xr) ok = true;
      else if (F.src.cf && it.cf) ok = true;
      else if (F.src.t && it.t) ok = true;
      if (!ok) return false;
    }
    if (F.cazN) { if (!(it.ca && it.ca.z && F.caz[it.ca.z])) return false; }
    if (F.casTop) { if (!(it.ca && it.ca.t)) return false; }
    if (F.warn) { if (!(it.ca && it.ca.wn)) return false; }
    if (F.xrzN) { if (!(it.xr && it.xr.z && F.xrz[it.xr.z])) return false; }
    if (F.xrTop) { if (!(it.xr && it.xr.t)) return false; }
    if (F.jqN) { if (!(it.jq && F.jq[it.jq])) return false; }
    if (F.ifMin !== null || F.ifMax !== null) {
      if (!(it.jc && typeof it.jc.f === 'number')) return false;
      if (F.ifMin !== null && it.jc.f < F.ifMin) return false;
      if (F.ifMax !== null && it.jc.f > F.ifMax) return false;
    }
    if (F.ccfrN) { if (!(it.cf && F.ccfr[it.cf.r])) return false; }
    if (F.ccfField) { if (!(it.cf && it.cf.f === F.ccfField)) return false; }
    if (F.wosN) {
      if (!it.ws) return false;
      for (var w in F.wos) if (F.wos[w] && it.ws.indexOf(w) === -1) return false;
    }
    if (F.oa === 'oa') { if (!(it.ca && it.ca.oa)) return false; }
    else if (F.oa === 'noa') { if (!(it.ca && !it.ca.oa)) return false; }
    if (F.major) { if (it.mg !== F.major) return false; }
    if (F.favOnly) { if (!favSet[it.id]) return false; }
    return true;
  }

  var rel = new Float64Array(1);   // 相关度缓存, 与 items 对齐

  function computeResults() {
    var t0 = performance.now();
    var out = [];
    var terms = state.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var i, it, k, s, ok;
    if (rel.length < items.length) rel = new Float64Array(items.length + 1024);
    for (i = 0; i < items.length; i++) {
      it = items[i];
      if (terms.length) {
        s = stxt[i];
        ok = true;
        for (k = 0; k < terms.length; k++) {
          if (s.indexOf(terms[k]) === -1) { ok = false; break; }
        }
        if (!ok) continue;
      }
      if (!matches(it)) continue;
      if (terms.length) rel[i] = relevance(it, terms);
      out.push(it);
    }
    state.terms = terms;
    sortResults(out, terms.length > 0);
    state.results = out;
    state.lastMs = performance.now() - t0;
  }

  function relevance(it, terms) {
    var sc = 0, t, nm, i;
    nm = it._nm;
    for (i = 0; i < terms.length; i++) {
      t = terms[i];
      if (nm === t) sc += 260;
      else if (nm.indexOf(t) === 0) sc += 160;
      else if (nm.indexOf(t) !== -1) sc += 90;
      else if (it.a && it.a.toLowerCase() === t) sc += 200;
      else if (it.z && it.z.indexOf(t) !== -1) sc += 80;
      else sc += 30;
    }
    sc += Math.min(it._sc / 50, 8);
    return sc;
  }

  function sortResults(arr, byRel) {
    var mode = state.sort;
    if (byRel && mode === 'smart') {
      arr.sort(function (a, b) { return rel[b._ix] - rel[a._ix]; });
      return;
    }
    switch (mode) {
      case 'cas':
        arr.sort(function (a, b) { return (a._cz - b._cz) || (b._if - a._if) || (a._sc - b._sc) * -1 || cmpName(a, b); });
        break;
      case 'xr':
        arr.sort(function (a, b) { return (a._xz - b._xz) || (b._if - a._if) || cmpName(a, b); });
        break;
      case 'if':
        arr.sort(function (a, b) { return (b._if - a._if) || cmpName(a, b); });
        break;
      case 'name':
        arr.sort(cmpName);
        break;
      default:
        arr.sort(function (a, b) { return (b._sc - a._sc) || cmpName(a, b); });
    }
  }
  function cmpName(a, b) { return a._nm < b._nm ? -1 : a._nm > b._nm ? 1 : 0; }

  /* ---------------- 渲染 ---------------- */
  function zoneCls(z) { return 'z' + (z >= 1 && z <= 4 ? z : 4); }
  function zoneBdg(prefix, z, extra) {
    return '<span class="bdg ' + zoneCls(z) + '">' + esc(prefix) + esc(z) + '区' + (extra || '') + '</span>';
  }

  function badges(it) {
    var b = [];
    if (it.ca && it.ca.z) {
      b.push('<span class="bdg ' + zoneCls(it.ca.z) + '" title="中科院分区 ' + esc(it.ca.r ? '排名 ' + it.ca.r : '') + '">中科院' +
        esc(it.ca.z) + '区' + (it.ca.t ? ' <svg class="ic"><use href="#i-star"/></svg>Top' : '') + '</span>');
    }
    if (it.jc && typeof it.jc.f === 'number') {
      b.push('<span class="bdg ifb" title="JCR 2025 影响因子">IF ' + esc(fmtIf(it.jc.f)) + '</span>');
    }
    if (it.jq) b.push('<span class="bdg ' + zoneCls(it.jq) + '">JCR Q' + esc(it.jq) + '</span>');
    if (it.xr && it.xr.z) b.push(zoneBdg('新锐', it.xr.z, it.xr.t ? ' ★' : ''));
    if (it.cf) {
      var rc = it.cf.r === 'A' ? 'ca' : it.cf.r === 'B' ? 'cb' : 'cc';
      b.push('<span class="bdg ' + rc + '">CCF ' + esc(it.cf.r) + '</span>');
    }
    if (it.t) b.push('<span class="bdg tbd">' + esc(it.t) + '</span>');
    if (it.ca && it.ca.wn) b.push('<span class="bdg warn"><svg class="ic"><use href="#i-alert"/></svg>预警</span>');
    return b.join('');
  }

  function catsLine(it) {
    var arr = [];
    if (it.kind === 'C') {
      if (it.cf && it.cf.f) arr.push(esc(it.cf.f));
      if (it.xr && it.xr.s && it.xr.s[0] && it.xr.s[0][1]) arr.push(esc(it.xr.s[0][1]));
      return arr.join('<span class="sep">·</span>');
    }
    if (it.mg) arr.push(esc(it.mg));
    if (it.jc && it.jc.c && it.jc.c[0]) arr.push(esc(it.jc.c[0][0]));
    return arr.join('<span class="sep">·</span>');
  }

  function footLine(it) {
    var arr = [];
    if (it.kind === 'C') {
      if (it.xr && it.xr.u) arr.push('<span class="cf-site">官网已收录</span>');
      if (it.cf && it.cf.u) arr.push('<span>DBLP 收录</span>');
      return arr.join('<span class="sep">·</span>');
    }
    if (it.p) arr.push(esc(it.p));
    if (it.ws) arr.push(esc(it.ws));
    if (it.ca && it.ca.oa) arr.push('OA');
    if (it.ca && it.ca.rv) arr.push('Review');
    return arr.join('<span class="sep">·</span>');
  }

  function cardHTML(it) {
    var sub = [];
    if (it.kind === 'C' && it.a) sub.push(hl(it.a));
    if (it.z) sub.push(hl(it.z));
    if (it.i) sub.push('ISSN ' + esc(it.i));
    if (!it.i && it.e) sub.push('eISSN ' + esc(it.e));
    if (it.c) sub.push('CN ' + esc(it.c));
    var favOn = favSet[it.id] ? ' fav-on' : '';
    var cmpOn = cmpList.indexOf(it.id) !== -1 ? ' cmp-on' : '';
    return '<article class="card" data-id="' + esc(it.id) + '" role="listitem">' +
      '<div class="c-top">' +
        '<h3 class="c-name">' + hl(it.n) + '</h3>' +
        (it.kind === 'C' ? '<span class="c-kind">会议</span>' : '') +
        '<div class="c-acts">' +
          '<button class="ic-btn' + favOn + '" data-act="fav" title="收藏"><svg class="ic"><use href="#i-star"/></svg></button>' +
          '<button class="ic-btn' + cmpOn + '" data-act="cmp" title="加入对比"><svg class="ic"><use href="#i-cmp"/></svg></button>' +
        '</div>' +
      '</div>' +
      (sub.length ? '<div class="c-sub">' + sub.join('<span class="sep">·</span>') + '</div>' : '') +
      '<div class="c-badges">' + badges(it) + '</div>' +
      (catsLine(it) ? '<div class="c-cats">' + catsLine(it) + '</div>' : '') +
      '<div class="c-foot">' + footLine(it) + '</div>' +
      '</article>';
  }

  var gridEl, sentinelEl, emptyEl;

  function renderReset() {
    state.rendered = 0;
    gridEl.innerHTML = '';
    renderMore();
    var n = state.results.length;
    emptyEl.hidden = n !== 0;
    gridEl.style.display = n === 0 ? 'none' : '';
    if (n === 0) {
      var p = emptyEl.querySelector('p');
      if (p) p.textContent = F.favOnly
        ? '收藏夹还是空的——点击卡片右上角的星标即可收藏'
        : '试试更短的关键词，或放宽筛选条件';
    }
  }

  function renderMore() {
    var res = state.results;
    if (state.rendered >= res.length) return;
    var end = Math.min(state.rendered + PAGE, res.length);
    var frag = document.createDocumentFragment();
    var tmp = document.createElement('div');
    for (var i = state.rendered; i < end; i++) {
      tmp.innerHTML = cardHTML(res[i]);
      while (tmp.firstChild) frag.appendChild(tmp.firstChild);
    }
    gridEl.appendChild(frag);
    state.rendered = end;
  }

  function setupInfinite() {
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (ents) {
        for (var i = 0; i < ents.length; i++) {
          if (ents[i].isIntersecting) renderMore();
        }
      }, { rootMargin: '900px' });
      io.observe(sentinelEl);
    } else {
      window.addEventListener('scroll', debounce(function () {
        if (sentinelEl.getBoundingClientRect().top < window.innerHeight + 900) renderMore();
      }, 120));
    }
  }

  function updateResultInfo() {
    var n = state.results.length;
    $('resultInfo').innerHTML = '共 <b>' + fmtNum(n) + '</b> 条结果' +
      ' <span class="ms">(' + state.lastMs.toFixed(0) + ' ms)</span>';
  }

  /* ---------------- 活动条件 chips ---------------- */
  var chipFns = [];

  function activeChipsHTML() {
    var chips = [];
    chipFns = [];
    function add(label, fn) {
      chips.push('<span class="achip">' + esc(label) +
        '<button data-achip="' + chips.length + '" title="移除"><svg class="ic"><use href="#i-x"/></svg></button></span>');
      chipFns[chips.length - 1] = fn;
    }
    if (F.kind === 'J') add('类型: 期刊', function () { F.kind = 'all'; });
    if (F.kind === 'C') add('类型: 会议', function () { F.kind = 'all'; });
    Object.keys(F.src).forEach(function (k) {
      if (F.src[k]) {
        var names = { ca: '中科院', jc: 'JCR', xr: '新锐', cf: 'CCF', t: 'T分级' };
        add('含' + names[k], function () { F.src[k] = false; countSrc(); });
      }
    });
    Object.keys(F.caz).forEach(function (k) {
      if (F.caz[k]) add('中科院 ' + k + '区', function () { F.caz[k] = false; countObj(F.caz, 'cazN'); });
    });
    if (F.casTop) add('中科院 Top', function () { F.casTop = false; });
    if (F.warn) add('预警期刊', function () { F.warn = false; });
    Object.keys(F.xrz).forEach(function (k) {
      if (F.xrz[k]) add('新锐 ' + k + '区', function () { F.xrz[k] = false; countObj(F.xrz, 'xrzN'); });
    });
    if (F.xrTop) add('新锐 Top', function () { F.xrTop = false; });
    Object.keys(F.jq).forEach(function (k) {
      if (F.jq[k]) add('JCR Q' + k, function () { F.jq[k] = false; countObj(F.jq, 'jqN'); });
    });
    if (F.ifMin !== null) add('IF ≥ ' + F.ifMin, function () { F.ifMin = null; });
    if (F.ifMax !== null) add('IF ≤ ' + F.ifMax, function () { F.ifMax = null; });
    Object.keys(F.ccfr).forEach(function (k) {
      if (F.ccfr[k]) add('CCF ' + k + '类', function () { F.ccfr[k] = false; countObj(F.ccfr, 'ccfrN'); });
    });
    if (F.ccfField) add('领域: ' + F.ccfField, function () { F.ccfField = ''; });
    Object.keys(F.wos).forEach(function (k) {
      if (F.wos[k]) add(k, function () { F.wos[k] = false; countObj(F.wos, 'wosN'); });
    });
    if (F.oa !== 'any') add(F.oa === 'oa' ? 'OA 期刊' : '非 OA', function () { F.oa = 'any'; });
    if (F.major) add('大类: ' + F.major, function () { F.major = ''; });
    if (F.favOnly) add('只看收藏', function () { F.favOnly = false; });
    if (state.q.trim()) add('搜索: ' + state.q.trim(), function () { state.q = ''; });
    return chips.join('');
  }

  function renderActiveChips() {
    $('activeChips').innerHTML = activeChipsHTML();
  }

  /* ---------------- 刷新 & 基础设置器 ---------------- */
  function refresh(scrollTop) {
    syncAllChips();
    computeResults();
    renderReset();
    updateResultInfo();
    renderActiveChips();
    renderTray();
    if (scrollTop && window.scrollY > 320) {
      window.scrollTo({ top: 300, behavior: 'smooth' });
    }
  }

  function countSrc() {
    F.srcN = 0;
    for (var k in F.src) if (F.src[k]) F.srcN++;
  }

  function countObj(obj, cntKey) {
    var n = 0;
    for (var k in obj) if (obj[k]) n++;
    F[cntKey] = n;
  }

  function setKind(v, skip) {
    F.kind = v;
    if (!skip) refresh(true);
  }

  function toggleSrc(key, val, skip) {
    F.src[key] = val === undefined ? !F.src[key] : val;
    countSrc();
    if (!skip) refresh(true);
  }

  function toggleSet(obj, cntKey, key, val, skip) {
    obj[key] = val === undefined ? !obj[key] : val;
    countObj(obj, cntKey);
    if (!skip) refresh(true);
  }

  function setOa(v, skip) {
    F.oa = v;
    if (!skip) refresh(true);
  }

  function toggleFavOnly() {
    F.favOnly = !F.favOnly;
    refresh(true);
  }

  function syncAllChips() {
    var i;
    var kc = $('kindChips').children;
    for (i = 0; i < kc.length; i++) kc[i].classList.toggle('on', kc[i].getAttribute('data-kind') === F.kind);
    var ins = $('srcChecks').querySelectorAll('input[data-src]');
    for (i = 0; i < ins.length; i++) ins[i].checked = !!F.src[ins[i].getAttribute('data-src')];
    var groups = [['cazChips', 'data-caz', F.caz], ['xrzChips', 'data-xrz', F.xrz],
      ['jqChips', 'data-jq', F.jq], ['ccfrChips', 'data-ccfr', F.ccfr], ['wosChips', 'data-wos', F.wos]];
    for (var g = 0; g < groups.length; g++) {
      var btns = $(groups[g][0]).querySelectorAll('[' + groups[g][1] + ']');
      for (i = 0; i < btns.length; i++) btns[i].classList.toggle('on', !!groups[g][2][btns[i].getAttribute(groups[g][1])]);
    }
    $('casTopChk').checked = F.casTop;
    $('warnChk').checked = F.warn;
    $('xrTopChk').checked = F.xrTop;
    var oc = $('oaChips').children;
    for (i = 0; i < oc.length; i++) oc[i].classList.toggle('on', oc[i].getAttribute('data-oa') === F.oa);
    if ($('ccfFieldSel').value !== F.ccfField) $('ccfFieldSel').value = F.ccfField;
    if ($('majorSel').value !== F.major) $('majorSel').value = F.major;
    var im = $('ifMin'), ix = $('ifMax');
    if (document.activeElement !== im) {
      var vm = F.ifMin === null ? '' : String(F.ifMin);
      if (im.value !== vm) im.value = vm;
    }
    if (document.activeElement !== ix) {
      var vx = F.ifMax === null ? '' : String(F.ifMax);
      if (ix.value !== vx) ix.value = vx;
    }
    var qi = $('qInput');
    if (document.activeElement !== qi && qi.value !== state.q) qi.value = state.q;
    $('qClear').hidden = !state.q;
    $('favBtn').classList.toggle('on', F.favOnly);
  }

  /* ---------------- 侧栏/工具条事件绑定 ---------------- */
  function bindFilters() {
    $('kindChips').addEventListener('click', function (e) {
      var b = e.target.closest('[data-kind]');
      if (b) setKind(b.getAttribute('data-kind'));
    });
    $('srcChecks').addEventListener('change', function (e) {
      var t = e.target;
      if (t.matches('input[data-src]')) toggleSrc(t.getAttribute('data-src'), t.checked);
    });
    var chipMap = {
      cazChips: ['caz', 'cazN', 'data-caz'], xrzChips: ['xrz', 'xrzN', 'data-xrz'],
      jqChips: ['jq', 'jqN', 'data-jq'], ccfrChips: ['ccfr', 'ccfrN', 'data-ccfr'],
      wosChips: ['wos', 'wosN', 'data-wos']
    };
    Object.keys(chipMap).forEach(function (id) {
      var m = chipMap[id];
      $(id).addEventListener('click', function (e) {
        var b = e.target.closest('[' + m[2] + ']');
        if (!b) return;
        var key = b.getAttribute(m[2]);
        toggleSet(F[m[0]], m[1], key);
      });
    });
    $('casTopChk').addEventListener('change', function (e) { F.casTop = e.target.checked; refresh(true); });
    $('warnChk').addEventListener('change', function (e) { F.warn = e.target.checked; refresh(true); });
    $('xrTopChk').addEventListener('change', function (e) { F.xrTop = e.target.checked; refresh(true); });
    $('ifMin').addEventListener('change', function (e) {
      var v = parseFloat(e.target.value);
      F.ifMin = isNaN(v) ? null : v; refresh(true);
    });
    $('ifMax').addEventListener('change', function (e) {
      var v = parseFloat(e.target.value);
      F.ifMax = isNaN(v) ? null : v; refresh(true);
    });
    $('ccfFieldSel').addEventListener('change', function (e) { F.ccfField = e.target.value; refresh(true); });
    $('majorSel').addEventListener('change', function (e) { F.major = e.target.value; refresh(true); });
    $('oaChips').addEventListener('click', function (e) {
      var b = e.target.closest('[data-oa]');
      if (b) setOa(b.getAttribute('data-oa'));
    });
    $('resetBtn').addEventListener('click', function () { resetAll(); });
    $('emptyClear').addEventListener('click', function () { resetAll(); });
    $('activeChips').addEventListener('click', function (e) {
      var b = e.target.closest('[data-achip]');
      if (b && chipFns[+b.getAttribute('data-achip')]) {
        chipFns[+b.getAttribute('data-achip')]();
        refresh(false);
      }
    });
    $('favBtn').addEventListener('click', function () { toggleFavOnly(); });
    $('filterBtn').addEventListener('click', function () {
      $('sidebar').classList.toggle('open');
    });
    document.addEventListener('click', function (e) {
      var sb = $('sidebar');
      if (sb.classList.contains('open') && !sb.contains(e.target) && !e.target.closest('#filterBtn')) {
        sb.classList.remove('open');
      }
    });
  }

  function resetAll() {
    resetFilters();
    state.q = '';
    refresh(true);
    toast('已清除全部条件');
  }

  /* ---------------- 搜索框 & 历史记录 ---------------- */
  var recents = store.get('jz_recent_v1', []);

  function addRecent(q) {
    q = q.trim();
    if (q.length < 2) return;
    var i = recents.indexOf(q);
    if (i !== -1) recents.splice(i, 1);
    recents.unshift(q);
    if (recents.length > 8) recents.length = 8;
    store.set('jz_recent_v1', recents);
  }

  function renderRecents() {
    var box = $('recentList');
    if (!recents.length) { box.hidden = true; return; }
    var html = '<div class="r-head">最近搜索<button class="r-clear" type="button">清空</button></div>';
    for (var i = 0; i < recents.length; i++) {
      html += '<button class="r-item" data-q="' + esc(recents[i]) + '">' +
        '<svg class="ic"><use href="#i-search"/></svg><span>' + esc(recents[i]) + '</span></button>';
    }
    box.innerHTML = html;
    box.hidden = false;
  }

  function bindSearch() {
    var input = $('qInput');
    var doSearch = debounce(function () {
      var v = input.value;
      if (v === state.q) return;
      state.q = v;
      $('qClear').hidden = !v;
      refresh(false);
    }, 130);
    input.addEventListener('input', doSearch);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        addRecent(input.value);
        $('recentList').hidden = true;
        if (state.results.length) openDetail(state.results[0].id);
      } else if (e.key === 'Escape') {
        input.blur();
        $('recentList').hidden = true;
      }
    });
    input.addEventListener('focus', function () {
      if (!input.value) renderRecents();
    });
    input.addEventListener('blur', function () {
      setTimeout(function () { $('recentList').hidden = true; }, 180);
    });
    $('recentList').addEventListener('mousedown', function (e) {
      var b = e.target.closest('[data-q]');
      if (b) {
        input.value = b.getAttribute('data-q');
        state.q = input.value;
        $('qClear').hidden = false;
        refresh(true);
      }
    });
    $('recentList').addEventListener('click', function (e) {
      if (e.target.closest('.r-clear')) {
        recents = [];
        store.set('jz_recent_v1', recents);
        $('recentList').hidden = true;
      }
    });
    $('qClear').addEventListener('click', function () {
      input.value = ''; state.q = ''; $('qClear').hidden = true;
      input.focus(); refresh(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
        e.preventDefault();
        input.focus();
        input.select();
      }
    });
  }

  function bindToolbar() {
    $('sortSel').addEventListener('change', function (e) {
      state.sort = e.target.value;
      refresh(false);
    });
    $('densityBtn').addEventListener('click', function () {
      state.listMode = !state.listMode;
      $('grid').classList.toggle('list-mode', state.listMode);
      $('densityIc').setAttribute('href', state.listMode ? '#i-grid' : '#i-rows');
    });
    $('exportBtn').addEventListener('click', exportCSV);
    $('luckyBtn').addEventListener('click', function () {
      if (!luckyPool.length) return;
      var it = luckyPool[Math.floor(Math.random() * luckyPool.length)];
      openDetail(it.id);
    });
  }

  function renderStats() {
    var row = $('statRow');
    var arr = [
      [stats.J + stats.C, '收录总量'],
      [stats.J, '期刊'],
      [stats.C, '会议'],
      [stats.ca, '中科院分区'],
      [stats.jc, 'JCR 收录'],
      [stats.xr, '新锐分区'],
      [stats.cf, 'CCF 推荐'],
      [stats.t, 'T1–T3']
    ];
    var html = '';
    for (var i = 0; i < arr.length; i++) {
      html += '<div class="stat"><b data-target="' + arr[i][0] + '">0</b><span>' + arr[i][1] + '</span></div>';
    }
    row.innerHTML = html;
    var els = row.querySelectorAll('b');
    var t0 = performance.now();
    (function tick() {
      var p = Math.min((performance.now() - t0) / 900, 1);
      var ease = 1 - Math.pow(1 - p, 3);
      for (var i = 0; i < els.length; i++) {
        var target = +els[i].getAttribute('data-target');
        els[i].textContent = fmtNum(Math.round(target * ease));
      }
      if (p < 1) requestAnimationFrame(tick);
    })();
  }

  /* ---------------- 详情弹窗 ---------------- */
  var lastFocus = null;

  function openDetail(id) {
    var it = byId[id];
    if (!it) return;
    lastFocus = document.activeElement;
    var overlay = $('overlay');
    overlay.innerHTML = detailHTML(it);
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    overlay.querySelector('.m-close').addEventListener('click', closeOverlay);
    bindModal(it);
  }

  function closeOverlay() {
    $('overlay').hidden = true;
    $('overlay').innerHTML = '';
    document.body.style.overflow = '';
    document.removeEventListener('keydown', modalKeyHandler);
    if (location.hash && location.hash.indexOf('open=') !== -1) {
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    }
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function mxCell(label, value, sub) {
    if (!value) return '';
    return '<div class="mx"><div class="mx-l">' + esc(label) + '</div>' +
      '<div class="mx-v">' + value + '</div>' +
      (sub ? '<div class="mx-s">' + esc(sub) + '</div>' : '') + '</div>';
  }

  function rankBar(rk) {
    if (!rk) return '<span class="rk-t">—</span>';
    var m = /^(\d+)\s*\/\s*(\d+)$/.exec(rk);
    if (!m) return '<span class="rk-t">' + esc(rk) + '</span>';
    var pct = Math.max(1, Math.round((1 - (+m[1]) / (+m[2])) * 100));
    return '<div class="rk"><div class="rk-bar"><i style="width:' + pct + '%"></i></div>' +
      '<span class="rk-t">' + esc(m[1]) + '/' + esc(m[2]) + '</span></div>';
  }

  function zonePill(z) {
    return z ? '<span class="bdg ' + zoneCls(z) + '">' + esc(z) + ' 区</span>' : '<span class="rk-t">—</span>';
  }

  function detailHTML(it) {
    var mx = '';
    mx += mxCell('中科院分区', it.ca && it.ca.z ? esc(it.ca.z) + ' 区' : '',
      it.ca && it.ca.r ? '排名 ' + it.ca.r : '');
    mx += mxCell('JCR 影响因子', it.jc && typeof it.jc.f === 'number' ? esc(fmtIf(it.jc.f)) : '',
      it.jq ? 'Q' + it.jq : '');
    mx += mxCell('新锐分区', it.xr && it.xr.z ? esc(it.xr.z) + ' 区' : '',
      it.xr && it.xr.t ? 'Top' : '');
    mx += mxCell('CCF 推荐', it.cf ? esc(it.cf.r) + ' 类' : '',
      it.cf && it.cf.f ? it.cf.f : '');
    mx += mxCell('T 分级', it.t || '');
    mx += mxCell('预警标记', it.ca && it.ca.wn ? '预警期刊' : '');

    var secs = '';
    if (it.kind === 'J' && it.ca) {
      var ca = it.ca, rows = '';
      if (ca.s && ca.s.length) {
        for (var i = 0; i < ca.s.length; i++) {
          var s = ca.s[i];
          rows += '<tr><td>' + esc(s[1] || s[0] || '') +
            (s[0] && s[1] ? '<div style="color:var(--faint);font-size:11px">' + esc(s[0]) + '</div>' : '') +
            '</td><td>' + zonePill(s[2]) + '</td><td>' + rankBar(s[3]) + '</td></tr>';
        }
        rows = '<table class="zt"><tr><th>小类</th><th>分区</th><th>排名</th></tr>' + rows + '</table>';
      }
      var kv = '';
      if (ca.m) kv += '<span><span class="k">大类</span><span class="v">' + esc(ca.m) + '</span></span>';
      if (ca.t) kv += '<span><span class="v">Top 期刊</span></span>';
      if (ca.w) kv += '<span><span class="k">收录</span><span class="v">' + esc(ca.w) + '</span></span>';
      if (ca.rv) kv += '<span><span class="v">Review</span></span>';
      if (ca.oa) kv += '<span><span class="v">OA</span></span>';
      var tags = '';
      if (ca.tg && ca.tg.length) {
        for (var j = 0; j < ca.tg.length; j++) {
          var isWarn = ca.tg[j].indexOf('预警') !== -1;
          tags += '<span class="tag' + (isWarn ? ' warn' : '') + '">' + esc(ca.tg[j]) + '</span>';
        }
        tags = '<div class="tags">' + tags + '</div>';
      }
      secs += '<div class="sec"><div class="sec-h">中科院分区 2025</div>' +
        '<div class="sec-b"><div class="kv">' + kv + '</div>' + tags + rows + '</div></div>';
    }
    if (it.kind === 'J' && it.xr) {
      var x = it.xr, xkv = '';
      if (x.m) xkv += '<span><span class="k">大类</span><span class="v">' + esc(x.m) +
        (x.me ? ' (' + esc(x.me) + ')' : '') + '</span></span>';
      if (x.m2 && (x.m2[0] || x.m2[1])) {
        xkv += '<span><span class="k">第二大类</span><span class="v">' + esc(x.m2[1] || x.m2[0]) +
          (x.m2[2] ? ' · ' + x.m2[2] + '区' : '') + (x.m2[3] ? ' · Top' : '') + '</span></span>';
      }
      if (x.db) xkv += '<span><span class="k">数据库</span><span class="v">' + esc(x.db) + '</span></span>';
      if (it.p) xkv += '<span><span class="k">出版</span><span class="v">' + esc(it.p) + '</span></span>';
      if (it.l) xkv += '<span><span class="k">语种</span><span class="v">' + esc(it.l) + '</span></span>';
      if (x.ty) xkv += '<span><span class="k">类型</span><span class="v">' + esc(x.ty) + '</span></span>';
      var xsrows = '';
      if (x.s && x.s.length) {
        for (var k2 = 0; k2 < x.s.length; k2++) {
          var s2 = x.s[k2];
          xsrows += '<tr><td>' + esc(s2[1] || s2[0] || '') +
            (s2[0] && s2[1] ? '<div style="color:var(--faint);font-size:11px">' + esc(s2[0]) + '</div>' : '') +
            '</td><td>' + zonePill(s2[2]) + '</td></tr>';
        }
        xsrows = '<table class="zt"><tr><th>小类</th><th>分区</th></tr>' + xsrows + '</table>';
      }
      var xwarn = x.wr ? '<div class="tags"><span class="tag warn">标记: ' + esc(x.wr) + '</span></div>' : '';
      secs += '<div class="sec"><div class="sec-h">新锐分区 2026</div>' +
        '<div class="sec-b"><div class="kv">' + xkv + '</div>' + xwarn + xsrows + '</div></div>';
    }
    if (it.jc) {
      var jcrows = '';
      if (it.jc.c && it.jc.c.length) {
        for (var k3 = 0; k3 < it.jc.c.length; k3++) {
          var c3 = it.jc.c[k3];
          jcrows += '<tr><td>' + esc(c3[0] || '') + '</td>' +
            '<td>' + (c3[1] ? '<span class="bdg ' + zoneCls(c3[1]) + '">Q' + esc(c3[1]) + '</span>' : '<span class="rk-t">—</span>') +
            '</td><td>' + rankBar(c3[2]) + '</td></tr>';
        }
        jcrows = '<table class="zt"><tr><th>JCR 分类</th><th>分区</th><th>排名</th></tr>' + jcrows + '</table>';
      }
      var jkv = it.jc.w ? '<span><span class="k">收录</span><span class="v">' + esc(it.jc.w) + '</span></span>' : '';
      secs += '<div class="sec"><div class="sec-h">JCR 2025' +
        (typeof it.jc.f === 'number' ? ' · IF ' + esc(fmtIf(it.jc.f)) : '') + '</div>' +
        '<div class="sec-b"><div class="kv">' + jkv + '</div>' + jcrows + '</div></div>';
    }
    if (it.cf) {
      var fkv = '<span><span class="k">级别</span><span class="v">' + esc(it.cf.r) + ' 类</span></span>';
      if (it.cf.f) fkv += '<span><span class="k">领域</span><span class="v">' + esc(it.cf.f) + '</span></span>';
      fkv += '<span><span class="k">类型</span><span class="v">' +
        (it.kind === 'J' ? '国际学术刊物' : '国际学术会议') + '</span></span>';
      var flink = it.cf.u ? '<a class="tag" href="' + esc(it.cf.u) + '" target="_blank" rel="noopener">DBLP 主页</a>' : '';
      secs += '<div class="sec"><div class="sec-h">CCF 推荐 2026</div>' +
        '<div class="sec-b"><div class="kv">' + fkv + '</div><div class="tags">' + flink + '</div></div></div>';
    }
    if (it.t || it.o) {
      var tkv = '';
      if (it.t) tkv += '<span><span class="k">分级</span><span class="v">' + esc(it.t) + '</span></span>';
      if (it.o) tkv += '<span><span class="k">主办单位</span><span class="v">' + esc(it.o) + '</span></span>';
      secs += '<div class="sec"><div class="sec-h">CCF 计算领域高质量期刊分级 2025</div>' +
        '<div class="sec-b"><div class="kv">' + tkv + '</div></div></div>';
    }
    if (it.kind === 'C' && it.xr && it.xr.u) {
      secs += '<div class="sec"><div class="sec-h">新锐会议 2026</div>' +
        '<div class="sec-b"><div class="kv"><span><span class="k">分区</span><span class="v">' +
        (it.xr.z ? it.xr.z + ' 区' : '') + (it.xr.t ? ' · Top' : '') + '</span></span></div>' +
        '<div class="tags"><a class="tag" href="' + esc(it.xr.u) + '" target="_blank" rel="noopener">会议官网</a></div></div></div>';
    }
    /* __JS6C_END__ */
    secs += relatedHTML(it);
    return modalShell(it, mx, secs);
  }

  function modalShell(it, mx, secs) {
    var ids = [];
    if (it.i) ids.push('ISSN ' + it.i);
    if (it.e) ids.push('eISSN ' + it.e);
    if (it.c) ids.push('CN ' + it.c);
    var zhLine = it.z ? '<div class="m-zh">' + esc(it.z) + '</div>' : '';
    var favOn = favSet[it.id];
    var cmpIn = cmpList.indexOf(it.id) !== -1;
    return '<div class="modal" role="dialog" aria-modal="true">' +
      '<div class="m-head"><div class="m-title"><h2>' + esc(it.n) +
      (it.kind === 'C' ? ' <span class="c-kind">会议</span>' : '') + '</h2>' + zhLine +
      (ids.length ? '<div class="m-ids">' + esc(ids.join(' · ')) + '</div>' : '') + '</div>' +
      '<button class="m-close" title="关闭 (Esc)"><svg class="ic"><use href="#i-x"/></svg></button></div>' +
      '<div class="m-body">' +
      (mx ? '<div class="matrix">' + mx + '</div>' : '') +
      secs +
      '</div>' +
      '<div class="m-foot">' +
      '<button class="tb-btn" data-mact="copy"><svg class="ic"><use href="#i-copy"/></svg><span class="tb-txt">复制信息</span></button>' +
      '<button class="tb-btn' + (cmpIn ? ' on' : '') + '" data-mact="cmp"><svg class="ic"><use href="#i-cmp"/></svg><span class="tb-txt">' + (cmpIn ? '移出对比' : '加入对比') + '</span></button>' +
      '<button class="tb-btn' + (favOn ? ' on' : '') + '" data-mact="fav"><svg class="ic"><use href="#i-star"/></svg><span class="tb-txt">' + (favOn ? '取消收藏' : '收藏') + '</span></button>' +
      '</div></div>';
  }

  function bindModal(it) {
    var overlay = $('overlay');
    var btns = overlay.querySelectorAll('[data-mact]');
    for (var i = 0; i < btns.length; i++) {
      (function (b) {
        b.addEventListener('click', function () {
          var act = b.getAttribute('data-mact');
          if (act === 'fav') { toggleFav(it.id); openDetailRefresh(it); renderTray(); }
          else if (act === 'cmp') { toggleCmp(it.id); openDetailRefresh(it); }
          else if (act === 'copy') copyText(itemPlainText(it), '已复制信息');
        });
      })(btns[i]);
    }
    var relBtns = overlay.querySelectorAll('[data-open]');
    for (var r = 0; r < relBtns.length; r++) {
      (function (el) {
        el.addEventListener('click', function () {
          openDetail(el.getAttribute('data-open'));
        });
      })(relBtns[r]);
    }
    document.addEventListener('keydown', modalKeyHandler);
    var f = overlay.querySelectorAll('button, a[href]');
    if (f.length > 1) f[1].focus();
  }

  function openDetailRefresh(it) {
    var overlay = $('overlay');
    overlay.innerHTML = detailHTML(it);
    bindModal(it);
  }

  function modalKeyHandler(e) {
    if ($('overlay').hidden) return;
    if (e.key === 'Escape') { closeOverlay(); return; }
    if (e.key === 'Tab') {
      var f = $('overlay').querySelectorAll('button, a[href]');
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }

  function itemPlainText(it) {
    var L = [];
    L.push(it.n + (it.z ? '（' + it.z + '）' : '') + (it.kind === 'C' ? ' [会议]' : ''));
    if (it.i) L.push('ISSN: ' + it.i);
    if (it.e) L.push('eISSN: ' + it.e);
    if (it.ca && it.ca.z) L.push('中科院分区: ' + it.ca.z + '区' + (it.ca.t ? ' Top' : '') +
      (it.ca.r ? ' (排名 ' + it.ca.r + ')' : ''));
    if (it.jc && typeof it.jc.f === 'number') L.push('JCR IF: ' + it.jc.f + (it.jq ? ' (Q' + it.jq + ')' : ''));
    if (it.xr && it.xr.z) L.push('新锐分区: ' + it.xr.z + '区' + (it.xr.t ? ' Top' : ''));
    if (it.cf) L.push('CCF: ' + it.cf.r + '类' + (it.cf.f ? ' ' + it.cf.f : ''));
    if (it.t) L.push('T分级: ' + it.t);
    if (it.mg) L.push('大类: ' + it.mg);
    if (it.p) L.push('出版: ' + it.p);
    return L.join('\n');
  }

  /* ---------------- 网格事件 (收藏/对比/打开详情) ---------------- */
  function bindGrid() {
    $('grid').addEventListener('click', function (e) {
      var card = e.target.closest('.card');
      if (!card) return;
      var id = card.getAttribute('data-id');
      var btn = e.target.closest('[data-act]');
      if (btn) {
        var act = btn.getAttribute('data-act');
        if (act === 'fav') {
          toggleFav(id);
          btn.classList.toggle('fav-on', !!favSet[id]);
        } else if (act === 'cmp') {
          toggleCmp(id);
          btn.classList.toggle('cmp-on', cmpList.indexOf(id) !== -1);
        }
        return;
      }
      openDetail(id);
    });
  }

  function toggleFav(id) {
    if (favSet[id]) { delete favSet[id]; toast('已取消收藏'); }
    else { favSet[id] = true; favs.push(id); toast('已加入收藏'); }
    saveFavs();
    updateFavCount();
    if (F.favOnly) refresh(false);
  }

  function updateFavCount() {
    var n = 0;
    for (var k in favSet) if (favSet[k]) n++;
    $('favCount').textContent = n;
  }

  /* ---------------- 对比 ---------------- */
  function toggleCmp(id) {
    var i = cmpList.indexOf(id);
    if (i !== -1) {
      cmpList.splice(i, 1);
      toast('已移出对比');
    } else {
      if (cmpList.length >= 4) { toast('最多对比 4 个条目'); return; }
      cmpList.push(id);
      toast('已加入对比 (' + cmpList.length + '/4)');
    }
    saveCmp();
    renderTray();
  }

  function renderTray() {
    var tray = $('cmpTray');
    if (!cmpList.length) { tray.hidden = true; tray.innerHTML = ''; tray.className = ''; return; }
    tray.className = 'tray';
    var html = '<span class="t-label">对比栏 (' + cmpList.length + '/4)</span><div class="t-items">';
    for (var i = 0; i < cmpList.length; i++) {
      var it = byId[cmpList[i]];
      if (!it) continue;
      html += '<span class="t-item"><span>' + esc(it.n) + '</span>' +
        '<button data-tid="' + esc(it.id) + '" title="移除"><svg class="ic"><use href="#i-x"/></svg></button></span>';
    }
    html += '</div><button class="tb-btn t-clear" id="cmpClearAll" type="button">清空</button>' +
      '<button class="btn-primary" id="cmpOpen">对比</button>';
    tray.innerHTML = html;
    tray.hidden = false;
    var dels = tray.querySelectorAll('[data-tid]');
    for (var d = 0; d < dels.length; d++) {
      (function (el) {
        el.addEventListener('click', function () {
          var id = el.getAttribute('data-tid');
          toggleCmp(id);
          syncCardBtns(id);
        });
      })(dels[d]);
    }
    $('cmpOpen').addEventListener('click', openCompare);
    $('cmpClearAll').addEventListener('click', function () {
      var ids = cmpList.slice();
      cmpList = [];
      saveCmp();
      renderTray();
      for (var i = 0; i < ids.length; i++) syncCardBtns(ids[i]);
      toast('已清空对比栏');
    });
  }

  function syncCardBtns(id) {
    var on = cmpList.indexOf(id) !== -1;
    var btns = document.querySelectorAll('.card[data-id] [data-act="cmp"]');
    for (var i = 0; i < btns.length; i++) {
      var card = btns[i].closest('.card');
      if (card && card.getAttribute('data-id') === id) btns[i].classList.toggle('cmp-on', on);
    }
  }

  function cmpVal(it, key) {
    switch (key) {
      case 'cas': return it.ca && it.ca.z ? it.ca.z : 99;
      case 'if': return it.jc && typeof it.jc.f === 'number' ? it.jc.f : -1;
      case 'jq': return it.jq || 9;
      case 'xr': return it.xr && it.xr.z ? it.xr.z : 99;
      case 'ccf': return ({ 'A': 1, 'B': 2, 'C': 3 }[it.cf && it.cf.r]) || 9;
      default: return null;
    }
  }

  function openCompare() {
    if (cmpList.length < 2) { toast('请至少加入 2 个条目'); return; }
    var its = [];
    for (var i = 0; i < cmpList.length; i++) if (byId[cmpList[i]]) its.push(byId[cmpList[i]]);
    var rows = [
      { label: '中科院分区', get: function (it) { return it.ca && it.ca.z ? it.ca.z + ' 区' + (it.ca.t ? ' Top' : '') : '—'; }, best: 'low', key: 'cas' },
      { label: '中科院大类', get: function (it) { return (it.ca && it.ca.m) || '—'; } },
      { label: '新锐分区', get: function (it) { return it.xr && it.xr.z ? it.xr.z + ' 区' + (it.xr.t ? ' Top' : '') : '—'; }, best: 'low', key: 'xr' },
      { label: 'JCR IF', get: function (it) { return it.jc && typeof it.jc.f === 'number' ? fmtIf(it.jc.f) : '—'; }, best: 'high', key: 'if' },
      { label: 'JCR 最佳分区', get: function (it) { return it.jq ? 'Q' + it.jq : '—'; }, best: 'low', key: 'jq' },
      { label: 'CCF', get: function (it) { return it.cf ? it.cf.r + ' 类' + (it.cf.f ? ' · ' + it.cf.f : '') : '—'; }, best: 'low', key: 'ccf' },
      { label: 'T 分级', get: function (it) { return it.t || '—'; } },
      { label: 'WoS 收录', get: function (it) { return it.ws || '—'; } },
      { label: 'OA', get: function (it) { return it.ca ? (it.ca.oa ? '是' : '否') : '—'; } },
      { label: '出版机构', get: function (it) { return it.p || '—'; } },
      { label: '语种', get: function (it) { return it.l || '—'; } }
    ];
    var html = '<div class="cmp-tbl-wrap"><table class="cmp"><tr><th style="min-width:110px">项目</th>';
    for (var c = 0; c < its.length; c++) {
      html += '<th><div class="cmp-col-h"><b>' + esc(its[c].n) + '</b>' +
        '<button data-del="' + esc(its[c].id) + '">移除</button></div></th>';
    }
    html += '</tr>';
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      html += '<tr><td>' + esc(row.label) + '</td>';
      var bestIdx = -1, bestVal = null;
      if (row.best) {
        for (var c2 = 0; c2 < its.length; c2++) {
          var v = cmpVal(its[c2], row.key);
          if (v === null) continue;
          if (bestVal === null || (row.best === 'low' ? v < bestVal : v > bestVal)) { bestVal = v; bestIdx = c2; }
        }
        if (bestVal === 99 || bestVal === 9 || bestVal === -1) bestIdx = -1;
      }
      for (var c3 = 0; c3 < its.length; c3++) {
        html += '<td' + (c3 === bestIdx ? ' class="best"' : '') + '>' + row.get(its[c3]) + '</td>';
      }
      html += '</tr>';
    }
    html += '</table></div>';
    var overlay = $('overlay');
    overlay.innerHTML = '<div class="modal" role="dialog" aria-modal="true">' +
      '<div class="m-head"><div class="m-title"><h2>对比结果</h2></div>' +
      '<button class="m-close" title="关闭 (Esc)"><svg class="ic"><use href="#i-x"/></svg></button></div>' +
      '<div class="m-body">' + html + '</div></div>';
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    overlay.querySelector('.m-close').addEventListener('click', closeOverlay);
    var delBtns = overlay.querySelectorAll('[data-del]');
    for (var d = 0; d < delBtns.length; d++) {
      (function (el) {
        el.addEventListener('click', function () {
          toggleCmp(el.getAttribute('data-del'));
          if (cmpList.length >= 2) openCompare(); else closeOverlay();
        });
      })(delBtns[d]);
    }
    document.addEventListener('keydown', modalKeyHandler);
  }

  /* ---------------- 导出 CSV ---------------- */
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    v = String(v);
    if (/[",\n\r]/.test(v)) v = '"' + v.replace(/"/g, '""') + '"';
    return v;
  }

  function exportCSV() {
    var res = state.results;
    if (!res.length) { toast('没有可导出的结果'); return; }
    var head = ['名称', '类型', '中文刊名', '缩写', 'ISSN', 'EISSN', 'CN',
      '中科院大类', '中科院分区', '中科院排名', 'Top', '小类(前3)',
      '新锐分区', '新锐Top', 'JCR_IF', 'JCR最佳分区', 'JCR分类(前3)',
      'CCF', 'CCF领域', 'T分级', 'WoS收录', 'OA', '出版机构', '语种'];
    var lines = [head.map(csvCell).join(',')];
    for (var i = 0; i < res.length; i++) {
      var it = res[i];
      var subs = (it.ca && it.ca.s) ? it.ca.s.slice(0, 3).map(function (s) {
        return (s[1] || s[0] || '') + (s[2] ? s[2] + '区' : '');
      }).join('；') : '';
      var jcats = (it.jc && it.jc.c) ? it.jc.c.slice(0, 3).map(function (c) {
        return (c[0] || '') + (c[1] ? ' Q' + c[1] : '');
      }).join('；') : '';
      lines.push([
        it.n, it.kind === 'C' ? '会议' : '期刊', it.z || '', it.a || '',
        it.i || '', it.e || '', it.c || '',
        (it.ca && it.ca.m) || '', (it.ca && it.ca.z) || '', (it.ca && it.ca.r) || '',
        it.ca && it.ca.t ? '是' : '', subs,
        (it.xr && it.xr.z) || '', it.xr && it.xr.t ? '是' : '',
        (it.jc && typeof it.jc.f === 'number') ? it.jc.f : '',
        it.jq ? 'Q' + it.jq : '', jcats,
        it.cf ? it.cf.r + '类' : '', (it.cf && it.cf.f) || '', it.t || '',
        it.ws || '', it.ca && it.ca.oa ? '是' : '',
        it.p || '', it.l || ''
      ].map(csvCell).join(','));
    }
    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'journalzone_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 400);
    toast('已导出 ' + fmtNum(res.length) + ' 条结果');
  }

  /* ---------------- 数据总览面板 ---------------- */
  function mk(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function barRow(label, val, max, cls) {
    var pct = max > 0 ? Math.round(val / max * 100) : 0;
    return '<div class="db-row"><span class="db-l" title="' + esc(label) + '">' + esc(label) + '</span>' +
      '<span class="db-bar"><i class="' + (cls || '') + '" style="width:' + Math.max(pct, 2) + '%"></i></span>' +
      '<span class="db-v">' + fmtNum(val) + '</span></div>';
  }

  function dashCard(label, val, tone) {
    return '<div class="dcard ' + (tone || '') + '"><b>' + fmtNum(val) + '</b><span>' + esc(label) + '</span></div>';
  }

  function renderDash() {
    var body = $('dashBody');
    if (!body) return;
    var m1 = Math.max(dist.caz[1], dist.caz[2], dist.caz[3], dist.caz[4], 1);
    var m2 = Math.max(dist.xrz[1], dist.xrz[2], dist.xrz[3], dist.xrz[4], 1);
    var m3 = Math.max(dist.jq[1], dist.jq[2], dist.jq[3], dist.jq[4], 1);
    var m4 = Math.max(dist.ccf.A, dist.ccf.B, dist.ccf.C, 1);
    var mw = Math.max(dist.wos.SCIE, dist.wos.SSCI, dist.wos.AHCI, dist.wos.ESCI, 1);
    var h = '<div class="dash-cards">' +
      dashCard('中科院 Top', dist.casTop, 'gold') +
      dashCard('新锐 Top', dist.xrTop, 'gold') +
      dashCard('OA 期刊', dist.oa, 'green') +
      dashCard('预警期刊', dist.warn, 'red') +
      '</div><div class="dash-grid">';
    h += '<div class="dpanel"><div class="dp-h">中科院分区分布 2025</div>' +
      barRow('1 区', dist.caz[1], m1, 'bz1') + barRow('2 区', dist.caz[2], m1, 'bz2') +
      barRow('3 区', dist.caz[3], m1, 'bz3') + barRow('4 区', dist.caz[4], m1, 'bz4') + '</div>';
    h += '<div class="dpanel"><div class="dp-h">新锐分区分布 2026</div>' +
      barRow('1 区', dist.xrz[1], m2, 'bz1') + barRow('2 区', dist.xrz[2], m2, 'bz2') +
      barRow('3 区', dist.xrz[3], m2, 'bz3') + barRow('4 区', dist.xrz[4], m2, 'bz4') + '</div>';
    h += '<div class="dpanel"><div class="dp-h">JCR 分区分布 2025</div>' +
      barRow('Q1', dist.jq[1], m3, 'bz1') + barRow('Q2', dist.jq[2], m3, 'bz2') +
      barRow('Q3', dist.jq[3], m3, 'bz3') + barRow('Q4', dist.jq[4], m3, 'bz4') + '</div>';
    h += '<div class="dpanel"><div class="dp-h">CCF 等级 / WoS 收录</div>' +
      barRow('CCF A', dist.ccf.A, m4, 'bca') + barRow('CCF B', dist.ccf.B, m4, 'bcb') + barRow('CCF C', dist.ccf.C, m4, 'bcc') +
      barRow('SCIE', dist.wos.SCIE, mw, 'bz3') + barRow('SSCI', dist.wos.SSCI, mw, 'bz2') +
      barRow('AHCI', dist.wos.AHCI, mw, 'bz1') + barRow('ESCI', dist.wos.ESCI, mw, 'bz4') + '</div>';
    h += '</div>';
    var mgMax = majorList.length ? majorCount[majorList[0]] : 1;
    var mgHtml = '';
    for (var i = 0; i < majorList.length && i < 10; i++) {
      mgHtml += barRow(majorList[i], majorCount[majorList[i]], mgMax, '');
    }
    h += '<div class="dpanel"><div class="dp-h">学科大类 Top 10（按收录量）</div><div class="db-cols">' + mgHtml + '</div></div>';
    body.innerHTML = h;
  }

  function renderChipCounts() {
    function put(containerId, attr, counts) {
      var btns = $(containerId).querySelectorAll('[' + attr + ']');
      for (var i = 0; i < btns.length; i++) {
        var v = counts[btns[i].getAttribute(attr)];
        if (v === undefined) continue;
        btns[i].appendChild(mk('i', 'cnt', fmtNum(v)));
      }
    }
    put('cazChips', 'data-caz', dist.caz);
    put('xrzChips', 'data-xrz', dist.xrz);
    put('jqChips', 'data-jq', dist.jq);
    put('ccfrChips', 'data-ccfr', dist.ccf);
    put('wosChips', 'data-wos', dist.wos);
    var srcMap = { ca: stats.ca, jc: stats.jc, xr: stats.xr, cf: stats.cf, t: stats.t };
    var ins = $('srcChecks').querySelectorAll('input[data-src]');
    for (var j = 0; j < ins.length; j++) {
      var sv = srcMap[ins[j].getAttribute('data-src')];
      if (sv) ins[j].parentNode.appendChild(mk('i', 'cnt', fmtNum(sv)));
    }
    var sw = [['casTopChk', dist.casTop], ['xrTopChk', dist.xrTop], ['warnChk', dist.warn]];
    for (var k = 0; k < sw.length; k++) {
      var el = $(sw[k][0]);
      if (el && el.parentNode) el.parentNode.appendChild(mk('i', 'cnt', fmtNum(sw[k][1])));
    }
  }

  /* ---------------- 同大类高分期刊推荐 ---------------- */
  var byMajor = {};

  function buildMajorIndex() {
    var tmp = {};
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.kind !== 'J' || !it.mg) continue;
      if (!tmp[it.mg]) tmp[it.mg] = [];
      tmp[it.mg].push(it);
    }
    for (var k in tmp) {
      tmp[k].sort(function (a, b) { return b._sc - a._sc || cmpName(a, b); });
      byMajor[k] = tmp[k].slice(0, 9);
    }
  }

  function relatedHTML(it) {
    if (it.kind !== 'J' || !it.mg || !byMajor[it.mg]) return '';
    var list = byMajor[it.mg];
    var n = 0, html = '';
    for (var i = 0; i < list.length && n < 6; i++) {
      var o = list[i];
      if (o.id === it.id) continue;
      n++;
      html += '<button class="rel-item" type="button" data-open="' + esc(o.id) + '">' +
        (o.ca && o.ca.z ? '<span class="bdg ' + zoneCls(o.ca.z) + '">' + esc(o.ca.z) + ' 区</span>' : '') +
        '<span class="rel-name" title="' + esc(o.n) + '">' + esc(o.n) + '</span>' +
        (o.jc && typeof o.jc.f === 'number' ? '<span class="rel-if">IF ' + esc(fmtIf(o.jc.f)) + '</span>' : '') +
        '</button>';
    }
    if (!html) return '';
    return '<div class="sec"><div class="sec-h">同大类高分期刊 · ' + esc(it.mg) + '</div>' +
      '<div class="sec-b"><div class="rel-wrap">' + html + '</div></div></div>';
  }

  /* ---------------- 随机探索 ---------------- */
  var luckyPool = [];

  function buildLuckyPool() {
    var arr = [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === 'J' && items[i]._sc >= 260) arr.push(items[i]);
    }
    arr.sort(function (a, b) { return b._sc - a._sc; });
    luckyPool = arr.slice(0, 1500);
  }

  /* ---------------- 页脚 ---------------- */
  function renderFoot() {
    var f = $('foot');
    if (!f || !RAW) return;
    var src = RAW.meta && RAW.meta.src ? RAW.meta.src : {};
    f.innerHTML =
      '<div class="foot-line"><b>JournalZone</b> · 离线期刊会议分区数据库 · 数据生成于 ' +
      esc(RAW.meta && RAW.meta.gen ? RAW.meta.gen : '') + '</div>' +
      '<div class="foot-line">数据来源：中科院分区表 2025（' + fmtNum(src['CAS'] || 0) + '）· JCR 2025（' +
      fmtNum(src['JCR'] || 0) + '）· 新锐分区 2026（' + fmtNum(src['XR'] || 0) + '）· CCF 推荐目录 2026（刊物 ' +
      fmtNum(src['CCF刊'] || 0) + ' / 会议 ' + fmtNum(src['CCF会'] || 0) + '）· CCF 计算领域分级目录 2025（' +
      fmtNum(src['T目录'] || 0) + '）</div>' +
      '<div class="foot-line foot-dim">快捷键：/ 聚焦搜索 · Enter 打开首条 · Esc 关闭弹窗 | 分区数据仅供科研参考，以官方发布为准</div>';
  }

  /* ---------------- 启动 ---------------- */
  function populateSelects() {
    var fs = $('ccfFieldSel');
    for (var i = 0; i < fieldList.length; i++) {
      var o = document.createElement('option');
      o.value = fieldList[i];
      o.textContent = fieldList[i] + ' (' + fmtNum(fieldCount[fieldList[i]]) + ')';
      fs.appendChild(o);
    }
    var ms = $('majorSel');
    for (var j = 0; j < majorList.length; j++) {
      var o2 = document.createElement('option');
      o2.value = majorList[j];
      o2.textContent = majorList[j] + ' (' + fmtNum(majorCount[majorList[j]]) + ')';
      ms.appendChild(o2);
    }
  }

  function showFatal(msg) {
    var d = document.createElement('div');
    d.className = 'fatal';
    d.innerHTML = '<div><b>数据加载失败</b>' + esc(msg) +
      '<br><span style="font-size:12px">请确认 assets/js/data.js 与 index.html 在同一目录</span></div>';
    document.body.appendChild(d);
  }

  function boot() {
    initTheme();
    gridEl = $('grid');
    sentinelEl = $('sentinel');
    emptyEl = $('empty');
    if (!ingest()) {
      showFatal('未能读取期刊数据 (window.JZ_DATA 为空)');
      return;
    }
    populateSelects();
    buildMajorIndex();
    buildLuckyPool();
    renderStats();
    renderDash();
    renderChipCounts();
    renderFoot();
    bindFilters();
    bindSearch();
    bindToolbar();
    bindGrid();
    setupInfinite();
    updateFavCount();
    $('overlay').addEventListener('mousedown', function (e) {
      if (e.target === $('overlay') && !$('overlay').hidden) closeOverlay();
    });
    // 支持 #q=关键词 初始查询 (便于分享与自动化验证)
    var mq = /[#&]q=([^&]+)/.exec(location.hash || '');
    if (mq) {
      var q0 = decodeURIComponent(mq[1].replace(/\+/g, ' '));
      $('qInput').value = q0;
      state.q = q0;
      $('qClear').hidden = false;
    }
    computeResults();
    renderReset();
    updateResultInfo();
    renderActiveChips();
    renderTray();
    // 支持 #open=<id> 直接打开详情
    var mo = /[#&]open=([^&]+)/.exec(location.hash || '');
    if (mo) openDetail(decodeURIComponent(mo[1]));
    window.__JZ_DBG = {
      items: items.length,
      results: state.results.length,
      rendered: state.rendered,
      gridChildren: gridEl.children.length,
      gridHTMLLen: gridEl.innerHTML.length
    };
    console.log('[JournalZone] 就绪: ' + items.length + ' 条目, ' +
      state.results.length + ' 条初始结果');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }













})();
