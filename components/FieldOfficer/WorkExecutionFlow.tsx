import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Image,
  StyleSheet,
  ScrollView,
  Alert,
  Modal,
  ActivityIndicator,
  useColorScheme,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import {
  AlertTriangle,
  Camera,
  MapPin,
  FileText,
  CircleCheck as CheckCircle2,
  RotateCcw,
  X,
  Upload,
  CircleCheck as CheckCircle,
  Navigation,
  Sparkles,
  ShieldCheck,
  Info,
  Plus,
  Trash2,
  Check,
} from 'lucide-react-native';
import * as Location from 'expo-location';
import { BlurView } from 'expo-blur';
import { useMutation } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { WORK_CHECKLIST_POLICY } from 'lib/checklistConfig';
import { PreparedEvidenceImage } from 'lib/evidenceMedia';
import IssueEvidencePickerModal, { SelectedExistingLibraryItem } from './IssueEvidencePickerModal';
import FullScreenImagePreviewModal, { PreviewImageMeta } from './FullScreenImagePreviewModal';

const REWORK_REASONS_MAP = [
  { key: 'photo', label: 'Photo Quality', desc: 'Blurry or unclear evidence photos' },
  { key: 'location', label: 'Wrong Location', desc: 'GPS mismatch with issue site' },
  { key: 'incomplete', label: 'Incomplete Work', desc: 'Resolution not fully completed' },
  { key: 'description', label: 'Poor Description', desc: 'Insufficient resolution details' },
  { key: 'wrong_issue', label: 'Wrong Issue Addressed', desc: 'Different problem was resolved' },
];

interface Coords {
  latitude: number;
  longitude: number;
}

export interface DraftPhotoMeta {
  storageId: string;
  evidenceSource?: string;
  checklistItemId?: string;
  caption?: string;
  attachedAt?: number;
  isReusedReference?: boolean;
}

export interface ResolutionDraftData {
  workCycle?: number;
  beforePhotos?: Id<'_storage'>[];
  afterPhotos?: Id<'_storage'>[];
  beforePhotoUrls?: (string | null)[];
  afterPhotoUrls?: (string | null)[];
  beforePhotoMeta?: DraftPhotoMeta[];
  afterPhotoMeta?: DraftPhotoMeta[];
  beforeLocation?: Coords;
  afterLocation?: Coords;
  beforeSource?: string;
  afterSource?: string;
  notes?: string;
  updatedAt?: number;
}

export type PhotoItemUploadStatus =
  | 'selected'
  | 'preparing'
  | 'uploading'
  | 'uploaded'
  | 'linking'
  | 'attached'
  | 'failed';

export interface VerificationPhotoItem {
  localId: string;
  localUri: string;
  storageId?: string | null;
  evidenceId?: string | null;
  source: string;
  status: PhotoItemUploadStatus;
  error?: string | null;
  checklistItemId?: string | null;
  checklistItemTitle?: string | null;
  caption?: string | null;
  attachedAt?: number;
  isCarryForward?: boolean;
  isReusedReference?: boolean;
}

export function buildResolutionDraftStorageKey(issueId: string, workCycle?: number): string {
  return `citycare_resolution_draft_${issueId}_cycle_${workCycle ?? 1}`;
}

interface LocalResolutionDraft {
  beforeItems?: VerificationPhotoItem[];
  afterItems?: VerificationPhotoItem[];
  beforeLocation?: Coords | null;
  afterLocation?: Coords | null;
  removedCarryForwardBeforeIds?: string[];
  removedCarryForwardAfterIds?: string[];
  notes?: string;
  updatedAt?: number;
}

interface WorkExecutionFlowProps {
  issueId: string;
  userId?: Id<'users'>;
  workCycle?: number;
  canCaptureNewEvidence?: boolean;
  canSubmitResolution?: boolean;
  captureBlockReason?: string;
  submitBlockReason?: string;
  existingDraft?: ResolutionDraftData | null;
  previousWork: {
    beforePhotos: string[];
    beforePhotosId: string[];
    afterPhotos: string[];
    afterPhotosId: string[];
    beforeLocation: Coords;
    afterLocation: Coords;
    notes: string;
    reworkNote?: string;
    reworkReasons?: string[];
  } | null;
  status: string;
  onClose: () => void;
  onRequireWorkCheckIn?: () => void;
  onRequireCheckOut?: () => void;
  onSubmit: (data: {
    beforeImage: string | null;
    afterImage: string | null;
    beforeStorageId?: Id<'_storage'> | null;
    afterStorageId?: Id<'_storage'> | null;
    beforeStorageIds?: Id<'_storage'>[];
    afterStorageIds?: Id<'_storage'>[];
    beforeLocation: Coords | null;
    afterLocation: Coords | null;
    notes: string;
    isBeforeImageReplaced: boolean;
    isAfterImageReplaced: boolean;
    isNotesReplaced: boolean;
  }) => Promise<void> | void;
}

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatShortSourceLabel(source?: string): string {
  switch (source) {
    case 'camera':
      return 'Camera';
    case 'gallery':
      return 'Gallery';
    case 'existing_checklist':
      return 'Checklist';
    case 'rework_carry_forward':
      return 'Prior Cycle';
    case 'existing_verification':
      return 'Existing';
    default:
      return 'Photo';
  }
}

function SectionHeader({
  icon,
  title,
  badge,
  badgeColor,
}: {
  icon: React.ReactNode;
  title: string;
  badge?: string;
  badgeColor?: 'red' | 'teal' | 'green' | 'amber';
}) {
  const isDark = useColorScheme() === 'dark';
  const badgeStyles: Record<string, string> = {
    red: 'bg-rose-500/10 text-rose-500 border-rose-500/20',
    teal: 'bg-teal-500/10 text-teal-500 border-teal-500/20',
    green: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
    amber: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
  };
  const badgeCls = badgeColor ? badgeStyles[badgeColor] : badgeStyles.teal;

  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionHeaderTitle}>
        <LinearGradient
          colors={isDark ? ['#1E293B', '#0F172A'] : ['#F1F5F9', '#E2E8F0']}
          style={styles.sectionIconBox}>
          {icon}
        </LinearGradient>
        <Text style={[styles.sectionTitleText, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>
          {title}
        </Text>
      </View>
      {badge && (
        <View className={`rounded-full border px-3 py-1 ${badgeCls}`}>
          <Text className="text-[10px] font-black uppercase tracking-tighter">{badge}</Text>
        </View>
      )}
    </View>
  );
}

function LocationBlock({
  label,
  coords,
  isCapturing,
}: {
  label: string;
  coords: Coords | null;
  isCapturing: boolean;
}) {
  const isDark = useColorScheme() === 'dark';
  if (isCapturing) {
    return (
      <View style={[styles.locationBox, styles.locationBoxCapturing]}>
        <ActivityIndicator size="small" color="#F59E0B" />
        <View style={{ flex: 1 }}>
          <Text style={styles.locationLabel}>{label}</Text>
          <Text style={styles.locationSubText}>Acquiring High-Precision GPS...</Text>
        </View>
      </View>
    );
  }

  if (coords) {
    return (
      <View style={[styles.locationBox, styles.locationBoxSuccess]}>
        <ShieldCheck color="#10B981" size={18} strokeWidth={2.5} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.locationLabel, { color: '#065F46' }]}>{label} Verified</Text>
          <Text style={[styles.locationSubText, { color: '#059669' }]}>
            {coords.latitude.toFixed(6)}°, {coords.longitude.toFixed(6)}°
          </Text>
        </View>
        <Navigation size={14} color="#10B981" strokeWidth={2.5} />
      </View>
    );
  }

  return (
    <View style={styles.locationBoxPlaceholder}>
      <MapPin color={isDark ? '#475569' : '#94A3B8'} size={18} strokeWidth={2.5} />
      <Text style={[styles.locationPlaceholderText, { color: isDark ? '#64748B' : '#94A3B8' }]}>
        Auto-captured upon adding evidence
      </Text>
    </View>
  );
}

function ChecklistItem({ done, label }: { done: boolean; label: string }) {
  const isDark = useColorScheme() === 'dark';
  return (
    <View style={styles.checklistItem}>
      <LinearGradient
        colors={
          done ? ['#10B981', '#059669'] : isDark ? ['#334155', '#1E293B'] : ['#F1F5F9', '#E2E8F0']
        }
        style={styles.checklistDot}>
        {done && <CheckCircle size={10} color="#FFFFFF" strokeWidth={4} />}
      </LinearGradient>
      <Text
        style={[
          styles.checklistText,
          { color: done ? (isDark ? '#F8FAFC' : '#0F172A') : isDark ? '#475569' : '#94A3B8' },
          done && { fontWeight: '800' },
        ]}>
        {label}
      </Text>
    </View>
  );
}

export default function WorkExecutionFlow({
  issueId,
  userId,
  workCycle,
  canCaptureNewEvidence = true,
  canSubmitResolution = true,
  captureBlockReason,
  submitBlockReason,
  existingDraft,
  previousWork,
  status,
  onClose,
  onRequireWorkCheckIn,
  onRequireCheckOut,
  onSubmit,
}: WorkExecutionFlowProps) {
  const isDark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();
  const isRework = status === 'rework_required';
  const maxBeforePhotos = WORK_CHECKLIST_POLICY.MAX_VERIFICATION_BEFORE_PHOTOS;
  const maxAfterPhotos = WORK_CHECKLIST_POLICY.MAX_VERIFICATION_AFTER_PHOTOS;

  const [beforeItems, setBeforeItems] = useState<VerificationPhotoItem[]>([]);
  const [afterItems, setAfterItems] = useState<VerificationPhotoItem[]>([]);
  const beforeItemsRef = useRef<VerificationPhotoItem[]>([]);
  const afterItemsRef = useRef<VerificationPhotoItem[]>([]);

  const [removedCarryBeforeIds, setRemovedCarryBeforeIds] = useState<string[]>([]);
  const [removedCarryAfterIds, setRemovedCarryAfterIds] = useState<string[]>([]);

  const [manageRole, setManageRole] = useState<'before' | 'after' | null>(null);
  const [selectedManageIds, setSelectedManageIds] = useState<string[]>([]);
  const [isSubmittingFinal, setIsSubmittingFinal] = useState(false);

  const [beforeLocation, setBeforeLocation] = useState<Coords | null>(null);
  const [afterLocation, setAfterLocation] = useState<Coords | null>(null);
  const [notes, setNotes] = useState('');
  const [capturingFor, setCapturingFor] = useState<'before' | 'after' | null>(null);
  const [showImagePicker, setShowImagePicker] = useState<'before' | 'after' | null>(null);
  const [previewState, setPreviewState] = useState<{
    role: 'before' | 'after';
    initialIndex: number;
    images: PreviewImageMeta[];
  } | null>(null);
  const [hasLocationPermission, setHasLocationPermission] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const cancelQueueRef = useRef<{ before: boolean; after: boolean }>({
    before: false,
    after: false,
  });

  const draftStorageKey = buildResolutionDraftStorageKey(issueId, workCycle);
  const draftHydratedRef = useRef(false);
  const noteSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const authorizeUploadMutation = useMutation(api.fieldOfficers.authorizeResolutionUpload);
  const retryUploadUrlMutation = useMutation(api.fieldOfficers.retryResolutionUploadUrl);
  const attachEvidenceMutation = useMutation(api.fieldOfficers.attachResolutionEvidence);
  const selectMultipleExistingMutation = useMutation(
    api.fieldOfficers.selectMultipleExistingEvidenceForVerification
  );
  const removeDraftEvidenceMutation = useMutation(
    api.fieldOfficers.removeVerificationDraftEvidence
  );
  const saveDraftMutation = useMutation(api.fieldOfficers.saveResolutionDraft);

  const persistLocalDraft = useCallback(
    async (patch: Partial<LocalResolutionDraft>) => {
      try {
        const raw = await AsyncStorage.getItem(draftStorageKey);
        const existingLocal: LocalResolutionDraft = raw ? JSON.parse(raw) : {};
        const next: LocalResolutionDraft = {
          ...existingLocal,
          ...patch,
          updatedAt: Date.now(),
        };
        await AsyncStorage.setItem(draftStorageKey, JSON.stringify(next));
      } catch {
        // best-effort local persistence
      }
    },
    [draftStorageKey]
  );

  const updateSectionItems = useCallback(
    (
      role: 'before' | 'after',
      updater: (prev: VerificationPhotoItem[]) => VerificationPhotoItem[]
    ) => {
      if (role === 'before') {
        const next = updater(beforeItemsRef.current);
        beforeItemsRef.current = next;
        setBeforeItems(next);
        void persistLocalDraft({
          beforeItems: next.filter((i) => !i.isCarryForward),
        });
      } else {
        const next = updater(afterItemsRef.current);
        afterItemsRef.current = next;
        setAfterItems(next);
        void persistLocalDraft({
          afterItems: next.filter((i) => !i.isCarryForward),
        });
      }
    },
    [persistLocalDraft]
  );

  // Hydrate staged multi-photo draft from server + local AsyncStorage
  useEffect(() => {
    let active = true;
    draftHydratedRef.current = false;

    const hydrate = async () => {
      let localDraft: LocalResolutionDraft | null = null;
      try {
        const raw = await AsyncStorage.getItem(draftStorageKey);
        if (raw) localDraft = JSON.parse(raw);
      } catch {
        localDraft = null;
      }
      if (!active) return;

      const buildHydratedList = (
        serverIds: Id<'_storage'>[] | undefined,
        serverUrls: (string | null)[] | undefined,
        serverMeta: DraftPhotoMeta[] | undefined,
        fallbackSource: string | undefined,
        localItems: VerificationPhotoItem[] | undefined
      ): VerificationPhotoItem[] => {
        const map = new Map<string, VerificationPhotoItem>();

        (serverIds ?? []).forEach((sid, idx) => {
          const strId = String(sid);
          const meta = serverMeta?.find((m) => String(m.storageId) === strId);
          const url = serverUrls?.[idx] ?? '';
          if (url) {
            map.set(strId, {
              localId: `srv_${strId}`,
              localUri: url,
              storageId: strId,
              source: meta?.evidenceSource ?? fallbackSource ?? 'camera',
              status: 'attached',
              checklistItemId: meta?.checklistItemId ?? null,
              caption: meta?.caption ?? null,
              attachedAt: meta?.attachedAt,
              isReusedReference: Boolean(meta?.isReusedReference),
            });
          }
        });

        const result = Array.from(map.values());
        // Preserve any failed/pending local uploads not yet attached on server
        for (const li of localItems ?? []) {
          if (li.storageId && map.has(String(li.storageId))) continue;
          if (li.status === 'failed' || (li.localUri && !li.storageId)) {
            result.push(li);
          }
        }
        return result;
      };

      const hydratedBefore = buildHydratedList(
        existingDraft?.beforePhotos,
        existingDraft?.beforePhotoUrls,
        existingDraft?.beforePhotoMeta,
        existingDraft?.beforeSource,
        localDraft?.beforeItems
      );
      const hydratedAfter = buildHydratedList(
        existingDraft?.afterPhotos,
        existingDraft?.afterPhotoUrls,
        existingDraft?.afterPhotoMeta,
        existingDraft?.afterSource,
        localDraft?.afterItems
      );

      if (beforeItemsRef.current.length === 0 && hydratedBefore.length > 0) {
        beforeItemsRef.current = hydratedBefore;
        setBeforeItems(hydratedBefore);
      }
      if (afterItemsRef.current.length === 0 && hydratedAfter.length > 0) {
        afterItemsRef.current = hydratedAfter;
        setAfterItems(hydratedAfter);
      }

      if (localDraft?.removedCarryForwardBeforeIds) {
        setRemovedCarryBeforeIds(localDraft.removedCarryForwardBeforeIds);
      }
      if (localDraft?.removedCarryForwardAfterIds) {
        setRemovedCarryAfterIds(localDraft.removedCarryForwardAfterIds);
      }

      const resolvedBeforeLoc = existingDraft?.beforeLocation ?? localDraft?.beforeLocation ?? null;
      const resolvedAfterLoc = existingDraft?.afterLocation ?? localDraft?.afterLocation ?? null;
      if (resolvedBeforeLoc) setBeforeLocation((prev) => prev ?? resolvedBeforeLoc);
      if (resolvedAfterLoc) setAfterLocation((prev) => prev ?? resolvedAfterLoc);

      const serverNotes = existingDraft?.notes ?? '';
      const localNotes = localDraft?.notes ?? '';
      const chosenNotes =
        (existingDraft?.updatedAt ?? 0) >= (localDraft?.updatedAt ?? 0)
          ? serverNotes || localNotes
          : localNotes || serverNotes;
      if (chosenNotes) setNotes((prev) => (prev.trim().length > 0 ? prev : chosenNotes));

      draftHydratedRef.current = true;
    };

    void hydrate();

    return () => {
      active = false;
      if (noteSyncTimeoutRef.current) {
        clearTimeout(noteSyncTimeoutRef.current);
      }
    };
  }, [draftStorageKey, existingDraft]);

  // Combine current-cycle draft items with kept previous-submission items during rework
  const reworkKeptBeforeItems = useMemo<VerificationPhotoItem[]>(() => {
    if (!isRework || beforeItems.length > 0 || !previousWork?.beforePhotos?.length) return [];
    return previousWork.beforePhotos
      .map((uri, idx) => {
        const sid = previousWork.beforePhotosId?.[idx] ?? null;
        if (!uri || (sid && removedCarryBeforeIds.includes(String(sid)))) return null;
        return {
          localId: `prev_b_${idx}`,
          localUri: uri,
          storageId: sid ? String(sid) : null,
          source: 'rework_carry_forward',
          status: 'attached' as PhotoItemUploadStatus,
          isCarryForward: true,
        };
      })
      .filter(Boolean) as VerificationPhotoItem[];
  }, [isRework, beforeItems.length, previousWork, removedCarryBeforeIds]);

  const reworkKeptAfterItems = useMemo<VerificationPhotoItem[]>(() => {
    if (!isRework || afterItems.length > 0 || !previousWork?.afterPhotos?.length) return [];
    return previousWork.afterPhotos
      .map((uri, idx) => {
        const sid = previousWork.afterPhotosId?.[idx] ?? null;
        if (!uri || (sid && removedCarryAfterIds.includes(String(sid)))) return null;
        return {
          localId: `prev_a_${idx}`,
          localUri: uri,
          storageId: sid ? String(sid) : null,
          source: 'rework_carry_forward',
          status: 'attached' as PhotoItemUploadStatus,
          isCarryForward: true,
        };
      })
      .filter(Boolean) as VerificationPhotoItem[];
  }, [isRework, afterItems.length, previousWork, removedCarryAfterIds]);

  const displayedBeforeItems = beforeItems.length > 0 ? beforeItems : reworkKeptBeforeItems;
  const displayedAfterItems = afterItems.length > 0 ? afterItems : reworkKeptAfterItems;

  const effectiveBeforeLocation =
    beforeLocation || (isRework ? previousWork?.beforeLocation : null);
  const effectiveAfterLocation =
    afterLocation || (isRework ? previousWork?.afterLocation : null);
  const effectiveNotes = notes.trim() || (isRework ? previousWork?.notes || '' : '');

  useEffect(() => {
    let active = true;
    Location.requestForegroundPermissionsAsync()
      .then(({ status: permStatus }) => {
        if (active) setHasLocationPermission(permStatus === 'granted');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const captureLocationFor = async (type: 'before' | 'after'): Promise<Coords | null> => {
    let granted = hasLocationPermission;
    if (!granted) {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        granted = perm.status === 'granted';
        setHasLocationPermission(granted);
      } catch {
        granted = false;
      }
    }
    if (!granted) {
      Alert.alert(
        'Location Permission Needed',
        'Enable location access to geotag evidence photos.'
      );
      return null;
    }
    setCapturingFor(type);
    try {
      const result = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      const coords: Coords = {
        latitude: result.coords.latitude,
        longitude: result.coords.longitude,
      };
      if (type === 'before') {
        setBeforeLocation(coords);
        void persistLocalDraft({ beforeLocation: coords });
      } else {
        setAfterLocation(coords);
        void persistLocalDraft({ afterLocation: coords });
      }
      return coords;
    } catch {
      Alert.alert('Location Error', 'Failed to capture GPS location. Please try again.');
      return null;
    } finally {
      setCapturingFor(null);
    }
  };

  const uploadSingleQueueItem = async (
    role: 'before' | 'after',
    localId: string,
    coords: Coords | null
  ) => {
    if (!userId) return;
    const currentList = role === 'before' ? beforeItemsRef.current : afterItemsRef.current;
    const item = currentList.find((i) => i.localId === localId);
    if (!item) return;

    if (cancelQueueRef.current[role] && item.status === 'selected') {
      updateSectionItems(role, (prev) => prev.filter((i) => i.localId !== localId));
      return;
    }

    updateSectionItems(role, (prev) =>
      prev.map((i) => (i.localId === localId ? { ...i, status: 'preparing', error: null } : i))
    );

    try {
      let activeEvidenceId = item.evidenceId
        ? (item.evidenceId as Id<'issueEvidence'>)
        : null;
      let uploadUrl: string;

      if (activeEvidenceId) {
        const retryRes = await retryUploadUrlMutation({
          userId,
          evidenceId: activeEvidenceId,
        });
        uploadUrl = retryRes.uploadUrl;
      } else {
        const authRes = await authorizeUploadMutation({
          userId,
          issueId: issueId as Id<'issues'>,
          evidenceType: role,
          evidenceSource: item.source === 'gallery' ? 'gallery' : 'camera',
        });
        activeEvidenceId = authRes.evidenceId;
        uploadUrl = authRes.uploadUrl;
        updateSectionItems(role, (prev) =>
          prev.map((i) =>
            i.localId === localId ? { ...i, evidenceId: String(activeEvidenceId) } : i
          )
        );
      }

      updateSectionItems(role, (prev) =>
        prev.map((i) => (i.localId === localId ? { ...i, status: 'uploading' } : i))
      );

      const fileRes = await fetch(item.localUri);
      const blob = await fileRes.blob();
      const uploadRes = await fetch(uploadUrl, {
        method: 'POST',
        headers: { 'Content-Type': blob.type || 'image/jpeg' },
        body: blob,
      });

      if (!uploadRes.ok) {
        throw new Error(`Upload failed (${uploadRes.status}). Tap Retry.`);
      }

      const uploadedJson = await uploadRes.json();
      const uploadedStorageId = uploadedJson?.storageId as Id<'_storage'> | undefined;
      if (!uploadedStorageId) {
        throw new Error('Storage upload did not return an asset ID.');
      }

      updateSectionItems(role, (prev) =>
        prev.map((i) => (i.localId === localId ? { ...i, status: 'uploaded' } : i))
      );

      const attachRes = await attachEvidenceMutation({
        userId,
        issueId: issueId as Id<'issues'>,
        evidenceId: activeEvidenceId,
        storageId: uploadedStorageId,
        coordinates: coords ?? undefined,
      });

      updateSectionItems(role, (prev) =>
        prev.map((i) =>
          i.localId === localId
            ? {
                ...i,
                localUri: attachRes.url ?? i.localUri,
                storageId: String(uploadedStorageId),
                evidenceId: String(activeEvidenceId),
                status: 'attached',
                error: null,
                attachedAt: attachRes.attachedAt,
              }
            : i
        )
      );
    } catch (err: any) {
      const msg = String(err?.data ?? err?.message ?? 'Upload failed.')
        .replace(/^ConvexError:\s*/i, '')
        .trim();
      updateSectionItems(role, (prev) =>
        prev.map((i) =>
          i.localId === localId ? { ...i, status: 'failed', error: msg } : i
        )
      );
    }
  };

  const runBoundedBatchUpload = async (
    role: 'before' | 'after',
    localIds: string[],
    coords: Coords | null
  ) => {
    const queue = [...localIds];
    const concurrency = Math.max(1, WORK_CHECKLIST_POLICY.MAX_CONCURRENT_EVIDENCE_UPLOADS);
    cancelQueueRef.current[role] = false;

    const worker = async () => {
      while (queue.length > 0) {
        const nextId = queue.shift();
        if (!nextId) break;
        await uploadSingleQueueItem(role, nextId, coords);
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, () => worker());
    await Promise.all(workers);
  };

  const requestEvidencePicker = (type: 'before' | 'after') => {
    if (!canCaptureNewEvidence) {
      if (onRequireWorkCheckIn) {
        onRequireWorkCheckIn();
      } else {
        Alert.alert(
          'Active Work Visit Required',
          captureBlockReason ||
            'Check in at the issue site with an eligible work purpose before adding or modifying evidence photos.'
        );
      }
      return;
    }

    const currentActiveCount = (type === 'before' ? beforeItems : afterItems).length;
    const maxLimit = type === 'before' ? maxBeforePhotos : maxAfterPhotos;
    if (currentActiveCount >= maxLimit) {
      Alert.alert(
        'Section Capacity Reached',
        `Maximum of ${maxLimit} ${type}-work photographs reached. Remove an existing photograph to add more.`
      );
      return;
    }

    setShowImagePicker(type);
  };

  const handleBatchCaptured = async (
    role: 'before' | 'after',
    preparedList: PreparedEvidenceImage[],
    caption?: string
  ) => {
    const maxLimit = role === 'before' ? maxBeforePhotos : maxAfterPhotos;
    const existingList = role === 'before' ? beforeItemsRef.current : afterItemsRef.current;
    const remaining = Math.max(0, maxLimit - existingList.length);

    if (remaining <= 0) {
      Alert.alert(
        'Capacity Reached',
        `Maximum of ${maxLimit} ${role}-work photographs reached.`
      );
      return;
    }

    const accepted = preparedList.slice(0, remaining);
    if (accepted.length < preparedList.length) {
      Alert.alert(
        'Capacity Limit',
        `Added ${accepted.length} photo(s); ${preparedList.length - accepted.length} exceeded the ${maxLimit}-photo limit.`
      );
    }

    const newEntries: VerificationPhotoItem[] = accepted.map((p) => ({
      localId: makeLocalId(role),
      localUri: p.uri,
      source: p.source,
      status: 'selected',
      caption: caption ?? null,
    }));

    updateSectionItems(role, (prev) => [...prev, ...newEntries]);
    const existingLoc = role === 'before' ? beforeLocation : afterLocation;
    const coords = existingLoc ?? (await captureLocationFor(role));
    await runBoundedBatchUpload(
      role,
      newEntries.map((e) => e.localId),
      coords
    );
  };

  const handleRetryFailed = async (role: 'before' | 'after') => {
    if (!canCaptureNewEvidence && onRequireWorkCheckIn) {
      onRequireWorkCheckIn();
      return;
    }
    const list = role === 'before' ? beforeItemsRef.current : afterItemsRef.current;
    const failedIds = list.filter((i) => i.status === 'failed').map((i) => i.localId);
    if (failedIds.length === 0) return;
    const coords = role === 'before' ? beforeLocation : afterLocation;
    await runBoundedBatchUpload(role, failedIds, coords);
  };

  const handleRemoveFailed = (role: 'before' | 'after') => {
    updateSectionItems(role, (prev) => prev.filter((i) => i.status !== 'failed'));
  };

  const handleBulkExistingSelected = async (
    role: 'before' | 'after',
    chosenList: SelectedExistingLibraryItem[]
  ) => {
    if (!userId || chosenList.length === 0) return;

    const maxLimit = role === 'before' ? maxBeforePhotos : maxAfterPhotos;
    const currentList = role === 'before' ? beforeItemsRef.current : afterItemsRef.current;
    const remaining = Math.max(0, maxLimit - currentList.length);
    const toLink = chosenList.slice(0, remaining);
    if (toLink.length === 0) {
      Alert.alert('Capacity Reached', `Maximum of ${maxLimit} ${role}-work photographs reached.`);
      return;
    }

    const placeholders: VerificationPhotoItem[] = toLink.map((c) => ({
      localId: `link_${c.storageId}_${Date.now()}`,
      localUri: c.imageUrl ?? '',
      storageId: c.storageId,
      source: c.isHistoricalCarryForward ? 'rework_carry_forward' : c.evidenceSource,
      status: 'linking',
      checklistItemId: c.checklistItemId ?? null,
      checklistItemTitle: c.checklistItemTitle ?? null,
      caption: c.caption ?? null,
      isReusedReference: true,
    }));

    updateSectionItems(role, (prev) => [...prev, ...placeholders]);

    try {
      const existingLoc = role === 'before' ? beforeLocation : afterLocation;
      const coords = existingLoc ?? (await captureLocationFor(role));

      const res = await selectMultipleExistingMutation({
        userId,
        issueId: issueId as Id<'issues'>,
        role,
        storageIds: toLink.map((c) => c.storageId as Id<'_storage'>),
        coordinates: coords ?? undefined,
      });

      const returnedMap = new Map<string, any>(
        (res?.added ?? []).map((a: any) => [String(a.storageId), a])
      );
      const placeholderIds = new Set(placeholders.map((p) => p.localId));

      updateSectionItems(role, (prev) =>
        prev.map((item) => {
          if (!placeholderIds.has(item.localId) || !item.storageId) return item;
          const srv = returnedMap.get(String(item.storageId));
          return {
            ...item,
            localUri: srv?.url ?? item.localUri,
            evidenceId: srv?.evidenceId ? String(srv.evidenceId) : item.evidenceId,
            source: srv?.evidenceSource ?? item.source,
            status: 'attached',
            error: null,
            attachedAt: Date.now(),
          };
        })
      );
    } catch (err: any) {
      const msg = String(err?.data ?? err?.message ?? 'Failed to link existing evidence.')
        .replace(/^ConvexError:\s*/i, '')
        .trim();
      const placeholderIds = new Set(placeholders.map((p) => p.localId));
      updateSectionItems(role, (prev) => prev.filter((i) => !placeholderIds.has(i.localId)));
      Alert.alert('Cannot Select Evidence', msg);
    }
  };

  const handleRemoveItems = async (
    role: 'before' | 'after',
    targets: VerificationPhotoItem[]
  ) => {
    if (targets.length === 0) return;

    const carryIdsToRemove = targets
      .filter((t) => t.isCarryForward && t.storageId)
      .map((t) => String(t.storageId));

    if (carryIdsToRemove.length > 0) {
      if (role === 'before') {
        const next = Array.from(new Set([...removedCarryBeforeIds, ...carryIdsToRemove]));
        setRemovedCarryBeforeIds(next);
        void persistLocalDraft({ removedCarryForwardBeforeIds: next });
      } else {
        const next = Array.from(new Set([...removedCarryAfterIds, ...carryIdsToRemove]));
        setRemovedCarryAfterIds(next);
        void persistLocalDraft({ removedCarryForwardAfterIds: next });
      }
    }

    const serverStorageIds = targets
      .filter((t) => !t.isCarryForward && t.storageId && t.status === 'attached')
      .map((t) => t.storageId as Id<'_storage'>);

    if (userId && serverStorageIds.length > 0) {
      await removeDraftEvidenceMutation({
        userId,
        issueId: issueId as Id<'issues'>,
        role,
        storageIds: serverStorageIds,
      }).catch(() => {});
    }

    const targetLocalIds = new Set(targets.map((t) => t.localId));
    updateSectionItems(role, (prev) => prev.filter((i) => !targetLocalIds.has(i.localId)));
  };

  const confirmDeleteItems = (role: 'before' | 'after', targets: VerificationPhotoItem[]) => {
    if (targets.length === 0) return;
    const countLabel =
      targets.length === 1 ? 'this photograph' : `${targets.length} selected photographs`;
    Alert.alert(
      'Remove Evidence',
      `Remove ${countLabel} from ${role === 'before' ? 'Before Work' : 'After Work'}? Original checklist or historical verification references are preserved.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            await handleRemoveItems(role, targets);
            if (manageRole === role) {
              setSelectedManageIds([]);
              setManageRole(null);
            }
          },
        },
      ]
    );
  };

  const handleNotesChange = (text: string) => {
    setNotes(text);
    if (!draftHydratedRef.current) return;
    if (noteSyncTimeoutRef.current) clearTimeout(noteSyncTimeoutRef.current);
    noteSyncTimeoutRef.current = setTimeout(() => {
      void persistLocalDraft({ notes: text });
      if (userId && (canCaptureNewEvidence || canSubmitResolution || Boolean(existingDraft))) {
        void saveDraftMutation({
          userId,
          issueId: issueId as Id<'issues'>,
          notes: text.trim() || undefined,
          beforeLocation: beforeLocation ?? undefined,
          afterLocation: afterLocation ?? undefined,
        }).catch(() => {});
      }
    }, 650);
  };

  const getSectionStats = (items: VerificationPhotoItem[]) => {
    const active = items.filter((i) =>
      ['selected', 'preparing', 'uploading', 'uploaded', 'linking'].includes(i.status)
    );
    const attached = items.filter((i) => i.status === 'attached' && Boolean(i.storageId));
    const failed = items.filter((i) => i.status === 'failed');
    return { active, attached, failed, total: items.length };
  };

  const beforeStats = getSectionStats(displayedBeforeItems);
  const afterStats = getSectionStats(displayedAfterItems);

  const anyUploading = beforeStats.active.length > 0 || afterStats.active.length > 0;
  const wordCount = effectiveNotes
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0).length;
  const isNotesValid = wordCount >= 10;

  const isBeforeReady =
    beforeStats.attached.length > 0 &&
    beforeStats.active.length === 0 &&
    beforeStats.failed.length === 0;
  const isAfterReady =
    afterStats.attached.length > 0 &&
    afterStats.active.length === 0 &&
    afterStats.failed.length === 0;

  const isReady =
    isBeforeReady &&
    isAfterReady &&
    !!effectiveBeforeLocation &&
    !!effectiveAfterLocation &&
    !!effectiveNotes.trim() &&
    isNotesValid &&
    !anyUploading &&
    !isSubmittingFinal;

  const handleSubmit = async () => {
    if (anyUploading) {
      Alert.alert(
        'Uploads In Progress',
        'Wait for all selected photographs to finish uploading before submitting.'
      );
      return;
    }
    if (beforeStats.failed.length > 0) {
      Alert.alert(
        'Before Photo Upload Failed',
        `${beforeStats.failed.length} Before Work photograph(s) failed to upload. Retry or remove failed items first.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Retry Failed', onPress: () => void handleRetryFailed('before') },
        ]
      );
      return;
    }
    if (beforeStats.attached.length === 0) {
      Alert.alert('Before Photos Required', 'Add at least one Before Work photograph.');
      return;
    }
    if (!effectiveBeforeLocation) {
      Alert.alert('Required', 'Before location is missing');
      return;
    }
    if (afterStats.failed.length > 0) {
      Alert.alert(
        'After Photo Upload Failed',
        `${afterStats.failed.length} After Work photograph(s) failed to upload. Retry or remove failed items first.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Retry Failed', onPress: () => void handleRetryFailed('after') },
        ]
      );
      return;
    }
    if (afterStats.attached.length === 0) {
      Alert.alert('After Photos Required', 'Add at least one After Work photograph.');
      return;
    }
    if (!effectiveAfterLocation) {
      Alert.alert('Required', 'After location is missing');
      return;
    }
    if (!effectiveNotes.trim()) {
      Alert.alert('Required', 'Please add work notes');
      return;
    }
    if (!isNotesValid) {
      Alert.alert(
        'Insufficient Detail',
        `Please provide at least 10 words in your work notes. Current count: ${wordCount} words.`
      );
      return;
    }

    await persistLocalDraft({
      notes: notes.trim() || effectiveNotes,
      beforeLocation: effectiveBeforeLocation,
      afterLocation: effectiveAfterLocation,
    });
    if (userId) {
      await saveDraftMutation({
        userId,
        issueId: issueId as Id<'issues'>,
        notes: effectiveNotes,
        beforeLocation: effectiveBeforeLocation ?? undefined,
        afterLocation: effectiveAfterLocation ?? undefined,
      }).catch(() => {});
    }

    if (!canSubmitResolution) {
      Alert.alert(
        'Draft Saved — Check Out Required',
        submitBlockReason ||
          'Your photos and notes have been saved. Check out of your active site visit with outcome "Work Completed" to submit final resolution.',
        [
          { text: 'Save & Close', style: 'cancel', onPress: onClose },
          ...(onRequireCheckOut ? [{ text: 'Check Out Now', onPress: onRequireCheckOut }] : []),
        ]
      );
      return;
    }

    setShowConfirmModal(true);
  };

  const executeSubmit = async () => {
    setShowConfirmModal(false);
    setIsSubmittingFinal(true);

    const resolvedBeforeStorageIds = beforeStats.attached
      .map((i) => i.storageId)
      .filter(Boolean) as Id<'_storage'>[];
    const resolvedAfterStorageIds = afterStats.attached
      .map((i) => i.storageId)
      .filter(Boolean) as Id<'_storage'>[];

    const finalData = {
      beforeImage: beforeStats.attached[0]?.localUri ?? null,
      afterImage: afterStats.attached[0]?.localUri ?? null,
      beforeStorageId: resolvedBeforeStorageIds[0] ?? null,
      afterStorageId: resolvedAfterStorageIds[0] ?? null,
      beforeStorageIds: resolvedBeforeStorageIds,
      afterStorageIds: resolvedAfterStorageIds,
      beforeLocation: effectiveBeforeLocation ?? null,
      afterLocation: effectiveAfterLocation ?? null,
      notes: effectiveNotes,
      isBeforeImageReplaced: beforeItems.length > 0 || removedCarryBeforeIds.length > 0,
      isAfterImageReplaced: afterItems.length > 0 || removedCarryAfterIds.length > 0,
      isNotesReplaced: notes.trim().length > 0,
    };

    try {
      await onSubmit(finalData);
    } finally {
      setIsSubmittingFinal(false);
    }
  };

  const renderSectionGrid = (
    role: 'before' | 'after',
    items: VerificationPhotoItem[],
    stats: ReturnType<typeof getSectionStats>,
    maxLimit: number,
    disabledReason?: string
  ) => {
    const isManaging = manageRole === role;
    const remainingSlots = Math.max(0, maxLimit - items.length);

    const openCarouselAt = (idx: number) => {
      const validMeta = items
        .filter((it) => Boolean(it.localUri))
        .map((it) => ({
          uri: it.localUri,
          storageId: it.storageId ?? undefined,
          label: role === 'before' ? 'Before Work Photo' : 'After Work Photo',
          evidenceSource: it.source,
          evidenceType: role,
          checklistItemTitle: it.checklistItemTitle,
          caption: it.caption,
          uploadedAt: it.attachedAt,
          isReusedReference: it.isReusedReference,
          workCycle,
        }));
      if (validMeta.length > 0) {
        setPreviewState({
          role,
          initialIndex: Math.min(idx, validMeta.length - 1),
          images: validMeta,
        });
      }
    };

    return (
      <View style={{ gap: 10 }}>
        {/* Batch Progress Banner */}
        {stats.active.length > 0 && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: 10,
              borderRadius: 12,
              backgroundColor: isDark ? 'rgba(245,158,11,0.12)' : '#FFFBEB',
              borderWidth: 1,
              borderColor: 'rgba(245,158,11,0.3)',
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <ActivityIndicator size="small" color="#D97706" />
              <Text style={{ fontSize: 12, fontWeight: '700', color: isDark ? '#FDE68A' : '#92400E' }}>
                {stats.active.some((a) => a.status === 'linking')
                  ? `Linking ${stats.active.length} existing photo(s)...`
                  : `Uploading ${stats.attached.length + 1} of ${items.length} photograph(s)...`}
              </Text>
            </View>
            {stats.active.some((a) => a.status === 'selected') && (
              <TouchableOpacity
                onPress={() => {
                  cancelQueueRef.current[role] = true;
                }}>
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#DC2626' }}>
                  Cancel Queued
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Section Count & Manage Toolbar */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: isDark ? '#94A3B8' : '#475569' }}>
            {role === 'before' ? 'Before Work' : 'After Work'}: {items.length}/{maxLimit} photographs
          </Text>
          {items.length > 0 && (
            <TouchableOpacity
              onPress={() => {
                if (isManaging) {
                  setManageRole(null);
                  setSelectedManageIds([]);
                } else {
                  setManageRole(role);
                  setSelectedManageIds([]);
                }
              }}>
              <Text style={{ fontSize: 12, fontWeight: '800', color: '#0D9488' }}>
                {isManaging ? 'Done Managing' : 'Manage Photos'}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {isManaging && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: 9,
              borderRadius: 12,
              backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
            }}>
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: isDark ? '#CBD5E1' : '#334155' }}>
              {selectedManageIds.length} selected for removal
            </Text>
            <TouchableOpacity
              disabled={selectedManageIds.length === 0}
              onPress={() =>
                confirmDeleteItems(
                  role,
                  items.filter((i) => selectedManageIds.includes(i.localId))
                )
              }
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 8,
                backgroundColor: selectedManageIds.length > 0 ? '#EF4444' : '#94A3B8',
              }}>
              <Trash2 size={12} color="#FFFFFF" />
              <Text style={{ fontSize: 11, fontWeight: '800', color: '#FFFFFF' }}>
                Remove ({selectedManageIds.length})
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Responsive Thumbnail Grid or Empty Dropzone */}
        {items.length === 0 ? (
          <TouchableOpacity
            onPress={() =>
              disabledReason
                ? Alert.alert('Required', disabledReason)
                : requestEvidencePicker(role)
            }
            activeOpacity={disabledReason ? 1 : 0.8}
            style={[styles.captureZone, Boolean(disabledReason) && styles.captureZoneDisabled]}>
            <View
              className={`mb-3 h-14 w-14 items-center justify-center rounded-2xl ${
                disabledReason ? 'bg-slate-100 dark:bg-slate-800' : 'bg-teal-50 dark:bg-teal-900/30'
              }`}>
              <Camera
                size={24}
                color={disabledReason ? '#94A3B8' : '#0EA5A4'}
                strokeWidth={2.5}
              />
            </View>
            <Text
              className={`text-[14px] font-extrabold ${
                disabledReason
                  ? 'text-slate-300 dark:text-slate-600'
                  : 'text-teal-600 dark:text-teal-400'
              }`}>
              Add Photos (0/{maxLimit})
            </Text>
            <Text className="mt-1 px-4 text-center text-[12px] font-medium text-slate-400 dark:text-slate-500">
              {disabledReason || 'Take photos, choose multiple from gallery, or reuse checklist evidence'}
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>
            {items.map((item, idx) => {
              const isSelectedForRemove =
                isManaging && selectedManageIds.includes(item.localId);
              const isBusyItem = [
                'selected',
                'preparing',
                'uploading',
                'uploaded',
                'linking',
              ].includes(item.status);
              const isFailed = item.status === 'failed';

              return (
                <View
                  key={item.localId}
                  style={{
                    width: '31.2%',
                    aspectRatio: 1,
                    borderRadius: 14,
                    overflow: 'hidden',
                    borderWidth: 2,
                    borderColor: isSelectedForRemove
                      ? '#EF4444'
                      : isFailed
                      ? '#F59E0B'
                      : isDark
                      ? '#1E293B'
                      : '#E2E8F0',
                    backgroundColor: isDark ? '#0B1324' : '#F8FAFC',
                    position: 'relative',
                  }}>
                  <TouchableOpacity
                    style={{ flex: 1 }}
                    activeOpacity={0.85}
                    onPress={() => {
                      if (isManaging) {
                        setSelectedManageIds((prev) =>
                          prev.includes(item.localId)
                            ? prev.filter((id) => id !== item.localId)
                            : [...prev, item.localId]
                        );
                      } else {
                        openCarouselAt(idx);
                      }
                    }}>
                    {item.localUri ? (
                      <Image
                        source={{ uri: item.localUri }}
                        style={{ width: '100%', height: '100%' }}
                        resizeMode="cover"
                      />
                    ) : (
                      <View
                        style={{
                          flex: 1,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <Camera size={20} color="#94A3B8" />
                      </View>
                    )}

                    {/* Bottom Source & Status Overlay */}
                    <View
                      style={{
                        position: 'absolute',
                        bottom: 0,
                        left: 0,
                        right: 0,
                        paddingHorizontal: 6,
                        paddingVertical: 4,
                        backgroundColor: isFailed
                          ? 'rgba(220,38,38,0.86)'
                          : isBusyItem
                          ? 'rgba(217,119,6,0.88)'
                          : 'rgba(15,23,42,0.75)',
                      }}>
                      <Text
                        numberOfLines={1}
                        style={{ fontSize: 9.5, fontWeight: '800', color: '#FFFFFF' }}>
                        {isFailed
                          ? 'Failed'
                          : isBusyItem
                          ? item.status === 'linking'
                            ? 'Linking...'
                            : 'Uploading...'
                          : formatShortSourceLabel(item.source)}
                      </Text>
                    </View>

                    {/* Manage Selection Checkbox */}
                    {isManaging && (
                      <View
                        style={{
                          position: 'absolute',
                          top: 5,
                          left: 5,
                          width: 22,
                          height: 22,
                          borderRadius: 11,
                          borderWidth: 2,
                          borderColor: isSelectedForRemove ? '#EF4444' : '#FFFFFF',
                          backgroundColor: isSelectedForRemove
                            ? '#EF4444'
                            : 'rgba(15,23,42,0.55)',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        {isSelectedForRemove && (
                          <Check size={12} color="#FFFFFF" strokeWidth={3} />
                        )}
                      </View>
                    )}
                  </TouchableOpacity>

                  {/* Quick Single Remove Button */}
                  {!isManaging && (
                    <TouchableOpacity
                      onPress={() => confirmDeleteItems(role, [item])}
                      hitSlop={{ top: 6, right: 6, bottom: 6, left: 6 }}
                      style={{
                        position: 'absolute',
                        top: 5,
                        right: 5,
                        width: 22,
                        height: 22,
                        borderRadius: 11,
                        backgroundColor: 'rgba(15,23,42,0.8)',
                        borderWidth: 1,
                        borderColor: 'rgba(255,255,255,0.28)',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}>
                      <X size={12} color="#FFFFFF" strokeWidth={2.8} />
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}

            {/* Add More Tile */}
            {remainingSlots > 0 && !isManaging && (
              <TouchableOpacity
                onPress={() => requestEvidencePicker(role)}
                style={{
                  width: '31.2%',
                  aspectRatio: 1,
                  borderRadius: 14,
                  borderWidth: 1.5,
                  borderStyle: 'dashed',
                  borderColor: '#0D9488',
                  backgroundColor: isDark ? 'rgba(13,148,136,0.08)' : '#F0FDFA',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 3,
                  paddingHorizontal: 4,
                }}>
                <Plus size={18} color="#0D9488" strokeWidth={2.5} />
                <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#0D9488' }}>
                  Add Photos
                </Text>
                <Text style={{ fontSize: 9.5, fontWeight: '600', color: '#64748B' }}>
                  {remainingSlots} left
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Partial Batch Failure Recovery Bar */}
        {stats.failed.length > 0 && (
          <View className="mt-1 flex-row items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
            <Text className="flex-1 text-[12px] font-semibold text-amber-800 dark:text-amber-300">
              {stats.failed.length} photograph(s) failed to upload. Successful attachments are preserved.
            </Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <TouchableOpacity
                onPress={() => handleRemoveFailed(role)}
                className="rounded-lg bg-slate-200 px-2.5 py-1.5 dark:bg-slate-800">
                <Text className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  Remove
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void handleRetryFailed(role)}
                className="rounded-lg bg-amber-600 px-3 py-1.5">
                <Text className="text-[11px] font-extrabold text-white">Retry Failed</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    );
  };

  return (
    <View className="flex-1 bg-slate-50 dark:bg-slate-950">
      {/* ── Header ── */}
      <View
        style={[
          styles.headerContainer,
          { paddingTop: insets.top },
          isDark ? styles.headerDark : styles.headerLight,
        ]}>
        <BlurView intensity={80} tint={isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        <View className="flex-row items-center px-6 py-4">
          <View className="flex-1">
            <View className="flex-row items-center gap-2">
              <Sparkles size={18} color={isRework ? '#F59E0B' : '#0D9488'} />
              <Text style={[styles.headerTitle, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>
                {isRework ? 'Rectify & Re-submit' : 'Resolution Protocol'}
              </Text>
            </View>
            <View className="flex-row items-center gap-1.5">
              <Text style={styles.headerSubtitle}>ASSET ID: {issueId.slice(-8).toUpperCase()}</Text>
              {isRework && (
                <View className="rounded-md bg-amber-500/10 px-1.5 py-0.5">
                  <Text className="text-[8px] font-black tracking-widest text-amber-500">
                    REWORK MODE
                  </Text>
                </View>
              )}
            </View>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={[
              styles.closeBtn,
              { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)' },
            ]}>
            <X color={isDark ? '#F8FAFC' : '#0F172A'} size={20} strokeWidth={2.5} />
          </TouchableOpacity>
        </View>

        {/* Progress Stepper */}
        <View style={styles.stepperContainer}>
          <View style={styles.stepItem}>
            <View style={styles.stepTrack}>
              <View style={[styles.stepFill, { width: isBeforeReady ? '100%' : '0%' }]} />
            </View>
            <Text style={[styles.stepText, { color: isBeforeReady ? '#0D9488' : '#94A3B8' }]}>
              BEFORE ({beforeStats.attached.length}/{maxBeforePhotos})
            </Text>
          </View>
          <View style={styles.stepItem}>
            <View style={styles.stepTrack}>
              <View style={[styles.stepFill, { width: isAfterReady ? '100%' : '0%' }]} />
            </View>
            <Text style={[styles.stepText, { color: isAfterReady ? '#0D9488' : '#94A3B8' }]}>
              AFTER ({afterStats.attached.length}/{maxAfterPhotos})
            </Text>
          </View>
          <View style={styles.stepItem}>
            <View style={styles.stepTrack}>
              <View style={[styles.stepFill, { width: isNotesValid ? '100%' : '0%' }]} />
            </View>
            <Text style={[styles.stepText, { color: isNotesValid ? '#0D9488' : '#94A3B8' }]}>
              NOTES
            </Text>
          </View>
        </View>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, gap: 12 }}>
        {/* ── Site Visit Stage Guidance Banner ── */}
        {canCaptureNewEvidence && !canSubmitResolution ? (
          <View className="flex-row items-start gap-2.5 rounded-2xl border border-teal-200 bg-teal-50 p-3.5 dark:border-teal-900/50 dark:bg-teal-950/30">
            <Info size={16} color="#0D9488" strokeWidth={2.3} />
            <Text className="flex-1 text-[12px] font-semibold leading-4 text-teal-900 dark:text-teal-200">
              Active site visit verified. Add multiple Before &amp; After photos from camera, gallery, or
              checklist, then check out with &ldquo;Work Completed&rdquo; to submit.
            </Text>
          </View>
        ) : !canCaptureNewEvidence && canSubmitResolution ? (
          <View className="flex-row items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 dark:border-emerald-900/50 dark:bg-emerald-950/30">
            <CheckCircle size={16} color="#059669" strokeWidth={2.3} />
            <Text className="flex-1 text-[12px] font-semibold leading-4 text-emerald-900 dark:text-emerald-200">
              Work Completed visit verified. Review your saved evidence and notes, then tap Submit.
            </Text>
          </View>
        ) : null}

        {/* ── Rework Instructions ── */}
        {isRework &&
          (previousWork?.reworkNote || (previousWork?.reworkReasons?.length ?? 0) > 0) && (
            <Animated.View
              entering={FadeInDown.duration(400)}
              className="rounded-3xl border border-amber-200 bg-amber-50 p-5 shadow-sm dark:border-amber-900/50 dark:bg-amber-950/20">
              <View className="mb-4 flex-row items-center gap-3">
                <View className="h-10 w-10 items-center justify-center rounded-xl bg-amber-500 shadow-md shadow-amber-500/30">
                  <RotateCcw color="#FFF" size={20} strokeWidth={2.5} />
                </View>
                <View>
                  <Text className="text-[16px] font-black uppercase tracking-tight text-amber-900 dark:text-amber-100">
                    Rework Directive
                  </Text>
                  <Text className="text-[11px] font-bold uppercase tracking-widest text-amber-600 dark:text-amber-500">
                    Corrections required by Unit Officer
                  </Text>
                </View>
              </View>

              {previousWork?.reworkReasons && previousWork.reworkReasons.length > 0 && (
                <View className="mb-3 gap-2.5">
                  {previousWork.reworkReasons.map((reasonKey, idx) => {
                    const reasonData = REWORK_REASONS_MAP.find((r) => r.key === reasonKey);
                    const reasonLabel = reasonData?.label ?? reasonKey;
                    return (
                      <View key={idx} className="flex-row gap-3">
                        <View className="mt-1">
                          <AlertTriangle size={14} color="#F59E0B" strokeWidth={3} />
                        </View>
                        <View className="flex-1">
                          <Text className="text-[13px] font-extrabold text-amber-800 dark:text-amber-200">
                            {reasonLabel}
                          </Text>
                          {reasonData?.desc && (
                            <Text className="mt-0.5 text-[12px] font-medium leading-4 text-amber-600/80 dark:text-amber-500/80">
                              {reasonData.desc}
                            </Text>
                          )}
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}

              {previousWork?.reworkNote && (
                <View className="mt-2 rounded-2xl border border-amber-200/50 bg-white/80 p-4 dark:border-amber-900/30 dark:bg-black/20">
                  <Text className="mb-2 text-[10px] font-black uppercase tracking-widest text-amber-600 dark:text-amber-500">
                    Unit Officer Remarks
                  </Text>
                  <Text className="text-[13px] font-semibold leading-5 text-slate-700 dark:text-slate-300">
                    &ldquo;{previousWork.reworkNote}&rdquo;
                  </Text>
                </View>
              )}
            </Animated.View>
          )}

        {/* ── Before Work Evidence Section ── */}
        <View className="rounded-3xl bg-white p-5 dark:bg-slate-900" style={styles.card}>
          <SectionHeader
            icon={<Camera size={16} color="#0EA5A4" strokeWidth={2.5} />}
            title="Before Work Evidence"
            badge={
              beforeStats.active.length > 0
                ? 'Syncing...'
                : beforeStats.failed.length > 0
                  ? 'Attention'
                  : isBeforeReady
                    ? `${beforeStats.attached.length}/${maxBeforePhotos} Ready`
                    : 'Required'
            }
            badgeColor={
              beforeStats.active.length > 0
                ? 'amber'
                : beforeStats.failed.length > 0
                  ? 'red'
                  : isBeforeReady
                    ? 'green'
                    : 'red'
            }
          />

          {renderSectionGrid('before', displayedBeforeItems, beforeStats, maxBeforePhotos)}

          <View className="mt-3">
            <LocationBlock
              label="Before Location"
              coords={effectiveBeforeLocation ?? null}
              isCapturing={capturingFor === 'before'}
            />
          </View>
        </View>

        {/* ── After Work Evidence Section ── */}
        <View className="rounded-3xl bg-white p-5 dark:bg-slate-900" style={styles.card}>
          <SectionHeader
            icon={<CheckCircle2 size={16} color="#0EA5A4" strokeWidth={2.5} />}
            title="After Work Evidence"
            badge={
              afterStats.active.length > 0
                ? 'Syncing...'
                : afterStats.failed.length > 0
                  ? 'Attention'
                  : isAfterReady
                    ? `${afterStats.attached.length}/${maxAfterPhotos} Ready`
                    : 'Required'
            }
            badgeColor={
              afterStats.active.length > 0
                ? 'amber'
                : afterStats.failed.length > 0
                  ? 'red'
                  : isAfterReady
                    ? 'green'
                    : 'red'
            }
          />

          {renderSectionGrid(
            'after',
            displayedAfterItems,
            afterStats,
            maxAfterPhotos,
            beforeStats.attached.length === 0 ? 'Add at least one Before Work photo first' : undefined
          )}

          <View className="mt-3">
            <LocationBlock
              label="After Location"
              coords={effectiveAfterLocation ?? null}
              isCapturing={capturingFor === 'after'}
            />
          </View>
        </View>

        {/* ── Work Notes ── */}
        <View className="rounded-3xl bg-white p-5 dark:bg-slate-900" style={styles.card}>
          <SectionHeader
            icon={<FileText size={16} color={isRework ? '#F59E0B' : '#0EA5A4'} strokeWidth={2.5} />}
            title={isRework ? 'Rectification Notes' : 'Work Notes'}
            badge={isRework && !notes.trim() ? 'Notes Kept' : 'Required'}
            badgeColor={isRework && !notes.trim() ? 'green' : 'red'}
          />
          <View
            style={[
              styles.notesContainer,
              isDark ? styles.notesDark : styles.notesLight,
              effectiveNotes.trim().length > 0 &&
                !isNotesValid && {
                  borderColor: '#EF4444',
                  backgroundColor: 'rgba(239,68,68,0.02)',
                },
              isNotesValid && { borderColor: '#10B981', backgroundColor: 'rgba(16,185,129,0.02)' },
            ]}>
            <TextInput
              style={[styles.notesInput, { color: isDark ? '#F8FAFC' : '#0F172A' }]}
              placeholder={
                isRework
                  ? previousWork?.notes || 'Explain corrections...'
                  : 'Detailed report of work performed...'
              }
              placeholderTextColor={isDark ? '#475569' : '#94A3B8'}
              value={notes}
              onChangeText={handleNotesChange}
              multiline
              numberOfLines={6}
              textAlignVertical="top"
            />
            <View style={[styles.notesIconBox, isNotesValid && { backgroundColor: '#10B981' }]}>
              {isNotesValid ? (
                <CheckCircle size={14} color="#FFFFFF" />
              ) : (
                <Sparkles
                  size={14}
                  color={effectiveNotes.trim().length > 0 ? '#EF4444' : '#0D9488'}
                />
              )}
            </View>
          </View>
          {effectiveNotes.trim().length > 0 && (
            <View className="mt-3 flex-row items-center justify-between">
              <View style={styles.wordCountBadge}>
                <Text
                  style={[
                    styles.wordCountText,
                    isNotesValid ? { color: '#10B981' } : { color: '#EF4444' },
                  ]}>
                  {wordCount} WORDS
                </Text>
              </View>
              <View style={styles.charCountBox}>
                <Text style={styles.charCountText}>{effectiveNotes.trim().length} CHARS</Text>
              </View>
            </View>
          )}
        </View>

        {/* ── Submission Checklist ── */}
        <View className="rounded-3xl bg-white p-5 dark:bg-slate-900" style={styles.card}>
          <SectionHeader
            icon={<CheckCircle size={16} color="#0EA5A4" strokeWidth={2.5} />}
            title="Submission Checklist"
          />
          <ChecklistItem
            done={isBeforeReady}
            label={`Before Work photos (${beforeStats.attached.length}/${maxBeforePhotos})`}
          />
          <ChecklistItem done={!!effectiveBeforeLocation} label="Before location recorded" />
          <ChecklistItem
            done={isAfterReady}
            label={`After Work photos (${afterStats.attached.length}/${maxAfterPhotos})`}
          />
          <ChecklistItem done={!!effectiveAfterLocation} label="After location recorded" />
          <ChecklistItem
            done={!!effectiveNotes.trim() && isNotesValid}
            label={
              isRework
                ? 'Rectification notes added (min 10 words)'
                : 'Work notes added (min 10 words)'
            }
          />
          <ChecklistItem
            done={Boolean(canSubmitResolution)}
            label="Site visit checked out (Work Completed)"
          />
        </View>

        <View className="h-4" />
      </ScrollView>

      {/* ── Confirmation Modal ── */}
      <Modal
        visible={showConfirmModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowConfirmModal(false)}>
        <View style={styles.modalOverlay}>
          <BlurView intensity={20} style={StyleSheet.absoluteFill} tint="dark" />
          <View style={[styles.confirmModalContent, isDark ? styles.modalDark : styles.modalLight]}>
            <LinearGradient
              colors={isRework ? ['#F59E0B', '#D97706'] : ['#0D9488', '#0891B2']}
              style={styles.modalHeaderIcon}>
              <ShieldCheck size={36} color="#FFFFFF" strokeWidth={2.5} />
            </LinearGradient>

            <Text style={[styles.modalTitle, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>
              {isRework ? 'Submit Rectification' : 'Finalize Resolution'}
            </Text>

            <Text style={[styles.modalMessage, { color: isDark ? '#94A3B8' : '#64748B' }]}>
              Submit {beforeStats.attached.length} Before Work and {afterStats.attached.length} After
              Work photographs with your resolution report for Unit Officer verification?
            </Text>

            <View style={styles.modalActionRow}>
              <TouchableOpacity
                onPress={() => setShowConfirmModal(false)}
                style={[
                  styles.modalCancelBtn,
                  { backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9' },
                ]}>
                <Text style={[styles.modalCancelText, { color: isDark ? '#94A3B8' : '#64748B' }]}>
                  Discard
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => void executeSubmit()}
                disabled={isSubmittingFinal}
                style={styles.modalConfirmBtn}>
                <LinearGradient
                  colors={isRework ? ['#F59E0B', '#D97706'] : ['#0D9488', '#0891B2']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.modalConfirmGrad}>
                  <Text style={styles.modalConfirmText}>
                    {isSubmittingFinal
                      ? 'Submitting...'
                      : isRework
                        ? 'Resubmit'
                        : 'Submit Protocol'}
                  </Text>
                </LinearGradient>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Footer ── */}
      <View
        className="border-t border-slate-100 bg-white dark:border-slate-800 dark:bg-slate-900"
        style={{ paddingBottom: insets.bottom }}>
        <View className="flex-row gap-3 px-5 py-4">
          <TouchableOpacity
            onPress={onClose}
            activeOpacity={0.8}
            className="h-14 flex-1 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800">
            <Text className="text-[15px] font-bold text-slate-600 dark:text-slate-300">Cancel</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => void handleSubmit()}
            disabled={isSubmittingFinal || anyUploading}
            activeOpacity={isReady ? 0.85 : 0.9}
            style={{ flex: 2 }}>
            <LinearGradient
              colors={
                isReady
                  ? !canSubmitResolution
                    ? ['#F59E0B', '#D97706']
                    : ['#0D9488', '#0891B2']
                  : ['#CBD5E1', '#CBD5E1']
              }
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.submitGrad}>
              <Upload size={18} color="#FFFFFF" strokeWidth={2.5} />
              <Text className="ml-2 text-[15px] font-extrabold text-white">
                {anyUploading
                  ? 'Uploading...'
                  : isSubmittingFinal
                    ? 'Submitting...'
                    : !canSubmitResolution
                      ? 'Save & Check Out'
                      : isRework
                        ? 'Resubmit Resolution'
                        : 'Submit Resolution'}
              </Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </View>

      {/* ── Unified Multi-Source Evidence Picker Modal ── */}
      <IssueEvidencePickerModal
        visible={showImagePicker !== null}
        title={showImagePicker === 'before' ? 'Before Work Photos' : 'After Work Photos'}
        subtitle="Combine camera, gallery, and existing checklist photos"
        userId={userId}
        issueId={issueId as Id<'issues'>}
        targetUsage={showImagePicker === 'before' ? 'verification_before' : 'verification_after'}
        existingTargetStorageIds={
          showImagePicker === 'before'
            ? beforeItems.map((i) => i.storageId).filter(Boolean) as string[]
            : afterItems.map((i) => i.storageId).filter(Boolean) as string[]
        }
        contradictoryStorageIds={
          showImagePicker === 'before'
            ? (displayedAfterItems.map((i) => i.storageId).filter(Boolean) as string[])
            : (displayedBeforeItems.map((i) => i.storageId).filter(Boolean) as string[])
        }
        maxSelectable={
          showImagePicker === 'before'
            ? Math.max(1, maxBeforePhotos - beforeItems.length)
            : Math.max(1, maxAfterPhotos - afterItems.length)
        }
        allowCaptionInput={false}
        onClose={() => setShowImagePicker(null)}
        onSelectCapturedImage={async (prepared, cap) => {
          const role = showImagePicker;
          if (role) await handleBatchCaptured(role, [prepared], cap);
        }}
        onSelectCapturedImages={async (preparedList, cap) => {
          const role = showImagePicker;
          if (role) await handleBatchCaptured(role, preparedList, cap);
        }}
        onSelectExistingItems={async (chosen) => {
          const role = showImagePicker;
          if (role) await handleBulkExistingSelected(role, chosen);
        }}
      />

      {/* Full Screen Multi-Photo Carousel & Draft Removal */}
      <FullScreenImagePreviewModal
        visible={Boolean(previewState)}
        images={previewState?.images ?? []}
        initialIndex={previewState?.initialIndex ?? 0}
        issueId={issueId as Id<'issues'>}
        userId={userId}
        canEditCaption={false}
        canRemove={Boolean(previewState && canCaptureNewEvidence)}
        onClose={() => setPreviewState(null)}
        onRemoveAt={async (idx) => {
          if (!previewState) return;
          const role = previewState.role;
          const currentDisplayed =
            role === 'before' ? displayedBeforeItems : displayedAfterItems;
          const target = currentDisplayed[idx];
          if (target) {
            await handleRemoveItems(role, [target]);
          }
          setPreviewState((prev) => {
            if (!prev) return null;
            const nextImgs = prev.images.filter((_, i) => i !== idx);
            return nextImgs.length > 0 ? { ...prev, images: nextImgs } : null;
          });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  headerContainer: {
    borderBottomWidth: 1.5,
    zIndex: 10,
  },
  headerLight: {
    backgroundColor: 'rgba(255,255,255,0.7)',
    borderColor: 'rgba(0,0,0,0.05)',
  },
  headerDark: {
    backgroundColor: 'rgba(15,23,42,0.7)',
    borderColor: 'rgba(255,255,255,0.06)',
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: -0.8,
  },
  headerSubtitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#94A3B8',
    letterSpacing: 1.2,
    marginTop: 2,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.05)',
  },
  stepperContainer: {
    flexDirection: 'row',
    paddingHorizontal: 24,
    paddingBottom: 20,
    gap: 12,
  },
  stepItem: {
    flex: 1,
  },
  stepTrack: {
    height: 4,
    backgroundColor: 'rgba(0,0,0,0.05)',
    borderRadius: 2,
    overflow: 'hidden',
  },
  stepFill: {
    height: '100%',
    backgroundColor: '#10B981',
    borderRadius: 2,
  },
  stepText: {
    fontSize: 9,
    fontWeight: '800',
    marginTop: 6,
    textAlign: 'center',
    letterSpacing: 0.5,
  },
  card: {
    borderRadius: 32,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.8)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 5,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sectionHeaderTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  sectionIconBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
  },
  sectionTitleText: {
    fontSize: 17,
    fontWeight: '900',
    letterSpacing: -0.4,
  },
  captureZone: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 34,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: '#0D9488',
    borderStyle: 'dashed',
    backgroundColor: 'rgba(13,148,136,0.03)',
  },
  captureZoneDisabled: {
    borderColor: '#E2E8F0',
    backgroundColor: 'rgba(0,0,0,0.02)',
  },
  locationBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
    borderRadius: 20,
    borderWidth: 1.5,
  },
  locationBoxCapturing: {
    backgroundColor: 'rgba(245,158,11,0.05)',
    borderColor: 'rgba(245,158,11,0.2)',
  },
  locationBoxSuccess: {
    backgroundColor: 'rgba(16,185,129,0.05)',
    borderColor: 'rgba(16,185,129,0.2)',
  },
  locationBoxPlaceholder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.02)',
    borderWidth: 1.5,
    borderColor: 'rgba(0,0,0,0.04)',
    borderStyle: 'dashed',
  },
  locationLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: '#92400E',
  },
  locationSubText: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
  },
  locationPlaceholderText: {
    fontSize: 12,
    fontWeight: '700',
  },
  submitGrad: {
    height: 60,
    borderRadius: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0D9488',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 15,
  },
  checklistItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0,0,0,0.03)',
  },
  checklistDot: {
    width: 22,
    height: 22,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checklistText: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  notesContainer: {
    borderRadius: 24,
    padding: 20,
    borderWidth: 1.5,
    minHeight: 160,
    position: 'relative',
  },
  notesLight: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
  },
  notesDark: {
    backgroundColor: '#0F172A',
    borderColor: '#1E293B',
  },
  notesInput: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 22,
  },
  notesIconBox: {
    position: 'absolute',
    bottom: 16,
    right: 16,
    width: 28,
    height: 28,
    borderRadius: 10,
    backgroundColor: 'rgba(13,148,136,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  charCountBox: {
    marginTop: 12,
    alignSelf: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.05)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  charCountText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#64748B',
    letterSpacing: 1,
  },
  wordCountBadge: {
    backgroundColor: 'rgba(0,0,0,0.03)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.05)',
  },
  wordCountText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
    padding: 24,
  },
  confirmModalContent: {
    width: '100%',
    borderRadius: 36,
    padding: 32,
    alignItems: 'center',
    borderWidth: 1.5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 20 },
    shadowOpacity: 0.2,
    shadowRadius: 30,
    elevation: 10,
  },
  modalLight: {
    backgroundColor: '#FFFFFF',
    borderColor: 'rgba(255,255,255,0.8)',
  },
  modalDark: {
    backgroundColor: '#0F172A',
    borderColor: 'rgba(255,255,255,0.08)',
  },
  modalHeaderIcon: {
    width: 80,
    height: 80,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
    shadowColor: '#0D9488',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
    marginBottom: 12,
    letterSpacing: -0.5,
  },
  modalMessage: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 32,
    fontWeight: '600',
    paddingHorizontal: 10,
  },
  modalActionRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  modalCancelBtn: {
    flex: 1,
    height: 56,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    fontSize: 15,
    fontWeight: '800',
  },
  modalConfirmBtn: {
    flex: 1.5,
    height: 56,
  },
  modalConfirmGrad: {
    flex: 1,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0D9488',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 15,
  },
  modalConfirmText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
  },
});
