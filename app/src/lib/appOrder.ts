import type { AppInfo } from "./api";

/** The apps the brief is made of come first, mail before all. The rest keep the order the server gives. */
const FIRST = ["gmail", "calendar", "stripe", "mercury", "github"];
const place = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length);

export const inOrder = <T extends Pick<AppInfo, "id">>(apps: T[]): T[] => [...apps].sort((a, b) => place(a.id) - place(b.id));
