import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  List,
  Sparkles,
} from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import type { CompiledZernioBubble } from "../server/pi/whatsapp-format";

export interface WhatsAppBubblePreviewProps {
  bubble: CompiledZernioBubble;
  onQuickReplyTap?: (title: string) => void;
  timestampLabel?: string;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function isSafeHttpUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Safely renders WhatsApp inline formatting (*bold*, _italic_, ~strike~, `code`, ```fenced```)
 * purely as React JSX nodes — never uses dangerouslySetInnerHTML.
 */
export function renderWhatsAppText(text: string): ReactNode {
  if (!text) return null;

  const segments = text.split(/(```[\s\S]*?```)/g);
  return segments.map((segment, segIdx) => {
    if (segment.startsWith("```") && segment.endsWith("```") && segment.length >= 6) {
      const codeBody = segment.slice(3, -3).replace(/^\n/, "");
      return (
        <pre
          key={`fence-${segIdx}`}
          className="my-1.5 overflow-x-auto rounded-lg bg-slate-900/90 px-2.5 py-2 font-mono text-xs text-slate-100"
        >
          <code>{codeBody}</code>
        </pre>
      );
    }

    return <Fragment key={`seg-${segIdx}`}>{renderInlineTokens(segment, `s${segIdx}`)}</Fragment>;
  });
}

function renderInlineTokens(text: string, keyPrefix: string): ReactNode[] {
  const tokenRe = /(`[^`\n]+`|\*[^\s*](?:[^*\n]*[^\s*])?\*|_[^\s_](?:[^_\n]*[^\s_])?_|~[^\s~](?:[^~\n]*[^\s~])?~)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    const inner = raw.slice(1, -1);
    const key = `${keyPrefix}-${tokenIdx++}`;

    if (raw.startsWith("`")) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-slate-900/10 px-1 py-0.5 font-mono text-[0.85em] text-slate-900"
        >
          {inner}
        </code>,
      );
    } else if (raw.startsWith("*")) {
      nodes.push(
        <strong key={key} className="font-semibold text-slate-950">
          {renderInlineTokens(inner, key)}
        </strong>,
      );
    } else if (raw.startsWith("_")) {
      nodes.push(
        <em key={key} className="italic">
          {renderInlineTokens(inner, key)}
        </em>,
      );
    } else if (raw.startsWith("~")) {
      nodes.push(
        <del key={key} className="line-through opacity-80">
          {renderInlineTokens(inner, key)}
        </del>,
      );
    } else {
      nodes.push(raw);
    }

    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

export function WhatsAppBubblePreview({
  bubble,
  onQuickReplyTap,
  timestampLabel,
}: WhatsAppBubblePreviewProps) {
  const [listOpen, setListOpen] = useState(false);
  const body = asRecord(bubble.body) ?? {};

  const renderContent = (): ReactNode => {
    switch (bubble.messageType) {
      case "image": {
        const url = asString(body.attachmentUrl);
        const caption = asString(body.message);
        return (
          <div className="space-y-2">
            {url ? (
              <div className="overflow-hidden rounded-lg bg-slate-100">
                <img
                  src={url}
                  alt={caption || "WhatsApp image"}
                  className="max-h-60 w-full object-cover"
                />
              </div>
            ) : (
              <div className="rounded-lg bg-slate-100 px-3 py-4 text-xs text-slate-500">
                [Image attachment]
              </div>
            )}
            {caption && (
              <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">
                {renderWhatsAppText(caption)}
              </div>
            )}
          </div>
        );
      }

      case "sticker": {
        const url = asString(body.attachmentUrl);
        return (
          <div className="flex items-center justify-center p-1">
            {url ? (
              <img
                src={url}
                alt="WhatsApp sticker"
                className="h-28 w-28 object-contain"
              />
            ) : (
              <span className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-600">
                [Sticker]
              </span>
            )}
          </div>
        );
      }

      case "video": {
        const url = asString(body.attachmentUrl);
        const caption = asString(body.message);
        return (
          <div className="space-y-2">
            {url ? (
              <video
                controls
                src={url}
                className="max-h-56 w-full rounded-lg bg-black"
              />
            ) : (
              <div className="rounded-lg bg-slate-100 px-3 py-4 text-xs text-slate-500">
                [Video attachment]
              </div>
            )}
            {caption && (
              <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">
                {renderWhatsAppText(caption)}
              </div>
            )}
          </div>
        );
      }

      case "audio": {
        const url = asString(body.attachmentUrl);
        const caption = asString(body.message);
        return (
          <div className="space-y-2">
            {url ? (
              <audio controls src={url} className="w-full max-w-[260px]" />
            ) : (
              <div className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-500">
                [Audio message]
              </div>
            )}
            {caption && (
              <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">
                {renderWhatsAppText(caption)}
              </div>
            )}
          </div>
        );
      }

      case "document": {
        const url = asString(body.attachmentUrl);
        const filename = asString(body.attachmentName) ?? "Document attachment";
        const caption = asString(body.message);
        return (
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <FileText className="h-5 w-5 shrink-0 text-[#075e54]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-slate-900">{filename}</p>
                {isSafeHttpUrl(url) ? (
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#075e54] underline hover:text-[#00a884]"
                  >
                    <span>Open document</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                ) : (
                  <span className="text-[11px] text-slate-500">Attachment</span>
                )}
              </div>
            </div>
            {caption && (
              <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">
                {renderWhatsAppText(caption)}
              </div>
            )}
          </div>
        );
      }

      case "buttons": {
        const message = asString(body.message) ?? bubble.preview;
        const buttons = Array.isArray(body.buttons)
          ? body.buttons
              .map((entry) => asRecord(entry))
              .filter((entry): entry is JsonRecord => Boolean(entry))
          : [];
        return (
          <div>
            <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">
              {renderWhatsAppText(message)}
            </div>
            {buttons.length > 0 && (
              <div className="mt-2.5 -mx-3 -mb-2 divide-y divide-slate-200/80 border-t border-slate-200/80">
                {buttons.map((btn, idx) => {
                  const title = asString(btn.title) ?? `Option ${idx + 1}`;
                  const key = asString(btn.payload) ?? `${title}-${idx}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onQuickReplyTap?.(title)}
                      disabled={!onQuickReplyTap}
                      className="flex min-h-10 w-full items-center justify-center px-3 py-2 text-center text-sm font-semibold text-[#00a884] transition-colors hover:bg-emerald-50/70 disabled:cursor-default disabled:hover:bg-transparent"
                    >
                      {title}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      }

      case "list": {
        const interactive = asRecord(body.interactive);
        const headerText = asString(asRecord(interactive?.header)?.text);
        const bodyText = asString(asRecord(interactive?.body)?.text) ?? bubble.preview;
        const footerText = asString(asRecord(interactive?.footer)?.text);
        const action = asRecord(interactive?.action);
        const buttonLabel = asString(action?.button) ?? "Choose an option";
        const sections = Array.isArray(action?.sections)
          ? action.sections
              .map((sec) => asRecord(sec))
              .filter((sec): sec is JsonRecord => Boolean(sec))
          : [];

        return (
          <div>
            {headerText && (
              <p className="mb-1 text-sm font-bold text-slate-950">{headerText}</p>
            )}
            <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">
              {renderWhatsAppText(bodyText)}
            </div>
            {footerText && (
              <p className="mt-1.5 text-[11px] text-slate-500">{footerText}</p>
            )}

            <div className="mt-2.5 -mx-3 -mb-2 border-t border-slate-200/80">
              <button
                type="button"
                aria-expanded={listOpen}
                onClick={() => setListOpen((prev) => !prev)}
                className="flex min-h-10 w-full items-center justify-center gap-2 px-3 py-2 text-sm font-semibold text-[#00a884] transition-colors hover:bg-emerald-50/70"
              >
                <List className="h-4 w-4" aria-hidden="true" />
                <span>{buttonLabel}</span>
                {listOpen ? (
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )}
              </button>

              {listOpen && sections.length > 0 && (
                <div className="border-t border-slate-200 bg-slate-50/90 px-3 py-2.5 text-left">
                  <div className="space-y-3">
                    {sections.map((section, sIdx) => {
                      const secTitle = asString(section.title);
                      const rows = Array.isArray(section.rows)
                        ? section.rows
                            .map((r) => asRecord(r))
                            .filter((r): r is JsonRecord => Boolean(r))
                        : [];
                      return (
                        <div key={`sec-${sIdx}`} className="space-y-1.5">
                          {secTitle && (
                            <p className="text-[11px] font-bold uppercase tracking-wider text-[#075e54]">
                              {secTitle}
                            </p>
                          )}
                          <ul className="space-y-1">
                            {rows.map((row, rIdx) => {
                              const rowTitle = asString(row.title) ?? `Item ${rIdx + 1}`;
                              const rowDesc = asString(row.description);
                              const rowKey = asString(row.id) ?? `${sIdx}-${rIdx}`;
                              return (
                                <li key={rowKey}>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setListOpen(false);
                                      onQuickReplyTap?.(rowTitle);
                                    }}
                                    disabled={!onQuickReplyTap}
                                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-left transition-colors hover:border-[#00a884] hover:bg-emerald-50/50 disabled:cursor-default"
                                  >
                                    <span className="block text-xs font-semibold text-slate-900">
                                      {rowTitle}
                                    </span>
                                    {rowDesc && (
                                      <span className="mt-0.5 block text-[11px] text-slate-500">
                                        {rowDesc}
                                      </span>
                                    )}
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      }

      case "cta_url": {
        const interactive = asRecord(body.interactive);
        const headerText = asString(asRecord(interactive?.header)?.text);
        const bodyText = asString(asRecord(interactive?.body)?.text) ?? bubble.preview;
        const footerText = asString(asRecord(interactive?.footer)?.text);
        const params = asRecord(asRecord(interactive?.action)?.parameters);
        const displayText = asString(params?.display_text) ?? "Open link";
        const url = asString(params?.url);

        return (
          <div>
            {headerText && (
              <p className="mb-1 text-sm font-bold text-slate-950">{headerText}</p>
            )}
            <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">
              {renderWhatsAppText(bodyText)}
            </div>
            {footerText && (
              <p className="mt-1.5 text-[11px] text-slate-500">{footerText}</p>
            )}
            <div className="mt-2.5 -mx-3 -mb-2 border-t border-slate-200/80">
              {isSafeHttpUrl(url) ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-10 w-full items-center justify-center gap-1.5 px-3 py-2 text-sm font-semibold text-[#00a884] transition-colors hover:bg-emerald-50/70"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  <span>{displayText}</span>
                </a>
              ) : (
                <div className="flex min-h-10 items-center justify-center gap-1.5 px-3 py-2 text-sm font-semibold text-slate-500">
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  <span>{displayText}</span>
                </div>
              )}
            </div>
          </div>
        );
      }

      case "template": {
        const template = asRecord(body.template);
        const elements = Array.isArray(template?.elements) ? template.elements : [];
        const first = asRecord(elements[0]);
        const templateName = asString(first?.name) ?? "approved_template";
        const language = asString(first?.language) ?? "en_US";
        const components = Array.isArray(first?.components) ? first.components : [];
        const bodyComp = asRecord(components[0]);
        const parameters = Array.isArray(bodyComp?.parameters)
          ? bodyComp.parameters
              .map((p) => asString(asRecord(p)?.text))
              .filter((p): p is string => Boolean(p))
          : [];

        return (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-[#075e54]">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                <span>Approved Template</span>
              </span>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                {templateName}
              </span>
              <span className="text-[11px] text-slate-500">{language}</span>
            </div>
            {parameters.length > 0 ? (
              <ul className="space-y-1 rounded-lg bg-slate-50 p-2 text-xs text-slate-800">
                {parameters.map((param, idx) => (
                  <li key={`param-${idx}`} className="flex gap-2">
                    <span className="font-mono text-[11px] text-slate-500">{`{{${idx + 1}}}`}</span>
                    <span className="whitespace-pre-wrap break-words">
                      {renderWhatsAppText(param)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-600">{bubble.preview}</p>
            )}
          </div>
        );
      }

      case "text":
      default: {
        const message = asString(body.message) ?? bubble.preview;
        return (
          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">
            {renderWhatsAppText(message)}
          </div>
        );
      }
    }
  };

  return (
    <div className="max-w-[88%] space-y-1.5">
      <div className="overflow-hidden rounded-2xl rounded-tl-sm border border-slate-200/80 bg-white px-3 py-2 shadow-xs">
        {renderContent()}
        {timestampLabel && (
          <div className="mt-1 flex justify-end">
            <span className="text-[10px] text-slate-400">{timestampLabel}</span>
          </div>
        )}
      </div>

      {bubble.warnings.length > 0 && (
        <ul className="space-y-1" aria-label="WhatsApp delivery warnings">
          {bubble.warnings.map((warning, idx) => (
            <li
              key={`warn-${idx}`}
              className="flex items-start gap-1.5 rounded-lg border border-amber-300/80 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900"
            >
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <span>{warning}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
