/**
 * Normalizes a full international number to `+` and digits, or returns `null`.
 * The `+` is required, because without it a local number could belong to another country.
 */
export function normalizeInternationalPhone(input: string): string | null {
  const trimmed = input.trim();
  if (!/^\+[\d\s().-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}

export const PHONE_FORMAT_HINT =
  "Start with + and your country code, for example +60 12-345 6789.";

export function parseTestPhones(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** Exact match only. Delivery may report the sender as digits without the `+`. */
export function isTestPhone(
  phone: string | null | undefined,
  testPhones: readonly string[],
): boolean {
  const digits = phone?.replace(/\D/g, "");
  return Boolean(digits) && testPhones.some((p) => p.replace(/\D/g, "") === digits);
}

/** The name saved with a connected number, so later screens can show which number replies. */
export function describeAccount(account: { name: string; phone?: string }): string {
  const name = account.name.trim();
  const phone = account.phone?.trim();
  if (!phone || name.replace(/\D/g, "").includes(phone.replace(/\D/g, ""))) return name || phone || "";
  return name ? `${name} (${phone})` : phone;
}

/** The connected number's name, or `null` when there is none. Example settings hold a fake ID. */
export function connectedNumberName(
  whatsappConnected: boolean,
  account: { defaultAccountId: string | null; defaultAccountName: string | null },
): string | null {
  return whatsappConnected ? account.defaultAccountName || account.defaultAccountId : null;
}
