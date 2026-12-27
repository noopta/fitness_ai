// How a lift looks: in 3D when it's one we're sure of, else the YouTube video.
// The video is also there to switch to, and takes over if the 3D can't be
// shown. `FormSheet` is the same thing in a sheet, for mid-workout and for a
// form check's faults.

import React, { useState } from 'react';
import { View, Text, ScrollView, StyleSheet, ActivityIndicator, useWindowDimensions } from 'react-native';
import YoutubeIframe from 'react-native-youtube-iframe';
import { demoFor, demoKey } from '@axiom/agent-ui-core';
import { v2, T } from '../theme';
import { TextAction } from '../primitives/TextAction';
import { Sheet } from '../primitives/Sheet';
import { useExerciseVideo } from '../data';
import { ExerciseDemo3D } from './ExerciseDemo3D';
import { useDemoSex } from './useDemoSex';

const C = v2.color;

export function ExerciseVisual({ name, from, mistake }: { name: string; from: string; mistake?: string | null }) {
  const width = useWindowDimensions().width - v2.space.gutter * 2;
  const demo = demoFor(name);
  const [sex, setSex] = useDemoSex();
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(false);
  const in3d = !!demo && !failed && !asked;
  return (
    <View>
      {in3d ? (
        sex ? <ExerciseDemo3D key={demo.id} demo={demo} sex={sex} onSex={setSex} mistake={mistake} width={width} from={from} onFail={() => setFailed(true)} />
          : <View style={[styles.box, { height: Math.round(width * 0.9), backgroundColor: C.surface }]} />
      ) : <Video name={name} width={width} />}
      {in3d && demoKey(demo.name) !== demoKey(name) ? <Text style={[T.caption, { marginTop: 12 }]}>Shown: {demo.name}</Text> : null}
      {demo && !failed ? <TextAction muted arrow={false} size={15} style={{ marginTop: 12 }} onPress={() => setAsked(!asked)}>{asked ? 'See it in 3D' : 'Watch a video'}</TextAction> : null}
    </View>
  );
}

function Video({ name, width }: { name: string; width: number }) {
  const video = useExerciseVideo(name);
  const [failed, setFailed] = useState(false);
  const height = Math.round((width * 9) / 16);
  if (video.isLoading) return <View style={[styles.box, { height }]}><ActivityIndicator color={C.darkMuted} /></View>;
  if (!video.data?.videoId || failed) return <Text style={T.caption}>No video for this one yet.</Text>;
  return (
    <View style={styles.box}>
      <YoutubeIframe height={height} width={width} videoId={video.data.videoId} onError={() => setFailed(true)} webViewProps={{ allowsFullscreenVideo: true }} />
    </View>
  );
}

export function FormSheet({ visible, onClose, name, sub, from, mistake }: { visible: boolean; onClose: () => void; name: string; sub?: string; from: string; mistake?: string | null }) {
  const { height } = useWindowDimensions();
  return (
    <Sheet visible={visible} onClose={onClose} title={name} sub={sub}>
      <ScrollView style={{ maxHeight: height * 0.68 }} showsVerticalScrollIndicator={false}>
        <ExerciseVisual name={name} from={from} mistake={mistake} />
      </ScrollView>
      <TextAction primary arrow={false} onPress={onClose} style={{ marginTop: 18 }}>Done</TextAction>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 12, overflow: 'hidden', backgroundColor: C.ink, alignItems: 'center', justifyContent: 'center' },
});
