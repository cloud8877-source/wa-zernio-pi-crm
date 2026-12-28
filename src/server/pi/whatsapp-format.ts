export type AgentReplyDraft =
  | {
      mode: "text";
      text: string;
    }
  | {
      mode: "media";
      type: "image" | "video" | "audio" | "document" | "sticker";
      url: string;
      caption?: string;
      filename?: string;
    }
  | {
      mode: "buttons";
      body: string;
      header?: string;
      footer?: string;
      buttons: Array<{ id: string; title: string }>;
    }
  | {
      mode: "list";
      body: string;
      buttonText: string;
      header?: string;
      footer?: string;
      sections: Array<{
        title?: string;
        rows: Array<{ id: string; title: string; description?: string }>;
      }>;
    }
  | {
      mode: "cta_url";
      body: string;
      displayText: string;
      url: string;
      header?: string;
      footer?: string;
    }
  | {
      mode: "template";
      name: string;
      language?: string;
      bodyParams?: string[];
    };

export type CompiledBubbleType =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "document"
  | "sticker"
  | "buttons"
  | "list"
  | "cta_url"
  | "template";

export interface CompiledZernioBubble {
  messageType: CompiledBubbleType;
  body: Record<string, unknown>;
  preview: string;
  warnings: string[];
}

export interface CompiledZernioSend {
  payloads: CompiledZernioBubble[];
  warnings: string[];
  windowClosed: boolean;
}

const META_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_TEXT_CHARS = 4096;
const MAX_BODY_CHARS = 1024;
const MAX_CAPTION_CHARS = 1024;
const MAX_BUTTON_TITLE_CHARS = 20;
const MAX_LIST_BUTTON_CHARS = 20;
const MAX_CTA_DISPLAY_CHARS = 20;
const MAX_SECTION_TITLE_CHARS = 24;
const MAX_ROW_TITLE_CHARS = 24;
const MAX_ROW_DESC_CHARS = 72;
const MAX_HEADER_CHARS = 60;
const MAX_FOOTER_CHARS = 60;
const MAX_REPLY_BUTTONS = 3;
const MAX_LIST_ROWS = 10;

const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

function parseTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

function convertMarkdownTables(input: string): string {
  const lines = input.split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const current = lines[i];
    const next = lines[i + 1];

    if (
      next !== undefined &&
      current.includes("|") &&
      next.includes("|") &&
      TABLE_SEPARATOR_RE.test(next)
    ) {
      const headerCells = parseTableRow(current).filter((c) => c.length > 0);
      if (headerCells.length > 0) {
        out.push(`*${headerCells.join(" — ")}*`);
      }

      // Skip header and separator rows, convert subsequent pipe rows.
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim().length > 0) {
        if (TABLE_SEPARATOR_RE.test(lines[i])) {
          i += 1;
          continue;
        }
        const cells = parseTableRow(lines[i]).filter((c) => c.length > 0);
        if (cells.length > 0) {
          out.push(`• ${cells.join(" — ")}`);
        }
        i += 1;
      }
      continue;
    }

    out.push(current);
    i += 1;
  }

  return out.join("\n");
}

/**
 * Converts standard Markdown into clean WhatsApp-native formatting while keeping
 * fenced and inline code blocks untouched.
 */
export function sanitizeToWhatsAppText(input: string): string {
  if (!input) return "";

  let text = input.replace(/\r\n?/g, "\n");

  const fencedBlocks: string[] = [];
  text = text.replace(/```[\s\S]*?```/g, (match) => {
    const idx = fencedBlocks.length;
    fencedBlocks.push(match);
    return `\u0000FENCE_${idx}\u0000`;
  });

  const inlineCodes: string[] = [];
  text = text.replace(/`[^`\n]+`/g, (match) => {
    const idx = inlineCodes.length;
    inlineCodes.push(match);
    return `\u0000INLINE_${idx}\u0000`;
  });

  // Convert markdown pipe tables before general line formatting.
  text = convertMarkdownTables(text);

  // Convert Markdown headings `# Heading` -> `*Heading*`.
  text = text.replace(/^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm, (_m, heading: string) => {
    const cleanHeading = heading
      .trim()
      .replace(/^\*\*(.+)\*\*$/, "$1")
      .replace(/^__(.+)__$/, "$1")
      .replace(/^\*(.+)\*$/, "$1");
    return `*${cleanHeading}*`;
  });

  // Convert leading Markdown bullets `^\s*[-*]\s+` -> `• ` without touching inline `*bold*`.
  text = text.replace(/^[ \t]*[-*][ \t]+/gm, "• ");

  // Convert Markdown links `[label](https://...)` -> `label (https://...)`.
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)");

  // Convert `**bold**` and `__bold__` -> `*bold*`.
  text = text.replace(/\*\*([^\n]+?)\*\*/g, "*$1*");
  text = text.replace(/(?<!\w)__([^\n_](?:[^\n]*?[^\n_])?)__(?!\w)/g, "*$1*");

  // Convert `~~strike~~` -> `~strike~`.
  text = text.replace(/(?<!~)~~([^\n~]+?)~~(?!~)/g, "~$1~");

  // Collapse 3+ consecutive newlines down to 2.
  text = text.replace(/\n{3,}/g, "\n\n").trim();

  // Restore inline code spans and fenced code blocks verbatim.
  text = text.replace(/\u0000INLINE_(\d+)\u0000/g, (_m, idx: string) => inlineCodes[Number(idx)] ?? "");
  text = text.replace(/\u0000FENCE_(\d+)\u0000/g, (_m, idx: string) => fencedBlocks[Number(idx)] ?? "");

  return text;
}

function clampText(
  value: string,
  maxLen: number,
  fieldLabel: string,
  warnings: string[],
): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  warnings.push(`${fieldLabel} truncated from ${trimmed.length} to ${maxLen} chars`);
  if (maxLen <= 1) return trimmed.slice(0, maxLen);
  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

function splitWhatsAppText(text: string, maxLen = MAX_TEXT_CHARS): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [""];
  if (cleaned.length <= maxLen) return [cleaned];

  const chunks: string[] = [];
  let remaining = cleaned;

  while (remaining.length > maxLen) {
    const window = remaining.slice(0, maxLen);
    let splitAt = -1;

    const paraBreak = window.lastIndexOf("\n\n");
    if (paraBreak > 0) {
      splitAt = paraBreak;
    } else {
      const lineBreak = window.lastIndexOf("\n");
      if (lineBreak > 0) {
        splitAt = lineBreak;
      } else {
        const spaceBreak = window.lastIndexOf(" ");
        if (spaceBreak > 0) {
          splitAt = spaceBreak;
        }
      }
    }

    if (splitAt <= 0) {
      splitAt = maxLen;
    }

    const piece = remaining.slice(0, splitAt).trimEnd();
    if (piece.length > 0) {
      chunks.push(piece);
    }
    remaining = remaining.slice(splitAt).trimStart();
  }

  if (remaining.length > 0) {
    chunks.push(remaining);
  }

  return chunks;
}

/**
 * Splits a body that is too long for an interactive message: `lead` is sent first as text, and
 * `body`, the closing paragraph where there is one, carries the buttons.
 */
function splitLongBody(text: string): { lead: string; body: string } {
  const full = text.trim();
  if (full.length <= MAX_BODY_CHARS) return { lead: "", body: full };
  const closing = full.slice(full.lastIndexOf("\n\n") + 2);
  const body =
    full.includes("\n\n") && closing.length <= MAX_BODY_CHARS
      ? closing
      : (splitWhatsAppText(full, MAX_BODY_CHARS).at(-1) ?? "");
  return { lead: full.slice(0, full.length - body.length).trimEnd(), body };
}

function makePreview(text: string): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine.length > 160 ? `${singleLine.slice(0, 159)}…` : singleLine;
}

/**
 * Compiles a structured agent reply draft into one or more Zernio WhatsApp message
 * payloads with strict Meta platform constraint enforcement and warnings.
 */
export function compileWhatsAppPayloads(
  accountId: string,
  draft: AgentReplyDraft,
  lastInboundAt: number | null,
  now = Date.now(),
): CompiledZernioSend {
  const warnings: string[] = [];
  const windowClosed = lastInboundAt === null || now - lastInboundAt >= META_WINDOW_MS;

  if (windowClosed && draft.mode !== "template") {
    warnings.push(
      "24-hour Meta customer-service window is closed; non-template messages may fail unless you send an approved template.",
    );
  }

  if (draft.mode === "template") {
    const sanitizedParams = (draft.bodyParams ?? []).map((p) => sanitizeToWhatsAppText(p));
    const element: Record<string, unknown> = {
      name: draft.name.trim(),
      language: draft.language?.trim() || "en_US",
    };
    if (sanitizedParams.length > 0) {
      element.components = [
        {
          type: "body",
          parameters: sanitizedParams.map((text) => ({ type: "text", text })),
        },
      ];
    }

    const body: Record<string, unknown> = {
      accountId,
      template: {
        elements: [element],
      },
    };
    const preview =
      sanitizedParams.length > 0
        ? `[Template: ${draft.name}] ${sanitizedParams.join(" · ")}`
        : `[Template: ${draft.name}]`;

    return {
      payloads: [
        {
          messageType: "template",
          body,
          preview: makePreview(preview),
          warnings: [...warnings],
        },
      ],
      warnings,
      windowClosed,
    };
  }

  if (draft.mode === "media") {
    if (draft.type === "sticker") {
      const payloads: CompiledZernioBubble[] = [];
      const captionSanitized = draft.caption ? sanitizeToWhatsAppText(draft.caption) : "";

      if (captionSanitized.length > 0) {
        warnings.push(
          "WhatsApp stickers do not support captions; split caption into a separate follow-up text bubble.",
        );
      }

      payloads.push({
        messageType: "sticker",
        body: {
          accountId,
          attachmentType: "sticker",
          attachmentUrl: draft.url,
        },
        preview: "[Sticker]",
        warnings: [...warnings],
      });

      if (captionSanitized.length > 0) {
        for (const chunk of splitWhatsAppText(captionSanitized)) {
          payloads.push({
            messageType: "text",
            body: {
              accountId,
              message: chunk,
            },
            preview: makePreview(chunk),
            warnings: [...warnings],
          });
        }
      }

      return { payloads, warnings, windowClosed };
    }

    const attachmentType = draft.type === "document" ? "file" : draft.type;
    const body: Record<string, unknown> = {
      accountId,
      attachmentType,
      attachmentUrl: draft.url,
    };

    if (draft.type === "document" && draft.filename?.trim()) {
      body.attachmentName = draft.filename.trim();
    }

    let clampedCaption = "";
    if (draft.caption && draft.caption.trim().length > 0) {
      clampedCaption = clampText(
        sanitizeToWhatsAppText(draft.caption),
        MAX_CAPTION_CHARS,
        "Media caption",
        warnings,
      );
      body.message = clampedCaption;
    }

    const label = draft.type.charAt(0).toUpperCase() + draft.type.slice(1);
    const preview = clampedCaption ? `[${label}] ${clampedCaption}` : `[${label}] ${draft.url}`;

    return {
      payloads: [
        {
          messageType: draft.type,
          body,
          preview: makePreview(preview),
          warnings: [...warnings],
        },
      ],
      warnings,
      windowClosed,
    };
  }

  if (draft.mode === "buttons" || draft.mode === "list") {
    const choices =
      draft.mode === "buttons" ? draft.buttons : draft.sections.flatMap((section) => section.rows);
    if (choices.length === 0) {
      const sent = compileWhatsAppPayloads(
        accountId,
        { mode: "text", text: draft.body },
        lastInboundAt,
        now,
      );
      return { ...sent, warnings: [...sent.warnings, "No choices were given, so this was sent as text."] };
    }

    const { lead, body } = splitLongBody(sanitizeToWhatsAppText(draft.body));
    if (lead) {
      const first = compileWhatsAppPayloads(
        accountId,
        { mode: "text", text: lead },
        lastInboundAt,
        now,
      );
      const last = compileWhatsAppPayloads(accountId, { ...draft, body }, lastInboundAt, now);
      return {
        payloads: [...first.payloads, ...last.payloads],
        warnings: [
          ...last.warnings,
          `Body exceeded ${MAX_BODY_CHARS} chars, so most of it was sent first as text.`,
        ],
        windowClosed,
      };
    }
  }

  if (draft.mode === "buttons") {
    const bodyText = clampText(
      sanitizeToWhatsAppText(draft.body),
      MAX_BODY_CHARS,
      "Buttons body",
      warnings,
    );
    const headerText = draft.header?.trim()
      ? clampText(sanitizeToWhatsAppText(draft.header), MAX_HEADER_CHARS, "Header", warnings)
      : undefined;
    const footerText = draft.footer?.trim()
      ? clampText(sanitizeToWhatsAppText(draft.footer), MAX_FOOTER_CHARS, "Footer", warnings)
      : undefined;

    if (draft.buttons.length > MAX_REPLY_BUTTONS) {
      warnings.push(
        `WhatsApp reply buttons allow at most ${MAX_REPLY_BUTTONS} buttons (${draft.buttons.length} supplied); auto-promoted to interactive list.`,
      );

      let rowsSource = draft.buttons;
      if (rowsSource.length > MAX_LIST_ROWS) {
        warnings.push(
          `Interactive list allows at most ${MAX_LIST_ROWS} rows (${rowsSource.length} supplied); extra items omitted.`,
        );
        rowsSource = rowsSource.slice(0, MAX_LIST_ROWS);
      }

      const rows = rowsSource.map((btn, idx) => ({
        id: btn.id || `opt_${idx + 1}`,
        title: clampText(
          sanitizeToWhatsAppText(btn.title),
          MAX_ROW_TITLE_CHARS,
          `List row ${idx + 1} title`,
          warnings,
        ),
      }));

      const interactive: Record<string, unknown> = {
        type: "list",
        body: { text: bodyText },
        action: {
          button: "Choose an option",
          sections: [
            {
              title: "Options",
              rows,
            },
          ],
        },
      };
      if (headerText) interactive.header = { type: "text", text: headerText };
      if (footerText) interactive.footer = { text: footerText };

      return {
        payloads: [
          {
            messageType: "list",
            body: { accountId, interactive },
            preview: makePreview(bodyText),
            warnings: [...warnings],
          },
        ],
        warnings,
        windowClosed,
      };
    }

    const compiledButtons = draft.buttons.map((btn, idx) => ({
      type: "postback" as const,
      title: clampText(
        sanitizeToWhatsAppText(btn.title),
        MAX_BUTTON_TITLE_CHARS,
        `Button ${idx + 1} title`,
        warnings,
      ),
      payload: btn.id || `btn_${idx + 1}`,
    }));

    return {
      payloads: [
        {
          messageType: "buttons",
          body: {
            accountId,
            message: bodyText,
            buttons: compiledButtons,
          },
          preview: makePreview(bodyText),
          warnings: [...warnings],
        },
      ],
      warnings,
      windowClosed,
    };
  }

  if (draft.mode === "list") {
    const bodyText = clampText(
      sanitizeToWhatsAppText(draft.body),
      MAX_BODY_CHARS,
      "List body",
      warnings,
    );
    const buttonText = clampText(
      sanitizeToWhatsAppText(draft.buttonText || "Options"),
      MAX_LIST_BUTTON_CHARS,
      "List button",
      warnings,
    );
    const headerText = draft.header?.trim()
      ? clampText(sanitizeToWhatsAppText(draft.header), MAX_HEADER_CHARS, "Header", warnings)
      : undefined;
    const footerText = draft.footer?.trim()
      ? clampText(sanitizeToWhatsAppText(draft.footer), MAX_FOOTER_CHARS, "Footer", warnings)
      : undefined;

    let remainingRows = MAX_LIST_ROWS;
    let droppedRows = 0;
    const sections: Array<{
      title?: string;
      rows: Array<{ id: string; title: string; description?: string }>;
    }> = [];

    draft.sections.forEach((sec, sIdx) => {
      if (remainingRows <= 0) {
        droppedRows += sec.rows.length;
        return;
      }

      const allowed = sec.rows.slice(0, remainingRows);
      droppedRows += sec.rows.length - allowed.length;
      remainingRows -= allowed.length;

      if (allowed.length === 0) return;

      const sectionTitle = sec.title?.trim()
        ? clampText(
            sanitizeToWhatsAppText(sec.title),
            MAX_SECTION_TITLE_CHARS,
            `Section ${sIdx + 1} title`,
            warnings,
          )
        : undefined;

      const rows = allowed.map((row, rIdx) => {
        const compiledRow: { id: string; title: string; description?: string } = {
          id: row.id || `s${sIdx + 1}_r${rIdx + 1}`,
          title: clampText(
            sanitizeToWhatsAppText(row.title),
            MAX_ROW_TITLE_CHARS,
            `Row ${rIdx + 1} title`,
            warnings,
          ),
        };
        if (row.description?.trim()) {
          compiledRow.description = clampText(
            sanitizeToWhatsAppText(row.description),
            MAX_ROW_DESC_CHARS,
            `Row ${rIdx + 1} description`,
            warnings,
          );
        }
        return compiledRow;
      });

      sections.push({
        ...(sectionTitle ? { title: sectionTitle } : {}),
        rows,
      });
    });

    if (droppedRows > 0) {
      warnings.push(
        `Interactive list allows at most ${MAX_LIST_ROWS} total rows; dropped ${droppedRows} extra row(s).`,
      );
    }

    const interactive: Record<string, unknown> = {
      type: "list",
      body: { text: bodyText },
      action: {
        button: buttonText,
        sections,
      },
    };
    if (headerText) interactive.header = { type: "text", text: headerText };
    if (footerText) interactive.footer = { text: footerText };

    return {
      payloads: [
        {
          messageType: "list",
          body: { accountId, interactive },
          preview: makePreview(bodyText),
          warnings: [...warnings],
        },
      ],
      warnings,
      windowClosed,
    };
  }

  if (draft.mode === "cta_url") {
    const bodyText = clampText(
      sanitizeToWhatsAppText(draft.body),
      MAX_BODY_CHARS,
      "CTA body",
      warnings,
    );
    const displayText = clampText(
      sanitizeToWhatsAppText(draft.displayText),
      MAX_CTA_DISPLAY_CHARS,
      "CTA displayText",
      warnings,
    );
    const headerText = draft.header?.trim()
      ? clampText(sanitizeToWhatsAppText(draft.header), MAX_HEADER_CHARS, "Header", warnings)
      : undefined;
    const footerText = draft.footer?.trim()
      ? clampText(sanitizeToWhatsAppText(draft.footer), MAX_FOOTER_CHARS, "Footer", warnings)
      : undefined;

    const interactive: Record<string, unknown> = {
      type: "cta_url",
      body: { text: bodyText },
      action: {
        name: "cta_url",
        parameters: {
          display_text: displayText,
          url: draft.url,
        },
      },
    };
    if (headerText) interactive.header = { type: "text", text: headerText };
    if (footerText) interactive.footer = { text: footerText };

    return {
      payloads: [
        {
          messageType: "cta_url",
          body: { accountId, interactive },
          preview: makePreview(`${bodyText} (${displayText})`),
          warnings: [...warnings],
        },
      ],
      warnings,
      windowClosed,
    };
  }

  // Default: mode === "text"
  const sanitized = sanitizeToWhatsAppText(draft.text);
  const chunks = splitWhatsAppText(sanitized, MAX_TEXT_CHARS);
  if (chunks.length > 1) {
    warnings.push(`Text message exceeded ${MAX_TEXT_CHARS} chars and was split into ${chunks.length} bubbles.`);
  }

  const payloads: CompiledZernioBubble[] = chunks.map((chunk) => ({
    messageType: "text",
    body: {
      accountId,
      message: chunk,
    },
    preview: makePreview(chunk),
    warnings: [...warnings],
  }));

  return { payloads, warnings, windowClosed };
}
