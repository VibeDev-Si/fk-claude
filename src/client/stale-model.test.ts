// A session on a model id the list no longer has is moved to the id it goes by now, once, with the
// effort it had: `opus`, which dsh-oh-my-claude gave its sessions, to the gateway's own id.
import assert from "node:assert/strict";
import { fakeClientCtx } from "../test-context.js";
import { watchStaleModel } from "./settings-card.js";

type Selection = { provider: string; model: string; reasoningEffort?: string };

/** dsh's directory of one session: a class whose methods read its own state, as dsh ships it. */
class Directory {
  readonly asked: Array<Selection> = [];
  readonly store;
  private current: Selection;
  private readonly refused: string | undefined;

  constructor(current: Selection, offered: ReadonlyArray<string>, refused?: string) {
    this.current = current;
    this.refused = refused;
    this.store = {
      subscribe: () => () => {},
      getSnapshot: () => ({
        current: this.current,
        groups: [{ id: "claude-code", models: offered.map((id) => ({ id })) }],
      }),
    };
  }

  async select(selection: Selection): Promise<{ ok: boolean }> {
    this.asked.push(selection);

    if (this.refused !== undefined && selection.reasoningEffort === this.refused) {
      return { ok: false };
    }

    this.current = selection;

    return { ok: true };
  }
}

/** What the watch reads of the page: one session, bound to `directory`. */
const page = (directory: Directory, running: boolean) =>
  fakeClientCtx({
    modelDirectories: { directoryFor: () => directory },
    sessions: {
      list: {
        getSnapshot: () => ({ byId: { s1: { id: "s1", running } } }),
        subscribe: () => () => {},
      },
    },
  });

const GATEWAY = ["claude-opus-5-6", "claude-sonnet-5-5", "claude-haiku-4-5"];
const realFetch = globalThis.fetch;
let state = "direct";

globalThis.fetch = Object.assign(
  async () => Response.json({ models: [{ provider: "claude-code", route: { state } }] }),
  realFetch,
);

/** Watch one session until its reads have settled, and answer what dsh was asked to select. */
const repaired = async (directory: Directory, running = false) => {
  const off = watchStaleModel(page(directory, running), "s1");

  await new Promise<void>((resolve) => {
    setTimeout(resolve, 20);
  });
  off?.();

  return directory.asked;
};

const opus = { provider: "claude-code", model: "opus", reasoningEffort: "max" };
const moved = { provider: "claude-code", model: "claude-opus-5-6" };

assert.deepEqual(await repaired(new Directory(opus, GATEWAY)), [
  { ...moved, reasoningEffort: "max" },
]);

assert.deepEqual(
  await repaired(new Directory({ provider: "claude-code", model: "opus" }, GATEWAY)),
  [moved],
  "none chosen, none sent",
);

assert.deepEqual(
  await repaired(new Directory(opus, GATEWAY, "max")),
  [{ ...moved, reasoningEffort: "max" }, moved],
  "an effort the model does not have leaves the model alone to be selected",
);

// Left as it is: a model still offered, one with no living form, a turn running, a router's list.
assert.deepEqual(await repaired(new Directory({ ...opus, model: "claude-opus-5-6" }, GATEWAY)), []);

assert.deepEqual(await repaired(new Directory({ ...opus, model: "claude-gone-9" }, GATEWAY)), []);

assert.deepEqual(await repaired(new Directory(opus, GATEWAY), true), []);

state = "routed";

assert.deepEqual(await repaired(new Directory(opus, GATEWAY)), []);

globalThis.fetch = realFetch;

console.log("stale-model ok");
