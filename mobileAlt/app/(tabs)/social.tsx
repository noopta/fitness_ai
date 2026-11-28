import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, ScrollView, StyleSheet, TouchableOpacity, Alert, RefreshControl,
  Modal, TextInput, Pressable, Image, ActivityIndicator, Dimensions,
} from 'react-native';
import { KeyboardAvoider } from '../../src/components/ui/KeyboardAvoider';
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming, Easing, runOnJS,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Clipboard from 'expo-clipboard';
import { socialApi } from '../../src/lib/api';
import { useAuth } from '../../src/context/AuthContext';
import { useUnits } from '../../src/context/UnitsContext';
import { colors, fontSize, fontWeight, radius, spacing } from '../../src/constants/theme';
import { trackScreen, trackScreenTime, Analytics } from '../../src/lib/analytics';
import { PostCard } from '../../src/components/social/PostCard';
import { FeedItemCard, type FeedItem as ResearchFeedItem } from '../../src/components/social/FeedItemCard';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';
import { FunRefreshIndicator } from '../../src/components/social/FunRefreshIndicator';
import { getCached, setCached, invalidateCache } from '../../src/lib/cache';
import { OverlapMark } from '../../src/components/trainTogether/primitives';

// Train Together entry-card glyph (feature mark in a muted tile)
const TTFeatureMark = () => (
  <View style={{
    width: 40, height: 40, borderRadius: 12, backgroundColor: colors.muted,
    alignItems: 'center', justifyContent: 'center',
  }}>
    <OverlapMark width={24} height={16} color={colors.foreground} variant="solid" />
  </View>
);

// ─── Types ────────────────────────────────────────────────────────────────────

interface PostComment {
  id: string;
  text: string;
  createdAt: string;
  author: { id: string; name: string | null; username: string | null };
}

interface FeedItem {
  id: string;
  sharerId: string;
  sharer: { id: string; name: string | null; username: string | null; avatarBase64: string | null } | null;
  itemType: string;
  payload: any;
  caption?: string | null;
  createdAt: string;
  reactionCount: number;
  likedByMe: boolean;
  commentCount: number;
  comments: PostComment[];
}

interface Friend {
  id: string;
  name: string | null;
  username: string | null;
  avatarBase64?: string | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Interleave research items into a list of post entries (1 research item after
// every 3 posts, remainder appended). Used to keep on-screen research in place
// when a posts-only refresh comes back without research items. Loosely typed to
// match the rest of this file, where the feed array holds `{ kind, data }`
// wrappers accessed via `as any`.
function interleaveResearch(postEntries: any[], researchData: any[]): any[] {
  if (researchData.length === 0) return postEntries;
  const merged: any[] = [];
  let idx = 0;
  let sinceLast = 0;
  for (const entry of postEntries) {
    merged.push(entry);
    sinceLast += 1;
    if (sinceLast >= 3 && idx < researchData.length) {
      merged.push({ kind: 'research', data: researchData[idx++] });
      sinceLast = 0;
    }
  }
  while (idx < researchData.length) {
    merged.push({ kind: 'research', data: researchData[idx++] });
  }
  return merged;
}

// ─── Friend Row ───────────────────────────────────────────────────────────────

function FriendRow({ friend, onMessage }: { friend: Friend; onMessage: () => void }) {
  const raw = friend.avatarBase64;
  const avatarUri = raw ? (raw.startsWith('data:') ? raw : `data:image/jpeg;base64,${raw}`) : null;
  return (
    <View style={styles.card}>
      <View style={styles.cardRow}>
        <View style={styles.avatarCircle}>
          {avatarUri
            ? <Image source={{ uri: avatarUri }} style={{ width: 40, height: 40, borderRadius: 20 }} />
            : <Text style={styles.avatarText}>{((friend.username || friend.name || '?')[0] ?? '?').toUpperCase()}</Text>
          }
        </View>
        <View style={styles.cardContent}>
          <Text style={styles.cardName}>{friend.username ? `@${friend.username}` : (friend.name ?? 'User')}</Text>
          {friend.name && friend.username ? <Text style={styles.cardSub}>{friend.name}</Text> : null}
        </View>
        <TouchableOpacity style={styles.smallButton} activeOpacity={0.8} onPress={onMessage}>
          <Ionicons name="chatbubble-outline" size={14} color={colors.primaryForeground} />
          <Text style={styles.smallButtonText}>Message</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

// ─── New Post Modal ───────────────────────────────────────────────────────────

type PostTab = 'text' | 'image' | 'video';

interface WorkoutEntry {
  name: string;
  sets: string;
  reps: string;
  weight: string;
}

interface NewPostModalProps {
  visible: boolean;
  onClose: () => void;
  onPosted: () => void;
}

function NewPostModal({ visible, onClose, onPosted }: NewPostModalProps) {
  useAuth();
  const { unit } = useUnits();
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  // Initial off-screen position. Uses SCREEN_HEIGHT (not 400) so the sheet
  // is fully below the screen regardless of device height — same reason as
  // the close-animation target below.
  const slideY = useSharedValue(SCREEN_HEIGHT);
  const backdropAlpha = useSharedValue(0);

  const [postTab, setPostTab] = useState<PostTab>('text');
  const [textContent, setTextContent] = useState('');
  const [caption, setCaption] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imagePreviewUri, setImagePreviewUri] = useState<string | null>(null);
  const [showWorkout, setShowWorkout] = useState(false);
  const [workoutTitle, setWorkoutTitle] = useState('');
  const [workoutEntries, setWorkoutEntries] = useState<WorkoutEntry[]>([
    { name: '', sets: '3', reps: '8', weight: '' },
  ]);
  const [visibility, setVisibility] = useState<'friends' | 'public'>('friends');
  const [submitting, setSubmitting] = useState(false);

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: slideY.value }] }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdropAlpha.value }));

  function resetForm() {
    setPostTab('text');
    setTextContent('');
    setCaption('');
    setVideoUrl('');
    setImageBase64(null);
    setImagePreviewUri(null);
    setShowWorkout(false);
    setWorkoutTitle('');
    setWorkoutEntries([{ name: '', sets: '3', reps: '8', weight: '' }]);
    setVisibility('friends');
  }

  function updateWorkoutEntry(index: number, field: keyof WorkoutEntry, value: string) {
    setWorkoutEntries(prev => prev.map((e, i) => i === index ? { ...e, [field]: value } : e));
  }

  function addWorkoutEntry() {
    setWorkoutEntries(prev => [...prev, { name: '', sets: '3', reps: '8', weight: '' }]);
  }

  function removeWorkoutEntry(index: number) {
    setWorkoutEntries(prev => prev.filter((_, i) => i !== index));
  }

  useEffect(() => {
    if (visible) {
      setMounted(true);
      slideY.value = withTiming(0, { duration: 320, easing: Easing.out(Easing.ease) });
      backdropAlpha.value = withTiming(1, { duration: 320 });
    } else if (mounted) {
      resetForm();
      // Use SCREEN_HEIGHT (not a magic 400) so the close animation fully
      // slides the sheet off the bottom regardless of how tall the sheet
      // expanded — the previous 400 left a sliver visible on tall phones.
      slideY.value = withTiming(SCREEN_HEIGHT, { duration: 260, easing: Easing.in(Easing.ease) }, (done) => {
        if (done) runOnJS(setMounted)(false);
      });
      backdropAlpha.value = withTiming(0, { duration: 260 });
    }
  }, [visible]);

  async function pickImage() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'] as any,
      allowsEditing: true,
      quality: 0.7,
      base64: true,
    });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      setImagePreviewUri(asset.uri);
      setImageBase64(asset.base64 ?? null);
    }
  }

  async function handlePost() {
    const validExercises = showWorkout
      ? workoutEntries
          .filter(e => e.name.trim())
          .map(e => ({
            name: e.name.trim(),
            sets: Math.max(parseInt(e.sets, 10) || 1, 1),
            reps: e.reps.trim() || '1',
            weight: parseFloat(e.weight) || 0,
            unit,
          }))
      : [];
    const workoutPayload = validExercises.length > 0
      ? { exercises: validExercises, title: workoutTitle.trim() || undefined }
      : {};

    if (postTab === 'text') {
      if (!textContent.trim()) {
        Alert.alert('Empty post', 'Please write something before posting.');
        return;
      }
      setSubmitting(true);
      try {
        await socialApi.shareItem({
          itemType: 'text',
          payload: { text: textContent.trim(), ...workoutPayload },
          caption: caption.trim() || undefined,
          visibility,
        });
        Analytics.textPostMade();
        Alert.alert('Posted!', 'Your post has been shared.');
        onPosted();
        onClose();
      } catch (err: any) {
        Alert.alert('Post failed', err?.message || 'Could not post. Please try again.');
      } finally {
        setSubmitting(false);
      }
    } else if (postTab === 'image') {
      if (!imageBase64) {
        Alert.alert('No image', 'Please pick an image first.');
        return;
      }
      setSubmitting(true);
      try {
        await socialApi.shareItem({
          itemType: 'media',
          payload: { imageBase64, ...workoutPayload },
          caption: caption.trim() || undefined,
          visibility,
        });
        Analytics.imagePostMade();
        Alert.alert('Posted!', 'Your image has been shared.');
        onPosted();
        onClose();
      } catch (err: any) {
        Alert.alert('Post failed', err?.message || 'Could not post. Please try again.');
      } finally {
        setSubmitting(false);
      }
    } else if (postTab === 'video') {
      if (!videoUrl.trim()) {
        Alert.alert('No URL', 'Please enter a video URL.');
        return;
      }
      setSubmitting(true);
      try {
        await socialApi.shareItem({
          itemType: 'media',
          payload: { videoUrl: videoUrl.trim(), ...workoutPayload },
          caption: caption.trim() || undefined,
          visibility,
        });
        Analytics.videoPostMade();
        Alert.alert('Posted!', 'Your video link has been shared.');
        onPosted();
        onClose();
      } catch (err: any) {
        Alert.alert('Post failed', err?.message || 'Could not post. Please try again.');
      } finally {
        setSubmitting(false);
      }
    }
  }

  if (!mounted) return null;

  const postButtonLabel = postTab === 'image' ? 'Post Image' : postTab === 'video' ? 'Post Video' : 'Post';
  const postButtonDisabled = submitting
    || (postTab === 'image' && !imageBase64)
    || (postTab === 'video' && !videoUrl.trim());

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoider style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View
          style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.40)' }, backdropStyle]}
          pointerEvents="none"
        />
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <Animated.View
          style={[styles.modalSheet, sheetStyle, { paddingBottom: Math.max(spacing.lg, insets.bottom) }]}
        >
            {/* Header — outside ScrollView so it stays fixed */}
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New Post</Text>
              <TouchableOpacity onPress={onClose} style={styles.modalCloseButton} activeOpacity={0.7}>
                <Ionicons name="close" size={22} color={colors.foreground} />
              </TouchableOpacity>
            </View>

            {/* Post type tabs — fixed */}
            <View style={styles.postTabBar}>
              {(['text', 'image', 'video'] as PostTab[]).map((tab) => (
                <TouchableOpacity
                  key={tab}
                  style={[styles.postTab, postTab === tab && styles.postTabActive]}
                  activeOpacity={0.8}
                  onPress={() => setPostTab(tab)}
                >
                  <Text style={[styles.postTabLabel, postTab === tab && styles.postTabLabelActive]}>
                    {tab.charAt(0).toUpperCase() + tab.slice(1)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Scrollable body — KAV handles sheet position; scroll handles content */}
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={styles.modalScrollArea}
            >
              {/* Tap-blocker lives inside scroll content so touches here don't dismiss */}
              <Pressable onPress={() => {}}>
              <View style={styles.modalBody}>
                {/* Tab-specific input */}
                {postTab === 'text' && (
                  <>
                    <TextInput
                      style={styles.textInput}
                      placeholder="What's on your mind?"
                      placeholderTextColor={colors.mutedForeground}
                      multiline
                      value={textContent}
                      onChangeText={setTextContent}
                      maxLength={1000}
                      textAlignVertical="top"
                    />
                    <Text style={styles.charCount}>{textContent.length}/1000</Text>
                  </>
                )}
                {postTab === 'image' && (
                  <>
                    {imagePreviewUri
                      ? <Image source={{ uri: imagePreviewUri }} style={styles.imagePreview} resizeMode="cover" />
                      : null}
                    <TouchableOpacity style={styles.pickImageButton} activeOpacity={0.82} onPress={pickImage}>
                      <Ionicons name="image-outline" size={18} color={colors.foreground} />
                      <Text style={styles.pickImageButtonText}>
                        {imagePreviewUri ? 'Change image' : 'Pick image from library'}
                      </Text>
                    </TouchableOpacity>
                  </>
                )}
                {postTab === 'video' && (
                  <TextInput
                    style={[styles.textInput, styles.textInputSingleLine]}
                    placeholder="Paste a video URL…"
                    placeholderTextColor={colors.mutedForeground}
                    value={videoUrl}
                    onChangeText={setVideoUrl}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                  />
                )}

                {/* Shared caption */}
                <TextInput
                  style={[styles.textInput, styles.textInputSingleLine, styles.captionInput]}
                  placeholder="Add a caption (optional)…"
                  placeholderTextColor={colors.mutedForeground}
                  value={caption}
                  onChangeText={setCaption}
                  maxLength={200}
                />

                {/* ── Audience: Friends (default) vs Public ── */}
                <View style={styles.audienceRow}>
                  {(['friends', 'public'] as const).map((aud) => {
                    const active = visibility === aud;
                    return (
                      <TouchableOpacity
                        key={aud}
                        style={[styles.audienceChip, active && styles.audienceChipActive]}
                        activeOpacity={0.85}
                        onPress={() => setVisibility(aud)}
                      >
                        <Ionicons
                          name={aud === 'public' ? 'earth' : 'people'}
                          size={15}
                          color={active ? colors.primaryForeground : colors.mutedForeground}
                        />
                        <Text style={[styles.audienceChipText, active && styles.audienceChipTextActive]}>
                          {aud === 'public' ? 'Public' : 'Friends'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={styles.audienceHint}>
                  {visibility === 'public'
                    ? 'Anyone on Axiom can see this post.'
                    : 'Only your friends can see this post.'}
                </Text>

                {/* ── Add Workout toggle ── */}
                <TouchableOpacity
                  style={[styles.workoutToggleRow, showWorkout && styles.workoutToggleRowActive]}
                  activeOpacity={0.8}
                  onPress={() => setShowWorkout(v => !v)}
                >
                  <Ionicons name="barbell-outline" size={16} color={showWorkout ? colors.foreground : colors.mutedForeground} />
                  <Text style={[styles.workoutToggleLabel, showWorkout && { color: colors.foreground, fontWeight: fontWeight.semibold }]}>
                    Add workout to post
                  </Text>
                  <Ionicons
                    name={showWorkout ? 'chevron-up' : 'chevron-down'}
                    size={16}
                    color={colors.mutedForeground}
                    style={{ marginLeft: 'auto' }}
                  />
                </TouchableOpacity>

                {showWorkout && (
                  <>
                    <TextInput
                      style={[styles.textInput, styles.textInputSingleLine]}
                      placeholder="Workout title (e.g. Leg Day)…"
                      placeholderTextColor={colors.mutedForeground}
                      value={workoutTitle}
                      onChangeText={setWorkoutTitle}
                      maxLength={60}
                    />
                    {workoutEntries.map((entry, i) => (
                      <View key={i} style={styles.exerciseEntryCard}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <TextInput
                            style={[styles.textInput, styles.textInputSingleLine, { flex: 1 }]}
                            placeholder="Exercise name"
                            placeholderTextColor={colors.mutedForeground}
                            value={entry.name}
                            onChangeText={v => updateWorkoutEntry(i, 'name', v)}
                          />
                          {workoutEntries.length > 1 && (
                            <TouchableOpacity onPress={() => removeWorkoutEntry(i)} style={{ padding: 4 }} activeOpacity={0.7}>
                              <Ionicons name="close-circle" size={20} color={colors.mutedForeground} />
                            </TouchableOpacity>
                          )}
                        </View>
                        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.fieldLabel}>Sets</Text>
                            <TextInput
                              style={[styles.textInput, styles.textInputSingleLine, styles.miniInput]}
                              keyboardType="number-pad"
                              value={entry.sets}
                              onChangeText={v => updateWorkoutEntry(i, 'sets', v)}
                              maxLength={3}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.fieldLabel}>Reps</Text>
                            <TextInput
                              style={[styles.textInput, styles.textInputSingleLine, styles.miniInput]}
                              keyboardType="default"
                              placeholder="8"
                              placeholderTextColor={colors.mutedForeground}
                              value={entry.reps}
                              onChangeText={v => updateWorkoutEntry(i, 'reps', v)}
                              maxLength={6}
                            />
                          </View>
                          <View style={{ flex: 1.4 }}>
                            <Text style={styles.fieldLabel}>Weight ({unit})</Text>
                            <TextInput
                              style={[styles.textInput, styles.textInputSingleLine, styles.miniInput]}
                              keyboardType="decimal-pad"
                              placeholder="0"
                              placeholderTextColor={colors.mutedForeground}
                              value={entry.weight}
                              onChangeText={v => updateWorkoutEntry(i, 'weight', v)}
                              maxLength={6}
                            />
                          </View>
                        </View>
                      </View>
                    ))}
                    <TouchableOpacity style={styles.addExerciseButton} activeOpacity={0.8} onPress={addWorkoutEntry}>
                      <Ionicons name="add" size={16} color={colors.foreground} />
                      <Text style={styles.addExerciseText}>Add Exercise</Text>
                    </TouchableOpacity>
                  </>
                )}

                {/* Post button */}
                <TouchableOpacity
                  style={[styles.postButton, postButtonDisabled && { opacity: 0.5 }]}
                  activeOpacity={0.82}
                  onPress={handlePost}
                  disabled={postButtonDisabled}
                >
                  {submitting
                    ? <ActivityIndicator size="small" color={colors.primaryForeground} />
                    : <Text style={styles.postButtonText}>{postButtonLabel}</Text>}
                </TouchableOpacity>
              </View>
              </Pressable>
            </ScrollView>
        </Animated.View>
      </KeyboardAvoider>
    </Modal>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

function SocialScreenInner() {
  const router = useRouter();
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<'feed' | 'friends'>('feed');

  // Deep-link segment selection (?tab=friends) — used by Train Together's
  // back button so it always lands on its entry point, the Friends tab.
  const { tab: tabParam } = useLocalSearchParams<{ tab?: string }>();
  useEffect(() => {
    if (tabParam === 'friends' || tabParam === 'feed') setActiveTab(tabParam);
  }, [tabParam]);

  // Hide ghost surfaces. PostHog showed 3 Leaderboard and 1 SavedArticles
  // views in 30 days — not worth the nav real estate. The screens are still
  // mounted at /social/saved and /social/leaderboard, just unlinked from the
  // primary surface. Flip these to true after a redesign + re-surface.
  const SHOW_LEADERBOARD_ENTRY = false;
  const SHOW_SAVED_ENTRY = false;

  // Cache keys are scoped per-user — never share entries between accounts.
  const feedCacheKey = user?.id ? `social:feed:${user.id}` : null;
  const friendsCacheKey = user?.id ? `social:friends:${user.id}` : null;
  const savedCacheKey = user?.id ? `social:saved:${user.id}` : null;

  // 30-minute cache. New posts, save toggles, and pull-to-refresh invalidate
  // or force-fetch; otherwise the cached snapshot is what the user sees.
  const FEED_TTL_MS = 30 * 60 * 1000;
  const FRIENDS_TTL_MS = 30 * 60 * 1000;
  const SAVED_TTL_MS = 60 * 60 * 1000;

  const cachedFeed = feedCacheKey ? getCached<{ items: FeedItem[]; exhausted: boolean }>(feedCacheKey, FEED_TTL_MS) : null;
  const cachedFriends = friendsCacheKey ? getCached<Friend[]>(friendsCacheKey, FRIENDS_TTL_MS) : null;
  const cachedSavedIds = savedCacheKey ? getCached<string[]>(savedCacheKey, SAVED_TTL_MS) : null;

  const [feed, setFeed] = useState<FeedItem[]>(cachedFeed?.items ?? []);
  const [friends, setFriends] = useState<Friend[]>(cachedFriends ?? []);
  const [pendingCount, setPendingCount] = useState(0);
  const [unreadDMs, setUnreadDMs] = useState(0);
  const [loadingFeed, setLoadingFeed] = useState(cachedFeed === null);
  const [loadingFriends, setLoadingFriends] = useState(cachedFriends === null);
  const [refreshing, setRefreshing] = useState(false);
  const [postModalVisible, setPostModalVisible] = useState(false);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set(cachedSavedIds ?? []));
  const [exhausted, setExhausted] = useState(cachedFeed?.exhausted ?? false);

  // Twitter-style "N new posts" pill state. We poll a cheap COUNT endpoint
  // every 30s while the screen is mounted. `latestPostAtRef` is the most-recent
  // post timestamp the user has already seen — passed as `?after=...` to the
  // count endpoint. When the user taps the pill we re-fetch the feed and reset.
  const [newPostCount, setNewPostCount] = useState(0);
  const [loadingArticles, setLoadingArticles] = useState(false);
  const latestPostAtRef = useRef<string | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);

  // Virtualization-lite: render the feed in growing windows so opening the tab
  // never synchronously mounts every PostCard at once. Each card is heavy
  // (Reanimated hearts + a lazy per-card image fetch); mounting a whole feed in
  // one commit was freezing the JS thread — all touch dead — for tens of
  // seconds. Render FEED_WINDOW cards first, then grow as the user nears the
  // bottom. Kept on the existing ScrollView (a FlatList migration is the
  // eventual path) so card taps stay reliable.
  const FEED_WINDOW = 6;
  const [visibleCount, setVisibleCount] = useState(FEED_WINDOW);
  // Reset to the first window whenever a freshly-loaded feed replaces the list.
  useEffect(() => { setVisibleCount(FEED_WINDOW); }, [feed]);
  const growFeedWindow = useCallback(() => {
    setVisibleCount((c) => c + FEED_WINDOW);
  }, []);

  // Helper to keep latestPostAtRef in sync with what's currently in the feed.
  const updateLatestPostAt = useCallback((items: FeedItem[]) => {
    // Feed rows are { kind, data } wrappers at runtime.
    const firstPost = (items as any[]).find((it: any) => it.kind === 'post')?.data;
    const createdAt = firstPost?.createdAt;
    if (createdAt) latestPostAtRef.current = createdAt;
  }, []);

  // `force=true` skips the cache and tells the server to bypass its per-user
  // feed cache (?fresh=1). Pull-to-refresh and post-mutation paths use it.
  //
  // Posts-only by default — article fetching is opt-in via the "Get fresh
  // research" button. This is the bug fix for the "feed loads slow" report:
  // pulling articles in-line could block the response for 5-12s when the
  // PubMed cache was exhausted.
  /**
   * Write a card's local change (like, comment) back into the feed that owns it,
   * and into the persisted cache.
   *
   * PostCard keeps a local copy of its item and used to mutate only that. The
   * parent array still said likedByMe:false, so any remount of the card — list
   * virtualisation, switching to Friends and back, revisiting the tab — re-seeded
   * from the stale copy and the like disappeared. The user would then tap again,
   * which toggles the server row OFF, losing the like for real. Verified in the
   * logs: two /react calls per post 30s apart, and zero PostReaction rows left.
   *
   * The cache has to be updated too, or the stale value comes back on next mount.
   */
  const updateFeedItem = useCallback((updated: any) => {
    setFeed(prev => {
      const next = prev.map((entry: any) =>
        entry.kind === 'post' && entry.data?.id === updated.id
          ? { ...entry, data: updated }
          : entry.id === updated.id
            ? updated
            : entry,
      );
      if (feedCacheKey) setCached(feedCacheKey, { items: next, exhausted });
      return next;
    });
  }, [feedCacheKey, exhausted]);

  const loadFeed = useCallback((force = false, opts?: { includeResearch?: boolean }) => {
    // Research articles are part of the default feed shape. Previously the
    // default was false, which meant the initial mount never showed any
    // research — users had to tap the Research button to see them. That
    // contradicted the design intent.
    const includeResearch = opts?.includeResearch ?? true;
    if (!force && feedCacheKey) {
      const cached = getCached<{ items: FeedItem[]; exhausted: boolean }>(feedCacheKey, FEED_TTL_MS);
      if (cached) {
        setFeed(cached.items);
        setExhausted(cached.exhausted);
        setLoadingFeed(false);
        updateLatestPostAt(cached.items);
        return Promise.resolve();
      }
    }
    if (!force) setLoadingFeed(feed.length === 0);
    return socialApi.getFeed({ fresh: force, includeResearch })
      .then((data) => {
        const items = Array.isArray(data) ? data : data.items ?? [];
        const exhaustedFlag = !!data?.exhausted;
        setNewPostCount(0); // we just refreshed — clear the pill
        updateLatestPostAt(items);
        setExhausted(exhaustedFlag);
        // When research is excluded (pull-to-refresh / new-posts pill = fast,
        // posts-only) we must NOT drop the research items already on screen.
        // Re-interleave the existing research set into the fresh post list so
        // a post refresh never wipes the user's research feed.
        setFeed((prev) => {
          let next: any[] = items;
          if (!includeResearch) {
            const existingResearch = (prev as any[])
              .filter((it) => it?.kind === 'research')
              .map((it) => it.data);
            next = interleaveResearch(items, existingResearch);
          }
          if (feedCacheKey) setCached(feedCacheKey, { items: next, exhausted: exhaustedFlag });
          return next;
        });
      })
      .catch(() => socialApi.getSharedFeed()
        .then((data) => {
          const items = (Array.isArray(data) ? data : data.items ?? []).map((item: any) => ({ kind: 'post', data: item }));
          setFeed(items as any);
          updateLatestPostAt(items as any);
          if (feedCacheKey) setCached(feedCacheKey, { items, exhausted: false });
        })
        .catch(() => setFeed([]))
      )
      .finally(() => setLoadingFeed(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedCacheKey, feed.length, updateLatestPostAt]);

  // Fetch articles on demand — called from the "Research" button. Replaces
  // any research items already in the feed with the fresh set (interleaved
  // every 3 posts) instead of appending, so repeated taps don't duplicate
  // the same article. Slow fetches are acceptable here because the user
  // explicitly opted in.
  const loadArticles = useCallback(async () => {
    setLoadingArticles(true);
    Analytics.feedRefreshed('refresh_button');
    try {
      const data = await socialApi.getFeedArticles({ fresh: true });
      const articlesRaw: any[] = Array.isArray(data) ? data : data.items ?? [];

      // Defense in depth: the backend should already exclude seen + dedupe,
      // but if anything slips through we don't want the same article twice.
      const seenIds = new Set<string>();
      const articles = articlesRaw.filter(a => {
        if (!a?.id || seenIds.has(a.id)) return false;
        seenIds.add(a.id);
        return true;
      });

      if (articles.length === 0) {
        // Backend genuinely has nothing to serve (empty DB / network error).
        // The least-recently-viewed rotation means this should be rare — the
        // common "no new stuff" case still returns items.
        Alert.alert(
          'Could not load articles',
          'Please try again in a moment.',
        );
        return;
      }

      // Subtle nudge when the backend signals exhausted — user is rotating
      // through their backlog rather than seeing brand-new content. Skipped
      // when there's unseen new stuff because the toast would feel redundant.
      if (data?.exhausted) {
        Alert.alert(
          "You're caught up",
          "Showing some you've read before. We pull fresh studies daily — check back tomorrow.",
        );
      }

      // Strip out any existing research items first, then interleave the new
      // set. This is what makes Research-button taps idempotent: tapping it
      // three times leaves you with the same one fresh set, not three copies.
      setFeed(prev => {
        // Empty refresh result ≠ "remove everything" — keep what's on screen
        // rather than stripping research down to nothing (seen when the
        // articles endpoint timed out for users with an exhausted pool).
        if (articles.length === 0) return prev;
        const postsOnly = prev.filter((item: any) => item.kind !== 'research');
        const merged: FeedItem[] = [];
        let articleIdx = 0;
        let postsSinceLast = 0;
        for (const item of postsOnly) {
          merged.push(item);
          postsSinceLast += 1;
          if (postsSinceLast >= 3 && articleIdx < articles.length) {
            merged.push({ kind: 'research', data: articles[articleIdx++] } as any);
            postsSinceLast = 0;
          }
        }
        // Any remaining articles go at the end so nothing is lost when there
        // are fewer posts than article slots.
        while (articleIdx < articles.length) {
          merged.push({ kind: 'research', data: articles[articleIdx++] } as any);
        }
        if (feedCacheKey) setCached(feedCacheKey, { items: merged, exhausted: !!data?.exhausted });
        return merged;
      });
    } catch {
      Alert.alert('Could not load research', 'Please try again in a moment.');
    } finally {
      setLoadingArticles(false);
    }
  }, [feedCacheKey]);

  const loadSaved = useCallback((force = false) => {
    if (!force && savedCacheKey) {
      const cached = getCached<string[]>(savedCacheKey, SAVED_TTL_MS);
      if (cached) {
        setSavedIds(new Set(cached));
        return Promise.resolve();
      }
    }
    return socialApi.getSavedArticles()
      .then((data: any) => {
        const items: any[] = Array.isArray(data) ? data : data.items ?? [];
        const ids = items.map(i => i.id);
        setSavedIds(new Set(ids));
        if (savedCacheKey) setCached(savedCacheKey, ids);
      })
      .catch(() => { /* not fatal */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedCacheKey]);

  const handleToggleSave = useCallback(async (articleId: string) => {
    const isSaved = savedIds.has(articleId);
    // Optimistic update + write through to cache so the saved-articles screen
    // and the next visit reflect the new state without a refetch.
    setSavedIds(prev => {
      const next = new Set(prev);
      if (isSaved) next.delete(articleId); else next.add(articleId);
      if (savedCacheKey) setCached(savedCacheKey, Array.from(next));
      return next;
    });
    try {
      if (isSaved) {
        await socialApi.unsaveArticle(articleId);
        Analytics.articleUnsaved(articleId);
      } else {
        await socialApi.saveArticle(articleId);
        Analytics.articleSaved(articleId);
      }
    } catch {
      // Revert on failure
      setSavedIds(prev => {
        const next = new Set(prev);
        if (isSaved) next.add(articleId); else next.delete(articleId);
        if (savedCacheKey) setCached(savedCacheKey, Array.from(next));
        return next;
      });
    }
  }, [savedIds, savedCacheKey]);

  const loadFriends = useCallback((force = false) => {
    if (!force && friendsCacheKey) {
      const cached = getCached<Friend[]>(friendsCacheKey, FRIENDS_TTL_MS);
      if (cached) {
        setFriends(cached);
        setLoadingFriends(false);
        return Promise.resolve();
      }
    }
    if (friends.length === 0) setLoadingFriends(true);
    return socialApi.getFriends().catch(() => [])
      .then((friendsData) => {
        const list = Array.isArray(friendsData) ? friendsData : friendsData.friends ?? [];
        setFriends(list);
        if (friendsCacheKey) setCached(friendsCacheKey, list);
      }).finally(() => setLoadingFriends(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friendsCacheKey, friends.length]);

  const loadNotificationCounts = useCallback(() => {
    return socialApi.getNotificationCounts().then((data) => {
      setPendingCount(data.pendingRequests ?? 0);
      setUnreadDMs(data.unreadMessages ?? 0);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    trackScreen('Social');
    return trackScreenTime('Social');
  }, []);

  useEffect(() => {
    loadFeed();
    loadFriends();
    loadNotificationCounts();
    loadSaved();
  }, [loadFeed, loadFriends, loadNotificationCounts, loadSaved]);

  // Poll for new posts every 30s so the "N new posts" pill stays current.
  // We pause polling when the user has the screen in the background (no point
  // hammering the API). The effect rearms whenever `activeTab` changes back
  // to feed so we don't poll while they're on the Friends tab either.
  useEffect(() => {
    if (activeTab !== 'feed') return;
    let cancelled = false;

    const poll = async () => {
      const after = latestPostAtRef.current;
      if (!after) return;
      try {
        const data = await socialApi.getNewPostCount(after);
        if (!cancelled) setNewPostCount(data?.count ?? 0);
      } catch { /* silent */ }
    };

    poll(); // immediate first check on tab mount
    const id = setInterval(poll, 30_000);
    return () => { cancelled = true; clearInterval(id); };
  }, [activeTab]);

  const handleNewPostsPillTap = useCallback(async () => {
    // Tapping the pill scrolls to top, then fetches fresh posts. Same as a
    // pull-to-refresh but driven by the user spotting the badge.
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    setNewPostCount(0);
    await loadFeed(true, { includeResearch: false });
  }, [loadFeed]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    Analytics.feedRefreshed('pull_to_refresh');
    // Pull-to-refresh forces a posts-only re-fetch from the server. Article
    // fetching is now opt-in via the "Get fresh research" button so pulls
    // stay fast (the article path could take 5-12s on a cold PubMed cache).
    // includeResearch:false keeps the request fast and preserves the research
    // items already on screen (re-interleaved in loadFeed).
    await Promise.all([
      loadFeed(true, { includeResearch: false }),
      loadFriends(true),
      loadNotificationCounts(),
      loadSaved(true),
    ]);
    setRefreshing(false);
  }, [loadFeed, loadFriends, loadNotificationCounts, loadSaved]);

  const handleInvite = async () => {
    try {
      const data = await socialApi.getInviteLink();
      const code = data.code ?? '';
      const link = data.link ?? data.url ?? data.inviteUrl ?? '';
      const textToCopy = code || link;
      if (textToCopy) {
        await Clipboard.setStringAsync(textToCopy);
      }
      Alert.alert(
        'Invite Code Copied!',
        `Your invite code${code ? ` (${code})` : ''} has been copied to your clipboard. Share it with a friend to invite them to Axiom.`,
        [{ text: 'Done' }]
      );
    } catch {
      Alert.alert('Error', 'Could not generate invite code.');
    }
  };

  const handleMessage = (friend: Friend) => {
    router.push(`/social/messages?friendId=${friend.id}&friendName=${encodeURIComponent(friend.username ? `@${friend.username}` : (friend.name ?? 'Friend'))}`);
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      {/* Top bar */}
      <View style={styles.topBar}>
        <Text style={styles.screenTitle}>Social</Text>
        <View style={styles.topBarActions}>
          {SHOW_SAVED_ENTRY && (
            <TouchableOpacity style={styles.iconButton} activeOpacity={0.8} onPress={() => router.push('/social/saved')}>
              <Ionicons name="bookmark-outline" size={22} color={colors.foreground} />
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.iconButton} activeOpacity={0.8} onPress={() => { router.push('/social/messages'); setUnreadDMs(0); }}>
            <Ionicons name="chatbubbles-outline" size={22} color={colors.foreground} />
            {unreadDMs > 0 && (
              <View style={styles.iconBadge}>
                <Text style={styles.iconBadgeText}>{unreadDMs > 9 ? '9+' : unreadDMs}</Text>
              </View>
            )}
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconButton} activeOpacity={0.8} onPress={() => router.push('/groups')}>
            <Ionicons name="people-circle-outline" size={22} color={colors.foreground} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconButton} activeOpacity={0.8} onPress={handleInvite}>
            <Ionicons name="person-add-outline" size={22} color={colors.foreground} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Segment tabs */}
      <View style={styles.segmentBar}>
        <TouchableOpacity
          style={[styles.segmentTab, activeTab === 'feed' && styles.segmentTabActive]}
          activeOpacity={0.8}
          onPress={() => setActiveTab('feed')}
        >
          <Text style={[styles.segmentLabel, activeTab === 'feed' && styles.segmentLabelActive]}>
            Social Feed
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segmentTab, activeTab === 'friends' && styles.segmentTabActive]}
          activeOpacity={0.8}
          onPress={() => setActiveTab('friends')}
        >
          <View style={styles.segmentTabInner}>
            <Text style={[styles.segmentLabel, activeTab === 'friends' && styles.segmentLabelActive]}>
              Friends
            </Text>
            {pendingCount > 0 && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{pendingCount}</Text>
              </View>
            )}
          </View>
        </TouchableOpacity>
      </View>

      <FunRefreshIndicator visible={refreshing} />

      {/* Twitter-style "N new posts" pill — visible only on the feed tab when
          polling has detected new content since the user last refreshed. */}
      {activeTab === 'feed' && newPostCount > 0 && (
        <TouchableOpacity
          style={styles.newPostsPill}
          activeOpacity={0.85}
          onPress={handleNewPostsPillTap}
        >
          <Ionicons name="arrow-up" size={14} color={colors.primaryForeground} />
          <Text style={styles.newPostsPillText}>
            {newPostCount === 1 ? '1 new post' : `${newPostCount} new posts`}
          </Text>
        </TouchableOpacity>
      )}

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        // removeClippedSubviews was here for perf but broke TouchableOpacity
        // taps on feed cards (cards became unclickable after scrolling). The
        // proper perf path is a FlatList virtualization migration — until then
        // keep the cards reliably tappable. scrollEventThrottle is harmless.
        scrollEventThrottle={16}
        onScroll={(e) => {
          // Grow the feed render window as the user nears the bottom, so cards
          // mount in small batches instead of all at once on first paint.
          if (activeTab !== 'feed' || visibleCount >= feed.length) return;
          const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
          if (contentOffset.y + layoutMeasurement.height >= contentSize.height - 800) {
            growFeedWindow();
          }
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="transparent"
            colors={['transparent']}
          />
        }
      >
        {activeTab === 'feed' ? (
          <>
            {/* Action row: New Post (primary) + Get fresh research (secondary).
                Articles are now opt-in so pull-to-refresh stays fast — taps
                here trigger the (potentially slow) PubMed cache fetch. */}
            <View style={styles.feedActionsRow}>
              <TouchableOpacity
                style={[styles.newPostButton, styles.feedActionPrimary]}
                activeOpacity={0.82}
                onPress={() => setPostModalVisible(true)}
              >
                <Ionicons name="add-circle-outline" size={18} color={colors.primaryForeground} />
                <Text style={styles.newPostButtonText}>New Post</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.researchButton}
                activeOpacity={0.82}
                onPress={loadArticles}
                disabled={loadingArticles}
              >
                {loadingArticles ? (
                  <ActivityIndicator size="small" color={colors.foreground} />
                ) : (
                  <Ionicons name="newspaper-outline" size={16} color={colors.foreground} />
                )}
                <Text style={styles.researchButtonText}>
                  {loadingArticles ? 'Loading…' : 'Research'}
                </Text>
              </TouchableOpacity>
            </View>

            {loadingFeed ? (
              <View style={styles.center}>
                <Text style={styles.mutedText}>Loading feed…</Text>
              </View>
            ) : feed.length === 0 ? (
              <View style={styles.center}>
                <Ionicons name="people-outline" size={40} color={colors.mutedForeground} />
                <Text style={styles.emptyTitle}>No activity yet</Text>
                <Text style={styles.emptySubtitle}>Add friends to see their shared workouts and plans here.</Text>
              </View>
            ) : (
              feed.slice(0, visibleCount).map((item: any, index: number) => {
                // Isolate each item: a single malformed post/article can no longer
                // crash the whole feed tab. The boundary also reports the exact
                // error to PostHog (boundary_label social:feed-item) so we can
                // pinpoint the offending field.
                if (item.kind === 'research') {
                  const fi = item.data as ResearchFeedItem;
                  return (
                    <ErrorBoundary key={fi?.id ?? `r${index}`} label="social:feed-item" message="This post couldn't be displayed.">
                      <FeedItemCard
                        item={fi}
                        isSaved={savedIds.has(fi?.id)}
                        onToggleSave={() => handleToggleSave(fi.id)}
                        friends={friends}
                        onShareToFriend={async (friendId, note) => {
                          try {
                            await socialApi.forwardArticle(fi.id, friendId, note);
                            Analytics.articleShared(fi.id);
                          } catch (e: any) {
                            Alert.alert('Could not share', e?.message ?? 'Please try again.');
                          }
                        }}
                      />
                    </ErrorBoundary>
                  );
                }
                const postData = item.kind === 'post' ? item.data : item;
                return (
                  <ErrorBoundary key={postData?.id ?? `p${index}`} label="social:feed-item" message="This post couldn't be displayed.">
                    <PostCard
                      item={postData}
                      currentUserId={user?.id}
                      friends={friends}
                      onItemChange={updateFeedItem}
                    />
                  </ErrorBoundary>
                );
              })
            )}
            {!loadingFeed && visibleCount < feed.length && (
              <View style={styles.center}>
                <ActivityIndicator size="small" color={colors.mutedForeground} />
              </View>
            )}
            {!loadingFeed && exhausted && feed.length > 0 && visibleCount >= feed.length && (
              <View style={styles.center}>
                <Text style={styles.mutedText}>You're all caught up. Tap "Research" above for new articles.</Text>
              </View>
            )}
          </>
        ) : (
          <>
            {/* Friends tab actions */}
            <View style={styles.actionRow}>
              <TouchableOpacity style={styles.actionButton} activeOpacity={0.8} onPress={() => router.push('/social/search')}>
                <Ionicons name="search-outline" size={16} color={colors.primaryForeground} />
                <Text style={styles.actionButtonText}>Find Friends</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionButton, styles.actionButtonSecondary]} activeOpacity={0.8} onPress={handleInvite}>
                <Ionicons name="link-outline" size={16} color={colors.foreground} />
                <Text style={styles.actionButtonTextSecondary}>Invite</Text>
              </TouchableOpacity>
            </View>

            {/* Train Together feature card (spec §00 flow map entry point) */}
            <TouchableOpacity
              style={styles.ttFeatureCard}
              activeOpacity={0.82}
              onPress={() => router.push('/train-together')}
            >
              <TTFeatureMark />
              <View style={{ flex: 1 }}>
                <Text style={styles.ttFeatureTitle}>Train together</Text>
                <Text style={styles.ttFeatureSub}>Find the days your schedules line up — nobody changes their program</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
            </TouchableOpacity>

            {/* Leaderboard CTA */}
            {SHOW_LEADERBOARD_ENTRY && (
              <TouchableOpacity style={styles.leaderboardBanner} activeOpacity={0.8} onPress={() => router.push('/social/leaderboard')}>
                <Text style={styles.leaderboardBannerEmoji}>🏆</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.leaderboardBannerTitle}>Friends Leaderboard</Text>
                  <Text style={styles.leaderboardBannerSub}>See who lifts the most, ranked by estimated 1RM</Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
              </TouchableOpacity>
            )}

            {/* Pending requests prompt */}
            {pendingCount > 0 && (
              <TouchableOpacity style={styles.requestsBanner} activeOpacity={0.8} onPress={() => router.push('/social/search')}>
                <Ionicons name="notifications-outline" size={18} color={colors.warning} />
                <Text style={styles.requestsBannerText}>
                  {pendingCount} pending friend {pendingCount === 1 ? 'request' : 'requests'}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
              </TouchableOpacity>
            )}

            {loadingFriends ? (
              <View style={styles.center}>
                <Text style={styles.mutedText}>Loading friends…</Text>
              </View>
            ) : friends.length === 0 ? (
              <View style={styles.center}>
                <Ionicons name="people-outline" size={40} color={colors.mutedForeground} />
                <Text style={styles.emptyTitle}>No friends yet</Text>
                <Text style={styles.emptySubtitle}>Search for friends or share your invite link to get started.</Text>
              </View>
            ) : (
              friends.map((f) => (
                <FriendRow key={f.id} friend={f} onMessage={() => handleMessage(f)} />
              ))
            )}
          </>
        )}
      </ScrollView>

      {/* New Post Modal */}
      <NewPostModal
        visible={postModalVisible}
        onClose={() => setPostModalVisible(false)}
        onPosted={() => {
          // New post → drop the cached feed snapshot so we don't render stale
          // until the next refresh, and force a fresh fetch right now.
          invalidateCache('social:feed:');
          void loadFeed(true);
        }}
      />
    </SafeAreaView>
  );
}

// Screen-level guard: any render crash on the social tab (a malformed feed item
// that slips past the per-item boundary, bad hook state, a native view with a
// NaN prop, etc.) shows a recoverable fallback instead of taking the whole app
// down, and reports the exact error to PostHog (boundary_label social-screen).
export default function SocialScreen() {
  return (
    <ErrorBoundary label="social-screen" message="The feed hit a snag. Pull to refresh or try again.">
      <SocialScreenInner />
    </ErrorBoundary>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const isSmallScreen = SCREEN_WIDTH < 380;

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: isSmallScreen ? spacing.md : spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  screenTitle: { fontSize: fontSize.xxl, fontWeight: fontWeight.bold, color: colors.foreground },
  topBarActions: { flexDirection: 'row', gap: spacing.sm },
  iconButton: { padding: 6, position: 'relative' },
  iconBadge: {
    position: 'absolute',
    top: 2,
    right: 2,
    backgroundColor: colors.destructive,
    borderRadius: radius.full,
    minWidth: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  iconBadgeText: { fontSize: 10, color: '#fff', fontWeight: fontWeight.bold },

  segmentBar: {
    flexDirection: 'row',
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: '#EFEFEF',
    borderRadius: radius.md,
    padding: 4,
  },
  segmentTab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: radius.sm,
  },
  segmentTabActive: {
    backgroundColor: colors.card,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  segmentTabInner: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  segmentLabel: { fontSize: fontSize.sm, fontWeight: fontWeight.medium, color: colors.mutedForeground },
  segmentLabelActive: { color: colors.foreground, fontWeight: fontWeight.semibold },

  badge: {
    backgroundColor: colors.destructive,
    borderRadius: radius.full,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: { fontSize: fontSize.xs, color: '#fff', fontWeight: fontWeight.bold },

  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingVertical: 32, paddingBottom: spacing.xxl, gap: 24 },

  // Action row: holds New Post (primary) + Research (secondary) side by side.
  feedActionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  feedActionPrimary: {
    flex: 1,
    marginBottom: 0,
  },
  // New Post button
  newPostButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.foreground,
    borderRadius: radius.md,
    paddingVertical: 12,
    marginBottom: spacing.sm,
  },
  newPostButtonText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    color: colors.primaryForeground,
  },
  researchButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  researchButtonText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    color: colors.foreground,
  },
  // Twitter-style "N new posts" pill that floats above the feed.
  newPostsPill: {
    position: 'absolute',
    top: 110, // below the top bar + segment tabs
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.foreground,
    borderRadius: 999,
    zIndex: 20,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  newPostsPillText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    color: colors.primaryForeground,
  },

  // FriendRow card (simpler than PostCard — no shadow treatment needed)
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: isSmallScreen ? spacing.sm : spacing.md,
    backgroundColor: colors.card,
  },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: isSmallScreen ? spacing.xs : spacing.sm },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    backgroundColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: fontSize.base, fontWeight: fontWeight.semibold, color: colors.foreground },
  cardContent: { flex: 1 },
  cardName: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.foreground, flex: 1 },
  cardSub: { fontSize: fontSize.xs, color: colors.mutedForeground, marginTop: 2 },

  smallButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.foreground,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.sm,
  },
  smallButtonText: { fontSize: fontSize.xs, fontWeight: fontWeight.semibold, color: colors.primaryForeground },

  actionRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.foreground,
    paddingVertical: 11,
    borderRadius: radius.md,
  },
  actionButtonSecondary: {
    backgroundColor: colors.muted,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionButtonText: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.primaryForeground },
  actionButtonTextSecondary: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.foreground },

  requestsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.warning,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: colors.card,
  },
  requestsBannerText: { flex: 1, fontSize: fontSize.sm, color: colors.foreground, fontWeight: fontWeight.medium },

  leaderboardBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    backgroundColor: colors.card,
  },
  // Train Together entry card
  ttFeatureCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    backgroundColor: colors.card,
    marginBottom: spacing.sm,
  },
  ttFeatureMark: {
    width: 40, height: 40, borderRadius: 12, backgroundColor: colors.muted,
    alignItems: 'center', justifyContent: 'center',
  },
  ttFeatureTitle: { fontSize: fontSize.base, fontWeight: fontWeight.semibold, color: colors.foreground },
  ttFeatureSub: { fontSize: fontSize.xs, color: colors.mutedForeground, marginTop: 1 },
  leaderboardBannerEmoji: { fontSize: 22 },
  leaderboardBannerTitle: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.foreground },
  leaderboardBannerSub: { fontSize: fontSize.xs, color: colors.mutedForeground, marginTop: 2 },

  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xxl, gap: spacing.md },
  emptyTitle: { fontSize: fontSize.lg, fontWeight: fontWeight.semibold, color: colors.foreground },
  emptySubtitle: { fontSize: fontSize.sm, color: colors.mutedForeground, textAlign: 'center' },
  mutedText: { fontSize: fontSize.sm, color: colors.mutedForeground },

  // ── Modal styles ────────────────────────────────────────────────────────────
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: radius.xxl,
    borderTopRightRadius: radius.xxl,
    // flex:1 gives the inner ScrollView a height to fill. maxHeight caps the
    // sheet so it doesn't cover the status bar. No minHeight — that forced
    // the sheet larger than the available space when the keyboard was up,
    // clipping the header and top of the textarea above the viewport.
    flex: 1,
    maxHeight: SCREEN_HEIGHT * 0.85,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: { fontSize: fontSize.lg, fontWeight: fontWeight.semibold, color: colors.foreground },
  modalCloseButton: { padding: 4 },

  // Post type tab bar
  postTabBar: {
    flexDirection: 'row',
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    backgroundColor: colors.muted,
    borderRadius: radius.md,
    padding: 4,
    gap: 4,
  },
  postTab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: radius.sm,
  },
  postTabActive: {
    backgroundColor: colors.card,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  postTabLabel: { fontSize: fontSize.sm, fontWeight: fontWeight.medium, color: colors.mutedForeground },
  postTabLabelActive: { color: colors.foreground, fontWeight: fontWeight.semibold },

  modalBody: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },

  textInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: fontSize.base,
    color: colors.foreground,
    backgroundColor: colors.background,
    minHeight: 120,
    maxHeight: 160,
  },
  textInputSingleLine: {
    minHeight: 0,
    height: 50,
    paddingVertical: 13,
  },
  captionInput: {
    marginTop: spacing.xs,
    marginBottom: 0,
  },

  charCount: {
    fontSize: fontSize.xs,
    color: colors.mutedForeground,
    textAlign: 'right',
    marginTop: -spacing.xs,
  },

  postButton: {
    backgroundColor: colors.foreground,
    borderRadius: radius.xl,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  postButtonText: {
    fontSize: fontSize.base,
    fontWeight: fontWeight.semibold,
    color: colors.primaryForeground,
  },

  pickImageButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: 14,
    backgroundColor: colors.background,
  },
  pickImageButtonText: { fontSize: fontSize.sm, fontWeight: fontWeight.medium, color: colors.foreground },

  imagePreview: {
    width: '100%',
    height: 180,
    borderRadius: radius.md,
    backgroundColor: colors.muted,
  },

  modalScrollArea: {
    flex: 1,
  },
  audienceRow: { flexDirection: 'row', gap: 8 },
  audienceChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: 10,
    backgroundColor: colors.background,
  },
  audienceChipActive: { backgroundColor: colors.foreground, borderColor: colors.foreground },
  audienceChipText: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.mutedForeground },
  audienceChipTextActive: { color: colors.primaryForeground },
  audienceHint: { fontSize: fontSize.xs, color: colors.mutedForeground, marginTop: 6, marginBottom: 2 },
  workoutToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: 11,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.background,
  },
  workoutToggleRowActive: {
    borderColor: colors.foreground,
    backgroundColor: colors.muted,
  },
  workoutToggleLabel: {
    fontSize: fontSize.sm,
    color: colors.mutedForeground,
    fontWeight: fontWeight.medium,
  },
  exerciseEntryCard: {
    backgroundColor: colors.muted,
    borderRadius: radius.md,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  fieldLabel: {
    fontSize: fontSize.xs,
    color: colors.mutedForeground,
    marginBottom: 4,
    fontWeight: fontWeight.medium,
  },
  miniInput: {
    minHeight: 0,
    height: 44,
    paddingVertical: 0,
    paddingHorizontal: spacing.sm,
    textAlign: 'center',
    fontSize: fontSize.base,
  },
  addExerciseButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: 10,
    backgroundColor: colors.background,
    borderStyle: 'dashed',
  },
  addExerciseText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    color: colors.foreground,
  },

  proGateContainer: {
    alignItems: 'center',
    paddingVertical: spacing.xl,
    gap: spacing.sm,
  },
  proGateTitle: { fontSize: fontSize.lg, fontWeight: fontWeight.semibold, color: colors.foreground },
  proGateSubtitle: { fontSize: fontSize.sm, color: colors.mutedForeground, textAlign: 'center' },
  upgradeButton: {
    marginTop: spacing.sm,
    backgroundColor: colors.foreground,
    borderRadius: radius.xl,
    paddingVertical: 12,
    paddingHorizontal: spacing.xl,
  },
  upgradeButtonText: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, color: colors.primaryForeground },
});
