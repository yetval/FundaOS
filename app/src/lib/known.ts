import { api } from "./api";
import { useApp } from "./app";
import type { Known } from "./day";
import { useAsync } from "./useAsync";

/** What the linked tools say about the people who wrote, for the facts beside an email. */
export function useKnown(): Known {
  const { me } = useApp();
  const meetings = useAsync("meetings", () => api.meetingsToday());
  const metrics = useAsync("metrics", () => api.metrics());
  const issues = useAsync("issues", () => api.issues());
  const systems = useAsync("systems", () => api.systems());
  const customers = useAsync("customers", () => api.waitingCustomers());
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
