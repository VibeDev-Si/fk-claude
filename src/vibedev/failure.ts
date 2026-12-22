// What a failed turn says on the VibeDev account. Claude Code wraps the answer it got in words of its
// own ("API Error: 503 … check https://status.claude.com."), which send a VibeDev user to the wrong
// place: what answered is the relay or the VibeDev gateway.
import { serverText } from "../locale.js";
import type { ServerKey } from "../locale.js";

/** Claude Code's sentence around an error answer: its status, then what the answer said. */
const API_ERROR = /^(?:Failed to authenticate\. )?API Error: (\d{3}) (.*)$/s;

/** What Claude Code adds to a 5xx: that Anthropic's status page may know more. */
const STATUS_PAGE = /\.? This is a server-side issue, usually temporary.*$/s;

/** The relay's own sentences (relay.ts), which say what to do as they stand. */
const RELAY_SAYS: ReadonlyArray<ServerKey> = [
  "relayNoAccount",
  "relaySignedOut",
  "relayNoToken",
  "relayKeyRefused",
  "relayLoginRefused",
  "relayUnreachable",
];

/** Whether `text` is Claude Code reporting an error answer. */
export const reportsApiError = (text: string): boolean => API_ERROR.test(text);

/** Claude Code's `message` about an error answer in the words a person needs: the relay's own
 *  sentence alone, or what the gateway said, named as the gateway's. Any other message as it is. */
export function vibedevFailure(message: string): string {
  const [, status, said] = API_ERROR.exec(message) ?? [];

  if (status === undefined || said === undefined) {
    return message;
  }

  const detail = said.replace(STATUS_PAGE, "");
  // Up to the first placeholder, whose value differs from one failure to the next.
  const ours = RELAY_SAYS.some((key) => detail.startsWith(serverText(key).split("{")[0] ?? ""));

  return ours ? detail : serverText("gatewayRefused", { status, detail });
}
