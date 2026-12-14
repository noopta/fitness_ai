import { useEffect, useRef } from 'react';
import { Platform, AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { router } from 'expo-router';
import { authApi } from './api';
import { emitPinsChanged } from './ttEvents';
import { log } from './log';

// Configure how notifications appear when the app is in the foreground
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// Map a notification's data payload → Expo Router path.
// Two payload shapes exist: re-engagement / streak pushes carry `data.screen`,
// while social pushes (friend requests, DMs, post activity) carry `data.type`.
// Both must resolve, or tapping a social notification silently does nothing.
function resolveDeepLink(data?: Record<string, unknown>): string | null {
  if (!data) return null;

  // ── Social notifications (data.type) ───────────────────────────────────────
  if (typeof data.type === 'string') {
    switch (data.type) {
      case 'friend_request':
        // The Find Friends screen surfaces incoming requests at the top.
        return '/social/search';
      case 'friend_accepted':
        return '/(tabs)/social';
      case 'message':
        return data.conversationId
          ? `/social/conversation?id=${data.conversationId}`
          : '/social/messages';
      case 'group_message':
        // New group-chat message or Anakin drop-in — open the group thread.
        return data.groupId ? `/groups/${data.groupId}` : '/social/messages';
      case 'new_post':
      case 'repost':
      case 'reaction':
      case 'comment':
        return '/(tabs)/social';
      case 'coach_invite':
        // A trainer invited this account: the invite card waits in chat (v2 Home; v1 tabs redirect there).
        return '/(tabs)/coach';
      default:
        return null;
    }
  }

  // ── Re-engagement / streak / program notifications (data.screen) ───────────
  if (typeof data.screen === 'string') {
    const screen = data.screen as string;
    const tab = data.tab as string | undefined;
    switch (screen) {
      case 'coach':
        return tab ? `/(tabs)/coach?tab=${tab}` : '/(tabs)/coach';
      case 'strength-profile':
        return '/(tabs)/strength-profile';
      case 'history':
        return '/(tabs)/history';
      case 'form-analysis':
        // Async form-video result is ready — open the specific analysis.
        return data.id ? `/form-analysis?id=${data.id}` : '/form-analysis';
      default:
        return null;
    }
  }

  return null;
}

export function usePushNotifications(isAuthenticated: boolean) {
  const notificationListener = useRef<Notifications.EventSubscription | null>(null);
  const responseListener = useRef<Notifications.EventSubscription | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;

    // Register for push notifications
    registerForPushNotifications().then(token => {
      if (token) {
        authApi.registerPushToken(token).catch(err =>
          log.warn('[push] Failed to register token:', err)
        );
      }
    });

    // Listen for notifications received while app is foregrounded. Train
    // Together pushes signal server-side pin-state changes (partner accepted,
    // schedule changed) — broadcast so mounted surfaces refetch live.
    notificationListener.current = Notifications.addNotificationReceivedListener(notification => {
      log.debug('[push] Notification received:', notification.request.content.title);
      const data = notification.request.content.data as Record<string, unknown> | undefined;
      const type = String(data?.type ?? '');
      if (type.startsWith('partner_workout') || type.startsWith('train_together')) {
        emitPinsChanged();
      }
    });

    // Listen for user tapping a notification — deep link into the app
    responseListener.current = Notifications.addNotificationResponseReceivedListener(response => {
      const data = response.notification.request.content.data as Record<string, unknown> | undefined;
      const path = resolveDeepLink(data);
      if (path) {
        // Small delay to ensure the navigation stack is mounted
        setTimeout(() => router.push(path as any), 300);
      }
    });

    // Pushes received while backgrounded don't fire the foreground listener,
    // so also broadcast a refresh whenever the app comes back to the front.
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') emitPinsChanged();
    });

    return () => {
      notificationListener.current?.remove();
      responseListener.current?.remove();
      appStateSub.remove();
    };
  }, [isAuthenticated]);
}

/**
 * Ask for permission (if not decided yet), then register the push token with
 * the server. Returns true once a token is on file. Used by the Home
 * getting-started checklist; the launch hook above does the same silently.
 */
export async function enablePushNotifications(): Promise<boolean> {
  const token = await registerForPushNotifications();
  if (!token) return false;
  try { await authApi.registerPushToken(token); return true; } catch (err) { log.warn('[push] Failed to register token:', err); return false; }
}

async function registerForPushNotifications(): Promise<string | null> {
  // Push notifications are not supported on web or simulators
  if (Platform.OS === 'web') return null;
  if (!Device.isDevice) {
    log.debug('[push] Push notifications only work on physical devices');
    return null;
  }

  const { status: existingStatus } = (await Notifications.getPermissionsAsync()) as unknown as { status: string };
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    const { status } = (await Notifications.requestPermissionsAsync()) as unknown as { status: string };
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    log.debug('[push] Push notification permission denied');
    return null;
  }

  // Android requires a notification channel
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Axiom',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#6366f1',
    });
  }

  try {
    const tokenData = await Notifications.getExpoPushTokenAsync();
    log.debug('[push] Expo push token registered');
    return tokenData.data;
  } catch (err) {
    log.warn('[push] Failed to get push token:', err);
    return null;
  }
}
