// The companion engine's switches, on the Preferences page under the coach's
// own. Shown only to accounts the engine is on for. This is the plain version
// that makes the feature usable and testable on a device; the redesigned
// onboarding is expected to ask for the same things at better moments and can
// call the same helpers (requestLocationAlways, requestCalendar, saveHere).
//
// Each switch that needs a system permission explains why first, in an alert,
// and only then asks iOS or Android. Turning a switch off tells the server,
// which deletes what was collected under it.

import React, { useState } from 'react';
import { Alert, Linking, Platform, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Row } from '../v2/primitives/Row';
import { T } from '../v2/theme';
import { useAuth } from '../context/AuthContext';
import { companionApi, nativeModules, signalsAvailable, syncCalendar, syncGeofences, enableWorkoutBackgroundDelivery, type CompanionState } from './signals';

const KEY = ['companion', 'state'];

const confirm = (title: string, message: string, ok: string) => new Promise<boolean>((resolve) => {
  Alert.alert(title, message, [{ text: 'Not now', style: 'cancel', onPress: () => resolve(false) }, { text: ok, onPress: () => resolve(true) }], { cancelable: true, onDismiss: () => resolve(false) });
});

/** Explain, then ask for "Always" location. True when background location ends up granted. */
export async function requestLocationAlways(): Promise<boolean> {
  const L = nativeModules.location();
  if (!L) return false;
  const go = await confirm(
    'Use your saved places?',
    'Axiom can notice when you arrive at or leave the places you save, such as your gym, so your coach can check in at the right moment. Your phone does the noticing. Axiom is told only which saved place and when, never your coordinates, and it works with the app closed, which is why it needs "Always". You can turn this off here at any time.',
    'Continue',
  );
  if (!go) return false;
  const fg = await L.requestForegroundPermissionsAsync().catch(() => null);
  if (!fg?.granted) return false;
  if (Platform.OS === 'android') {
    const more = await confirm('One more step', 'Android asks for background location on a separate settings screen. Choose "Allow all the time" there.', 'Open');
    if (!more) return false;
  }
  const bg = await L.requestBackgroundPermissionsAsync().catch(() => null);
  if (bg?.granted) return true;
  Alert.alert('Location is set to "While Using"', 'Saved places need "Always". You can change it in Settings.', [{ text: 'Not now', style: 'cancel' }, { text: 'Open Settings', onPress: () => void Linking.openSettings() }]);
  return false;
}

/** Explain, then ask for calendar access. */
export async function requestCalendar(): Promise<boolean> {
  const C = nativeModules.calendar();
  if (!C) return false;
  const go = await confirm(
    'Use your calendar?',
    'Axiom can read when you are busy over the next two days so your coach does not write during a meeting and can spot a free window. Only the times and a rough type (work, travel, social) leave your phone. Titles, people and notes never do.',
    'Continue',
  );
  if (!go) return false;
  const p = await C.requestCalendarPermissionsAsync().catch(() => null);
  return !!p?.granted;
}

/** Save where the phone is now as a labelled place. Needs foreground location only. */
export async function saveHere(label: 'gym' | 'home' | 'work'): Promise<boolean> {
  const L = nativeModules.location();
  if (!L) return false;
  const fg = await L.getForegroundPermissionsAsync().catch(() => null);
  if (!fg?.granted) {
    const asked = await L.requestForegroundPermissionsAsync().catch(() => null);
    if (!asked?.granted) return false;
  }
  const pos = await L.getCurrentPositionAsync({ accuracy: L.Accuracy?.Balanced }).catch(() => null);
  if (!pos?.coords) return false;
  await companionApi.savePlace({ label, lat: pos.coords.latitude, lng: pos.coords.longitude, geofenceEnabled: true });
  return true;
}

export function CompanionRows() {
  const { getFeatures } = useAuth();
  const enabled = getFeatures().companion;
  const qc = useQueryClient();
  const q = useQuery<CompanionState>({ queryKey: KEY, queryFn: () => companionApi.state(), enabled, staleTime: 30_000, retry: false });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!enabled || !q.data) return null;
  const c = q.data.consent;
  const places = q.data.places;

  const set = async (category: string, granted: boolean, before?: () => Promise<boolean>, after?: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setNote(null);
    try {
      if (granted && before && !(await before())) return;
      await companionApi.setConsent(category, granted);
      await after?.().catch(() => {});
      await qc.invalidateQueries({ queryKey: KEY });
    } catch (e: any) { setNote(e?.message ?? 'Couldn’t save that.'); }
    finally { setBusy(false); }
  };
  const onOff = (v: boolean) => (v ? 'On' : 'Off');
  const place = (label: 'gym' | 'home' | 'work') => places.find((p) => p.label === label);
  const savePlace = async (label: 'gym' | 'home' | 'work') => {
    if (busy) return;
    const existing = place(label);
    if (existing) {
      Alert.alert(`Remove ${label}?`, 'Axiom stops noticing this place.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => { void companionApi.removePlace(existing.id).then(() => qc.invalidateQueries({ queryKey: KEY })).then(() => syncGeofences()).catch(() => setNote('Couldn’t remove that.')); } }]);
      return;
    }
    setBusy(true); setNote(null);
    try {
      if (!(await saveHere(label))) { setNote('Couldn’t read your location.'); return; }
      await qc.invalidateQueries({ queryKey: KEY });
      await syncGeofences().catch(() => {});
    } catch (e: any) { setNote(e?.message ?? 'Couldn’t save that.'); }
    finally { setBusy(false); }
  };

  const hasLocation = signalsAvailable();
  const hasCalendar = !!nativeModules.calendar();
  return (
    <View>
      <Text style={[T.eyebrow, { marginTop: 32, marginBottom: 8 }]}>When Anakin checks in</Text>
      <Row name="Food suggestions" sub="Ideas for what to eat when you are short" value={onOff(c.proactive_food_nudges !== false)} onPress={() => void set('proactive_food_nudges', c.proactive_food_nudges === false)} />
      {hasLocation ? <Row name="Saved places" sub="Notice when you arrive at or leave them" value={onOff(!!c.location_geofence)} onPress={() => void set('location_geofence', !c.location_geofence, requestLocationAlways, () => syncGeofences())} /> : null}
      {hasLocation && c.location_geofence ? (['gym', 'home', 'work'] as const).map((l) => (
        <Row key={l} name={l[0].toUpperCase() + l.slice(1)} sub={place(l) ? 'Saved. Tap to remove' : 'Tap while you are there to save it'} value={place(l) ? 'Saved' : 'Add'} onPress={() => void savePlace(l)} />
      )) : null}
      {hasCalendar ? <Row name="Calendar" sub="Busy times only, never titles" value={onOff(!!c.calendar_read)} onPress={() => void set('calendar_read', !c.calendar_read, requestCalendar, () => syncCalendar(true))} /> : null}
      {Platform.OS === 'ios' ? <Row name="Watch workouts in the background" sub="Hear about a finished workout without opening the app" value={onOff(!!c.wearables_background)} onPress={() => void set('wearables_background', !c.wearables_background, undefined, () => enableWorkoutBackgroundDelivery())} last /> : null}
      {note ? <Text style={[T.caption, { marginTop: 12 }]}>{note}</Text> : null}
    </View>
  );
}
