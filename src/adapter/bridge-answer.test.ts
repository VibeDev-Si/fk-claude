// Claude Code asks about every call to an MCP server it has no rule for. What becomes of that for
// dsh's tools: answered on the spot where dsh is the one to ask, a dialog where the person is.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import type { ApprovalOutcome } from "../dsh.js";
import { asSessionId } from "../dsh.js";
import { PLAN_REFUSAL, READING_RULES } from "../plan-gate.js";
import {
  fakeAgent,
  fakeClaudeProcess,
  fakePluginContext,
  fakeSession,
  fakeSpec,
  userTurn,
} from "../test-context.js";
import { Translator } from "../translator.js";
import { ClaudeCodeAdapter } from "./class.js";
import { buildArgs } from "./cli.js";
import { Config } from "./config.js";

/** What one question of Claude Code's leads to: whether a person is asked, what Claude hears, and
 *  whether the chat shows a row about it. */
async function ask(tool: string, mode: string, reason?: string) {
  let asked = 0;

  const a = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      agents: {
        get: () => fakeAgent({ session: fakeSession({ id: asSessionId("s-ask") }) }),
      },
      approval: {
        request: async (): Promise<ApprovalOutcome> => {
          asked++;

          return "rejected";
        },
      },
    }),
    Config({}),
  );

  const written: Array<string> = [];

  const proc = fakeClaudeProcess({
    liveMode: mode,
    write: (line: string) => {
      written.push(line);

      return true;
    },
  });

  const options = { ...userTurn("s-ask"), sessionId: asSessionId("s-ask") };
  const prep = { input: null, spec: fakeSpec({}), cwd: "/tmp", args: [], accessMode: "x" };

  const request = {
    subtype: "can_use_tool",
    tool_name: tool,
    input: { command: "ls" },
    tool_use_id: "t1",
    ...(reason === undefined ? {} : { decision_reason_type: reason }),
  };

  let rows = 0;

  for await (const _ of a.handleControl(
    { type: "control_request", request_id: "c1", request },
    options,
    prep,
    proc,
    new Map(),
    new Translator(),
  )) {
    rows++;
  }

  // A dialog's answer is written once it settles.
  for (let i = 0; i < 100 && written.length === 0; i++) {
    await sleep(2);
  }

  const { response } = JSON.parse(written[0] ?? "{}").response;

  return { asked, rows: rows > 0, behavior: response.behavior, message: response.message };
}

const settled = (behavior: string, message?: string) => ({
  asked: 0,
  rows: false,
  behavior,
  message,
});

const put = { asked: 1, rows: true };

// "Accept edits" is dsh's workspace shield: its tools run as for any other model.
for (const tool of ["bash", "write", "edit", "read", "subagent", "run_code", "mcp__notion__add"]) {
  assert.deepEqual(await ask(`mcp__dsh__${tool}`, "acceptEdits"), settled("allow"), tool);
}

// "Ask" means the person, for all that is not a read.
for (const tool of ["read", "grep", "glob", "session_search"]) {
  assert.deepEqual(await ask(`mcp__dsh__${tool}`, "default"), settled("allow"), tool);
}

for (const tool of ["bash", "write", "subagent"]) {
  const { asked, rows } = await ask(`mcp__dsh__${tool}`, "default");

  assert.deepEqual({ asked, rows }, put, tool);
}

// Planning reads. The rest the bridge would refuse after any answer, so nobody is asked.
assert.deepEqual(await ask("mcp__dsh__read", "plan"), settled("allow"));

for (const reason of [undefined, "mode", "rule"]) {
  assert.deepEqual(await ask("mcp__dsh__bash", "plan", reason), settled("deny", PLAN_REFUSAL));
}

// Still the person's to say: their own rule or hook, what the bridge starts in other sessions, and
// every tool that is not dsh's.
for (const [tool, reason] of [
  ["mcp__dsh__bash", "rule"],
  ["mcp__dsh__read", "hook"],
  ["mcp__dsh__open_session", undefined],
  ["mcp__dsh__prompt_session", undefined],
  ["mcp__other__bash", undefined],
  ["Bash", undefined],
] as const) {
  const { asked, rows } = await ask(tool, "acceptEdits", reason);

  assert.deepEqual({ asked, rows }, put, `${tool} ${reason}`);
}

// The reads are allowed from the start, beside what the config allows, wherever the bridge is.
{
  const mcp = { url: "http://127.0.0.1:1/mcp" };
  const config = Config({ allowedTools: ["Bash(git log:*)"] });
  const args = buildArgs({ model: "m", config, mcp });
  const from = args.indexOf("--allowedTools") + 1;

  assert.deepEqual(args.slice(from, from + 1 + READING_RULES.length), [
    "Bash(git log:*)",
    ...READING_RULES,
  ]);
  assert.ok(READING_RULES.includes("mcp__dsh__read"));
  assert.equal(READING_RULES.includes("mcp__dsh__bash"), false);
  assert.equal(buildArgs({ model: "m", config: Config({}) }).includes("--allowedTools"), false);
}

// Plan mode pays for no second opinion on dsh's tools; with Claude Code's own it keeps it.
{
  const mcp = { url: "http://127.0.0.1:1/mcp" };

  const settingsOf = (builtinTools: Array<string>) => {
    const args = buildArgs({ model: "m", config: Config({ builtinTools }), mcp });

    return args.includes("--settings") ? args[args.indexOf("--settings") + 1] : undefined;
  };

  assert.equal(settingsOf(["ToolSearch"]), '{"useAutoModeDuringPlan":false}');
  assert.equal(settingsOf(["default"]), undefined);
}

console.log("bridge answers ok");
