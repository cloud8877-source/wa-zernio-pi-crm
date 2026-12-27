interface SavedProfile {
  systemPrompt: string;
  debounceMs: number;
  ragNamespace: string;
  handoverMessage: string;
  quietHours: number;
}

function keepSettings(profile: SavedProfile) {
  return {
    systemPrompt: profile.systemPrompt,
    debounceMs: profile.debounceMs,
    ragNamespace: profile.ragNamespace,
    handoverMessage: profile.handoverMessage,
    quietHours: profile.quietHours,
  };
}

/** Turns on Test mode for these phones. Every other setting keeps its saved value. */
export function buildTestModeSave(profile: SavedProfile, testPhones: string[]) {
  return {
    ...keepSettings(profile),
    globalPaused: false,
    operatingMode: "test" as const,
    testPhones,
  };
}

/** The only save that may switch to Live. Use it for the final review's confirm button alone. */
export function buildGoLiveSave(profile: SavedProfile) {
  return {
    ...keepSettings(profile),
    globalPaused: false,
    operatingMode: "live" as const,
    confirmLive: true,
  };
}
