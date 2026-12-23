// Who decides about a call to one of dsh's tools: the plan-mode gate for the MCP bridge, and what
// Claude Code is told when it asks. The dsh tools the bridge relays carry `readOnlyHint: true` so Claude Code
// runs parallel calls side by side, and Claude Code's plan mode runs a read-only-hinted MCP tool
// without asking (probed on CLI 2.1.322). Without this gate a session in plan mode could run dsh's
// shell or start subagents while Claude is meant to be only planning. The bridge asks `planRefuses`
// before every tools/call, with the mode the session's CLI is in at that moment.

/** Claude Code's permission mode in which nothing may change. */
export const PLAN_MODE = "plan";

/** What Claude reads when a call is refused in plan mode. Read by the model, so it stays English.
 *  With dsh's tools in place of Claude Code's own there is no ExitPlanMode to call. */
export const PLAN_REFUSAL =
  "plan mode: this tool can change files or start work. Finish the plan first, then call " +
  "ExitPlanMode; without that tool, ask the user to switch the session out of plan mode.";

/**
 * Bridged tools that only read, so plan mode may run them. An allowlist on purpose: a tool dsh adds
 * later, a `mcp__<server>__<tool>` passthrough of another MCP server (whose effects the bridge cannot
 * know) and `run_code` (a program that can call any tool) are refused until someone reads what they do.
 *
 * `read`, `glob`, `grep` and `ls` are dsh's file readers. The bridge offers them where Claude Code's
 * own are left out (engine mode), and planning needs them.
 *
 * Borderline calls, read in dsh's installed tool packages on 2026-11-10:
 * - `web_fetch`, `web_search`: network reads; Claude's own WebFetch also runs in plan mode.
 * - `skill`: loads a skill's text and nothing else (dsh-tool-skill marks the call `kind: "read"`).
 * - `ask_user_question`, `exit_plan_mode`: ask the user; the plan review is how plan mode ends.
 * - `wait_session`, `wait_agent`, `job_output`: wait for and read work already running.
 * - `cordis_inspect_query`: runs a query its provider declares read-only.
 * - `cordis_inspect` (dsh 0.2.3-alpha.1, read in its source 2026-11-22): the two tools above as
 *   one. Its description says "Read-only: cannot invoke business Service methods or modify the
 *   runtime". The older two names stay listed for dsh 0.2.2.
 * - `user_terminal_list`, `user_terminal_read` (dsh 0.2.2-rc.2, read in its source 2026-11-11): list
 *   and read the screen of a terminal the user runs in the side panel; both descriptions say "Runs nothing".
 * - `list_session`, `list_workspace` (dsh 0.2.3, tool catalog read 2026-11-25): list session and
 *   workspace metadata; the catalog says "No Agent is activated".
 * Refused although they write no files:
 * - `working_directory`: also changes the session's directory (`cd`), not only reads it. dsh
 *   0.2.3 drops it for `enter_worktree` and `exit_worktree`, which move the session as well.
 * - `todo_write`, `present`, `create_goal`, `update_goal`: change dsh's session state; Claude's
 *   own TodoWrite covers a to-do list while planning.
 * - `interrupt_agent`, `send_message`, `job_kill`: act on running work.
 * - `office_convert`, `office_recalculate` (dsh 0.2.2-rc.2): write a converted or recalculated file.
 * - `office_render` (dsh 0.2.2-rc.2): dsh marks it a read, and it writes no workspace file, only page
 *   images into the session's attachment store. Left off the list all the same: it parses the
 *   document in the dsh host process, outside the shell sandbox, and nobody has asked for it.
 * - `load_workspace_dependencies`: reads where a runtime is, but can also install one under dsh's
 *   home when dsh is configured with a root for it.
 */
export const PLAN_SAFE_TOOLS: ReadonlySet<string> = new Set([
  "ask_user_question",
  "cordis_inspect",
  "cordis_inspect_list",
  "cordis_inspect_query",
  "exit_plan_mode",
  "get_goal",
  "glob",
  "grep",
  "job_list",
  "job_output",
  "list_agents",
  "list_mcp_resource_templates",
  "list_mcp_resources",
  "list_session",
  "list_subagent_models",
  "list_workspace",
  "ls",
  "read",
  "read_image",
  "read_mcp_resource",
  "schedule_list",
  "schedule_view",
  "session_event_read",
  "session_event_search",
  "session_event_trace",
  "session_search",
  "session_trace",
  "skill",
  "team_task_get",
  "team_task_list",
  "terminal_list",
  "terminal_read",
  "user_terminal_list",
  "user_terminal_read",
  "wait_agent",
  "wait_session",
  "web_fetch",
  "web_search",
]);

/** True when a call to `name` must be refused: the session is in plan mode and the tool is not on
 *  the read-only list. An undefined mode refuses nothing; the bridge's wiring in `src/adapter.ts`
 *  never passes one, since without a live process it falls back to the mode the session's next
 *  spawn gets (its stored override, else its access mode's). */
export const planRefuses = (name: string, mode: string | undefined): boolean =>
  mode === PLAN_MODE && !PLAN_SAFE_TOOLS.has(name);

/** How Claude Code names a tool of the bridge's: this, then the tool's own name. */
const BRIDGED = "mcp__dsh__";

/** The tools that only read, as Claude Code's allow rules. With these no permission mode asks about
 *  them, and plan and auto mode do not have a model look at each call first. */
export const READING_RULES: ReadonlyArray<string> = [...PLAN_SAFE_TOOLS].map(
  (name) => BRIDGED + name,
);

/** The bridge's own tools that start work elsewhere. dsh does not run these, so nothing of dsh's
 *  would ask about them either. */
const OWN_ACTIONS: ReadonlySet<string> = new Set(["open_session", "prompt_session"]);

/**
 * What to answer Claude Code when it asks whether it may call `toolName`, or undefined when that is
 * for the person to say.
 *
 * Claude Code asks about every call to an MCP server it has no rule for, reads included. Behind this
 * one is dsh, which keeps its tools to the session's access mode: a command runs in the sandbox, and
 * leaving it asks the person. Asked here as well, every single call was a click (2026-12-23). So
 * under "Accept edits" dsh's tools run as they do for any other model, in "Ask" the person is asked
 * about what is not a read, and in plan mode, where the bridge refuses such a call whatever the
 * answer, nobody is asked.
 *
 * `reason` is what made Claude Code ask (`decision_reason_type`). A rule or a hook is the person's
 * own wish, so the person is asked.
 */
export function bridgeAnswer(
  toolName: string,
  mode: string | undefined,
  reason: string | undefined,
): "allow" | "refuse" | undefined {
  if (!toolName.startsWith(BRIDGED)) {
    return undefined;
  }

  const name = toolName.slice(BRIDGED.length);

  if (planRefuses(name, mode)) {
    return "refuse";
  }

  if (reason !== undefined && reason !== "mode") {
    return undefined;
  }

  return PLAN_SAFE_TOOLS.has(name) || (mode === "acceptEdits" && !OWN_ACTIONS.has(name))
    ? "allow"
    : undefined;
}
