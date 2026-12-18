"use client";

import { FormEvent, useEffect, useState } from "react";

import { SalonflowLogo } from "@/components/brand/salonflow-logo";
import { Button } from "@/components/ui/button";

export default function SetupPage() {
  const [open, setOpen] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/setup")
      .then((response) => response.json())
      .then((body: { open?: boolean }) => {
        if (!cancelled) setOpen(Boolean(body.open));
      })
      .catch(() => {
        if (!cancelled) setError("Setup konnte nicht geprüft werden.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const response = await fetch("/api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: form.get("email"),
        name: form.get("name"),
        password: form.get("password"),
        token: form.get("token") || undefined,
      }),
    }).catch(() => null);
    setPending(false);
    if (!response?.ok) {
      const body = await response?.json().catch(() => null);
      setError(typeof body?.error === "string" ? body.error : "Setup konnte nicht gespeichert werden.");
      if (response?.status === 409) setOpen(false);
      return;
    }
    setDone(true);
    setOpen(false);
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-6" data-testid="page-setup">
      <SalonflowLogo variant="lockup" href={null} priority className="pt-2" />
      <div className="rounded-xl border border-border bg-card p-6 shadow-panel">
        <h1 className="font-display text-3xl tracking-tight">Ersteinrichtung</h1>
        {open === null && !error ? <p className="mt-3 text-sm text-muted-foreground">Setup wird geprüft…</p> : null}
        {error && !open ? <p role="alert" className="mt-3 text-sm text-destructive">{error}</p> : null}
        {open === false && !done ? (
          <p className="mt-3 text-sm" data-testid="setup-closed">
            Ein Inhaber ist bereits eingerichtet. Das Setup ist deaktiviert.
          </p>
        ) : null}
        {done ? (
          <p className="mt-3 text-sm">
            Das Inhaberkonto ist angelegt.{" "}
            <a className="font-semibold underline" href="/anmelden">
              Zur Anmeldung
            </a>
          </p>
        ) : null}
        {open ? (
          <form className="mt-4 space-y-3" onSubmit={onSubmit}>
            <p className="text-sm text-muted-foreground">
              Nur solange noch kein Konto existiert. In der Produktion ist zusätzlich das Setup-Token nötig.
            </p>
            <label className="block text-sm">
              Name
              <input name="name" required minLength={2} className="mt-1 h-11 w-full rounded-md border border-input px-3" data-testid="setup-name" />
            </label>
            <label className="block text-sm">
              E-Mail
              <input name="email" type="email" required autoComplete="username" className="mt-1 h-11 w-full rounded-md border border-input px-3" data-testid="setup-email" />
            </label>
            <label className="block text-sm">
              Passwort
              <input name="password" type="password" required minLength={12} autoComplete="new-password" className="mt-1 h-11 w-full rounded-md border border-input px-3" data-testid="setup-password" />
            </label>
            <label className="block text-sm">
              Setup-Token
              <input name="token" autoComplete="off" className="mt-1 h-11 w-full rounded-md border border-input px-3" data-testid="setup-token" />
            </label>
            {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
            <Button type="submit" disabled={pending} className="min-h-11 w-full" data-testid="setup-submit">
              {pending ? "Wird gespeichert…" : "Inhaber anlegen"}
            </Button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
