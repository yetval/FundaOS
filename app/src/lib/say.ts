let box: HTMLElement | null = null;

/** Has to be on the page before there is anything to say, or a screen reader misses the first of it. */
export function readySay() {
  box = document.createElement("div");
  box.className = "sr-only";
  box.setAttribute("role", "status");
  document.body.append(box);
}

/** Tells a screen reader what the eye sees by itself. */
export function say(text: string) {
  if (!box) return;
  box.textContent = "";
  window.setTimeout(() => (box!.textContent = text), 50); // the same words twice are still news
}
