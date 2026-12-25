import type { FocusEvent, KeyboardEvent, MouseEvent } from "react";

/* What fields have in common, and the window's engine doesn't do by itself. Safari's engine runs the Mac app. */

/**
 * For a field that holds something exact: a command, a path, an address, a key, a repo. A Mac otherwise writes "--host"
 * as "—host" and curls the quotes, which breaks a command without a word.
 */
export const exact = { spellCheck: false, autoCorrect: "off", autoCapitalize: "off", autoComplete: "off" } as const;

type Field = HTMLInputElement | HTMLTextAreaElement;

// The field a press of the mouse is about to give the focus to.
let entering: EventTarget | null = null;

/**
 * Selects what is in a field when it gets the focus, so typing replaces it. Safari's engine lets go of the selection when
 * the mouse comes up, and what is typed then lands in the middle of the old text. What the founder drags over stays selected.
 */
export const selectAll = {
  onMouseDown: (e: MouseEvent<Field>) => void (entering = document.activeElement === e.currentTarget ? null : e.currentTarget),
  onFocus: (e: FocusEvent<Field>) => e.currentTarget.select(),
  onMouseUp: (e: MouseEvent<Field>) => {
    const el = e.currentTarget;
    if (entering !== el) return;
    entering = null;
    if (el.selectionStart !== el.selectionEnd && el.selectionEnd! - el.selectionStart! < el.value.length) return;
    e.preventDefault();
    el.select();
  },
};

/**
 * Whether a key belongs to a word that is still being put together, as in Japanese, Chinese or Korean. Enter then takes
 * the word, and must not send or save. Safari's engine ends the word before the key arrives, and marks the key with 229.
 */
export const composing = (e: KeyboardEvent | globalThis.KeyboardEvent) => ("nativeEvent" in e ? e.nativeEvent : e).isComposing || e.keyCode === 229;
