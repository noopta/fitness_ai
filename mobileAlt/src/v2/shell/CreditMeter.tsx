// Credit balance pill for the shell header (Home + every page). Free users
// with credits on only — Pro and flag-off render nothing. Tap → Pro paywall.

import React from 'react';
import { Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { Pressable } from '../primitives/Pressable';
import { v2, T } from '../theme';
import { useCredits } from '../credits';

export function CreditMeter({ dark }: { dark?: boolean }) {
  const s = useCredits();
  const router = useRouter();
  if (!s?.enabled || s.balance === null) return null;
  const low = s.balance < 4;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/(v2)/paywall', params: { gate: '1', credits: '1' } } as any)}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={`${s.balance} credits left. Unlimited coaching with Pro.`}
      style={[styles.pill, { borderColor: dark ? v2.color.darkHairline : v2.color.hairline }]}
    >
      <Text style={[T.captionStrong, T.num, { color: low ? v2.color.crimson : dark ? v2.color.darkMuted : v2.color.muted }]}>
        {s.balance} credit{s.balance === 1 ? '' : 's'}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: { paddingHorizontal: 10, height: 26, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
});
