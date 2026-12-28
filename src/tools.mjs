// 工具调用协议：把 OpenAI 的 tools 变成上游能照做的文本约定，再把文本还原成 tool_calls。
// 运行环境是 host 的 JS 沙箱，只用最基础的语法，不依赖 Node API。

export const OPEN = "<tool_call>";
export const CLOSE = "</tool_call>";

function specOf(t) {
  if (!t) return null;
  const f = t.function || t;
  if (!f || !f.name) return null;
  return f;
}

// 生成追加到 system 的协议说明；工具列表为空则返回空串
export function toolPrompt(tools, toolChoice) {
  const list = Array.isArray(tools) ? tools.map(specOf).filter(Boolean) : [];
  if (!list.length) return "";

  const choice = toolChoice;
  if (choice === "none") return "";
  let must = "";
  let only = null;
  if (choice === "required") must = "You MUST call at least one tool in this turn.";
  else if (choice && typeof choice === "object") {
    const nm = (choice.function && choice.function.name) || choice.name || "";
    if (nm) { must = 'You MUST call the tool "' + nm + '" in this turn.'; only = nm; }
  }

  const lines = [];
  lines.push("## Tool calling");
  lines.push("Tools below are executed by the CLIENT, not by you. You have no other tools.");
  lines.push("Never use built-in/agent tools (Read, Write, Edit, Exec, Bash, Shell, Glob, Grep, WebSearch, Finish, ALL_TOOLS, ...) and never inspect ALL_TOOLS.");
  lines.push("To call one or more tools, output ONLY blocks in exactly this form, then stop:");
  lines.push(OPEN + '{"name":"TOOL_NAME","arguments":{"key":"value"}}' + CLOSE);
  lines.push("- arguments must be a single valid JSON object matching the tool schema.");
  lines.push("- You may output several blocks, one per call, back to back.");
  lines.push("- If a tool is needed, output no prose, no markdown fence, no explanation around the blocks.");
  lines.push("- If no tool is needed, answer the user normally in plain text.");
  if (must) lines.push("- " + must);
  lines.push("");
  lines.push("### Available tools");
  for (const f of list) {
    if (only && f.name !== only) continue;
    lines.push("#### " + f.name);
    if (f.description) lines.push(String(f.description).trim());
    let params = f.parameters;
    if (!params || typeof params !== "object") params = { type: "object", properties: {} };
    lines.push("parameters: " + JSON.stringify(params));
  }
  return lines.join("\n");
}

function parseBlock(raw) {
  let s = String(raw || "").trim();
  s = s.replace(/^```[a-zA-Z0-9_-]*\s*/, "").replace(/```\s*$/, "").trim();
  if (!s) return null;
  let o = null;
  try { o = JSON.parse(s); } catch (e) { return null; }
  if (Array.isArray(o)) o = o[0];
  if (!o || typeof o !== "object") return null;
  const fn = o.function && typeof o.function === "object" ? o.function : null;
  const name = o.name || o.tool || o.tool_name || (fn && fn.name) || "";
  if (!name) return null;
  let args = o.arguments;
  if (args === undefined) args = o.parameters;
  if (args === undefined) args = o.args;
  if (args === undefined && fn) args = fn.arguments;
  if (args === undefined) args = {};
  if (typeof args !== "string") args = JSON.stringify(args === undefined ? {} : args);
  return { name: String(name), args };
}

// 块尾可能是半个结束标记，这部分必须留到下一次再判断，不能塞进 block
function tailPrefix(buf, tag) {
  const max = Math.min(tag.length - 1, buf.length);
  for (let k = max; k > 0; k--) {
    if (buf.slice(buf.length - k) === tag.slice(0, k)) return k;
  }
  return 0;
}

// 流式解析：push() 返回 [{text}|{call}]，flush() 收尾
export function makeParser() {
  let mode = "text";
  let block = "";
  let buf = "";

  function step(chunk) {
    buf += chunk;
    const out = [];
    for (;;) {
      if (mode === "text") {
        const i = buf.indexOf(OPEN);
        if (i >= 0) {
          if (i > 0) out.push({ text: buf.slice(0, i) });
          buf = buf.slice(i + OPEN.length);
          mode = "block";
          block = "";
          continue;
        }
        const k = tailPrefix(buf, OPEN);
        const txt = k ? buf.slice(0, buf.length - k) : buf;
        buf = k ? buf.slice(buf.length - k) : "";
        if (txt) out.push({ text: txt });
        break;
      }
      const j = buf.indexOf(CLOSE);
      if (j >= 0) {
        block += buf.slice(0, j);
        buf = buf.slice(j + CLOSE.length);
        const c = parseBlock(block);
        if (c) out.push({ call: c });
        else out.push({ text: OPEN + block + CLOSE });
        mode = "text";
        block = "";
        continue;
      }
      const k = tailPrefix(buf, CLOSE);
      block += k ? buf.slice(0, buf.length - k) : buf;
      buf = k ? buf.slice(buf.length - k) : "";
      if (block.length > 400000) {
        out.push({ text: OPEN + block });
        block = "";
        mode = "text";
      }
      break;
    }
    return out;
  }

  return {
    push(chunk) { return step(String(chunk == null ? "" : chunk)); },
    flush() {
      const out = [];
      if (mode === "block") {
        if (block || buf) {
          const c = parseBlock(block + buf);
          if (c) out.push({ call: c });
          else out.push({ text: OPEN + block + buf + CLOSE });
        }
        block = "";
        buf = "";
        mode = "text";
      } else if (buf) {
        out.push({ text: buf });
        buf = "";
      }
      return out;
    },
  };
}

// 把 text/call 事件包成 OpenAI chunk 的 delta
export function eventsToChunks(events, mk, state) {
  const out = [];
  for (const ev of events) {
    if (ev.text) out.push(mk({ content: ev.text }));
    else if (ev.call) {
      const idx = state.seq++;
      state.calls = true;
      out.push(mk({
        tool_calls: [{
          index: idx, id: "call_" + idx.toString(16) + Math.floor(Math.random() * 1e6).toString(16),
          type: "function", function: { name: ev.call.name, arguments: ev.call.args },
        }],
      }));
    }
  }
  return out;
}
