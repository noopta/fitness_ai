// Getting started (Home → "Get started · n of 5"). Five steps, each done from
// real data on the server, each one tap from doing it. The starter credits sit
// on top so a new user knows what's free and what the credits are for.

import React from 'react';
import { View, Text, Alert, Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { PushedPage } from '../../shell/Page';
import { Row, Eyebrow } from '../../primitives/Row';
import { TextAction } from '../../primitives/TextAction';
import { T } from '../../theme';
import { useShellOptional } from '../../shell/ShellContext';
import { useCredits } from '../../credits';
import { useGettingStarted, useGettingStartedHidden, gettingStartedKey, type GettingStartedStep } from '../../gettingStarted';
import { enablePushNotifications } from '../../../lib/usePushNotifications';
import { haptics } from '../../haptics';
import { useHealthConnect } from '../../../health/useHealthConnect';

export function GettingStartedPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const shell = useShellOptional();
  const gs = useGettingStarted();
  const credits = useCredits();
  const health = useHealthConnect();
  const [, hide] = useGettingStartedHidden();

  const ask = (m: string) => {
    try { if (router.canDismiss()) router.dismissAll(); } catch { /* not in a stack */ }
    shell?.ask(m);
  };
  const refresh = () => qc.invalidateQueries({ queryKey: gettingStartedKey });

  const run = async (s: GettingStartedStep) => {
    haptics.select();
    switch (s.key) {
      case 'plan':
        Alert.alert('Set up your training', 'I can build a plan around you, or you can train freestyle and I learn from what you log.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Freestyle', onPress: () => router.push({ pathname: '/(v2)/p/[key]', params: { key: 'freestyle' } } as any) },
          { text: 'Build my plan', onPress: () => ask('Build me a training plan') },
        ]);
        return;
      case 'meal':
        router.push({ pathname: '/(v2)/capture', params: { mode: 'photo' } } as any);
        return;
      case 'workout':
        router.push('/(v2)/log' as any);
        return;
      case 'coach':
        // Open the composer empty; they type whatever they want to ask.
        try { if (router.canDismiss()) router.dismissAll(); } catch { /* not in a stack */ }
        shell?.prefill('');
        return;
      case 'notify': {
        const ok = await enablePushNotifications().catch(() => false);
        await refresh();
        if (!ok) {
          Alert.alert('Notifications are off', 'Turn them on for Axiom in Settings.', [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Settings', onPress: () => void Linking.openSettings() },
          ]);
        }
        return;
      }
    }
  };

  const d = gs.data;
  const free = credits?.enabled && credits.balance !== null ? credits : null;
  return (
    <PushedPage back="Home" title="Get started" meta={d ? `${d.done} of ${d.of}` : null}
      lead="Five things that make Axiom work for you. Each takes a minute."
      loading={gs.isLoading} error={gs.isError ? 'Couldn’t load your checklist.' : null} onRetry={() => void gs.refetch()}
      refreshing={gs.isRefetching} onRefresh={() => void refresh()}>
      {free ? (
        <View style={{ marginBottom: 28 }}>
          <Eyebrow>Your credits</Eyebrow>
          <Text style={[T.headlineSm, { marginTop: 6 }]}>{free.balance} credits to start</Text>
          <Text style={[T.caption, { marginTop: 6 }]}>
            Credits cover AI: a coach reply is {free.prices.coach_chat}, a meal photo {free.prices.food_photo}. Logging workouts and food by hand, barcodes and charts are always free.
          </Text>
        </View>
      ) : null}
      <Eyebrow>Steps</Eyebrow>
      <View style={{ marginTop: 8 }}>
        {(d?.steps ?? []).map((s, i, all) => (
          <Row key={s.key} name={s.done ? `✓  ${s.title}` : s.title} sub={s.sub} muted={s.done}
            onPress={s.done ? undefined : () => void run(s)} value={s.done ? 'Done' : undefined}
            last={i === all.length - 1} testID={`gs-${s.key}`} />
        ))}
      </View>
      {health.offer ? (
        <View style={{ marginTop: 28 }}>
          <Eyebrow>If you wear a watch</Eyebrow>
          <View style={{ marginTop: 8 }}><Row name="Connect Apple Health" sub="Sleep, heart rate and workouts" onPress={health.open} last testID="gs-health" /></View>
        </View>
      ) : null}
      {d ? (
        <TextAction arrow={false} size={15} style={{ marginTop: 28, alignSelf: 'center' }}
          onPress={() => { hide(); if (router.canGoBack()) router.back(); else router.replace('/(v2)' as any); }}>
          Hide this list
        </TextAction>
      ) : null}
    </PushedPage>
  );
}

