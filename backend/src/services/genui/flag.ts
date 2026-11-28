import { userFlag } from '../userFlag.js';
import { genuiAvailableFor } from '../featureFlags.js';

export const genuiOn = userFlag(genuiAvailableFor);
