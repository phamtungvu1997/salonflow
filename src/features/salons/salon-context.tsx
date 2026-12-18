"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type SalonOption = { id: string; name: string; city: string };

type SalonContextValue = {
  salons: SalonOption[];
  userName: string;
  activeSalon: SalonOption | null;
  setActiveSalonId: (id: string) => void;
  ready: boolean;
};

const SalonContext = createContext<SalonContextValue | null>(null);

export function SalonProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [salons, setSalons] = useState<SalonOption[]>([]);
  const [userName, setUserName] = useState("");
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [activeSalonId, setActiveSalonId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("salonflow-login");
    channel.onmessage = ({ data }) => {
      if (data === "logout") window.location.replace("/anmelden");
      else if (data === "login") window.location.reload();
    };
    return () => channel.close();
  }, []);

  useEffect(() => {
    let active = true;
    let controller: AbortController | undefined;
    async function loadSalons() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const [response, session] = await Promise.all([
          fetch("/api/salons", { signal, cache: "no-store" }),
          fetch("/api/auth/me", { signal, cache: "no-store" }),
        ]);
        if (!active || signal.aborted) return;
        if (response.status === 401 || session.status === 401) {
          setSalons([]);
          setReady(false);
          window.location.replace("/anmelden");
          return;
        }
        if (!response.ok || !session.ok) throw new Error("session");
        const [body, identity]: [{ salons: SalonOption[] }, { user: { displayName: string } }] =
          await Promise.all([response.json(), session.json()]);
        if (!active || signal.aborted) return;
        setUserName(identity.user.displayName);
        setSalons(body.salons);
        setActiveSalonId((current) => {
          if (current && body.salons.some((s) => s.id === current)) return current;
          const jeannie = body.salons.find((s) => s.id === "salon_jeannie");
          return jeannie?.id ?? body.salons[0]?.id ?? null;
        });
        setFailed(false);
        setReady(true);
      } catch {
        if (active && !signal.aborted) setFailed(true);
      }
    }
    function onVisible() {
      if (!document.hidden) void loadSalons();
    }
    void loadSalons();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pathname, attempt]);

  const value = useMemo<SalonContextValue>(() => {
    const activeSalon =
      salons.find((salon) => salon.id === activeSalonId) ??
      salons.find((salon) => salon.id === "salon_jeannie") ??
      salons[0] ??
      null;
    return { salons, activeSalon, setActiveSalonId, ready, userName };
  }, [salons, activeSalonId, ready, userName]);

  if (!ready || !salons.length) {
    return (
      <div className="grid min-h-dvh place-content-center gap-4 text-center text-sm">
        <p role="status">{failed ? "Anmeldung konnte nicht geprüft werden." :
          ready ? "Kein Salon zugewiesen. Bitte die Salonleitung kontaktieren." : "Anmeldung wird geprüft …"}</p>
        {failed && <button className="underline" onClick={() => retry((n) => n + 1)}>Erneut versuchen</button>}
        {(ready || failed) && <a href="/anmelden" className="underline">Zur Anmeldung</a>}
      </div>
    );
  }
  return <SalonContext.Provider value={value}>{children}</SalonContext.Provider>;
}

export function useSalon() {
  const ctx = useContext(SalonContext);
  if (!ctx) throw new Error("useSalon must be used within SalonProvider");
  return ctx;
}
