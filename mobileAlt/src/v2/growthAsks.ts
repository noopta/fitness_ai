// Two one-tap asks that feed growth (Dec 2026 ASO + AEO plan):
//
// 1. Rating ask, right after someone shares a progress moment (a PR, a streak):
//    the happiest moment in the app. Opens the App Store's "Write a review" page.
//    Apple's in-app SKStoreReviewController prompt needs a native module the
//    current build doesn't ship, so this uses a deep link (works as an OTA).
//    At most once per 90 days, at most 3 times ever, never again after "Rate".
//
// 2. "How did you hear about Axiom?", once, for a brand-new account. One tap,
//    skippable, sent to PostHog as an event and a person property, so installs
//    that start in ChatGPT, Instagram or a friend's share can be attributed.
import { Alert, ActionSheetIOS, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { posthog } from '../lib/analytics';

export const APP_STORE_ID = '6761032954';
export const REVIEW_URL = `itms-apps://apps.apple.com/app/id${APP_STORE_ID}?action=write-review`;
const RATE_KEY = 'axiom.growth.rateAsk.v1';
const SOURCE_KEY = 'axiom.growth.sourceAsked.v1';
const DAY = 86_400_000;

export type RateState = { asks: number; lastAt: number; rated: boolean };

/** Pure rule, unit-tested: may we ask for a rating now? */
export function shouldAskRating(s: RateState | null, now: number): boolean {
  if (!s) return true;
  if (s.rated || s.asks >= 3) return false;
  return now - s.lastAt >= 90 * DAY;
}

async function readRate(): Promise<RateState | null> {
  try { const v = await AsyncStorage.getItem(RATE_KEY); return v ? (JSON.parse(v) as RateState) : null; } catch { return null; }
}

/** Call after a successful share of a progress moment. iOS only. */
export async function maybeAskForRating(trigger: string): Promise<void> {
  if (Platform.OS !== 'ios') return;
  const s = await readRate();
  const now = Date.now();
  if (!shouldAskRating(s, now)) return;
  const next: RateState = { asks: (s?.asks ?? 0) + 1, lastAt: now, rated: false };
  await AsyncStorage.setItem(RATE_KEY, JSON.stringify(next)).catch(() => {});
  posthog.capture('rating_ask_shown', { trigger, ask: next.asks });
  Alert.alert('Enjoying Axiom?', 'A quick rating on the App Store helps other lifters find it.', [
    { text: 'Not now', style: 'cancel', onPress: () => posthog.capture('rating_ask_dismissed', { trigger }) },
    {
      text: 'Rate Axiom',
      onPress: () => {
        posthog.capture('rating_ask_accepted', { trigger });
        void AsyncStorage.setItem(RATE_KEY, JSON.stringify({ ...next, rated: true })).catch(() => {});
        void Linking.openURL(REVIEW_URL).catch(() => {});
      },
    },
  ]);
}

export const SOURCES = ['App Store search', 'Instagram', 'TikTok', 'YouTube', 'A friend', 'ChatGPT or another AI', 'Google', 'Reddit', 'Other'] as const;
export type Source = (typeof SOURCES)[number];

/** Pure rule, unit-tested: is this account new enough to ask? (created in the last 30 minutes) */
export function isNewAccount(createdAt: string | number | Date | null | undefined, now: number): boolean {
  if (createdAt == null) return false;
  const t = new Date(createdAt).getTime();
  return Number.isFinite(t) && now - t >= 0 && now - t < 30 * 60_000;
}

/** Ask once per device, only for a brand-new account. Never blocks onboarding: it shows after a short delay and can be dismissed. */
export async function maybeAskSource(createdAt: string | number | Date | null | undefined): Promise<void> {
  if (!isNewAccount(createdAt, Date.now())) return;
  if (await AsyncStorage.getItem(SOURCE_KEY).catch(() => '1')) return;
  await AsyncStorage.setItem(SOURCE_KEY, '1').catch(() => {});
  const record = (source: Source | 'skipped') => {
    posthog.capture('acquisition_source', { source });
    if (source !== 'skipped') posthog.capture('$set', { $set_once: { acquisition_source: source } });
  };
  setTimeout(() => {
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { title: 'How did you hear about Axiom?', options: [...SOURCES, 'Skip'], cancelButtonIndex: SOURCES.length },
        (i) => record(i < SOURCES.length ? SOURCES[i] : 'skipped'),
      );
    } else {
      Alert.alert('How did you hear about Axiom?', undefined, [
        ...(['Instagram', 'A friend', 'Google'] as const).map((s) => ({ text: s, onPress: () => record(s) })),
        { text: 'Skip', style: 'cancel' as const, onPress: () => record('skipped') },
      ]);
    }
  }, 1500);
}
