import { describe, expect, it } from "vitest";
import { redactMail } from "@job-radar/core";

/** All mails here are invented: placeholder people, reserved example domains and numbers that belong to no one. */
const GERMAN_REJECTION = `Betreff: Ihre Bewerbung als Platform Engineer (Ref. 2026-0042)

Sehr geehrte Frau Beispiel,

vielen Dank für Ihre Bewerbung vom 01.12.2026. Leider müssen wir Ihnen mitteilen, dass wir uns für andere Kandidaten entschieden haben.
Bei Fragen erreichen Sie mich unter erika.example@example.com oder unter +49 30 1234567.

Mit freundlichen Grüßen
Erika Example
Recruiting
Example GmbH
Musterstraße 12
10115 Berlin
Tel.: +49 (0)30 / 123 456-78
Mobil: 0151 2345678
erika.example@example.com
www.example.com
Geschäftsführer: Max Muster
Amtsgericht Berlin, HRB 000000`;

const ENGLISH_INVITATION = `Subject: Interview invitation, requisition 2026/0815

Hi Jordan,

we would like to invite you to an interview on 2026-12-15 at 10:30. Please call me on +1 (555) 010-0199 or reply to recruiter@example.org.

Best regards,
Sam Sample
Senior Recruiter | Example Corp
42 Sample Street, Springfield
Phone: 0044 20 7946 0000`;

describe("redactMail", () => {
  it("removes addresses, numbers and the signature from a German mail and keeps the message", () => {
    const { text, removed } = redactMail(GERMAN_REJECTION);
    for (const leftover of ["example.com", "erika", "1234567", "123 456", "2345678", "Erika Example", "Musterstraße", "10115", "Max Muster", "HRB"]) expect(text).not.toContain(leftover);
    expect(text).toContain("vielen Dank für Ihre Bewerbung vom 01.12.2026");
    expect(text).toContain("andere Kandidaten entschieden");
    expect(text).toContain("Mit freundlichen Grüßen");
    expect(removed.signature).toBe(true);
    expect(removed.emailAddresses).toBe(1);
    expect(removed.phoneNumbers).toBe(1);
  });

  it("removes addresses, numbers and the signature from an English mail", () => {
    const { text, removed } = redactMail(ENGLISH_INVITATION);
    for (const leftover of ["example.org", "555", "0199", "Sam Sample", "Sample Street", "7946", "Springfield"]) expect(text).not.toContain(leftover);
    expect(text).toContain("interview on 2026-12-15 at 10:30");
    expect(removed).toEqual({ emailAddresses: 1, phoneNumbers: 1, postalAddresses: 0, signature: true });
  });

  it("keeps dates, years and reference numbers", () => {
    const mail = "Ref. 2026-0042, Aktenzeichen 4711/2026, ID 00123456789, ticket #2026.12.12\nInterviews on 01.12.2026 - 15.12.2026, 1.12.-15.12., 2026-12-12 and 12/12/2026.\nWe received 120 applications in 2026, between 09:00 and 17:30 (about 0,5 per hour).";
    const { text, removed } = redactMail(mail);
    expect(text).toBe(mail);
    expect(removed).toEqual({ emailAddresses: 0, phoneNumbers: 0, postalAddresses: 0, signature: false });
  });

  it.each([
    ["+49 30 1234567", "international with spaces"],
    ["+4930123456", "international without separators"],
    ["+49 (0)171 1234567", "international with (0)"],
    ["0049 30 1234567", "international with 00"],
    ["+49-30-1234567", "international with hyphens"],
    ["030 1234567", "national with a space"],
    ["030/1234567", "national with a slash"],
    ["(030) 123 456 78", "national with brackets"],
    ["0171 1234567", "mobile"],
    ["01711234567", "mobile without separators"],
    ["+44 20 7946 0000", "United Kingdom"],
    ["+1 555-010-0199", "North America"],
    ["+1 (555) 010 0199", "North America with brackets"],
  ])("removes the number %s (%s)", (number) => {
    const { text, removed } = redactMail(`Please call ${number} today.`);
    expect(text).not.toMatch(/\d{3}/);
    expect(text).toContain("Please call");
    expect(text).toContain("today.");
    expect(removed.phoneNumbers).toBe(1);
  });

  it("removes a number after a label even when it is short or has few separators", () => {
    const { text } = redactMail("Telefon: 30 123456\nFax 030-123456\nPhone: 5550100");
    expect(text).not.toMatch(/\d{4}/);
    expect(text).toContain("Telefon:");
  });

  it("removes several addresses, in any case, also inside brackets and links", () => {
    const { text, removed } = redactMail("Write to <Erika.Example@Example.com>, (hr+jobs@mail.example.org) or mailto:team@example.net.");
    expect(text).not.toMatch(/@/);
    expect(removed.emailAddresses).toBe(3);
  });

  it("cuts the signature at the delimiter line", () => {
    const { text, removed } = redactMail("Thank you for applying.\nWe will be in touch.\n-- \nErika Example\nExample Ltd\nhttps://www.example.com");
    expect(text).toContain("We will be in touch.");
    expect(text).not.toContain("Erika");
    expect(text).not.toContain("Example Ltd");
    expect(removed.signature).toBe(true);
  });

  it.each(["Mit freundlichen Grüßen", "Mit freundlichem Gruß", "Freundliche Grüße", "Viele Grüße", "Beste Grüße", "Herzliche Grüße", "Beste Grüsse", "MfG", "LG", "Hochachtungsvoll", "Best regards", "Kind regards,", "Yours sincerely,", "Sincerely", "Thanks", "Cheers!", "Warm regards"])("cuts the signature after the sign-off %s", (signOff) => {
    const { text, removed } = redactMail(`The position is filled.\n\n${signOff}\nErika Example\nExample GmbH`);
    expect(text).toContain("The position is filled.");
    expect(text).not.toContain("Erika");
    expect(text).not.toContain("GmbH");
    expect(removed.signature).toBe(true);
  });

  it("cuts a name on the same line as a full sign-off", () => {
    const { text } = redactMail("Das Gespräch ist am Montag.\nMit freundlichen Grüßen i. A. Erika Example\nPersonal");
    expect(text).not.toContain("Erika");
    expect(text).not.toContain("Personal");
    expect(text).toContain("Mit freundlichen Grüßen");
  });

  it("does not take a sentence that starts like a sign-off for one", () => {
    const mail = "Thanks to your profile we would like to talk.\nBest of all, the team is small.\nThank you for your application.\nRegards to your team lead are not needed.";
    const { text, removed } = redactMail(mail);
    expect(text).toBe(mail);
    expect(removed.signature).toBe(false);
  });

  it("keeps a quoted earlier message that follows the signature", () => {
    const { text } = redactMail("Sounds good.\nBest regards\nErika Example\nExample GmbH\n\nAm 01.12.2026 um 10:00 schrieb Max Muster:\n> Wann passt es Ihnen?\n> Viele Grüße\n> Max");
    expect(text).toContain("Sounds good.");
    expect(text).not.toContain("Erika");
    expect(text).toContain("schrieb Max Muster:");
    expect(text).toContain("> Wann passt es Ihnen?");
  });

  it("drops phone-app footers", () => {
    const { text, removed } = redactMail("Yes, Tuesday works.\n\nSent from my iPhone");
    expect(text).not.toContain("iPhone");
    expect(removed.signature).toBe(true);
    const german = redactMail("Dienstag passt.\nGesendet von meinem Android-Gerät");
    expect(german.text).not.toContain("Android");
  });

  it("removes German and English postal addresses where it can", () => {
    const { text, removed } = redactMail("Das Treffen ist im Büro, Beispielweg 5a, 80331 München, oder bei 10 Downing Street... nein: 221 Baker Street, London.\nOffice: 7 Example Avenue.");
    expect(text).not.toContain("Beispielweg");
    expect(text).not.toContain("80331");
    expect(text).not.toContain("221 Baker");
    expect(text).not.toContain("7 Example Avenue");
    expect(text).toContain("Das Treffen ist im Büro");
    expect(removed.postalAddresses).toBeGreaterThanOrEqual(3);
  });

  it("leaves a mail without anything to remove as it is", () => {
    const mail = "Hello,\n\nwe received your application on 2026-12-01 and will answer within two weeks.\n\nThe hiring team";
    expect(redactMail(mail)).toEqual({ text: mail, removed: { emailAddresses: 0, phoneNumbers: 0, postalAddresses: 0, signature: false } });
  });

  it("reads Windows line breaks and returns Unix ones", () => {
    expect(redactMail("Hello\r\nBest regards\r\nErika Example").text).toBe("Hello\nBest regards\n[signature removed]");
  });

  it("returns an empty text for an empty mail", () => {
    expect(redactMail("   \n ").text).toBe("");
  });
});

describe("redactMail phone labels and references", () => {
  it("removes a number after 'Tel. Nr.' but keeps one after a reference label further on", () => {
    const { text } = redactMail("Tel. Nr. 030 1234567, Ref 0815 4711");
    expect(text).toBe("Tel. Nr. [phone], Ref 0815 4711");
  });

  it("keeps opening hours and salaries and removes a postcode with its city", () => {
    const { text } = redactMail("Open 09.00 - 17.00 Uhr, salary 65000 Euro, office 10115 Berlin.");
    expect(text).toBe("Open 09.00 - 17.00 Uhr, salary 65000 Euro, office [address].");
  });
});
