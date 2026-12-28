// Trae 账号信息：每日签到 + 余额/积分到期明细（对齐官方插件的 usage 结构）

import { accessToken } from "./token.mjs"
import fs from "node:fs"

const PAY = "https://api.trae.cn/trae/api/v1/pay/ide_user_pay_status"
const ENT = "https://api.trae.cn/trae/api/v2/pay/ide_user_ent_usage"
const CHECKIN = "https://api.trae.cn/trae/api/v2/ug/checkin_credits"

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const show = (n) => String(round2(n))
const show2 = (n) => round2(n).toFixed(2)

const PLAN_MAP = {
  Free: "免费",
  free: "免费",
  Lite: "轻量版",
  Pro: "专业版",
  ProPlus: "专业增强版",
  Team: "团队版",
  Enterprise: "企业版",
}

const checkinCache = new Map()

// 插件宿主可能按请求重建模块实例，进程内 Map 不足以去重；用 /tmp 落盘做当日幂等。
const CK_DAY_DIR = "/tmp/traeapi-checkin"
function ckDayFile(key) {
  const safe = Buffer.from(key).toString("base64url").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80)
  return CK_DAY_DIR + "/" + safe + ".json"
}
async function ckDayRead(key) {
  try {
    const p = ckDayFile(key)
    if (!fs.existsSync(p)) return null
    const o = JSON.parse(fs.readFileSync(p, "utf8"))
    if (o && o.day === todayUTC8() && o.result && o.result.claimed) return o.result
  } catch {}
  return null
}
async function ckDayWrite(key, result) {
  try {
    fs.mkdirSync(CK_DAY_DIR, { recursive: true })
    fs.writeFileSync(ckDayFile(key), JSON.stringify({ day: todayUTC8(), result }))
  } catch {}
}

async function req(fetchImpl, url, { method = "GET", body, at, signal } = {}) {
  const headers = {
    "content-type": "application/json",
    authorization: "Bearer " + at,
    "x-ide-token": at,
    "user-agent": "TraeClient/TTNet",
  }
  const res = await fetchImpl(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { status: res.status, json, text }
}

// ── 签到族（UG 通道）请求头 ──────────────────────────────────────────────
// 上游 claim 会校验设备身份：只带 Authorization 时回 9004/9074（「订单参数不正确」）。
// 这里按官方客户端补齐设备头，并用账号登录时的 device/machine 作为设备标识。
const UG_UA = "VSCode 1.107.1 (TRAE SOLO CN)"
const IDE_VER = "3.4.37"

async function seededStream(seed, salt, n) {
  const base = new TextEncoder().encode(salt + ":" + seed)
  const out = new Uint8Array(n + 32)
  let len = 0
  for (let i = 0; len < n; i++) {
    const buf = new Uint8Array(base.length + 4)
    buf.set(base)
    new DataView(buf.buffer).setUint32(base.length, i)
    const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", buf))
    out.set(sum, len)
    len += 32
  }
  return out.slice(0, n)
}

function toHex(b) {
  let s = ""
  for (const x of b) s += x.toString(16).padStart(2, "0")
  return s
}

function randHex(n) {
  const b = new Uint8Array(n)
  crypto.getRandomValues(b)
  return toHex(b)
}

function uuid4() {
  const b = new Uint8Array(16)
  crypto.getRandomValues(b)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = toHex(b)
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20, 32)
}

async function ugIdentity(cred) {
  const uid = String((cred && cred.uid) || "")
  const seed = uid || String((cred && cred.device) || "anon")
  const bs = await seededStream(seed, "market", 16)
  bs[6] = (bs[6] & 0x0f) | 0x40
  bs[8] = (bs[8] & 0x3f) | 0x80
  const mh = toHex(bs)
  const market = mh.slice(0, 8) + "-" + mh.slice(8, 12) + "-" + mh.slice(12, 16) + "-" + mh.slice(16, 20) + "-" + mh.slice(20, 32)
  const sess = toHex(await seededStream(seed, "sess", 32))
  let dev = String((cred && cred.device) || "")
  if (!dev) {
    const dv = await seededStream(seed, "devid", 15)
    dev = Array.from(dv, (x) => String(x % 10)).join("")
  }
  return { dev, market, sess }
}

async function ugReq(fetchImpl, url, { at, cred, body, signal } = {}) {
  const { dev, market, sess } = await ugIdentity(cred)
  const headers = {
    "content-type": "application/json",
    accept: "*/*",
    "user-agent": UG_UA,
    authorization: "Bearer " + at,
    "x-ide-token": at,
    "x-market-client-id": "VSCode 1.107.1",
    "x-market-user-id": market,
    "x-device-id": dev,
    "x-lgw-req-sdk-type": "3",
    "x-tt-trace-id": "00-" + randHex(8) + "-01",
    "vscode-sessionid": sess,
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "no-cors",
    "sec-fetch-site": "none",
    "x-request-id": uuid4(),
    "package-type": "stable_cn",
    "x-user-region": "CN",
    "x-lscbd-aid": "787976",
    "x-lscbd-platform": "windows",
    "app-version": IDE_VER,
    "x-ide-version": IDE_VER,
  }
  if (cred && cred.machine) headers["x-machine-id"] = String(cred.machine)
  if (cred && cred.uid) headers["x-uid"] = String(cred.uid)
  const res = await fetchImpl(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body === undefined ? {} : body),
    signal,
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  return { status: res.status, json, text }
}

function todayUTC8() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

export async function checkin(cred, at, fetchImpl, signal) {
  const key = String(cred?.rt || cred?.refreshToken || cred?.uid || "anon").slice(0, 64) + "|" + todayUTC8()
  if (checkinCache.has(key)) return checkinCache.get(key)
  const cachedDay = await ckDayRead(key)
  if (cachedDay) { checkinCache.set(key, cachedDay); return cachedDay }

  const out = { claimed: false, code: null, message: "", credits: null, extraCredits: null }
  const pick = (j) => {
    const o = j || {}
    const d = (o.data || o.result || {}) || {}
    return {
      j: o,
      d,
      done: d.checked_in === true || d.did_checked_in === true || d.claimed_today === true ||
        o.checked_in === true || o.did_checked_in === true || o.claimed_today === true,
      enable: d.enable ?? o.enable ?? null,
      credits: d.credits ?? o.credits ?? d.credit ?? o.credit ?? null,
      extra: d.extra_credits ?? o.extra_credits ?? null,
      streak: d.streak ?? o.streak ?? null,
    }
  }
  const recheck = async () => {
    try {
      const st2 = await ugReq(fetchImpl, CHECKIN + "/status", { at, cred, body: { req_source: 1 }, signal })
      return pick(st2.json)
    } catch { return null }
  }

  try {
    const st = await ugReq(fetchImpl, CHECKIN + "/status", { at, cred, body: { req_source: 1 }, signal })
    const s1 = pick(st.json)
    out.enable = s1.enable
    if (s1.done) {
      out.claimed = true
      out.code = 9095
      out.message = "今日已签到"
      out.credits = s1.credits
      out.extraCredits = s1.extra
    } else {
      const cl = await ugReq(fetchImpl, CHECKIN + "/claim", { at, cred, body: { req_source: 1 }, signal })
      const c1 = pick(cl.json)
      const code = c1.j.code ?? c1.j.status_code ?? null
      const ok = code === 0 || code === 9095 ||
        (code === null && (c1.j.success === true || c1.d.checked_in === true || c1.d.did_checked_in === true))
      if (ok) {
        // 领取成功后再回查一次，确认奖励真的到账（官方称呼「同设备回查」）
        const s2 = await recheck()
        out.claimed = true
        out.code = code === 9095 ? 9095 : 0
        out.message = s2 && s2.done ? (code === 9095 ? "今日已签到" : "签到成功") : "签到成功（回查未确认）"
        out.credits = (s2 && s2.credits) ?? c1.credits
        out.extraCredits = (s2 && s2.extra) ?? c1.extra
        out.streak = (s2 && s2.streak) ?? c1.streak
      } else {
        // 9004 之类的业务拒绝：仍回查一次，奖励可能已经到账（幂等竞态）
        const s2 = await recheck()
        if (s2 && s2.done) {
          out.claimed = true
          out.code = 9095
          out.message = "Trae 每日奖励已由回查确认"
          out.credits = s2.credits
          out.extraCredits = s2.extra
          out.streak = s2.streak
        } else {
          out.code = code
          out.message = c1.j.message || c1.j.msg || ("签到失败(" + code + ")")
          out.raw = JSON.stringify(c1.j).slice(0, 400)
        }
      }
    }
  } catch (e) {
    out.message = "签到请求失败: " + (e && e.message ? e.message : String(e))
  }
  checkinCache.set(key, out)
  if (out.claimed) await ckDayWrite(key, out)
  return out
}

/**
 * 返回与官方 Trae 插件完全同构的 usage：
 * { provider, plan, unit, available, quotaSources[], subscription{}, credits[], wallets[] }
 */
export async function accountUsage(cred, fetchImpl, signal) {
  const at = cred.__at || (await accessToken(cred, fetchImpl, signal))

  const [payRes, entRes] = await Promise.all([
    req(fetchImpl, PAY, { at, signal }),
    req(fetchImpl, ENT, { method: "POST", body: {}, at, signal }),
  ])

  const pay = payRes.json || {}
  const ent = entRes.json || {}

  const planRaw = pay.user_pay_identity_str || pay.user_pay_identity || "Free"
  const plan = PLAN_MAP[planRaw] || planRaw

  const packs = Array.isArray(ent.user_entitlement_pack_list) ? ent.user_entitlement_pack_list : []
  const credits = []
  let soloParallel = null
  for (const p of packs) {
    const base = p.entitlement_base_info || {}
    const quota = base.quota || {}
    if (soloParallel == null && quota.solo_agent_parallel_limit != null) {
      soloParallel = Number(quota.solo_agent_parallel_limit)
    }
    const total = Number(quota.credits_limit || 0)
    if (!(total > 0)) continue
    const used = Number((p.usage || {}).credits_amount || 0)
    const expireAt = Number(p.expire_time || base.end_time || 0) * 1000
    const grantAt = Number(p.start_time || base.start_time || 0) * 1000
    const remain = round2(Math.max(0, total - used))
    credits.push({
      expireAt,
      grantAt,
      startAt: grantAt,          // 面板明细读 startAt（无 grantAt 时回退）
      name: p.group_name || p.display_desc || "积分",
      remain,
      total: round2(total),
      used: round2(used),
      unit: "积分",
      remainingPercent: total > 0 ? round2((remain / total) * 100) : null,
    })
  }
  credits.sort((a, b) => a.expireAt - b.expireAt)

  const quota = round2(Number(ent.total_quota || 0))
  const available = round2(Number(ent.total_balance ?? Math.max(0, quota - Number(ent.total_used || 0))))
  const usedTotal = round2(Math.max(0, quota - available))

  const now = Date.now()
  const nextExpire = credits.find((c) => c.remain > 0 && (!c.expireAt || c.expireAt > now))

  const ci = await checkin(cred, at, fetchImpl, signal).catch(() => null)

  // 供面板展示/统计的 windows：第一行是积分池（quotaSources 来源），
  // 其余为即将到期的积分包（runsOutAt/runsOut 会归一化成 expiresAt/expiresAmount，
  // 面板据此计算「可用合计」「即将过期」和「到期 近→远」排序）。
  const pad = (n) => String(n).padStart(2, "0")
  const day = (ms) => {
    const d = new Date(ms)
    return pad(d.getMonth() + 1) + "-" + pad(d.getDate())
  }
  const sevenDay = round2(
    credits
      .filter((c) => c.remain > 0 && c.expireAt > now && c.expireAt <= now + 7 * 86400000)
      .reduce((s, c) => s + c.remain, 0),
  )
  // 脚本插件的 usage 会被 host 归一化成固定结构（只保留 windows / available / unit /
  // subscription / signIn），credits / quotaSources / wallets 一律丢弃；账号卡能用的通道只有 windows。
  // 单个 window（且不带 remainingPercent / resetsAt）左侧才会显示「总积分 X」，
  // expiresAt + expiresAmount 负责右侧的「N 天内即将过期」与绿/橙/红进度条。
  const nearestExpire = credits
    .filter((c) => c.remain > 0 && c.expireAt > now)
    .sort((a, b) => a.expireAt - b.expireAt)[0]
  // 两个窗口：
  //  1) 积分池（总积分）：remaining=可用、limit=总量 → 账号卡余额列显示「剩 X / 共 Y 积分」
  //  2) 7 天内到期：remaining=sevenDay、limit=sevenDay，并把 runsOutAt 指向最近一份
  //     即将过期积分的到期时间 → 明细里直接看到「7天内到期 999.94 积分 · 到期 12-29」
  // 说明：脚本插件的 credits/wallets 会被 host 归一化丢弃，账号卡做不出官方 Trae 那种
  // 「右侧 7天 xxx 徽标 + 绿/橙/红进度条」，只能借 windows 把两个数字都摆到面板上。
  const windows = []
  if (quota > 0) {
    windows.push({
      label: "积分",
      name: "积分",
      unit: "积分",
      remaining: available,
      limit: quota,
      used: usedTotal,
      amount: usedTotal,
      aside: true,
    })
  }
  if (sevenDay > 0) {
    const exp = {
      label: "7天内到期",
      name: "7天内到期",
      unit: "积分",
      remaining: sevenDay,
      limit: sevenDay,
      used: 0,
      amount: 0,
      remainingPercent: 100,
    }
    if (nearestExpire) {
      exp.runsOutAt = nearestExpire.expireAt
      exp.runsOut = sevenDay
      exp.outlasts = round2(Math.max(0, available - sevenDay))
    }
    windows.push(exp)
  }

  // 官方 trae 的 usage 还带 quotaSources / wallets / subscription，账号卡上的
  // 「积分池 xx 积分」「SOLO并发」「13 天后」等小标签都来自这里。
  const payExpireRaw = Number(pay.expire_time || pay.expireTime || 0)
  const payExpireAt = payExpireRaw > 0 ? (payExpireRaw > 1e12 ? payExpireRaw : payExpireRaw * 1000) : null
  const quotaSources = [
    {
      id: "credits_pool",
      label: "积分池",
      provider: "traeapi",
      remaining: available,
      total: quota,
      unit: "积分",
      unlimited: false,
      used: usedTotal,
    },
  ]
  const wallets = [
    {
      balance: available,
      balanceView: "剩 " + show(available) + " 积分",
      displayName: "积分池",
      total: quota,
      type: "credits_pool",
      unit: "积分",
      unlimited: false,
      used: usedTotal,
    },
  ]
  if (soloParallel != null) {
    wallets.push({
      balance: soloParallel,
      balanceView: soloParallel + " 路",
      displayName: "SOLO并发",
      type: "solo_parallel",
    })
  }
  wallets.push({ balanceView: "可用", displayName: "SOLO套餐", type: "solo_package" })
  wallets.push({
    balance: available,
    balanceView: "剩 " + show(available) + " / 共 " + show(quota) + "（已用 " + show(usedTotal) + "）",
    displayName: "官方汇总",
    type: "usage_summary",
  })
  // 订阅/套餐到期：取「每月/订阅/会员/套餐」类积分包的到期时间（官方卡上的
  // 「x 天后」小标签就是它），没有这类包再退回最近到期的积分包。
  const planPack = credits.find((c) => /每月|订阅|会员|套餐/.test(String(c.name)) && c.expireAt > now)
  const subscription = {
    expireAt: payExpireAt || (planPack ? planPack.expireAt : (nextExpire ? nextExpire.expireAt : null)),
    planName: plan,
    status: plan,
  }

  // 与官方 Trae 插件 usage 完全同构（键集合一致，且绝不出现 windows）：
  // 一旦返回 windows（哪怕是空数组），host 会把它归一化成 availableView/balanceView/
  // warnings/windows 这套瘦身结构，credits/quotaSources/wallets 全部被丢弃，
  // 账号卡就退化成「不可点的纯文字 + 一个总积分」。
  const out = {
    available,
    credits,
    plan,
    provider: "traeapi",
    quotaSources,
    subscription,
    unit: "积分",
    balance: available,
    wallets,
    windows,
  }
  if (ci) out.signIn = ci.claimed ? "done" : "kept"
  // 现场取证：面板拉 usage 时落一份快照，便于核对卡片拿到的字段
  try {
    fs.writeFileSync("/data/traeapi-debug-usage.json", JSON.stringify({ at: Date.now(), uid: cred.uid || "", out }))
  } catch {}
  return out
}
