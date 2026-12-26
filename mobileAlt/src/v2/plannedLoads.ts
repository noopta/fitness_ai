// The weight each planned lift would start at — the same number the session
// opens with (the program's target, else the last top set) — so a workout can
// be read before it's begun. One request for the whole list.

import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { defaultRules, loadKind, loadLabel, workingLoad } from '@axiom/agent-ui-core';
import { workoutsApi } from '../lib/api';
import { useUnits } from '../context/UnitsContext';
import { qk } from './data';

const norm = (n: string) => n.trim().toLowerCase();

export function usePlannedLoads(names: string[]) {
  const { fromKg, unit } = useUnits();
  const list = [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 40);
  const id = list.map(norm).join('|');
  // Under 'workouts' so a logged session refreshes the numbers.
  const q = useQuery({ queryKey: [...qk.workouts, 'last', id], queryFn: () => workoutsApi.lastForExercises(list), enabled: list.length > 0, staleTime: 60_000 });
  const step = defaultRules(unit === 'kg' ? 'kg' : 'lbs').step;
  const byName = useMemo(() => new Map((q.data?.results ?? []).map((r) => [norm(r.name), r])), [q.data]);
  /** "185 lbs", "Bodyweight", or null: nothing logged yet, or still loading. */
  const weightOf = useCallback((name: string, targetWeightKg?: number | null): string | null => {
    const kind = loadKind(name);
    if (kind === 'bodyweight') return loadLabel(null, kind, unit);
    const load = workingLoad(byName.get(norm(name)), fromKg, step) ?? workingLoad({ target: { targetWeightKg } }, fromKg, step);
    return loadLabel(load, kind, unit);
  }, [byName, fromKg, step, unit]);
  return { weightOf, loading: q.isLoading };
}
