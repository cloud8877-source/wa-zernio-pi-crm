import type { DashboardOverview, SettingsHubData } from "../../server/functions/app";

export interface StepProps {
  overview: DashboardOverview;
  hub: SettingsHubData;
  loadedAt: number;
  refresh: () => Promise<void>;
}
