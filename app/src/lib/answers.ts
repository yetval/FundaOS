/* What the server's answers are read as. Kept free of the app, so tests can run it. */

import type { FixClaim } from "./api";
import { count as grouped } from "./format.ts";

export class ApiError extends Error {
  status: number;
  code?: string;
  provider?: string;
  /** Who has the fix, when that is why. */
  claim?: FixClaim | null;
  constructor(status: number, message: string, code?: string, provider?: string, claim?: FixClaim | null) {
    super(message);
    this.status = status;
    this.code = code;
    this.provider = provider;
    this.claim = claim;
  }
}

const TROUBLE = "FundaOS had a problem. Try again in a moment.";
/** After a change, no answer isn't a no. "timeout" is what the rest of the app knows as "it may have worked". */
export const unsure = (why: string) => new ApiError(0, `${why} It may still have worked, so check before you try again.`, "timeout");

/** The server is there, but this one answer never came. It counts as a problem of the server's, so it's asked again by itself. */
export const cutOff = (reading: boolean) => (reading ? new ApiError(502, TROUBLE, "cut_off") : unsure("The connection dropped."));

interface Detail {
  detail?: unknown;
  code?: string;
  provider?: string;
  claim?: FixClaim | null;
}

/**
 * The answer, or an error in words for the founder. One that can't be read, or lacks a field in `needs`, is an error too:
 * taken for an answer, it would break the screen that shows it and every later one, since answers are kept.
 */
export function readAnswer<T>(status: number, body: string, { reading, needs = [] }: { reading: boolean; needs?: readonly string[] }): T {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    data = undefined;
  }
  const found = typeof data === "object" && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  if (status < 200 || status >= 300) throw refused(status, found ?? {}, reading);
  if (found && needs.every((key) => found[key] !== undefined)) return found as T;
  throw reading ? new ApiError(502, "FundaOS got an answer it can't read. Try again in a moment.", "unreadable") : unsure("FundaOS got an answer it can't read.");
}

function refused(status: number, { detail, code, provider, claim }: Detail, reading: boolean): ApiError {
  const words = typeof detail === "string" ? detail : Array.isArray(detail) ? (reading ? TROUBLE : fieldProblem(detail[0])) : status >= 500 ? TROUBLE : `Request failed (${status})`;
  return new ApiError(status, words, code, provider, claim);
}

interface FieldError {
  type?: string;
  loc?: (string | number)[];
  msg?: string;
  ctx?: { max_length?: number; min_length?: number };
}

const NAMES: Record<string, string> = {
  email: "The email address", name: "The name", firm: "The fund", company_name: "The company name", voice_notes: "“How you write”", subject: "The subject", body: "The text", url: "The address",
  cash_on_hand: "Cash in the bank", monthly_expenses: "Monthly expenses", target: "The target", amount: "The amount", monthly: "The monthly cost", text: "The text", about: "Your note", question: "Your question", key: "The key", token: "The key",
};

/** A field the server turned down. It says so in the words of a programmer, which nobody else should have to read. */
function fieldProblem(first: FieldError | undefined): string {
  const field = [...(first?.loc ?? [])].reverse().find((part) => typeof part === "string" && part !== "body");
  const name = NAMES[String(field)] ?? "Something you typed";
  const count = (n: number) => `${grouped(n)} ${n === 1 ? "character" : "characters"}`;
  switch (first?.type) {
    case "string_too_long":
      return first.ctx?.max_length ? `${name} can be ${count(first.ctx.max_length)} at most.` : `${name} is too long.`;
    case "string_too_short":
      return first.ctx?.min_length ? `${name} needs ${count(first.ctx.min_length)} or more.` : `${name} is too short.`;
    case "less_than_equal":
      return `${name} is too high.`;
    case "greater_than_equal":
      return `${name} is too low.`;
    // Written for the founder already, by one of our own checks.
    case "value_error":
      return String(first.msg ?? "").replace(/^Value error, /, "") || `${name} isn't right. Check it and try again.`;
    default:
      return field === "email" ? "That isn't an email address." : `${name} isn't right. Check it and try again.`;
  }
}
