/**
 * Provider registry: re-exports all bundled providers.
 *
 * The adapter (VS Code extension, standalone CLI, etc.) imports from here rather
 * than reaching into each provider directory directly.
 */

export { copilotProvider } from './copilot/copilotProvider.js';
export type { M365ClientConfig } from './m365/index.js';
export { M365Client } from './m365/index.js';
