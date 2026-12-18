/** True only for a real production runtime. Vercel preview keeps the synthetic desk. */
export function isProductionRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development") return false;
  return env.SALONFLOW_ENV === "production" || env.VERCEL_ENV === "production";
}

export function assertProductionEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const missing: string[] = [];
  if (!env.DATABASE_URL) missing.push("DATABASE_URL");
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) missing.push("SESSION_SECRET");
  if (env.TZ && env.TZ !== "Europe/Berlin" && env.SALONFLOW_TZ && env.SALONFLOW_TZ !== "Europe/Berlin") {
    missing.push("SALONFLOW_TZ");
  }
  if (env.ENABLE_LIVE_NOTIFICATIONS === "true" && !env.SMTP_URL && !env.RESEND_API_KEY) {
    missing.push("SMTP_URL or RESEND_API_KEY");
  }
  return missing;
}
