// "Out of credits" sheet: any 402 { code: 'out_of_credits' } (chat, photo,
// form check, diagnostic, program rebuild) raises it via lib/creditEvents.
// One action: the existing paywall, framed as unlimited coaching. Overlay,
// not a Modal (v2 sheet pattern); no inputs, so no keyboard handling.

import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from '../primitives/Pressable';
import { TextAction } from '../primitives/TextAction';
import { v2, T } from '../theme';
import { onOutOfCredits, type OutOfCreditsBody } from '../../lib/creditEvents';
import { resetsLabel } from '../credits';
import { trackScreen } from '../../lib/analytics';

export function OutOfCreditsSheet() {
  const [body, setBody] = useState<OutOfCreditsBody | null>(null);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  useEffect(() => onOutOfCredits((b) => { setBody(b); trackScreen('v2.credits.out'); }), []);
  if (!body) return null;
  const resets = resetsLabel(body.resetsAt);
  const close = () => setBody(null);
  const upgrade = () => { close(); router.push({ pathname: '/(v2)/paywall', params: { gate: '1', credits: '1' } } as any); };
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: v2.color.scrim }]} onPress={close} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}>
        <Text style={T.headlineSm}>Unlimited coaching with Pro</Text>
        <Text style={[T.body, { marginTop: 12 }]}>
          That takes {body.cost} credit{body.cost === 1 ? '' : 's'} and you have {body.balance} left.
          {resets ? ` Your free credits refill on ${resets}.` : ''}
        </Text>
        <Text style={[T.caption, { marginTop: 8 }]}>Logging food and workouts by hand, barcode scans and your charts stay free.</Text>
        <TextAction solid onPress={upgrade} style={{ marginTop: 24 }}>See Pro</TextAction>
        <TextAction muted arrow={false} size={15} onPress={close} style={{ marginTop: 16, alignSelf: 'center' }}>Not now</TextAction>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: v2.color.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: v2.space.gutter, paddingTop: 24 },
});
