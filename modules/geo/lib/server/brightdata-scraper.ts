import { MONITOR_JOBS_REQUIRED } from "./brightdata-platforms";

/** Legacy signature only; no dataset credentials, polling, cache, or network execution remains. */
type ScrapeRequest = {
  provider: string;
  prompt: string;
  requireSources?: boolean;
  country?: string;
};

export async function runAiScraper(_request: ScrapeRequest): Promise<never> {
  void _request;
  throw new Error(MONITOR_JOBS_REQUIRED);
}
