// You → Watch & health data. Connect Apple Health (when this build has it),
// see today's recovery and where it comes from, sync, disconnect. Testers also
// get the simulator, which works without a watch or the native build.

import React from 'react';
import { View, Text, Alert, Platform, Linking } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { PushedPage } from '../../shell/Page';
import { Row } from '../../primitives/Row';
import { Sheet } from '../../primitives/Sheet';
import { TextAction } from '../../primitives/TextAction';
import { HEALTH_CONSENT_VERSION, healthGapNotice } from '@axiom/agent-ui-core';
import { track } from '../../track';
import { T } from '../../theme';
import { apiFetch } from '../../../lib/api';
import { useAuth } from '../../../context/AuthContext';
import { canWriteHealth, healthWritesOn, requestHealthWrites, turnOnHealthWrites, turnOffHealthWrites, WRITE_TYPES } from '../../../health/appleHealthWrite';
import { healthKit, connectAppleHealth, syncAppleHealth, lastAppleSync, forgetAppleSync, seedAppleHealth } from '../../../health/appleHealth';

const STATUS: Record<string, string> = {
  ready: 'Ready', normal: 'Normal', low: 'A bit low', strained: 'Strained', check_in: 'Check in on how you feel', unknown: 'Not enough data yet',
};
const SCENARIOS: [string, string][] = [
  ['normal', 'Steady block'], ['overreached', 'Overreached week'], ['illness', 'Getting ill'],
  ['poor_sleep', 'Poor sleep week'], ['deload', 'Deload'], ['travel', 'Travel'],
];
const ago = (t: number | string | null | undefined) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60_000);
  return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/** Shown before Apple's own prompt (design C1, with the list matched to READ_TYPES). Wording to be checked against Apple's rules before submission. */
const CONSENT: [string, string][] = [
  ['What’s read', 'Sleep, heart rate, HRV, breathing rate, VO2 max, workouts, steps and active energy'],
  ['What’s saved', 'The workouts you log in Axiom, with their time and estimated calories. Only if you allow it.'],
  ['Who sees it', 'Anakin runs on Claude, made by Anthropic. Health values are sent to it to write your read. Not used to train models.'],
  ['What’s never done', 'No diagnosis. No changes without your OK. Never in analytics.'],
  ['Your control', 'Disconnect any time · keep or delete what synced'],
];

export function WatchPage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.id ?? '';
  const status = useQuery({ queryKey: ['v2', 'wearables', 'status'], queryFn: () => apiFetch('/wearables/status') as Promise<any> });
  const recovery = useQuery({ queryKey: ['v2', 'wearables', 'recovery'], queryFn: () => apiFetch('/wearables/recovery') as Promise<any> });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [lastSync, setLastSync] = React.useState<number | null>(null);
  const [writing, setWriting] = React.useState(false);
  const canWrite = canWriteHealth();
  const loadLocal = React.useCallback(() => Promise.all([lastAppleSync().then(setLastSync), healthWritesOn(uid).then(setWriting)]), [uid]);
  React.useEffect(() => { void loadLocal(); }, [loadLocal]);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['v2', 'wearables'] }), loadLocal()]);

  const conn = (p: string) => (status.data?.connections ?? []).find((c: any) => c.provider === p && c.status === 'connected');
  const apple = conn('apple_health');
  const sim = conn('simulator');
  const fitbit = conn('google_health');
  const fitbitBroken = (status.data?.connections ?? []).find((c: any) => c.provider === 'google_health' && c.status === 'error');
  const hkReady = Platform.OS === 'ios' && !!healthKit();

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try { await fn(); await refresh(); } catch (e: any) { Alert.alert('That didn’t work', e?.message ?? 'Try again.'); }
    setBusy(null);
  };
  const [consenting, setConsenting] = React.useState(false);
  const allow = () => {
    setConsenting(false);
    track('health_consent', { accepted: true });
    void run('connect', async () => {
      await apiFetch('/wearables/apple/consent', { method: 'POST', body: JSON.stringify({ version: HEALTH_CONSENT_VERSION }) });
      if (!(await connectAppleHealth(canWrite ? WRITE_TYPES : []))) return;
      await syncAppleHealth(60);
      if (canWrite) await turnOnHealthWrites(uid);
    });
  };
  const notNow = () => { setConsenting(false); track('health_consent', { accepted: false }); };
  // Asking again shows Apple's prompt only for types they were never asked about.
  const syncNow = () => run('sync', async () => { await connectAppleHealth(); await syncAppleHealth(); });
  const toggleWrites = () => run('write', async () => {
    if (writing) return turnOffHealthWrites(uid);
    if (!(await requestHealthWrites(uid))) {
      Alert.alert('Health isn’t letting Axiom save workouts', 'In the Health app, open Sharing → Apps → Axiom and turn on Workouts and Active Energy under “Allow Axiom to write”. Then try again.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open Health', onPress: () => void Linking.openURL('x-apple-health://').catch(() => {}) },
      ]);
    }
  });
  const disconnect = (provider: string, label: string) => Alert.alert(`Disconnect ${label}?`, 'Keep what was already synced, or delete it from Axiom too.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Keep data', onPress: () => void run('off', async () => { await apiFetch(`/wearables/${provider}/disconnect`, { method: 'POST', body: JSON.stringify({ deleteData: false }) }); if (provider === 'apple_health') { await forgetAppleSync(); await turnOffHealthWrites(uid); } }) },
    { text: 'Delete data', style: 'destructive', onPress: () => void run('off', async () => { await apiFetch(`/wearables/${provider}/disconnect`, { method: 'POST', body: JSON.stringify({ deleteData: true }) }); if (provider === 'apple_health') { await forgetAppleSync(); await turnOffHealthWrites(uid); } }) },
  ]);
  // Google's sign-in runs in the browser; when the user comes back, reload.
  const connectFitbit = () => run('fitbit', async () => {
    const r: any = await apiFetch('/wearables/google/connect');
    if (r?.url) await WebBrowser.openBrowserAsync(r.url);
  });
  const syncFitbit = () => run('fitbitSync', () => apiFetch('/wearables/google/sync', { method: 'POST' }));
  const simulate = (scenario: string) => run(`sim:${scenario}`, () => apiFetch('/wearables/simulate', { method: 'POST', body: JSON.stringify({ scenario, days: 60 }) }));

  const gap = apple ? healthGapNotice(apple.lastError) : null;
  const r = recovery.data;
  const lead = !status.data ? null
    : !status.data.days ? 'Connect a watch and Anakin reads your sleep, heart rate and recovery against your own baselines.'
    : `${status.data.days} days of watch data, latest ${status.data.latestDay}.`;

  return (
    <PushedPage back="You" title="Watch & health data" lead={lead} loading={status.isLoading}
      error={status.error ? 'Couldn’t load your watch data.' : null} onRetry={() => void status.refetch()}>
      {r && r.status !== 'unknown' ? (
        <View style={{ marginBottom: 24 }}>
          <Text style={[T.eyebrow, { marginBottom: 8 }]}>Recovery today</Text>
          <Row name={STATUS[r.status] ?? r.status} sub={(r.reasons ?? []).join(' · ') || 'In line with your baselines'} last />
        </View>
      ) : null}

      {gap ? (
        <View style={{ marginBottom: 24 }}>
          <Row name={gap.title} sub={gap.sub} onPress={() => void Linking.openURL('x-apple-health://').catch(() => {})} last />
        </View>
      ) : null}

      <Text style={[T.eyebrow, { marginBottom: 8 }]}>Sources</Text>
      {Platform.OS === 'ios' ? (
        apple ? (<>
          <Row name="Apple Health" sub={`Synced ${ago(lastSync ?? apple.lastSyncAt)}`} value={busy === 'sync' ? 'Syncing…' : 'Sync now'} onPress={hkReady ? () => void syncNow() : undefined} />
          <Row name="Save my workouts to Health" onPress={canWrite ? () => void toggleWrites() : undefined}
            sub={canWrite ? 'What you log here, unless your watch recorded it' : 'Needs the next app update from the App Store'}
            value={!canWrite ? undefined : busy === 'write' ? '…' : writing ? 'On' : 'Off'} />
          <Row name="Disconnect Apple Health" sub="Also turn off access in the Health app → Sharing → Apps" onPress={() => disconnect('apple_health', 'Apple Health')} />
        </>) : hkReady ? (
          <Row name="Connect Apple Health" sub="Apple Watch, iPhone and apps that write to Health" value={busy === 'connect' ? 'Connecting…' : undefined} onPress={() => setConsenting(true)} />
        ) : (
          <Row name="Apple Health" sub="Needs the next app update from the App Store" />
        )
      ) : null}
      {fitbit ? (<>
        <Row name="Fitbit" sub={`Synced ${ago(fitbit.lastSyncAt)}`} value={busy === 'fitbitSync' ? 'Syncing…' : 'Sync now'} onPress={() => void syncFitbit()} />
        <Row name="Disconnect Fitbit" sub="Also remove Axiom in your Google Account → Security → Third-party access" onPress={() => disconnect('google_health', 'Fitbit')} last />
      </>) : (
        <Row name={fitbitBroken ? 'Reconnect Fitbit' : 'Connect Fitbit'} sub={fitbitBroken ? 'Google stopped accepting our access — sign in again' : 'Fitbit and Pixel Watch, through your Google account'} value={busy === 'fitbit' ? 'Opening…' : undefined} onPress={() => void connectFitbit()} last />
      )}

      {status.data?.simulator ? (<>
        <Text style={[T.eyebrow, { marginTop: 32, marginBottom: 8 }]}>Simulator · testers only</Text>
        <Text style={[T.caption, { marginBottom: 8 }]}>Fills 60 days of made-up watch data, ending today, under its own source. Pick a scenario for the last week.</Text>
        {sim ? <Row name="Remove simulated data" onPress={() => void run('off', () => apiFetch('/wearables/simulator/disconnect', { method: 'POST', body: JSON.stringify({ deleteData: true }) }))} /> : null}
        {SCENARIOS.map(([key, label]) => (
          <Row key={key} name={label} value={busy === `sim:${key}` ? 'Filling…' : undefined} onPress={() => void simulate(key)} />
        ))}
        {hkReady && __DEV__ ? <Row name="Seed Apple Health (dev)" sub="Writes 14 days of sample data into Health on this phone" onPress={() => void run('seed', async () => { await seedAppleHealth(14); await syncAppleHealth(14); })} last /> : null}
      </>) : null}

      <Sheet visible={consenting} onClose={notNow} title="Before Anakin reads your health data">
        {CONSENT.map(([head, body]) => (
          <View key={head} style={{ marginTop: 16 }}>
            <Text style={T.rowStrong}>{head}</Text>
            <Text style={[T.bodyMuted, { marginTop: 2 }]}>{body}</Text>
          </View>
        ))}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 24 }}>
          <TextAction primary onPress={allow}>Allow and connect</TextAction>
          <TextAction muted arrow={false} size={15} onPress={notNow}>Not now</TextAction>
        </View>
      </Sheet>
    </PushedPage>
  );
}
