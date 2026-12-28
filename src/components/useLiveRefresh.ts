import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { startLiveRefresh } from "../lib/live-refresh";
import { getInboxVersionFn } from "../server/functions/app";

const CHECK_EVERY_MS = 3_000;

/**
 * Keeps the open page up to date with new messages. `version` is the stamp its data was loaded
 * with, or `null` when there is nothing to watch. Without a `conversationId` it watches all chats.
 */
export function useLiveRefresh(version: string | null, conversationId?: string): void {
  const router = useRouter();
  const shown = useRef(version);
  shown.current = version;
  const watching = version !== null;

  useEffect(() => {
    if (!watching) return;
    const live = startLiveRefresh({
      readVersion: () => getInboxVersionFn({ data: { conversationId } }),
      shownVersion: () => shown.current ?? "",
      refresh: () => router.invalidate(),
      isVisible: () => document.visibilityState === "visible",
      everyMs: CHECK_EVERY_MS,
    });
    document.addEventListener("visibilitychange", live.checkNow);
    return () => {
      document.removeEventListener("visibilitychange", live.checkNow);
      live.stop();
    };
  }, [router, conversationId, watching]);
}
