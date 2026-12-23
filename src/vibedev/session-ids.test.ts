// The session ids of FK Claude's conversations: its own, the same from one start to the next, and
// never used with two device ids.
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeSessionId } from "../adapter/transcript-watch.js";
import { tempDir } from "../test-tmp.js";
import { SessionIds, sessionIdsAt, transcriptIds } from "./session-ids.js";

const dir = tempDir("omc-session-ids-");
const claudeJson = join(dir, ".claude.json");

/** Claude Code's own file, with the device id it has. */
const device = (id: string) => writeFileSync(claudeJson, JSON.stringify({ userID: id }));

/** The ids of one dsh session as a dsh that was just started has them before a message. */
const ids = async (sessionId = "s1") => {
  const fresh = new SessionIds(dir);

  await fresh.settle();

  return fresh.of(sessionId);
};

// The first message ever: Claude Code makes its device id with that request, not before.
const first = await ids();

assert.equal(first.length, 1);

assert.match(
  first[0] ?? "",
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
);

assert.ok(!first.includes(claudeSessionId("s1")), "not the id the person's own Claude Code uses");

assert.notDeepEqual(await ids("s2"), first, "one id for each conversation");

assert.deepEqual(await ids(), first, "the same after a restart");

device("device-a");

assert.deepEqual(await ids(), first, "its own first request made that one");

assert.deepEqual(await ids(), first);

assert.ok(!readFileSync(join(dir, "fk-claude-sessions.json"), "utf8").includes("device-a"));

// A file that is being written, or is broken, says nothing about the device.
writeFileSync(claudeJson, '{"userID":');

assert.deepEqual(await ids(), first);

device("device-a");

assert.deepEqual(await ids(), first);

// Another device id: another session id, and the one before is still known.
device("device-b");

const second = await ids();

assert.deepEqual(second.slice(1), first);

assert.notEqual(second[0], first[0]);

// The device id removed: the next request makes a new one, so the session id changes before it.
rmSync(claudeJson);

const third = await ids();

assert.deepEqual(third.slice(1), second);

assert.deepEqual(await ids(), third, "once");

device("device-c");

assert.deepEqual(await ids(), third);

// A device id that comes back does not bring its session ids back.
device("device-a");

assert.deepEqual((await ids()).slice(1), third);

// Where a transcript can be, the one in use first.
{
  const here = sessionIdsAt(dir);

  assert.equal(sessionIdsAt(dir), here, "one for a folder");
  assert.deepEqual(
    transcriptIds("s1", (id) => here.of(id)[0] ?? ""),
    [...here.of("s1"), claudeSessionId("s1"), "s1"],
  );
}

console.log("vibedev session ids: ok");
