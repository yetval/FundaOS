/** Whether this customer stays on Home until they were told it is fixed. The app guesses, and the founder decides. */
export default function KeepOnHome({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex w-fit items-center gap-2 px-4 pb-2 text-xs text-muted hover:text-fg">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-current" />
      Keep on Home until it's fixed
    </label>
  );
}
