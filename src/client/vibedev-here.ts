// Whether FK Claude on this computer runs on the VibeDev account, and how far the installation of
// its own Claude Code is. One copy per tab: the window that offers the installation, the line above
// the composer and Settings all follow the same one.
import { useEffect, useSyncExternalStore } from "react";
import type { CliStatus } from "../vibedev/cli-install.js";
import { ROUTE, errorText, readJson } from "./shared.js";

/** The answer of `/claude-install`. `needed` is whether turns here wait for the installation; the
 *  rest is absent when this box runs on a Claude login of the person's own. */
export type InstallReply = { needed: boolean } & Partial<CliStatus>;

/** The last answer, and what happened in this tab since. */
export type InstallView = InstallReply & {
  /** The window is called for: an FK Claude model was picked in this tab, and the window was not put
   *  away since. Without that a line above the composer says what is missing. */
  offered: boolean;
  /** The installation this tab followed ended well a moment ago. */
  justDone: boolean;
};

/** How often a running installation is asked about. */
const FOLLOW_MS = 700;

/** How long the good news stays on screen. */
const DONE_MS = 8000;

let view: InstallView | undefined;
let offered = false; // apart from `view`: a model can be picked before the first answer is in
let asking: Promise<void> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const watchers = new Set<() => void>();

/** Replace what the tab shows and tell everything that shows it. */
function show(next: Omit<InstallView, "offered">): void {
  view = { ...next, offered };

  for (const tell of watchers) {
    tell();
  }
}

/** Take in one answer, and keep asking for as long as an installation runs. */
function take(reply: InstallReply): void {
  const justDone = view?.state === "installing" && reply.state === "ready";

  show({ ...reply, justDone });
  clearTimeout(timer);

  if (reply.state === "installing") {
    timer = setTimeout(() => void askInstall(), FOLLOW_MS);
  } else if (justDone) {
    timer = setTimeout(() => show({ ...reply, justDone: false }), DONE_MS);
  }
}

/** Ask where the installation stands; callers that ask together share one request. Never rejects:
 *  an answer that does not come leaves the last one up, and a running installation is asked about
 *  again. */
export function askInstall(): Promise<void> {
  asking ??= (async () => {
    try {
      take(await readJson<InstallReply>(await fetch(`${ROUTE}/claude-install`)));
    } catch {
      if (view?.state === "installing") {
        clearTimeout(timer);
        timer = setTimeout(() => void askInstall(), FOLLOW_MS);
      }
    } finally {
      asking = undefined;
    }
  })();

  return asking;
}

/** Start the installation, or join the one running. Never rejects: a start that did not go through
 *  reads as a failed installation, with its reason. */
export async function startInstall(): Promise<void> {
  show({
    ...view,
    needed: true,
    state: "installing",
    received: 0,
    justDone: false,
  });

  try {
    take(await readJson<InstallReply>(await fetch(`${ROUTE}/claude-install`, { method: "POST" })));
  } catch (error) {
    take({ ...view, needed: true, state: "failed", problem: errorText(error) });
  }
}

/** Call for the window or put it away; a running installation goes on either way. */
function offer(next: boolean): void {
  offered = next;

  if (view) {
    show(view);
  }
}

/** Offer the installation in its window, for a person who just picked an FK Claude model. */
export const offerInstall = (): void => offer(true);

/** Put the window away until an FK Claude model is picked again. */
export const putInstallOff = (): void => offer(false);

/** Ask once for this tab; the disposer stops following. */
export function watchInstall(): () => void {
  void askInstall();

  return () => clearTimeout(timer);
}

/** Whether FK Claude on this computer runs on the VibeDev account, undefined before the server has
 *  said. For code outside React; a component uses `useVibedevHere`. */
export const vibedevHere = (): boolean | undefined =>
  view === undefined ? undefined : view.state !== undefined;

/** Where the installation stands as this tab last heard. */
export const installNow = (): InstallView | undefined => view;

/** Have `tell` called on every change; returns the way out. */
const subscribe = (tell: () => void): (() => void) => {
  watchers.add(tell);

  return () => {
    watchers.delete(tell);
  };
};

/** Read this store while mounted. What may have moved since the last answer (nothing known yet, an
 *  installation someone may have made in another tab) is asked about on mount. */
function useStore<T>(read: () => T): T {
  useEffect(() => {
    if (view?.needed !== false) {
      void askInstall();
    }
  }, []);

  return useSyncExternalStore(subscribe, read);
}

/** Where the installation stands, followed live; undefined before the server has said. */
export const useInstall = (): InstallView | undefined => useStore(installNow);

/** `vibedevHere`, followed live. */
export const useVibedevHere = (): boolean | undefined => useStore(vibedevHere);
