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
          <Button type="submit" disabled={pending} data-testid="login-submit">
            {pending ? "Anmeldung läuft …" : "Anmelden"}
          </Button>
        </form>
      </div>
    </div>
  );
}
