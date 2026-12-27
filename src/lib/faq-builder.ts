/** The guided setup keeps its answers in one ordinary Business Knowledge document with this title. */
export const GUIDED_FAQ_TITLE = "Business FAQ (guided setup)";

export interface FaqPrice {
  name: string;
  price: string;
}

export interface FaqAnswers {
  businessName: string;
  about: string;
  hours: string;
  services: FaqPrice[];
  booking: string;
  policies: string;
  handover: string;
}

export const EMPTY_FAQ: FaqAnswers = {
  businessName: "",
  about: "",
  hours: "",
  services: [{ name: "", price: "" }],
  booking: "",
  policies: "",
  handover: "",
};

const HEADINGS = {
  about: "About us",
  hours: "Opening hours",
  services: "Services and prices",
  booking: "How to book or order",
  policies: "Policies",
  handover: "When a person should reply",
} as const;

type SectionKey = keyof typeof HEADINGS;

const TITLE_SUFFIX = ": business facts";

/** A line that starts with `#` would read as a heading, so it is indented by one space. */
const escapeHeadings = (text: string) => text.trim().replace(/^#/gm, " #");
const unescapeHeadings = (text: string) => text.trim().replace(/^ #/gm, "#");
const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");

export function buildFaqDocument(answers: FaqAnswers): string {
  const services = answers.services
    // `|` separates the name from the price in the saved text.
    .map(({ name, price }) => ({
      name: oneLine(name).replaceAll("|", "/"),
      price: oneLine(price).replaceAll("|", "/"),
    }))
    .filter(({ name }) => name)
    .map(({ name, price }) => (price ? `- ${name} | ${price}` : `- ${name}`))
    .join("\n");

  const sections = (Object.keys(HEADINGS) as SectionKey[]).flatMap((key) => {
    const body = key === "services" ? services : escapeHeadings(answers[key]);
    return body ? [`## ${HEADINGS[key]}\n${body}`] : [];
  });
  return [`# ${oneLine(answers.businessName)}${TITLE_SUFFIX}`, ...sections].join("\n\n");
}

/** Returns `null` when the text was changed in a way the form cannot show without losing facts. */
export function parseFaqDocument(content: string): FaqAnswers | null {
  const [heading, ...parts] = content.replace(/\r\n/g, "\n").trim().split(/\n+(?=## )/);
  if (!heading.startsWith("# ") || !heading.endsWith(TITLE_SUFFIX) || heading.includes("\n")) {
    return null;
  }
  const answers: FaqAnswers = {
    ...EMPTY_FAQ,
    businessName: heading.slice(2, -TITLE_SUFFIX.length),
    services: [],
  };
  const seen = new Set<string>();
  for (const part of parts) {
    const lineEnd = part.indexOf("\n");
    if (lineEnd === -1) return null;
    const title = part.slice(3, lineEnd).trim();
    const key = (Object.keys(HEADINGS) as SectionKey[]).find((k) => HEADINGS[k] === title);
    if (!key || seen.has(key)) return null;
    seen.add(key);
    const body = part.slice(lineEnd + 1);
    if (key !== "services") {
      answers[key] = unescapeHeadings(body);
      continue;
    }
    for (const line of body.split("\n").filter((l) => l.trim())) {
      if (!line.startsWith("- ")) return null;
      const divider = line.indexOf(" | ");
      answers.services.push(
        divider === -1
          ? { name: line.slice(2), price: "" }
          : { name: line.slice(2, divider), price: line.slice(divider + 3) },
      );
    }
  }
  if (answers.services.length === 0) answers.services = [{ name: "", price: "" }];
  return answers;
}

/** Returns the first problem to fix before review, in plain words. */
export function validateFaq(answers: FaqAnswers): string | null {
  if (!answers.businessName.trim()) return "Add your business name.";
  if (answers.services.some((s) => s.price.trim() && !s.name.trim())) {
    return "One price has no service name. Name the service or clear the price.";
  }
  const hasFact =
    [answers.about, answers.hours, answers.booking, answers.policies].some((v) => v.trim()) ||
    answers.services.some((s) => s.name.trim());
  return hasFact ? null : "Answer at least one question, such as your opening hours.";
}

/** Common questions left blank. The AI has no facts to answer these from. */
export function listUnanswered(answers: FaqAnswers): string[] {
  return [
    ...(answers.hours.trim() ? [] : ["opening hours"]),
    ...(answers.services.some((s) => s.name.trim()) ? [] : ["services and prices"]),
    ...(answers.booking.trim() ? [] : ["how to book or order"]),
    ...(answers.policies.trim() ? [] : ["policies"]),
  ];
}
