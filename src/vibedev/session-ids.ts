// The session ids FK Claude's conversations go by on the VibeDev account. Claude Code names two ids
// with every request: the conversation's session id, and a device id it makes once for a config
// folder. An upstream that sees one session id under two device ids can refuse it, and from then on
// everything that device sends (403 `fixed_session_device_flip`, 2026-12-23: a conversation begun in
// the person's own Claude Code went on here under the same id). FK Claude's folder has a device id of
// its own, so a conversation has a session id of its own here, and a new one when the device id is
// another.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { claudeSessionId, uuidOf } from "../adapter/transcript-watch.js";
import { isRec, stringOf } from "../decode.js";
import { serialQueue, writeJson } from "../state.js";

/** The time one device id was in use: a hash of it, once Claude Code has made it, and what the
 *  session ids used with it are made from. */
interface Era {
  seed: string;
  device?: string;
}

/** The eras `text` lists, newest first, or undefined when it lists none. */
function erasIn(text: string): Array<Era> | undefined {
  const stored: unknown = JSON.parse(text);

  const listed: ReadonlyArray<unknown> =
    isRec(stored) && Array.isArray(stored.eras) ? stored.eras : [];

  const eras = listed.flatMap((entry): Array<Era> => {
    const seed = isRec(entry) ? stringOf(entry.seed) : undefined;
    const device = isRec(entry) ? stringOf(entry.device) : undefined;

    if (seed === undefined) {
      return [];
    }

    return [device === undefined ? { seed } : { seed, device }];
  });

  return eras.length > 0 ? eras : undefined;
}

/** `eras` once Claude Code's device id is `device`, empty for one it has yet to make. The first
 *  request makes it, so an era without one takes it; any other change starts a new era. */
function erasWith(eras: ReadonlyArray<Era>, device: string): ReadonlyArray<Era> {
  const [now, ...earlier] = eras;

  if (now !== undefined && (now.device ?? "") === device) {
    return eras;
  }

  if (now !== undefined && now.device === undefined) {
    return [{ ...now, device }, ...earlier];
  }

  return [device === "" ? { seed: randomUUID() } : { seed: randomUUID(), device }, ...eras];
}

/** The session ids of one config folder. What they are made from is kept in that folder, beside the
 *  device id, so whoever empties it starts over with both. */
export class SessionIds {
  private readonly file: string;
  private readonly claudeJson: string;
  private readonly queue = serialQueue();
  private held: ReadonlyArray<Era> | undefined;

  /** Name the two files in `configDir`; nothing is read before an id is asked for. */
  constructor(configDir: string) {
    this.file = join(configDir, "fk-claude-sessions.json");
    this.claudeJson = join(configDir, ".claude.json");
  }

  /** Every id the conversation of a dsh session has had here, the one in use first. */
  of(sessionId: string): Array<string> {
    this.held ??= this.stored() ?? [{ seed: randomUUID() }];

    return this.held.map(({ seed }) => uuidOf(`fk-claude:${seed}:${sessionId}`));
  }

  /** Make the ids in use those of the device id Claude Code sends now. Awaited before a conversation
   *  is started or gone on with. */
  settle(): Promise<void> {
    return this.queue(async () => {
      const stored = this.stored();
      const eras = stored ?? this.held ?? [{ seed: randomUUID() }];
      const device = await this.device();
      const now = device === undefined ? eras : erasWith(eras, device);

      this.held = now;

      if (now !== stored) {
        // The conversations beside it are this user's alone, whoever makes the folder.
        await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
        await writeJson(this.file, { eras: now }, { mode: 0o600 });
      }
    });
  }

  /** What the folder keeps, or undefined before the first conversation. */
  private stored(): Array<Era> | undefined {
    try {
      return erasIn(readFileSync(this.file, "utf8"));
    } catch {
      return undefined;
    }
  }

  /** A hash of the device id in Claude Code's own file: empty when it has yet to make one, undefined
   *  when the file cannot be read just now, which says nothing about the device. */
  private async device(): Promise<string | undefined> {
    try {
      const own: unknown = JSON.parse(await readFile(this.claudeJson, "utf8"));
      const id = isRec(own) ? stringOf(own.userID) : undefined;

      return id ? createHash("sha256").update(id).digest("hex").slice(0, 16) : "";
    } catch (error) {
      return error instanceof Error && "code" in error && error.code === "ENOENT" ? "" : undefined;
    }
  }
}

/** The ids of every config folder of this process; a mount made again goes on with its folder's. */
const folders = new Map<string, SessionIds>();

/** The session ids of the config folder `configDir`. */
export function sessionIdsAt(configDir: string): SessionIds {
  const ids = folders.get(configDir) ?? new SessionIds(configDir);

  folders.set(configDir, ids);

  return ids;
}

/** Every id a dsh session's Claude transcript can be under, the one in use first (`claudeIdOf`):
 *  those it has had on the VibeDev account, the one made from dsh's id alone (FK Claude's too, up to
 *  0.1.3), and dsh's own, for a session opened from a Claude Code transcript. */
export const transcriptIds = (
  sessionId: string,
  claudeIdOf: (id: string) => string,
): Array<string> => [
  ...new Set([
    claudeIdOf(sessionId),
    ...[...folders.values()].flatMap((ids) => ids.of(sessionId)),
    claudeSessionId(sessionId),
    sessionId,
  ]),
];
