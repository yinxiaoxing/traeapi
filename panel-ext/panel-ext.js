/* panel-ext.js — 账号页增强（组额度明细 / 即将过期合计 / 分组排序） */
(function () {
  "use strict";
  var W = window;
  if (W.__panExtLoaded) return;
  W.__panExtLoaded = true;
  W.__panExtVersion = "v8";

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
    var n = Math.round(v * 100) / 100;
    var parts = n.toFixed(2).split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return parts[0] + "." + parts[1];
  }
  function relText(ts, now) {
    var e = Number(ts) || 0;
    if (!e) return "永久";
    var days = Math.ceil((e - now) / 864e5);
    if (days <= 0) return "今天到期";
    if (days === 1) return "明天到期";
    return days + " 天后到期";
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
  function place(box, cx, cy) {
    box.__cx = cx; box.__cy = cy;
    box.style.left = "0px";
    box.style.top = "0px";
    var w = box.offsetWidth || 460;
    var h = Math.min(box.scrollHeight || 240, Math.round(innerHeight * 0.7));
    var left = Math.min(Math.max(8, cx + 12), Math.max(8, innerWidth - w - 8));
    var top = cy + 12;
    if (top + h > innerHeight - 8) top = Math.max(8, cy - h - 12);
    box.style.left = left + "px";
    box.style.top = top + "px";
  }
  function replace(box) {
    if (box && box.__cx != null) place(box, box.__cx, box.__cy);
  }
  function shell(title, sub) {
    return '<div style="display:flex;align-items:flex-start;gap:8px;padding:11px 14px;border-bottom:1px solid var(--hairline,#33343a)">' +
      '<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600">' + title + '</div>' +
      '<div style="font-size:11px;opacity:.6;margin-top:2px">' + (sub || "") + '</div></div>' +
      '<button data-panext-close style="border:0;background:transparent;color:inherit;cursor:pointer;font-size:18px;line-height:1;opacity:.55">×</button></div>';
  }
  async function openGroup(provider, ev) {
    closePop();
    var box = document.createElement("div");
    box.id = POP_ID;
    box.style.cssText = "position:fixed;z-index:80;width:460px;max-height:70vh;overflow:auto;background:var(--surface,#1b1b1f);color:inherit;" +
      "border:1px solid var(--hairline,#33343a);border-radius:10px;box-shadow:0 12px 34px rgba(0,0,0,.45);font-size:12px";
    box.innerHTML = shell("总积分明细", "加载中…");
    document.body.appendChild(box);
    place(box, ev.clientX || 240, ev.clientY || 200);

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
      html += '<div style="padding:10px 14px;border-top:1px solid rgba(255,255,255,.05)">' +
        '<div style="display:flex;gap:8px;align-items:baseline"><b style="font-size:12px">' + (r.a.name || r.a.displayName || r.a.id.slice(-8)) + "</b>" +
        '<span style="flex:1"></span><span style="font-variant-numeric:tabular-nums">' + (isFinite(avail) ? money(avail) : "—") + "</span>" +
        (soon > 0 ? '<span style="color:#f0a53f;font-size:11px">7 天内到期 ' + money(soon) + "</span>" : "") + "</div>" + err +
        (items.length ? '<div style="margin-top:4px">' + items.map(function (c) {
          return '<div style="display:flex;gap:8px;padding:2px 0;font-size:11px">' + '<span style="flex:1;opacity:.75">' + (c.name || "积分") + '</span>' + '<span style="opacity:.55">' + relText(Number(c.expireAt), now) + '</span>' + '<span style="min-width:64px;text-align:right;font-variant-numeric:tabular-nums">' + money(Number(c.remain)) + '</span></div>';
        }).join("") + "</div>" : "") + "</div>";
    });
    setBody(shell(name, "总积分 " + money(totalAvail) + " · 7 天过期 " + money(totalSoon)) + (html || '<div style="padding:12px">无账号</div>'));
    replace(box);
  }

  /* ---------- 单账号积分明细（卡片可点） ---------- */
  async function openAccount(accountId, label, ev) {
    closePop();
    var box = document.createElement("div");
    box.id = POP_ID;
    box.style.cssText = "position:fixed;z-index:80;width:460px;max-height:70vh;overflow:auto;background:var(--surface,#1b1b1f);color:inherit;" +
      "border:1px solid var(--hairline,#33343a);border-radius:10px;box-shadow:0 12px 34px rgba(0,0,0,.45);font-size:12px";
    box.innerHTML = shell("积分明细", label || "加载中…");
    document.body.appendChild(box);
    place(box, ev.clientX || 240, ev.clientY || 200);

    var acc = null;
    try {
      var j = await (await fetch("/api/accounts", { credentials: "include" })).json();
      var all = (j.data && j.data.accounts) || [];
      acc = all.filter(function (a) { return a.id === accountId; })[0] || null;
      if (!acc && label) acc = all.filter(function (a) { return (a.name || "") === label; })[0] || null;
    } catch (e) {}
    var id = acc ? acc.id : accountId;
    var name = (acc && (acc.name || acc.displayName)) || label || String(id).slice(-8);
    var us = {};
    try {
      var u = await (await fetch("/api/accounts/usage?id=" + encodeURIComponent(id), { credentials: "include" })).json();
      us = (((u.data || {}).results || [])[0] || {}).usage || {};
    } catch (e) {}

    var now = Date.now(), horizon = now + 7 * 864e5;
    var credits = (Array.isArray(us.credits) ? us.credits : []).filter(function (c) { return c && Number(c.remain) > 0; });
    var total = Number(us.available);
    if (!isFinite(total)) total = credits.reduce(function (s, c) { return s + Number(c.remain || 0); }, 0);
    var soon = credits.filter(function (c) { var e = Number(c.expireAt); return e > now && e <= horizon; })
      .reduce(function (s, c) { return s + Number(c.remain || 0); }, 0);
    var sub = us.subscription || {};
    var plan = sub.planName || sub.plan || sub.name || "";
    var status = sub.status || (sub.active === true ? "生效" : "");
    var exp = Number(sub.expiresAt || sub.expireAt || 0);

    var html = '<div style="padding:12px 14px 10px">' +
      '<div style="font-size:11px;opacity:.6">可用积分</div>' +
      '<div style="font-size:24px;font-weight:600;line-height:1.3;font-variant-numeric:tabular-nums">' + money(total) + '</div>' +
      '<div style="margin-top:4px;font-size:12px;' + (soon > 0 ? "color:#f0a53f" : "opacity:.6") + '">7 天内到期 ' + money(soon) + '</div>' +
      (plan || exp ? '<div style="margin-top:6px;font-size:11px;opacity:.6">' + [plan ? "套餐 " + plan : "", status ? "状态 " + status : "", exp > 0 ? "到期 " + dayText(exp) : ""].filter(Boolean).join(" · ") + '</div>' : "") +
      '</div>';
    var rowsHtml = credits.sort(function (a, b) { return Number(a.expireAt || 0) - Number(b.expireAt || 0); }).map(function (c) {
      var e = Number(c.expireAt) || 0, near = e > now && e <= horizon;
      return '<div style="display:flex;align-items:center;gap:8px;padding:8px 14px;border-top:1px solid rgba(255,255,255,.05)">' +
        '<span style="opacity:.4">·</span>' +
        '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + (c.name || "积分") + '</span>' +
        '<span style="font-size:11px;' + (near ? "color:#f0a53f" : "opacity:.55") + '">' + relText(e, now) + '</span>' +
        '<span style="min-width:74px;text-align:right;font-variant-numeric:tabular-nums">' + money(Number(c.remain)) + '</span></div>';
    }).join("");
    if (!credits.length) html += '<div style="padding:12px 14px;border-top:1px solid rgba(255,255,255,.05);opacity:.7">暂无积分明细</div>';
    else html += rowsHtml;
    setBody(shell("可用 " + money(total) + " 积分", name + " · 7 天内到期 " + money(soon)) + html);
    replace(box);
  }

  /* ---------- 账号行：卡片上直接显示即将过期积分 ---------- */
  var ROW_CACHE = {};
  var ACCT_MAP = null, ACCT_MAP_AT = 0;
  var soonBusy = false;

  async function accountMap() {
    var now = Date.now();
    if (ACCT_MAP && now - ACCT_MAP_AT < 120000) return ACCT_MAP;
    var map = { byId: {}, byName: {} };
    try {
      var j = await getJSON("/api/accounts");
      var list = (j.data && j.data.accounts) || [];
      for (var i = 0; i < list.length; i++) {
        var a = list[i];
        if (!a || !a.id) continue;
        map.byId[a.id] = a;
        var names = [a.name, a.displayName, a.email, a.nickname, a.uid];
        for (var k = 0; k < names.length; k++) {
          var nm = names[k] ? String(names[k]).trim() : "";
          if (nm) map.byName[nm] = a;
        }
      }
      ACCT_MAP = map; ACCT_MAP_AT = now;
    } catch (e) { return map; }
    return map;
  }
  function rowOf(el) {
    return el.closest ? (el.closest("[data-id]") || el.closest("tr")) : null;
  }
  function rowIdOf(pill) {
    var row = rowOf(pill);
    if (!row) return "";
    var id = row.getAttribute("data-id") || "";
    if (id) return id;
    // 没有 data-id 时按账号名匹配
    var txt = (row.textContent || "").replace(/\s+/g, " ").trim();
    if (!txt || !ACCT_MAP) return "";
    for (var nm in ACCT_MAP.byName) {
      if (nm && txt.indexOf(nm) >= 0) return ACCT_MAP.byName[nm].id;
    }
    return "";
  }
  var PILL_SEL = ".uq-pill-main,.uq-pool-main,.usage-toggle,.usage-pool-line";
  async function decorateSoon() {
    if (soonBusy) return;
    var all = document.querySelectorAll(PILL_SEL);
    if (!all.length) return;
    await accountMap();
    var batch = [];
    for (var i = 0; i < all.length && batch.length < 10; i++) {
      var p = all[i];
      if (!rowOf(p)) continue;
      if (p.querySelector(".panext-soon")) continue;
      if (p.querySelector(".usage-pool-soon,.uq-pill-soon")) continue; // 面板原生已显示
      batch.push(p);
    }
    if (!batch.length) return;
    soonBusy = true;
    var now = Date.now(), horizon = now + 7 * 864e5;
    try {
      await Promise.all(batch.map(async function (p) {
        var id = rowIdOf(p);
        if (!id) return;
        var c = ROW_CACHE[id];
        if (!c || now - c.at > 300000) {
          try {
            var u = await getJSON("/api/accounts/usage?id=" + encodeURIComponent(id));
            var us = (((u.data || {}).results || [])[0] || {}).usage || {};
            var soon = (Array.isArray(us.credits) ? us.credits : []).filter(function (x) {
              var e = Number(x.expireAt);
              return Number(x.remain) > 0 && e > now && e <= horizon;
            }).reduce(function (s2, x) { return s2 + Number(x.remain || 0); }, 0);
            c = ROW_CACHE[id] = { soon: soon, at: Date.now() };
          } catch (e) { ROW_CACHE[id] = { soon: 0, at: Date.now() }; return; }
        }
        if (!(c.soon > 0) || p.querySelector(".panext-soon")) return;
        var s2 = document.createElement("i");
        s2.className = "panext-soon";
        s2.textContent = "即将过期 " + money(c.soon);
        s2.title = "7 天内到期 " + money(c.soon) + " 积分";
        s2.style.cssText = "display:block;font-style:normal;margin-top:1px;font-size:10px;line-height:1.25;color:#f0a53f;opacity:.95";
        p.appendChild(s2);
      }));
    } finally { soonBusy = false; }
  }

  /* ---------- 让面板把 traeapi 账号渲染成原生「积分明细」富卡片 ---------- */
  // 面板只在 providerFeatures[id].creditDetail 为真时才渲染 button.uq-pool-main（原生 popover）；
  // 服务器给脚本插件的默认值是 false，这里在客户端补上，并触发一次账号表重绘。
  var FEAT_KEYS = { usage: true, creditDetail: true };
  var featAt = 0;
  function patchFeatures() {
    var app = W.wbApp;
    if (!app || typeof app.getState !== "function") return false;
    var st = app.getState();
    if (!st) return false;
    var af = st.accountFeatures || {};
    var out = {}, changed = false, hitTrae = false;
    for (var k in af) {
      if (!Object.prototype.hasOwnProperty.call(af, k)) continue;
      var v = af[k] || {};
      if (/trae/i.test(k)) {
        hitTrae = true;
        var nv = {};
        for (var kk in v) nv[kk] = v[kk];
        for (var fk in FEAT_KEYS) nv[fk] = FEAT_KEYS[fk];
        out[k] = nv;
        if (JSON.stringify(v) !== JSON.stringify(nv)) changed = true;
      } else out[k] = v;
    }
    if (!hitTrae) return false;
    if (!changed) return true;
    try {
      if (typeof app.applyAccounts === "function" && st.accounts && Array.isArray(st.accounts.accounts)) {
        var snap = {};
        for (var sk in st.accounts) snap[sk] = st.accounts[sk];
        snap.accountFeatures = out;
        app.applyAccounts(snap, false);
      } else {
        st.accountFeatures = out;
      }
      if (W.wbAccountsView && typeof W.wbAccountsView.render === "function") W.wbAccountsView.render();
      featAt = Date.now();
      LOG.push("features patched " + Object.keys(out).filter(function (x) { return /trae/i.test(x); }).join(","));
    } catch (err) { return false; }
    return true;
  }

  /* ---------- 事件 ---------- */
  function pillHit(e) {
    var pill = e.target.closest && e.target.closest(".uq-pill-main,.uq-pool-main,.usage-toggle,.usage-pool-line");
    if (!pill) return null;
    if (pill.tagName === "BUTTON" || pill.closest("button")) return null; // 原生富卡片自带明细弹层
    if (pill.hasAttribute("aria-haspopup") || pill.hasAttribute("data-slot") || pill.hasAttribute("aria-expanded")) return null;
    var row = pill.closest("[data-id]") || pill.closest("tr");
    if (!row) return null;
    var id = row.getAttribute("data-id") || "";
    var txt = "";
    var cell = row.children && row.children[0];
    if (cell) {
      var nm = cell.querySelector("a,span,div");
      txt = (nm && (nm.textContent || "").trim()) || (cell.textContent || "").trim().split("\n")[0];
    }
    return { id: id, label: txt };
  }
  function decoratePills() {
    var list = document.querySelectorAll(".uq-pill-main,.uq-pool-main");
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (p.tagName === "BUTTON" || p.closest("button")) continue;
      if (p.hasAttribute("aria-haspopup") || p.hasAttribute("data-slot") || p.hasAttribute("aria-expanded")) continue;
      if (p.querySelector(".panext-caret")) continue;
      p.style.cursor = "pointer";
      var s = document.createElement("span");
      s.className = "panext-caret";
      s.textContent = "▾";
      s.style.cssText = "margin-left:5px;font-size:10px;opacity:.55";
      p.appendChild(s);
    }
  }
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
    var ph = pillHit(e);
    if (ph) {
      e.preventDefault(); e.stopPropagation();
      openAccount(ph.id, ph.label, e);
      return;
    }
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
    timer = setTimeout(function () { patchFeatures(); ensureToolbar(); applySort(); decoratePills(); decorateSoon(); }, 260);
  });
  function badge() {
    if (document.getElementById("panext-badge")) return;
    var b = document.createElement("div");
    b.id = "panext-badge";
    b.textContent = "EXT v8";
    b.title = "panel-ext 已加载：组额度明细 / 即将过期合计 / 分组排序";
    b.style.cssText = "position:fixed;right:10px;bottom:10px;z-index:70;padding:2px 7px;border-radius:999px;font-size:11px;letter-spacing:.5px;" +
      "background:rgba(20,20,24,.85);color:#8ad;border:1px solid rgba(120,170,220,.45);cursor:default;user-select:none";
    document.body.appendChild(b);
  }
  function boot() {
    badge();
    ensureToolbar();
    applySort();
    decoratePills();
    mo.observe(document.body, { childList: true, subtree: true });
    setTimeout(function () { try { patchFeatures(); fillSoon(); decorateSoon(); } catch (e) {} }, 1200);
    // 用量是异步回填的，数值变化不一定触发 childList，定时兜底重排
    setInterval(function () { try { patchFeatures(); ensureToolbar(); applySort(); decoratePills(); decorateSoon(); fillSoon(); } catch (e) {} }, 2000);
    W.__panext = { patchFeatures: patchFeatures, fillSoon: fillSoon, applySort: applySort, cache: SOON_CACHE, bodies: groupBodies, log: LOG, decorateSoon: decorateSoon };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
