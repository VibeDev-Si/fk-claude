// Settings field for the optional VibeDev gateway API key. The server returns only whether a key
// is stored and its masked hint, so this component never puts the secret back on screen after a
// save.
import { useEffect, useState } from "react";
import { t, useLocale } from "./i18n.js";
import { ROUTE, T, btn, inputStyle, readJson } from "./shared.js";

interface VibedevKeySummary {
  configured: boolean;
  hint?: string;
}

/** Reads only the masked summary the server exposes (never the key). */
const fetchSummary = (): Promise<VibedevKeySummary> =>
  fetch(`${ROUTE}/vibedev-api-key`).then((r) => readJson<VibedevKeySummary>(r));

/** A password box that saves an override key for the VibeDev gateway, plus Clear for the account. */
export function VibedevKeyField() {
  useLocale();
  const [summary, setSummary] = useState<VibedevKeySummary | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;

    void fetchSummary()
      .then((value) => live && setSummary(value))
      .catch(() => live && setSummary(null));

    return () => {
      live = false;
    };
  }, []);

  const save = async (key: string) => {
    setBusy(true);
    setError("");

    try {
      const response = await fetch(`${ROUTE}/vibedev-api-key`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key }),
      });

      if (!response.ok) {
        setError(t("main.settingsUi.vibedevKeyInvalid"));

        return;
      }

      setSummary(await readJson<VibedevKeySummary>(response));
      setDraft("");
    } catch {
      setError(t("main.settingsUi.vibedevKeyFailed"));
    } finally {
      setBusy(false);
    }
  };

  const state =
    summary === null
      ? ""
      : summary.configured
        ? t("main.settingsUi.vibedevKeyUsing", { hint: summary.hint ?? "" })
        : t("main.settingsUi.vibedevKeyUsingAccount");

  return (
    <div
      data-omc-vibedev-key=""
      style={{ display: "grid", gap: 6, fontSize: 13, marginBottom: 12 }}
    >
      <div>{t("main.settingsUi.vibedevKeyTitle")}</div>
      <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.vibedevKeyDesc")}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label={t("main.settingsUi.vibedevKeyAria")}
          placeholder={t("main.settingsUi.vibedevKeyPlaceholder")}
          value={draft}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft.trim() !== "" && !busy) {
              void save(draft.trim());
            }
          }}
          style={{ ...inputStyle, flex: "1 1 260px", minWidth: 0 }}
        />
        <button
          type="button"
          style={btn}
          disabled={busy || draft.trim() === ""}
          onClick={() => void save(draft.trim())}
        >
          {t("main.settingsUi.vibedevKeySave")}
        </button>
        {summary?.configured === true && (
          <button type="button" style={btn} disabled={busy} onClick={() => void save("")}>
            {t("main.settingsUi.vibedevKeyClear")}
          </button>
        )}
      </div>
      {state !== "" && (
        <div data-omc-vibedev-key-state="" style={{ color: T.muted, fontSize: 12 }}>
          {state}
        </div>
      )}
      {error !== "" && (
        <div role="alert" style={{ color: T.err, fontSize: 12 }}>
          {error}
        </div>
      )}
    </div>
  );
}
