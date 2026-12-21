import type { WorkspacePanel } from "../../lib/api";

export interface PanelProps {
  panel: WorkspacePanel;
  setConfig: (patch: Record<string, unknown>) => void;
}
