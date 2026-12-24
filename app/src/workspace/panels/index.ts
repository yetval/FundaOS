import type { ComponentType } from "react";
import { BriefPanel } from "./BriefPanel";
import { AskPanel, GithubPanel, InboxPanel, InvestorsPanel, MeetingsPanel, MetricsPanel, RunwayPanel, SystemsPanel } from "./DataPanels";
import { LinksPanel } from "./LinksPanel";
import { NotesPanel } from "./NotesPanel";
import { NumbersPanel } from "./NumbersPanel";
import { AiUsagePanel, IssuesPanel, LeadsPanel, RaisePanel } from "./RolePanels";
import { TerminalPanel } from "./TerminalPanel";
import { TodoPanel } from "./TodoPanel";
import type { PanelProps } from "./types";

/** What is in each kind of card. */
export const COMPONENTS: Record<string, ComponentType<PanelProps>> = {
  brief: BriefPanel,
  metrics: MetricsPanel,
  runway: RunwayPanel,
  inbox: InboxPanel,
  meetings: MeetingsPanel,
  systems: SystemsPanel,
  github: GithubPanel,
  investors: InvestorsPanel,
  ask: AskPanel,
  raise: RaisePanel,
  leads: LeadsPanel,
  issues: IssuesPanel,
  ai_usage: AiUsagePanel,
  todo: TodoPanel,
  numbers: NumbersPanel,
  notes: NotesPanel,
  links: LinksPanel,
  terminal: TerminalPanel,
};
