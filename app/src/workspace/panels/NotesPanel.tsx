import type { PanelProps } from "./types";

/** Every word goes to the board as it is typed, like the to-dos. The saver keeps a copy here until the server has it, so switching views or closing the window loses nothing. */
export function NotesPanel({ panel, setConfig }: PanelProps) {
  return (
    <textarea
      value={typeof panel.config.text === "string" ? panel.config.text : ""}
      maxLength={15000}
      onChange={(e) => setConfig({ text: e.target.value })}
      aria-label="Notes"
      placeholder="Write anything"
      className="h-full w-full resize-none overflow-y-scroll bg-transparent pb-5 pl-6 pr-4 text-sm leading-relaxed text-fg outline-none transition-colors duration-150 placeholder:text-subtle focus-visible:bg-[rgb(var(--bg-3)/0.6)]"
    />
  );
}
