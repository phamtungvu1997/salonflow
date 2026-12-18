"use client";

import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Clock,
  List,
  RefreshCw,
  Search,
  User,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { rememberDeskDay } from "./offline-day-cache";
import { CalendarTitleTools } from "./calendar-title-tools";
import { ReceptionTools } from "./reception-tools";
import { DayAgenda } from "./day-agenda";
import { ScheduleGrid } from "./schedule-grid";
import { firstMinute, lastMinute, rowHeight } from "./schedule-track";
import { columnsForRange, type CalendarView, type CalendarAbsence as CalendarAbsenceItem } from "./calendar-schedule";
import type { ModalCustomer, ModalStaff as StaffColumn, ModalService as ServiceOption } from "./appointment-modal/types";

import {
  AppointmentDetailPopover,
  type CalendarAppointmentDetail,
} from "@/features/calendar/appointment-detail-popover";
import { AppointmentModal } from "@/features/calendar/appointment-modal/appointment-modal";
import { DateBracket } from "@/features/calendar/appointment-modal/date-time-brackets";
import { ApiError, api } from "@/features/booking/api";
import {
  berlinToday,
  isoWeekdayFromDate,
  isoWeekNumber,
  minutesLabel,
} from "@/features/calendar/calendar-date";
import {
  classifyDropAvailability,
  type DragTargetProposal,
  hasExceededDragThreshold,
  resolveCalendarDropTarget,
} from "@/features/calendar/calendar-drag-geometry";
import {
  DragAvailabilityConfirmModal,
  type DragAvailabilityWarningState,
} from "@/features/calendar/drag-availability-confirm-modal";
import { useSalonLiveUpdates } from "@/features/calendar/use-salon-live-updates";
import { useSalon } from "@/features/salons/salon-context";
import { subscribeServiceCatalogUpdates } from "@/features/services/service-catalog-sync";

type CalendarEventItem = {
  id: string;
  kind: "absence" | "chore" | "note";
  description: string;
  appliesTo: "company" | "employee" | "tool";
  staffId: string | null;
  allDay: boolean;
  date?: string;
  startMinute: number;
  endMinute: number;
};

const viewNames = { day: "Tag", week: "Woche", agenda: "Tagesliste" };
function addDaysIso(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days, 12));
  return next.toISOString().slice(0, 10);
}

function getMondayOfWeek(dateStr: string): string {
  const dow = isoWeekdayFromDate(dateStr);
  return addDaysIso(dateStr, -(dow - 1));
}

function formatWeekRangeLabel(mondayStr: string): string {
  const sundayStr = addDaysIso(mondayStr, 6);
  const [y1, m1, d1] = mondayStr.split("-").map(Number);
  const [y2, m2, d2] = sundayStr.split("-").map(Number);
  const monthFmt = new Intl.DateTimeFormat("de-DE", { month: "short", timeZone: "UTC" });
  const mLabel = monthFmt.format(new Date(Date.UTC(y2, m2 - 1, d2, 12)));
  if (m1 === m2 && y1 === y2) {
    return `${d1} - ${d2} ${mLabel} ${y2}`;
  }
  const m1Label = monthFmt.format(new Date(Date.UTC(y1, m1 - 1, d1, 12)));
  return `${d1} ${m1Label} - ${d2} ${mLabel} ${y2}`;
}

export function CalendarBoard({ initialDate }: { initialDate: string }) {
  const { activeSalon } = useSalon();
  const [date, setDate] = useState(initialDate);

  useEffect(() => {
    setDate(initialDate);
  }, [initialDate]);

  const [staff, setStaff] = useState<StaffColumn[]>([]);
  const [appointments, setAppointments] = useState<CalendarAppointmentDetail[]>([]);

  useEffect(() => {
    if (!activeSalon?.id) return;
    void rememberDeskDay(activeSalon.id, date, appointments);
  }, [activeSalon?.id, date, appointments]);

  const [absences, setAbsences] = useState<CalendarAbsenceItem[]>([]);
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [slot, setSlot] = useState<{
    staffId: string; start: string; date: string; customer?: ModalCustomer; serviceId?: string;
    notes?: string; technicianPreference?: "requested" | "any";
  } | null>(null);
  const [selected, setSelected] = useState<CalendarAppointmentDetail | null>(null);
  const [selectedAnchor, setSelectedAnchor] = useState<{ top: number; left: number } | null>(null);
  const [selectedAbsence, setSelectedAbsence] = useState<{
    absence: CalendarAbsenceItem;
    staffName: string;
    staffColor: string;
    anchor: { top: number; left: number };
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [undoMove, setUndoMove] = useState<{
    id: string;
    date: string;
    staffId: string;
    start: string;
  } | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [viewMode, setViewMode] = useState<CalendarView>("day");
  const [showFilter, setShowFilter] = useState<"all" | "scheduled" | "booked">("all");
  const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>([]);
  const [openDropdown, setOpenDropdown] = useState<
    "view" | "jump" | "employees" | "showAll" | null
  >(null);
  const [nowMinute, setNowMinute] = useState(-1);
  const [slotIntervalMinutes, setSlotIntervalMinutes] = useState<number>(15);
  const [activeDrag, setActiveDrag] = useState<{
    appointment: CalendarAppointmentDetail;
    originStaffColor: string;
    grabOffsetY: number;
    pointerX: number;
    pointerY: number;
    proposal: DragTargetProposal | null;
    availability: ReturnType<typeof classifyDropAvailability> | null;
  } | null>(null);
  const [dragWarning, setDragWarning] = useState<DragAvailabilityWarningState | null>(null);
  const [preferenceMove, setPreferenceMove] = useState<{
    appointment: CalendarAppointmentDetail;
    targetStaffId: string;
    targetStaffName: string;
    targetStartMinute: number;
    targetEndMinute: number;
  } | null>(null);
  const [rescue, setRescue] = useState<{
    appointments: {
      appointmentId: string;
      version: number;
      customerName: string;
      serviceName: string;
      date: string;
      start: string;
      candidates: { staffId: string; displayName: string }[];
    }[];
  } | null>(null);
  const [dragSaving, setDragSaving] = useState(false);

  const toolbarRef = useRef<HTMLDivElement>(null);
  const dayGridScrollRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const suppressCardClickRef = useRef(false);
  const dragSessionRef = useRef<{
    appointment: CalendarAppointmentDetail;
    originStaffColor: string;
    startX: number;
    startY: number;
    grabOffsetY: number;
    hasCrossedThreshold: boolean;
    latestX: number;
    latestY: number;
    latestProposal: DragTargetProposal | null;
  } | null>(null);

  useEffect(() => {
    function updateClock() {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "Europe/Berlin",
          hourCycle: "h23",
          hour: "2-digit",
          minute: "2-digit",
        })
          .formatToParts(new Date())
          .map((p) => [p.type, p.value]),
      );
      const mins = (Number(parts.hour) % 24) * 60 + Number(parts.minute);
      setNowMinute(mins);
    }
    updateClock();
    const timer = window.setInterval(updateClock, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const mondayOfWeek = useMemo(() => getMondayOfWeek(date), [date]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, idx) => addDaysIso(mondayOfWeek, idx)),
    [mondayOfWeek],
  );

  const salonId = activeSalon?.id;

  useEffect(() => {
    if (!selectedAbsence || !salonId || !/krank|sick/i.test(selectedAbsence.absence.reason)) {
      setRescue(null);
      return;
    }
    const controller = new AbortController();
    api<{ appointments: NonNullable<typeof rescue>["appointments"] }>(
      `/api/absences/rescue?salonId=${encodeURIComponent(salonId)}&absenceId=${encodeURIComponent(selectedAbsence.absence.id)}`,
      { signal: controller.signal },
    )
      .then((body) => setRescue(body))
      .catch(() => setRescue(null));
    return () => controller.abort();
  }, [selectedAbsence, salonId]);
  const range = viewMode === "week" ? `${mondayOfWeek}&endDate=${weekDays[6]}` : date;
  const [loadedRange, setLoadedRange] = useState("");
  const [loadError, setLoadError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const ready = loadedRange === range;
  const reload = useCallback(async () => {
    if (!salonId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    try {
      const [calendar, serviceBody] = await Promise.all([
        api<{
          calendarSettings?: { slotIntervalMinutes?: number };
          staff: StaffColumn[];
          appointments: CalendarAppointmentDetail[];
          absences?: CalendarAbsenceItem[];
          events?: CalendarEventItem[];
        }>(`/api/calendar?salonId=${encodeURIComponent(salonId)}&date=${range}`, { signal }),
        api<{ services: ServiceOption[] }>(`/api/services?salonId=${encodeURIComponent(salonId)}`, { signal }),
      ]);
      if (signal.aborted) return;
      const interval = calendar.calendarSettings?.slotIntervalMinutes ?? 15;
      setSlotIntervalMinutes([5, 10, 15, 20, 30, 60].includes(interval) ? interval : 15);
      setStaff(calendar.staff.filter((member) => !member.displayName.startsWith("Archiv ")));
      setAppointments(calendar.appointments);
      setAbsences(calendar.absences ?? []);
      setEvents(calendar.events ?? []);
      setServices(serviceBody.services);
      setLoadedRange(range);
      setLoadError(false);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiError && [401, 403].includes(error.status)) {
        window.location.replace("/anmelden");
        return;
      }
      setLoadError(true);
    }
  }, [range, salonId]);

  // A mutation can finish after the user has navigated to another date.
  const currentReload = useRef(reload);

  useEffect(() => {
    currentReload.current = reload;
    setLoadError(false);
    void reload();
    return () => request.current?.abort();
  }, [reload]);

  useEffect(() => {
    if (!salonId) return;
    return subscribeServiceCatalogUpdates(salonId, () => void reload());
  }, [salonId, reload]);

  const pendingCreateRef = useRef(false);
  const dragBusyRef = useRef(false);
  dragBusyRef.current = Boolean(activeDrag || dragSaving || dragWarning);
  const pendingLiveReloadRef = useRef(false);

  const liveStatus = useSalonLiveUpdates(activeSalon?.id, () => {
    if (dragBusyRef.current) {
      pendingLiveReloadRef.current = true;
      return;
    }
    void reload();
  });

  useEffect(() => {
    if (activeDrag || dragSaving || dragWarning) return;
    if (!pendingLiveReloadRef.current) return;
    pendingLiveReloadRef.current = false;
    void reload();
  }, [activeDrag, dragSaving, dragWarning, reload]);

  useEffect(() => {
    if (!openDropdown) return;
    function onDocMouseDown(event: MouseEvent) {
      if (toolbarRef.current && !toolbarRef.current.contains(event.target as Node)) {
        setOpenDropdown(null);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [openDropdown]);

  const weekday = isoWeekdayFromDate(date);
  const visibleStaff = useMemo(() => {
    return staff.filter((member) => {
      if (
        query.trim() &&
        !member.displayName.toLocaleLowerCase("de").includes(query.trim().toLocaleLowerCase("de"))
      ) {
        return false;
      }
      if (selectedStaffIds.length > 0 && !selectedStaffIds.includes(member.id)) {
        return false;
      }
      if (showFilter === "scheduled") {
        return member.shifts.some((shift) => viewMode === "week" || shift.isoWeekday === weekday);
      }
      if (showFilter === "booked") {
        return appointments.some((appt) => appt.staffId === member.id);
      }
      return true;
    });
  }, [staff, query, selectedStaffIds, showFilter, weekday, appointments, viewMode]);

  const columns = useMemo(() => columnsForRange(
    viewMode === "week" ? weekDays : [date], visibleStaff, appointments, absences,
  ), [viewMode, weekDays, date, visibleStaff, appointments, absences]);

  const openMinutes = useMemo(() => {
    const starts = visibleStaff.slice(0, 1).flatMap((member) =>
      member.shifts.filter((shift) => shift.isoWeekday === weekday).map((shift) => shift.startMinute),
    );
    return starts.length ? Math.min(...starts) : 9 * 60;
  }, [visibleStaff, weekday]);

  function changeDate(next: string) {
    if (!next || dragSaving) return;
    setMessage(null);
    setSelected(null);
    setSelectedAbsence(null);
    setDate(next);
    const url = new URL(window.location.href);
    url.searchParams.set("datum", next);
    window.history.replaceState(null, "", url);
  }

  function shiftDate(days: number) {
    changeDate(addDaysIso(date, days));
  }

  function openCreate(staffId: string, start: string, targetDate = date) {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelected(null);
    setSelectedAbsence(null);
    setMessage(null);
    setSlot({ staffId, start, date: targetDate });
  }

  useEffect(() => {
    if (!pendingCreateRef.current || !activeSalon || !ready) return;
    const member = visibleStaff[0];
    if (!member) return;
    pendingCreateRef.current = false;
    const starts = member.shifts
      .filter((shift) => shift.isoWeekday === isoWeekdayFromDate(date))
      .map((shift) => shift.startMinute);
    openCreate(member.id, minutesLabel(starts.length ? Math.min(...starts) : 9 * 60));
    // Open a create click that arrived before the staff columns were loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleStaff, activeSalon, date, ready]);

  function measureDayGridMetrics() {
    const scroller = dayGridScrollRef.current;
    if (!scroller) return null;
    const scrollerRect = scroller.getBoundingClientRect();
    const firstRowCell = scroller.querySelector<HTMLElement>('[data-time-axis-row="08:00"]');
    const secondRowCell = scroller.querySelector<HTMLElement>(`[data-time-axis-row="${minutesLabel(firstMinute + slotIntervalMinutes)}"]`);
    const firstSlotTopViewportY = firstRowCell
      ? firstRowCell.getBoundingClientRect().top
      : scrollerRect.top + 56 - scroller.scrollTop;
    const slotRowHeightPx =
      firstRowCell && secondRowCell
        ? Math.max(20, secondRowCell.getBoundingClientRect().top - firstRowCell.getBoundingClientRect().top)
        : rowHeight;

    const columns = visibleStaff
      .map((member) => {
        const headerEl = scroller.querySelector<HTMLElement>(`[data-testid="column-${member.id}"]`);
        if (!headerEl) return null;
        const rect = headerEl.getBoundingClientRect();
        return {
          staffId: member.id,
          displayName: member.displayName,
          color: member.color,
          left: rect.left,
          right: rect.right,
        };
      })
      .filter((col): col is NonNullable<typeof col> => col !== null);

    // If only 1 staff column is visible, allow full horizontal width of the grid body to target that column
    if (columns.length === 1) {
      columns[0]!.left = Math.min(columns[0]!.left, scrollerRect.left + 56);
      columns[0]!.right = Math.max(columns[0]!.right, scrollerRect.right);
    }

    return {
      firstSlotTopViewportY,
      gridLeftViewportX: scrollerRect.left + 56,
      gridRightViewportX: scrollerRect.right,
      gridTopViewportY: scrollerRect.top + 56,
      gridBottomViewportY: scrollerRect.bottom,
      slotRowHeightPx,
      slotIntervalMinutes: slotIntervalMinutes || 15,
      startHour: firstMinute / 60,
      endHour: lastMinute / 60,
      columns,
    };
  }

  async function commitAppointmentMove(params: {
    appointment: CalendarAppointmentDetail;
    targetStaffId: string;
    targetStartMinute: number;
    targetEndMinute: number;
    allowUnavailableOverride: boolean;
  }) {
    const {
      appointment,
      targetStaffId,
      targetStartMinute,
      targetEndMinute,
      allowUnavailableOverride,
    } = params;
    const previousAppointments = appointments;
    const targetStartLabel = minutesLabel(targetStartMinute);

    // Optimistic preview in UI while request is in flight
    request.current?.abort();
    setDragSaving(true);
    setAppointments((prev) =>
      prev.map((item) =>
        item.id === appointment.id
          ? {
              ...item,
              staffId: targetStaffId,
              startMinute: targetStartMinute,
              endMinute: targetEndMinute,
            }
          : item,
      ),
    );

    try {
      await api(`/api/appointments/${appointment.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          expectedVersion: appointment.version,
          date: appointment.date || date,
          start: targetStartLabel,
          staffId: targetStaffId !== appointment.staffId ? targetStaffId : undefined,
          allowUnavailableOverride: allowUnavailableOverride ? true : undefined,
          idempotencyKey: `drag_${appointment.id}_v${appointment.version}_${targetStaffId}_${targetStartLabel}_${allowUnavailableOverride ? "override" : "std"}`,
        }),
      });
      setDragWarning(null);
      setUndoMove({
        id: appointment.id,
        date: appointment.date || date,
        staffId: appointment.staffId,
        start: minutesLabel(appointment.startMinute),
      });
      window.setTimeout(() => setUndoMove((current) => current?.id === appointment.id ? null : current), 5000);
      await currentReload.current();
      setMessage("Termin verschoben.");
    } catch (error) {
      // Roll back optimistic state immediately
      setAppointments(previousAppointments);
      if (
        error instanceof ApiError &&
        error.status === 422 &&
        (error.code === "outside_shift" || error.code === "absent") &&
        !allowUnavailableOverride
      ) {
        const targetStaffMember = staff.find((s) => s.id === targetStaffId);
        setDragWarning({
          appointmentId: appointment.id,
          customerName: appointment.customerName,
          serviceName: appointment.serviceName,
          targetStaffId,
          targetStaffName: targetStaffMember?.displayName ?? targetStaffId,
          targetStartMinute,
          targetEndMinute,
          unavailableReason: error.message,
          expectedVersion: appointment.version,
        });
        return;
      }
      setDragWarning(null);
      setMessage(
        error instanceof Error ? error.message : "Termin konnte nicht verschoben werden.",
      );
      await currentReload.current();
    } finally {
      setDragSaving(false);
    }
  }

  function startAppointmentPointerDrag(
    event: React.PointerEvent<HTMLButtonElement>,
    appointment: CalendarAppointmentDetail,
    originStaffColor: string,
  ) {
    if (event.button !== 0 || !event.isPrimary || dragSaving || dragWarning || loadError) return;
    suppressCardClickRef.current = false;
    const cardRect = event.currentTarget.getBoundingClientRect();
    const grabOffsetY = Math.max(
      4,
      Math.min(cardRect.height - 4, event.clientY - cardRect.top),
    );
    dragSessionRef.current = {
      appointment,
      originStaffColor,
      startX: event.clientX,
      startY: event.clientY,
      grabOffsetY,
      hasCrossedThreshold: false,
      latestX: event.clientX,
      latestY: event.clientY,
      latestProposal: null,
    };
  }

  useEffect(() => {
    function handlePointerMove(event: PointerEvent) {
      const session = dragSessionRef.current;
      if (!session) return;
      session.latestX = event.clientX;
      session.latestY = event.clientY;

      if (!session.hasCrossedThreshold) {
        if (
          !hasExceededDragThreshold(
            session.startX,
            session.startY,
            event.clientX,
            event.clientY,
          )
        ) {
          return;
        }
        session.hasCrossedThreshold = true;
        suppressCardClickRef.current = true;
        setSelected(null);
        setSelectedAbsence(null);
      }

      // Auto-scroll day grid when dragging near top or bottom edges
      const scroller = dayGridScrollRef.current;
      if (scroller) {
        const scrollerRect = scroller.getBoundingClientRect();
        const topEdge = scrollerRect.top + 68;
        const bottomEdge = scrollerRect.bottom - 28;
        if (event.clientY < topEdge && scroller.scrollTop > 0) {
          scroller.scrollTop = Math.max(0, scroller.scrollTop - 14);
        } else if (event.clientY > bottomEdge) {
          scroller.scrollTop += 14;
        }
      }

      const metrics = measureDayGridMetrics();
      if (!metrics) return;
      const durationMinutes =
        session.appointment.durationMinutes ||
        Math.max(15, session.appointment.endMinute - session.appointment.startMinute);

      const proposal = resolveCalendarDropTarget(
        event.clientX,
        event.clientY,
        session.grabOffsetY,
        durationMinutes,
        metrics,
      );
      session.latestProposal = proposal;

      let availability: ReturnType<typeof classifyDropAvailability> | null = null;
      if (proposal) {
        const targetStaffMember = staff.find((s) => s.id === proposal.staffId);
        availability = classifyDropAvailability({
          appointmentId: session.appointment.id,
          serviceName: session.appointment.serviceName,
          targetStaffId: proposal.staffId,
          targetStaffName: targetStaffMember?.displayName ?? proposal.staffDisplayName,
          targetStartMinute: proposal.startMinute,
          targetEndMinute: proposal.endMinute,
          isoWeekday: weekday,
          shifts: targetStaffMember?.shifts ?? [],
          absences,
          appointments,
          services,
        });
      }

      setActiveDrag({
        appointment: session.appointment,
        originStaffColor: session.originStaffColor,
        grabOffsetY: session.grabOffsetY,
        pointerX: event.clientX,
        pointerY: event.clientY,
        proposal,
        availability,
      });
    }

    function handlePointerUp() {
      const session = dragSessionRef.current;
      if (!session) return;
      dragSessionRef.current = null;

      if (!session.hasCrossedThreshold) {
        setActiveDrag(null);
        return;
      }

      const proposal = session.latestProposal;
      const appt = session.appointment;
      setActiveDrag(null);

      // Keep click suppression briefly so the trailing click event after pointerup doesn't open the popover
      window.setTimeout(() => {
        suppressCardClickRef.current = false;
      }, 80);

      if (!proposal) {
        // Released outside valid calendar target -> cancel drag
        return;
      }

      // No-op if dropped back onto exact same employee and start time
      if (
        proposal.staffId === appt.staffId &&
        proposal.startMinute === appt.startMinute
      ) {
        return;
      }

      const targetStaffMember = staff.find((s) => s.id === proposal.staffId);
      const classification = classifyDropAvailability({
        appointmentId: appt.id,
        serviceName: appt.serviceName,
        targetStaffId: proposal.staffId,
        targetStaffName: targetStaffMember?.displayName ?? proposal.staffDisplayName,
        targetStartMinute: proposal.startMinute,
        targetEndMinute: proposal.endMinute,
        isoWeekday: weekday,
        shifts: targetStaffMember?.shifts ?? [],
        absences,
        appointments,
        services,
      });

      if (
        appt.technicianPreference === "requested" &&
        proposal.staffId !== appt.staffId
      ) {
        setPreferenceMove({
          appointment: appt,
          targetStaffId: proposal.staffId,
          targetStaffName: targetStaffMember?.displayName ?? proposal.staffDisplayName,
          targetStartMinute: proposal.startMinute,
          targetEndMinute: proposal.endMinute,
        });
        return;
      }

      if (classification.kind === "hard_conflict") {
        // Still call the Booking Engine without override so server-side 409 / 422 is exercised & authoritative
        void commitAppointmentMove({
          appointment: appt,
          targetStaffId: proposal.staffId,
          targetStartMinute: proposal.startMinute,
          targetEndMinute: proposal.endMinute,
          allowUnavailableOverride: false,
        });
        return;
      }

      if (classification.kind === "soft_unavailable") {
        // Show the video-derived confirmation modal before persisting
        setDragWarning({
          appointmentId: appt.id,
          customerName: appt.customerName,
          serviceName: appt.serviceName,
          targetStaffId: proposal.staffId,
          targetStaffName: targetStaffMember?.displayName ?? proposal.staffDisplayName,
          targetStartMinute: proposal.startMinute,
          targetEndMinute: proposal.endMinute,
          unavailableReason: classification.reason,
          expectedVersion: appt.version,
        });
        return;
      }

      void commitAppointmentMove({
        appointment: appt,
        targetStaffId: proposal.staffId,
        targetStartMinute: proposal.startMinute,
        targetEndMinute: proposal.endMinute,
        allowUnavailableOverride: false,
      });
    }

    function cancelDrag() {
      dragSessionRef.current = null;
      setActiveDrag(null);
      window.setTimeout(() => {
        suppressCardClickRef.current = false;
      }, 80);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || !dragSessionRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      cancelDrag();
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", cancelDrag);
    window.addEventListener("blur", cancelDrag);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", cancelDrag);
      window.removeEventListener("blur", cancelDrag);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleStaff, staff, absences, appointments, services, weekday, date, slotIntervalMinutes]);

  const weekNum = isoWeekNumber(date);
  const todayStr = todayIso();

  function openDetails(item: CalendarAppointmentDetail, anchor: HTMLElement) {
    if (suppressCardClickRef.current || dragSaving) return;
    const rect = anchor.getBoundingClientRect();
    setSlot(null);
    setSelectedAbsence(null);
    setSelectedAnchor({ top: rect.top, left: rect.right });
    setSelected(item);
  }

  function rebook(item: CalendarAppointmentDetail, weeks = 3) {
    if (!item.customerId) return;
    // Only preselect an unambiguous, still-qualified catalog match. Never copy a price.
    const matches = services.filter((service) => service.name === item.serviceName &&
      service.active !== false && service.staffIds.includes(item.staffId));
    const proposed = addDaysIso(item.date ?? date, weeks * 7);
    const formula = item.formulaNotes?.trim();
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelected(null);
    setSlot({
      staffId: item.staffId, start: minutesLabel(item.startMinute),
      date: proposed > todayStr ? proposed : addDaysIso(todayStr, 1),
      customer: { id: item.customerId, displayName: item.customerName, phone: item.customerPhone, email: item.customerEmail },
      serviceId: matches.length === 1 ? matches[0].id : undefined,
      notes: [item.notes?.trim(), formula ? `Formel: ${formula}` : ""].filter(Boolean).join("\n") || undefined,
      technicianPreference: item.technicianPreference,
    });
  }

  return (
    <div
      data-testid="calendar-board"
      data-drag-saving={dragSaving ? "true" : "false"}
      data-live-status={liveStatus}
      className="flex min-h-0 flex-1 flex-col"
    >
      {/* Top Calendar title + gear & filter icons */}
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-bold tracking-tight text-[#1c1e21]">Kalender</h1>
          <CalendarTitleTools salonId={activeSalon?.id ?? null} />
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="hidden text-muted-foreground sm:inline" data-testid="placeholder-notice">
            {activeSalon?.name} · {loadError ? "Nicht aktuell" : !ready ? "Lädt …" :
              liveStatus === "sse" ? "Live" : liveStatus === "poll" ? "Regelmäßiger Abgleich" : "Verbinde …"}
          </span>
          <button type="button" aria-label="Kalender aktualisieren" disabled={dragSaving}
            onClick={() => void reload()} className="grid size-8 place-items-center rounded-md hover:bg-muted">
            <RefreshCw className="size-3.5" />
          </button>
          <button type="button" aria-pressed={viewMode === "agenda"} data-testid="calendar-agenda-toggle"
            onClick={() => setViewMode(viewMode === "agenda" ? "day" : "agenda")}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-card px-2 font-semibold hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground">
            <List className="size-4" />Tagesliste
          </button>
        </div>
      </div>
      {activeSalon ? <ReceptionTools salonId={activeSalon.id} /> : null}

      {/* Main Salonized-style control toolbar */}
      <div
        ref={toolbarRef}
        className="mb-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-[#e6e8ee] bg-[#f4f5f7] px-2.5 py-1.5"
      >
        <button
          type="button"
          data-testid="calendar-today"
          onClick={() => changeDate(todayIso())}
          className="h-8 rounded-lg border border-[#e1e4ea] bg-white px-3 text-xs font-medium text-[#1c1e21] hover:border-[#c5cad3]"
        >
          Heute
        </button>

        {/* View switcher bracket: Tag / Woche ▾ (matching video 34.4s–38.8s) */}
        <div className="relative">
          <button
            type="button"
            data-testid="calendar-view-bracket"
            onClick={() => setOpenDropdown((prev) => (prev === "view" ? null : "view"))}
            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[#e1e4ea] bg-white px-3 text-xs font-medium text-[#1c1e21] hover:border-[#c5cad3]"
          >
            <span>{viewNames[viewMode]}</span>
            <ChevronDown className="h-3.5 w-3.5 text-[#8b919a]" />
          </button>
          {openDropdown === "view" ? (
            <div
              data-testid="calendar-view-menu"
              className="absolute left-0 top-[calc(100%+4px)] z-40 w-36 rounded-lg border border-[#e1e4ea] bg-white py-1 shadow-lg"
            >
              {[
                { id: "day" as const, label: "Tag" },
                { id: "week" as const, label: "Woche" },
                { id: "agenda" as const, label: "Tagesliste" },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`calendar-view-${item.id}`}
                  onClick={() => {
                    setViewMode(item.id);
                    setOpenDropdown(null);
                  }}
                  className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-[#f4f5f7]"
                >
                  <span>{item.label}</span>
                  {viewMode === item.id ? <span className="font-bold">✓</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Date navigation group: < [DateBracket] > */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => shiftDate(viewMode === "week" ? -7 : -1)}
            aria-label={viewMode === "week" ? "Vorherige Woche" : "Vorheriger Tag"}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e1e4ea] bg-white text-[#1c1e21] hover:border-[#c5cad3]"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <DateBracket
            value={date}
            onChange={changeDate}
            ariaLabel="Datum"
            testId="calendar-date"
            displayText={viewMode === "week" ? formatWeekRangeLabel(mondayOfWeek) : undefined}
            className="[&>button]:h-8 [&>button]:text-xs [&>button]:font-medium"
          />
          <button
            type="button"
            onClick={() => shiftDate(viewMode === "week" ? 7 : 1)}
            aria-label={viewMode === "week" ? "Nächste Woche" : "Nächster Tag"}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e1e4ea] bg-white text-[#1c1e21] hover:border-[#c5cad3]"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Multi-week jump forward bracket: » ▾ (1–10 weeks, matching video 8s–11s) */}
        <div className="relative">
          <button
            type="button"
            aria-label="Wochen vorspringen"
            data-testid="calendar-jump-bracket"
            onClick={() => setOpenDropdown((prev) => (prev === "jump" ? null : "jump"))}
            className="flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-[#e1e4ea] bg-white px-2.5 text-xs font-medium text-[#1c1e21] hover:border-[#c5cad3]"
          >
            <ChevronsRight className="h-3.5 w-3.5 text-[#5f7084]" />
            <ChevronDown className="h-3.5 w-3.5 text-[#8b919a]" />
          </button>
          {openDropdown === "jump" ? (
            <div
              data-testid="calendar-jump-menu"
              className="absolute left-0 top-[calc(100%+4px)] z-40 max-h-60 w-36 overflow-y-auto rounded-lg border border-[#e1e4ea] bg-white py-1 shadow-lg"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((weeks) => (
                <button
                  key={weeks}
                  type="button"
                  onClick={() => {
                    shiftDate(weeks * 7);
                    setOpenDropdown(null);
                  }}
                  className="flex w-full items-center px-3 py-1.5 text-left text-xs hover:bg-[#f4f5f7]"
                >
                  {weeks === 1 ? "1 Woche" : `${weeks} Wochen`}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Employees bracket: 👤 Mitarbeiter ▾ */}
        <div className="relative">
          <button
            type="button"
            data-testid="calendar-employees-bracket"
            onClick={() =>
              setOpenDropdown((prev) => (prev === "employees" ? null : "employees"))
            }
            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[#e1e4ea] bg-white px-3 text-xs font-medium text-[#1c1e21] hover:border-[#c5cad3]"
          >
            <User className="h-3.5 w-3.5 text-[#5f7084]" />
            <span>
              {selectedStaffIds.length === 1
                ? staff.find((s) => s.id === selectedStaffIds[0])?.displayName ?? "Mitarbeiter"
                : selectedStaffIds.length > 1
                  ? `Mitarbeiter (${selectedStaffIds.length})`
                  : "Mitarbeiter"}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-[#8b919a]" />
          </button>
          {openDropdown === "employees" ? (
            <div
              data-testid="calendar-employees-menu"
              className="absolute left-0 top-[calc(100%+4px)] z-40 w-56 rounded-lg border border-[#e1e4ea] bg-white p-2 shadow-lg"
            >
              <div className="mb-1 flex items-center justify-between px-1 text-[11px] text-[#8b919a]">
                <span>Mitarbeiter / Fokus</span>
                {selectedStaffIds.length > 0 ? (
                  <button
                    type="button"
                    data-testid="calendar-employees-all"
                    onClick={() => setSelectedStaffIds([])}
                    className="font-medium text-[var(--brand-purple)] hover:underline"
                  >
                    Alle anzeigen
                  </button>
                ) : null}
              </div>
              {staff.map((member) => {
                const checked =
                  selectedStaffIds.length === 0 || selectedStaffIds.includes(member.id);
                return (
                  <div
                    key={member.id}
                    className="flex items-center justify-between rounded-md px-2 py-1 text-xs hover:bg-[#f4f5f7]"
                  >
                    <label className="flex flex-1 cursor-pointer items-center gap-2 truncate">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setSelectedStaffIds((prev) => {
                            if (prev.length === 0) {
                              return staff
                                .map((s) => s.id)
                                .filter((id) => id !== member.id);
                            }
                            return prev.includes(member.id)
                              ? prev.filter((id) => id !== member.id)
                              : [...prev, member.id];
                          });
                        }}
                        className="h-3.5 w-3.5 rounded border-[#cfd4dc] accent-[#111827]"
                      />
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: member.color }}
                      />
                      <span className="truncate">{member.displayName}</span>
                    </label>
                    <button
                      type="button"
                      data-testid={`focus-staff-${member.id}`}
                      onClick={() => {
                        setSelectedStaffIds([member.id]);
                        setOpenDropdown(null);
                      }}
                      className="ml-2 text-[10px] text-[#8b919a] hover:text-[#1c1e21]"
                    >
                      Nur
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Show all bracket: 👤 Alle anzeigen ▾ */}
        <div className="relative">
          <button
            type="button"
            data-testid="calendar-showall-bracket"
            onClick={() => setOpenDropdown((prev) => (prev === "showAll" ? null : "showAll"))}
            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[#e1e4ea] bg-white px-3 text-xs font-medium text-[#1c1e21] hover:border-[#c5cad3]"
          >
            <User className="h-3.5 w-3.5 text-[#5f7084]" />
            <span>
              {showFilter === "all"
                ? "Alle anzeigen"
                : showFilter === "scheduled"
                  ? "Im Dienst"
                  : "Mit Terminen"}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-[#8b919a]" />
          </button>
          {openDropdown === "showAll" ? (
            <div className="absolute left-0 top-[calc(100%+4px)] z-40 w-44 rounded-lg border border-[#e1e4ea] bg-white py-1 shadow-lg">
              {[
                { id: "all" as const, label: "Alle anzeigen", resetStaff: true },
                { id: "scheduled" as const, label: "Im Dienst", resetStaff: false },
                { id: "booked" as const, label: "Mit Terminen", resetStaff: false },
              ].map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => {
                    setShowFilter(option.id);
                    if (option.resetStaff) setSelectedStaffIds([]);
                    setOpenDropdown(null);
                  }}
                  className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-[#f4f5f7]"
                >
                  <span>{option.label}</span>
                  {showFilter === option.id ? <span className="font-bold">✓</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Search magnifying glass bracket */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Mitarbeiter suchen"
            onClick={() => {
              if (searchOpen) setQuery("");
              setSearchOpen((prev) => !prev);
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e1e4ea] bg-white text-[#5f7084] hover:border-[#c5cad3] hover:text-[#1c1e21]"
          >
            <Search className="h-3.5 w-3.5" />
          </button>
          {searchOpen ? (
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Mitarbeiter filtern"
              className="h-8 w-36 rounded-lg border border-[#e1e4ea] bg-white px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-[var(--brand-ring)]"
              aria-label="Mitarbeiter filtern"
            />
          ) : null}
        </div>

        {/* Far-right dark navy button: Termin erstellen */}
        <button
          type="button"
          data-testid="calendar-create-appointment"
          onClick={() => {
            const member = visibleStaff[0];
            if (!activeSalon || !ready) {
              pendingCreateRef.current = true;
              setMessage("Kalender wird geladen. Der Dialog öffnet sich gleich.");
              return;
            }
            if (!member) {
              setMessage("Bitte eine Mitarbeiterin oder einen Mitarbeiter auswählen.");
              return;
            }
            pendingCreateRef.current = false;
            openCreate(member.id, minutesLabel(openMinutes));
          }}
          className="ml-auto h-9 rounded-lg bg-[#111827] px-4 text-xs font-semibold text-white shadow-sm hover:bg-[#1f2937] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-ring)]"
        >
          Termin erstellen
        </button>
      </div>

      {message ? (
        <p role="status" className="mb-2 flex flex-wrap items-center gap-2 text-sm" data-testid="calendar-message">
          {message}
          {undoMove ? (
            <button
              type="button"
              className="min-h-11 rounded border px-3 font-semibold"
              data-testid="calendar-undo"
              onClick={() => {
                const current = appointments.find((item) => item.id === undoMove.id);
                if (!current) return;
                setUndoMove(null);
                void commitAppointmentMove({
                  appointment: { ...current, date: undoMove.date, staffId: current.staffId, startMinute: current.startMinute, endMinute: current.endMinute },
                  targetStaffId: undoMove.staffId,
                  targetStartMinute: Number(undoMove.start.slice(0, 2)) * 60 + Number(undoMove.start.slice(3, 5)),
                  targetEndMinute: current.endMinute,
                  allowUnavailableOverride: false,
                });
              }}
            >
              Rückgängig
            </button>
          ) : null}
        </p>
      ) : null}
      {loadError && (
        <div
          role="alert"
          data-testid="calendar-load-error"
          className="mb-2 rounded-md bg-amber-50 p-2 text-sm text-amber-950"
        >
          Kalender konnte nicht aktualisiert werden. Bitte vor der nächsten Änderung neu laden.{" "}
          <button className="font-semibold underline" onClick={() => void reload()}>
            Erneut versuchen
          </button>
        </div>
      )}
      {ready && events.some((eventItem) => eventItem.kind !== "absence") ? (
        <div className="mb-2 flex flex-wrap gap-1.5" data-testid="calendar-events-bar">
          {events
            .filter((eventItem) => eventItem.kind !== "absence")
            .map((eventItem) => (
              <span
                key={eventItem.id}
                data-testid={`calendar-event-${eventItem.id}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs"
              >
                <span className="font-semibold text-muted-foreground">
                  {eventItem.kind === "chore" ? "Aufgabe" : "Notiz"}:
                </span>
                <span>{eventItem.description}</span>
              </span>
            ))}
        </div>
      ) : null}

      {!ready ? (
        <p role="status" className="p-4 text-sm">{loadError ? "Keine aktuellen Daten." : "Termine werden geladen …"}</p>
      ) : !visibleStaff.length ? (
        <div className="rounded-md border bg-card p-4 text-sm">
          {staff.length ? "Keine passenden Teammitglieder." : "Für diesen Salon ist noch kein Team eingerichtet."}
          {staff.length > 0 && <button type="button" className="ml-2 underline" onClick={() => {
            setSelectedStaffIds([]); setQuery(""); setShowFilter("all");
          }}>Filter zurücksetzen</button>}
        </div>
      ) : viewMode === "agenda" ? (
        <DayAgenda columns={columns} onOpen={openDetails} onRebook={rebook} />
      ) : (
        <ScheduleGrid
          columns={columns} week={viewMode === "week"} interval={slotIntervalMinutes}
          focusId={selectedStaffIds.length === 1 ? selectedStaffIds[0] : null}
          onFocusStaff={(id) => setSelectedStaffIds(id ? [id] : [])}
          today={todayStr} nowMinute={nowMinute} weekNum={weekNum} scroller={dayGridScrollRef}
          onDay={(day) => { changeDate(day); setViewMode("day"); }}
          onList={(day) => { changeDate(day); setViewMode("agenda"); }}
          onCreate={openCreate} onOpen={openDetails}
          drag={activeDrag} onDrag={startAppointmentPointerDrag}
          onAbsence={(absence, anchor) => {
            const member = staff.find((s) => s.id === absence.staffId);
            if (!member) return;
            const rect = anchor.getBoundingClientRect();
            setSelected(null);
            setSelectedAbsence({
              absence, staffName: member.displayName, staffColor: member.color,
              anchor: { top: rect.top, left: rect.right },
            });
          }}
        />
      )}

      {slot && activeSalon ? (
        <AppointmentModal
          salonId={activeSalon.id}
          initialDate={slot.date}
          initialServiceId={slot.serviceId}
          preselectedCustomer={slot.customer}
          initialStart={slot.start}
          initialStaffId={slot.staffId}
          initialStaff={staff}
          services={services}
          initialNotes={slot.notes}
          initialTechnicianPreference={slot.technicianPreference}
          onClose={() => {
            setSlot(null);
            openerRef.current?.focus();
          }}
          onBooked={async (customMessage, bookedDate) => {
            setSlot(null);
            if (bookedDate && bookedDate !== date) changeDate(bookedDate);
            if (!bookedDate || bookedDate === date || (viewMode === "week" && weekDays.includes(bookedDate))) {
              await reload();
            }
            setMessage(customMessage ?? "Termin gespeichert.");
            openerRef.current?.focus();
          }}
        />
      ) : null}

      {/* Floating Appointment Detail Popover & Two-Column Edit Modal (video 45s–53s) */}
      {selected ? (
        <AppointmentDetailPopover
          appointment={selected}
          salonId={activeSalon?.id ?? "salon_jeannie"}
          date={selected.date ?? date}
          staff={staff}
          services={services}
          anchorRect={selectedAnchor}
          onClose={() => setSelected(null)}
          onUpdated={async (msg) => {
            setSelected(null);
            await reload();
            setMessage(msg);
          }}
          onCancelled={async () => {
            setSelected(null);
            await reload();
            setMessage("Termin storniert.");
          }}
          onError={(err) => setMessage(err)}
          onRefresh={reload}
          onRebookWeeks={(weeks) => {
            if (selected) rebook(selected, weeks);
          }}
        />
      ) : null}

      {/* Floating Absence / Unavailability Popover (video 44.0s) */}
      {selectedAbsence && typeof document !== "undefined"
        ? createPortal(
            <div
              className="fixed inset-0 z-40 bg-black/15"
              onMouseDown={() => setSelectedAbsence(null)}
            >
              <div
                role="dialog"
                aria-modal="true"
                data-testid="absence-popover"
                onMouseDown={(e) => e.stopPropagation()}
                style={{
                  top: Math.min(Math.max(16, selectedAbsence.anchor.top - 10), 480),
                  left: Math.min(Math.max(16, selectedAbsence.anchor.left + 12), 620),
                }}
                className="fixed z-50 w-[300px] rounded-xl border border-[#e6e8ee] bg-white p-4 shadow-xl"
              >
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#1c1e21]">
                    {selectedAbsence.absence.reason}
                  </h2>
                  <button
                    type="button"
                    aria-label="Schließen"
                    onClick={() => setSelectedAbsence(null)}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-[#8b919a] hover:bg-[#f4f5f7]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-2 text-xs text-[#1c1e21]">
                  {minutesLabel(selectedAbsence.absence.startMinute)} -{" "}
                  {minutesLabel(selectedAbsence.absence.endMinute)}
                </p>
                <div className="mt-3 space-y-2 border-t border-[#f0f2f5] pt-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className="flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold"
                      style={{ backgroundColor: selectedAbsence.staffColor }}
                    >
                      {selectedAbsence.staffName[0]}
                    </span>
                    <span className="font-medium text-[#b42318]">
                      {selectedAbsence.staffName} ist nicht verfügbar
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[#5f7084]">
                    <Clock className="h-3.5 w-3.5" />
                    <span>
                      {selectedAbsence.absence.endMinute - selectedAbsence.absence.startMinute} Min.
                    </span>
                  </div>
                </div>
                {rescue && rescue.appointments.length > 0 ? (
                  <div className="mt-3 space-y-2 border-t border-[#f0f2f5] pt-3" data-testid="rescue-list">
                    <p className="text-xs font-semibold">Kolleginnen im selben Salon</p>
                    {rescue.appointments.map((visit) => (
                      <div key={visit.appointmentId} className="text-xs">
                        <p className="font-medium">{visit.customerName} · {visit.serviceName}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {visit.candidates.map((person) => (
                            <button
                              key={person.staffId}
                              type="button"
                              className="h-11 rounded-lg border border-[#e1e4ea] px-3 text-xs font-semibold"
                              onClick={() => void api(`/api/appointments/${visit.appointmentId}`, {
                                method: "PATCH",
                                body: JSON.stringify({
                                  expectedVersion: visit.version,
                                  date: visit.date,
                                  start: visit.start,
                                  staffId: person.staffId,
                                }),
                              }).then(async () => {
                                setSelectedAbsence(null);
                                await reload();
                                setMessage(`Termin an ${person.displayName} übergeben.`);
                              }).catch((error: unknown) => {
                                setMessage(error instanceof Error ? error.message : "Umplanung fehlgeschlagen.");
                              })}
                            >
                              {person.displayName}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
                <div className="mt-3 flex items-center justify-end border-t border-[#f0f2f5] pt-3">
                  <button
                    type="button"
                    data-testid="absence-cancel"
                    onClick={async () => {
                      const absId = selectedAbsence.absence.id;
                      try {
                        await api(
                          `/api/absences?salonId=${encodeURIComponent(activeSalon?.id ?? "salon_jeannie")}&id=${encodeURIComponent(absId)}`,
                          { method: "DELETE" },
                        );
                        setSelectedAbsence(null);
                        await reload();
                        setMessage("Abwesenheit storniert.");
                      } catch (err) {
                        setMessage(
                          err instanceof Error
                            ? err.message
                            : "Abwesenheit konnte nicht storniert werden.",
                        );
                      }
                    }}
                    className="h-8 rounded-lg border border-[#e1e4ea] bg-white px-2.5 text-xs font-medium text-[#b42318] hover:bg-[#fff5f5]"
                  >
                    Stornieren
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {/* Drag & Drop Soft Unavailability Confirmation Modal (matching video 09.1s–13.4s) */}
      {dragWarning ? (
        <DragAvailabilityConfirmModal
          warning={dragWarning}
          saving={dragSaving}
          onCancel={() => {
            if (!dragSaving) setDragWarning(null);
          }}
          onConfirm={async () => {
            const appt = appointments.find((item) => item.id === dragWarning.appointmentId);
            if (!appt) {
              setDragWarning(null);
              return;
            }
            await commitAppointmentMove({
              appointment: appt,
              targetStaffId: dragWarning.targetStaffId,
              targetStartMinute: dragWarning.targetStartMinute,
              targetEndMinute: dragWarning.targetEndMinute,
              allowUnavailableOverride: true,
            });
          }}
        />
      ) : null}
      {preferenceMove ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-xl bg-white p-4 shadow-xl">
            <h2 className="text-base font-semibold">Wunschmitarbeiterin</h2>
            <p className="mt-2 text-sm">
              {preferenceMove.appointment.customerName} hat {preferenceMove.targetStaffName} nicht als Wunsch gewählt.
              Trotzdem verschieben?
            </p>
            <div className="mt-4 flex gap-2">
              <button type="button" className="h-11 flex-1 rounded-lg border" onClick={() => setPreferenceMove(null)}>
                Abbrechen
              </button>
              <button
                type="button"
                data-testid="preference-move-confirm"
                className="h-11 flex-1 rounded-lg bg-[#111827] text-sm font-semibold text-white"
                onClick={() => {
                  const move = preferenceMove;
                  setPreferenceMove(null);
                  void commitAppointmentMove({
                    appointment: move.appointment,
                    targetStaffId: move.targetStaffId,
                    targetStartMinute: move.targetStartMinute,
                    targetEndMinute: move.targetEndMinute,
                    allowUnavailableOverride: false,
                  });
                }}
              >
                Trotzdem verschieben
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function todayIso() {
  return berlinToday();
}
