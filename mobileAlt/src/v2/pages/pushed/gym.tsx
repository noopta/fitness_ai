// Location and gym — You → Account → Location and gym. The city and gym the
// user typed (never GPS): what we use them for, edit, remove. The same answers
// can be given in onboarding. Backend: routes/homeBase.ts.

import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, StyleSheet, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { HOME_BASE_FIELDS, HOME_BASE_MAX, homeBaseDraft, homeBaseFrom, type HomeBase, type HomeBaseDraft } from '@axiom/agent-ui-core';
import { PushedPage } from '../../shell/Page';
import { Row, Eyebrow } from '../../primitives/Row';
import { TextAction } from '../../primitives/TextAction';
import { useShellOptional } from '../../shell/ShellContext';
import { useHomeBase, qk } from '../../data';
import { v2Api } from '../../api';
import { haptics } from '../../haptics';
import { v2, T } from '../../theme';
import { KEYBOARD_DONE_ID } from '../../../components/ui/KeyboardDoneBar';

export function GymPage() {
  const router = useRouter();
  const shell = useShellOptional();
  const qc = useQueryClient();
  const q = useHomeBase();
  const saved = q.data ?? null;
  const [draft, setDraft] = useState<HomeBaseDraft | null>(null);
  const [busy, setBusy] = useState<null | 'save' | 'remove'>(null);
  // The form opens on what's saved; a background refresh never overwrites typing.
  useEffect(() => { if (q.isSuccess) setDraft((d) => d ?? homeBaseDraft(q.data)); }, [q.isSuccess, q.data]);

  const next = draft ? homeBaseFrom(draft) : null;
  const changed = !!draft && JSON.stringify(next) !== JSON.stringify(saved);

  const store = async (kind: 'save' | 'remove', value: HomeBase | null) => {
    if (busy) return;
    setBusy(kind);
    try {
      const h = await v2Api.setHomeBase(value);
      qc.setQueryData(qk.homeBase, h);
      setDraft(homeBaseDraft(h));
      haptics.success();
    } catch (e: any) { Alert.alert(kind === 'save' ? 'Couldn\'t save that' : 'Couldn\'t remove that', e?.message ?? 'Try again.'); }
    setBusy(null);
  };
  const ask = (text: string) => { if (!shell) return; shell.ask(text); router.replace('/(v2)' as any); };

  return (
    <PushedPage back="Account" title="Location and gym"
      lead="Tell me where you train and I can check your gym's opening hours, and find food near you that fits your targets."
      loading={q.isLoading} error={q.isError ? 'Couldn\'t load this.' : null} onRetry={() => void q.refetch()}>
      {draft ? (
        <View>
          {HOME_BASE_FIELDS.map((f) => (
            <View key={f.key} style={styles.block}>
              <Text style={T.caption}>{f.label}</Text>
              <TextInput inputAccessoryViewID={KEYBOARD_DONE_ID} value={draft[f.key]} onChangeText={(t) => setDraft((d) => ({ ...(d ?? homeBaseDraft()), [f.key]: t }))}
                maxLength={HOME_BASE_MAX[f.key]} placeholder={f.placeholder} placeholderTextColor={v2.color.placeholder} returnKeyType="done"
                style={styles.input} cursorColor={v2.color.crimson} selectionColor={v2.color.crimson} accessibilityLabel={f.label} />
            </View>
          ))}
          <View style={styles.actions}>
            <TextAction primary arrow={false} disabled={!changed || !!busy} loading={busy === 'save'} onPress={() => void store('save', next)}>Save</TextAction>
            {saved ? <TextAction muted arrow={false} disabled={!!busy} loading={busy === 'remove'} onPress={() => void store('remove', null)}>Remove</TextAction> : null}
          </View>

          {saved && shell && !changed ? (
            <View style={{ marginTop: 34 }}>
              <Eyebrow style={{ marginBottom: 10 }}>Ask Anakin</Eyebrow>
              {saved.gymName && (saved.city || saved.gymArea) ? <Row name="When is my gym open today?" onPress={() => ask('When is my gym open today?')} last={!saved.city && !saved.gymArea} /> : null}
              {saved.city || saved.gymArea ? <Row name="Food near me that fits my targets" onPress={() => ask('Find food near me that fits what I have left today.')} last /> : null}
            </View>
          ) : null}

          <Text style={[T.caption, { marginTop: 34 }]}>This is only what you type here. The app doesn't read your phone's location. When you ask about hours or food nearby, your city and gym name go into a Google search. Friends can't see them. Removing them here deletes them.</Text>
        </View>
      ) : null}
    </PushedPage>
  );
}

const styles = StyleSheet.create({
  block: { borderBottomWidth: 1, borderBottomColor: v2.color.hairline, paddingBottom: 8, marginBottom: 18 },
  input: { fontFamily: v2.font.medium, fontSize: 17, color: v2.color.ink, paddingVertical: 4, paddingHorizontal: 0, marginTop: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 28, marginTop: 6 },
});
