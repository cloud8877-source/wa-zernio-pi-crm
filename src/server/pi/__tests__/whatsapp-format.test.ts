import { describe, expect, it } from "vitest";
import { compileWhatsAppPayloads, sanitizeToWhatsAppText } from "../whatsapp-format";

const NOW = 1_800_000_000_000;
const RECENT_INBOUND = NOW - 60 * 60 * 1000; // 1 hour ago (window open)
const EXPIRED_INBOUND = NOW - 25 * 60 * 60 * 1000; // 25 hours ago (window closed)

describe("sanitizeToWhatsAppText", () => {
  it("converts Markdown syntax to WhatsApp formatting while keeping code intact", () => {
    const input = [
      "# Pricing Overview",
      "",
      "We offer **Pro** and __Enterprise__ plans with ~~setup fees~~ waived.",
      "Read more at [Pricing Docs](https://example.com/pricing).",
      "",
      "- Includes *priority* support",
      "* Supports **custom** SLAs",
      "",
      "| Plan | Price |",
      "| --- | --- |",
      "| Pro | $49/mo |",
      "| Enterprise | $199/mo |",
      "",
      "",
      "",
      "Inline code `const x = **not_bold**;` stays literal.",
      "",
      "```ts",
      "# Not a heading",
      "const y = **still_literal**;",
      "```",
    ].join("\n");

    const out = sanitizeToWhatsAppText(input);

    expect(out).toContain("*Pricing Overview*");
    expect(out).toContain("We offer *Pro* and *Enterprise* plans with ~setup fees~ waived.");
    expect(out).toContain("Read more at Pricing Docs (https://example.com/pricing).");
    expect(out).toContain("• Includes *priority* support");
    expect(out).toContain("• Supports *custom* SLAs");
    expect(out).toContain("• Pro — $49/mo");
    expect(out).toContain("• Enterprise — $199/mo");
    expect(out).not.toContain("| --- |");
    expect(out).not.toMatch(/\n{3,}/);
    expect(out).toContain("Inline code `const x = **not_bold**;` stays literal.");
    expect(out).toContain("```ts\n# Not a heading\nconst y = **still_literal**;\n```");
  });
});

describe("compileWhatsAppPayloads", () => {
  it("auto-promotes 4+ reply buttons to an interactive list with warning", () => {
    const res = compileWhatsAppPayloads(
      "acc_1",
      {
        mode: "buttons",
        body: "Pick a plan to inspect:",
        buttons: [
          { id: "p1", title: "Starter" },
          { id: "p2", title: "Growth" },
          { id: "p3", title: "Scale" },
          { id: "p4", title: "Enterprise" },
        ],
      },
      RECENT_INBOUND,
      NOW,
    );

    expect(res.windowClosed).toBe(false);
    expect(res.payloads).toHaveLength(1);
    expect(res.payloads[0].messageType).toBe("list");
    expect(res.warnings.some((w) => w.toLowerCase().includes("auto-promoted"))).toBe(true);

    const interactive = res.payloads[0].body.interactive as {
      type: string;
      action: { sections: Array<{ rows: Array<{ id: string; title: string }> }> };
    };
    expect(interactive.type).toBe("list");
    expect(interactive.action.sections[0].rows).toHaveLength(4);
  });

  it("sends a long answer in full before its buttons or list", () => {
    const answer = Array.from({ length: 30 }, (_, i) => `${i + 1}. A line about what is included.`).join("\n");
    const question = "Which one would you like to hear about?";
    const body = `${answer}\n\n${question}`;
    expect(body.length).toBeGreaterThan(1024);
    const row = { id: "care", title: "Care Plan" };

    const buttons = compileWhatsAppPayloads(
      "acc_1",
      { mode: "buttons", body, buttons: [row] },
      RECENT_INBOUND,
      NOW,
    );
    expect(buttons.payloads.map((p) => [p.messageType, p.body.message])).toEqual([
      ["text", answer],
      ["buttons", question],
    ]);

    const list = compileWhatsAppPayloads(
      "acc_1",
      { mode: "list", body, buttonText: "Plans", sections: [{ rows: [row] }] },
      RECENT_INBOUND,
      NOW,
    );
    expect(list.payloads.map((p) => p.messageType)).toEqual(["text", "list"]);
    expect(list.payloads[0].body.message).toBe(answer);
    expect(list.payloads[1].body.interactive).toMatchObject({ body: { text: question } });
  });

  it("loses no words when a long answer is one unbroken paragraph", () => {
    const body = Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ");
    const { payloads } = compileWhatsAppPayloads(
      "acc_1",
      { mode: "buttons", body, buttons: [{ id: "ok", title: "OK" }] },
      RECENT_INBOUND,
      NOW,
    );
    expect(payloads.map((p) => p.body.message).join(" ")).toBe(body);
    expect((payloads.at(-1)?.body.message as string).length).toBeLessThanOrEqual(1024);
  });

  it("sends buttons or a list without choices as plain text", () => {
    for (const draft of [
      { mode: "buttons" as const, body: "Hello!", buttons: [] },
      { mode: "list" as const, body: "Hello!", buttonText: "Pick", sections: [{ rows: [] }] },
    ]) {
      const { payloads } = compileWhatsAppPayloads("acc_1", draft, RECENT_INBOUND, NOW);
      expect(payloads.map((p) => p.body)).toEqual([{ accountId: "acc_1", message: "Hello!" }]);
    }
  });

  it("truncates button titles >20 chars and list row titles >24 chars with warnings", () => {
    const btnRes = compileWhatsAppPayloads(
      "acc_1",
      {
        mode: "buttons",
        body: "Confirm?",
        buttons: [{ id: "ok", title: "This button label is far too long for WhatsApp" }],
      },
      RECENT_INBOUND,
      NOW,
    );

    const buttons = btnRes.payloads[0].body.buttons as Array<{ title: string }>;
    expect(buttons[0].title.length).toBeLessThanOrEqual(20);
    expect(btnRes.warnings.some((w) => w.includes("20 chars"))).toBe(true);

    const listRes = compileWhatsAppPayloads(
      "acc_1",
      {
        mode: "list",
        body: "Choose an item",
        buttonText: "Select from a very long button label",
        footer: "F".repeat(80),
        sections: [
          {
            title: "Section header exceeding twenty four chars",
            rows: [
              {
                id: "r1",
                title: "Row title that definitely exceeds twenty four characters",
                description: "D".repeat(90),
              },
            ],
          },
        ],
      },
      RECENT_INBOUND,
      NOW,
    );

    const interactive = listRes.payloads[0].body.interactive as {
      footer: { text: string };
      action: {
        button: string;
        sections: Array<{ title: string; rows: Array<{ title: string; description: string }> }>;
      };
    };
    expect(interactive.action.button.length).toBeLessThanOrEqual(20);
    expect(interactive.footer.text.length).toBeLessThanOrEqual(60);
    expect(interactive.action.sections[0].title.length).toBeLessThanOrEqual(24);
    expect(interactive.action.sections[0].rows[0].title.length).toBeLessThanOrEqual(24);
    expect(interactive.action.sections[0].rows[0].description.length).toBeLessThanOrEqual(72);
    expect(listRes.warnings.length).toBeGreaterThanOrEqual(5);
  });

  it("splits non-empty sticker caption into a separate text bubble with warning", () => {
    const res = compileWhatsAppPayloads(
      "acc_1",
      {
        mode: "media",
        type: "sticker",
        url: "https://cdn.example.com/wave.webp",
        caption: "**Hello there!** Welcome aboard.",
      },
      RECENT_INBOUND,
      NOW,
    );

    expect(res.payloads).toHaveLength(2);
    expect(res.payloads[0].messageType).toBe("sticker");
    expect(res.payloads[0].body).toEqual({
      accountId: "acc_1",
      attachmentType: "sticker",
      attachmentUrl: "https://cdn.example.com/wave.webp",
    });
    expect(res.payloads[1].messageType).toBe("text");
    expect(res.payloads[1].body).toEqual({
      accountId: "acc_1",
      message: "*Hello there!* Welcome aboard.",
    });
    expect(res.warnings.some((w) => w.toLowerCase().includes("sticker"))).toBe(true);
  });

  it("warns when 24h Meta window is closed on non-template sends but stays clean on template sends", () => {
    const closedText = compileWhatsAppPayloads(
      "acc_1",
      { mode: "text", text: "Checking back in!" },
      EXPIRED_INBOUND,
      NOW,
    );
    expect(closedText.windowClosed).toBe(true);
    expect(closedText.warnings.some((w) => w.includes("24-hour"))).toBe(true);

    const nullInboundText = compileWhatsAppPayloads(
      "acc_1",
      { mode: "text", text: "Hello!" },
      null,
      NOW,
    );
    expect(nullInboundText.windowClosed).toBe(true);
    expect(nullInboundText.warnings.some((w) => w.includes("24-hour"))).toBe(true);

    const closedTemplate = compileWhatsAppPayloads(
      "acc_1",
      {
        mode: "template",
        name: "order_followup",
        language: "en_US",
        bodyParams: ["**Aina**", "Order #1042"],
      },
      EXPIRED_INBOUND,
      NOW,
    );
    expect(closedTemplate.windowClosed).toBe(true);
    expect(closedTemplate.warnings).toEqual([]);
    expect(closedTemplate.payloads).toHaveLength(1);
    expect(closedTemplate.payloads[0].messageType).toBe("template");
    expect(closedTemplate.payloads[0].body).toEqual({
      accountId: "acc_1",
      template: {
        elements: [
          {
            name: "order_followup",
            language: "en_US",
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: "*Aina*" },
                  { type: "text", text: "Order #1042" },
                ],
              },
            ],
          },
        ],
      },
    });
  });

  it("chunks long text cleanly at 4096-char paragraph/line/space boundaries", () => {
    const paragraph = "This is a detailed WhatsApp response paragraph with clear spacing. ".repeat(40).trim();
    const longText = [paragraph, paragraph, paragraph].join("\n\n");
    expect(longText.length).toBeGreaterThan(4096);

    const res = compileWhatsAppPayloads("acc_1", { mode: "text", text: longText }, RECENT_INBOUND, NOW);

    expect(res.payloads.length).toBeGreaterThan(1);
    for (const bubble of res.payloads) {
      expect(bubble.messageType).toBe("text");
      const msg = bubble.body.message as string;
      expect(msg.length).toBeLessThanOrEqual(4096);
      expect(msg.length).toBeGreaterThan(0);
    }
    const rejoined = res.payloads.map((p) => p.body.message as string).join("\n\n");
    expect(rejoined).toBe(longText);
  });

  it("clamps cta_url and non-sticker media fields to Meta limits with warnings", () => {
    const ctaRes = compileWhatsAppPayloads(
      "acc_1",
      {
        mode: "cta_url",
        body: "B".repeat(1200),
        displayText: "Open the complete booking portal now",
        url: "https://example.com/book",
        footer: "F".repeat(80),
      },
      RECENT_INBOUND,
      NOW,
    );

    const interactive = ctaRes.payloads[0].body.interactive as {
      type: string;
      body: { text: string };
      footer: { text: string };
      action: { name: string; parameters: { display_text: string; url: string } };
    };
    expect(interactive.type).toBe("cta_url");
    expect(interactive.body.text.length).toBeLessThanOrEqual(1024);
    expect(interactive.footer.text.length).toBeLessThanOrEqual(60);
    expect(interactive.action.parameters.display_text.length).toBeLessThanOrEqual(20);
    expect(interactive.action.parameters.url).toBe("https://example.com/book");
    expect(ctaRes.warnings.length).toBeGreaterThanOrEqual(3);

    const mediaRes = compileWhatsAppPayloads(
      "acc_1",
      {
        mode: "media",
        type: "document",
        url: "https://cdn.example.com/brochure.pdf",
        filename: "Brochure.pdf",
        caption: "C".repeat(1100),
      },
      RECENT_INBOUND,
      NOW,
    );
    expect(mediaRes.payloads).toHaveLength(1);
    expect(mediaRes.payloads[0].body.attachmentType).toBe("file");
    expect(mediaRes.payloads[0].body.attachmentName).toBe("Brochure.pdf");
    expect((mediaRes.payloads[0].body.message as string).length).toBeLessThanOrEqual(1024);
    expect(mediaRes.warnings.some((w) => w.includes("1024 chars"))).toBe(true);
  });
});
