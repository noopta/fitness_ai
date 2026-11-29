// Open-form generative UI (render_ui): renders an A2UI 1.0 surface from the
// Axiom catalog with the v2 card language. The server already validated it
// (agent/genui/core.ts); the renderer checks again for what it would load or
// fire (images, actions) and draws nothing it doesn't know.
//
// Inputs write to a local copy of the data model (two-way binding, no
// network). A Button tap resolves its event against that model and goes to
// the thread as a ui-action; the server checks it against the stored surface.
// Design: "Open-form catalog" and "Composed surfaces" on the genui canvas.

import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, Image, StyleSheet, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import {
  getPath, setPath, resolveText, resolveValue, resolveAction, imageAllowed, CATALOG,
  type Surface, type A2uiComponent, type A2uiAction, type DynamicValue, type JsonPrimitive,
} from '@axiom/agent-ui-core';
import { Pressable } from '../../primitives/Pressable';
import { KEYBOARD_DONE_ID } from '../../../components/ui/KeyboardDoneBar';
import { haptics } from '../../haptics';
import { v2 } from '../../theme';
import { K, S } from './tokens';
import { Hero, Sparkline, Bars } from './charts';
import { ChangeValue, Segmented } from './primitives';
import {
  WidgetShell, useWidgetTheme, RingWidget, MeterView, MacroBarsView, ChoiceCards, ChipsView, DialView, HoldButtonView, ScrubberView, StatGridView, TimelineView, EffortScaleView,
  type MacroBarRow,
} from './widgets';
import type { Shell, MacroKey } from '@axiom/agent-ui-core';

interface Ctx { model: Record<string, unknown>; live: boolean; set: (path: string, scope: string, v: unknown) => void; bound: (v: unknown) => string | null; renderNode: (id: string, scope: string) => React.ReactNode }
interface NodeProps { c: A2uiComponent; scope: string; ctx: Ctx }

export interface SurfaceTap { name: string; sourceComponentId: string; context: Record<string, JsonPrimitive>; label: string }

const ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  add: 'add', check: 'checkmark', close: 'close', edit: 'create-outline', event: 'calendar-outline', favorite: 'heart-outline', help: 'help-circle-outline',
  info: 'information-circle-outline', lock: 'lock-closed-outline', person: 'person-outline', play: 'play', refresh: 'refresh', search: 'search',
  settings: 'settings-outline', share: 'share-outline', star: 'star-outline', warning: 'warning-outline', calendarToday: 'today-outline',
  arrowForward: 'arrow-forward', arrowBack: 'arrow-back',
};
const JUSTIFY = { start: 'flex-start', center: 'center', end: 'flex-end', spaceBetween: 'space-between', stretch: 'space-between' } as const;
const ALIGN = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' } as const;
const IMG_H = { avatar: 48, smallFeature: 96, mediumFeature: 160, largeFeature: 220 } as const;

export function SurfaceView({ surface, live, onTap }: { surface: Surface; live: boolean; onTap: (tap: SurfaceTap) => Promise<void> | void }) {
  const [model, setModel] = useState<Record<string, unknown>>(() => surface.dataModel ?? {});
  const [busy, setBusy] = useState<string | null>(null);
  const byId = useMemo(() => new Map(surface.components.map((c) => [c.id, c])), [surface.components]);
  const set = (path: string, scope: string, v: unknown) => setModel((m) => setPath(m, path, v, scope));
  const bound = (v: unknown) => (v && typeof v === 'object' && '@path' in (v as object) ? String((v as { '@path': string })['@path']) : null);

  const tap = async (c: A2uiComponent, scope: string) => {
    if (!live || busy) return;
    const r = resolveAction(c.action as A2uiAction, model, scope);
    const child = byId.get(String(c.child));
    const label = child?.component === 'Text' ? resolveText(child.text as DynamicValue, model, scope) : r.name.replace(/_/g, ' ');
    haptics.light();
    setBusy(c.id);
    try { await onTap({ name: r.name, sourceComponentId: c.id, context: r.context, label }); } finally { setBusy(null); }
  };

  const children = (c: A2uiComponent, scope: string): React.ReactNode[] => {
    const list = c.children as A2uiComponent['children'];
    if (Array.isArray(list)) return list.map((id) => <React.Fragment key={String(id)}>{renderNode(String(id), scope)}</React.Fragment>);
    if (list && typeof list === 'object') {
      const t = list as { componentId: string; path: string };
      const items = getPath(model, t.path, scope);
      if (!Array.isArray(items)) return [];
      const base = t.path.startsWith('/') ? t.path : `${scope}/${t.path}`;
      return items.slice(0, 50).map((_, i) => <React.Fragment key={`${t.componentId}-${i}`}>{renderNode(t.componentId, `${base}/${i}`)}</React.Fragment>);
    }
    return [];
  };

  const renderNode = (id: string, scope: string): React.ReactNode => {
    const c = byId.get(id);
    if (!c || !CATALOG[c.component] || CATALOG[c.component].serverOnly) return null;
    const txt = (v: unknown) => resolveText(v as DynamicValue, model, scope);
    const a11y = c['@accessibility'] as { label?: string } | undefined;
    switch (c.component) {
      case 'Text': {
        const variant = String(c.variant ?? 'body');
        const style = variant === 'h1' ? st.h1 : variant === 'h2' ? st.h2 : variant === 'h3' ? S.askQ : variant === 'caption' ? S.note : st.body;
        return <ThemedText style={style} header={variant.startsWith('h')} muted={variant === 'caption'}>{txt(c.text)}</ThemedText>;
      }
      case 'Image': {
        const url = String(c.url ?? '');
        if (!imageAllowed(url)) return null;
        const h = IMG_H[(c.variant as keyof typeof IMG_H) ?? 'mediumFeature'] ?? 160;
        return <Image source={{ uri: url }} accessibilityLabel={txt(c.description)} resizeMode={c.fit === 'contain' ? 'contain' : 'cover'}
          style={{ height: h, width: c.variant === 'avatar' ? h : '100%', borderRadius: c.variant === 'avatar' ? h / 2 : 20, backgroundColor: K.surface }} />;
      }
      case 'Icon': return ICON[String(c.name)] ? <Ionicons name={ICON[String(c.name)]} size={20} color={K.ink} accessibilityElementsHidden /> : null;
      case 'Row': case 'Column':
        return (
          <View style={{ flexDirection: c.component === 'Row' ? 'row' : 'column', gap: c.component === 'Row' ? 12 : 10, flexWrap: c.component === 'Row' ? 'wrap' : 'nowrap',
            justifyContent: JUSTIFY[c.justify as keyof typeof JUSTIFY] ?? 'flex-start', alignItems: ALIGN[c.align as keyof typeof ALIGN] ?? (c.component === 'Row' ? 'center' : 'stretch') }}>
            {children(c, scope)}
          </View>
        );
      case 'List': {
        const kids = children(c, scope);
        return <View style={c.direction === 'horizontal' ? { flexDirection: 'row', gap: 12 } : undefined}>
          {kids.map((k, i) => <View key={i} style={c.direction === 'horizontal' ? undefined : [st.listRow, i > 0 && st.rowLine]}>{k}</View>)}
        </View>;
      }
      case 'Card': return <View style={st.card}>{renderNode(String(c.child), scope)}</View>;
      case 'Divider': return <View style={c.axis === 'vertical' ? st.vline : st.hline} />;
      case 'Tabs': return <TabsNode c={c} scope={scope} ctx={ctx} />;
      case 'Button': {
        const child = byId.get(String(c.child));
        const label = child?.component === 'Text' ? txt(child.text) : '';
        const variant = String(c.variant ?? 'default');
        const disabled = !live || (!!busy && busy !== c.id);
        return (
          <Pressable onPress={() => void tap(c, scope)} disabled={disabled} accessibilityRole="button" accessibilityLabel={a11y?.label ?? label}
            accessibilityState={{ disabled, busy: busy === c.id }} hitSlop={8}
            style={[variant === 'primary' ? st.primary : variant === 'borderless' ? st.borderless : st.outlined, disabled && { opacity: 0.45 }]}>
            {child && child.component !== 'Text' ? renderNode(child.id, scope) : (
              <Text style={variant === 'primary' ? st.primaryText : variant === 'borderless' ? S.primary : st.outlinedText}>{busy === c.id ? `${label}…` : label}</Text>
            )}
          </Pressable>
        );
      }
      case 'TextField': {
        const path = bound(c.value);
        if (!path) return null;
        return (
          <View style={{ gap: 6 }}>
            <Text style={S.changeKey}>{txt(c.label)}</Text>
            <TextInput value={String(getPath(model, path, scope) ?? '')} onChangeText={(v) => set(path, scope, c.variant === 'number' ? (v === '' ? '' : Number(v.replace(/[^0-9.\-]/g, ''))) : v)}
              editable={live} placeholder={c.placeholder ? txt(c.placeholder) : undefined} placeholderTextColor={K.faint} multiline={c.variant === 'longText'}
              keyboardType={c.variant === 'number' ? 'decimal-pad' : 'default'} inputAccessoryViewID={Platform.OS === 'ios' ? KEYBOARD_DONE_ID : undefined}
              accessibilityLabel={txt(c.label)} maxLength={600} style={st.input} />
          </View>
        );
      }
      case 'CheckBox': {
        const path = bound(c.value);
        if (!path) return null;
        const on = getPath(model, path, scope) === true;
        return (
          <Pressable onPress={() => { if (live) { haptics.select(); set(path, scope, !on); } }} style={st.check} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: !live }}>
            <View style={[st.box, on && st.boxOn]}>{on ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}</View>
            <Text style={S.rowKey}>{txt(c.label)}</Text>
          </Pressable>
        );
      }
      case 'ChoicePicker': {
        const path = bound(c.value);
        if (!path) return null;
        const chosen = (getPath(model, path, scope) as string[] | undefined) ?? [];
        const single = c.variant !== 'multipleSelection';
        return (
          <View>
            {c.label ? <Text style={[S.changeKey, { marginBottom: 6 }]}>{txt(c.label)}</Text> : null}
            {(c.options as { label: DynamicValue; value: string }[]).map((o) => {
              const on = chosen.includes(o.value);
              return (
                <Pressable key={o.value} disabled={!live} style={st.option} accessibilityRole={single ? 'radio' : 'checkbox'} accessibilityState={{ checked: on }}
                  onPress={() => { haptics.select(); set(path, scope, single ? [o.value] : on ? chosen.filter((x) => x !== o.value) : [...chosen, o.value]); }}>
                  <Text style={[S.option, on && { fontFamily: v2.font.semibold }]}>{txt(o.label)}</Text>
                  {on ? <View style={st.dot} /> : null}
                </Pressable>
              );
            })}
          </View>
        );
      }
      case 'Slider': return <StepperNode c={c} scope={scope} ctx={ctx} />;
      case 'DateTimeInput': return <DateNode c={c} scope={scope} ctx={ctx} />;
      case 'Hero': return <Hero cardId={`${surface.surfaceId}-${c.id}`} hero={{ value: txt(c.value), unit: c.unit ? txt(c.unit) : undefined, delta: c.delta ? txt(c.delta) : undefined }} />;
      case 'Sparkline': return <Sparkline cardId={`${surface.surfaceId}-${c.id}`} data={c.points as number[]} />;
      case 'Bars': return <Bars cardId={`${surface.surfaceId}-${c.id}`} bars={{ v: c.values as number[], labels: c.labels as string[] | undefined, hi: typeof c.highlight === 'number' ? c.highlight : undefined }} />;
      case 'KeyValue':
        return (
          <View>
            {(c.rows as { key: DynamicValue; value: DynamicValue; sub?: DynamicValue }[]).map((r, i) => (
              <View key={i} style={[st.kv, i > 0 && st.rowLine]}>
                <View style={{ flex: 1 }}><Text style={S.rowKey}>{txt(r.key)}</Text>{r.sub !== undefined ? <Text style={S.rowSub}>{txt(r.sub)}</Text> : null}</View>
                <Text style={S.rowValue}>{txt(r.value)}</Text>
              </View>
            ))}
          </View>
        );
      case 'Change': return <ChangeValue change={{ key: txt(c.key), from: txt(c.from), to: txt(c.to), note: c.note ? txt(c.note) : undefined }} />;
      // Widget primitives (widgets.tsx).
      case 'Widget':
        return <WidgetShell tone={String(c.tone ?? 'neutral')} shell={(c.shell as Shell) ?? 'raised'} label={c.label ? txt(c.label) : undefined} live={c.live === true && live}>{renderNode(String(c.child), scope)}</WidgetShell>;
      case 'Ring': return <RingWidget rings={c.rings as any} center={c.center ? txt(c.center) : undefined} centerLabel={c.centerLabel ? txt(c.centerLabel) : undefined} />;
      case 'Meter': return <MeterView label={txt(c.label)} value={Number(resolveValue(c.value as DynamicValue, model, scope))} max={c.max as number} unit={c.unit as string | undefined} macro={c.macro as MacroKey | undefined} />;
      case 'MacroBars': return <MacroBarsView rows={c.rows as MacroBarRow[]} />;
      case 'ChoiceCard': {
        const path = bound(c.value);
        if (!path) return null;
        const cur = (getPath(model, path, scope) as string[] | undefined)?.[0] ?? null;
        return <ChoiceCards options={c.options as any} value={cur} live={live} onPick={(v) => set(path, scope, [v])} />;
      }
      case 'Chips': {
        const path = bound(c.value);
        if (!path) return null;
        const cur = (getPath(model, path, scope) as string[] | undefined) ?? [];
        return <ChipsView label={c.label ? txt(c.label) : undefined} options={c.options as any} value={Array.isArray(cur) ? cur : []} multi={c.multi === true} live={live} onChange={(v) => set(path, scope, v)} />;
      }
      case 'Dial': {
        const path = bound(c.value);
        if (!path) return null;
        return <DialView label={txt(c.label)} value={Number(getPath(model, path, scope))} min={typeof c.min === 'number' ? c.min : 0} max={c.max as number}
          step={typeof c.step === 'number' && c.step > 0 ? c.step : 1} unit={c.unit as string | undefined} presets={c.presets as number[] | undefined} live={live} onChange={(n) => set(path, scope, n)} />;
      }
      case 'EffortScale': {
        const path = bound(c.value);
        if (!path) return null;
        return <EffortScaleView label={txt(c.label)} value={Number(getPath(model, path, scope))} min={typeof c.min === 'number' ? c.min : 1} max={typeof c.max === 'number' ? c.max : 10}
          words={c.words as string[] | undefined} live={live} onChange={(n) => set(path, scope, n)} />;
      }
      case 'HoldButton': {
        const child = byId.get(String(c.child));
        const label = child?.component === 'Text' ? txt(child.text) : '';
        return <HoldButtonView label={label} live={live && (!busy || busy === c.id)} busy={busy === c.id} onDone={() => void tap(c, scope)} />;
      }
      case 'Scrubber': return <ScrubberView series={c.series as any} labels={c.labels as string[] | undefined} unit={c.unit as string | undefined} marker={c.marker as any} tone={c.tone as string | undefined} />;
      case 'StatGrid': return <StatGridView stats={c.stats as any} />;
      case 'Timeline': return <TimelineView steps={c.steps as any} tone={c.tone as string | undefined} />;
      default: return null;
    }
  };

  const ctx: Ctx = { model, live, set, bound, renderNode };
  return <View style={{ gap: 14 }}>{renderNode('root', '')}</View>;
}


const st = StyleSheet.create({
  h1: { fontFamily: v2.font.bold, fontSize: 34, lineHeight: 39, letterSpacing: -0.68, color: K.ink },
  h2: { fontFamily: v2.font.semibold, fontSize: 24, lineHeight: 30, letterSpacing: -0.48, color: K.ink },
  body: { fontFamily: v2.font.regular, fontSize: 15, lineHeight: 22.5, color: K.ink },
  card: { borderWidth: 1, borderColor: K.hairline, borderRadius: 16, padding: 14, gap: 10 },
  hline: { height: 1, backgroundColor: K.hairline },
  vline: { width: 1, alignSelf: 'stretch', backgroundColor: K.hairline },
  listRow: { minHeight: 44, justifyContent: 'center', paddingVertical: 10 },
  rowLine: { borderTopWidth: 1, borderTopColor: K.rowLine },
  kv: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  primary: { minHeight: 48, borderRadius: 24, backgroundColor: K.ink, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  primaryText: { fontFamily: v2.font.semibold, fontSize: 15, lineHeight: 20, color: '#fff' },
  outlined: { minHeight: 48, borderRadius: 24, borderWidth: 1, borderColor: K.hairline, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  outlinedText: { fontFamily: v2.font.semibold, fontSize: 15, lineHeight: 20, color: K.ink },
  borderless: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  input: { fontFamily: v2.font.regular, fontSize: 17, lineHeight: 22, color: K.ink, borderBottomWidth: 1, borderBottomColor: K.ink, paddingVertical: 6 },
  check: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 },
  box: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: K.ink, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: K.ink },
  option: { minHeight: 48, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: K.hairline, gap: 12 },
  dot: { marginLeft: 'auto', width: 8, height: 8, borderRadius: 4, backgroundColor: K.crimson },
  stepper: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: K.hairline, alignItems: 'center', justifyContent: 'center' },
});

/** Text that follows the widget's ground (light ink on the hero shell). */
function ThemedText({ style, header, muted, children }: { style: any; header: boolean; muted: boolean; children: React.ReactNode }) {
  const { dark } = useWidgetTheme();
  return <Text style={[style, dark && { color: muted ? '#a1a1aa' : '#fafafa' }]} accessibilityRole={header ? 'header' : 'text'}>{children}</Text>;
}

function TabsNode({ c, scope, ctx }: NodeProps) {
const { model, renderNode } = ctx;
  const tabs = c.tabs as { title: DynamicValue; child: string }[];
  const [i, setI] = useState(0);
  return (
    <View style={{ gap: 14 }}>
      <Segmented options={tabs.map((t) => resolveText(t.title, model, scope))} value={i} onChange={setI} />
      {renderNode(tabs[i]?.child ?? '', scope)}
    </View>
  );
}

// A stepper stands in for a slider: same value range, exact steps, and it works with VoiceOver's adjustable role.
function StepperNode({ c, scope, ctx }: NodeProps) {
const { model, live, set, bound } = ctx;
  const path = bound(c.value);
  if (!path) return null;
  const min = typeof c.min === 'number' ? c.min : 0;
  const max = c.max as number;
  const step = typeof c.steps === 'number' && c.steps > 0 ? (max - min) / c.steps : 1;
  const raw = Number(resolveValue(c.value as DynamicValue, model, scope));
  const v = Number.isFinite(raw) ? Math.min(max, Math.max(min, raw)) : min;
  const to = (n: number) => { if (!live) return; haptics.select(); set(path, scope, Math.round(Math.min(max, Math.max(min, n)) * 100) / 100); };
  const label = c.label ? resolveText(c.label as DynamicValue, model, scope) : '';
  return (
    <View style={st.stepper} accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ min, max, now: v }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} onAccessibilityAction={(e) => to(e.nativeEvent.actionName === 'increment' ? v + step : v - step)}>
      <Text style={[S.rowKey, { flex: 1 }]}>{label}</Text>
      <Pressable onPress={() => to(v - step)} disabled={!live || v <= min} hitSlop={8} style={st.stepBtn} accessibilityElementsHidden><Ionicons name="remove" size={18} color={K.ink} /></Pressable>
      <Text style={[S.rowValue, { minWidth: 36, textAlign: 'center' }]}>{Number.isInteger(v) ? v : v.toFixed(1)}</Text>
      <Pressable onPress={() => to(v + step)} disabled={!live || v >= max} hitSlop={8} style={st.stepBtn} accessibilityElementsHidden><Ionicons name="add" size={18} color={K.ink} /></Pressable>
    </View>
  );
}

function DateNode({ c, scope, ctx }: NodeProps) {
const { model, live, set, bound } = ctx;
  const path = bound(c.value);
  const [open, setOpen] = useState(false);
  if (!path) return null;
  const cur = String(getPath(model, path, scope) ?? '');
  const d = cur ? new Date(cur.length === 10 ? `${cur}T12:00:00` : cur) : new Date();
  const mode = c.enableTime && !c.enableDate ? 'time' : 'date';
  const pick = (_: unknown, picked?: Date) => { setOpen(false); if (picked && live) set(path, scope, mode === 'date' ? picked.toISOString().slice(0, 10) : picked.toISOString()); };
  return (
    <View style={{ gap: 6 }}>
      {c.label ? <Text style={S.changeKey}>{resolveText(c.label as DynamicValue, model, scope)}</Text> : null}
      {Platform.OS === 'ios'
        ? <DateTimePicker value={d} mode={mode} display="compact" onChange={pick} disabled={!live} style={{ alignSelf: 'flex-start' }} />
        : <>
            <Pressable onPress={() => live && setOpen(true)} style={st.input} accessibilityRole="button"><Text style={st.body}>{cur ? resolveText({ '@call': 'formatDate', args: { value: cur } }, {}) : 'Pick a date'}</Text></Pressable>
            {open ? <DateTimePicker value={d} mode={mode} onChange={pick} /> : null}
          </>}
    </View>
  );
}

