import { createHash, timingSafeEqual } from "node:crypto";

export function applePassAuthorized(header: string | null, token: string): boolean {
  const presented = header?.startsWith("ApplePass ") ? header.slice("ApplePass ".length).trim() : "";
  const left = createHash("sha256").update(presented).digest();
  const right = createHash("sha256").update(token).digest();
  return timingSafeEqual(left, right);
}
