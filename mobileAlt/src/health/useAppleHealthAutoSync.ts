// Keep Apple Health data fresh without the user thinking about it: once
// connected (a first sync has happened), sync when the app comes to the
// foreground if the last sync is more than 15 minutes old, then refresh Fuel's
// targets so watch-measured calories show up in today's burn line. Failures are
// silent — the watch page shows when it last worked.

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AppState, Platform } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { healthKit, syncAppleHealth, lastAppleSync } from './appleHealth';
import { syncHealthWrites } from './appleHealthWrite';

const EVERY_MS = 15 * 60_000;

export function useAppleHealthAutoSync() {
  const { user, getFeatures } = useAuth();
  const running = useRef(false);
  const qc = useQueryClient();
  useEffect(() => {
    if (Platform.OS !== 'ios' || !user || !getFeatures().wearables || !healthKit()) return;
    const maybeSync = async () => {
      if (running.current) return;
      const last = await lastAppleSync();
      if (!last || Date.now() - last < EVERY_MS) return; // never connected, or fresh enough
      running.current = true;
      try {
        await syncAppleHealth();
        // Today's burn now includes watch workouts and extra activity (server: services/wearables/dayBurn.ts).
        void qc.invalidateQueries({ queryKey: ['v2', 'meals', 'targets'] });
      } catch { /* try again next foreground */ }
      running.current = false;
    };
    // Workouts logged in Axiom go the other way, if they turned that on: when the app opens, and after each log.
    const write = () => { void syncHealthWrites(user.id).catch(() => { /* next time */ }); };
    void maybeSync(); write();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') { void maybeSync(); write(); } });
    const unlog = qc.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'invalidate' && e.query.queryKey[0] === 'v2' && e.query.queryKey[1] === 'workouts') write();
    });
    return () => { sub.remove(); unlog(); };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
}
