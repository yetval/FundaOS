import { NavLink } from "react-router-dom";
import { AI, MONEY } from "../lib/nav";
import { tabClass } from "./ui";

/** The screens of one place in the top bar. They keep their own addresses, so these are links. */
export default function SubTabs({ of }: { of: typeof MONEY | typeof AI }) {
  return (
    <nav aria-label={of.label} className="flex gap-1">
      {of.pages.map((p) => (
        <NavLink key={p.to} to={p.to} className={({ isActive }) => tabClass(isActive)}>
          {p.label}
        </NavLink>
      ))}
    </nav>
  );
}
