import { AiAccess, AiLoading, ModelPicker, useAi } from "../components/AiModels";
import { Card, CardTitle, PageHeader } from "../components/ui";
import { TokenUsage } from "../workspace/panels/RolePanels";
import SubTabs from "../components/SubTabs";
import { AI } from "../lib/nav";

/** Which AI does the work, with whose keys, and how much of the month's tokens is left. */
export default function Models() {
  const { state, error, load, change } = useAi();
  return (
    <div className="pb-16">
      <PageHeader title="AI" beside={<SubTabs of={AI} />} />
      <div className="mx-8 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        {!state ? (
          <AiLoading error={error} retry={load} />
        ) : (
          <>
            <div className="grid gap-4">
              <Card className="p-6">
                <CardTitle>Who does what</CardTitle>
                <p className="mb-4 mt-0.5 text-xs text-subtle">Pick a model for each job. They can come from different companies.</p>
                <ModelPicker state={state} change={change} />
              </Card>
              <Card className="p-6">
                <CardTitle>Your AI companies</CardTitle>
                <p className="mb-4 mt-0.5 text-xs text-subtle">Sign in, or paste a key. Each company counts or bills what you use. Text from your mail and accounts goes to the companies whose models you pick.</p>
                <AiAccess state={state} change={change} />
              </Card>
            </div>
            <Card className="py-6">
              <div className="mb-3 px-6">
                <CardTitle>Tokens this month</CardTitle>
              </div>
              <TokenUsage state={state} change={change} />
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
