import type { WorkspacePanel } from "../../lib/api";

export interface PanelProps {
  panel: WorkspacePanel;
  setConfig: (patch: Record<string, unknown>) => void;
  /** Shows "Removed. Undo" for a few seconds. `putBack` gets the panel's config as it is by then. */
  offerUndo: (label: string, putBack: (config: Record<string, unknown>) => Record<string, unknown>) => void;
}
