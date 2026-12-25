import assert from "node:assert/strict";
import { test } from "node:test";
import { whereNext, type Page, type Spot } from "../src/lib/focus.ts";

/* A page made of plain objects: a name, whether it can take the focus, and what is in it. */
class Part {
  parentElement: Part | null = null;
  name: string;
  stop: boolean;
  kids: Part[];
  constructor(name: string, stop = false, kids: Part[] = []) {
    [this.name, this.stop, this.kids] = [name, stop, [...kids]];
    for (const k of kids) k.parentElement = this;
  }
  get isConnected(): boolean {
    return this.name === "main" || this.name === "window" || Boolean(this.parentElement?.isConnected);
  }
  contains(o: Part): boolean {
    return o === this || this.kids.some((k) => k.contains(o));
  }
  all(): Part[] {
    return [this, ...this.kids.flatMap((k) => k.all())];
  }
}
const button = (name: string) => new Part(name, true);
const el = (p: Part) => p as unknown as Element;
const part = (e: Element) => e as unknown as Part;

function page(history: Part[], opens: Part[] = [], twins: [Part, Part][] = []) {
  const spots = new Map<Element, Spot>();
  const p: Page = {
    history: history.map(el),
    spots,
    stops: (x) => part(x).all().filter((q) => q.stop).map(el),
    opens: (x) => opens.includes(part(x)),
    twin: (x) => (twins.filter(([a]) => a === part(x)).map(([, b]) => el(b))[0] ?? null),
    isEdge: (x) => part(x).name === "main",
    start: (x) => el(part(x).all().find((q) => q !== part(x) && q.name === "title")!) ?? null,
  };
  const take = (gone: Part) => {
    const parent = gone.parentElement!;
    const at = parent.kids.indexOf(gone);
    for (const h of history) if (gone.contains(h)) spots.set(el(h), { root: el(gone), parent: el(parent), next: parent.kids[at + 1] ? el(parent.kids[at + 1]) : null, prev: parent.kids[at - 1] ? el(parent.kids[at - 1]) : null });
    parent.kids.splice(at, 1);
    gone.parentElement = null;
  };
  const next = (lost: Part) => (whereNext(el(lost), p) as unknown as Part | null)?.name ?? null;
  return { take, next };
}

test("a row that goes away hands the focus to the next one, the last to the one before, and the only one to its list", () => {
  const x = [1, 2, 3].map((n) => button(`remove ${n}`));
  const rows = x.map((b) => new Part("row", false, [b]));
  new Part("main", false, [button("add"), new Part("list", false, rows)]);
  const { take, next } = page(x);
  take(rows[1]);
  assert.equal(next(x[1]), "remove 3");
  take(rows[2]);
  assert.equal(next(x[2]), "remove 1");
  take(rows[0]);
  assert.equal(next(x[0]), "add");
});

test("what opens and closes gives the focus back to what opened it", () => {
  const [add, name] = [button("add"), button("name")];
  const form = new Part("form", false, [name]);
  new Part("main", false, [add, form, new Part("row", false, [button("someone")])]);
  const { take, next } = page([add, name], [form]);
  take(form);
  assert.equal(next(name), "add");
});

test("a menu that took away the card it was opened from leads to the next card", () => {
  const [dots, remove] = [button("dots"), button("remove")];
  const card = new Part("card", false, [dots]);
  const menu = new Part("menu", false, [remove]);
  new Part("main", false, [card, button("next card"), menu]);
  const { take, next } = page([dots, remove], [menu]);
  take(card);
  take(menu);
  assert.equal(next(remove), "next card");
});

test("a control that moved to another list keeps the focus there", () => {
  const [stage, moved] = [button("stage"), button("stage, moved")];
  const row = new Part("row", false, [stage]);
  new Part("main", false, [new Part("open", false, [row, button("someone else")]), new Part("passed", false, [moved])]);
  const { take, next } = page([stage], [], [[stage, moved]]);
  take(row);
  assert.equal(next(stage), "stage, moved");
});

test("with nothing left to go to, the focus is left alone", () => {
  const only = button("only");
  new Part("main", false, [only]);
  const { take, next } = page([only]);
  take(only);
  assert.equal(next(only), null);
});

test("a window over the page that closes leads to the screen's title, and never to the top bar", () => {
  const field = button("ask or jump");
  const bar = new Part("bar", false, [field]);
  new Part("window", false, [new Part("header", false, [button("logo"), button("inbox")]), new Part("main", false, [new Part("title"), button("add card")]), bar]);
  const { take, next } = page([field], [bar]);
  take(bar);
  assert.equal(next(field), "title");
});

test("it still goes back to what opened it when that is there", () => {
  const [field, reply] = [button("ask or jump"), button("reply")];
  const bar = new Part("bar", false, [field]);
  new Part("window", false, [new Part("header", false, [button("logo")]), new Part("main", false, [new Part("title"), reply]), bar]);
  const { take, next } = page([reply, field], [bar]);
  take(bar);
  assert.equal(next(field), "reply");
});
