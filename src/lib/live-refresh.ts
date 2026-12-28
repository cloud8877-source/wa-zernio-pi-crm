export interface LiveRefreshOptions {
  /** Cheap to call: the stamp of what is stored now. */
  readVersion: () => Promise<string>;
  /** The stamp of what the page is showing. */
  shownVersion: () => string;
  /** Loads the page's data again. */
  refresh: () => Promise<void>;
  isVisible: () => boolean;
  everyMs: number;
}

/**
 * Reloads a page's data when what is stored has changed. Checks never overlap, wait while the page
 * is hidden, and carry on after an error.
 */
export function startLiveRefresh(options: LiveRefreshOptions): {
  checkNow: () => void;
  stop: () => void;
} {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checking = false;
  let stopped = false;

  const check = async () => {
    if (checking || stopped) return;
    clearTimeout(timer);
    checking = true;
    try {
      if (options.isVisible()) {
        const latest = await options.readVersion();
        if (!stopped && latest !== options.shownVersion()) await options.refresh();
      }
    } catch {
      // Offline or a failed read. The next check tries again.
    } finally {
      checking = false;
      if (!stopped) timer = setTimeout(() => void check(), options.everyMs);
    }
  };

  timer = setTimeout(() => void check(), options.everyMs);
  return {
    checkNow: () => void check(),
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
