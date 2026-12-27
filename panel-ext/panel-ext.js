/* panel-ext v10 — 让 traeapi 账号走面板原生积分卡片（左侧总积分 / 右侧7天即将过期 / 下方绿橙进度条） */
(function () {
  "use strict";
  var W = window;
  if (W.__panExtVersion === "v10") return;
  W.__panExtVersion = "v10";
  var LOG = [];
  function log(m) {
    try { LOG.push(new Date().toISOString().slice(11, 19) + " " + m); if (LOG.length > 200) LOG.shift(); console.log("[panext]", m); } catch (e) {}
  }

  // 服务端对脚本插件默认不下发这些特性，这里按面板的表结构补齐（snake_case 才会被 Ae() 映射）
  var FEAT = { usage: true, credit_detail: true, credit_expiry: true, identifier: ["uid"], expiry: ["expiresAt"] };

  function ok(v) {
    return !!v && v.usage === true && v.credit_detail === true && v.credit_expiry === true &&
      Array.isArray(v.expiry) && v.expiry.indexOf("expiresAt") >= 0;
  }

  function providerIds(st) {
    var ids = { traeapi: 1 };
    var arr = st && st.accounts && st.accounts.accounts;
    if (Array.isArray(arr)) {
      arr.forEach(function (a) {
        if (!a) return;
        ["provider", "providerId", "plugin", "pluginId", "kind"].forEach(function (f) {
          var v = a[f];
          if (typeof v === "string" && /^traeapi/i.test(v)) ids[v] = 1;
        });
      });
    }
    var af = st && st.accountFeatures;
    for (var k in af) if (/^traeapi/i.test(k)) ids[k] = 1;
    return Object.keys(ids);
  }

  var appliedAt = 0;
  function patch() {
    var app = W.wbApp;
    if (!app || typeof app.getState !== "function" || typeof app.applyAccounts !== "function") return false;
    var st = app.getState();
    if (!st) return false;
    var snap = st.accounts;
    if (!snap || !Array.isArray(snap.accounts)) return false;
    var ids = providerIds(st);
    var cur = st.accountFeatures || {};
    var need = false;
    for (var i = 0; i < ids.length; i++) if (!ok(cur[ids[i]])) { need = true; break; }
    if (!need) return true;

    var next = {}, k;
    for (k in cur) next[k] = cur[k];
    ids.forEach(function (id) {
      var v = cur[id] || {}, nv = {};
      for (var f in v) nv[f] = v[f];
      for (var g in FEAT) nv[g] = FEAT[g];
      next[id] = nv;
    });
    var out = {}, sk;
    for (sk in snap) out[sk] = snap[sk];
    out.accountFeatures = next;
    try {
      app.applyAccounts(out, true);
      if (W.wbAccountsView && typeof W.wbAccountsView.render === "function") W.wbAccountsView.render();
      appliedAt = Date.now();
      log("features -> " + ids.join(","));
      return true;
    } catch (e) {
      log("apply fail " + (e && e.message));
      return false;
    }
  }

  // 面板每 20 秒轮询 /accounts 会把服务端下发的 accountFeatures 覆盖回来，
  // 这里把应用入口包一层，落地后立刻再补一次，避免卡片在两态之间闪。
  function wrap() {
    var app = W.wbApp;
    if (!app || app.__panextWrapped || typeof app.applyAccounts !== "function") return;
    var orig = app.applyAccounts;
    app.applyAccounts = function () {
      var r = orig.apply(app, arguments);
      setTimeout(tick, 0);
      return r;
    };
    app.__panextWrapped = true;
    log("wrapped applyAccounts");
  }

  function tick() { try { wrap(); patch(); } catch (e) { log("tick " + (e && e.message)); } }

  setTimeout(tick, 300);
  setTimeout(tick, 1000);
  setTimeout(tick, 2500);
  setInterval(tick, 2500);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) tick(); });
  W.addEventListener("focus", tick);

  function badge() {
    if (document.getElementById("panext-badge")) return;
    var b = document.createElement("div");
    b.id = "panext-badge";
    b.textContent = "EXT v10";
    b.style.cssText = "position:fixed;right:8px;bottom:8px;z-index:99999;background:#1b1b1e;color:#9be36f;border:1px solid #33343a;border-radius:6px;font:11px/1.2 ui-monospace,monospace;padding:3px 6px;opacity:.85;pointer-events:none";
    document.body.appendChild(b);
  }
  if (document.body) badge(); else document.addEventListener("DOMContentLoaded", badge);

  W.__panext = {
    version: "v10",
    log: LOG,
    patch: patch,
    appliedAt: function () { return appliedAt; },
    features: function () {
      try { return (W.wbApp && W.wbApp.getState && W.wbApp.getState().accountFeatures) || {}; } catch (e) { return {}; }
    }
  };
  log("loaded v10");
})();
