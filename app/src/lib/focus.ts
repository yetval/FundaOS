/*
 * When the control that has the focus goes away, the keyboard goes on from the next row, or from what opened it.
 * Without this it would start again at the top of the window. One place for every screen, so none has to think of it.
 */

/** Where something was on the page, noted as it was taken away. */
export interface Spot {
  root: Element;
  parent: Element;
  next: Element | null;
  prev: Element | null;
}

export interface Page {
  /** What had the focus, oldest first. */
  history: Element[];
  spots: Map<Element, Spot>;
  /** The controls in a part of the page, itself included, the best one first. */
  stops: (part: Element) => Element[];
  /** Whether this opens and closes, such as a form or a notice, and isn't a row in a list. */
  opens: (part: Element) => boolean;
  /** The same control in its new place, when what it belongs to moved to another list. */
  twin: (el: Element) => Element | null;
  /** The outermost part to look in. */
  isEdge: (part: Element) => boolean;
  /** Where the screen starts, when this part is or holds the screen. It goes before the top bar and any button. */
  start?: (part: Element) => Element | null;
}

export function whereNext(el: Element, page: Page): Element | null {
  if (el.isConnected && page.stops(el).includes(el)) return el;
  const spot = page.spots.get(el);
  if (!spot || el.isConnected) return null;
  if (page.opens(spot.root)) {
    const before = page.history.slice(0, page.history.indexOf(el)).filter((h) => !spot.root.contains(h)).pop();
    const opener = before && whereNext(before, page);
    if (opener) return opener;
  } else {
    const twin = page.twin(el);
    if (twin) return twin;
  }
  for (const side of [spot.next, spot.prev]) {
    const stop = side?.isConnected && (page.start?.(side) ?? page.stops(side)[0]);
    if (stop) return stop;
  }
  for (let part: Element | null = spot.parent; part; part = part.parentElement) {
    const stop = part.isConnected && ((!page.isEdge(part) && page.start?.(part)) || page.stops(part)[0]);
    if (stop) return stop;
    if (page.isEdge(part)) return null;
  }
  return null;
}

const STOPS = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';
const EDGE = "main, [role=dialog]";
const OPENS = "section, form, [role=dialog], [role=menu], [role=status], [role=alert]";

function stops(part: Element): Element[] {
  const all = [...(part.matches(STOPS) ? [part] : []), ...part.querySelectorAll(STOPS)].filter(
    (el) => (el as HTMLElement).tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert]") && el.getClientRects().length > 0,
  );
  // Z, to undo, is a letter in a field. A button takes it.
  const fields = "input:not([type=checkbox]), textarea, select";
  return [...all.filter((el) => !el.matches(fields)), ...all.filter((el) => el.matches(fields))];
}

function twin(el: Element): Element | null {
  const label = el.getAttribute("aria-label");
  const same = label ? [...document.querySelectorAll(`main ${el.localName}[aria-label="${CSS.escape(label)}"]`)] : [];
  return same.length === 1 ? same[0] : null;
}

/** The title of the screen on show. A screen reader starts there, and Tab goes on from it. It gets no ring. */
export function screenStart(): HTMLElement | null {
  const el = document.querySelector<HTMLElement>("main h1") ?? document.querySelector<HTMLElement>("main");
  if (el && !el.hasAttribute("tabindex")) el.tabIndex = -1;
  return el;
}

/*
 * A shortcut or ⌘K leads to another screen, and the focus has to come along. Otherwise it stays on what was pressed
 * before that, with a ring around the wrong place in the top bar.
 */
let arriving = false;
export const comingTo = (to: string, from: string) => void (arriving = to.split("?")[0] !== from);
export function arrived() {
  if (arriving) screenStart()?.focus({ preventScroll: true });
  arriving = false;
}

const KEPT = 12;
// After the screens that place the focus themselves, and after a window that gives it back.
const WAIT_MS = 120;
const LET_GO_MS = 400;

export function keepFocus() {
  let history: Element[] = [];
  let last: Element | null = null;
  let byPointer = false;
  // The screen the focus was on. Each has an address of its own, after the #.
  const here = () => window.location.hash.split("?")[0];
  let screen = here();
  const spots = new Map<Element, Spot>();
  const isFree = () => !document.activeElement || document.activeElement === document.body;

  window.addEventListener("pointerdown", () => (byPointer = true), true);
  window.addEventListener("keydown", () => (byPointer = false), true);
  // Safari's engine, which runs the Mac app, doesn't give a pressed button the focus, and takes it from what had it. What
  // the button opens then has nowhere to give the focus back to, and it would land on whatever comes first, such as Reset.
  window.addEventListener(
    "click",
    (e) => {
      const pressed = (e.target as Element).closest?.<HTMLElement>("button, summary"); // a link would get a ring
      // In a card, the card gets it instead.
      if (e.detail > 0 && pressed && (isFree() || (document.activeElement !== pressed && document.activeElement!.contains(pressed))) && !pressed.matches(":disabled")) pressed.focus({ preventScroll: true });
    },
    true,
  );
  document.addEventListener("focusin", (e) => {
    last = e.target as Element;
    screen = here();
    history = [...history.filter((h) => h !== last), last].slice(-KEPT);
    for (const el of spots.keys()) if (el === last || !history.includes(el)) spots.delete(el);
  });
  // Let go on purpose, such as with Escape, and nothing has to be found. What fades out lets go first, and is gone a moment later.
  document.addEventListener("focusout", (e) => {
    const el = e.target as Element;
    window.setTimeout(() => {
      if (last === el && el.isConnected && !el.matches(":disabled") && isFree()) last = null;
    }, LET_GO_MS);
  });

  new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === "attributes") {
        // It was off while it worked. Back on, it has the focus again.
        if (c.target === last && !byPointer && isFree() && !last.matches(":disabled")) (last as HTMLElement).focus({ preventScroll: true });
        continue;
      }
      for (const node of c.removedNodes) {
        if (!(node instanceof Element)) continue;
        for (const el of history) {
          if (node.contains(el) && (c.target.isConnected || !spots.has(el))) spots.set(el, { root: node, parent: c.target as Element, next: c.nextSibling instanceof Element ? c.nextSibling : null, prev: c.previousSibling instanceof Element ? c.previousSibling : null });
        }
      }
    }
    const lost = last;
    if (!lost || lost.isConnected || byPointer || !isFree()) return;
    window.setTimeout(() => {
      if (last !== lost || !isFree()) return;
      // Another screen is a fresh start, at its title. Nothing on it is chosen, or a ring would stand around a button
      // nobody went to, and Space would press it.
      if (here() !== screen && document.querySelector("main")) return screenStart()?.focus({ preventScroll: true });
      const to = whereNext(lost, { history, spots, stops, twin, opens: (p) => p.matches(OPENS) || Boolean(p.firstElementChild?.matches("form")), isEdge: (p) => p.matches(EDGE), start: (p) => (p.matches("main") || p.querySelector("main") ? screenStart() : null) });
      (to as HTMLElement | null)?.focus();
    }, WAIT_MS);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });

  // Safari before 15.5 doesn't know `inert`. What is covered would still take the focus there.
  if ("inert" in HTMLElement.prototype) return;
  let back = false;
  window.addEventListener("keydown", (e) => (back = e.shiftKey), true);
  document.addEventListener("focusin", (e) => {
    const el = e.target as HTMLElement;
    if (!el.closest("[inert]")) return;
    const all = [...document.querySelectorAll<HTMLElement>(STOPS)].filter((s) => s === el || (s.tabIndex >= 0 && !s.matches(":disabled") && !s.closest("[inert]") && s.getClientRects().length > 0));
    const to = all[all.indexOf(el) + (back ? -1 : 1)];
    to ? to.focus() : el.blur();
  });
}
