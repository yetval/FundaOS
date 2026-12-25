import type { Metrics, Raise } from "./api";
import { EMPTY_PLAN, forecast, HIRE_COST, MAX_HIRES, MAX_MONTHLY, MAX_ONCE, monthKey, monthsAhead, monthsText, planText, round1, raiseAhead, raiseTooLate, roundTarget, startingPoint, untilText, type Plan } from "./runway.ts";
import { money, readAmount } from "./utils.ts";
import { longMonth, monthOf } from "./format.ts";

/*
 * "How long does our cash last if we hire two people?", answered by the forecast the Runway page draws. It reads a small
 * language: hires, costs, growth, a raise, and when. Every word of the question has to mean something here. One that
 * doesn't, and there is no number, because half a question has a different answer.
 */

type Month = number | null; // months ahead. 0 is now, and null is when the question doesn't say
export type Change =
  // `each`: whether the cost was said to be for each of them. Without a word about it, that is taken to be so.
  | { kind: "hire"; count: number; who: string; monthly: number | null; each: boolean; from: Month }
  | { kind: "monthly"; amount: number; from: Month; note?: string } // less than zero is a cut. `note` is what was taken to be meant
  | { kind: "share"; percent: number; of: "costs" | "burn"; from: Month }
  | { kind: "once"; amount: number; from: Month }
  | { kind: "growth"; percent: number }
  | { kind: "raise"; amount: number | null; round: string | null; from: Month }
  | { kind: "plan" };

export type Read = { changes: Change[] } | { problem: string };

/** What the founder should say instead. It says what was wrong, and gives no number. */
class Unclear extends Error {}

/** Offered in ⌘K, and to anyone whose question couldn't be read. */
export const EXAMPLE = "How long does our cash last if we hire 2 people?";

// ---- Words ----

const COUNTS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const COUNT = `(\\d{1,3}|an?|another|${COUNTS.slice(1).join("|")})`;
const howMany = (word: string) => (/^\d/.test(word) ? Number(word) : Math.max(1, COUNTS.indexOf(word))); // "a", "another"

/** Has a dollar sign or a unit, or is long enough to be nothing else. "At 12 a month" is not twelve dollars. */
const MONEY = "(\\$ ?\\d+(?:\\.\\d+)?(?: ?(?:k|m|mm|mil|million|thousand|b|bn|billion)\\b)?|\\d+(?:\\.\\d+)? ?(?:k|m|mm|mil|million|thousand|b|bn|billion)\\b|\\d{4,})(?: (?:dollars|usd|bucks))?";
const TWO_WAYS = /(?:^|[^\d.,])(\d{1,3}[.,]\d{3} ?(?:k|m|mm|mil|million|thousand|b|bn|billion))\b/;
const PERCENT = "(\\d+(?:\\.\\d+)?) ?(?:%|percent)";
const PERIOD = "(?: ?/ ?| an? | per | every | each )(month|mo|year|yr)\\b| (monthly|yearly|annually)\\b";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?: (20\\d\\d))?";

function amountOf(text: string): number {
  const short = text.replace(/ /g, "").replace(/(million|mil|mm)$/, "m").replace(/thousand$/, "k").replace(/(billion|bn)$/, "b");
  try {
    return readAmount(short, "That amount", MAX_ONCE);
  } catch (e) {
    throw new Unclear((e as Error).message);
  }
}

/** A sum for one month. "$150k" alone could be either, so it's asked. */
function monthly(text: string, period: string | undefined): number {
  const amount = amountOf(text);
  if (!period) throw new Unclear(`Is ${money(amount)} for a month or for a year?`);
  const each = /^(year|yr|yearly|annually)/.test(period) ? amount / 12 : amount;
  if (each > MAX_MONTHLY) throw new Unclear(`A monthly amount can be ${money(MAX_MONTHLY)} at most.`);
  return each;
}

/** Takes the part that says when out of a phrase, and gives the rest back. */
function takeWhen(text: string, today: Date): { rest: string; from: Month } {
  const found = new RegExp(
    `(?:^| )(?:(right now|now|today|immediately|this month)|(next month)|in (${COUNT}) (month|year)s?|(?:starting |arriving )?(?:in|from|by|starting) ${MONTH})(?= |$)`,
  ).exec(text);
  if (!found) return { rest: text, from: null };
  const rest = `${text.slice(0, found.index)}${text.slice(found.index + found[0].length)}`.replace(/ (starting|from)$/, "").trim();
  if (found[1]) return { rest, from: 0 };
  if (found[2]) return { rest, from: 1 };
  if (found[3]) return { rest, from: howMany(found[3]) * (found[5] === "year" ? 12 : 1) };
  const month = MONTHS.indexOf(found[6].slice(0, 3));
  const from = found[7] ? monthsAhead(`${found[7]}-${String(month + 1).padStart(2, "0")}`, today) : (month - today.getMonth() + 12) % 12;
  if (from < 0) throw new Unclear("That month is in the past, so it's already in today's numbers.");
  return { rest, from };
}

// ---- One change ----

/** Words that change what a hire means, or how many there are. */
const NOT_A_ROLE =
  /\b(if|with|without|for|at|who|that|than|instead|not|no|or|per|every|each|in|from|by|to|on|until|after|before|when|because|only|half|part|maybe|fewer|less|few|couple|several|many|some|dozen|team|pair|group|later|sooner|earlier|never|ever|either|together|over|under|we|one|two|three|four|five|six|seven|eight|nine|ten)\b|\d|%|\$/;
/**
 * Who works at a company. "Hire" can be followed by anything, because it says that they are people. After "add" or "take on"
 * it has to be one of these: ten more customers, servers or investors aren't ten salaries.
 */
const TITLES =
  "people|persons?|hires?|employees?|staff|salespeople|salespersons?|interns?|freelancers?|contractors?|consultants?|c[a-z]o|vp|sdrs?|bdrs?|pms?|executives?|founders?|cofounders?|co-founders?|" +
  "engineers?|developers?|devs?|programmers?|designers?|managers?|marketers?|recruiters?|accountants?|bookkeepers?|controllers?|assistants?|analysts?|scientists?|researchers?|writers?|copywriters?|editors?|" +
  "coordinators?|directors?|specialists?|technicians?|architects?|lawyers?|teammates?|(?:sales|support|service|account) (?:reps?|agents?)|reps?|(?:team|tech|design|engineering|product|sales|marketing|growth|support) leads?";
/** What can come after "hire", which says itself that they are people. */
const HIRED = /[a-z]{3,}(?:er|or|ist|ant|ian)s?$/;
const PEOPLE = new RegExp(`(?:^| )(?:${TITLES})$|^head of [a-z]+$|^vp (?:of )?[a-z]+$`);
const COSTS = "(costs?|spending|spend|expenses|opex|burn|net burn|burn rate)";
const UP = "(?:go|goes|going|went) up|rises?|increases?|grows?|jumps?|are up|is up";
const DOWN = "(?:go|goes|going|went) down|falls?|drops?|decreases?|shrinks?|declines?|are down|is down";
const REVENUE = "(?:revenue|mrr|arr|sales|we)";
const SERIES = "(pre-?seed|seed|series [abc]|bridge)";

const re = (pattern: string) => new RegExp(`^${pattern}$`);

function changeOf(phrase: string, today: Date): Change {
  const plain = phrase.replace(/^(?:(?:if|with|when|after|assuming|that|also|then) )+/, "").replace(/^(?:we|i)(?: (?:were to|can|could|should|would|will|also|just))? (?!grow|shrink)/, "").trim();
  if (re("(?:(?:our|the|my) )?(?:saved |current )?plan").test(plain)) return { kind: "plan" };

  const when = takeWhen(plain, today);
  const from = when.from;
  // "Spend $20k more on ads every month" says the same as "every month on ads".
  const rest = when.rest.replace(new RegExp(`^((?:spend|spending|pay|paying) ${MONEY}(?: (?:more|extra))?)( on [a-z][a-z -]{0,40}?)(${PERIOD})$`), (_all, sum: string, _amount: string, on: string, period: string) => `${sum}${period}${on}`);
  let m: RegExpExecArray | null;

  // Someone leaves. What that saves is what they cost, which only the founder knows.
  const goes = re(`(?:fire|firing|lay off|laying off|let go(?: of)?|letting go(?: of)?) ${COUNT}(?: (?!who\\b)([a-z][a-z -]*?))?(?: (?:at|who costs?|that costs?|costing|for|on) ${MONEY}(?: (each|apiece|per person|a head|in total|total|together))?(?:${PERIOD})?(?: (each|apiece|per person|a head|in total|total|together))?)?`).exec(
    rest.replace(/^(let|letting) (.+) go(?= (?:at|who|that|costing|for|on) |$)/, "$1 go $2"),
  );
  if (goes) {
    const count = howMany(goes[1]);
    if (NOT_A_ROLE.test(goes[2] ?? "") || count < 1) throw new Unclear("");
    if (!goes[3]) throw new Unclear(`What does ${count === 1 ? "that person" : "each of them"} cost a month? Say it like “fire ${count} ${count === 1 ? "person" : "people"} at $9k a month”.`);
    const share = goes[4] ?? goes[7];
    const each = monthly(goes[3], goes[5] ?? goes[6]) / (/total|together/.test(share ?? "") ? count : 1);
    return { kind: "monthly", amount: -each * count, from, ...(count > 1 && !share && { note: `${money(each)} a month is for each of them` }) };
  }

  // Costs. Before raising and hiring, since "raise costs" and "add $5k a month" are neither.
  const by = `(?: by)? (?:${MONEY}(?:${PERIOD})?|${PERCENT})`;
  const cost = (sign: number, of: string, sum: string | undefined, per: string | undefined, percent: string | undefined): Change => {
    if (percent) return { kind: "share", percent: sign * Number(percent), of: of.includes("burn") ? "burn" : "costs", from };
    return { kind: "monthly", amount: sign * monthly(sum!, per), from };
  };
  if ((m = re(`(?:(?:our|the) )?${COSTS} (?:(${UP})|(${DOWN}))${by}`).exec(rest))) return cost(m[2] ? 1 : -1, m[1], m[4], m[5] ?? m[6], m[7]);
  if ((m = re(`(?:(increase|increasing|raise|raising|grow)|(?:cut|cutting|reduce|reducing|lower|lowering|trim|decrease|drop)) (?:(?:our|the) )?${COSTS}${by}`).exec(rest))) return cost(m[1] ? 1 : -1, m[2], m[3], m[4] ?? m[5], m[6]);
  if ((m = re(`(?:save|saving|cut|cutting) ${MONEY}(?:${PERIOD})?(?: (?:from|off|in|of) (?:(?:our|the) )?${COSTS})?`).exec(rest))) return cost(-1, "costs", m[1], m[2] ?? m[3], undefined);
  if ((m = re(`(?:cut|cutting|reduce|reducing|lower|lowering|trim|decrease) (?:(?:our|the) )?[a-z][a-z -]{1,30} by ${MONEY}(?:${PERIOD})?`).exec(rest))) return cost(-1, "costs", m[1], m[2] ?? m[3], undefined);
  if ((m = re(`(?:spend|spending|pay|paying) ${MONEY}(?: (?:more|extra))?(?:${PERIOD})?(?: (?:more|extra))?(?: on [a-z][a-z -]{1,40})?`).exec(rest))) {
    if (!m[2] && !m[3]) throw new Unclear(`Is ${money(amountOf(m[1]))} once, or every month?`);
    if (!/ (more|extra)\b/.test(rest)) throw new Unclear(`Is ${money(amountOf(m[1]))} on top of today's spending? Then say “more”.`);
    return cost(1, "costs", m[1], m[2] ?? m[3], undefined);
  }

  // Once.
  const single = "(?:one-?off|one off|one-?time|one time|single)";
  if ((m = re(`(?:(?:have|pay|make) )?an? (?:${single} )(?:cost|payment|expense|purchase|bill) of ${MONEY}`).exec(rest) ?? re(`(?:(?:have|pay|make) )?an? ${MONEY} ${single}(?: (?:cost|payment|expense|purchase|bill))?`).exec(rest) ?? re(`(?:spend|pay|spending|paying) ${MONEY} (?:once|${single})(?: on [a-z][a-z -]{1,40})?`).exec(rest) ?? re(`(?:buy|buying|purchase|purchasing) an? ${MONEY} [a-z][a-z -]{1,40}`).exec(rest) ?? re(`(?:buy|buying|purchase|purchasing) (?:an? |some |new )?[a-z][a-z -]{1,40} for ${MONEY}`).exec(rest)))
    return { kind: "once", amount: amountOf(m[1]), from };

  // Growth. Only by the month, as in the plan.
  const byMonth = "(?: a month| per month| every month| each month| monthly| month over month| mom)";
  const grows = re(`(?:our )?${REVENUE} (?:(?:grow|grows|growing|${UP})|(shrink|${DOWN}))(?: by| at)? ${PERCENT}(${byMonth})?`).exec(rest) ?? re(`()${PERCENT}( monthly|)(?: (?:revenue|mrr))? growth${byMonth}?`).exec(rest);
  if (grows) {
    if (!new RegExp(byMonth).test(` ${rest}`)) throw new Unclear("Is that growth by the month? Say it like “revenue grows 5% a month”.");
    const percent = Number(grows[2]) * (grows[1] ? -1 : 1);
    if (Math.abs(percent) > 100) throw new Unclear("Growth can be 100% a month at most.");
    return { kind: "growth", percent };
  }

  // A raise. "Our round" is the one on the Investors page.
  m = re(`(?:(?:raise|raising|raised|close|closing|closed|get|do) )?(an? |another |our |the )?(?:${MONEY})?(?: ?${SERIES})?(?: ?(round|raise))?(?: of ${MONEY})?`).exec(rest);
  if (m && (m[2] || m[4] || m[3]) && (/^(rais|clos)/.test(rest) || m[3] || m[4])) {
    const sum = m[2] ?? m[5];
    if (!sum && !/^(our|the) $/.test(m[1] ?? "")) throw new Unclear("How much do you raise? Say it like “raise $2M”.");
    return { kind: "raise", amount: sum ? amountOf(sum) : null, round: m[3] ?? null, from };
  }

  // Hires. What each costs can stand anywhere in the phrase.
  const paid = new RegExp(` (?:at|for|costing|who costs?|that costs?|on) ${MONEY}(?: (each|apiece|per person|a head|in total|total|together))?(?:${PERIOD})?(?: (each|apiece|per person|a head|in total|total|together))?(?= |$)`).exec(rest);
  const people = (paid ? `${rest.slice(0, paid.index)}${rest.slice(paid.index + paid[0].length)}` : rest).trim();
  const hiring = re(`(hire|hiring|hired|recruit|recruiting|employ|add|adding|bring on|bringing on|take on|taking on|make|have)? ?${COUNT}?((?: (?:more|new|extra|additional|full-time|full time))*)(?: ?([a-z][a-z -]*))?`).exec(people);
  if (hiring) {
    const [, verb, number, , who = ""] = hiring;
    const certain = /^(hir|recruit|employ)/.test(verb ?? "");
    const one = certain && !number && /^(someone|somebody)$/.test(who);
    if (certain && !number && !one) throw new Unclear("How many people? Say it like “hire 2 people”.");
    // "Two more" is enough after "hire". Anywhere else it has to say that they are people.
    const fits = one || PEOPLE.test(who) || (certain && (!who || HIRED.test(who)));
    const partly = /^(half|part)[- ]time /.exec(who)?.[0] ?? "";
    if (fits && !NOT_A_ROLE.test(who.slice(partly.length)) && (one || number)) {
      if (!paid && (partly || /(interns?|contractors?|freelancers?)$/.test(who))) throw new Unclear("What does that hire cost a month? Say it like “at $4k a month”.");
      const count = one ? 1 : howMany(number);
      if (count < 1 || count > MAX_HIRES) throw new Unclear(`That has to be 1 to ${MAX_HIRES} hires.`);
      const share = paid?.[2] ?? paid?.[5];
      const all = /total|together/.test(share ?? "");
      return { kind: "hire", count, who: one ? "" : who, monthly: paid ? monthly(paid[1], paid[3] ?? paid[4]) / (all ? count : 1) : null, each: count === 1 || share !== undefined, from };
    }
  }
  throw new Unclear("");
}

// ---- The question ----

const CASH = "(?:(?:our|the|my) )?(?:cash|money|runway)";
const ASKS = [
  `how long (?:does|do|will|would|can|could) ${CASH} last(?: us)?`,
  "how long (?:do|will|would) we have(?: left)?",
  "how (?:much|many months of) (?:runway|cash) (?:do|will|would) we (?:have|get)(?: left)?",
  `when (?:do|does|will|would) (?:we|${CASH}) run out(?: of (?:cash|money|runway))?`,
  `(?:what is|whats|what) (?:would |will )?(?:happens to )?${CASH}(?: be| look like)?`,
  "how long can we last",
];
const OPENS = new RegExp(`^(?:${ASKS.join("|")}|${CASH}(?= (?:if|with|when|after)\\b))(?= |$)`);
const ENDS = new RegExp(`(?:^| )(?:${ASKS.join("|")})$`);
const ABOUT_MONEY = /\b(hir(?:e|ing)|fir(?:e|ing) (?=\d|an? |one|two|three|four|five|some)|lay(?:ing)? off|let(?:ting)? .*\bgo\b|cut(?:ting)?|buy(?:ing)?|grant|invest|salar(?:y|ies)|rais(?:e|ing)|runway|cash|burn|costs?|spend(?:ing)?|revenue|mrr|round|series|plan|grow(?:s|th|ing)?)\b/;

const JUST_WHEN = /^(?:for |by |per )?(?:(once|one[- ]?off|one time)|(?:a|the|each|every|per)? ?(month|year)|(monthly|yearly|annually))[.!]?$/i;

/** The question again with what was asked back filled in: "for a month or for a year?", and "a month". Null when it isn't such an answer. */
export function answered(question: string, asked: string, answer: string): string | null {
  const said = JUST_WHEN.exec(answer.trim());
  if (!said || !/^Is \$[\d,.]+ (for a month or for a year|once, or every month)\?/.test(asked)) return null;
  const word = said[1] ? "once" : /^y|^ann/i.test(said[2] ?? said[3]) ? "a year" : "a month";
  const sum = new RegExp(`${MONEY}(?: (?:more|extra))?`, "i").exec(question.replace(/(\d),(?=\d{3}(?!\d))/g, "$1"));
  if (!sum) return null;
  const plain = question.replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
  const amount = said[1] ? sum[0].replace(/ (?:more|extra)$/i, "") : sum[0];
  return `${plain.slice(0, sum.index)}${amount} ${word}${plain.slice(sum.index + sum[0].length)}`;
}

/** What a question asks to try out, or null when it isn't this kind of question at all. No changes means today's path. */
export function readWhatIf(question: string, today: Date): Read | null {
  let text = question
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/(^|[^\d.,])(\d+),(\d{1,2})(?= ?(?:k|m|mm|mil|million|thousand|b|bn|billion)\b)/g, "$1$2.$3") // 1,5M, as much of the world writes it
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/[?!]|\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const whole = text;
  const supposes = /^(?:and )?(?:what if|what about if|what happens if|if|can we afford)\b/.test(text);
  text = text.replace(/^(?:and )?(?:what if|what about if|what happens if|can we afford(?: to)?) /, "").replace(ENDS, "");
  const asked = text.replace(OPENS, "");
  // "How long does our cash last compared to others" asks something else.
  if (asked !== text && !/^$|^ ?,|^ (?:if|with|when|after|assuming|once|and|but)\b/.test(asked)) return null;
  text = asked.replace(/^[ ,]+|[ ,]+$/g, "");
  // "Raise $2M in June" and "can we afford 2 more engineers" are what-ifs too, when every word of them is clear.
  const plain = !supposes && text === whole;
  const only = <T>(read: T) => (plain || /^can we afford/.test(whole) ? null : read);
  if (plain && !/^(?:hire|fire|lay off|raise|cut|spend|buy)\b/.test(text)) return null;
  if (supposes && !ABOUT_MONEY.test(whole) && !/^can we afford/.test(whole)) return null;
  if (!text) return supposes ? null : { changes: [] };
  if (/[€£¥₪]|\b(?:euros?|eur|pounds|gbp|shekels?|nis)\b/.test(text)) return only({ problem: "Your cash and costs are in dollars, so say the amount in dollars too." });

  // "$1,250M" can be read in two ways, and without its comma it would be only one of them.
  const unsure = TWO_WAYS.exec(question.toLowerCase())?.[1];
  try {
    if (unsure) amountOf(unsure);
  } catch (e) {
    return only({ problem: (e as Error).message });
  }

  const changes: Change[] = [];
  for (const part of text.split(/,\s*(?:and |then |but )?| and | then | plus | but /)) {
    const phrase = part.trim();
    if (!phrase) continue;
    try {
      changes.push(changeOf(phrase, today));
    } catch (e) {
      if (!(e instanceof Unclear)) throw e;
      return only({ problem: e.message || `I can't read “${phrase}”, so there's no number. Try “${EXAMPLE}”` });
    }
  }
  for (const kind of ["once", "growth", "raise"] as const) if (changes.filter((c) => c.kind === kind).length > 1) return { problem: "That's more than one of the same kind. Ask about one at a time, or put them in Runway." };
  return { changes };
}

// ---- The answer ----

const sentence = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0]);

/** The answer in words, with everything it counted. `saved` is the plan on the Runway page, or null when it couldn't be read. */
export function answerWhatIf(changes: Change[], m: Metrics, saved: Plan | null, raise: Pick<Raise, "round" | "target"> | null, today: Date): string {
  const now = startingPoint(m)!;
  const assumed: string[] = [];
  /** " from March 2027", or nothing when the question didn't say. Then now is assumed, and said. */
  const start = (from: Month, word = "from") => {
    if (from === null && !assumed.includes("it starts now")) assumed.push("it starts now");
    if (from === null) return "";
    return from === 0 ? ` ${word === "from" ? "from " : ""}now` : ` ${word} ${longMonth(monthOf(monthKey(today, from)))}`;
  };
  const at = (from: Month) => monthKey(today, from ?? 0);
  const planned = saved ? planText(saved, now, today) : "";
  const usesPlan = changes.some((c) => c.kind === "plan");
  if (usesPlan && !saved) return "Your saved plan didn't load, so there's no number for it.";
  if (usesPlan && !planned) return "There's nothing in your plan yet. Add hires, costs or a raise in Runway.";

  const plan: Plan = usesPlan ? { ...saved!, hires: [...saved!.hires] } : { ...EMPTY_PLAN, hires: [] };
  const counted: string[] = usesPlan ? [`your saved plan (${planned})`] : [];
  const add = (each: number, from: Month, count = 1) => {
    for (let i = 0; i < count; i++) plan.hires.push({ id: `what-if-${plan.hires.length}`, name: "", start: at(from), monthly: each });
  };
  const costs = (amount: number, from: Month, share = "") => {
    if (-amount > m.monthly_expenses!) return `That's more than the ${money(m.monthly_expenses)} a month you spend.`;
    add(amount, from);
    counted.push(`${share || `costs ${amount < 0 ? "down" : "up"}`} ${money(Math.abs(amount))} a month${start(from)}`);
    return null;
  };

  for (const c of changes) {
    let problem: string | null = null;
    if (c.kind === "hire") {
      const each = c.monthly ?? HIRE_COST;
      add(each, c.from, c.count);
      const who = c.who.replace(/^(c[a-z]o|vp|sdr|pm)\b/, (short) => short.toUpperCase()) || (c.count === 1 ? "hire" : "hires");
      counted.push(`${c.count} ${who}${c.monthly === null || !c.each ? "" : ` at ${money(each)} a month${c.count > 1 ? " each" : ""}`}${start(c.from)}`);
      const note = c.monthly === null ? `a hire costs ${money(each)} a month` : `${money(each)} a month is for each of them`;
      if ((c.monthly === null || !c.each) && !assumed.includes(note)) assumed.unshift(note);
    } else if (c.kind === "monthly") {
      problem = costs(c.amount, c.from);
      if (c.note && !assumed.includes(c.note)) assumed.push(c.note);
    }
    else if (c.kind === "share") {
      if (c.of === "burn" && now.burn <= 0) return "You aren't burning cash now, so there's no burn to change.";
      problem = costs((c.percent / 100) * (c.of === "burn" ? now.burn : m.monthly_expenses!), c.from, `${c.of} ${c.percent < 0 ? "down" : "up"} ${Math.abs(c.percent)}%, which is`);
    } else if (c.kind === "once") {
      plan.one_off = { amount: c.amount, month: at(c.from) };
      counted.push(`${money(c.amount)} spent once${start(c.from, "in")}`);
    } else if (c.kind === "growth") {
      if (!now.mrr) return m.mrr === 0 ? "There's no revenue yet to grow." : "Your revenue isn't known here, so growth can't be counted.";
      plan.growth_pct = c.percent;
      counted.push(`${money(now.mrr, m.currency)} MRR ${c.percent < 0 ? "shrinking" : "growing"} ${Math.abs(c.percent)}% a month`);
    } else if (c.kind === "raise") {
      const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z]/g, "") === b.toLowerCase().replace(/[^a-z]/g, "");
      if (c.amount === null && c.round && raise?.round.value && !same(c.round, raise.round.value)) return `The round on the Investors page is ${raise.round.value}. Say the amount, like “raise $2M”.`;
      // "Our round" is the one in the plan, or else the target on the Investors page.
      const ours = c.amount === null && saved ? raiseAhead(saved, today) : null;
      const amount = c.amount ?? ours?.amount ?? (raise && roundTarget(raise));
      if (!amount) return "The Investors page has no target yet. Say the amount, like “raise $2M”.";
      const from = c.from ?? (ours ? monthsAhead(ours.month, today) : null);
      plan.raise = { amount, month: at(from) };
      if (from === null) assumed.push("the money is there now");
      counted.push(`${c.amount === null ? "your" : "a"} ${money(amount)} ${c.amount === null && !ours ? "target" : "raise"}${from === null ? "" : ` arriving${start(from, "in")}`}`);
    }
    if (problem) return problem;
  }

  const lasts = (p: Plan) => {
    const f = forecast(now, p, today);
    return { f, text: f.months !== null ? monthsText(round1(f.months)) : f.profitableFrom === null ? "more than 10 years" : "it doesn't run out" };
  };
  const [then, base] = [lasts(plan), lasts(EMPTY_PLAN)];
  const first = then.f.months !== null ? `${then.text}. ${untilText(then.f, today)}, against ${base.text} on today's path.` : `${untilText(then.f, today)}. On today's path: ${base.text}.`;
  const late = plan.raise && !usesPlan && raiseTooLate(now, plan, today) ? " Cash runs out before the raise arrives." : "";
  const what = `Counts ${sentence(counted)}.${late}${assumed.length ? ` Assumes ${sentence(assumed)}.` : ""}`;
  if (usesPlan) return `${first} ${what}`;
  if (!saved) return `${first} ${what} Your saved plan didn't load, so it isn't counted.`;
  if (!planned) return `${first} ${what}`;

  // The plan too, where a hire that is in both counts once, as when hires tried on Home are carried over.
  const left = [...saved.hires];
  const extra = plan.hires.filter((h) => {
    const at = left.findIndex((o) => o.start === h.start && o.monthly === h.monthly);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
  const both = lasts({ hires: [...saved.hires, ...extra], growth_pct: plan.growth_pct ?? saved.growth_pct, one_off: plan.one_off ?? saved.one_off, raise: plan.raise ?? saved.raise });
  const alone = lasts(saved);
  if (both.text === alone.text && both.text === then.text) return `${first} ${what} Your saved plan comes to the same.`;
  return `${first} ${what} It leaves out your saved plan (${planned}). With both: ${both.text}.`;
}
