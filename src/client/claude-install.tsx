// The installation of FK Claude's own Claude Code, where a person meets it: a window when an FK
// Claude model is picked, a line above the composer once that window was put away, and a notice at
// the top of Settings → FK Claude.
import { useEffect, useRef } from "react";
import { Button, Modal } from "@deepseek-ai/dsh-client-ui-primitives";
import { THIS_BOX_PROVIDER } from "./box-colours.js";
import { t, useLocale } from "./i18n.js";
import { LiveNote } from "./live-note.js";
import { Spark } from "./spark.js";
import {
  ACCENT,
  DOCK_ATTR,
  DOCK_CARD,
  T,
  btn,
  btnPrimary,
  claudeProviderOf,
  openSessionId,
  useSessionRead,
} from "./shared.js";
import type { ClientCtx } from "./shared.js";
import { offerInstall, putInstallOff, startInstall, useInstall } from "./vibedev-here.js";
import type { InstallView } from "./vibedev-here.js";

/** Megabytes as a download page counts them. */
const mb = (bytes = 0): number => Math.round(bytes / 1_000_000);

/** Whether everything has arrived and the program is being unpacked. */
const unpacking = (install: InstallView): boolean =>
  (install.received ?? 0) >= (install.bytes ?? 0) && (install.bytes ?? 0) > 0;

/** The sentence for where the installation stands; "" when there is only the offer to show. */
const progressText = (install: InstallView): string =>
  install.justDone
    ? t("vibedev.installed")
    : install.state === "installing"
      ? unpacking(install)
        ? t("vibedev.unpacking")
        : t("vibedev.downloading", { received: mb(install.received), total: mb(install.bytes) })
      : (install.problem ?? "");

/** How much of the download has arrived; full while the program is unpacked. */
function ProgressBar({ install }: { install: InstallView }) {
  return (
    <progress
      aria-label={t("vibedev.installProgress")}
      value={install.received ?? 0}
      max={Math.max(1, install.bytes ?? 0)}
      style={{ width: "100%", height: 6, accentColor: ACCENT }}
    />
  );
}

/** What it is, what it takes and how far it is: the text of the window and of the Settings notice. */
function InstallText({ install }: { install: InstallView }) {
  const failed = install.state === "failed" || install.state === "unsupported";
  const text = progressText(install);

  return (
    <div style={{ display: "grid", gap: 10, fontSize: 13, lineHeight: "20px", color: T.text }}>
      <div>{t("vibedev.installWhy")}</div>
      {install.state === "installing" ? (
        <ProgressBar install={install} />
      ) : (
        !install.justDone &&
        install.state !== "unsupported" && (
          <div style={{ color: T.muted }}>
            {t("vibedev.installSize", { mb: mb(install.bytes) })}
          </div>
        )
      )}
      {text !== "" && (
        <div
          data-omc-install-state={install.state}
          role={failed ? "alert" : undefined}
          style={{ color: failed ? T.err : T.muted, overflowWrap: "anywhere" }}
        >
          {text}
        </div>
      )}
    </div>
  );
}

/** The window. Closing it in any way puts it off; the download it shows goes on. */
function InstallWindow({ install }: { install: InstallView }) {
  const busy = install.state === "installing";
  const possible = !busy && install.state !== "unsupported";

  return (
    <Modal
      open
      onClose={putInstallOff}
      title={t("vibedev.installTitle")}
      closeLabel={t("close")}
      footer={
        <>
          <Button variant="outline" onClick={putInstallOff}>
            {possible ? t("vibedev.later") : t("close")}
          </Button>
          {possible && (
            <Button
              variant="primary"
              data-omc-install-start=""
              data-modal-autofocus=""
              onClick={() => void startInstall()}
            >
              {install.state === "failed" ? t("vibedev.retry") : t("vibedev.install")}
            </Button>
          )}
        </>
      }
    >
      <div data-omc-install-window="" style={{ display: "grid", gap: 10 }}>
        <InstallText install={install} />
        {busy && <div style={{ color: T.faint, fontSize: 12 }}>{t("vibedev.keepsGoing")}</div>}
      </div>
    </Modal>
  );
}

/** The line above the composer while the window is put away, and for a moment once it is done. */
function InstallLine({ install }: { install: InstallView }) {
  const text = progressText(install) || t("vibedev.lineMissing");
  const possible = install.state === "missing" || install.state === "failed";

  return (
    <div {...{ [DOCK_ATTR]: "1" }} style={DOCK_CARD}>
      <div
        data-omc-install-line={install.state}
        style={{
          boxSizing: "border-box",
          display: "grid",
          gap: 6,
          background: "var(--dsw-specific-tip, var(--dsw-alias-bg-base, transparent))",
          border: "0.5px solid var(--dsw-alias-border-l1, rgba(217,119,87,.4))",
          borderRadius: "12px 12px 0 0",
          padding: "8px 10px",
          fontSize: 13,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Spark size={14} />
          <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{text}</span>
          {/* Only the outcome is read out: the megabytes move every second. */}
          <LiveNote text={install.state === "installing" ? "" : text} />
          {possible && (
            <button
              type="button"
              data-omc-install-start=""
              style={btn}
              onClick={() => void startInstall()}
            >
              {install.state === "failed" ? t("vibedev.retry") : t("vibedev.install")}
            </button>
          )}
        </div>
        {install.state === "installing" && <ProgressBar install={install} />}
      </div>
    </div>
  );
}

/** A session's provider and model as one word to compare, or undefined while dsh has not said. */
const modelOf = (ctx: ClientCtx, sessionId: string): string | undefined => {
  try {
    const picked = ctx.modelDirectories.directoryFor(sessionId).store.getSnapshot().current;

    return picked ? `${picked.provider}\n${picked.model}` : undefined;
  } catch {
    return undefined; // unbound in this tab (see claudeProviderOf)
  }
};

/**
 * Offers the installation to the open session when it runs on FK Claude: in the window first, and
 * in a line above the composer once the person put the window off. Picking a model brings the window
 * back; a session that merely opens on FK Claude does not. Mount one per session (`key`).
 */
export function ClaudeInstallPrompt({ sessionId, ctx }: { sessionId: string; ctx: ClientCtx }) {
  useLocale();
  const install = useInstall();

  const here = useSessionRead(
    ctx,
    sessionId,
    () =>
      openSessionId(ctx) === sessionId && claudeProviderOf(ctx, sessionId) === THIS_BOX_PROVIDER,
  );

  const model = useSessionRead(ctx, sessionId, () => modelOf(ctx, sessionId));
  const before = useRef(model);

  useEffect(() => {
    // From nothing to a model is dsh loading the session, not a choice.
    if (before.current !== undefined && model !== undefined && before.current !== model) {
      offerInstall();
    }

    before.current = model;
  }, [model]);

  if (!here || !install) {
    return null;
  }

  if (install.needed && !install.later) {
    return <InstallWindow install={install} />;
  }

  return install.needed || install.justDone ? <InstallLine install={install} /> : null;
}

/** The same offer in Settings → FK Claude; nothing once it is installed. */
export function ClaudeInstallNotice() {
  useLocale();
  const install = useInstall();

  if (!install || !(install.needed || install.justDone)) {
    return null;
  }

  const possible = install.state === "missing" || install.state === "failed";

  return (
    <div
      data-omc-install-notice={install.state}
      style={{
        display: "grid",
        gap: 10,
        justifyItems: "start",
        border: `1px solid ${T.border}`,
        borderRadius: 12,
        padding: "12px 14px",
        marginBottom: 14,
      }}
    >
      <InstallText install={install} />
      {possible && (
        <button
          type="button"
          data-omc-install-start=""
          style={btnPrimary}
          onClick={() => void startInstall()}
        >
          {install.state === "failed" ? t("vibedev.retry") : t("vibedev.install")}
        </button>
      )}
    </div>
  );
}
