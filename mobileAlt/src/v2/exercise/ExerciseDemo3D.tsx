// A lift in 3D: our own page (exercise-demo.html) in a WebView, with the
// controls drawn here. The page has only the figure; what to press and what to
// tell it come from @axiom/agent-ui-core, shared with the web app. When it
// can't be shown (offline, an old phone, a crash) `onFail` hands over to the
// video.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { WebView } from 'react-native-webview';
import { DEMO_PAGE_PATH, demoCommandScript, demoPageUrl, demoPress, demoView, readDemoEvent, type DemoEvent, type DemoPress, type DemoSex, type ExerciseDemo } from '@axiom/agent-ui-core';
import { v2, T } from '../theme';
import { Pressable } from '../primitives/Pressable';
import { haptics } from '../haptics';
import { track } from '../track';

const SITE = 'https://axiomtraining.io';
const PAGE = `${SITE}${DEMO_PAGE_PATH}`;
/** No figure by now: the connection isn't up to it. */
const PATIENCE_MS = 25_000;
const C = v2.color;
const RIGHT = '#15803d';
const WRONG = '#dc2626';

type Ready = Extract<DemoEvent, { type: 'ready' }>;

function Chip({ label, on, color = C.ink, onPress }: { label: string; on: boolean; color?: string; onPress: () => void }) {
  return (
    <Pressable onPress={() => { haptics.select(); onPress(); }} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={[styles.chip, on && { backgroundColor: color, borderColor: color }]}>
      <Text style={[T.caption, { color: on ? C.white : C.muted }]}>{label}</Text>
    </Pressable>
  );
}

export function ExerciseDemo3D({ demo, sex, onSex, mistake = null, width, from, onFail }: {
  demo: ExerciseDemo;
  sex: DemoSex;
  onSex: (sex: DemoSex) => void;
  /** Open on this mistake (from a form check). */
  mistake?: string | null;
  width: number;
  /** Where it was opened, for analytics. */
  from: string;
  onFail: () => void;
}) {
  const web = useRef<WebView>(null);
  const began = useRef(Date.now());
  const over = useRef(false);
  const [ready, setReady] = useState<Ready | null>(null);
  const [view, setView] = useState(() => demoView(sex, mistake));
  const [restarts, setRestarts] = useState(0);
  // The address is for a load; later changes go in as commands.
  const uri = useMemo(() => demoPageUrl(SITE, { id: demo.id, sex: view.sex, mistake }), [restarts]); // eslint-disable-line react-hooks/exhaustive-deps

  const fail = (reason: string) => {
    if (over.current) return;
    over.current = true;
    track('exercise_demo_failed', { exercise: demo.id.slice(0, 48), from, reason });
    onFail();
  };
  // The system may stop the page while the app is in the background: open it again, once.
  const stopped = () => {
    if (restarts) return fail('crash');
    setView(demoView(view.sex, mistake));
    setReady(null);
    setRestarts(1);
  };
  const press = (p: DemoPress) => {
    const next = demoPress(view, p);
    setView(next.view);
    next.commands.forEach((c) => web.current?.injectJavaScript(demoCommandScript(c)));
    if ('sex' in p) onSex(p.sex);
  };
  const onEvent = (e: DemoEvent | null) => {
    if (e?.type === 'error') fail('page');
    else if (e?.type === 'muscle') press({ muscle: e.index });
    else if (e?.type === 'ready') {
      if (!ready && !restarts) track('exercise_demo_shown', { exercise: demo.id.slice(0, 48), from, ms: Date.now() - began.current });
      setReady(e);
    }
  };
  useEffect(() => {
    if (ready) return;
    const t = setTimeout(() => fail('slow'), PATIENCE_MS);
    return () => clearTimeout(t);
  }, [ready, restarts]); // eslint-disable-line react-hooks/exhaustive-deps

  const height = Math.round(width * 0.9);
  return (
    <View>
      <View style={[styles.stage, { height }]} accessible accessibilityLabel={`3D demonstration of ${demo.name}`}>
        <WebView
          key={restarts}
          ref={web}
          source={{ uri }}
          style={styles.web}
          originWhitelist={[SITE]}
          onShouldStartLoadWithRequest={(r) => r.url.split('#')[0] === PAGE}
          onMessage={(m) => onEvent(readDemoEvent(m.nativeEvent.data))}
          onError={() => fail('load')}
          onHttpError={() => fail('http')}
          onRenderProcessGone={stopped}
          onContentProcessDidTerminate={stopped}
          setSupportMultipleWindows={false}
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          allowsLinkPreview={false}
          textInteractionEnabled={false}
        />
        {!ready ? <View style={styles.wait} pointerEvents="none"><ActivityIndicator color={C.muted} /></View> : null}
      </View>
      {ready ? (
        <View style={{ marginTop: 14, gap: 12 }}>
          <View style={styles.chips}>
            {ready.muscles.map((m, i) => <Chip key={i} label={m.name} on={view.muscle === i + 1} onPress={() => press({ muscle: i + 1 })} />)}
          </View>
          {ready.mistakes.length ? (
            <View>
              <Text style={[T.caption, { marginBottom: 8 }]}>Common mistakes</Text>
              <View style={styles.chips}>
                {ready.mistakes.map((m) => <Chip key={m.id} label={m.label} on={view.mistake === m.id} color={view.wrong ? WRONG : RIGHT} onPress={() => press({ mistake: m.id })} />)}
              </View>
              {view.mistake ? (
                <View style={[styles.chips, { marginTop: 8 }]}>
                  <Chip label="The mistake" on={view.wrong} color={WRONG} onPress={() => press({ wrong: true })} />
                  <Chip label="Done right" on={!view.wrong} color={RIGHT} onPress={() => press({ wrong: false })} />
                </View>
              ) : null}
            </View>
          ) : null}
          <View style={styles.chips}>
            <Chip label="Slow motion" on={view.slow} onPress={() => press({ slow: !view.slow })} />
            <Chip label="Male" on={view.sex === 'male'} onPress={() => press({ sex: 'male' })} />
            <Chip label="Female" on={view.sex === 'female'} onPress={() => press({ sex: 'female' })} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { borderRadius: 12, overflow: 'hidden', backgroundColor: C.surface },
  web: { flex: 1, backgroundColor: C.surface },
  wait: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderRadius: v2.radius.pill, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 12, paddingVertical: 7 },
});
