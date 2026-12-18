"use client";

import { FormEvent, useState } from "react";

import { SalonflowLogo } from "@/components/brand/salonflow-logo";
import { Button } from "@/components/ui/button";

export default function AnmeldenPage() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setError(null);
    setPending(true);
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: form.get("email"),
        password: form.get("password"),
      }),
    }).catch(() => null);
    if (!response?.ok) {
      setPending(false);
      setError(response?.status === 401 ? "Anmeldung fehlgeschlagen." : "Anmeldung nicht möglich. Bitte erneut versuchen.");
      return;
    }
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel("salonflow-login");
      channel.postMessage("login");
      channel.close();
    }
    window.location.replace("/kalender");
  }

  async function onPin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setError(null);
    setPending(true);
    const response = await fetch("/api/auth/pin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: form.get("pinEmail"),
        pin: form.get("pin"),
      }),
    }).catch(() => null);
    if (!response?.ok) {
      setPending(false);
      const body = await response?.json().catch(() => null);
      setError(typeof body?.error === "string" ? body.error : "PIN-Anmeldung fehlgeschlagen. Nach fünf Fehlversuchen gilt das Passwort.");
      return;
    }
    window.location.replace("/kalender");
  }

  return (
    <div
      className="mx-auto flex w-full max-w-md flex-col items-center gap-6"
      data-testid="page-anmelden"
    >
      <SalonflowLogo variant="lockup" href={null} priority className="pt-2" />
      <div className="w-full rounded-xl border border-border bg-card p-6 shadow-panel">
        <h1 className="font-display text-3xl tracking-tight">Anmelden</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Mit deinem persönlichen SalonFlow-Konto anmelden.
        </p>
        <form className="mt-4 space-y-3" onSubmit={onSubmit}>
          <label className="block text-sm">
            E-Mail
            <input
              name="email"
              type="email"
              required
              autoComplete="username"
              className="mt-1 h-10 w-full rounded-md border border-input px-3"
              data-testid="login-email"
            />
          </label>
          <label className="block text-sm">
            Passwort
            <input
              name="password"
              type="password"
              required
              autoComplete="current-password"
              className="mt-1 h-10 w-full rounded-md border border-input px-3"
              data-testid="login-password"
            />
          </label>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <Button type="submit" disabled={pending} data-testid="login-submit" className="min-h-11">
            {pending ? "Anmeldung läuft …" : "Anmelden"}
          </Button>
        </form>
        <form className="mt-4 space-y-3 border-t border-border pt-4" onSubmit={onPin}>
          <p className="text-sm font-medium">Schnell-PIN</p>
          <label className="block text-sm">
            E-Mail
            <input
              name="pinEmail"
              type="email"
              required
              autoComplete="username"
              className="mt-1 h-11 w-full rounded-md border border-input px-3"
              data-testid="login-pin-email"
            />
          </label>
          <label className="block text-sm">
            Vierstellige PIN
            <input
              name="pin"
              inputMode="numeric"
              pattern="\d{4}"
              minLength={4}
              maxLength={4}
              required
              autoComplete="one-time-code"
              className="mt-1 h-11 w-full rounded-md border border-input px-3 tracking-[0.4em]"
              data-testid="login-pin"
            />
          </label>
          <Button type="submit" disabled={pending} variant="outline" data-testid="login-pin-submit" className="min-h-11 w-full">
            Mit PIN anmelden
          </Button>
        </form>
      </div>
    </div>
  );
}
