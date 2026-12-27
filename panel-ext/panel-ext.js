/* panel-ext.js — 账号页增强（组额度明细 / 即将过期合计 / 分组排序） */
(function () {
  "use strict";
  var W = window;
  if (W.__panExtLoaded) return;
  W.__panExtLoaded = true;
  W.__panExtVersion = "v4";

  var SORT_KEY = "panext.sort";
  var POP_ID = "panext-pop";

  function num(txt) {
    if (txt == null) return 0;
    var s = String(txt).replace(/[,\s]/g, "");
    var m = s.match(/-?\d+(?:\.\d+)?/);
    if (!m) return 0;
    var v = parseFloat(m[0]);
    if (/万/.test(s)) v *= 10000;
    else if (/[kK]/.test(s)) v *= 1000;
    return v;
  }
  function money(v) {
    if (!isFinite(v)) return "—";
    if (Math.abs(v) >= 10000) return (v / 10000).toFixed(2).replace(/\.?0+$/, "") + "万";
    return String(Math.round(v * 100) / 100);
  }
  function dayText(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return "—";
    var p = function (n) { return String(n).padStart(2, "0"); };
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  async function getJSON(url, ms) {
    var ac = typeof AbortController !== "undefined" ? new AbortController() : null;
    var t = setTimeout(function () { if (ac) ac.abort(); }, ms || 8000);
    try {
      var r = await fetch(url, { credentials: "include", signal: ac ? ac.signal : undefined });
      return await r.json();
    } finally { clearTimeout(t); }
  }

  /* ---------- 分组排序 ---------- */
  function groupBodies() {
    return Array.prototype.slice.call(document.querySelectorAll("tbody.acct-group"));
  }
  function sortValue(tb, mode) {
    if (mode === "soon") {
      var sn = tb.querySelector(".grp-balance .soon");
      return sn ? num(sn.textContent.replace("即将过期", "")) : -1;
    }
    var v = tb.querySelector(".grp-balance .v");
    return v ? num(v.textContent) : -1;
  }
  function applySort() {
    var mode = localStorage.getItem(SORT_KEY) || "default";
    var tbs = groupBodies();
    if (tbs.length < 2) return;
    var table = tbs[0].parentElement;
    if (!table) return;
    var arr = tbs.slice();
    if (mode === "default") {
      arr.sort(function (a, b) {
        var ia = a.querySelector("tr") ? Number(a.querySelector("tr").getAttribute("data-index")) : 1e9;
        var ib = b.querySelector("tr") ? Number(b.querySelector("tr").getAttribute("data-index")) : 1e9;
        return (ia || 1e9) - (ib || 1e9);
      });
    } else {
      arr.sort(function (a, b) { return sortValue(b, mode) - sortValue(a, mode); });
    }
    var same = arr.every(function (tb, i) { return tb === tbs[i]; });
    if (same) return;
    arr.forEach(function (tb) { table.appendChild(tb); });
  }

  /* ---------- 即将过期：未加载行的组主动补算 ---------- */
  var SOON_CACHE = {};
  var filling = false;
  var LOG = [];
  function injectSoon(tb, total, cnt) {
    var bal = tb.querySelector(".grp-balance");
    if (!bal || bal.querySelector(".soon") || !(total > 0)) return;
    var sp = document.createElement("span");
    sp.className = "n soon";
    sp.setAttribute("data-panext", "1");
    sp.title = "7 \u5929\u5185\u5230\u671f " + money(total) + " \u79ef\u5206\uff08" + cnt + " \u4efd\uff09";
    sp.textContent = "\u5373\u5c06\u8fc7\u671f " + money(total);
    bal.appendChild(sp);
  }
  async function fillSoon() {
    if (filling) return;
    var tbs = groupBodies().filter(function (tb) {
      var bal = tb.querySelector(".grp-balance");
      return bal && !bal.querySelector(".soon");
    });
    if (!tbs.length) return;
    filling = true;
    try {
      var now = Date.now(), horizon = now + 7 * 864e5, accs = [];
      try { accs = ((await getJSON("/api/accounts", 10000)).data || {}).accounts || []; } catch (e) { return; }
      var byProv = {};
      accs.forEach(function (a) { (byProv[a.provider] = byProv[a.provider] || []).push(a); });
      var queue = tbs.slice();
      queue.sort(function (a, b) {
        var pa = a.getAttribute("data-provider") || "", pb = b.getAttribute("data-provider") || "";
        return (pa.indexOf("traeapi") >= 0 ? 0 : 1) - (pb.indexOf("traeapi") >= 0 ? 0 : 1);
      });
      var worker = async function () {
        while (queue.length) {
          var tb = queue.shift(), p = tb.getAttribute("data-provider");
          try {
            var c = SOON_CACHE[p];
            if (c && now - c.at < 600000) { injectSoon(tb, c.total, c.cnt); continue; }
            var all = byProv[p] || [];
            if (!all.length || all.length > 4) { SOON_CACHE[p] = { total: 0, cnt: 0, at: now }; continue; }
            var res = await Promise.all(all.map(function (a) {
              return getJSON("/api/accounts/usage?id=" + encodeURIComponent(a.id), 6000).catch(function () { return null; });
            }));
            var total = 0, cnt = 0, ok = false;
            res.forEach(function (u) {
              var us = u ? (((u.data || {}).results || [])[0] || {}).usage : null;
              if (us && Array.isArray(us.credits)) {
                ok = true;
                us.credits.forEach(function (cr) {
                  var r = Number(cr.remain), e = Number(cr.expireAt);
                  if (r > 0 && e > now && e <= horizon) { total += r; cnt++; }
                });
              }
            });
            SOON_CACHE[p] = { total: ok ? total : 0, cnt: cnt, at: Date.now() };
            LOG.push({ p: p, ok: ok, total: total });
            if (ok) injectSoon(tb, total, cnt);
          } catch (e) { LOG.push({ p: p, ex: String(e).slice(0, 60) }); }
        }
      };
      var ws = [];
      for (var w = 0; w < 3; w++) ws.push(worker());
      await Promise.all(ws);
    } finally {
      filling = false;
      if (LOG.length > 80) LOG.splice(0, LOG.length - 80);
      try { applySort(); } catch (e) {}
    }
  }

  /* ---------- 工具栏注入 ---------- */
  function makeSelect() {
    var sel = document.createElement("select");
    sel.id = "panext-sort";
    sel.title = "按余额或即将过期排序分组（本地记住）";
    sel.style.cssText = "height:28px;border-radius:7px;padding:0 8px;font-size:12px;background:var(--surface,#1b1b1f);color:inherit;border:1px solid var(--hairline,#33343a);margin-left:6px";
    [["default", "排序：默认"], ["bal", "积分 ↓"], ["soon", "即将过期 ↓"]].forEach(function (o) {
      var op = document.createElement("option");
      op.value = o[0]; op.textContent = o[1];
      sel.appendChild(op);
    });
    sel.value = localStorage.getItem(SORT_KEY) || "default";
    sel.addEventListener("change", function () {
      localStorage.setItem(SORT_KEY, sel.value);
      applySort();
    });
    return sel;
  }
  function ensureToolbar() {
    var sel = document.getElementById("panext-sort");
    var btn = null;
    var all = document.querySelectorAll("button");
    for (var i = 0; i < all.length; i++) {
      if ((all[i].innerText || "").trim().indexOf("分组与排序") >= 0) { btn = all[i]; break; }
    }
    if (btn && btn.parentElement) {
      var bar = document.getElementById("panext-bar");
      if (bar) bar.remove();
      if (!sel) btn.parentElement.insertBefore(makeSelect(), btn.nextSibling);
      else if (sel.parentElement !== btn.parentElement) btn.parentElement.insertBefore(sel, btn.nextSibling);
      return;
    }
    // 找不到工具栏按钮时兜底：右上角浮动
    if (sel && sel.parentElement && sel.parentElement.id === "panext-bar") return;
    var wrap = document.getElementById("panext-bar");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.id = "panext-bar";
      wrap.style.cssText = "position:fixed;top:10px;right:10px;z-index:60;display:flex;align-items:center;gap:6px;padding:4px 8px;border-radius:9px;background:rgba(20,20,24,.88);border:1px solid var(--hairline,#33343a)";
      document.body.appendChild(wrap);
    }
    if (sel && sel.parentElement !== wrap) wrap.appendChild(sel);
    else if (!sel) wrap.appendChild(makeSelect());
  }

  /* ---------- 组额度明细 ---------- */
  function closePop() {
    var el = document.getElementById(POP_ID);
    if (el) el.remove();
  }
  function setBody(html) {
    var el = document.getElementById(POP_ID);
    if (el) el.innerHTML = html;
  }
  function shell(title, sub) {
    return '<div style="display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--hairline,#33343a)">' +
      '<b style="font-size:13px">' + title + '</b>' +
      '<span style="font-size:12px;opacity:.65">' + (sub || "") + '</span>' +
      '<span style="flex:1"></span>' +
      '<button data-panext-close style="border:0;background:transparent;color:inherit;cursor:pointer;font-size:16px;line-height:1">×</button></div>';
  }
  async function openGroup(provider, ev) {
    closePop();
    var box = document.createElement("div");
    box.id = POP_ID;
    box.style.cssText = "position:fixed;z-index:80;width:460px;max-height:70vh;overflow:auto;background:var(--surface,#1b1b1f);color:inherit;" +
      "border:1px solid var(--hairline,#33343a);border-radius:10px;box-shadow:0 12px 34px rgba(0,0,0,.45);font-size:12px";
    var x = ev.clientX + 12, y = ev.clientY + 12;
    box.style.left = Math.max(8, Math.min(x, innerWidth - 476)) + "px";
    box.style.top = Math.max(8, Math.min(y, innerHeight - 240)) + "px";
    box.innerHTML = shell("总积分明细", "加载中…");
    document.body.appendChild(box);

    var tb = document.querySelector('tbody.acct-group[data-provider="' + provider + '"]');
    var name = tb ? (tb.querySelector(".grp-name") || {}).textContent || provider : provider;
    var accounts = [];
    try {
      var j = await (await fetch("/api/accounts", { credentials: "include" })).json();
      accounts = ((j.data && j.data.accounts) || []).filter(function (a) { return a.provider === provider; });
    } catch (e) {
      setBody(shell(name, "读取账号失败")); return;
    }
    var now = Date.now(), horizon = now + 7 * 864e5;
    var rows = await Promise.all(accounts.map(async function (a) {
      try {
        var u = await (await fetch("/api/accounts/usage?id=" + encodeURIComponent(a.id), { credentials: "include" })).json();
        return { a: a, u: (u.data && u.data.results && u.data.results[0]) || {} };
      } catch (e) { return { a: a, u: { error: String(e) } }; }
    }));

    var totalAvail = 0, totalSoon = 0, html = "";
    rows.forEach(function (r) {
      var us = r.u.usage || {};
      var avail = Number(us.available);
      if (isFinite(avail)) totalAvail += avail;
      var items = (us.credits || []).filter(function (c) {
        return c && Number(c.remain) > 0 && Number(c.expireAt) > now && Number(c.expireAt) <= horizon;
      }).sort(function (a, b) { return a.expireAt - b.expireAt; });
      var soon = items.reduce(function (s, c) { return s + Number(c.remain || 0); }, 0);
      totalSoon += soon;
      var err = r.u.error ? '<div style="padding:4px 12px;color:#f88">' + r.u.error + "</div>" : "";
      html += '<div style="padding:8px 12px;border-top:1px solid var(--hairline,#2a2b31)">' +
        '<div style="display:flex;gap:8px"><b>' + (r.a.name || r.a.displayName || r.a.id.slice(-8)) + "</b>" +
        '<span style="flex:1"></span><span>总积分 ' + (isFinite(avail) ? money(avail) : "—") + "</span>" +
        (soon > 0 ? '<span style="color:#f0a53f">7 天过期 ' + money(soon) + "</span>" : "") + "</div>" + err +
        (items.length ? '<div style="margin-top:4px;opacity:.75">' + items.map(function (c) {
          return '<div>' + (c.name || "积分") + ' · ' + money(Number(c.remain)) + " · " + dayText(Number(c.expireAt)) + "</div>";
        }).join("") + "</div>" : "") + "</div>";
    });
    setBody(shell(name, "总积分 " + money(totalAvail) + " · 7 天过期 " + money(totalSoon)) + (html || '<div style="padding:12px">无账号</div>'));
  }

  /* ---------- 事件 ---------- */
  function hitBand(e) {
    // 整个「总积分」单元格都可点，但内部原生控件（按钮/链接/下拉）放行
    var cell = e.target.closest && e.target.closest("td");
    if (cell) {
      var tb0 = cell.closest("tbody.acct-group");
      if (tb0 && cell.querySelector(".grp-band-inner, .grp-band-iner")) {
        if (e.target.closest("button,a,input,select,textarea,[role=button]")) return null;
        return { tb: tb0, inCell: true };
      }
    }
    var bal = e.target.closest && e.target.closest(".grp-balance");
    if (bal) {
      var tb = bal.closest("tbody.acct-group");
      if (tb) return { tb: tb, inCell: false };
    }
    return null;
  }
  document.addEventListener("pointerdown", function (e) {
    if (hitBand(e)) e.stopPropagation();
  }, true);
  document.addEventListener("mousedown", function (e) {
    if (hitBand(e)) e.stopPropagation();
  }, true);
  document.addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest("[data-panext-close]")) { e.preventDefault(); closePop(); return; }
    var hit = hitBand(e);
    if (hit) {
      e.preventDefault(); e.stopPropagation();
      openGroup(hit.tb.getAttribute("data-provider"), e);
      return;
    }
    var pop = document.getElementById(POP_ID);
    if (pop && !pop.contains(e.target)) closePop();
  }, true);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closePop(); });

  var timer = null;
  var mo = new MutationObserver(function () {
    clearTimeout(timer);
    timer = setTimeout(function () { ensureToolbar(); applySort(); }, 260);
  });
  function badge() {
    if (document.getElementById("panext-badge")) return;
    var b = document.createElement("div");
    b.id = "panext-badge";
    b.textContent = "EXT v4";
    b.title = "panel-ext 已加载：组额度明细 / 即将过期合计 / 分组排序";
    b.style.cssText = "position:fixed;right:10px;bottom:10px;z-index:70;padding:2px 7px;border-radius:999px;font-size:11px;letter-spacing:.5px;" +
      "background:rgba(20,20,24,.85);color:#8ad;border:1px solid rgba(120,170,220,.45);cursor:default;user-select:none";
    document.body.appendChild(b);
  }
  function boot() {
    badge();
    ensureToolbar();
    applySort();
    mo.observe(document.body, { childList: true, subtree: true });
    setTimeout(function () { try { fillSoon(); } catch (e) {} }, 1500);
    // 用量是异步回填的，数值变化不一定触发 childList，定时兜底重排
    setInterval(function () { try { ensureToolbar(); applySort(); fillSoon(); } catch (e) {} }, 2000);
    W.__panext = { fillSoon: fillSoon, applySort: applySort, cache: SOON_CACHE, bodies: groupBodies, log: LOG };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
