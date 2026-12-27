const PHONE_SHAPE = /^\+?[\d\s().-]+$/;
/** International number without the plus: a country code never starts with 0. */
const E164_DIGITS = /^[1-9]\d{7,14}$/;

/** Digits of a phone-shaped value. Opaque ids such as `MY.123` or `conv_60123` give `undefined`. */
export function phoneDigits(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).trim();
  if (!PHONE_SHAPE.test(text)) return undefined;
  return text.replace(/\D/g, "") || undefined;
}

/** Full international digits, or `null` when the value cannot be one exact phone number. */
export function toE164Digits(value: unknown): string | null {
  const digits = phoneDigits(value);
  return digits && E164_DIGITS.test(digits) ? digits : null;
}

/** Exact match only: suffixes, local formats and other country codes never authorize a reply. */
export function isTestSender(senderPhone: string | null, testPhonesJson: string): boolean {
  const sender = toE164Digits(senderPhone);
  if (!sender) return false;
  let entries: unknown;
  try {
    entries = JSON.parse(testPhonesJson);
  } catch {
    return false;
  }
  return Array.isArray(entries) && entries.some((entry) => toE164Digits(entry) === sender);
}
