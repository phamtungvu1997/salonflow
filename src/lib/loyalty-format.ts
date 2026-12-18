/** Informational EUR labels. Prices stay estimates; nothing is captured. */

export function formatEuroCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(Math.round(cents));
  const euros = Math.floor(absolute / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const centsPart = String(absolute % 100).padStart(2, "0");
  return `${sign}${euros},${centsPart} €`;
}

export function stampDots(current: number, required: number): string {
  const safeRequired = Math.max(1, required);
  const filled = Math.max(0, Math.min(current, safeRequired));
  return `${"●".repeat(filled)}${"○".repeat(safeRequired - filled)}`;
}

export function stampProgressLabel(current: number, required: number): string {
  return `${stampDots(current, required)} ${current}/${required} Stempel`;
}

export function rewardReadyLabel(cents: number): string {
  return `🎁 ${formatEuroCents(cents)} Treue-Bonus bereit!`;
}

export function rewardAttachedLabel(cents: number): string {
  return `🎁 -${formatEuroCents(cents)} Treue-Bonus (an der Kasse abziehen)`;
}

export function estimatedPriceLabel(catalogCents: number, rewardCents: number): string {
  const next = Math.max(0, catalogCents - rewardCents);
  return `${formatEuroCents(catalogCents)} → ${formatEuroCents(next)}`;
}
