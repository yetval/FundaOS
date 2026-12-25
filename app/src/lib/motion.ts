/* How things move, for what is animated from code. index.css has the same numbers for the rest. */

const ease = [0.16, 1, 0.3, 1] as const;

export const OPEN = { duration: 0.18, ease };
export const CLOSE = { duration: 0.12, ease };
/** Things that change place. */
export const LAYOUT = { duration: 0.2, ease };
