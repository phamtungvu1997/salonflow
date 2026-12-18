import QRCode from "qrcode";
import { headers } from "next/headers";

import { rewardReadyLabel, stampProgressLabel } from "@/lib/loyalty-format";
import { getSql } from "@/server/db";
import { readPublicPass } from "@/server/loyalty";

export default async function LoyaltyPassPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const pass = await readPublicPass(getSql(), token);
  if (!pass) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 text-center">
        <h1 className="text-2xl font-semibold">Diese Karte ist ungültig.</h1>
        <p className="mt-2 text-sm text-neutral-600">Bitten Sie den Empfang, die Stempelkarte erneut zu öffnen.</p>
      </main>
    );
  }
  const headerList = await headers();
  const host = headerList.get("x-forwarded-host") ?? headerList.get("host") ?? "localhost";
  const proto = headerList.get("x-forwarded-proto") ?? "http";
  const qr = await QRCode.toString(`${proto}://${host}/karte/${token}`, { type: "svg", margin: 1, width: 280 });
  const progress = pass.rewardAvailable
    ? rewardReadyLabel(pass.rewardAmountCents)
    : stampProgressLabel(pass.currentStamps, pass.stampsRequired);
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-6 py-10 text-center">
      <p className="text-sm text-neutral-500">{pass.salonName}</p>
      <h1 className="text-2xl font-semibold">{pass.customerName}</h1>
      <p className="text-lg" data-testid="public-pass-progress">{progress}</p>
      <div className="h-[280px] w-[280px]" aria-label="QR-Code der Stempelkarte" dangerouslySetInnerHTML={{ __html: qr }} />
      <p className="text-sm text-neutral-600">
        Der Treue-Bonus ist ein Hinweis für die Kasse. SalonFlow zieht kein Geld ein.
      </p>
    </main>
  );
}
