"use client";

import { Calendar, Check, Clock, MapPin, ShieldCheck, User } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

import { berlinToday } from "@/features/calendar/calendar-date";

type PublicService = {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string;
  categoryColor: string;
  durationMinutes: number;
  priceCents: number;
  eligibleStaffIds: string[];
  highlighted: boolean;
};

type PublicStaff = {
  id: string;
  displayName: string;
  color: string;
  sortOrder: number;
  serviceIds: string[];
};

type PublicRules = {
  salonId: string;
  salonName: string;
  city: string;
  phone: string;
  addressLine: string;
  houseNumber: string;
  postalCode: string;
  enabled: boolean;
  language: string;
  bookingOption: "bookings" | "requests";
  customerScope: "all" | "existing";
  allowStaffChoice: boolean;
  staffChoiceRequired: boolean;
  staffFirstStep: boolean;
  assignInOrder: boolean;
  showPrice: boolean;
  showDuration: boolean;
  allowMultiService: boolean;
  highlightTopServices: boolean;
  topServiceIds: string[];
  intervalMinutes: number;
  minNoticeMinutes: number;
  advanceMonths: number;
  preventGaps: boolean;
  allowWaitlist: boolean;
  requestAddress: boolean;
  requestBirthDate: boolean;
  allowNewsletter: boolean;
  showTermsLink: boolean;
  showPrivacyLink: boolean;
  widgetColor: string;
  scheduleView: "week" | "month_week";
  allowCheckAppointments: boolean;
  showCustomAlert: boolean;
  customAlertText: string;
  shareMode: "link" | "button" | "embed";
  buttonPosition: "right" | "left";
};

type PublicSlot = {
  start: string;
  end: string;
  startMinute: number;
  endMinute: number;
  availableStaffIds: string[];
};

type GroupConfirmationGuest = {
  appointmentId: string | null;
  displayName: string;
  serviceName: string;
  staffName: string;
  date: string;
  start: string;
  end: string;
  durationMinutes: number;
  priceCents: number;
  loyaltyLabel?: string | null;
};

type ConfirmationResult = {
  mode: "confirmed" | "request";
  referenceCode: string;
  appointmentId: string | null;
  requestId: string | null;
  salonName: string;
  serviceName: string;
  staffName: string;
  date: string;
  start: string;
  end: string;
  durationMinutes: number;
  priceCents: number;
  loyaltyLabel?: string | null;
  loyaltyPassPath?: string | null;
  bookingGroupId?: string;
  discountPercent?: number;
  totalPriceCents?: number;
  guests?: GroupConfirmationGuest[];
};

type FriendDraft = {
  key: string;
  firstName: string;
  lastName: string;
  serviceId: string;
  staffId: string;
  start: string;
  slots: PublicSlot[];
  loadingSlots: boolean;
};

const GROUP_DISCOUNT_RATE = 0.15;
const GROUP_DISCOUNT_MIN = 3;

function applyGroupDiscountLocal(cents: number): number {
  return Math.round(cents * (1 - GROUP_DISCOUNT_RATE));
}

function formatPriceDe(cents: number): string {
  return `${(cents / 100).toFixed(2).replace(".", ",")} €`;
}

function formatDateDe(dateStr: string): string {
  const [y, m, d] = dateStr.split("-");
  if (!y || !m || !d) return dateStr;
  return `${d}.${m}.${y}`;
}

export function PublicBookingApp({
  token,
  embedded = false,
}: {
  token: string;
  embedded?: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [rules, setRules] = useState<PublicRules | null>(null);
  const [linkInfo, setLinkInfo] = useState<{
    token: string;
    name: string;
    allServices: boolean;
    allStaff: boolean;
  } | null>(null);
  const [services, setServices] = useState<PublicService[]>([]);
  const [staff, setStaff] = useState<PublicStaff[]>([]);

  const [selectedServiceId, setSelectedServiceId] = useState<string>("");
  const [extraServiceId, setExtraServiceId] = useState("");
  const [waitlistIntent, setWaitlistIntent] = useState(false);
  const [selectedStaffId, setSelectedStaffId] = useState<string>("any");
  const [selectedDate, setSelectedDate] = useState<string>(() => berlinToday());
  const [selectedSlot, setSelectedSlot] = useState<string>("");
  const [slots, setSlots] = useState<PublicSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [city, setCity] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [notes, setNotes] = useState("");
  const [discountCode, setDiscountCode] = useState("");
  const [newsletterOptIn, setNewsletterOptIn] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [friends, setFriends] = useState<FriendDraft[]>([]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setFatalError(null);
    try {
      const res = await fetch(`/api/public/booking/${encodeURIComponent(token)}`);
      const body = (await res.json()) as {
        error?: string;
        link?: { token: string; name: string; allServices: boolean; allStaff: boolean };
        rules?: PublicRules;
        services?: PublicService[];
        staff?: PublicStaff[];
      };
      if (!res.ok || !body.rules) {
        setFatalError(body.error ?? "Dieser Buchungslink konnte nicht geladen werden.");
        return;
      }
      setLinkInfo(body.link ?? null);
      setRules(body.rules);
      setServices(body.services ?? []);
      setStaff(body.staff ?? []);
      if (body.rules.allowStaffChoice && body.rules.staffChoiceRequired && body.staff?.[0]) {
        setSelectedStaffId(body.staff[0].id);
      }
    } catch {
      setFatalError("Verbindung fehlgeschlagen. Bitte versuchen Sie es später erneut.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const selectedService = useMemo(
    () => services.find((sv) => sv.id === selectedServiceId) ?? null,
    [services, selectedServiceId],
  );

  // Filter employees compatible with chosen service (or all allowed when staff-first).
  const visibleStaff = useMemo(() => {
    if (!selectedService) return staff;
    return staff.filter((member) => selectedService.eligibleStaffIds.includes(member.id));
  }, [staff, selectedService]);

  // Filter services compatible with chosen employee when staff is chosen first.
  const visibleServices = useMemo(() => {
    if (!selectedStaffId || selectedStaffId === "any") return services;
    return services.filter((sv) => sv.eligibleStaffIds.includes(selectedStaffId));
  }, [services, selectedStaffId]);

  const loadSlots = useCallback(async () => {
    if (!selectedServiceId || !selectedDate) {
      setSlots([]);
      return;
    }
    setLoadingSlots(true);
    try {
      const params = new URLSearchParams({
        date: selectedDate,
        serviceId: selectedServiceId,
        staffId: selectedStaffId || "any",
      });
      const res = await fetch(
        `/api/public/booking/${encodeURIComponent(token)}?${params.toString()}`,
      );
      const body = (await res.json()) as {
        error?: string;
        availability?: { slots: PublicSlot[] };
      };
      if (!res.ok) {
        setSlots([]);
        setSubmitError(body.error ?? null);
        return;
      }
      const nextSlots = body.availability?.slots ?? [];
      setSlots(nextSlots);
      if (selectedSlot && !nextSlots.some((s) => s.start === selectedSlot)) {
        setSelectedSlot("");
      }
    } finally {
      setLoadingSlots(false);
    }
  }, [token, selectedDate, selectedServiceId, selectedStaffId, selectedSlot]);

  useEffect(() => {
    void loadSlots();
  }, [loadSlots]);

  const friendSlotKey = useMemo(
    () =>
      friends
        .map((friend) => `${friend.key}:${friend.serviceId}:${friend.staffId}`)
        .join("|"),
    [friends],
  );

  useEffect(() => {
    let cancelled = false;
    const entries = friendSlotKey
      ? friendSlotKey.split("|").map((entry) => {
          const [key, serviceId, staffId] = entry.split(":");
          return { key, serviceId: serviceId || "", staffId: staffId || "" };
        })
      : [];
    for (const friend of entries) {
      if (!friend.serviceId || !selectedDate) continue;
      void (async () => {
        setFriends((prev) =>
          prev.map((item) =>
            item.key === friend.key ? { ...item, loadingSlots: true } : item,
          ),
        );
        try {
          const params = new URLSearchParams({
            date: selectedDate,
            serviceId: friend.serviceId,
            staffId: friend.staffId || "any",
          });
          const res = await fetch(
            `/api/public/booking/${encodeURIComponent(token)}?${params.toString()}`,
          );
          const body = (await res.json()) as {
            availability?: { slots: PublicSlot[] };
          };
          if (cancelled) return;
          const nextSlots = body.availability?.slots ?? [];
          setFriends((prev) =>
            prev.map((item) =>
              item.key === friend.key
                ? {
                    ...item,
                    slots: nextSlots,
                    loadingSlots: false,
                    start: nextSlots.some((slot) => slot.start === item.start) ? item.start : "",
                  }
                : item,
            ),
          );
        } catch {
          if (cancelled) return;
          setFriends((prev) =>
            prev.map((item) =>
              item.key === friend.key
                ? { ...item, slots: [], loadingSlots: false, start: "" }
                : item,
            ),
          );
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [token, selectedDate, friendSlotKey]);

  const groupPeopleCount = 1 + friends.length;
  const isGroupBooking = groupPeopleCount >= GROUP_DISCOUNT_MIN;
  const friendsReady =
    friends.length === 0 ||
    friends.every(
      (friend) =>
        friend.firstName.trim() &&
        friend.lastName.trim() &&
        friend.serviceId &&
        friend.start,
    );
  const preDiscountCents =
    (selectedService?.priceCents ?? 0) +
    friends.reduce((sum, friend) => {
      const service = services.find((item) => item.id === friend.serviceId);
      return sum + (service?.priceCents ?? 0);
    }, 0);
  const groupTotalCents = isGroupBooking
    ? applyGroupDiscountLocal(selectedService?.priceCents ?? 0) +
      friends.reduce((sum, friend) => {
        const service = services.find((item) => item.id === friend.serviceId);
        return sum + applyGroupDiscountLocal(service?.priceCents ?? 0);
      }, 0)
    : preDiscountCents;

  // Notify parent page when embedded in an iframe so host can adjust height safely.
  useEffect(() => {
    if (!embedded || typeof window === "undefined") return;
    try {
      window.parent?.postMessage(
        {
          type: "salonflow:embed:ready",
          token,
        },
        "*",
      );
    } catch {
      // ignore cross-origin frame restrictions
    }
  }, [embedded, token, confirmation, selectedServiceId, slots.length]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!selectedServiceId || !selectedDate || (!waitlistIntent && !selectedSlot)) {
      setSubmitError("Bitte wählen Sie Leistung, Datum und eine freie Uhrzeit aus.");
      return;
    }
    if (isGroupBooking && !friendsReady) {
      setSubmitError("Bitte für jede Freundin Name, Leistung und Uhrzeit angeben.");
      return;
    }
    if (isGroupBooking && waitlistIntent) {
      setSubmitError("Gruppenbuchungen können nicht auf die Warteliste gesetzt werden.");
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      if (isGroupBooking) {
        const guestsPayload = [
          {
            serviceId: selectedServiceId,
            staffId: rules?.allowStaffChoice ? selectedStaffId : "any",
            date: selectedDate,
            start: selectedSlot,
            firstName,
            lastName,
            email,
            phone,
            notes: notes.trim() || undefined,
          },
          ...friends.map((friend) => ({
            serviceId: friend.serviceId,
            staffId: friend.staffId || "any",
            date: selectedDate,
            start: friend.start,
            firstName: friend.firstName.trim(),
            lastName: friend.lastName.trim(),
            email,
            phone,
          })),
        ];
        const res = await fetch(`/api/public/booking/${encodeURIComponent(token)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            intent: "group",
            guests: guestsPayload,
            discountCode: discountCode.trim() || undefined,
            newsletterOptIn: rules?.allowNewsletter ? newsletterOptIn : false,
            privacyAccepted,
            // Keep under the public API's 120-character idempotency limit while still
            // fingerprinting the same party, day and slot selection for safe retries.
            idempotencyKey: [
              "pg",
              token.slice(-16),
              selectedDate,
              selectedSlot,
              email.trim().toLowerCase().slice(0, 32),
              friends.map((friend) => `${friend.serviceId.slice(-6)}:${friend.start}`).join("_"),
            ]
              .join("|")
              .slice(0, 120),
          }),
        });
        const body = (await res.json()) as {
          error?: string;
          booking?: ConfirmationResult & {
            bookingGroupId?: string;
            totalPriceCents?: number;
            guests?: GroupConfirmationGuest[];
          };
        };
        if (!res.ok || !body.booking) {
          setSubmitError(
            body.error ??
              "Die Gruppenbuchung konnte nicht abgeschlossen werden. Bitte prüfen Sie Ihre Auswahl.",
          );
          return;
        }
        const firstGuest = body.booking.guests?.[0];
        setConfirmation({
          mode: "confirmed",
          referenceCode: body.booking.referenceCode,
          appointmentId: firstGuest?.appointmentId ?? null,
          requestId: null,
          salonName: body.booking.salonName,
          serviceName: firstGuest?.serviceName ?? selectedService?.name ?? "",
          staffName: firstGuest?.staffName ?? "",
          date: firstGuest?.date ?? selectedDate,
          start: firstGuest?.start ?? selectedSlot,
          end: firstGuest?.end ?? "",
          durationMinutes: firstGuest?.durationMinutes ?? selectedService?.durationMinutes ?? 0,
          priceCents: body.booking.totalPriceCents ?? groupTotalCents,
          bookingGroupId: body.booking.bookingGroupId,
          discountPercent: body.booking.discountPercent,
          totalPriceCents: body.booking.totalPriceCents,
          guests: body.booking.guests,
        });
        setFriends([]);
        return;
      }

      const res = await fetch(`/api/public/booking/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          serviceId: selectedServiceId,
          staffId: rules?.allowStaffChoice ? selectedStaffId : "any",
          date: selectedDate,
          start: waitlistIntent ? undefined : selectedSlot,
          intent: waitlistIntent ? "waitlist" : "book",
          firstName,
          lastName,
          email,
          phone,
          addressLine: rules?.requestAddress ? addressLine : undefined,
          postalCode: rules?.requestAddress ? postalCode : undefined,
          city: rules?.requestAddress ? city : undefined,
          birthDate: rules?.requestBirthDate ? birthDate : undefined,
          notes,
          discountCode: discountCode.trim() || undefined,
          newsletterOptIn: rules?.allowNewsletter ? newsletterOptIn : false,
          privacyAccepted,
          idempotencyKey: `pub_${token}_${selectedDate}_${selectedSlot}_${email.trim().toLowerCase()}`,
        }),
      });
      const body = (await res.json()) as {
        error?: string;
        code?: string;
        booking?: ConfirmationResult;
        waitlist?: { id: string };
      };
      if (waitlistIntent && res.ok && body.waitlist) {
        setWaitlistIntent(false);
        setSubmitError(null);
        setConfirmation({
          mode: "request",
          referenceCode: "WARTELISTE",
          appointmentId: null,
          requestId: body.waitlist.id,
          salonName: rules?.salonName ?? "",
          serviceName: services.find((service) => service.id === selectedServiceId)?.name ?? "",
          staffName: "Warteliste",
          date: selectedDate,
          start: "",
          end: "",
          durationMinutes: 0,
          priceCents: 0,
        });
        return;
      }
      if (!res.ok || !body.booking) {
        setSubmitError(
          body.error ?? "Die Buchung konnte nicht abgeschlossen werden. Bitte prüfen Sie Ihre Auswahl.",
        );
        if (res.status === 409) {
          await loadSlots();
        }
        return;
      }
      if (rules?.allowMultiService && extraServiceId && friends.length === 0) {
        const primary = services.find((service) => service.id === selectedServiceId);
        const [hour, minute] = selectedSlot.split(":").map(Number);
        const total = (hour ?? 0) * 60 + (minute ?? 0) + (primary?.durationMinutes ?? 0);
        const extraStart = `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
        const second = await fetch(`/api/public/booking/${encodeURIComponent(token)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            serviceId: extraServiceId,
            staffId: rules.allowStaffChoice ? selectedStaffId : "any",
            date: selectedDate,
            start: extraStart,
            firstName,
            lastName,
            email,
            phone,
            addressLine: rules.requestAddress ? addressLine : undefined,
            postalCode: rules.requestAddress ? postalCode : undefined,
            city: rules.requestAddress ? city : undefined,
            birthDate: rules.requestBirthDate ? birthDate : undefined,
            notes,
            discountCode: discountCode.trim() || undefined,
            newsletterOptIn: false,
            privacyAccepted,
            idempotencyKey: `pub_${token}_${selectedDate}_${extraStart}_${extraServiceId}_${email.trim().toLowerCase()}`,
          }),
        });
        if (!second.ok) {
          const secondBody = (await second.json().catch(() => ({}))) as { error?: string };
          setSubmitError(
            `Die erste Leistung ist gebucht. Die weitere Leistung konnte nicht gespeichert werden: ${secondBody.error ?? "Zeit nicht frei."}`,
          );
        }
      }
      setConfirmation(body.booking);
    } catch {
      setSubmitError("Netzwerkfehler beim Speichern der Buchung.");
    } finally {
      setSubmitting(false);
    }
  }

  const accentColor = rules?.widgetColor || "#18202c";

  if (loading) {
    return (
      <div
        data-testid="public-booking-loading"
        className="flex min-h-[420px] items-center justify-center bg-[#f4f5f7] p-6 text-sm text-slate-600"
      >
        Online-Buchung wird geladen…
      </div>
    );
  }

  if (fatalError || !rules) {
    return (
      <div
        data-testid="public-booking-unavailable"
        className="mx-auto my-10 max-w-lg rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm"
      >
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-700 font-bold">
          !
        </div>
        <h1 className="text-lg font-bold text-slate-900">Buchung derzeit nicht möglich</h1>
        <p data-testid="public-booking-fatal-error" className="mt-2 text-xs text-slate-600">
          {fatalError ?? "Dieser Buchungslink ist nicht verfügbar."}
        </p>
      </div>
    );
  }

  if (confirmation) {
    return (
      <div
        data-testid="public-booking-confirmation"
        className="mx-auto my-6 max-w-xl rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm sm:p-8"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-100 text-emerald-800">
            <Check className="h-6 w-6" />
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              {confirmation.referenceCode === "WARTELISTE"
                ? "Auf der Warteliste"
                : confirmation.mode === "request"
                  ? "Buchungsanfrage eingegangen"
                  : "Termin bestätigt"}
            </span>
            <h1 className="text-lg font-bold text-slate-900">{confirmation.salonName}</h1>
          </div>
        </div>

        <p className="mt-3 text-xs text-slate-600">
          {confirmation.referenceCode === "WARTELISTE"
            ? "Sie stehen auf der Warteliste. Der Salon meldet sich, sobald eine Zeit frei wird. Es ist noch kein Termin im Kalender."
            : confirmation.mode === "request"
              ? "Ihre Terminanfrage wurde im Salon registriert und wird zeitnah geprüft."
              : "Ihr Termin wurde verbindlich im Salon-Kalender eingetragen."}
        </p>

        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
          <div className="flex justify-between">
            <span className="text-slate-500">Referenzcode</span>
            <span data-testid="public-booking-reference" className="font-mono font-bold text-slate-900">
              {confirmation.referenceCode}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Leistung</span>
            <span className="font-semibold text-slate-900">{confirmation.serviceName}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Mitarbeiterin</span>
            <span className="font-semibold text-slate-900">{confirmation.staffName}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Datum & Uhrzeit</span>
            <span className="font-semibold text-slate-900">
              {formatDateDe(confirmation.date)} · {confirmation.start} – {confirmation.end} Uhr
            </span>
          </div>
          {rules.showDuration ? (
            <div className="flex justify-between">
              <span className="text-slate-500">Dauer</span>
              <span className="text-slate-800">{confirmation.durationMinutes} Min.</span>
            </div>
          ) : null}
          {rules.showPrice ? (
            <div className="flex justify-between">
              <span className="text-slate-500">
                {confirmation.guests?.length ? "Gesamtpreis" : "Preis"}
              </span>
              <span className="font-bold text-slate-900">
                {formatPriceDe(confirmation.totalPriceCents ?? confirmation.priceCents)}
              </span>
            </div>
          ) : null}
          {confirmation.loyaltyLabel ? (
            <p className="pt-1 text-[11px] font-medium text-emerald-800" data-testid="public-loyalty-progress">
              {confirmation.loyaltyLabel}
              {confirmation.loyaltyPassPath ? (
                <>
                  {" "}
                  <a className="underline" href={confirmation.loyaltyPassPath}>Stempelkarte</a>
                </>
              ) : null}
            </p>
          ) : null}
          {confirmation.discountPercent ? (
            <p className="pt-1 text-[11px] font-medium text-emerald-800">
              Gruppenrabatt −{confirmation.discountPercent}% angewendet
            </p>
          ) : null}
        </div>

        {confirmation.guests && confirmation.guests.length > 0 ? (
          <ul
            className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-white p-3"
            data-testid="public-group-confirmation-list"
          >
            {confirmation.guests.map((guest, index) => (
              <li
                key={`${guest.displayName}-${guest.start}-${index}`}
                className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
              >
                <p className="font-semibold text-slate-900">{guest.displayName}</p>
                <p className="text-slate-600">
                  {guest.serviceName} · {guest.staffName}
                </p>
                <p className="text-slate-600">
                  {formatDateDe(guest.date)} · {guest.start}–{guest.end} Uhr
                  {rules.showPrice ? ` · ${formatPriceDe(guest.priceCents)}` : ""}
                  {guest.loyaltyLabel ? ` · ${guest.loyaltyLabel}` : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-4 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-[11px] text-slate-500">
          Hinweis: In der Entwicklungsumgebung werden keine externen E-Mails oder SMS versendet; Ihr Termin ist direkt in der SalonFlow-Datenbank gespeichert.
        </div>

        <button
          type="button"
          data-testid="public-booking-book-another"
          onClick={() => {
            setConfirmation(null);
            setSelectedSlot("");
            void loadSlots();
          }}
          style={{ backgroundColor: accentColor }}
          className="mt-5 w-full rounded-xl px-4 py-2.5 text-xs font-bold text-white hover:opacity-95"
        >
          Weiteren Termin buchen
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid={embedded ? "public-booking-embed-root" : "public-booking-page"}
      className={embedded ? "bg-white p-3 sm:p-5" : "min-h-screen bg-[#f4f5f7] py-6 px-3 sm:px-6"}
    >
      <div className="mx-auto max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* Salon header */}
        <div
          style={{ backgroundColor: accentColor }}
          className="px-5 py-4 text-white sm:px-6"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-white/75">
                SalonFlow Online-Terminbuchung
              </p>
              <h1 data-testid="public-booking-salon-name" className="text-lg font-bold">
                {rules.salonName}
              </h1>
            </div>
            <span className="rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold">
              {rules.language === "en" ? "English" : "Deutsch"}
            </span>
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-white/80">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span>
              {rules.addressLine} {rules.houseNumber}, {rules.postalCode} {rules.city}
            </span>
          </p>
          {linkInfo && (!linkInfo.allServices || !linkInfo.allStaff) ? (
            <p
              data-testid="public-booking-filter-badge"
              className="mt-2 inline-block rounded-md bg-white/15 px-2.5 py-0.5 text-[11px]"
            >
              Gefilterte Auswahl: {linkInfo.name}
            </p>
          ) : null}
        </div>

        {rules.showCustomAlert && rules.customAlertText ? (
          <div
            data-testid="public-booking-custom-alert"
            className="border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-xs text-amber-900"
          >
            {rules.customAlertText}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col divide-y divide-slate-100">
          {rules.allowStaffChoice ? (
            <section
              className="p-5 sm:p-6 space-y-3"
              style={{ order: rules.staffFirstStep ? 1 : 2 }}
              data-testid="public-step-staff"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">
                  {rules.staffFirstStep ? "1. Wählen Sie einen Mitarbeiter aus" : "Mitarbeiterin auswählen"}
                </h2>
                <span className="text-[11px] text-slate-500">
                  {rules.staffChoiceRequired ? "Pflichtfeld" : "Optional"}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {!rules.staffChoiceRequired ? (
                  <button
                    type="button"
                    data-testid="public-staff-any"
                    onClick={() => setSelectedStaffId("any")}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                      selectedStaffId === "any"
                        ? "border-slate-900 bg-slate-900/5 font-bold text-slate-900"
                        : "border-slate-200 hover:border-slate-300 text-slate-700"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <User className="h-4 w-4 text-slate-500" />
                      <span>Keine Mitarbeiterpräferenz</span>
                    </span>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      Auswählen
                    </span>
                  </button>
                ) : null}

                {visibleStaff.map((member) => {
                  const active = selectedStaffId === member.id;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      data-testid={`public-staff-${member.id}`}
                      onClick={() => setSelectedStaffId(member.id)}
                      className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                        active
                          ? "border-slate-900 bg-slate-900/5 font-bold text-slate-900"
                          : "border-slate-200 hover:border-slate-300 text-slate-700"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="inline-block h-3 w-3 rounded-full"
                          style={{ backgroundColor: member.color }}
                        />
                        <span>{member.displayName}</span>
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {active ? "Gewählt" : "Auswählen"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* Service selection */}
          <section
            className="p-5 sm:p-6 space-y-3"
            style={{ order: rules.staffFirstStep || !rules.allowStaffChoice ? 2 : 1 }}
            data-testid="public-step-service"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                {rules.allowStaffChoice && rules.staffFirstStep
                  ? "2. Leistung auswählen"
                  : "1. Leistung auswählen"}
              </h2>
              <span className="text-[11px] text-slate-500">
                {visibleServices.length} verfügbar
              </span>
            </div>

            {visibleServices.some((s) => s.highlighted) ? (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                  Beliebte Top-Leistungen
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {visibleServices
                    .filter((s) => s.highlighted)
                    .map((svc) => (
                      <button
                        key={`top_${svc.id}`}
                        type="button"
                        data-testid={`public-top-service-${svc.id}`}
                        onClick={() => setSelectedServiceId(svc.id)}
                        className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs ${
                          selectedServiceId === svc.id
                            ? "border-slate-900 bg-amber-50/70 font-bold"
                            : "border-amber-200 bg-amber-50/30 hover:border-amber-300"
                        }`}
                      >
                        <span>{svc.name}</span>
                        <span className="text-slate-600">
                          {rules.showDuration ? `${svc.durationMinutes} Min.` : ""}{" "}
                          {rules.showPrice ? `· ${formatPriceDe(svc.priceCents)}` : ""}
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            ) : null}

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {visibleServices.map((svc) => {
                const active = selectedServiceId === svc.id;
                return (
                  <button
                    key={svc.id}
                    type="button"
                    data-testid={`public-service-${svc.id}`}
                    onClick={() => setSelectedServiceId(svc.id)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                      active
                        ? "border-slate-900 bg-slate-900/5 font-bold text-slate-900"
                        : "border-slate-200 hover:border-slate-300 text-slate-800"
                    }`}
                  >
                    <div>
                      <span className="block">{svc.name}</span>
                      <span className="text-[11px] text-slate-400">{svc.categoryName}</span>
                    </div>
                    <div className="text-right text-xs">
                      {rules.showPrice ? (
                        <span className="block font-bold text-slate-900">
                          {formatPriceDe(svc.priceCents)}
                        </span>
                      ) : null}
                      {rules.showDuration ? (
                        <span className="flex items-center justify-end gap-1 text-[11px] text-slate-500">
                          <Clock className="h-3 w-3" />
                          {svc.durationMinutes} Min.
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
            {rules.allowMultiService ? (
              <label className="block text-xs text-slate-600">
                Weitere Leistung (optional)
                <select
                  value={extraServiceId}
                  onChange={(event) => setExtraServiceId(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="">Keine weitere Leistung</option>
                  {visibleServices
                    .filter((service) => service.id !== selectedServiceId)
                    .map((service) => (
                      <option key={service.id} value={service.id}>
                        {service.name}
                      </option>
                    ))}
                </select>
              </label>
            ) : null}
          </section>

          <section className="p-5 sm:p-6 space-y-3" style={{ order: 3 }} data-testid="public-step-datetime">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">Datum & freie Uhrzeit</h2>
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-slate-500" />
                <input
                  type="date"
                  data-testid="public-booking-date"
                  value={selectedDate}
                  min={berlinToday()}
                  onChange={(e) => {
                    setSelectedDate(e.target.value);
                    setSelectedSlot("");
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                />
              </div>
            </div>

            {!selectedServiceId ? (
              <p className="rounded-lg bg-slate-50 px-3.5 py-3 text-xs text-slate-500">
                Bitte wählen Sie zuerst eine Leistung aus, um freie Zeiten zu sehen.
              </p>
            ) : loadingSlots ? (
              <p className="text-xs text-slate-500">Verfügbare Zeiten werden geprüft…</p>
            ) : slots.length === 0 ? (
              <div
                data-testid="public-no-slots"
                className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-3 text-xs text-amber-900"
              >
                An diesem Tag sind keine freien Zeiten verfügbar. Bitte wählen Sie ein anderes Datum.
                {rules.allowWaitlist ? (
                  <button
                    type="submit"
                    name="waitlist"
                    onClick={() => setWaitlistIntent(true)}
                    className="mt-2 block font-bold text-amber-950 underline"
                  >
                    Stattdessen auf die Warteliste setzen
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5" data-testid="public-slot-grid">
                {slots.map((slot) => {
                  const active = selectedSlot === slot.start;
                  return (
                    <button
                      key={slot.start}
                      type="button"
                      data-testid={`public-slot-${slot.start}`}
                      onClick={() => setSelectedSlot(slot.start)}
                      style={active ? { backgroundColor: accentColor, color: "#fff" } : undefined}
                      className={`rounded-lg border px-2.5 py-2 text-center text-xs font-semibold transition ${
                        active
                          ? "border-transparent shadow-xs"
                          : "border-slate-200 bg-white text-slate-800 hover:border-slate-400"
                      }`}
                    >
                      {slot.start}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section
            className="p-5 sm:p-6 space-y-3"
            style={{ order: 3.5 }}
            data-testid="public-step-group"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Freundinnen mitbringen</h2>
                <p className="text-[11px] text-slate-500">
                  Ab 3 Personen 15% auf alle Termine
                </p>
              </div>
              <button
                type="button"
                data-testid="public-group-add"
                onClick={() =>
                  setFriends((prev) => [
                    ...prev,
                    {
                      key: crypto.randomUUID(),
                      firstName: "",
                      lastName: "",
                      serviceId: selectedServiceId || services[0]?.id || "",
                      staffId: selectedStaffId === "any" ? "" : selectedStaffId,
                      start: "",
                      slots: [],
                      loadingSlots: false,
                    },
                  ])
                }
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50"
              >
                Freundin hinzufügen
              </button>
            </div>
            {isGroupBooking ? (
              <p
                data-testid="public-group-discount-hint"
                className="rounded-lg bg-emerald-50 px-3 py-2 text-[11px] font-medium text-emerald-900"
              >
                Gruppenrabatt aktiv: {formatPriceDe(preDiscountCents)} →{" "}
                {formatPriceDe(groupTotalCents)} für {groupPeopleCount} Personen
              </p>
            ) : null}
            {friends.map((friend, index) => {
              const friendService = services.find((item) => item.id === friend.serviceId);
              return (
                <div
                  key={friend.key}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2"
                  data-testid={`public-group-friend-${index}`}
                >
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Person {index + 2}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setFriends((prev) => prev.filter((item) => item.key !== friend.key))
                      }
                      className="text-[11px] font-semibold text-rose-700"
                    >
                      Entfernen
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      value={friend.firstName}
                      onChange={(event) =>
                        setFriends((prev) =>
                          prev.map((item) =>
                            item.key === friend.key
                              ? { ...item, firstName: event.target.value }
                              : item,
                          ),
                        )
                      }
                      placeholder="Vorname"
                      data-testid={`public-group-first-${index}`}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                    <input
                      value={friend.lastName}
                      onChange={(event) =>
                        setFriends((prev) =>
                          prev.map((item) =>
                            item.key === friend.key
                              ? { ...item, lastName: event.target.value }
                              : item,
                          ),
                        )
                      }
                      placeholder="Nachname"
                      data-testid={`public-group-last-${index}`}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <select
                    value={friend.serviceId}
                    onChange={(event) =>
                      setFriends((prev) =>
                        prev.map((item) =>
                          item.key === friend.key
                            ? { ...item, serviceId: event.target.value, start: "" }
                            : item,
                        ),
                      )
                    }
                    data-testid={`public-group-service-${index}`}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    {services.map((service) => (
                      <option key={service.id} value={service.id}>
                        {service.name}
                        {rules.showPrice ? ` · ${formatPriceDe(service.priceCents)}` : ""}
                      </option>
                    ))}
                  </select>
                  {rules.allowStaffChoice ? (
                    <select
                      value={friend.staffId || "any"}
                      onChange={(event) =>
                        setFriends((prev) =>
                          prev.map((item) =>
                            item.key === friend.key
                              ? {
                                  ...item,
                                  staffId:
                                    event.target.value === "any" ? "" : event.target.value,
                                  start: "",
                                }
                              : item,
                          ),
                        )
                      }
                      data-testid={`public-group-staff-${index}`}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="any">Keine Mitarbeiterpräferenz</option>
                      {staff
                        .filter((member) =>
                          friendService
                            ? friendService.eligibleStaffIds.includes(member.id)
                            : true,
                        )
                        .map((member) => (
                          <option key={member.id} value={member.id}>
                            {member.displayName}
                          </option>
                        ))}
                    </select>
                  ) : null}
                  {friend.loadingSlots ? (
                    <p className="text-[11px] text-slate-500">Zeiten werden geladen…</p>
                  ) : friend.slots.length === 0 ? (
                    <p className="text-[11px] text-amber-800">
                      Keine freien Zeiten für diese Auswahl.
                    </p>
                  ) : (
                    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                      {friend.slots.map((slot) => {
                        const active = friend.start === slot.start;
                        return (
                          <button
                            key={slot.start}
                            type="button"
                            data-testid={`public-group-slot-${index}-${slot.start}`}
                            onClick={() =>
                              setFriends((prev) =>
                                prev.map((item) =>
                                  item.key === friend.key
                                    ? { ...item, start: slot.start }
                                    : item,
                                ),
                              )
                            }
                            style={
                              active ? { backgroundColor: accentColor, color: "#fff" } : undefined
                            }
                            className={`rounded-lg border px-2 py-1.5 text-center text-[11px] font-semibold ${
                              active
                                ? "border-transparent"
                                : "border-slate-200 bg-white text-slate-800"
                            }`}
                          >
                            {slot.start}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          {/* Customer details + GDPR */}
          <section className="p-5 sm:p-6 space-y-3" style={{ order: 4 }} data-testid="public-step-customer">
            <h2 className="text-sm font-bold text-slate-900">Ihre Kontaktdaten</h2>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Vorname *
                </label>
                <input
                  type="text"
                  required
                  data-testid="public-first-name"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Nachname *
                </label>
                <input
                  type="text"
                  required
                  data-testid="public-last-name"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  E-Mail-Adresse *
                </label>
                <input
                  type="email"
                  required
                  data-testid="public-email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Telefonnummer *
                </label>
                <input
                  type="tel"
                  required
                  data-testid="public-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>
            </div>

            {rules.requestAddress ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  placeholder="Straße & Hausnummer"
                  value={addressLine}
                  onChange={(e) => setAddressLine(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  placeholder="PLZ"
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  placeholder="Ort"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            ) : null}

            {rules.requestBirthDate ? (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Geburtsdatum
                </label>
                <input
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
            ) : null}

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                Anmerkung zum Termin (optional)
              </label>
              <textarea
                rows={2}
                data-testid="public-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              <label className="block text-[11px] font-semibold text-slate-600">
                Rabattcode
                <input
                  value={discountCode}
                  onChange={(event) => setDiscountCode(event.target.value.toUpperCase())}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs uppercase text-slate-900"
                  placeholder="Optional"
                />
              </label>
            </div>

            <div className="space-y-2 pt-1 text-xs">
              <label className="flex items-start gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  data-testid="public-privacy-consent"
                  checked={privacyAccepted}
                  onChange={(e) => setPrivacyAccepted(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded accent-[#f28b82]"
                />
                <span>
                  Ich stimme der Verarbeitung meiner Angaben zur Terminvereinbarung zu. *
                  {rules.showPrivacyLink ? " Datenschutzerklärung des Salons liegt an der Rezeption aus." : ""}
                  {rules.showTermsLink ? " Es gelten die AGB des Salons." : ""}
                </span>
              </label>

              {rules.allowNewsletter ? (
                <label className="flex items-start gap-2 cursor-pointer text-slate-600">
                  <input
                    type="checkbox"
                    data-testid="public-newsletter-optin"
                    checked={newsletterOptIn}
                    onChange={(e) => setNewsletterOptIn(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded accent-[#f28b82]"
                  />
                  <span>
                    Ich möchte gelegentlich Salon-Neuigkeiten per E-Mail erhalten (optional, jederzeit widerrufbar).
                  </span>
                </label>
              ) : null}
            </div>

            {submitError ? (
              <div
                data-testid="public-booking-error"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
              >
                {submitError}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={
                submitting ||
                !selectedServiceId ||
                !selectedSlot ||
                (isGroupBooking && !friendsReady)
              }
              data-testid="public-booking-submit"
              style={{ backgroundColor: accentColor }}
              className="w-full rounded-xl px-5 py-3 text-xs font-bold text-white shadow-xs hover:opacity-95 disabled:opacity-50"
            >
              {submitting
                ? "Wird geprüft & gespeichert…"
                : isGroupBooking
                  ? `Gruppenbuchung (${groupPeopleCount}) · ${formatPriceDe(groupTotalCents)}`
                  : rules.bookingOption === "requests"
                    ? "Terminanfrage absenden"
                    : "Termin verbindlich buchen"}
            </button>

            <div className="flex items-center justify-between pt-2 text-[11px] text-slate-400">
              <span className="flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5" />
                Echtzeit-Verfügbarkeit durch SalonFlow Booking Engine
              </span>
              {rules.allowCheckAppointments ? <span>Hast du bereits gebucht? Termine anzeigen</span> : null}
            </div>
          </section>
        </form>
      </div>
    </div>
  );
}
