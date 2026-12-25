import { api } from "./api";
import { useApp } from "./app";
import type { Known } from "./day";
import { useAsync } from "./useAsync";

/** Going from one email to the next doesn't ask every tool again. */
const FRESH_MS = 30_000;

/** What the linked tools say about the people who wrote, for the facts beside an email. */
export function useKnown(): Known {
  const { me } = useApp();
  const meetings = useAsync("meetings", () => api.meetingsToday(), FRESH_MS);
  const metrics = useAsync("metrics", () => api.metrics(), FRESH_MS);
  const issues = useAsync("issues", () => api.issues(), FRESH_MS);
  const systems = useAsync("systems", () => api.systems(), FRESH_MS);
  const customers = useAsync("customers", () => api.waitingCustomers(), FRESH_MS);
  return {
    meetings: meetings.data?.events ?? [],
    metrics: metrics.data ?? null,
    investors: me?.investor_emails ?? [],
    issues: issues.data?.github.issues,
    you: issues.data?.github.you,
    customers: customers.data?.customers,
    incidents: systems.data?.incidents,
    now: new Date(),
  };
}
