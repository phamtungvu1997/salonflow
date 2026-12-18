const HEADER_ALIASES = {
  legacyId: ["id", "termin-id", "appointment_id", "booking_id", "salonized_id"],
  customerId: ["customer_id", "kunden-id", "kundenid"],
  name: ["name", "kundenname", "customer", "customer_name", "kunde"],
  phone: ["phone", "telefon", "mobil", "mobile", "handy"],
  email: ["email", "e-mail", "mail"],
  service: ["service", "leistung", "treatment", "behandlung"],
  duration: ["duration", "dauer", "duration_minutes", "dauer_minuten"],
  price: ["price", "preis", "price_eur", "preis_eur"],
  staff: ["staff", "mitarbeiter", "mitarbeiterin", "employee", "techniker"],
  date: ["date", "datum", "appointment_date"],
  start: ["start", "uhrzeit", "time", "von"],
  notes: ["notes", "notiz", "notizen", "hinweis"],
  optIn: ["marketing_opt_in", "newsletter", "werbung"],
};

export function normalizePhone(raw) {
  if (!raw) return null;
  let digits = String(raw).trim();
  if (!digits) return null;
  digits = digits.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  if (digits.startsWith("0")) digits = `+49${digits.slice(1)}`;
  if (digits.startsWith("49")) digits = `+${digits}`;
  if (!digits.startsWith("+") || digits.length < 8) return null;
  return digits;
}

function headerKey(cell) {
  return String(cell ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function mapHeaders(headerRow) {
  const map = {};
  headerRow.forEach((cell, index) => {
    const key = headerKey(cell);
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (aliases.includes(key)) map[field] = index;
    }
  });
  return map;
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const source = String(text).replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === "," || char === ";") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (char !== "\r") cell += char;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((item) => item.some((value) => String(value).trim()));
}

function field(row, headers, name) {
  const index = headers[name];
  if (index === undefined) return "";
  return String(row[index] ?? "").trim();
}

function eurosToCents(value) {
  if (!value) return null;
  const normalized = value.replace("€", "").trim().replace(/\./g, "").replace(",", ".");
  const amount = Number(normalized);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
}

function fingerprint(parts) {
  return parts.map((part) => String(part ?? "").trim().toLowerCase()).join("|");
}

export function reconcileSalonized(csvText) {
  const table = parseCsv(csvText);
  if (table.length < 2) {
    return {
    errors: ["Die Datei enthält keine Datenzeilen."],
    customers: [],
    appointments: [],
    historicalVisits: {},
    rewardsMinted: 0,
  };
  }
  const headers = mapHeaders(table[0]);
  const errors = [];
  if (headers.name === undefined) errors.push("Spalte für den Kundennamen fehlt.");
  if (headers.date === undefined || headers.start === undefined) {
    errors.push("Spalten für Datum und Uhrzeit fehlen.");
  }
  const customers = new Map();
  const appointments = [];
  for (const [offset, row] of table.slice(1).entries()) {
    const line = offset + 2;
    const name = field(row, headers, "name");
    const phone = normalizePhone(field(row, headers, "phone"));
    const email = field(row, headers, "email").toLowerCase();
    const legacyCustomer = field(row, headers, "customerId") || fingerprint([phone, email, name]);
    if (!name) {
      errors.push(`Zeile ${line}: Kundenname fehlt.`);
      continue;
    }
    if (!customers.has(legacyCustomer)) {
      customers.set(legacyCustomer, {
        legacyId: legacyCustomer,
        name,
        phone,
        email: email || null,
        marketingOptIn: /^(1|true|ja|yes)$/i.test(field(row, headers, "optIn")),
      });
    }
    const date = field(row, headers, "date");
    const start = field(row, headers, "start");
    const service = field(row, headers, "service");
    const staff = field(row, headers, "staff");
    if (!date || !start || !service) {
      errors.push(`Zeile ${line}: Datum, Uhrzeit oder Leistung fehlt.`);
      continue;
    }
    const legacyAppointment = field(row, headers, "legacyId") || fingerprint([legacyCustomer, date, start, service, staff]);
    appointments.push({
      line,
      legacyId: legacyAppointment,
      customerLegacyId: legacyCustomer,
      date: date.includes(".") ? date.split(".").reverse().join("-") : date,
      start: start.slice(0, 5),
      service,
      staff,
      duration: Number(field(row, headers, "duration")) || 60,
      priceCents: eurosToCents(field(row, headers, "price")),
      notes: field(row, headers, "notes"),
    });
  }
  return {
    errors,
    customers: [...customers.values()],
    appointments,
    historicalVisits: historicalVisitCounts(appointments, berlinTodayIso()),
    rewardsMinted: 0,
  };
}

export function berlinTodayIso(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function historicalVisitCounts(appointments, todayIso) {
  const counts = {};
  for (const appointment of appointments) {
    if (appointment.date && appointment.date < todayIso) {
      const key = appointment.customerLegacyId;
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return counts;
}

export async function importSalonized(sql, csvText, options) {
  const report = reconcileSalonized(csvText);
  const salonId = options.salonId;
  const staffRows = await sql`
    SELECT s.id, s.display_name FROM staff s
    JOIN staff_salon_assignments a ON a.staff_id = s.id AND a.salon_id = ${salonId} AND a.active
  `;
  const serviceRows = await sql`
    SELECT s.id, s.name FROM services s
    JOIN salon_services ss ON ss.service_id = s.id AND ss.salon_id = ${salonId} AND ss.active
  `;
  const staffByName = new Map(staffRows.map((row) => [row.display_name.trim().toLowerCase(), row.id]));
  const serviceByName = new Map(serviceRows.map((row) => [row.name.trim().toLowerCase(), row.id]));
  const unmappedStaff = new Set();
  const unmappedServices = new Set();
  for (const appointment of report.appointments) {
    if (appointment.staff && !staffByName.has(appointment.staff.toLowerCase())) unmappedStaff.add(appointment.staff);
    if (!serviceByName.has(appointment.service.toLowerCase())) unmappedServices.add(appointment.service);
  }
  const summary = {
    customers: report.customers.length,
    appointments: report.appointments,
    errors: report.errors,
    unmappedStaff: [...unmappedStaff],
    unmappedServices: [...unmappedServices],
    historicalVisits: report.historicalVisits ?? {},
    rewardsMinted: 0,
    written: false,
  };
  const mapped = {
    ...summary,
    customerIds: {},
    staffByName: Object.fromEntries(staffByName),
    serviceByName: Object.fromEntries(serviceByName),
  };
  if (!options.writeCustomers || summary.errors.length || summary.unmappedStaff.length || summary.unmappedServices.length) {
    return mapped;
  }

  const customerIds = {};
  await sql.begin(async (tx) => {
    for (const customer of report.customers) {
      const existing = await tx`
        SELECT id FROM customers WHERE legacy_salonized_id = ${customer.legacyId} LIMIT 1
      `;
      if (existing[0]) {
        customerIds[customer.legacyId] = existing[0].id;
        await tx`
          UPDATE customers
          SET display_name = ${customer.name},
              phone_normalized = ${customer.phone},
              email = ${customer.email},
              marketing_opt_in = ${customer.marketingOptIn}
          WHERE id = ${existing[0].id}
        `;
        continue;
      }
      const id = `cust_${crypto.randomUUID()}`;
      await tx`
        INSERT INTO customers (
          id, display_name, phone_normalized, email, home_salon_id, legacy_salonized_id, marketing_opt_in
        ) VALUES (
          ${id}, ${customer.name}, ${customer.phone}, ${customer.email}, ${salonId},
          ${customer.legacyId}, ${customer.marketingOptIn}
        )
      `;
      customerIds[customer.legacyId] = id;
    }
  });
  return {
    ...summary,
    written: true,
    customerIds,
    staffByName: Object.fromEntries(staffByName),
    serviceByName: Object.fromEntries(serviceByName),
    appointments: report.appointments,
  };
}
