/** Puts the cursor in the reply, after what is already there. False when there is no reply to write in. */
export function focusReply(): boolean {
  const box = document.getElementById("reply") as HTMLTextAreaElement | null;
  if (!box) return false;
  box.focus({ preventScroll: true });
  box.setSelectionRange(box.value.length, box.value.length);
  box.closest("[data-reply-card]")?.scrollIntoView({ block: "nearest" });
  return true;
}

/** Nothing holds the focus but the page or its title, so moving it takes the founder away from nothing. */
export const focusIsFree = () => !document.activeElement || document.activeElement === document.body || document.activeElement.matches("main h1");
