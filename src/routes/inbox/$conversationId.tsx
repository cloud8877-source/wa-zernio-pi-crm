import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Building2,
  Check,
  CheckCheck,
  Clock,
  FileText,
  FlaskConical,
  GitFork,
  Mail,
  PauseCircle,
  Phone,
  PlayCircle,
  Send,
  User,
  Users,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ReplyStatusBadge } from "../../components/ReplyStatusBadge";
import { useLiveRefresh } from "../../components/useLiveRefresh";
import {
  renderWhatsAppText,
  WhatsAppBubblePreview,
} from "../../components/WhatsAppBubblePreview";
import { describeSentReply } from "../../lib/human-reply";
import { parseTestPhones } from "../../lib/phone";
import { getChatReplyStatus, getReplyStatus } from "../../lib/reply-status";
import {
  getConversationThreadFn,
  getDashboardOverviewFn,
  type MessageRow,
  sendHumanWhatsAppReplyFn,
  toggleConversationAiFn,
} from "../../server/functions/app";
import type {
  AgentReplyDraft,
  CompiledBubbleType,
  CompiledZernioBubble,
} from "../../server/pi/whatsapp-format";

const META_WINDOW_MS = 24 * 60 * 60 * 1000;
/** How far from the newest message still counts as reading along. */
const FOLLOW_DISTANCE_PX = 80;

const AVATAR_TONES = [
  "bg-emerald-100 text-emerald-800",
  "bg-sky-100 text-sky-800",
  "bg-violet-100 text-violet-800",
  "bg-amber-100 text-amber-800",
  "bg-rose-100 text-rose-800",
  "bg-teal-100 text-teal-800",
] as const;

function formatPhone(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const cleaned = raw.trim();
  if (cleaned.startsWith("+")) return cleaned;
  const digits = cleaned.replace(/\D/g, "");
  return digits ? `+${digits}` : null;
}

function getInitials(label: string): string {
  const words = label
    .replace(/^\+/, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "WA";
  if (words.length === 1) {
    const clean = words[0].replace(/[^A-Za-z0-9]/g, "");
    return (clean.slice(0, 2) || "WA").toUpperCase();
  }
  return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase();
}

function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

function encodeMediaKey(key: string): string {
  return key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function formatMessageTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function tryParseCompiledBubble(msg: MessageRow): CompiledZernioBubble | null {
  if (!msg.compiledPayloadJson) return null;
  try {
    const parsed = JSON.parse(msg.compiledPayloadJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const validTypes: CompiledBubbleType[] = [
      "text",
      "image",
      "video",
      "audio",
      "document",
      "sticker",
      "buttons",
      "list",
      "cta_url",
      "template",
    ];
    const messageType = validTypes.includes(msg.messageType as CompiledBubbleType)
      ? (msg.messageType as CompiledBubbleType)
      : "text";
    return {
      messageType,
      body: parsed,
      preview: msg.bodyPreview ?? "",
      warnings: [],
    };
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/inbox/$conversationId")({
  loader: async ({ context, params }) => {
    if (!context.authenticated) {
      return {
        thread: null,
        replyStatus: null,
        testPhones: [] as string[],
        loadedAt: Date.now(),
      };
    }
    const [thread, overview] = await Promise.all([
      getConversationThreadFn({ data: params.conversationId }),
      // The chat stays usable if this fails. The badge then says the status is unavailable.
      getDashboardOverviewFn().catch(() => null),
    ]);
    return {
      thread,
      replyStatus: overview && getReplyStatus(overview),
      testPhones: parseTestPhones(overview?.profile.testPhonesJson),
      loadedAt: Date.now(),
    };
  },
  component: ConversationThreadPage,
});

function ConversationThreadPage() {
  const { thread, replyStatus, testPhones, loadedAt } = Route.useLoaderData();
  const router = useRouter();

  const [togglingAi, setTogglingAi] = useState(false);
  const [replyMode, setReplyMode] = useState<"text" | "template">("text");
  const [replyText, setReplyText] = useState("");
  const [templateName, setTemplateName] = useState("general_followup");
  const [templateLanguage, setTemplateLanguage] = useState("en_US");
  const [templateParamsText, setTemplateParamsText] = useState("");
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "simulated" | "error";
    message: string;
    warnings?: string[];
  } | null>(null);

  const formRef = useRef<HTMLFormElement>(null);
  const canvasRef = useRef<HTMLElement>(null);
  const following = useRef(true);

  useLiveRefresh(thread?.version ?? null, thread?.conversation.id);

  const showNewest = () => {
    const canvas = canvasRef.current;
    if (canvas && following.current) canvas.scrollTop = canvas.scrollHeight;
  };
  // Opens a chat at its newest message and follows new ones, unless the person scrolled up to read.
  useLayoutEffect(showNewest, [thread?.messages.at(-1)?.id]);

  if (!thread) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
          <h1 className="text-lg font-bold text-slate-900">Chat not found</h1>
          <p className="mt-2 text-sm text-slate-600">
            This WhatsApp conversation does not exist or has not synced yet.
          </p>
          <Link
            to="/inbox"
            className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#075e54] px-4 py-2 text-sm font-semibold text-white hover:bg-[#054a42]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to WhatsApp Chats</span>
          </Link>
        </div>
      </div>
    );
  }

  const { conversation, contact, messages } = thread;
  const doKey = `${conversation.zernioAccountId}:${conversation.id}`;
  const formattedPhone = formatPhone(contact?.waPhone);
  const displayName = contact?.displayName?.trim() || formattedPhone || "WhatsApp Customer";
  const avatarTone = getAvatarTone(displayName + conversation.id);
  const forkHref = `/playground?fork=1&doKey=${encodeURIComponent(doKey)}`;

  const windowClosed =
    contact?.lastInboundAt == null || loadedAt - contact.lastInboundAt >= META_WINDOW_MS;

  const chatStatus = getChatReplyStatus(
    replyStatus,
    { aiPaused: conversation.aiPaused, phone: contact?.waPhone },
    testPhones,
  );

  const handleToggleAi = async () => {
    setTogglingAi(true);
    setFeedback(null);
    try {
      await toggleConversationAiFn({
        data: {
          conversationId: conversation.id,
          aiPaused: !conversation.aiPaused,
        },
      });
      await router.invalidate();
    } catch (err) {
      setFeedback({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not toggle AI status.",
      });
    } finally {
      setTogglingAi(false);
    }
  };

  const handleSendReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;

    let draft: AgentReplyDraft;
    if (replyMode === "template") {
      if (!templateName.trim()) {
        setFeedback({ kind: "error", message: "Template name is required." });
        return;
      }
      const bodyParams = templateParamsText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      draft = {
        mode: "template",
        name: templateName.trim(),
        language: templateLanguage.trim() || "en_US",
        ...(bodyParams.length > 0 ? { bodyParams } : {}),
      };
    } else {
      if (!replyText.trim()) {
        setFeedback({ kind: "error", message: "Enter a reply message before sending." });
        return;
      }
      draft = { mode: "text", text: replyText.trim() };
    }

    setSending(true);
    setFeedback(null);
    try {
      const res = await sendHumanWhatsAppReplyFn({
        data: {
          conversationId: conversation.id,
          draft,
        },
      });
      if (replyMode === "text") {
        setReplyText("");
      } else {
        setTemplateParamsText("");
      }
      following.current = true;
      setFeedback({
        ...describeSentReply(res),
        warnings: res.warnings,
      });
      await router.invalidate();
    } catch (err) {
      setFeedback({
        kind: "error",
        message: err instanceof Error ? err.message : "Failed to send WhatsApp reply.",
      });
    } finally {
      setSending(false);
    }
  };

  const handleTextKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      formRef.current?.requestSubmit();
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3 px-4 py-3 sm:px-5 lg:h-[calc(100dvh-3rem)] lg:flex-row lg:overflow-hidden">
      {/* Left/Main Chat Column */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs">
        {/* Compact Thread Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/80 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              to="/inbox"
              aria-label="Back to WhatsApp Chats"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-[#075e54]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </Link>

            <span
              aria-hidden="true"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarTone}`}
            >
              {getInitials(displayName)}
            </span>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h1 className="truncate text-sm font-bold tracking-tight text-slate-950">
                  {displayName}
                </h1>

                <ReplyStatusBadge status={chatStatus} />

                {conversation.windowExpiringFlag ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 ring-1 ring-inset ring-rose-300">
                    <AlertTriangle className="h-3 w-3 text-rose-600" aria-hidden="true" />
                    <span>24h Expiring</span>
                  </span>
                ) : windowClosed ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-inset ring-slate-300">
                    <Clock className="h-3 w-3 text-slate-500" aria-hidden="true" />
                    <span>24h Closed</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
                    <Clock className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                    <span>24h Window</span>
                  </span>
                )}
              </div>

              {formattedPhone && (
                <p className="truncate font-mono text-[11px] text-slate-500">{formattedPhone}</p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={togglingAi}
              onClick={() => void handleToggleAi()}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold shadow-2xs transition-colors disabled:opacity-60 ${
                conversation.aiPaused
                  ? "bg-[#075e54] text-white hover:bg-[#054a42]"
                  : "border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
              }`}
            >
              {conversation.aiPaused ? (
                <>
                  <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{togglingAi ? "Resuming…" : "Resume AI"}</span>
                </>
              ) : (
                <>
                  <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{togglingAi ? "Pausing…" : "Pause AI"}</span>
                </>
              )}
            </button>

            {/* Plain <a> avoids JSON-quoted %221%22 search serialization */}
            <a
              href={forkHref}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 shadow-2xs transition-colors hover:bg-slate-50"
            >
              <GitFork className="h-3.5 w-3.5 text-[#075e54]" aria-hidden="true" />
              <span>Fork into Playground</span>
            </a>
          </div>
        </div>

        {/* Scrollable WhatsApp Messages Canvas */}
        <section
          ref={canvasRef}
          aria-label="Conversation messages"
          onScroll={(event) => {
            const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
            following.current = scrollHeight - scrollTop - clientHeight < FOLLOW_DISTANCE_PX;
          }}
          onLoadCapture={showNewest}
          className="wa-chat-canvas min-h-[320px] flex-1 space-y-3 overflow-y-auto bg-[#efeae2] p-4 lg:min-h-0"
        >
          {messages.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-600">
              No messages indexed for this chat yet.
            </div>
          ) : (
            messages.map((msg) => {
              const isInbound = msg.direction === "in";
              const isAi = msg.direction === "out_ai";
              const compiledBubble = !isInbound ? tryParseCompiledBubble(msg) : null;
              const mediaUrl = msg.r2MediaKey
                ? `/api/media/${encodeMediaKey(msg.r2MediaKey)}`
                : null;

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isInbound ? "items-start" : "items-end"}`}
                >
                  <div className="mb-1 flex items-center gap-1.5 px-1 text-[11px] font-medium text-slate-600">
                    {isInbound ? (
                      <>
                        <User className="h-3 w-3" aria-hidden="true" />
                        <span>{displayName}</span>
                      </>
                    ) : isAi ? (
                      <>
                        <Bot className="h-3 w-3 text-[#075e54]" aria-hidden="true" />
                        <span>AI Concierge</span>
                        {msg.modelUsed && (
                          <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                            {msg.modelUsed}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <User className="h-3 w-3 text-sky-700" aria-hidden="true" />
                        <span>Human Agent</span>
                      </>
                    )}
                  </div>

                  {compiledBubble ? (
                    <WhatsAppBubblePreview
                      bubble={compiledBubble}
                      timestampLabel={formatMessageTime(msg.createdAt)}
                    />
                  ) : (
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 shadow-xs ${
                        isInbound
                          ? "rounded-tl-sm border border-slate-200/80 bg-white text-slate-900"
                          : isAi
                            ? "rounded-tr-sm bg-[#d9fdd3] text-slate-900 ring-1 ring-emerald-900/5"
                            : "rounded-tr-sm bg-sky-50 text-slate-900 ring-1 ring-sky-200"
                      }`}
                    >
                      {mediaUrl && (
                        <div className="mb-2">
                          {msg.messageType === "image" || msg.messageType === "sticker" ? (
                            <img
                              src={mediaUrl}
                              alt="WhatsApp media attachment"
                              className="max-h-60 rounded-lg object-cover"
                            />
                          ) : msg.messageType === "audio" ? (
                            <audio controls src={mediaUrl} className="w-full max-w-[260px]" />
                          ) : msg.messageType === "video" ? (
                            <video controls src={mediaUrl} className="max-h-56 rounded-lg bg-black" />
                          ) : (
                            <a
                              href={mediaUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-[#075e54] underline hover:bg-slate-100"
                            >
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>View attachment ({msg.messageType})</span>
                            </a>
                          )}
                        </div>
                      )}

                      <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                        {renderWhatsAppText(msg.bodyPreview || `[${msg.messageType}]`)}
                      </div>

                      <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[10px] text-slate-500">
                        <span>{formatMessageTime(msg.createdAt)}</span>
                        {!isInbound && <DeliveryBadge status={msg.deliveryStatus} />}
                      </div>
                    </div>
                  )}

                  {compiledBubble && !isInbound && (
                    <div className="mt-1 flex items-center gap-1 px-1 text-[10px] text-slate-500">
                      <DeliveryBadge status={msg.deliveryStatus} />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>

        {/* Compact Docked Bottom Reply Composer */}
        <section
          aria-labelledby="reply-composer-heading"
          className="shrink-0 border-t border-slate-200/80 bg-white px-3.5 py-2.5"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 id="reply-composer-heading" className="visually-hidden">
                Manual Human Reply
              </h2>
              <div
                role="group"
                aria-label="Reply composition mode"
                className="inline-flex rounded-lg bg-slate-100 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={replyMode === "text"}
                  onClick={() => setReplyMode("text")}
                  className={`min-h-7 rounded-md px-2.5 py-0.5 text-xs font-semibold transition-colors ${
                    replyMode === "text"
                      ? "bg-white text-[#075e54] shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Text
                </button>
                <button
                  type="button"
                  aria-pressed={replyMode === "template"}
                  onClick={() => setReplyMode("template")}
                  className={`min-h-7 rounded-md px-2.5 py-0.5 text-xs font-semibold transition-colors ${
                    replyMode === "template"
                      ? "bg-white text-[#075e54] shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Template
                </button>
              </div>
              <span className="hidden text-[11px] text-slate-500 sm:inline">
                Replying pauses AI on this chat
              </span>
            </div>

            {windowClosed && replyMode === "text" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" aria-hidden="true" />
                <span>24h window closed — use Template</span>
              </span>
            )}
          </div>

          {feedback && (
            <div
              role={feedback.kind === "error" ? "alert" : "status"}
              className={`mb-2 space-y-1 rounded-lg border px-3 py-1.5 text-xs ${
                feedback.kind === "error"
                  ? "border-rose-200 bg-rose-50 text-rose-800"
                  : feedback.kind === "simulated"
                    ? "border-amber-300 bg-amber-50 text-amber-950"
                    : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              <p className="font-medium">{feedback.message}</p>
              {feedback.warnings && feedback.warnings.length > 0 && (
                <ul className="list-disc pl-4 text-amber-900">
                  {feedback.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <form ref={formRef} onSubmit={handleSendReply}>
            {replyMode === "text" ? (
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <label htmlFor="human-reply-text" className="visually-hidden">
                    Message text
                  </label>
                  <textarea
                    id="human-reply-text"
                    name="replyText"
                    rows={2}
                    value={replyText}
                    onChange={(event) => setReplyText(event.target.value)}
                    onKeyDown={handleTextKeyDown}
                    placeholder="Write a WhatsApp reply… (Enter to send, Shift+Enter for new line)"
                    className="block w-full resize-none rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm leading-snug text-slate-900 placeholder:text-slate-400 focus:border-[#00a884] focus:bg-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={sending}
                  className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[#075e54] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#054a42] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{sending ? "Sending…" : "Send"}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label htmlFor="tpl-name" className="block text-[11px] font-medium text-slate-600">
                      Template name <span aria-hidden="true" className="text-rose-600">*</span>
                    </label>
                    <input
                      id="tpl-name"
                      name="templateName"
                      type="text"
                      required
                      value={templateName}
                      onChange={(event) => setTemplateName(event.target.value)}
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="order_followup"
                      className="mt-0.5 min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="tpl-lang" className="block text-[11px] font-medium text-slate-600">
                      Language code
                    </label>
                    <input
                      id="tpl-lang"
                      name="templateLanguage"
                      type="text"
                      value={templateLanguage}
                      onChange={(event) => setTemplateLanguage(event.target.value)}
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="en_US"
                      className="mt-0.5 min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                    />
                  </div>
                </div>

                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="tpl-params" className="block text-[11px] font-medium text-slate-600">
                      Body parameters (one per line for {"{{1}}"}, {"{{2}}"}, …)
                    </label>
                    <textarea
                      id="tpl-params"
                      name="templateParams"
                      rows={2}
                      value={templateParamsText}
                      onChange={(event) => setTemplateParamsText(event.target.value)}
                      placeholder={"Alex\nMorning Check-Up"}
                      className="mt-0.5 block w-full resize-none rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={sending}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#075e54] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#054a42] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{sending ? "Sending…" : "Send"}</span>
                  </button>
                </div>
              </div>
            )}
          </form>
        </section>
      </div>

      {/* Right Context Column */}
      <aside
        aria-label="Contact summary"
        className="w-full shrink-0 space-y-3 lg:w-72 lg:overflow-y-auto xl:w-80"
      >
        <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold ${avatarTone}`}
            >
              {getInitials(displayName)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-slate-950">{displayName}</p>
              {formattedPhone && (
                <p className="truncate font-mono text-xs text-slate-500">{formattedPhone}</p>
              )}
            </div>
          </div>

          <dl className="mt-4 space-y-2.5 border-t border-slate-100 pt-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">AI State</dt>
              <dd>
                <ReplyStatusBadge status={chatStatus} />
              </dd>
            </div>
            <p className="leading-relaxed text-slate-600">{chatStatus.detail}</p>

            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">24h Window</dt>
              <dd>
                {conversation.windowExpiringFlag ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 ring-1 ring-inset ring-rose-300">
                    Expiring
                  </span>
                ) : windowClosed ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-inset ring-slate-300">
                    Closed
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
                    Open
                  </span>
                )}
              </dd>
            </div>

            {contact?.company && (
              <div className="flex items-start gap-2 pt-1">
                <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <div className="min-w-0">
                  <dt className="visually-hidden">Company</dt>
                  <dd className="truncate font-medium text-slate-800">{contact.company}</dd>
                </div>
              </div>
            )}

            {formattedPhone && (
              <div className="flex items-start gap-2">
                <Phone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <div className="min-w-0">
                  <dt className="visually-hidden">Phone</dt>
                  <dd className="truncate font-mono text-slate-700">{formattedPhone}</dd>
                </div>
              </div>
            )}

            {contact?.email && (
              <div className="flex items-start gap-2">
                <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <div className="min-w-0">
                  <dt className="visually-hidden">Email</dt>
                  <dd className="truncate text-slate-700">{contact.email}</dd>
                </div>
              </div>
            )}
          </dl>

          {conversation.pausedReason && conversation.aiPaused && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
              <p className="font-semibold">Pause reason</p>
              <p className="mt-0.5">{conversation.pausedReason}</p>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Quick Links
          </p>
          <div className="mt-2.5 flex flex-col gap-2">
            <Link
              to="/crm/contacts"
              className="inline-flex min-h-9 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-[#00a884]/50 hover:bg-emerald-50/50 hover:text-[#075e54]"
            >
              <Users className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span>Customers</span>
            </Link>
            <a
              href={forkHref}
              className="inline-flex min-h-9 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-[#00a884]/50 hover:bg-emerald-50/50 hover:text-[#075e54]"
            >
              <FlaskConical className="h-3.5 w-3.5 text-[#075e54]" aria-hidden="true" />
              <span>Test Replies</span>
            </a>
          </div>
        </div>
      </aside>
    </div>
  );
}

function DeliveryBadge({ status }: { status: MessageRow["deliveryStatus"] }) {
  switch (status) {
    case "read":
      return (
        <span className="inline-flex items-center gap-0.5 text-sky-600" title="Read">
          <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
          <span>read</span>
        </span>
      );
    case "delivered":
      return (
        <span className="inline-flex items-center gap-0.5 text-slate-500" title="Delivered">
          <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
          <span>delivered</span>
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-0.5 font-semibold text-rose-600">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          <span>failed</span>
        </span>
      );
    case "queued":
      return (
        <span className="inline-flex items-center gap-0.5 text-slate-400">
          <Clock className="h-3 w-3" aria-hidden="true" />
          <span>queued</span>
        </span>
      );
    case "sent":
    default:
      return (
        <span className="inline-flex items-center gap-0.5 text-slate-500">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          <span>sent</span>
        </span>
      );
  }
}
