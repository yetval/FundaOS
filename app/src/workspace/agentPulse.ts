/** Whether an agent is still at work in its terminal, from asking every couple of seconds if a program runs there. */
export interface Pulse {
  since: number;
  /** A program was seen, so the shell is done starting. */
  began: boolean;
  /** How often in a row none was. */
  quiet: number;
  ended: boolean;
}

/** A busy computer, or a shell with a lot in its profile, takes this long at most before the agent is there. Better late than wrong. */
const START_MS = 20_000;

export function agentPulse(before: Pulse | undefined, busy: boolean, now: number): Pulse {
  const { since, began, quiet } = before ?? { since: now, began: false, quiet: 0 };
  if (busy) return { since, began: true, quiet: 0, ended: false };
  // Between two programs the shell is in front for a moment, so once isn't enough.
  return { since, began, quiet: quiet + 1, ended: began ? quiet + 1 >= 2 : now - since >= START_MS };
}
