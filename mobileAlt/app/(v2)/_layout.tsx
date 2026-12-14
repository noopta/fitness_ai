// The agent-first shell's route group.
//
// One Stack: the track (index) plus pushed pages that slide in from the right
// with a `← Parent` back label. Fonts load here, not in the root layout, so
// the v1 boot path is untouched; the shell renders with the system font if
// Inter is late or missing rather than blocking.

import React, { useEffect } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { v2 } from '../../src/v2/theme';
import { useV2Fonts } from '../../src/v2/fonts';
import { ShellProvider } from '../../src/v2/shell/ShellContext';
import { HomeVideoProvider } from '../../src/v2/home/HomeVideo';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';
import { markV2Boot } from '../../src/v2/crashGuard';
import { useAppleHealthAutoSync } from '../../src/health/useAppleHealthAutoSync';
import { MomentPresenter } from '../../src/v2/moments/MomentPrompt';
import { KeyboardDoneBar } from '../../src/components/ui/KeyboardDoneBar';
import { OutOfCreditsSheet } from '../../src/v2/shell/OutOfCreditsSheet';

export default function V2Layout() {
  const ready = useV2Fonts();
  // Crash-loop breaker: if this boot dies, the next launch takes the classic app.
  useEffect(() => markV2Boot(), []);
  useAppleHealthAutoSync();
  if (!ready) return <View style={{ flex: 1, backgroundColor: v2.color.darkGround }} />;
  return (
    <ErrorBoundary>
    <ShellProvider>
    {/* The home video's one player: above the track and the stack, so navigation never recreates it. */}
    <HomeVideoProvider>
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
          animationDuration: v2.motion.push,
          gestureEnabled: true,
          contentStyle: { backgroundColor: v2.color.white },
        }}
      >
        <Stack.Screen name="index" options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="session" options={{ gestureEnabled: false }} />
        <Stack.Screen name="log" options={{ animation: 'slide_from_bottom', gestureEnabled: false }} />
        <Stack.Screen name="capture" options={{ animation: 'slide_from_bottom', gestureEnabled: false }} />
        <Stack.Screen name="formcheck" options={{ animation: 'slide_from_bottom', gestureEnabled: false }} />
        <Stack.Screen name="diagnose" options={{ gestureEnabled: false }} />
        <Stack.Screen name="onboarding" options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="start" options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="paywall" options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="moment" options={{ animation: 'slide_from_bottom' }} />
      </Stack>
      {/* A log anywhere in the shell that earns a moment raises the congratulation + share prompt. */}
      <MomentPresenter />
      {/* Credits: a 402 out_of_credits anywhere raises the Pro upgrade sheet (renders nothing otherwise). */}
      <OutOfCreditsSheet />
      {/* The one "Done" strip on top of the keyboard for every v2 input (inputAccessoryViewID={KEYBOARD_DONE_ID}). */}
      <KeyboardDoneBar />
    </HomeVideoProvider>
    </ShellProvider>
    </ErrorBoundary>
  );
}
