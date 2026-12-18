/** Last four digits of a phone number, used by the reception search. */
export function phoneLast4(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 4) return null;
  return digits.slice(-4);
}

/** Manual wa.me link. SalonFlow does not send the message. */
export function whatsAppLink(phone: string | null | undefined): string | null {
  let digits = (phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `49${digits.slice(1)}`;
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}`;
}
