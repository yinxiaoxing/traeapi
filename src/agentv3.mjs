import { AGENT, ID } from "./catalog.mjs"
import { hex, objectId } from "./util.mjs"
import { sealBody } from "./seal.mjs"

const TOOLS = ["ApplyPatch", "AskUserQuestion", "CheckCommandStatus", "CreateTask", "DeleteFile", "Edit", "EnterPlanMode", "Exec", "ExternalMemory", "GenerateImage", "GenerateVideo", "GetDiagnostics", "Glob", "Grep", "LS", "ListMcpResourceTemplates", "ListMcpResources", "ListTask", "MultiEdit", "NotebookEdit", "NotifyUser", "OpenPreview", "PureShowWidget", "Read", "ReadMcpResource", "ReadMediaFile", "ReplyUser", "RequestAuthorization", "RunCommand", "Schedule", "SearchReplace", "SendMessage", "Shell", "Skill", "StopCommand", "TaskCreate", "TaskGet", "TaskList", "TaskUpdate", "TodoWrite", "ViewFiles", "WebFetch", "WebSearch", "Write", "assistant_profile", "browser_click", "browser_connect_plugin", "browser_console_messages", "browser_drag", "browser_evaluate", "browser_fill", "browser_fill_form", "browser_get_attribute", "browser_get_bounding_box", "browser_get_input_value", "browser_handle_dialog", "browser_highlight", "browser_hover", "browser_is_checked", "browser_is_enabled", "browser_is_visible", "browser_lock", "browser_navigate", "browser_navigate_back", "browser_network_requests", "browser_press_key", "browser_repl", "browser_repl_reset", "browser_run_code", "browser_scroll", "browser_search", "browser_select_option", "browser_setup_builtin", "browser_setup_plugin", "browser_snapshot", "browser_tabs", "browser_take_screenshot", "browser_type", "browser_unlock", "browser_upload_file", "browser_wait_for", "browser_waiting_for_user_interaction", "create_goal", "create_session", "exec_command", "exec_tools", "finish", "fork_session", "get_goal", "list_archived_sessions", "list_assistant_resources", "list_machines", "list_projects", "list_sessions", "load_workspace_dependencies", "mcp_list_tools", "navigate_to_trae_page", "open_in_trae", "read_session", "read_session_terminal", "request_user_input", "request_user_input_async", "run_mcp", "send_message_to_session", "set_session_archived", "set_session_title", "show_diff", "show_diff_fc", "update_goal", "update_plan", "view_image", "wait_sessions", "write_stdin"]

const STATIC = {
  "user-agent": "TraeClient/TTNet", "accept": "*/*",
  "x-app-id": "6eefa01c-1036-4c7e-9ca5-d891f63bfcd8",
  "x-app-version": "3.4.44", "x-app-version-code": "20261222", "app-version": "3.4.44",
  "x-ide-version": "3.4.44", "x-ide-version-code": "20261222", "x-ide-version-type": "stable",
  "x-device-brand": "PC", "x-device-type": "windows", "x-device-cpu": "Intel", "x-os-version": "Windows 11 Pro",
  "x-user-region": "CN", "x-agent-host-type": "0", "x-bridge-transport": "aha", "x-harness": "1",
  "x-lgw-req-sdk-type": "3", "x-trae-exec-review-capability": "exec_review_v1",
  "x-lscbd-aid": "787976", "x-lscbd-platform": "windows", "x-ss-dp": "787976",
  "package-type": "stable_cn", "x-neptune": "-11|50:51:59:00:09",
}

const VARS_BASE = {
  agent_name: "Agent", agent_type: "solo_agent", is_solo_mode: true, is_in_chat_mode: false,
  is_in_plan_v2: true, finish_tool_name: "finish", response_can_be_text: true,
  native_function_call: true, is_auto_mode: false, powered_by: "", date: "", current_time: "",
  user_timezone: "Asia/Shanghai", workspace_folder: "", workspace_folders: "", workspace_rule: "",
  global_rule: "", left_turns: null, enable_multi_agent_reader: false, sub_agents: null,
  parent_agent_instruction: null, user_auto_run_prompt: null, custom_agent_prompt: null,
  system_type: "Windows", locale: "zh-cn", language_settings: "zh-cn", environment_context: "",
  os_version: "Windows 11 Pro", available_commands: null, actived_environments: "",
  supported_environments: "", init_env_enabled: "true", has_terminal_info: true,
  max_terminals_count: 5, available_terminals_count: 0,
  available_terminals: "<available_terminal>\nNo available terminals. Running command will automatically create a new terminal.\n</available_terminal>",
  terminal_shell_type: "powershell7+", memory_info: null, project_chat_memory_folder: "",
  chat_memory_folder: "", project_id_for_chat_memory: "", enable_chat_memory_with_history: false,
  enable_todo_list: true, empty_todo_list: true, current_filename: "", brand: "Trae",
  hash_workspace: false, hash_code: 0, hash_file: 0, hash_folder: 0, is_command: false,
  identifier: "", is_inline_chat: false, badge_clickable: true, workspace_path: "",
  file_path: null, is_workspace_folder_changed: false, is_worktree: false, home_dir: "",
  unique_user_id: "", workspace_id: "", user_data_dir: "", skills_dir: null,
  vm_session_base_dir: null, work_dir: null, upload_dir: null, design_libraries_dir: null,
  enable_terminal_tool: null, enable_plan_mode: null, language: "", raw_input: "", input: "",
  doc_type: "", sandbox_mode_enabled: "true", sandbox_filesystem_config: "",
  sandbox_network_config: null, ralph_loop_context: null, is_scheduled_task: null,
}

function renderVariables({ uid, model, prompt, system, nativeTools }) {
  const now = new Date(Date.now() + 8 * 3600e3)
  const y = now.getUTCFullYear()
  const m = String(now.getUTCMonth() + 1).padStart(2, "0")
  const d = String(now.getUTCDate()).padStart(2, "0")
  const week = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][now.getUTCDay()]
  return JSON.stringify({ ...VARS_BASE,
    native_function_call: !!nativeTools,
    powered_by: model, date: y + "-" + m + "-" + d,
    current_time: "" + y + m + d + " 00:00:00, " + week,
    custom_agent_prompt: system || null, unique_user_id: uid || "",
    raw_input: prompt, input: prompt })
}

function part(m) {
  if (typeof m.content === "string") return m.content
  if (Array.isArray(m.content)) return m.content.filter(p => p?.type === "text").map(p => p.text || p.content || "").join("\n")
  return ""
}

export function splitMessages(messages) {
  const list = Array.isArray(messages) ? messages : []
  const system = list.filter(m => m.role === "system" || m.role === "developer").map(part).filter(Boolean).join("\n\n")
  const blocks = []
  for (const m of list) {
    if (m.role === "system" || m.role === "developer") continue
    const text = part(m)
    if (m.role === "assistant") {
      let out = "Assistant:"
      if (text) out = "Assistant: " + text
      for (const call of m.tool_calls || []) {
        const fn = call.function || {}
        const args = typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments ?? {})
        out += `\n[Assistant called tool ${fn.name || call.name || ""} (call_id=${call.id || ""}) with arguments: ${args}]`
      }
      blocks.push(out)
    } else if (m.role === "tool" || m.role === "function") {
      blocks.push(`Tool result (call_id=${m.tool_call_id || ""}${m.name ? ", name=" + m.name : ""}):\n${text}`)
    } else {
      blocks.push("User: " + text)
    }
  }
  if (!blocks.length) throw new Error("messages must contain a non-system message")
  return { prompt: blocks.join("\n\n"), system }
}

export async function chatStream({ cred, at, payload, fetchImpl, signal, nativeTools, extraSystem }) {
  const model = String(payload.model || "glm-5.3-flash").replace(new RegExp("^" + ID + "/"), "")
  const convId = objectId()
  const sid = hex(12)
  const inputId = hex(12)
  let { prompt, system } = splitMessages(payload.messages)
  system = [system, extraSystem].filter(Boolean).join("\n\n")
  const useNative = !!nativeTools
  const query = JSON.stringify([{ type: "text", data: { content: prompt } }])
  const rawRules = system ? [{ file_path: "SYSTEM_INSTRUCTIONS.md", content: system, rule_type: "always_apply" }] : []
  const body = {
    is_custom_model: false, provider: "",
    conversation_id: convId, session_id: sid,
    user_id: cred.uid || "", device_id: cred.device,
    ide_version: "3.4.44", plugin_channel: "stable_cn",
    agent_type: "solo_agent", function: "solo_agent",
    config_name: model, model_name: model, config_source: 1, agent_version: "v3",
    mode_type: 0, is_solo_mode: true, session_type: "side_chat",
    permission_profile_id: "full_access",
    query,
    user_input: {
      id: inputId,
      messages: [{ type: "text", text_content: prompt }],
      query,
    },
    history_id_list: [],
    available_tool_list: TOOLS,
    mcp_tool_list: [], mcp_tool_name: {},
    render_context: { variables: renderVariables({ uid: cred.uid, model, prompt, system, nativeTools: useNative }), references: {} },
    skill_list: [], raw_rules: rawRules, mcp_folder_base_path: "",
    extra: { auth_token: at, user_scope: "marscode" },
    extra_config: {
      disable_parallel_agent: true, enable_todo_list: true, enable_core_memory: false,
      enable_init_command_user_config: false, enable_chat_memory_user_config: false,
      enable_cloud_memory_client_config: false, disable_exit_plan_mode_tool: true,
      hooks_configured: false, enable_ask_user_question_tool_user_config: true,
    },
    access_type: 0, request_seq: 1,
    enable_decouple_model_extra_config: true, reasoning_effort_level: "high",
    skill_list_changed: false, history_message_limit: 1000,
  }
  const sealed = await sealBody(body)
  const trace = hex(16)
  const headers = {
    ...STATIC,
    "content-type": "application/json",
    authorization: "Cloud-IDE-JWT " + at,
    "x-cloudide-token": at,
    "x-ide-token": at,
    "x-uid": cred.uid || "",
    accept: "text/event-stream",
    "request-traffic-type": "prod",
    "x-plugin-channel": "stable_cn",
    "x-trae-request-id": hex(16),
    "x-device-id": cred.device,
    "x-machine-id": cred.machine,
    "x-request-pin": sealed.pin,
    "x-requested-at": sealed.ts,
    "x-requested-at-ms": String(Date.now()),
    "x-request-id": "req_" + hex(12),
    "x-custom-trace-id": trace,
    "traceparent": "00-" + trace + "-" + hex(8) + "-01",
    "x-flow-traceparent": "04-" + trace + "-" + hex(8) + "-01",
    referer: AGENT + "/api/agent/v3/create_agent_task",
  }
  const response = await fetchImpl(AGENT + "/api/agent/v3/create_agent_task", {
    method: "POST", headers, body: sealed.payload, signal, redirect: "error",
  })
  if (!response.ok) {
    const text = await response.text().catch(() => "")
    let code = ""
    try { code = String(JSON.parse(text)?.code ?? "") } catch { /* 非 JSON */ }
    const err = new Error("Trae 上游 " + response.status + (code ? " [" + code + "]" : "") + " " + text.slice(0, 200))
    err.status = response.status
    throw err
  }
  return { response, model }
}

// 把 create_agent_task 的 SSE 逐帧转成 OpenAI chat.completion.chunk
export async function* toOpenAI(response, model, id) {
  const reader = response.body.getReader()
  const dec = new TextDecoder()
  let buf = "", ev = "", data = [], sent = false
  const emit = (obj) => { sent = true; return obj }
  const flush = () => {
    const name = ev.trim()
    const raw = data.join("\n").trim()
    ev = ""; data = []
    if (!raw) return null
    let m = null
    try { m = JSON.parse(raw) } catch { return null }
    if (name === "thought") {
      const r = m.reasoning_content || ""
      const t = m.thought || ""
      return (r || t) ? emit({ choices: [{ index: 0, delta: { ...(r ? { reasoning_content: r } : {}), ...(t ? { content: t } : {}) } }] }) : null
    }
    if (name === "output" || name === "message") {
      const t = m.response || m.content || ""
      return t ? emit({ choices: [{ index: 0, delta: { content: t } }] }) : null
    }
    if (name === "error") {
      const msg = m.message || m.msg || (m.error && (m.error.message || m.error)) || "上游错误"
      throw Object.assign(new Error("Trae：" + String(msg)), { status: 429 })
    }
    if (name === "turn_completion" || name === "done" || name === "chat_done") {
      const reason = String(m.finish_reason || m.stop_reason || "stop")
      return emit({ choices: [{ index: 0, delta: {}, finish_reason: reason === "end_turn" ? "stop" : reason }] })
    }
    return null
  }
  for (;;) {
    const { value, done } = await reader.read()
    if (value) buf += dec.decode(value, { stream: true })
    let idx
    while ((idx = buf.indexOf("\n")) >= 0) {
      let line = buf.slice(0, idx); buf = buf.slice(idx + 1)
      if (line.endsWith("\r")) line = line.slice(0, -1)
      if (line === "") {
        const chunk = flush()
        if (chunk) {
          yield { id, model, created: Math.floor(Date.now() / 1000), object: "chat.completion.chunk", ...chunk }
          if (chunk.choices?.[0]?.finish_reason) return
        }
        continue
      }
      if (line.startsWith("event:")) ev = line.slice(6)
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""))
    }
    if (done) break
  }
  if (buf || ev || data.length) {
    if (buf && !buf.endsWith("\n")) data.push(buf)
    const chunk = flush()
    if (chunk) yield { id, model, created: Math.floor(Date.now() / 1000), object: "chat.completion.chunk", ...chunk }
  }
}
