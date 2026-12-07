// Starts the companion engine's phone-side signals for a signed-in user the
// engine is on for. Nothing runs for anyone else, and nothing here ever shows
// a permission prompt: switches and prompts live on the Preferences page
// (CompanionRows), where the reason is on screen.

import { useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { startCompanionSignals } from './signals';

export function useCompanionSignals() {
  const { user, getFeatures } = useAuth();
  const on = !!user && getFeatures().companion;
  useEffect(() => {
    if (!on) return;
    return startCompanionSignals();
  }, [on, user?.id]);
}
