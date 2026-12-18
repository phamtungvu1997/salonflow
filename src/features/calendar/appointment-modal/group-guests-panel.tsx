"use client";

import { Plus, Trash2 } from "lucide-react";

import { ListboxField } from "@/features/calendar/appointment-modal/listbox-field";
import type { ModalService, ModalStaff } from "@/features/calendar/appointment-modal/types";
import { formatPrice } from "@/features/calendar/calendar-date";

export type GroupGuestDraft = {
  key: string;
  displayName: string;
  serviceId: string;
  staffId: string;
  start: string;
};

export function GroupGuestsPanel({
  guests,
  services,
  staff,
  openList,
  onOpenList,
  onAdd,
  onUpdate,
  onRemove,
}: {
  guests: GroupGuestDraft[];
  services: ModalService[];
  staff: ModalStaff[];
  openList: string | null;
  onOpenList: (id: string | null) => void;
  onAdd: () => void;
  onUpdate: (key: string, patch: Partial<GroupGuestDraft>) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <section
      className="rounded-lg border border-[#e6e8ec] bg-white px-3 py-2.5"
      data-testid="group-guests-panel"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#6d7480]">
            Freundinnen / Gruppe
          </h3>
          <p className="text-[11px] text-[#6d7480]">Ab 3 Personen insgesamt 15% Rabatt</p>
        </div>
        <button
          type="button"
          data-testid="group-guest-add"
          onClick={onAdd}
          className="inline-flex items-center gap-1 rounded-md border border-[#d9dde3] bg-[#f8f9fb] px-2 py-1 text-[11px] font-semibold text-[#1c1e21] hover:bg-white"
        >
          <Plus className="h-3.5 w-3.5" />
          Hinzufügen
        </button>
      </div>
      {guests.length === 0 ? (
        <p className="text-[12px] text-[#8b919a]">Noch keine weiteren Gäste.</p>
      ) : (
        <ul className="space-y-2">
          {guests.map((guest, index) => {
            const service = services.find((item) => item.id === guest.serviceId);
            const member = staff.find((item) => item.id === guest.staffId);
            return (
              <li
                key={guest.key}
                className="rounded-md border border-[#eef0f3] bg-[#fafbfc] p-2"
                data-testid={`group-guest-row-${index}`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <input
                    value={guest.displayName}
                    onChange={(event) => onUpdate(guest.key, { displayName: event.target.value })}
                    placeholder={`Gast ${index + 2} Name`}
                    data-testid={`group-guest-name-${index}`}
                    className="h-8 flex-1 rounded-md border border-[#d9dde3] bg-white px-2 text-sm text-[#1c1e21]"
                  />
                  <button
                    type="button"
                    aria-label="Gast entfernen"
                    onClick={() => onRemove(guest.key)}
                    className="rounded-md p-1.5 text-[#8b919a] hover:bg-white hover:text-[#b42318]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid gap-1.5 sm:grid-cols-3">
                  <ListboxField
                    label="Leistung"
                    placeholder="Auswählen"
                    valueLabel={service?.name}
                    options={services.map((item) => ({
                      id: item.id,
                      label: item.name,
                      secondaryHint: formatPrice(item.priceCents),
                    }))}
                    open={openList === `group-service-${guest.key}`}
                    onOpenChange={(open) =>
                      onOpenList(open ? `group-service-${guest.key}` : null)
                    }
                    onSelect={(id) => onUpdate(guest.key, { serviceId: id })}
                    testId={`group-guest-service-${index}`}
                  />
                  <ListboxField
                    label="Mitarbeiterin"
                    placeholder="Auswählen"
                    valueLabel={member?.displayName}
                    options={staff.map((item) => ({
                      id: item.id,
                      label: item.displayName,
                    }))}
                    open={openList === `group-staff-${guest.key}`}
                    onOpenChange={(open) =>
                      onOpenList(open ? `group-staff-${guest.key}` : null)
                    }
                    onSelect={(id) => onUpdate(guest.key, { staffId: id })}
                    testId={`group-guest-staff-${index}`}
                  />
                  <label className="block text-[11px] font-medium text-[#6d7480]">
                    Start
                    <input
                      type="time"
                      value={guest.start}
                      onChange={(event) => onUpdate(guest.key, { start: event.target.value })}
                      data-testid={`group-guest-start-${index}`}
                      className="mt-0.5 h-8 w-full rounded-md border border-[#d9dde3] bg-white px-2 text-sm text-[#1c1e21]"
                    />
                  </label>
                </div>
                {service ? (
                  <p className="mt-1 text-[11px] text-[#6d7480]">
                    {service.durationMinutes} Min. · {formatPrice(service.priceCents)}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
