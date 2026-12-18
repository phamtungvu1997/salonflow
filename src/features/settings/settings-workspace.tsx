"use client";

import { useCallback, useEffect, useState } from "react";

import { IntegrationsWorkspace } from "@/features/integrations/integrations-workspace";
import { useSalon } from "@/features/salons/salon-context";

import { BillingSection } from "./billing-section";
import { ReportsSection } from "./reports-section";
import { WidgetsSection } from "./widgets-section";
import { EmployeesSettingsSection, UserAccountsSection } from "./employees-users-sections";
import { ResourcesSettingsSection } from "./resources-section";
import {
  CompanyInfoSection,
  DataExportSection,
  GeneralSettingsSection,
  HubOverviewSection,
} from "./general-company-sections";
import {
  CustomerSettingsSection,
  DeferredV1Section,
  OnlineBookingsSection,
} from "./online-customers-sections";
import { SalonizedImportSection } from "./salonized-import-section";
import { ServicesSettingsSection } from "./services-categories-sections";
import {
  type AbsenceRecord,
  type ActivityLogRow,
  type NationalHolidayRow,
  type SalonSettingsRecord,
  type ServiceCategoryRecord,
  type ServiceRecord,
  type SettingsSectionId,
  type SettingsStats,
  type StaffMemberRecord,
  type UserAccountRow,
  SETTINGS_NAV_GROUPS,
} from "./settings-types";
import {
  AbsencesSettingsSection,
  CalendarSettingsSection,
  TimetableSettingsSection,
} from "./timetable-absences-calendar-sections";

const DEFAULT_SETTINGS: SalonSettingsRecord = {
  salonId: "salon_jeannie",
  language: "de-DE",
  currency: "EUR",
  timeZone: "Europe/Berlin",
  weekStart: "monday",
  timeFormat: "24h",
  ipRestrictionEnabled: false,
  ipWhitelist: "",
  postalCode: "22303",
  houseNumber: "3",
  addressLine: "Borgweg",
  city: "Hamburg",
  phone: "+49 40 60950950",
  notificationEmail: "info@jeannie-nagelstudio.de",
  billingEmail: "info@jeannie-nagelstudio.de",
  smsSender: "Jeannie",
  smsNotificationPhone: "+49 1520 2384968",
  facebookHandle: "",
  instagramHandle: "jeanniehamburg",
  slotIntervalMinutes: 15,
  appointmentColorMode: "category",
  hideUnscheduledStaff: false,
  endBufferEnabled: false,
  allowOnlineCancel: true,
  onlineCancelLeadHours: 1,
  allowOnlineReschedule: true,
  onlineRescheduleLeadHours: 1,
  noShowEmailPrompt: false,
  emailReminderEnabled: true,
  emailReminderLeadHours: 12,
  customerLabels: ["Favorit", "Stammkundin"],
  customFields: ["Bevorzugte Nagelform"],
  onlineBookingEnabled: true,
  onlineAllowStaffChoice: true,
  onlineShowPrice: true,
  onlineShowDuration: true,
  onlineIntervalMinutes: 60,
  onlineAdvanceMonths: 12,
  onlineWidgetColor: "#18202c",
};

export function SettingsWorkspace({
  initialSection = "hub",
}: {
  initialSection?: SettingsSectionId;
} = {}) {
  const { activeSalon } = useSalon();
  const salonId = activeSalon?.id ?? "salon_jeannie";
  const activeSalonName = activeSalon?.name ?? "Jeannie Nagelstudio";

  const [activeSection, setActiveSection] = useState<SettingsSectionId>(initialSection);

  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection]);
  const [settings, setSettings] = useState<SalonSettingsRecord>(DEFAULT_SETTINGS);
  const [stats, setStats] = useState<SettingsStats>({
    totalCustomers: 0,
    totalAppointments: 0,
    activeStaff: 0,
    activeServices: 0,
  });
  const [userAccounts, setUserAccounts] = useState<UserAccountRow[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRow[]>([]);
  const [staff, setStaff] = useState<StaffMemberRecord[]>([]);
  const [categories, setCategories] = useState<ServiceCategoryRecord[]>([]);
  const [services, setServices] = useState<ServiceRecord[]>([]);
  const [nationalHolidays, setNationalHolidays] = useState<NationalHolidayRow[]>([]);
  const [absences, setAbsences] = useState<AbsenceRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAllSettingsData = useCallback(async () => {
    if (!salonId) return;
    const [settingsRes, staffRes, servicesRes, absencesRes] = await Promise.all([
      fetch(`/api/settings?salonId=${encodeURIComponent(salonId)}`),
      fetch(`/api/staff?salonId=${encodeURIComponent(salonId)}&includeInactive=true`),
      fetch(`/api/services?salonId=${encodeURIComponent(salonId)}&includeInactive=true`),
      fetch(`/api/absences?salonId=${encodeURIComponent(salonId)}`),
    ]);

    if (settingsRes.ok) {
      const data = (await settingsRes.json()) as {
        settings?: SalonSettingsRecord;
        stats?: SettingsStats;
        userAccounts?: UserAccountRow[];
        activityLogs?: ActivityLogRow[];
      };
      if (data.settings) setSettings(data.settings);
      if (data.stats) setStats(data.stats);
      if (data.userAccounts) setUserAccounts(data.userAccounts);
      if (data.activityLogs) setActivityLogs(data.activityLogs);
    }

    if (staffRes.ok) {
      const data = (await staffRes.json()) as { staff?: StaffMemberRecord[] };
      if (data.staff) setStaff(data.staff);
    }

    if (servicesRes.ok) {
      const data = (await servicesRes.json()) as {
        categories?: ServiceCategoryRecord[];
        services?: ServiceRecord[];
      };
      if (data.categories) setCategories(data.categories);
      if (data.services) setServices(data.services);
    }

    if (absencesRes.ok) {
      const data = (await absencesRes.json()) as {
        nationalHolidays?: NationalHolidayRow[];
        absences?: AbsenceRecord[];
      };
      if (data.nationalHolidays) setNationalHolidays(data.nationalHolidays);
      if (data.absences) setAbsences(data.absences);
    }

    setLoading(false);
  }, [salonId]);

  useEffect(() => {
    void loadAllSettingsData();
  }, [loadAllSettingsData]);

  async function saveSalonSettingsPatch(
    patch: Partial<SalonSettingsRecord> & { salonName?: string },
  ) {
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        salonId,
        ...patch,
      }),
    });
    if (res.ok) {
      const body = (await res.json()) as { settings?: SalonSettingsRecord };
      if (body.settings) setSettings(body.settings);
    }
  }

  return (
    <div
      data-testid="page-einstellungen"
      className="flex min-h-0 min-w-0 flex-col md:min-h-[calc(100vh-52px)] md:flex-row"
    >
      {/* Secondary Settings Sidebar matching Salonized video 00:05 – 05:26 */}
      <aside
        data-testid="settings-secondary-sidebar"
        aria-label="Einstellungen-Navigation"
        className="max-h-52 w-full shrink-0 overflow-y-auto border-b border-border bg-card px-3 py-3 select-none md:max-h-none md:w-56 md:border-b-0 md:border-r md:py-4"
      >
        <button
          type="button"
          data-testid="settings-nav-hub"
          onClick={() => setActiveSection("hub")}
          className={`mb-3 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm font-bold transition ${
            activeSection === "hub"
              ? "bg-slate-100 text-slate-900"
              : "text-slate-900 hover:bg-slate-50"
          }`}
        >
          <span>Einstellungen</span>
          <span className="text-[10px] font-semibold text-slate-400">Übersicht</span>
        </button>

        <div className="space-y-4">
          {SETTINGS_NAV_GROUPS.map((group) => (
            <div key={group.groupLabel}>
              <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {group.groupLabel}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const isActive = activeSection === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        data-testid={`settings-nav-${item.id}`}
                        onClick={() => setActiveSection(item.id)}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                          isActive
                            ? "bg-slate-200/80 font-bold text-slate-900"
                            : "font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                        }`}
                      >
                        <span className="truncate">{item.label}</span>
                        {item.deferredV1 ? (
                          <span className="ml-1 rounded-sm bg-slate-100 px-1 py-0.5 text-[9px] font-semibold text-slate-400">
                            V2
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="min-w-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
        {/* Keep placeholder-notice testid accessible across all tabs for navigation.spec.ts */}
        {activeSection !== "hub" ? (
          <div data-testid="placeholder-notice" className="sr-only">
            SalonFlow Einstellungen ({activeSalonName})
          </div>
        ) : null}

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-500">
            Einstellungen werden geladen…
          </div>
        ) : null}

        {!loading && activeSection === "hub" ? (
          <HubOverviewSection
            salonName={activeSalonName}
            stats={stats}
            onSelectSection={setActiveSection}
          />
        ) : null}

        {!loading && activeSection === "general" ? (
          <GeneralSettingsSection
            key={`gen_${salonId}_${settings.weekStart}_${settings.timeFormat}`}
            settings={settings}
            onSave={saveSalonSettingsPatch}
          />
        ) : null}

        {!loading && activeSection === "export" ? <DataExportSection /> : null}

        {!loading && activeSection === "billing" ? (
          <BillingSection salonId={salonId} salonName={activeSalonName} />
        ) : null}

        {!loading && activeSection === "users" ? (
          <>
            <UserAccountsSection
              salonId={salonId}
              userAccounts={userAccounts}
              activityLogs={activityLogs}
              onRefresh={loadAllSettingsData}
            />
            <SalonizedImportSection salonId={salonId} />
          </>
        ) : null}

        {!loading && activeSection === "company" ? (
          <CompanyInfoSection
            key={`comp_${salonId}_${settings.postalCode}_${settings.phone}`}
            salonName={activeSalonName}
            settings={settings}
            onSave={saveSalonSettingsPatch}
          />
        ) : null}

        {!loading && activeSection === "absences" ? (
          <AbsencesSettingsSection
            salonId={salonId}
            staff={staff}
            nationalHolidays={nationalHolidays}
            absences={absences}
            onRefresh={loadAllSettingsData}
          />
        ) : null}

        {!loading && activeSection === "employees" ? (
          <EmployeesSettingsSection
            salonId={salonId}
            staff={staff}
            categories={categories}
            services={services}
            onRefresh={loadAllSettingsData}
          />
        ) : null}

        {!loading && activeSection === "resources" ? (
          <ResourcesSettingsSection salonId={salonId} />
        ) : null}

        {!loading && activeSection === "timetable" ? (
          <TimetableSettingsSection
            salonId={salonId}
            salonName={activeSalonName}
            staff={staff}
            onRefresh={loadAllSettingsData}
          />
        ) : null}

        {!loading && activeSection === "calendar" ? (
          <CalendarSettingsSection
            key={`cal_${salonId}_${settings.slotIntervalMinutes}_${settings.appointmentColorMode}`}
            settings={settings}
            onSave={saveSalonSettingsPatch}
          />
        ) : null}

        {!loading && activeSection === "services" ? (
          <ServicesSettingsSection
            salonId={salonId}
            categories={categories}
            services={services}
            staff={staff}
            onRefresh={loadAllSettingsData}
          />
        ) : null}

        {!loading && activeSection === "online-bookings" ? (
          <OnlineBookingsSection
            key={`online_${salonId}_${settings.onlineIntervalMinutes}`}
            salonId={salonId}
            salonName={activeSalonName}
            settings={settings}
            services={services}
            categories={categories}
            staff={staff}
            onSave={saveSalonSettingsPatch}
          />
        ) : null}

        {!loading && activeSection === "customer-settings" ? (
          <CustomerSettingsSection
            key={`cust_${salonId}_${settings.customerLabels?.join(",")}`}
            settings={settings}
            onSave={saveSalonSettingsPatch}
          />
        ) : null}

        {!loading && activeSection === "reports" ? <ReportsSection salonId={salonId} /> : null}

        {!loading &&
        (activeSection === "invoices" ||
          activeSection === "vat" ||
          activeSection === "loyalty" ||
          activeSection === "microsite" ||
          activeSection === "feedback-widget" ||
          activeSection === "pricing-widget" ||
          activeSection === "giftcard") ? (
          <WidgetsSection salonId={salonId} section={activeSection} />
        ) : null}

        {!loading && activeSection === "integrations" ? (
          <IntegrationsWorkspace embedded />
        ) : null}

        {!loading && activeSection === "forms" ? (
          <DeferredV1Section
            title="Formulare"
            reason="Dieser Bereich wurde im Salonized-Referenzvideo dokumentiert und bleibt in dieser Version geschlossen."
          />
        ) : null}
      </div>
    </div>
  );
}
