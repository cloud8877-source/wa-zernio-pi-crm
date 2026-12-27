import { describe, expect, it } from "vitest";
import {
  buildFaqDocument,
  EMPTY_FAQ,
  type FaqAnswers,
  listUnanswered,
  parseFaqDocument,
  validateFaq,
} from "../faq-builder";

const answers: FaqAnswers = {
  businessName: "Harbor Bakery",
  about: "",
  hours: "Tuesday to Sunday, 8 AM to 5 PM.\nClosed on Monday.",
  services: [
    { name: "Birthday cake", price: "From RM 90" },
    { name: "Delivery", price: "" },
  ],
  booking: "Order two days ahead.",
  policies: "# No refunds on custom cakes",
  handover: "Complaints and refunds.",
};

describe("guided FAQ", () => {
  it("writes only answered questions into the saved text", () => {
    const text = buildFaqDocument(answers);
    expect(text).toContain("Birthday cake | From RM 90");
    expect(text).toContain("Closed on Monday.");
    expect(text).not.toContain("About us");
  });

  it("brings saved answers back into the form unchanged", () => {
    expect(parseFaqDocument(buildFaqDocument(answers))).toEqual(answers);
  });

  it("keeps a divider typed into a service name from moving the price", () => {
    const parsed = parseFaqDocument(
      buildFaqDocument({ ...answers, services: [{ name: "Cake | large", price: "RM 120" }] }),
    );
    expect(parsed?.services).toEqual([{ name: "Cake / large", price: "RM 120" }]);
  });

  it.each([
    ["a new section", (text: string) => `${text}\n\n## Parking\nFree behind the shop.`],
    ["a note in the price list", (text: string) => text.replace("- Delivery", "Ask about delivery")],
    ["a new title", (text: string) => text.replace(/^.*\n/, "# Our shop\n")],
  ])("refuses to load text with %s, so no fact is dropped", (_name, change) => {
    expect(parseFaqDocument(change(buildFaqDocument(answers)))).toBeNull();
  });

  it("asks for a business name and at least one fact", () => {
    expect(validateFaq(EMPTY_FAQ)).toMatch(/business name/);
    expect(validateFaq({ ...EMPTY_FAQ, businessName: "Harbor Bakery" })).toMatch(/at least one/);
    expect(validateFaq(answers)).toBeNull();
  });

  it("lists the common questions left blank", () => {
    expect(listUnanswered({ ...answers, booking: " " })).toEqual(["how to book or order"]);
  });
});
