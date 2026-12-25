/*
 * How big each card is, in columns and rows. A row is 36px and the space under it 16, so a card is 52h - 16 high.
 * Measured with the sample company in the smallest window (1024 wide) and the one the app opens in (1360).
 */

/** Saved with a board that was arranged since cards stopped growing by themselves. See mend.ts. */
export const ARRANGED = 3;

interface Size {
  /** What it is added in, and what Tidy up goes back to. */
  size: [w: number, h: number];
  /** The lowest it can be from each width up. The first width is the narrowest it can be. */
  needs: [w: number, h: number][];
  /** Never squeezed into a gap when it is added. A coding agent needs about 80 letters on a line. */
  whole?: boolean;
  /** Holds the same few things at any height, so taller is only emptier. */
  fixed?: boolean;
  /** Something a founder may well want very tall. */
  long?: boolean;
}

export const SIZES: Record<string, Size> = {
  brief: { size: [8, 8], needs: [[4, 8], [6, 6]] },
  metrics: { size: [4, 5], needs: [[4, 5], [7, 3]], fixed: true },
  runway: { size: [4, 8], needs: [[3, 8], [4, 7]] },
  meetings: { size: [4, 5], needs: [[3, 5]] },
  inbox: { size: [4, 5], needs: [[3, 5]], long: true },
  systems: { size: [4, 3], needs: [[3, 3]] },
  github: { size: [4, 5], needs: [[3, 4]] },
  investors: { size: [4, 3], needs: [[3, 4], [4, 3]] },
  raise: { size: [4, 7], needs: [[3, 5]] },
  leads: { size: [5, 4], needs: [[3, 4]], long: true },
  issues: { size: [5, 9], needs: [[3, 6]], long: true },
  ai_usage: { size: [5, 10], needs: [[3, 6]] },
  terminal: { size: [12, 9], needs: [[4, 8], [5, 7]], whole: true, long: true },
  ask: { size: [5, 4], needs: [[3, 4]] },
  todo: { size: [4, 5], needs: [[3, 4]], long: true },
  numbers: { size: [8, 4], needs: [[3, 5], [6, 4]], long: true },
  notes: { size: [4, 5], needs: [[2, 4]], long: true },
  links: { size: [4, 4], needs: [[2, 4]], long: true },
};

/** A card this version doesn't know can be any size. */
const UNKNOWN: Size = { size: [4, 6], needs: [[2, 2]] };
const of = (type: string) => SIZES[type] ?? UNKNOWN;

export const narrowest = (type: string): number => of(type).needs[0][0];
/** The lowest a card can be at some width. */
export const lowest = (type: string, w: number): number => of(type).needs.reduce((h, [from, needs]) => (w >= from ? needs : h), of(type).needs[0][1]);
/** How high it usually is at some width. */
export const usual = (type: string, w: number): number => (of(type).fixed ? lowest(type, w) : Math.max(of(type).size[1], lowest(type, w)));
/** The narrowest it is added in, to fit a gap. */
export const tightest = (type: string): number => (of(type).whole ? of(type).size[0] : Math.max(narrowest(type), Math.min(4, of(type).size[0])));
/** Higher than anyone would make it by hand. */
export const tooTall = (type: string, h: number): boolean => h > (of(type).long ? 24 : of(type).size[1] + 6);
