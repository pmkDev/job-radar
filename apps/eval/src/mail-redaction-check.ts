/** Anything shaped like an email address. */
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/u;
/** An international phone number (`+` or `00` and at least seven digits) or a national one (a leading 0, an area code, a separator and the rest). */
const PHONE = /(?:(?:\+|(?<![\p{L}\p{N}])00)\d(?:[ \t().\-/]*\d){6,}|(?<![\p{L}\p{N}+\-/.,])0\d{1,4}[ \t./-]\d{3,}(?:[ \t./-]\d+)*)/u;

/**
 * What of a text that went toward a provider should have been redacted but was not: an address or phone number by its
 * shape, and every invented string the dataset lists as sensitive. One entry per finding, naming the kind and never the
 * text, so that a report cannot repeat it.
 */
export function redactionLeaks(text: string, sensitive: readonly string[]): string[] {
  const leaks: string[] = [];
  if (EMAIL.test(text)) leaks.push("email address");
  if (PHONE.test(text)) leaks.push("phone number");
  sensitive.forEach((secret, index) => {
    if (secret !== "" && text.includes(secret)) leaks.push(`listed string ${index + 1}`);
  });
  return leaks;
}
