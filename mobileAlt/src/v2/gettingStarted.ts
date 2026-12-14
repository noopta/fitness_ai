// Getting started — the first-weeks checklist (GET /getting-started).
// The server decides what's done from real data; the phone only remembers
// "hide this list". Keyed under 'brief' so every log (afterMeal/afterWorkout
// invalidate the brief) re-reads it.

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';

export type StepKey = 'plan' | 'meal' | 'workout' | 'coach' | 'notify';
export interface GettingStartedStep { key: StepKey; title: string; sub: string; done: boolean }
export interface GettingStartedData { show: boolean; done: number; of: number; steps: GettingStartedStep[] }

export const gettingStartedKey = ['v2', 'brief', 'gettingStarted'] as const;
const hiddenKey = (userId: string) => `gettingStarted.hidden.v1:${userId}`;

export function useGettingStarted() {
  const { user } = useAuth();
  return useQuery({
    queryKey: gettingStartedKey,
    queryFn: () => apiFetch('/getting-started') as Promise<GettingStartedData>,
    enabled: !!user,
    staleTime: 30_000,
    retry: false,
  });
}

// Hidden state is shared across every mounted hook (Home + the page), so
// "Hide this list" removes the Home row immediately.
const hiddenByUser = new Map<string, boolean>();
const listeners = new Set<() => void>();

/** Whether this user hid the list on this phone; null while reading. */
export function useGettingStartedHidden(): [boolean | null, () => void] {
  const { user } = useAuth();
  const id = user?.id ?? '';
  const [, bump] = useState(0);
  useEffect(() => {
    const on = () => bump((n) => n + 1);
    listeners.add(on);
    return () => { listeners.delete(on); };
  }, []);
  useEffect(() => {
    if (!id || hiddenByUser.has(id)) return;
    AsyncStorage.getItem(hiddenKey(id))
      .then((v) => { hiddenByUser.set(id, v === '1'); })
      .catch(() => { hiddenByUser.set(id, false); })
      .finally(() => listeners.forEach((f) => f()));
  }, [id]);
  const hide = () => {
    if (!id) return;
    hiddenByUser.set(id, true);
    listeners.forEach((f) => f());
    void AsyncStorage.setItem(hiddenKey(id), '1').catch(() => {});
  };
  return [id && hiddenByUser.has(id) ? hiddenByUser.get(id)! : null, hide];
}
