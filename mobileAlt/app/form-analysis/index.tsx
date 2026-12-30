// Form critique (video) — pick or record a ≤60s lift, upload it, and render
// Gemini's form analysis: a score, what's working, what's breaking down (with
// coaching cues), drills to fix it, programming notes, and safety flags.
//
// Free tier is 1 analysis/day (enforced server-side); a 429 surfaces an
// upgrade nudge.

import React, { useState, useEffect } from 'react';
import {
  View, Text, ScrollView, StyleSheet, TouchableOpacity, ActivityIndicator,
  Alert, TextInput, Switch, Image, Modal,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { KeyboardAvoider } from '../../src/components/ui/KeyboardAvoider';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { UpgradeSheet } from '../../src/components/UpgradeSheet';
import { formAnalysisApi, authApi, type FormAnalysisPayload, type FormReferenceFrame } from '../../src/lib/api';
import { posthog } from '../../src/lib/analytics';
import { colors, fontSize, fontWeight, radius, spacing } from '../../src/constants/theme';
import { demoFor, demoMistakeFor, type DemoMistake } from '@axiom/agent-ui-core';
import { FormSheet } from '../../src/v2/exercise/ExerciseVisual';
import { MedicalDisclaimer } from '../../src/components/ui/MedicalDisclaimer';

// 'capture'    — upload picker
// 'uploading'  — POST /form-analysis/video still in flight (shows spinner)
// 'submitted'  — backend has the video, analysis running in background. User
//                free to leave; they can come back via the Diagnostics tab or
//                the "analysis ready" push notification.
// 'analyzing'  — used ONLY for the deep-link entry (notification tap). We
//                poll to terminal state here because the user explicitly
//                navigated INTO viewing the analysis.
// 'result'     — final analysis rendered
type Stage = 'capture' | 'uploading' | 'submitted' | 'analyzing' | 'result';

const SEVERITY_COLOR: Record<string, string> = {
  minor: colors.warning,
  moderate: colors.warning,
  major: colors.destructive,
};

// Remembers the last choice so a regular user isn't re-deciding every upload.
// It seeds the toggle only — the flag is still sent explicitly on every request
// and the server stores nothing without it, so a stale local value can't cause
// stills to be kept for someone who has since turned them off.
const SAVE_FRAMES_KEY = 'form_analysis_save_frames';

function timecode(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function FormAnalysisScreen() {
  const router = useRouter();
  const { id: deepLinkId } = useLocalSearchParams<{ id?: string }>();
  const { user, refreshUser } = useAuth();
  const isPro = user?.tier === 'pro' || user?.tier === 'enterprise';

  const [stage, setStage] = useState<Stage>('capture');
  const [hint, setHint] = useState('');
  const [analysis, setAnalysis] = useState<FormAnalysisPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showUpgrade, setShowUpgrade] = useState(false);
  // Persisted across the in-flight analysis so the submitted-state CTA can
  // route the user straight into the detail view if they tap Track progress.
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  // Async polling: status the server reports while we wait for the
  // background Gemini analysis. 'uploading' → upload still in flight,
  // 'pending' → uploaded and being analyzed.
  const [progressLabel, setProgressLabel] = useState<string>('Uploading your clip…');
  // Reference stills: off until the user turns them on. Seeded from their last
  // choice once AsyncStorage resolves.
  const [saveFrames, setSaveFrames] = useState(false);
  // The id of the analysis on screen, so the result view can offer a delete.
  const [viewingId, setViewingId] = useState<string | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(SAVE_FRAMES_KEY)
      .then((v) => { if (v === '1') setSaveFrames(true); })
      .catch(() => {});
  }, []);

  // Stills are 18+, which needs a date of birth we may not have: accounts
  // predating the age-check screen have none, and they are deliberately not
  // prompted at launch. So we ask here instead — only when someone actually
  // reaches for the feature that needs it.
  const [dobPrompt, setDobPrompt] = useState(false);
  const [dobInput, setDobInput] = useState('');
  const [dobSaving, setDobSaving] = useState(false);

  const toggleSaveFrames = (next: boolean) => {
    if (next && !user?.dateOfBirth) {
      setDobInput('');
      setDobPrompt(true);
      return; // stays off until we know how old they are
    }
    setSaveFrames(next);
    AsyncStorage.setItem(SAVE_FRAMES_KEY, next ? '1' : '0').catch(() => {});
  };

  // Same YYYY-MM-DD auto-formatting as the age-check and register screens.
  const formatDob = (input: string) => {
    const digits = input.replace(/\D/g, '').slice(0, 8);
    if (digits.length <= 4) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
  };

  const submitDob = async () => {
    const value = dobInput.trim();
    const parsed = new Date(value);
    if (isNaN(parsed.getTime()) || value.length !== 10) {
      Alert.alert('Invalid date', 'Please enter your date of birth as YYYY-MM-DD.');
      return;
    }
    const years = (Date.now() - parsed.getTime()) / (365.25 * 86400000);
    setDobSaving(true);
    try {
      // Server validates the 13+ minimum and is the source of truth; this call
      // is what actually persists the date regardless of the 18+ outcome.
      await authApi.setDob(value);
      await refreshUser();
      setDobPrompt(false);
      if (years < 18) {
        // Saved, but stills stay off. Say so plainly rather than leaving a
        // toggle that silently refuses to move.
        Alert.alert(
          'Thanks — stills stay off',
          'Saved reference stills are only available to users 18 and over. You\u2019ll still get the full written breakdown of your lift.',
        );
        return;
      }
      setSaveFrames(true);
      AsyncStorage.setItem(SAVE_FRAMES_KEY, '1').catch(() => {});
    } catch (err: any) {
      Alert.alert('Could not save', err?.message ?? 'Please try again.');
    } finally {
      setDobSaving(false);
    }
  };

  const ensurePermission = async (kind: 'camera' | 'library'): Promise<boolean> => {
    const req = kind === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!req.granted) {
      Alert.alert(
        kind === 'camera' ? 'Camera permission needed' : 'Photo library permission needed',
        'Enable it in Settings to add a video of your lift.',
      );
      return false;
    }
    return true;
  };

  const pickAndAnalyze = async (kind: 'camera' | 'library') => {
    if (!await ensurePermission(kind)) return;
    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['videos'],
      videoMaxDuration: 60,
      quality: 0.7,
      allowsEditing: true,
    };
    const res = kind === 'camera'
      ? await ImagePicker.launchCameraAsync(opts)
      : await ImagePicker.launchImageLibraryAsync(opts);
    if (res.canceled || !res.assets?.[0]) return;
    const a = res.assets[0];
    // Guard duration client-side too (library picks aren't capped by videoMaxDuration).
    if (a.duration && a.duration > 65000) {
      Alert.alert('Video too long', 'Please choose a clip up to 60 seconds.');
      return;
    }
    const mimeType = a.mimeType ?? 'video/mp4';
    await analyze(a.uri, mimeType);
  };

  // New analysis: upload → submitted state. We no longer block on
  // pollUntilDone here — the user can leave the screen freely and find the
  // result in the Diagnostics tab (or via the "analysis ready" push). This
  // is the fix for "users had to stay on screen until done."
  const analyze = async (uri: string, mimeType: string) => {
    setStage('uploading');
    setError(null);
    try {
      // Backend returns 202 the moment the upload + GCS save are done,
      // before Gemini runs. Usually 5-20s.
      const started = await formAnalysisApi.start(uri, mimeType, hint, saveFrames);
      // Remember the in-flight analysis id so we can deep-link to the
      // detail screen if the user taps "Track progress" below.
      setSubmittedId(started.id);
      setStage('submitted');
      posthog.capture('form_video_submitted', { analysisId: started.id, saveFrames });
    } catch (err: any) {
      if (err?.status === 429) {
        setStage('capture');
        Alert.alert(
          'Daily limit reached',
          'Free tier includes 1 form-video analysis per day. Upgrade to Pro for unlimited form checks.',
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'See Pro', onPress: () => setShowUpgrade(true) },
          ],
        );
        return;
      }
      setError(err?.message ?? 'Could not upload that video. Try again.');
      setStage('capture');
    }
  };

  const reset = () => { setAnalysis(null); setError(null); setViewingId(null); setStage('capture'); };

  // Per-analysis erasure. The account-wide delete was the only way to remove
  // stills before this, which is not a real choice to offer someone who wants
  // one clip gone.
  const confirmDelete = (id: string) => {
    Alert.alert(
      'Delete this analysis?',
      'The breakdown and any saved stills are removed for good. This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await formAnalysisApi.remove(id);
              posthog.capture('form_video_deleted', { analysisId: id });
              reset();
            } catch (err: any) {
              Alert.alert('Could not delete', err?.message ?? 'Try again in a moment.');
            }
          },
        },
      ],
    );
  };

  // Deep-link entry: tapping the "analysis ready" push opens this screen with
  // ?id=<rowId>. Load that specific analysis straight into the result view
  // (pollUntilDone returns immediately if it's already terminal).
  useEffect(() => {
    if (!deepLinkId) return;
    let cancelled = false;
    (async () => {
      setStage('analyzing');
      setError(null);
      setProgressLabel('Loading your analysis…');
      try {
        const detail = await formAnalysisApi.pollUntilDone(deepLinkId, { intervalMs: 4000 });
        if (cancelled) return;
        if (detail.status === 'failed') {
          setError(detail.errorMessage ?? 'Could not analyze that video. Try again.');
          setStage('capture');
          return;
        }
        setAnalysis(detail.analysis);
        setViewingId(detail.id);
        setStage('result');
      } catch (err: any) {
        if (cancelled) return;
        setError(err?.message ?? 'Could not load that analysis.');
        setStage('capture');
      }
    })();
    return () => { cancelled = true; };
  }, [deepLinkId]);

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoider style={{ flex: 1 }}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} accessibilityLabel="Back" accessibilityRole="button">
          <Ionicons name="chevron-back" size={26} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Form analysis</Text>
        <View style={{ width: 26 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {stage === 'capture' && (
          <>
            <Text style={styles.lead}>
              Film a single set from the side, full body in frame. Up to 60 seconds.
            </Text>
            {!isPro && (
              <Text style={styles.quotaNote}>Free plan: 1 analysis per day.</Text>
            )}
            <Text style={styles.fieldLabel}>WHICH LIFT? (OPTIONAL)</Text>
            <TextInput
              style={styles.input}
              value={hint}
              onChangeText={setHint}
              placeholder="e.g. back squat, conventional deadlift"
              placeholderTextColor={colors.mutedForeground}
              accessibilityLabel="Exercise hint"
            />
            {/* Retained imagery of the user's body, in a pipeline that
                otherwise keeps nothing — so the ask is explicit, states what
                is kept and for how long, and defaults to off. */}
            <View style={styles.consentCard}>
              <View style={styles.consentText}>
                <Text style={styles.consentTitle}>Save reference stills</Text>
                <Text style={styles.consentBody}>
                  Keeps up to 3 frames from your clip — the exact moments Anakin is critiquing, with the area marked. Stored with this analysis and deleted whenever you delete it. Your video itself is never kept.
                </Text>
              </View>
              <Switch
                value={saveFrames}
                onValueChange={toggleSaveFrames}
                trackColor={{ false: colors.border, true: colors.foreground }}
                accessibilityLabel="Save reference stills from this video"
              />
            </View>
            <View style={styles.captureRow}>
              <TouchableOpacity style={styles.tile} onPress={() => pickAndAnalyze('camera')} accessibilityRole="button" accessibilityLabel="Record a video">
                <Ionicons name="videocam-outline" size={28} color={colors.foreground} />
                <Text style={styles.tileLabel}>Record</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.tile} onPress={() => pickAndAnalyze('library')} accessibilityRole="button" accessibilityLabel="Choose from library">
                <Ionicons name="film-outline" size={28} color={colors.foreground} />
                <Text style={styles.tileLabel}>From library</Text>
              </TouchableOpacity>
            </View>
            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </>
        )}

        {/* In-flight upload (POST /form-analysis/video). Brief: should resolve
            within 5-20s. Once it resolves we transition straight to
            'submitted' — we no longer block-poll for the LLM result. */}
        {stage === 'uploading' && (
          <View style={styles.analyzingBox}>
            <ActivityIndicator color={colors.foreground} />
            <Text style={styles.analyzingText}>Uploading your clip…</Text>
            <Text style={styles.analyzingSub}>
              Usually 5–20 seconds. Once it's uploaded, you can leave this screen — we'll push you a notification when Anakin finishes the breakdown, and it'll be waiting in the Diagnostics tab.
            </Text>
          </View>
        )}

        {/* Submitted state: backend has the video, analysis is running in the
            background. User is FREE to leave — we'll notify them on done +
            it'll appear in the Diagnostics tab. This is the fix for "users
            had to stay on screen until done." */}
        {stage === 'submitted' && (
          <View style={styles.analyzingBox}>
            <View style={styles.submittedIconWrap}>
              <Ionicons name="checkmark-circle" size={48} color={colors.primary} />
            </View>
            <Text style={styles.analyzingText}>You're free to go.</Text>
            <Text style={styles.analyzingSub}>
              We've got your clip. Anakin is reviewing your form right now (about 30–60 seconds). You'll get a push notification the moment it's ready — and it'll be sitting in your Diagnostics tab too. Close the app, switch screens, do anything you want.
            </Text>
            <View style={styles.submittedActions}>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => router.replace('/(tabs)/history')}
                activeOpacity={0.85}
              >
                <Ionicons name="analytics-outline" size={16} color={colors.primaryForeground} />
                <Text style={styles.primaryBtnText}>View in Diagnostics</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={reset}
                activeOpacity={0.85}
              >
                <Text style={styles.secondaryBtnText}>Analyze another</Text>
              </TouchableOpacity>
              {submittedId ? (
                <TouchableOpacity
                  style={styles.linkBtn}
                  onPress={() => {
                    // Deep-link path on the same screen — useEffect picks it up.
                    router.replace({ pathname: '/form-analysis', params: { id: submittedId } });
                  }}
                >
                  <Text style={styles.linkBtnText}>Wait here for the result</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        )}

        {/* Deep-link viewing path: notification tap or "wait here" button
            from above. We poll here because the user explicitly navigated
            INTO viewing this specific analysis. */}
        {stage === 'analyzing' && (
          <View style={styles.analyzingBox}>
            <ActivityIndicator color={colors.foreground} />
            <Text style={styles.analyzingText}>{progressLabel}</Text>
            <Text style={styles.analyzingSub}>
              You can leave this screen and come back — your analysis is being processed on our servers.
            </Text>
          </View>
        )}

        {stage === 'result' && analysis && (
          <ResultView
            analysis={analysis}
            onAnother={reset}
            onDelete={viewingId ? () => confirmDelete(viewingId) : undefined}
          />
        )}
      </ScrollView>
      </KeyboardAvoider>

      <UpgradeSheet
        visible={showUpgrade}
        onClose={() => setShowUpgrade(false)}
        onSuccess={() => setShowUpgrade(false)}
      />

      {/* Asked in context, not at launch: only someone who just reached for an
          18+ feature sees this, and dismissing it costs them nothing but the
          stills. */}
      <Modal visible={dobPrompt} transparent animationType="fade" onRequestClose={() => setDobPrompt(false)}>
        <View style={styles.dobBackdrop}>
          <View style={styles.dobCard}>
            <Text style={styles.dobTitle}>One thing first</Text>
            <Text style={styles.dobBody}>
              Saved stills are only available to users 18 and over, and we don’t have your date of birth on file. Add it once and it’s done.
            </Text>
            <TextInput
              style={styles.dobInput}
              value={dobInput}
              onChangeText={(t) => setDobInput(formatDob(t))}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.mutedForeground}
              keyboardType="number-pad"
              maxLength={10}
              autoFocus
              accessibilityLabel="Date of birth"
            />
            <TouchableOpacity
              style={[styles.dobPrimary, dobSaving && { opacity: 0.6 }]}
              onPress={submitDob}
              disabled={dobSaving}
              accessibilityRole="button"
            >
              {dobSaving
                ? <ActivityIndicator color={colors.primaryForeground} />
                : <Text style={styles.dobPrimaryText}>Save</Text>}
            </TouchableOpacity>
            <TouchableOpacity style={styles.dobSkip} onPress={() => setDobPrompt(false)} accessibilityRole="button">
              <Text style={styles.dobSkipText}>Not now — analyze without stills</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function ResultView({
  analysis,
  onAnother,
  onDelete,
}: {
  analysis: FormAnalysisPayload;
  onAnother: () => void;
  onDelete?: () => void;
}) {
  const unknown = (analysis.exercise || '').toLowerCase() === 'unknown';
  // Stills are keyed to the fault they illustrate. Older analyses (and every
  // one where the user declined) simply carry none.
  const framesByWeakness = new Map<number, FormReferenceFrame>();
  for (const frame of analysis.referenceFrames ?? []) {
    if (!framesByWeakness.has(frame.weaknessIndex)) framesByWeakness.set(frame.weaknessIndex, frame);
  }
  // A fault the 3D demo of this lift can act out, next to the lift done right.
  const demo = unknown ? null : demoFor(analysis.exercise);
  const [showing, setShowing] = useState<DemoMistake | null>(null);
  return (
    <View style={{ gap: spacing.lg }}>
      <View style={styles.scoreCard}>
        <View>
          <Text style={styles.scoreExercise}>{unknown ? 'Couldn’t read the lift' : analysis.exercise}</Text>
          {analysis.repCount != null && !unknown ? (
            <Text style={styles.scoreReps}>{analysis.repCount} rep{analysis.repCount === 1 ? '' : 's'} analyzed</Text>
          ) : null}
        </View>
        {!unknown && (
          <View style={styles.scoreBadge}>
            <Text style={styles.scoreValue}>{Math.round(analysis.formScore)}</Text>
            <Text style={styles.scoreOutOf}>/10</Text>
          </View>
        )}
      </View>

      {/* The one-line verdict. Present on a quick (onboarding) row as
          headline/cue, and carried onto the full report as onboarding* so the
          full view opens with the same line the user first read rather than
          silently replacing it. */}
      {(analysis.headline ?? analysis.onboardingHeadline) ? (
        <View style={styles.headlineCard}>
          <Text style={styles.headlineText}>{analysis.headline ?? analysis.onboardingHeadline}</Text>
          {(analysis.cue ?? analysis.onboardingCue) ? (
            <Text style={styles.headlineCue}>{analysis.cue ?? analysis.onboardingCue}</Text>
          ) : null}
        </View>
      ) : null}

      {analysis.summary ? <Text style={styles.summary}>{analysis.summary}</Text> : null}

      {/* The full report lands ~20s after the quick one on onboarding rows. */}
      {analysis.mode === 'quick' ? (
        <Text style={styles.pendingFull}>Your full breakdown is still being written — check back in a moment.</Text>
      ) : null}

      {(analysis.safetyFlags?.length ?? 0) > 0 && (
        <Section title="Safety" tone="danger">
          {(analysis.safetyFlags ?? []).map((s, i) => (
            <Bullet key={i} icon="warning" tone="danger" text={s} />
          ))}
          <MedicalDisclaimer style={{ marginTop: 0 }} />
        </Section>
      )}

      {(analysis.strengths?.length ?? 0) > 0 && (
        <Section title="What’s working">
          {(analysis.strengths ?? []).map((s, i) => (
            <Bullet key={i} icon="checkmark-circle" tone="success" text={s} />
          ))}
        </Section>
      )}

      {(analysis.weaknesses?.length ?? 0) > 0 && (
        <Section title="What to fix">
          {(analysis.weaknesses ?? []).map((w, i) => {
            const frame = framesByWeakness.get(i);
            const mistake = demoMistakeFor(demo, w.issue);
            return (
              <View key={i} style={styles.weakItem}>
                <View style={styles.weakHead}>
                  <View style={[styles.sevDot, { backgroundColor: SEVERITY_COLOR[w.severity] ?? colors.warning }]} />
                  <Text style={styles.weakIssue}>{w.issue}</Text>
                </View>
                <Text style={styles.weakCue}>Cue: {w.cue}</Text>
                {mistake ? (
                  <TouchableOpacity onPress={() => setShowing(mistake)} hitSlop={8} accessibilityRole="button">
                    <Text style={styles.weakDemo}>See it in 3D, wrong and right</Text>
                  </TouchableOpacity>
                ) : null}
                {frame ? (
                  <View style={styles.frameWrap}>
                    <Image
                      source={{ uri: `data:image/jpeg;base64,${frame.b64}` }}
                      style={styles.frameImage}
                      resizeMode="contain"
                      accessibilityLabel={`Still from your video at ${timecode(frame.timestampSec)} showing: ${w.issue}`}
                    />
                    <Text style={styles.frameCaption}>
                      At {timecode(frame.timestampSec)} in your clip
                    </Text>
                  </View>
                ) : null}
              </View>
            );
          })}
        </Section>
      )}

      {(analysis.recommendedDrills?.length ?? 0) > 0 && (
        <Section title="Drills to fix it">
          {(analysis.recommendedDrills ?? []).map((d, i) => (
            <View key={i} style={styles.drillItem}>
              <Text style={styles.drillName}>{d.name}{d.setsReps ? `  ·  ${d.setsReps}` : ''}</Text>
              <Text style={styles.drillWhy}>{d.why}</Text>
            </View>
          ))}
        </Section>
      )}

      {(analysis.programmingNotes?.length ?? 0) > 0 && (
        <Section title="Programming notes">
          {(analysis.programmingNotes ?? []).map((n, i) => (
            <Bullet key={i} icon="arrow-forward-circle" text={n} />
          ))}
        </Section>
      )}

      <TouchableOpacity style={styles.againButton} onPress={onAnother} accessibilityRole="button">
        <Text style={styles.againText}>Analyze another</Text>
      </TouchableOpacity>

      {onDelete ? (
        <TouchableOpacity style={styles.deleteButton} onPress={onDelete} accessibilityRole="button">
          <Ionicons name="trash-outline" size={15} color={colors.destructive} />
          <Text style={styles.deleteText}>Delete this analysis</Text>
        </TouchableOpacity>
      ) : null}

      <FormSheet visible={!!showing} onClose={() => setShowing(null)} name={analysis.exercise} from="form_check" mistake={showing?.id} />
    </View>
  );
}

function Section({ title, tone, children }: { title: string; tone?: 'danger'; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, tone === 'danger' && { color: colors.destructive }]}>{title}</Text>
      <View style={{ gap: spacing.sm }}>{children}</View>
    </View>
  );
}

function Bullet({ icon, text, tone }: { icon: keyof typeof Ionicons.glyphMap; text: string; tone?: 'success' | 'danger' }) {
  const color = tone === 'success' ? colors.success : tone === 'danger' ? colors.destructive : colors.mutedForeground;
  return (
    <View style={styles.bulletRow}>
      <Ionicons name={icon} size={16} color={color} style={{ marginTop: 2 }} />
      <Text style={styles.bulletText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  headerTitle: { fontSize: fontSize.lg, fontWeight: fontWeight.semibold, color: colors.foreground },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
  lead: { fontSize: fontSize.base, color: colors.foreground, lineHeight: 22 },
  quotaNote: { fontSize: fontSize.sm, color: colors.mutedForeground },
  fieldLabel: { fontSize: 9.5, fontWeight: fontWeight.bold, color: colors.mutedForeground, letterSpacing: 0.8, marginTop: spacing.sm },
  input: {
    backgroundColor: colors.muted, borderRadius: radius.md,
    paddingHorizontal: spacing.md, paddingVertical: 12,
    fontSize: fontSize.base, color: colors.foreground,
  },
  consentCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    marginTop: spacing.md, padding: spacing.md,
    borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
  },
  consentText: { flex: 1, gap: 3 },
  consentTitle: { fontSize: fontSize.base, fontWeight: fontWeight.semibold, color: colors.foreground },
  consentBody: { fontSize: fontSize.sm, color: colors.mutedForeground, lineHeight: 18 },

  // DOB prompt. Modals never inherit keyboard avoidance from the screen behind
  // them, so the card is centred with room for the keypad rather than pinned low.
  dobBackdrop: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center', padding: spacing.lg,
  },
  dobCard: {
    width: '100%', maxWidth: 380, backgroundColor: colors.background,
    borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm,
  },
  dobTitle: { fontSize: fontSize.lg, fontWeight: fontWeight.bold, color: colors.foreground },
  dobBody: { fontSize: fontSize.sm, color: colors.mutedForeground, lineHeight: 19 },
  dobInput: {
    backgroundColor: colors.muted, borderRadius: radius.md,
    paddingHorizontal: spacing.md, paddingVertical: 12, marginTop: spacing.xs,
    fontSize: fontSize.base, color: colors.foreground, letterSpacing: 1,
  },
  dobPrimary: {
    height: 48, borderRadius: radius.full, backgroundColor: colors.foreground,
    alignItems: 'center', justifyContent: 'center', marginTop: spacing.xs,
  },
  dobPrimaryText: { color: colors.primaryForeground, fontWeight: fontWeight.semibold, fontSize: fontSize.base },
  dobSkip: { alignItems: 'center', paddingVertical: spacing.sm },
  dobSkipText: { color: colors.mutedForeground, fontSize: fontSize.sm },

  captureRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  tile: {
    flex: 1, height: 120, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.muted,
    alignItems: 'center', justifyContent: 'center', gap: spacing.sm,
  },
  tileLabel: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.foreground },
  analyzingBox: { alignItems: 'center', paddingVertical: 48, gap: spacing.sm, paddingHorizontal: spacing.lg },
  analyzingText: { fontSize: fontSize.lg, fontWeight: fontWeight.semibold, color: colors.foreground },
  analyzingSub: { fontSize: fontSize.sm, color: colors.mutedForeground, textAlign: 'center', lineHeight: 20 },
  errorText: { color: colors.destructive, fontSize: fontSize.sm, marginTop: spacing.sm },

  // Submitted-state (async result delivery)
  submittedIconWrap: { marginBottom: spacing.sm },
  submittedActions: { width: '100%', marginTop: spacing.lg, gap: spacing.sm },
  primaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: colors.foreground,
    paddingVertical: 15, borderRadius: radius.full,
  },
  primaryBtnText: { color: colors.primaryForeground, fontWeight: fontWeight.semibold, fontSize: fontSize.sm },
  secondaryBtn: {
    paddingVertical: 13, borderRadius: radius.full,
    borderWidth: 1, borderColor: colors.border, alignItems: 'center',
  },
  secondaryBtnText: { color: colors.foreground, fontWeight: fontWeight.semibold, fontSize: fontSize.sm },
  linkBtn: { alignItems: 'center', paddingVertical: 8 },
  linkBtnText: { color: colors.mutedForeground, fontSize: fontSize.sm },

  scoreCard: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.muted,
  },
  scoreExercise: { fontSize: fontSize.xl, fontWeight: fontWeight.bold, color: colors.foreground },
  scoreReps: { fontSize: fontSize.sm, color: colors.mutedForeground, marginTop: 2 },
  scoreBadge: { flexDirection: 'row', alignItems: 'baseline' },
  scoreValue: { fontSize: fontSize.display, fontWeight: fontWeight.bold, color: colors.foreground },
  scoreOutOf: { fontSize: fontSize.lg, color: colors.mutedForeground, fontWeight: fontWeight.semibold },
  headlineCard: {
    padding: 14, borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: 1, borderColor: colors.border,
    gap: 6,
  },
  headlineText: { color: colors.foreground, fontSize: 16, fontWeight: '700', lineHeight: 22 },
  headlineCue: { color: colors.mutedForeground, fontSize: 14, lineHeight: 20 },
  pendingFull: { color: colors.mutedForeground, fontSize: 13, fontStyle: 'italic' },
  summary: { fontSize: fontSize.base, color: colors.foreground, lineHeight: 23 },
  section: { gap: spacing.sm },
  sectionTitle: { fontSize: fontSize.xs, fontWeight: fontWeight.bold, color: colors.mutedForeground, letterSpacing: 0.8, textTransform: 'uppercase' },
  bulletRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  bulletText: { flex: 1, fontSize: fontSize.base, color: colors.foreground, lineHeight: 21 },
  weakItem: { gap: 4, paddingBottom: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  weakHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sevDot: { width: 8, height: 8, borderRadius: 4 },
  weakIssue: { flex: 1, fontSize: fontSize.base, fontWeight: fontWeight.semibold, color: colors.foreground },
  weakDemo: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.foreground, marginLeft: 16, marginTop: 4, textDecorationLine: 'underline' },
  weakCue: { fontSize: fontSize.sm, color: colors.mutedForeground, marginLeft: 16, lineHeight: 19 },
  // Reference stills. Portrait clips are the norm, so the frame is given a
  // tall aspect and letterboxed with resizeMode="contain" rather than cropped —
  // cropping a body shot is how you cut off the thing being pointed at.
  frameWrap: { marginTop: spacing.sm, marginLeft: 16, gap: 4 },
  frameImage: {
    width: '100%', aspectRatio: 3 / 4,
    borderRadius: radius.md, backgroundColor: colors.muted,
  },
  frameCaption: { fontSize: fontSize.xs, color: colors.mutedForeground },

  drillItem: { gap: 2 },
  drillName: { fontSize: fontSize.base, fontWeight: fontWeight.semibold, color: colors.foreground },
  drillWhy: { fontSize: fontSize.sm, color: colors.mutedForeground, lineHeight: 19 },
  againButton: {
    height: 50, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center', marginTop: spacing.sm,
  },
  againText: { fontSize: fontSize.base, fontWeight: fontWeight.semibold, color: colors.foreground },
  deleteButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingVertical: 12,
  },
  deleteText: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.destructive },
});
