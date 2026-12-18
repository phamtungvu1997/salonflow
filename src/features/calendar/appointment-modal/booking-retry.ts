import { api } from "@/features/booking/api";

import type { ModalCustomer } from "./types";

type Visit = {
  staffId: string;
  serviceId: string;
  date: string;
  start: string;
  notes?: string;
  resourceId?: string;
};

type SingleBooking = Visit & { salonId: string; customerId: string };
type GroupBooking = {
  salonId: string;
  notes?: string;
  guests: (Visit & { customerId?: string; displayName?: string })[];
};

/** Only the open modal owns these keys and customer details. Never persist them. */
export class BookingRetry {
  private readonly keys = new Map<string, string>();
  private readonly customerIds = new Map<string, string | null>();

  beginAttempt() {
    // Identical rows within one submit are separate requests, not retries. Let the
    // server reject overlaps, but replay each row with its original key next time.
    const occurrences = new Map<string, number>();
    return (input: SingleBooking | GroupBooking) => {
      const payload = JSON.stringify(input);
      const index = occurrences.get(payload) ?? 0;
      occurrences.set(payload, index + 1);
      const fingerprint = `${index}:${payload}`;
      const idempotencyKey = this.keys.get(fingerprint) ?? crypto.randomUUID();
      this.keys.set(fingerprint, idempotencyKey);
      return this.post(input, idempotencyKey);
    };
  }

  private async post(input: SingleBooking | GroupBooking, idempotencyKey: string) {
    const group = "guests" in input;
    const path = group ? "/api/appointments/group" : "/api/appointments";
    const result = await api<{ bookingGroupId?: string; appointmentId?: string }>(path, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey }),
    });
    // api() returns {} if the connection breaks while reading a successful response.
    if (!(group ? result?.bookingGroupId : result?.appointmentId)) {
      throw new Error("Buchungsbestätigung fehlt.");
    }
  }

  async resolveCustomerId(salonId: string, displayName: string, customers: ModalCustomer[]) {
    const normalizedName = displayName.toLocaleLowerCase("de");
    const key = JSON.stringify([salonId, normalizedName]);
    const cached = this.customerIds.get(key);
    if (cached) return cached;

    const matches = (customer: ModalCustomer) =>
      customer.displayName.toLocaleLowerCase("de") === normalizedName;
    let match = customers.find(matches);
    // A null entry means a previous non-idempotent customer POST lacked confirmation.
    if (!match && (cached === null || displayName === "Walk-in")) {
      const params = new URLSearchParams({ salonId, q: displayName });
      const found = await api<{ customers: ModalCustomer[] }>(`/api/customers?${params}`);
      match = found.customers.find(matches);
    }
    if (match) {
      this.customerIds.set(key, match.id);
      return match.id;
    }

    this.customerIds.set(key, null);
    const created = await api<{ customerId: string }>("/api/customers", {
      method: "POST",
      body: JSON.stringify({ salonId, displayName }),
    });
    if (!created?.customerId) throw new Error("Kundenbestätigung fehlt.");
    this.customerIds.set(key, created.customerId);
    return created.customerId;
  }
}
