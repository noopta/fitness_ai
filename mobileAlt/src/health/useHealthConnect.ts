// Whether to offer Apple Health on a screen that would use it: this build has
// it, the feature is on, and they haven't connected (or disconnected on purpose).

import { Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { healthKit } from './appleHealth';

export function useHealthConnect() {
  const router = useRouter();
  const { user, getFeatures } = useAuth();
  const available = !!user && !!getFeatures().wearables;
  const askable = available && Platform.OS === 'ios' && !!healthKit();
  const status = useQuery({ queryKey: ['v2', 'wearables', 'status'], queryFn: () => apiFetch('/wearables/status') as Promise<any>, enabled: askable, staleTime: 60_000 });
  const apple = (status.data?.connections ?? []).find((c: any) => c.provider === 'apple_health');
  const offer = askable && !!status.data && (!apple || apple.status === 'pending');
  return { available, offer, open: () => router.push({ pathname: '/(v2)/p/[key]', params: { key: 'watch' } } as any) };
}
