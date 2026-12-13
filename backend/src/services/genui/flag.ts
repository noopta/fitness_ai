import { userFlag } from '../userFlag.js';
import { genuiAvailableFor } from '../featureFlags.js';

export const genuiOn = userFlag(genuiAvailableFor);

/**
 * Pure GenUI mode (dev/experiment flag): suppresses all native preset tool cards
 * and instructs Anakin to compose every rich response using `render_ui` (A2UI 1.0).
 */
export function genuiPureEnabled(): boolean {
  return process.env.GENUI_PURE === '1';
}
