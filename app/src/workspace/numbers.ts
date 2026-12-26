import { parseAmount } from "../lib/amount.ts";
import { compact, decimals, shortDay } from "../lib/format.ts";
import { fits } from "./boards.ts";

/* The founder's own numbers: a name and one value per day they typed one. */

export const UNITS = ["", "$", "€", "£", "%"] as const;
export type Unit = (typeof UNITS)[number];

/** A local date like 2026-12-22, and the value on it. */
export type Point = [date: string, value: number];

export interface OwnNumber {
  id: string;
  name: string;
  unit: Unit;
  goal: number | null;
  /** Oldest first. */
  points: Point[];
}

export const MAX_NUMBERS = 12;
const MAX_POINTS = 260; // five years of weeks

/** Reads what was saved, leaving out anything that isn't a number. */
export function readNumbers(config: Record<string, unknown>): OwnNumber[] {
  if (!Array.isArray(config.numbers)) return [];
  return (config.numbers as Partial<OwnNumber>[])
    .filter((n) => n && typeof n.id === "string" && typeof n.name === "string")
    .map((n) => ({
      id: n.id!,
      name: n.name!,
      unit: UNITS.includes(n.unit as Unit) ? n.unit! : "",
      goal: typeof n.goal === "number" ? n.goal : null,
      points: (Array.isArray(n.points) ? n.points : []).filter((p) => Array.isArray(p) && typeof p[0] === "string" && typeof p[1] === "number"),
    }));
}

export function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** Like parseAmount, but a number can also be negative or have its unit typed with it. */
export function parseValue(text: string, label: string): number | null {
  const clean = text.trim().replace(/^[−–]/, "-").replace(/[€£%]/g, "");
  const negative = clean.startsWith("-");
  const size = negative ? clean.slice(1) : clean;
  // In money this is thousands. A rate or a time can have three decimals, so here it could be either.
  const [, whole, part] = /^\s*([1-9]\d{0,2})\.(\d{3})\s*$/.exec(size) ?? [];
  if (part) throw new Error(`${label} could be ${whole}.${part} or ${whole},${part}. Write ${whole}${part} or ${Number(`${whole}.${part}`).toFixed(2)}.`);
  const value = parseAmount(size, label);
  if (value === null) return null;
  if (value > 1e15) throw new Error(`${label} is too large.`);
  return negative && value !== 0 ? -value : value;
}

/** Adds a value. A second one on the same day corrects the first. */
export function addPoint(points: Point[], date: string, value: number): Point[] {
  const rest = points.filter(([d]) => d !== date);
  return [...rest, [date, value] as Point].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-MAX_POINTS);
}

/** Drops the oldest values of the longest histories until the panel is small enough to save. */
export function trim(numbers: OwnNumber[]): OwnNumber[] {
  const out = numbers.map((n) => ({ ...n }));
  while (!fits({ numbers: out })) {
    const longest = out.reduce((a, b) => (b.points.length > a.points.length ? b : a));
    if (longest.points.length < 3) break;
    longest.points = longest.points.slice(Math.ceil(longest.points.length / 20));
  }
  return out;
}

export function format(value: number, unit: Unit): string {
  const abs = Math.abs(value);
  const text = abs >= 1e7 ? compact(abs) : decimals(abs, 2, unit !== "%" && unit && abs % 1 ? 2 : 0);
  return `${value < 0 ? "−" : ""}${unit === "%" ? `${text}%` : `${unit}${text}`}`;
}

/** The change since the entry before the latest, or null with fewer than two entries. */
export function change({ points, unit }: OwnNumber): { text: string; since: string } | null {
  if (points.length < 2) return null;
  const [since, before] = points[points.length - 2];
  const now = points[points.length - 1][1];
  const by = Math.round((now - before) * 100) / 100;
  if (by === 0) return { text: "No change", since };
  const amount = unit === "%" ? `${format(Math.abs(by), "")} pts` : format(Math.abs(by), unit);
  const share = unit !== "%" && before > 0 ? Math.round((by / before) * 100) : null;
  const sign = by > 0 ? "+" : "−";
  return { text: `${sign}${amount}${share ? ` (${sign}${Math.abs(share)}%)` : ""}`, since };
}

const day = (date: string) => new Date(`${date}T12:00:00`);

export const daysSince = (date: string, now = today()) => Math.round((day(now).getTime() - day(date).getTime()) / 86_400_000);

export function shortDate(date: string, now = today()): string {
  if (date === now) return "today";
  return shortDay(day(date), day(now));
}

/** The trend as points in a 100 by 100 box, spaced by date. */
export function trend(points: Point[]): [x: number, y: number][] {
  const times = points.map(([d]) => day(d).getTime());
  const values = points.map(([, v]) => v);
  const [start, end] = [times[0], times[times.length - 1]];
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const at = (n: number, from: number, to: number) => (to === from ? 50 : ((n - from) / (to - from)) * 100);
  return points.map((_, i) => [at(times[i], start, end), 100 - at(values[i], low, high)]);
}
