/** Puts the cursor in the reply, after what is already there. False when there is no reply to write in. */
export function focusReply(): boolean {
  const box = document.getElementById("reply") as HTMLTextAreaElement | null;
  if (!box) return false;
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
  box.scrollTop = box.scrollHeight;
  return true;
}

/** Nothing holds the focus, so moving it takes the founder away from nothing. */
export const focusIsFree = () => !document.activeElement || document.activeElement === document.body;
