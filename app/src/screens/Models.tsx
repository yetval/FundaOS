import { AiAccess, AiLoading, ModelPicker, useAi } from "../components/AiModels";
import { Card, PageHeader } from "../components/ui";
import { TokenUsage } from "../workspace/panels/RolePanels";

/** Which AI does the work, with whose keys, and how much of the month's tokens is left. */
export default function Models() {
  const { state, error, change } = useAi();
  return (
    <div className="pb-16">
      <PageHeader title="AI models" />
      <div className="mx-8 grid max-w-5xl items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        {!state ? (
          <AiLoading error={error} />
        ) : (
          <>
            <div className="grid gap-4">
              <Card className="p-5">
                <h2 className="text-sm font-semibold text-fg">Who does what</h2>
                <p className="mb-4 mt-0.5 text-xs text-subtle">Pick a model for each job. They can come from different companies.</p>
                <ModelPicker state={state} change={change} />
              </Card>
              <Card className="p-5">
                <h2 className="text-sm font-semibold text-fg">Your AI companies</h2>
                <p className="mb-4 mt-0.5 text-xs text-subtle">Sign in, or paste a key. Each company counts or bills what you use. Text from your mail and accounts goes to the companies whose models you pick.</p>
                <AiAccess state={state} change={change} />
              </Card>
            </div>
            <Card className="py-5">
              <h2 className="mb-3 px-5 text-sm font-semibold text-fg">Tokens this month</h2>
              <TokenUsage state={state} change={change} />
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
