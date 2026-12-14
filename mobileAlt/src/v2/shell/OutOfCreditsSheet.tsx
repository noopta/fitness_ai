// "Out of credits" sheet: any 402 { code: 'out_of_credits' } (chat, photo,
// form check, diagnostic, program rebuild) raises it via lib/creditEvents.
// Two ways out: Pro (the existing paywall, framed as unlimited coaching) or a
// one-time credit pack (iOS, when the store returns a price), and on the US
// App Store also the same pack by card / Apple Pay through Stripe. Overlay, not a
// Modal (v2 sheet pattern); no inputs, so no keyboard handling.

import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from '../primitives/Pressable';
import { TextAction } from '../primitives/TextAction';
import { v2, T } from '../theme';
import { onOutOfCredits, type OutOfCreditsBody } from '../../lib/creditEvents';
import { resetsLabel, refreshCredits, useCredits } from '../credits';
import { fetchCreditPackPrice, buyCreditPack, settlePendingCreditPacks, isUSAppStore } from '../../lib/iap';
import { buyCreditsWithCard } from '../../lib/cardCredits';
import { emitCreditsChanged } from '../../lib/creditEvents';
import { posthog } from '../../lib/analytics';
import { trackScreen } from '../../lib/analytics';

export function OutOfCreditsSheet() {
  const [body, setBody] = useState<OutOfCreditsBody | null>(null);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [packPrice, setPackPrice] = useState<string | null>(null);
  const [buying, setBuying] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const credits = useCredits();
  const [usStore, setUsStore] = useState(false);
  const [cardBusy, setCardBusy] = useState(false);
  useEffect(() => { void isUSAppStore().then(setUsStore); }, []);
  const cardPrice = credits?.cardPack && usStore ? (credits.cardPackPrice ?? null) : null;
  useEffect(() => onOutOfCredits((b) => { setBody(b); setPackError(null); trackScreen('v2.credits.out'); }), []);
  // A pack paid for but never granted (app killed mid-purchase) is granted on the next launch.
  useEffect(() => { settlePendingCreditPacks().then((n) => { if (n > 0) { emitCreditsChanged(); refreshCredits(); } }); }, []);
  useEffect(() => { if (body && !packPrice) fetchCreditPackPrice().then(setPackPrice); }, [body, packPrice]);
  if (!body) return null;
  const resets = resetsLabel(body.resetsAt);
  const close = () => setBody(null);
  const upgrade = () => { close(); router.push({ pathname: '/(v2)/paywall', params: { gate: '1', credits: '1' } } as any); };
  const buyPack = async () => {
    if (buying) return;
    setBuying(true); setPackError(null);
    posthog.capture('credit_pack_tapped', { cost: body.cost, balance: body.balance });
    try {
      await buyCreditPack();
      emitCreditsChanged(); await refreshCredits();
      close();
    } catch (err: any) {
      // A cancelled purchase isn't an error worth showing.
      const msg = String(err?.code ?? err?.message ?? '');
      if (!/cancel/i.test(msg)) setPackError('That didn’t go through. You weren’t charged twice; try again in a moment.');
    } finally {
      setBuying(false);
    }
  };
  const buyWithCard = async () => {
    if (cardBusy) return;
    setCardBusy(true); setPackError(null);
    posthog.capture('credit_pack_card_tapped', { cost: body.cost, balance: body.balance });
    try {
      const r = await buyCreditsWithCard();
      emitCreditsChanged(); await refreshCredits();
      if (r === 'granted') close();
      else if (r === 'pending') setPackError('Payment received. Your credits will show up in a moment.');
    } catch (err: any) {
      setPackError(err?.message ? String(err.message) : 'That didn’t go through. Try again in a moment.');
    } finally {
      setCardBusy(false);
    }
  };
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
        {packPrice ? (
          <TextAction arrow={false} size={15} onPress={buyPack} style={{ marginTop: 16, alignSelf: 'center' }}>
            {buying ? 'Buying…' : `Or buy 100 credits · ${packPrice}`}
          </TextAction>
        ) : null}
        {cardPrice ? (
          <TextAction arrow={false} size={15} onPress={buyWithCard} style={{ marginTop: 16, alignSelf: 'center' }}>
            {cardBusy ? 'Opening checkout…' : `Buy 100 credits by card or Apple Pay · ${cardPrice}`}
          </TextAction>
        ) : null}
        {packError ? <Text style={[T.caption, { marginTop: 8, textAlign: 'center' }]}>{packError}</Text> : null}
        {packPrice || cardPrice ? <Text style={[T.caption, { marginTop: 6, textAlign: 'center' }]}>Bought credits never expire.</Text> : null}
        <TextAction muted arrow={false} size={15} onPress={close} style={{ marginTop: 16, alignSelf: 'center' }}>Not now</TextAction>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: v2.color.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: v2.space.gutter, paddingTop: 24 },
});
