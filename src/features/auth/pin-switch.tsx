"use client";

import { FormEvent, useState } from "react";

import { clearDeskCache } from "@/features/calendar/offline-day-cache";

export function PinSwitch() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"switch" | "save">("switch");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    setSaved(false);
    const response = await fetch(mode === "save" ? "/api/auth/pin/setup" : "/api/auth/pin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        mode === "save"
          ? { pin: form.get("pin") }
          : { email: form.get("email"), pin: form.get("pin") },
      ),
    }).catch(() => null);
    if (!response?.ok) {
      setPending(false);
      const body = await response?.json().catch(() => null);
      setError(typeof body?.error === "string" ? body.error : "PIN konnte nicht geprüft werden.");
      return;
    }
    if (mode === "save") {
      setPending(false);
      setSaved(true);
      return;
    }
    await clearDeskCache();
    window.location.assign("/kalender");
  }

  if (!open) {
    return (
      <button
        type="button"
        className="inline-flex min-h-11 items-center rounded-md border border-border px-3 text-xs font-semibold"
        data-testid="pin-switch-open"
        onClick={() => setOpen(true)}
      >
        PIN wechseln
      </button>
    );
  }

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={onSubmit} data-testid="pin-switch-form">
      <div className="flex min-h-11 overflow-hidden rounded-md border border-border">
        <button type="button" className="min-h-11 px-3 text-xs font-semibold" onClick={() => setMode("switch")}>
          Wechseln
        </button>
        <button type="button" className="min-h-11 border-l border-border px-3 text-xs font-semibold" onClick={() => setMode("save")}>
          PIN speichern
        </button>
      </div>
      {mode === "switch" ? (
        <label className="text-xs">
          E-Mail
          <input name="email" type="email" required autoComplete="username" className="mt-1 block h-11 rounded-md border border-input px-2" data-testid="pin-switch-email" />
        </label>
      ) : null}
      <label className="text-xs">
        PIN
        <input
          name="pin"
          inputMode="numeric"
          pattern="\d{4}"
          minLength={4}
          maxLength={4}
          required
          autoComplete="one-time-code"
          className="mt-1 block h-11 w-24 rounded-md border border-input px-2 tracking-[0.3em]"
          data-testid="pin-switch-pin"
        />
      </label>
      <button type="submit" disabled={pending} className="min-h-11 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground" data-testid="pin-switch-submit">
        {mode === "save" ? "Speichern" : "Wechseln"}
      </button>
      <button type="button" className="min-h-11 px-2 text-xs" onClick={() => setOpen(false)}>
        Schließen
      </button>
      {error ? <p role="alert" className="w-full text-xs text-destructive">{error}</p> : null}
      {saved ? <p className="w-full text-xs">PIN gespeichert. Der Wechsel wird im Protokoll vermerkt.</p> : null}
    </form>
  );
}
