// Food capture — the only dark screen in the app.
//
// Photo · Barcode · Describe are one surface, switched by tapping the mode
// labels (no swiping). A 72pt shutter. Photo → the agent identifies items,
// shown as receipts and item rows with grams (tap to fix), totals, one line
// on the gap it fills, `Log it →`. Barcode → a crimson scan line; on
// detection a bottom sheet (28 top radius) with the product, servings and
// `Log it →`. Built on react-native-vision-camera, which the binary already
// links. Every module access is guarded: on a binary without the camera the
// screen explains instead of crashing.
//
// Oct 2026: items always parsed from `items[]`; grams edit is an inline
// TextInput modal (Alert.prompt is iOS-only); rich fields + the itemised
// breakdown ride on the log; the meal slot is fixed at open (tap the header to
// change it). Behind mealPhotoV2: ultra-wide by default with a 0.5×/1× toggle,
// ~1600 px photos, "+ Add photo" (existingItems), "Missed anything?", framing
// nudge and a friendly no-food retake.

import { useProScreen } from '../../src/v2/shell/proGate';
import { captureBus } from '../../src/v2/chat/captureBus';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Alert, Image, ScrollView, TextInput, Modal, KeyboardAvoidingView, Platform } from 'react-native';
import { Pressable } from '../../src/v2/primitives/Pressable';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Animated, { useSharedValue, useAnimatedStyle, withRepeat, withTiming, FadeIn } from 'react-native-reanimated';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as MediaLibrary from 'expo-media-library';
import * as FileSystem from 'expo-file-system/legacy';
import { v2, T } from '../../src/v2/theme';
import { TextAction } from '../../src/v2/primitives/TextAction';
import { Row } from '../../src/v2/primitives/Row';
import { ReceiptList } from '../../src/v2/primitives/Receipt';
import { Sheet } from '../../src/v2/primitives/Sheet';
import { Enter } from '../../src/v2/primitives/Enter';
import { nutritionApi } from '../../src/lib/api';
import { todayStr } from '../../src/lib/localDate';
import { useInvalidate } from '../../src/v2/data';
import { haptics } from '../../src/v2/haptics';
import { lookupReceipt, mealSources, barcodeFactor, barcodeAmountLabel, basisFromProduct, startingGrams, fmtBarcode, foundText, loggedRead, loggedReceipts, type ReceiptVerb, type BarcodeAmount, type PortionUnitKey } from '@axiom/agent-ui-core';
import { PortionSheet, type PortionLogged } from '../../src/v2/food/PortionSheet';
import { ScanOverlay, LoggedStage } from '../../src/v2/food/PortionScan';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NumberSheet } from '../../src/v2/primitives/NumberSheet';
import { SourceLinks } from '../../src/v2/food/SourceLinks';
import { describeWithLookup, liveStep } from '../../src/v2/food/lookup';
import { useAuth } from '../../src/context/AuthContext';
import { richLogFields } from '../../src/components/coach/nutrition/sheets/sheetHelpers';
import { scaleMicros, microFields } from '../../src/v2/food/micros';
import { preparePhoto } from '../../src/components/coach/nutrition/mealPhotoPrep';
import {
  applyEdit, editMode, itemLogFields, itemsFromParse, itemsFromPhoto, itemSubtitle, mealNameFrom, mergeItems,
  toMealPhotoItems, totalsOf, type ReviewItem,
} from '../../src/components/coach/nutrition/mealItems';
import { KEYBOARD_DONE_ID } from '../../src/components/ui/KeyboardDoneBar';
import { track } from '../../src/v2/track';
import { useCostHint } from '../../src/v2/credits';

/** After `Got it.`, the Portion sheet opens on its own. */
const SHEET_OPEN_MS = 900;
const SCAN_MODES = [{ key: 'photo', label: 'Snap' }, { key: 'barcode', label: 'Scan' }, { key: 'describe', label: 'Describe' }];

/** Last amount per barcode (servings or grams), so the next scan starts there. */
const AMOUNT_KEY = 'v2.barcodeAmount.v1';

let vision: any = null;
try { vision = require('react-native-vision-camera'); } catch { vision = null; }

type Mode = 'photo' | 'barcode' | 'describe';
type Item = ReviewItem;
type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
const SLOTS: Slot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

function CaptureScreenInner() {
  // Credits: what a photo analysis costs (null unless a free user with metering on).
  const photoHint = useCostHint('food_photo');
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // cardId: opened from a chat capture card; the logged meal answers that card.
  const params = useLocalSearchParams<{ mode?: string; cardId?: string; slot?: string; mealType?: string }>();
  const [mode, setMode] = useState<Mode>((params.mode as Mode) || 'photo');
  const photoV2 = useAuth().getFeatures().mealPhotoV2;
  // The meal slot is decided once (a param, else the time of day at open) and
  // kept — logging at 15:01 must not silently move lunch to dinner.
  const [slot, setSlot] = useState<Slot>(() => {
    const p = String(params.slot ?? params.mealType ?? '');
    return (SLOTS as string[]).includes(p) ? (p as Slot) : mealType();
  });
  const [raw, setRaw] = useState<any>(null);
  const [extraPhotos, setExtraPhotos] = useState<string[]>([]);
  const [framing, setFraming] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [extra, setExtra] = useState('');
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const invalidate = useInvalidate();
  const camRef = useRef<any>(null);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  // The photo being read right now (Library, today's photos, or a shot): the frame shows it, frozen, instead of the live camera.
  const [readingUri, setReadingUri] = useState<string | null>(null);
  const [log, setLog] = useState<{ verb: ReceiptVerb; text: string }[]>([]);
  const [items, setItems] = useState<Item[] | null>(null);
  const [gap, setGap] = useState<string | null>(null);
  const [product, setProduct] = useState<any>(null);
  // Barcode not found (handoff N-01): the code that missed — opens the three ways forward.
  const [missed, setMissed] = useState<string | null>(null);
  // Scan the label (N-02): the barcode whose nutrition panel the shutter is reading.
  const [labelFor, setLabelFor] = useState<string | null>(null);
  const [servings, setServings] = useState(1);
  // Barcode by grams (Oct 2026): weigh it, type the grams, the macros follow. Remembered per barcode.
  const [amountMode, setAmountMode] = useState<'servings' | 'grams'>('servings');
  const [grams, setGrams] = useState<number | null>(null);
  const [gramsOpen, setGramsOpen] = useState(false);
  const amount: BarcodeAmount = amountMode === 'grams' ? { mode: 'grams', grams } : { mode: 'servings', servings };
  const factor = product ? barcodeFactor(amount, product.servingGrams, servings) : servings;
  useEffect(() => {
    if (!product?.code) return;
    // A new product starts on servings unless this barcode was weighed last time.
    setAmountMode('servings'); setGrams(null);
    void AsyncStorage.getItem(AMOUNT_KEY).then((raw) => {
      const a = (raw ? JSON.parse(raw) : {})[product.code];
      if (a?.mode === 'grams' && a.grams > 0) { setAmountMode('grams'); setGrams(a.grams); }
      else if (a?.mode === 'servings' && a.servings > 0) { setAmountMode('servings'); setServings(a.servings); }
    }).catch(() => {});
  }, [product?.code]);
  // Barcode → Portion sheet (flag barcodePortion): the sheet, its amount across an Undo, and the confirmation.
  const portionOn = useAuth().getFeatures().barcodePortion === true;
  const basis = useMemo(() => (portionOn && product?.raw ? basisFromProduct(product.raw, product.code) : null), [portionOn, product]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [reopenAt, setReopenAt] = useState<{ grams: number; unit: PortionUnitKey } | null>(null);
  const [logged, setLogged] = useState<PortionLogged | null>(null);
  const [undoing, setUndoing] = useState(false);
  useEffect(() => {
    if (!basis) return;
    const t = setTimeout(() => setSheetOpen(true), SHEET_OPEN_MS);
    return () => clearTimeout(t);
  }, [basis]);
  const [busy, setBusy] = useState(false);
  // A branded item is still being looked up: Log and edits wait for it.
  const [lookupPending, setLookupPending] = useState(false);
  const lookupRef = useRef<{ cancelled: boolean } | null>(null);
  const [text, setText] = useState('');
  const scanned = useRef(false);
  const hasCam = !!vision?.Camera;
  const plainDevice = hasCam ? vision.useCameraDevice('back') : null;
  // mealPhotoV2: prefer the multi-camera device so the ultra-wide lens is
  // reachable (0.5×) — a whole table from above fits in frame. Barcode keeps
  // the plain back camera it has always used.
  const multiDevice = hasCam ? vision.useCameraDevice('back', { physicalDevices: ['ultra-wide-angle-camera', 'wide-angle-camera'] }) : null;
  const device = photoV2 && mode === 'photo' && multiDevice ? multiDevice : plainDevice;
  const hasUltraWide = !!(photoV2 && mode === 'photo' && device && Array.isArray(device.physicalDevices)
    && device.physicalDevices.includes('ultra-wide-angle-camera')
    && typeof device.minZoom === 'number' && typeof device.neutralZoom === 'number' && device.minZoom < device.neutralZoom);
  const [lens, setLens] = useState<'uw' | 'wide'>('uw');
  const zoom = hasUltraWide ? (lens === 'uw' ? device.minZoom : device.neutralZoom) : undefined;
  const perm = hasCam ? vision.useCameraPermission() : { hasPermission: false, requestPermission: async () => false };
  useEffect(() => { if (hasCam && !perm.hasPermission) void perm.requestPermission(); }, [hasCam]); // eslint-disable-line react-hooks/exhaustive-deps

  // Always the same hooks on every render: calling useCodeScanner only in barcode
  // mode crashed the screen ("Should have a queue") whenever the mode changed —
  // e.g. the switch to the label photo after a miss (14 Oct 2026). The scanner is
  // attached to the camera only in barcode mode instead.
  const modeRef = useRef(mode); modeRef.current = mode;
  const codeScanner = hasCam ? vision.useCodeScanner({
    codeTypes: ['ean-13', 'ean-8', 'upc-a', 'upc-e', 'code-128'],
    onCodeScanned: (codes: any[]) => {
      if (modeRef.current !== 'barcode' || scanned.current || busy) return;
      const c = codes?.[0]?.value; if (!c) return;
      scanned.current = true;
      void lookup(String(c));
    },
  }) : undefined;

  // Normalise any barcode answer (Open Food Facts, a label read, a web hit) to per-serving macros:
  // they all return per100g plus an optional serving size in grams.
  const toProduct = (p: any, code: string, receipts: { verb: any; text: string }[], extra: Record<string, any> = {}) => {
    const grams = Number(p.servingQuantityG ?? p.servingSizeG ?? p.servingGrams ?? p.serving?.grams) || 100;
    const f = grams / 100;
    const base = p.per100g ?? p;
    return {
      // The answer as it came, for the Portion sheet: its own per-gram model reads this.
      raw: { ...p, per100g: base, source: extra.web ? 'web' : extra.label ? 'user_label_scan' : p.source },
      name: p.name, brand: p.brand ?? null, code, receipts, ...extra,
      servingSize: p.servingSize ?? `${grams} g`, servingGrams: grams,
      calories: Math.round((base.calories ?? 0) * f), proteinG: Math.round((base.proteinG ?? 0) * f), carbsG: Math.round((base.carbsG ?? 0) * f), fatG: Math.round((base.fatG ?? 0) * f),
      // Label micros, scaled exactly like the macros above (per 100 g × grams/100).
      micros: Object.keys(scaleMicros(base, f)).length ? scaleMicros(base, f) : scaleMicros(p.nutrients, f),
    };
  };
  // Lookups can take 30 s (the web search); nothing may pop up after the user has left.
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const lookup = async (code: string) => {
    setBusy(true); setLog([{ verb: 'Read', text: `Barcode ${code}` }]);
    try {
      const r: any = await nutritionApi.lookupBarcode(code);
      const p = r?.product ?? r;
      if (!p || (!p.name && !p.per100g && !p.calories)) throw new Error('Not found');
      const src = p.source === 'community' ? 'Read from a label' : 'Open Food Facts';
      setProduct(toProduct(p, code, [{ verb: 'Pulled', text: `${src} — ${code}` }]));
      setLog((l) => [...l, { verb: 'Pulled', text: `${src} — ${p.name ?? code}` }]);
      haptics.success();
    } catch {
      // No dead end: the sheet offers the label, the web, or typing it.
      setLog([]);
      setMissed(code);
    }
    setBusy(false);
  };
  const searchWeb = async (code: string) => {
    setMissed(null); setBusy(true); setLog([{ verb: 'Searched', text: `The web — barcode ${code}` }]);
    try {
      const hit: any = await nutritionApi.webLookupBarcode(code);
      if (!hit?.name) throw new Error('none');
      const s = hit.sources?.[0];
      let host: string | null = s?.title ?? null;
      if (!host && s?.uri) { try { host = new URL(s.uri).hostname.replace(/^www\./, ''); } catch { host = null; } }
      setProduct(toProduct(hit, code, [{ verb: 'Pulled', text: host ? `Pulled · ${host}` : 'Found on the web' }], { web: true }));
      setLog([]);
      haptics.success();
    } catch {
      setLog([]);
      if (!mounted.current) return;
      Alert.alert('Nothing on the web either', 'Scan the nutrition label, or type it in.', [
        { text: 'Scan the label', onPress: () => startLabel(code) },
        { text: 'Type it', onPress: () => typeIt() },
        { text: 'Cancel', style: 'cancel', onPress: () => { scanned.current = false; } },
      ]);
    }
    setBusy(false);
  };
  const startLabel = (code: string) => { setMissed(null); setLabelFor(code); setMode('photo'); };
  const typeIt = () => { setMissed(null); router.replace({ pathname: '/(v2)/food-search', params: params.cardId ? { from: 'chat' } : {} } as any); };
  const readLabel = async (code: string, b64: string) => {
    setLog([{ verb: 'Read', text: 'Nutrition label' }]);
    const r: any = await nutritionApi.scanNutritionLabel(code, b64, 'image/jpeg');
    if (!r?.per100g && !r?.calories) throw new Error('I couldn\'t read that label — try again, flat and in focus.');
    setProduct(toProduct(r, code, [
      { verb: 'Read', text: `Label${r.servingSize ? ` · per ${r.servingSize}` : ''}` },
      { verb: 'Saved', text: `Barcode ${code}` },
    ], { label: true }));
    setLabelFor(null); setMode('barcode'); setLog([]);
    haptics.success();
  };

  // mealPhotoV2 "+ Add photo" (declared here: the strip below hides while it's on).
  const [addPhotoMode, setAddPhotoMode] = useState(false);
  // N-03: today's photos as a strip, first — only when the library is already shared with the app.
  const [todayPhotos, setTodayPhotos] = useState<TodayPhoto[]>([]);
  useEffect(() => {
    if (mode !== 'photo' || labelFor || addPhotoMode) return;
    let live = true;
    void (async () => {
      try {
        const perm = await MediaLibrary.getPermissionsAsync();
        if (!perm.granted) return;
        const start = new Date(); start.setHours(0, 0, 0, 0);
        const page = await MediaLibrary.getAssetsAsync({ first: 12, mediaType: 'photo', sortBy: [[MediaLibrary.SortBy.creationTime, false]], createdAfter: start.getTime() });
        // iOS hands back ph:// URLs, which RN's Image can't draw (21 Oct 2026: the strip was
        // grey squares). The local file path draws; photos only in iCloud are skipped, not downloaded.
        const shown = Platform.OS === 'ios'
          ? await Promise.all(page.assets.map(async (a) => {
              try { const info = await MediaLibrary.getAssetInfoAsync(a, { shouldDownloadFromNetwork: false }); return info.localUri ? { id: a.id, uri: info.localUri, at: a.creationTime } : null; } catch { return null; }
            }))
          : page.assets.map((a) => ({ id: a.id, uri: a.uri, at: a.creationTime }));
        if (live) setTodayPhotos(shown.filter((x): x is TodayPhoto => !!x));
      } catch { /* no library access in this binary — the Library button still works */ }
    })();
    return () => { live = false; };
  }, [mode, labelFor, addPhotoMode]);

  const snap = async () => {
    if (!camRef.current || busy) return;
    setBusy(true); haptics.light();
    let uri: string;
    try {
      const photo = await camRef.current.takePhoto({ flash: 'off', enableShutterSound: false });
      uri = photo?.path?.startsWith('file://') ? photo.path : `file://${photo.path}`;
    } catch (e: any) { Alert.alert('Couldn\'t take the photo', e?.message ?? 'Try again.'); setBusy(false); return; }
    await analyze(uri);
  };

  // N-03: a photo from the library (most meals are logged after you eat) goes through the same read.
  const fromLibrary = async () => {
    if (busy) return;
    haptics.select();
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: false });
      if (r.canceled || !r.assets?.[0]?.uri) return;
      setBusy(true);
      await analyze(r.assets[0].uri);
    } catch (e: any) { Alert.alert('Couldn\'t open your photos', e?.message ?? ''); setBusy(false); }
  };
  const fromAsset = async (a: TodayPhoto) => {
    if (busy) return;
    haptics.select(); setBusy(true);
    try {
      const info = await MediaLibrary.getAssetInfoAsync(a.id);
      const uri = info.localUri ?? a.uri;
      await analyze(uri);
    } catch (e: any) { Alert.alert('Couldn\'t read that photo', e?.message ?? ''); setBusy(false); }
  };

  /** Read a plate (or a label) from a local photo. Expects busy already set; clears it. */
  const analyze = async (uri: string) => {
    const started = Date.now();
    track('food_photo_started', { label: !!labelFor });
    setReadingUri(uri);
    try {
      if (labelFor) {
        const small = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: 1280 } }], { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG, base64: true });
        await readLabel(labelFor, small.base64 ?? (await FileSystem.readAsStringAsync(small.uri, { encoding: 'base64' as any })));
        setReadingUri(null); setBusy(false);
        return;
      }
      let b64: string;
      if (photoV2) {
        const prepared = await preparePhoto(uri);
        if (!prepared) throw new Error('Could not read that photo.');
        setPhotoUri(prepared.uri);
        b64 = prepared.base64;
      } else {
        const small = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: 1024 } }], { compress: 0.72, format: ImageManipulator.SaveFormat.JPEG, base64: true });
        setPhotoUri(small.uri);
        b64 = small.base64 ?? (await FileSystem.readAsStringAsync(small.uri, { encoding: 'base64' as any }));
      }
      setLog([{ verb: 'Read', text: 'Photo' }]);
      const r: any = photoV2
        ? await nutritionApi.analyzePhotos({ images: [{ base64: b64, mimeType: 'image/jpeg' }] })
        : await nutritionApi.analyzePhoto(b64, 'image/jpeg');
      if (photoV2 && (r?.noFoodDetected || r?.meal?.noFoodDetected)) {
        Alert.alert('No food spotted', 'Try again from above with the whole plate — and any sides or drinks — in frame.');
        setPhotoUri(null); setLog([]); setReadingUri(null); setBusy(false);
        return;
      }
      const its: Item[] = itemsFromPhoto(r);
      track('food_photo_read', { ms: Date.now() - started, items: its.length });
      setRaw(r?.meal ?? r);
      setFraming(photoV2 && typeof (r?.meal ?? r)?.framingWarning === 'string' ? (r?.meal ?? r).framingWarning || null : null);
      setLog((l) => [...l, { verb: 'Read', text: `Photo — ${its.length} item${its.length === 1 ? '' : 's'}` }, { verb: 'Searched', text: `${its.map((i) => i.name).slice(0, 3).join(', ')}${its.length > 3 ? '…' : ''}` }, { verb: 'Checked', text: `Portions from plate size — ${its.reduce((s, i) => s + i.calories, 0)} kcal` }]);
      setItems(its);
      setGap(r?.gap ?? r?.note ?? null);
      haptics.success();
    } catch (e: any) {
      track('food_photo_failed', { ms: Date.now() - started });
      Alert.alert(labelFor ? 'Couldn\'t read the label' : 'Couldn\'t read the plate', e?.message ?? (labelFor ? 'Try again, flat and in focus.' : 'Try again with the whole plate in frame.'));
      setPhotoUri(null); setLog([]);
    }
    setReadingUri(null);
    setBusy(false);
  };

  const logPhoto = async () => {
    if (!items?.length || busy || lookupPending) return;
    setBusy(true);
    const tot = items.reduce((a, i) => ({ calories: a.calories + i.calories, proteinG: a.proteinG + i.proteinG, carbsG: a.carbsG + i.carbsG, fatG: a.fatG + i.fatG }), { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 });
    try {
      const fromPhoto = !!raw && !!photoUri;
      const m: any = await nutritionApi.logMeal({
        date: todayStr(),
        name: (raw?.name && items.length === 1 ? String(raw.name) : mealNameFrom(items)).slice(0, 200),
        mealType: slot,
        calories: Math.round(tot.calories), proteinG: Math.round(tot.proteinG), carbsG: Math.round(tot.carbsG), fatG: Math.round(tot.fatG),
        // confidence → parseConfidence, ingredients, micronutrients…
        ...richLogFields(raw, fromPhoto ? 'photo' : 'text'),
        // …then the itemised breakdown (what the user actually confirmed).
        ...itemLogFields(items) as any,
      });
      track('food_logged', { path: 'photo', items: items.length });
      await invalidate.afterMeal(); haptics.success(); captureBus.done(params.cardId, m?.id ? [m.id] : []); router.back();
    } catch (e: any) { Alert.alert('Couldn\'t log', e?.message ?? ''); }
    setBusy(false);
  };
  const logProduct = async () => {
    if (!product || busy) return;
    setBusy(true);
    const k = (v: any) => Math.round((Number(v) || 0) * factor);
    try {
      const weighed = amountMode === 'grams' && grams ? ` · ${barcodeAmountLabel(amount)}` : '';
      const m: any = await nutritionApi.logMeal({ date: todayStr(), name: `${product.name}${product.brand ? ` · ${product.brand}` : ''}${weighed}`, mealType: slot, calories: k(product.calories), proteinG: k(product.proteinG), carbsG: k(product.carbsG), fatG: k(product.fatG), ...microFields(product.micros, factor), source: 'barcode', barcode: product.code } as any);
      void AsyncStorage.getItem(AMOUNT_KEY).then((raw) => AsyncStorage.setItem(AMOUNT_KEY, JSON.stringify({ ...(raw ? JSON.parse(raw) : {}), [product.code]: amount }))).catch(() => {});
      // A web answer the user just logged is confirmed for everyone who scans that code next.
      if (product.web) void nutritionApi.confirmWebBarcode(product.code).catch(() => {});
      track('food_logged', { path: 'barcode', amount: amountMode, web: !!product.web });
      await invalidate.afterMeal(); haptics.success(); captureBus.done(params.cardId, m?.id ? [m.id] : []); router.back();
    } catch (e: any) { Alert.alert('Couldn\'t log', e?.message ?? ''); }
    setBusy(false);
  };
  const onPortionLogged = async (r: PortionLogged) => {
    if (!basis) return;
    setSheetOpen(false);
    if (product?.web) void nutritionApi.confirmWebBarcode(product.code).catch(() => {});
    track('food_logged', { path: 'barcode', amount: r.unit, web: !!product?.web, again: !!basis.lastGrams });
    await invalidate.afterMeal();
    // From a chat capture card, the card is the confirmation.
    if (params.cardId) { captureBus.done(params.cardId, r.mealId ? [r.mealId] : []); router.back(); return; }
    setLogged(r);
  };
  const resetScan = () => { setProduct(null); setSheetOpen(false); setReopenAt(null); setLogged(null); scanned.current = false; setLog([]); };
  // Undo deletes the meal and reopens the sheet at the same amount.
  const undoLogged = async () => {
    if (!logged || undoing) return;
    setUndoing(true);
    try {
      if (logged.mealId) await nutritionApi.deleteMeal(logged.mealId);
      await invalidate.afterMeal();
      haptics.light();
      track('food_log_undone', { path: 'barcode' });
      setReopenAt({ grams: logged.grams, unit: logged.unit });
      setLogged(null);
      setSheetOpen(true);
    } catch (e: any) { Alert.alert('Couldn\'t undo', e?.message ?? ''); }
    setUndoing(false);
  };
  const describe = async () => {
    const t = text.trim(); if (!t || busy) return;
    track('food_describe_started', { length: t.length });
    const read = { verb: 'Read' as const, text: `“${t}”` };
    setBusy(true); setLog([read]);
    try {
      // The estimate shows at once; branded items keep checking (your scans, food
      // databases, the web) with each step on screen, and Log waits for them.
      let estKcal = 0;
      const sig = { cancelled: false };
      lookupRef.current = sig;
      const parsed: any = await describeWithLookup(t, ({ estimate, steps, pending }) => {
        if (sig.cancelled) return;
        const its0 = itemsFromParse(estimate, t);
        estKcal = its0.reduce((n, i) => n + i.calories, 0);
        if (pending) { setRaw(estimate?.meal ?? estimate); setItems(its0); setBusy(false); }
        setLookupPending(pending);
        setLog([read, { verb: 'Computed', text: `Estimate ${Math.round(estKcal)} kcal${pending ? ' — checking before you log' : ''}` }, ...steps]);
      }, sig);
      if (sig.cancelled) { setBusy(false); return; }
      const its: Item[] = itemsFromParse(parsed, t);
      setRaw(parsed?.meal ?? parsed);
      const rc = lookupReceipt(parsed, its.map((i) => i.name).join(', ') || null);
      setItems(its);
      setLog((l) => (parsed?.lookups?.length ? l : [read, { verb: rc.verb, text: rc.text }]));
    } catch (e: any) { Alert.alert('Couldn\'t parse that', e?.message ?? ''); setLog([]); setItems(null); }
    setLookupPending(false);
    setBusy(false);
  };
  // Inline edit sheet — works on Android (Alert.prompt is iOS-only). Grams
  // rescale from per100g when known; otherwise proportionally; with neither,
  // the kcal is edited directly.
  const fixItem = (i: number) => {
    const it = items?.[i];
    if (!it || lookupPending) return;
    setEditIdx(i);
    setEditDraft(editMode(it) === 'grams' ? (it.grams != null ? String(Math.round(it.grams)) : '') : String(it.calories));
  };
  const saveEdit = () => {
    if (editIdx == null) return;
    const i = editIdx;
    if (editDraft.trim()) setItems((arr) => (arr ? arr.map((x, k) => (k === i ? applyEdit(x, editDraft) : x)) : arr));
    setEditIdx(null);
  };
  const removeEdit = () => {
    if (editIdx == null) return;
    const i = editIdx;
    setItems((arr) => (arr ? arr.filter((_, k) => k !== i) : arr));
    setEditIdx(null);
  };

  // mealPhotoV2 — "+ Add photo": shoot another angle of the same meal from
  // the result screen. Goes back to the camera with the list kept; the next
  // shot is sent with existingItems and only new items are appended.
  const snapMore = async () => {
    if (!camRef.current || busy || !items) return;
    setBusy(true); haptics.light();
    try {
      const photo = await camRef.current.takePhoto({ flash: 'off', enableShutterSound: false });
      const uri = photo?.path?.startsWith('file://') ? photo.path : `file://${photo.path}`;
      const prepared = await preparePhoto(uri);
      if (!prepared) throw new Error('Could not read that photo.');
      const r: any = await nutritionApi.analyzePhotos({ images: [{ base64: prepared.base64, mimeType: prepared.mimeType }], existingItems: toMealPhotoItems(items) });
      const meal = r?.meal ?? r;
      const fresh = !r?.noFoodDetected && Array.isArray(meal?.items) ? itemsFromPhoto(r) : [];
      setExtraPhotos((p) => [...p, prepared.uri].slice(-4));
      setFraming(typeof meal?.framingWarning === 'string' ? meal.framingWarning || null : null);
      if (fresh.length) { setItems((cur) => mergeItems(cur ?? [], fresh)); haptics.success(); }
      setNote(fresh.length ? `Added ${fresh.length} item${fresh.length === 1 ? '' : 's'} from the new photo.` : 'Nothing new in that photo.');
      setAddPhotoMode(false);
    } catch (e: any) {
      Alert.alert('Couldn\'t read that photo', e?.message ?? 'Try again.');
    }
    setBusy(false);
  };
  const addMissed = async () => {
    const t = extra.trim(); if (t.length < 3 || adding) return;
    setAdding(true); setNote(null);
    try {
      const parsed: any = await nutritionApi.parseMeal(t);
      setItems((cur) => mergeItems(cur ?? [], itemsFromParse(parsed, t)));
      setExtra(''); haptics.select();
    } catch (e: any) { setNote(e?.message ?? 'Couldn\'t add that.'); }
    setAdding(false);
  };

  const scanLine = useSharedValue(0);
  useEffect(() => { scanLine.value = withRepeat(withTiming(1, { duration: 1400 }), -1, true); }, [scanLine]);
  const lineStyle = useAnimatedStyle(() => ({ top: `${12 + scanLine.value * 76}%` }));
  // A code was read and is being looked up (or its result / miss sheet is up): stop scanning until they rescan.
  const barcodeHeld = mode === 'barcode' && (busy || !!missed || !!product);
  // The new scan: camera full bleed under its own viewfinder, status and modes.
  const portionScan = portionOn && mode === 'barcode' && !labelFor && hasCam && !!perm.hasPermission;
  const tot = useMemo(() => (items ?? []).reduce((a, i) => ({ calories: a.calories + i.calories, proteinG: a.proteinG + i.proteinG, carbsG: a.carbsG + i.carbsG, fatG: a.fatG + i.fatG }), { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }), [items]);
  const time = new Date();
  const header = `${slot.charAt(0).toUpperCase()}${slot.slice(1)} · ${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
  const cycleSlot = () => { haptics.select(); setSlot((s) => SLOTS[(SLOTS.indexOf(s) + 1) % SLOTS.length]); };
  const editing = editIdx != null && items ? items[editIdx] : null;

  // ── Logged: the confirmation, with Undo ────────────────────────────────
  if (logged && basis) {
    return (
      <>
        <StatusBar style="dark" />
        <LoggedStage read={loggedRead(logged.totals, logged.day)} receipts={loggedReceipts(basis, logged.grams, logged.totals)}
          onBack={() => router.back()} onScanAnother={resetScan} onUndo={() => void undoLogged()} />
      </>
    );
  }

  // ── Result: photo / describe identified ────────────────────────────────
  if (items && !addPhotoMode) {
    return (
      <View style={[styles.light, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 }]}>
        <StatusBar style="dark" />
        <View style={styles.top}>
          <Pressable onPress={() => { if (lookupRef.current) lookupRef.current.cancelled = true; setLookupPending(false); setItems(null); setPhotoUri(null); setLog([]); setRaw(null); setExtraPhotos([]); setFraming(null); setNote(null); }} hitSlop={10}><Text style={[T.body, { color: v2.color.muted }]}>← Retake</Text></Pressable>
          <Pressable onPress={cycleSlot} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Meal: ${slot}. Tap to change.`}><Text style={T.caption}>{header} ▾</Text></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingTop: 20 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {photoUri ? <Image source={{ uri: photoUri }} style={styles.thumb} /> : null}
          {extraPhotos.length ? (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              {extraPhotos.map((u) => <Image key={u} source={{ uri: u }} style={styles.miniThumb} />)}
            </View>
          ) : null}
          <View style={{ marginTop: 18 }}><ReceiptList items={log} animate={false} liveIndex={lookupPending ? liveStep(log) : -1} /></View>
          {photoV2 && photoUri ? <Text style={[T.caption, { marginTop: 14 }]}>Photo estimates are a starting point — tap any item to adjust.</Text> : null}
          {photoV2 && framing ? (
            <View style={styles.nudge}>
              <Text style={[T.caption, { flex: 1, color: v2.color.ink }]}>{framing}</Text>
              <TextAction arrow={false} onPress={() => setAddPhotoMode(true)}>Add photo</TextAction>
            </View>
          ) : null}
          <View style={{ marginTop: 22 }}>
            {items.map((it, i) => {
              const sub = itemSubtitle(it);
              return <Row key={it.id} name={it.name} sub={lookupPending ? `${sub ? `${sub} · ` : ''}estimate — checking` : `${sub ? `${sub} · ` : ''}tap to fix`} value={`${it.calories}`} last={i === items.length - 1} onPress={() => fixItem(i)} />;
            })}
          </View>
          {photoV2 ? (
            <View style={styles.missedRow}>
              <TextInput inputAccessoryViewID={KEYBOARD_DONE_ID} value={extra} onChangeText={setExtra} placeholder='Missed anything? "cooked in butter", "latte"' placeholderTextColor={v2.color.placeholder} style={styles.missedInput} returnKeyType="done" onSubmitEditing={() => void addMissed()} editable={!adding && !lookupPending} />
              <TextAction arrow={false} loading={adding} onPress={() => void addMissed()}>+ Add item</TextAction>
            </View>
          ) : null}
          {note ? <Text style={[T.caption, { marginTop: 8 }]}>{note}</Text> : null}
          {!lookupPending ? <SourceLinks sources={mealSources(raw)} style={{ marginTop: 12 }} /> : null}
          <View style={styles.totals}>
            {[[tot.calories, 'kcal', v2.color.ink], [tot.proteinG, 'protein', v2.color.macro.protein], [tot.carbsG, 'carbs', v2.color.macro.carbs], [tot.fatG, 'fat', v2.color.macro.fat]].map(([n, l, c]) => (
              <View key={String(l)}><Text style={[T.hero, { fontSize: 28, lineHeight: 32, letterSpacing: -0.8, color: String(c) }]} numberOfLines={1}>{String(Math.round(Number(n) || 0))}</Text><Text style={T.caption}>{String(l)}</Text></View>
            ))}
          </View>
          {gap ? <Text style={[T.bodyMuted, { marginTop: 14 }]}>{gap}</Text> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 28, marginTop: 28 }}>
            <TextAction primary onPress={() => void logPhoto()} loading={busy || lookupPending} disabled={!items.length || lookupPending}>{lookupPending ? 'Checking…' : 'Log it'}</TextAction>
            {photoV2 && photoUri && hasCam ? <TextAction muted arrow={false} onPress={() => setAddPhotoMode(true)}>+ Add photo</TextAction> : null}
          </View>
        </ScrollView>

        <Modal visible={!!editing} transparent animationType="fade" onRequestClose={() => setEditIdx(null)}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.editScrim}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setEditIdx(null)} />
            {editing ? (
              <View style={[styles.editCard, { paddingBottom: insets.bottom + 20 }]}>
                <Text style={T.headlineSm} numberOfLines={2}>{editing.name}</Text>
                <Text style={[T.caption, { marginTop: 6 }]}>
                  {editMode(editing) === 'grams' ? (editing.per100g ? 'Grams — calories and macros follow exactly.' : 'Grams — macros scale with it.') : 'Calories — no weight known for this one.'}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 14 }}>
                  <TextInput inputAccessoryViewID={KEYBOARD_DONE_ID} value={editDraft} onChangeText={setEditDraft} keyboardType="decimal-pad" autoFocus selectTextOnFocus style={styles.editInput} onSubmitEditing={saveEdit} cursorColor={v2.color.crimson} accessibilityLabel={editMode(editing) === 'grams' ? 'Grams' : 'Calories'} />
                  <Text style={T.body}>{editMode(editing) === 'grams' ? 'g' : 'kcal'}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 28, marginTop: 22 }}>
                  <TextAction primary onPress={saveEdit}>Save</TextAction>
                  <TextAction muted arrow={false} onPress={removeEdit}>Remove item</TextAction>
                </View>
              </View>
            ) : null}
          </KeyboardAvoidingView>
        </Modal>
      </View>
    );
  }

  // ── Camera ─────────────────────────────────────────────────────────────
  return (
    <View style={[styles.dark, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 20 }]}>
      <StatusBar style="light" />
      <View style={styles.top}>
        <Pressable onPress={() => (addPhotoMode ? setAddPhotoMode(false) : router.back())} hitSlop={10}><Text style={[T.body, { color: v2.color.darkMuted }]}>{addPhotoMode ? '← Back' : 'Close'}</Text></Pressable>
        <Text style={[T.caption, { color: v2.color.darkMuted }]}>{labelFor ? 'Nutrition label' : mode === 'barcode' ? 'Barcode' : header}</Text>
      </View>
      <View style={portionScan ? styles.frameFull : styles.frame}>
        {hasCam && device && perm.hasPermission && mode !== 'describe' ? (
          <vision.Camera ref={camRef} style={StyleSheet.absoluteFill} device={device} isActive={!readingUri && !(portionOn && mode === 'barcode' ? sheetOpen : barcodeHeld)} photo={mode === 'photo'} codeScanner={mode === 'barcode' ? codeScanner : undefined} {...(zoom != null ? { zoom } : {})} />
        ) : (
          <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
            {mode === 'describe' ? null : <Text style={[T.body, { color: v2.color.darkMuted, textAlign: 'center' }]}>{hasCam ? 'Camera permission is off. Allow it in Settings, or describe the meal.' : 'This build has no camera module. Describe the meal instead.'}</Text>}
          </View>
        )}
        {readingUri ? <Image source={{ uri: readingUri }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityLabel="The photo being read" /> : null}
        {mode !== 'describe' && !readingUri && !portionScan ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {[['top', 'left'], ['top', 'right'], ['bottom', 'left'], ['bottom', 'right']].map(([y, x]) => (
              <View key={y + x} style={[styles.corner, { [y]: 18, [x]: 18, [`border${y[0].toUpperCase() + y.slice(1)}Width`]: 1.5, [`border${x[0].toUpperCase() + x.slice(1)}Width`]: 1.5 } as any]} />
            ))}
            {mode === 'barcode' && !barcodeHeld ? <Animated.View style={[styles.scanLine, lineStyle]} /> : null}
            {photoV2 && mode === 'photo' ? <View style={styles.plateGuide} /> : null}
          </View>
        ) : null}
        {hasUltraWide && !readingUri ? (
          <View style={styles.lensWrap} pointerEvents="box-none"><View style={styles.lensToggle}>
            {(['uw', 'wide'] as const).map((l) => (
              <Pressable key={l} onPress={() => { haptics.select(); setLens(l); }} hitSlop={6} style={[styles.lensBtn, lens === l && styles.lensBtnOn]} accessibilityRole="button" accessibilityLabel={l === 'uw' ? 'Ultra-wide lens' : 'Standard lens'}>
                <Text style={[T.captionStrong, { color: lens === l ? v2.color.ink : v2.color.darkInk }]}>{l === 'uw' ? '0.5×' : '1×'}</Text>
              </Pressable>
            ))}
          </View></View>
        ) : null}
        {mode === 'describe' ? (
          <View style={{ padding: 24, paddingTop: 40 }}>
            <Text style={[T.headlineSm, { color: v2.color.darkInk }]}>What did you eat?</Text>
            <TextInput inputAccessoryViewID={KEYBOARD_DONE_ID} value={text} onChangeText={setText} placeholder="turkey sandwich and an apple" placeholderTextColor={v2.color.darkMuted} style={[styles.describeInput]} autoFocus multiline cursorColor={v2.color.crimson} onSubmitEditing={() => void describe()} blurOnSubmit returnKeyType="send" />
            <TextAction primary onPress={() => void describe()} loading={busy} style={{ marginTop: 20 }}>Find it</TextAction>
          </View>
        ) : null}
      </View>
      {portionScan ? null : log.length && !product ? <View style={{ marginTop: 14 }}><ReceiptList items={log} tone="dark" liveIndex={busy ? log.length - 1 : -1} /></View> : null}
      {portionScan ? null : <Text style={[T.caption, { color: v2.color.darkMuted, textAlign: 'center', marginTop: 14 }]}>{labelFor ? 'Fit the nutrition panel, flat and in focus. I\'ll read it.' : mode === 'photo' ? (addPhotoMode ? 'Another angle — sides, drinks, anything cut off.' : photoV2 ? 'Shoot from above · include sides & drinks.' : 'Fit the whole plate. I\'ll find what\'s on it.') : mode === 'barcode' ? 'Line the barcode up inside the frame.' : 'A sentence is enough.'}</Text>}
      {portionScan ? null : addPhotoMode ? <View style={{ height: 22 }} /> : <View style={styles.modes}>
        {(['photo', 'barcode', 'describe'] as Mode[]).map((m) => (
          <Pressable key={m} onPress={() => { track('food_capture_mode', { mode: m }); setMode(m); setLabelFor(null); scanned.current = false; setLog([]); }} hitSlop={8}>
            <Text style={[T.captionStrong, { color: mode === m ? v2.color.darkInk : v2.color.darkMuted, textTransform: 'capitalize' }]}>{m}</Text>
          </Pressable>
        ))}
      </View>}
      {mode === 'photo' && !labelFor && !addPhotoMode && todayPhotos.length ? (
        <View style={{ marginTop: 14 }}>
          <Text style={[T.eyebrow, { color: v2.color.darkMuted, marginBottom: 8 }]}>Today’s photos</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {todayPhotos.map((ph) => (
              <Pressable key={ph.id} onPress={() => void fromAsset(ph)} disabled={busy} accessibilityRole="button" accessibilityLabel={`Photo from ${new Date(ph.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}>
                <Image source={{ uri: ph.uri }} style={styles.stripThumb} />
                <Text style={[T.caption, { color: v2.color.darkMuted, fontSize: 11, marginTop: 2 }]}>{new Date(ph.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
      {mode === 'photo' ? (
        <View style={styles.shutterRow}>
          <View style={styles.shutterSide}>
            {!addPhotoMode ? <Pressable onPress={() => void fromLibrary()} disabled={busy} hitSlop={10} accessibilityRole="button" accessibilityLabel="Choose a photo from your library"><Text style={[T.captionStrong, { color: v2.color.darkInk }]}>Library</Text></Pressable> : null}
          </View>
          <Pressable onPress={() => void (addPhotoMode ? snapMore() : snap())} disabled={busy || !hasCam} style={[styles.shutter, { opacity: busy || !hasCam ? 0.4 : 1 }]} accessibilityLabel="Take photo"><View style={styles.shutterInner} /></Pressable>
          <View style={styles.shutterSide}>
            {/* Credits: what a photo analysis costs (free users with metering on only). */}
            {!addPhotoMode && photoHint ? <Text style={[T.caption, { color: v2.color.darkMuted }]}>{photoHint}</Text> : null}
          </View>
        </View>
      ) : portionScan ? null : <View style={{ height: 90 }} />}

      {portionScan ? (
        <ScanOverlay
          locked={!!basis}
          headline={basis ? 'Got it.' : 'Point at a barcode.'}
          receipts={basis
            ? [{ verb: 'Read', text: `Barcode ${fmtBarcode(basis.barcode)}` }, { verb: 'Found', text: foundText(basis) }]
            : busy ? (log.some((l) => l.verb === 'Searched') ? log : [{ verb: 'Reading', text: 'Looking up …' }]) : [{ verb: 'Reading', text: 'Looking for a barcode' }]}
          live={!basis}
          modes={SCAN_MODES} activeMode={mode}
          onMode={(m) => { track('food_capture_mode', { mode: m }); resetScan(); setMode(m as Mode); setLabelFor(null); }}
          onClose={() => router.back()}
          onReview={basis && !sheetOpen ? () => setSheetOpen(true) : undefined}
          onRescan={basis && !sheetOpen ? resetScan : undefined}
        />
      ) : null}

      {product && !portionOn ? (
        <Animated.View entering={FadeIn.duration(300)} style={[styles.sheet, { paddingBottom: insets.bottom + 20 }]}>
          <View style={styles.grabber} />
          <ReceiptList items={product.receipts ?? [{ verb: 'Pulled', text: `Open Food Facts — ${product.code}` }]} animate={false} />
          <Text style={[T.headlineSm, { marginTop: 14 }]}>{product.name ?? 'Product'}</Text>
          {product.brand || product.servingSize ? <Text style={[T.caption, { marginTop: 4 }]}>{[product.brand, product.servingSize].filter(Boolean).join(' · ')}</Text> : null}
          <View style={{ marginTop: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, borderTopWidth: 1, borderBottomWidth: 1, borderColor: v2.color.hairline }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Pressable onPress={() => setAmountMode('servings')} hitSlop={8} accessibilityRole="button" accessibilityState={{ selected: amountMode === 'servings' }}>
                <Text style={amountMode === 'servings' ? T.rowStrong : [T.row, { color: v2.color.muted }]}>Servings</Text>
              </Pressable>
              <Pressable onPress={() => { setAmountMode('grams'); if (!grams) setGramsOpen(true); }} hitSlop={8} accessibilityRole="button" accessibilityState={{ selected: amountMode === 'grams' }}>
                <Text style={amountMode === 'grams' ? T.rowStrong : [T.row, { color: v2.color.muted }]}>Grams</Text>
              </Pressable>
            </View>
            {amountMode === 'servings' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 22 }}>
                <Pressable onPress={() => setServings((s) => Math.max(0.5, s - 0.5))} hitSlop={8}><Text style={T.rowStrong}>−</Text></Pressable>
                <Text style={[T.rowStrong, T.num]}>{servings}</Text>
                <Pressable onPress={() => setServings((s) => s + 0.5)} hitSlop={8}><Text style={T.rowStrong}>+</Text></Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setGramsOpen(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Grams">
                <Text style={[T.rowStrong, T.num]}>{grams ? `${grams} g` : 'Enter grams'}</Text>
              </Pressable>
            )}
          </View>
          <View style={styles.totals}>
            {[[product.calories, 'kcal', v2.color.ink], [product.proteinG, 'protein', v2.color.macro.protein], [product.carbsG, 'carbs', v2.color.macro.carbs], [product.fatG, 'fat', v2.color.macro.fat]].map(([n, l, c]) => (
              <View key={String(l)}><Text style={[T.hero, { fontSize: 28, lineHeight: 32, letterSpacing: -0.8, color: String(c) }]}>{Math.round((Number(n) || 0) * factor)}</Text><Text style={T.caption}>{String(l)}</Text></View>
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 28, alignItems: 'center', marginTop: 22 }}>
            <TextAction primary onPress={() => void logProduct()} loading={busy}>Log it</TextAction>
            <TextAction muted arrow={false} onPress={() => { setProduct(null); scanned.current = false; setLog([]); }}>Rescan</TextAction>
          </View>
        </Animated.View>
      ) : null}

      {sheetOpen && basis ? (
        <PortionSheet basis={basis} grams={reopenAt?.grams ?? startingGrams(basis)} unit={reopenAt?.unit ?? 'g'} slot={slot} onSlot={setSlot}
          onClose={(at) => { setReopenAt(at); setSheetOpen(false); }} onLogged={(r) => void onPortionLogged(r)} />
      ) : null}
      {/* Barcode not found (N-01): three ways forward; whatever gets logged saves the barcode for next time. */}
      <Sheet visible={!!missed} onClose={() => { setMissed(null); scanned.current = false; }} title="I don't know that barcode yet.">
        <ReceiptList items={[{ verb: 'Searched', text: 'Open Food Facts — no match' }]} animate={false} />
        <View style={{ marginTop: 12 }}>
          <Row name="Scan the label" sub="I'll read the nutrition panel" onPress={() => missed && startLabel(missed)} />
          <Row name="Search the web" sub="Find it by name and brand" onPress={() => missed && void searchWeb(missed)} />
          <Row name="Type it" sub="Name and calories" onPress={typeIt} last />
        </View>
        <Text style={[T.caption, { marginTop: 14 }]}>Once it's logged, this barcode is saved for next time.</Text>
      </Sheet>
      {/* Grams on a scale: rides the keyboard (NumberSheet), over the whole screen. */}
      <NumberSheet visible={gramsOpen} title="How many grams?" sub={product?.servingGrams ? `One serving is ${product.servingGrams} g — the macros follow what you weigh.` : 'The macros follow what you weigh.'}
        current={grams ? String(grams) : ''} unit="g" min={1} max={5000} saveLabel="Use this"
        onSubmit={(n) => { setGrams(n); setAmountMode('grams'); setGramsOpen(false); }} onClose={() => { setGramsOpen(false); if (!grams) setAmountMode('servings'); }} />
    </View>
  );
}

function mealType(): 'breakfast' | 'lunch' | 'dinner' | 'snack' {
  const h = new Date().getHours();
  return h < 10 ? 'breakfast' : h < 15 ? 'lunch' : h < 21 ? 'dinner' : 'snack';
}

const styles = StyleSheet.create({
  dark: { flex: 1, backgroundColor: v2.color.cameraGround, paddingHorizontal: v2.space.gutter },
  light: { flex: 1, backgroundColor: v2.color.white, paddingHorizontal: v2.space.gutter },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 32 },
  frame: { flex: 1, marginTop: 18, borderRadius: 20, overflow: 'hidden', backgroundColor: '#161618' },
  frameFull: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, overflow: 'hidden', backgroundColor: v2.color.cameraGround },
  corner: { position: 'absolute', width: 28, height: 28, borderColor: 'rgba(255,255,255,.9)' },
  scanLine: { position: 'absolute', left: 30, right: 30, height: 2, backgroundColor: v2.color.crimson, opacity: 0.9 },
  modes: { flexDirection: 'row', justifyContent: 'center', gap: 32, marginTop: 16 },
  shutter: { width: 72, height: 72, borderRadius: 36, borderWidth: 3, borderColor: 'rgba(255,255,255,.9)', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#fff' },
  thumb: { width: '100%', height: 180, borderRadius: v2.radius.thumb, backgroundColor: v2.color.surface },
  totals: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 22 },
  miniThumb: { width: 56, height: 56, borderRadius: 10, backgroundColor: v2.color.surface },
  nudge: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, backgroundColor: v2.color.surface },
  missedRow: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 16 },
  missedInput: { ...T.body, flex: 1, color: v2.color.ink, borderBottomWidth: 1, borderBottomColor: v2.color.hairline, paddingVertical: 6 },
  editScrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: v2.color.scrim },
  editCard: { backgroundColor: v2.color.white, borderTopLeftRadius: v2.radius.sheet, borderTopRightRadius: v2.radius.sheet, paddingHorizontal: v2.space.gutter, paddingTop: 22 },
  editInput: { ...T.hero, fontSize: 44, lineHeight: 50, letterSpacing: -1, color: v2.color.ink, minWidth: 120, borderBottomWidth: 1, borderBottomColor: v2.color.hairline },
  plateGuide: { position: 'absolute', left: '18%', right: '18%', top: '18%', aspectRatio: 1, borderRadius: 9999, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,.35)' },
  shutterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 18 },
  shutterSide: { flex: 1, alignItems: 'center' },
  stripThumb: { width: 56, height: 56, borderRadius: 8, backgroundColor: '#27272a' },
  lensWrap: { position: 'absolute', bottom: 14, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center' },
  lensToggle: { flexDirection: 'row', gap: 6, backgroundColor: 'rgba(0,0,0,.45)', borderRadius: 999, padding: 4 },
  lensBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  lensBtnOn: { backgroundColor: v2.color.white },
  describeInput: { ...T.body, color: v2.color.darkInk, fontSize: 18, marginTop: 16, minHeight: 60, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,.2)', paddingBottom: 8 },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: v2.color.white, borderTopLeftRadius: v2.radius.sheet, borderTopRightRadius: v2.radius.sheet, paddingHorizontal: v2.space.gutter, paddingTop: 12 },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: v2.color.hairline, marginBottom: 16 },
});

// Pro-only under the direct-entry paywall: free users get the paywall instead.
type TodayPhoto = { id: string; uri: string; at: number };

export default function CaptureScreen() {
  const gated = useProScreen();
  return gated ? null : <CaptureScreenInner />;
}
