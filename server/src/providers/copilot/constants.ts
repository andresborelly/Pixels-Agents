/**
 * GitHub Copilot-specific constants.
 * Kept separate from `server/src/constants.ts` so a future non-Copilot build
 * doesn't depend on Copilot unless Copilot is the active provider.
 */

/** Root directory for RH multi-agent system data */
export const RH_ROOT_DIR = '.pixel-agents/rh';

/** Inbox folder (monitored for new HV documents) */
export const RH_INBOX_DIR = 'inbox';

/** Results folder (analysis output) */
export const RH_RESULTS_DIR = 'results';

/** Chat Participant names for the RH multi-agent system */
export const COPILOT_AGENTS = {
  LIA: { id: 'LIA', name: 'LIA', displayName: 'LIA (HR Orchestrator)' },
  LIA_HV: { id: 'LIA-HV', name: 'LIA-HV', displayName: 'LIA Análisis HV' },
  LIA_DISC: { id: 'LIA-DISC', name: 'LIA-DISC', displayName: 'LIA Disciplinario' },
  SOPORTE_TI: { id: 'SOPORTE-TI', name: 'SOPORTE-TI', displayName: 'Soporte TI Rsales' },
  LOGIX: { id: 'LOGIX', name: 'LOGIX', displayName: 'LOGIX Auditoría Logística' },
  CORA: { id: 'CORA', name: 'CORA', displayName: 'CORA Cartera Asistida' },
} as const;
