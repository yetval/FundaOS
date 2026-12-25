import { AiAccess, ModelPicker, TIERS, useAi } from "../components/AiModels";
import { Columns, Page } from "../components/page";
import { Skeleton } from "../components/rows";
import SubTabs from "../components/SubTabs";
import { Card, ErrorNote } from "../components/ui";
import { AI } from "../lib/nav";
import { TokenUsage } from "../workspace/panels/RolePanels";

/** Which AI does the work, with whose keys, and how much of the month's tokens is left. */
export default function Models() {
  const { state, error, load, change } = useAi();
  const on = state?.providers.some((p) => p.key);
  const bar = { title: "AI models", left: <SubTabs of={AI} />, status: state && !on && "Off" };
  if (!state)
    return (
      <Page {...bar}>
        <Columns side={<Card title="What it does">{!error && <Skeleton row="line" label="Loading" />}</Card>}>
          <Card title="Your AI companies">{error ? <ErrorNote error={error} action={{ label: "Try again", run: load }} /> : <Skeleton row="entity" count={5} mark label="Loading the AI companies" />}</Card>
        </Columns>
      </Page>
    );
  const companies = (
    <Card title={on ? "Your AI companies" : "Turn on AI"}>
      <p className="mb-1.5 text-sm text-muted">{on ? "They bill you or count it toward your plan." : "Sign in to a company or paste its key. It bills you, or counts it toward your plan."}</p>
      <AiAccess state={state} change={change} />
    </Card>
  );
  if (!on)
    return (
      <Page {...bar}>
        <Columns
          side={
            <Card title="What it does">
              <ul className="grid gap-3">
                {TIERS.map((t) => (
                  <li key={t.id} className="text-sm">
                    <span className="font-medium text-fg">{t.name}</span>
                    <span className="block text-xs text-subtle">{t.job}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-5 text-xs text-subtle">The companies you pick get text from your mail and accounts. Until then, mail is sorted and replies are written with simple rules.</p>
            </Card>
          }
        >
          {companies}
        </Columns>
      </Page>
    );
  return (
    <Page {...bar}>
      <Columns
        side={
          <Card title="Tokens this month">
            <div className="-mx-6">
              <TokenUsage state={state} change={change} />
            </div>
          </Card>
        }
        extraUnder="main"
        extra={companies}
      >
        <Card title="Who does what" note="They get text from your mail and accounts.">
          <ModelPicker state={state} change={change} />
        </Card>
      </Columns>
    </Page>
  );
}
