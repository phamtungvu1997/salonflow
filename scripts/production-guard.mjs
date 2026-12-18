/** True only for a real production runtime. Vercel preview keeps the synthetic desk. */
export function isProductionRuntime(env = process.env) {
  if (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development") return false;
  return env.SALONFLOW_ENV === "production" || env.VERCEL_ENV === "production";
}

export function assertSyntheticSeedAllowed(env = process.env) {
  if (!isProductionRuntime(env)) return;
  console.error(
    "Refusing fictional users and demo passwords because this process is production. Use npm run auth:provision-owner.",
  );
  process.exit(1);
}
