import React, { useState, useEffect, useRef, useCallback } from 'react';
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
  RefreshCw,
  CircleCheck as CheckCircle,
  Navigation,
  Sparkles,
  ShieldCheck,
  Info,
} from 'lucide-react-native';
import * as Location from 'expo-location';
import { BlurView } from 'expo-blur';
import { useMutation } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import Animated, { FadeInDown } from 'react-native-reanimated';
import IssueEvidencePickerModal from './IssueEvidencePickerModal';
import FullScreenImagePreviewModal, { PreviewImageMeta } from './FullScreenImagePreviewModal';

const REWORK_REASONS_MAP = [
  {
    key: 'photo',
    label: 'Photo Quality',
    desc: 'Blurry or unclear evidence photos',
  },
  {
    key: 'location',
    label: 'Wrong Location',
    desc: 'GPS mismatch with issue site',
  },
  {
    key: 'incomplete',
    label: 'Incomplete Work',
    desc: 'Resolution not fully completed',
  },
  {
    key: 'description',
    label: 'Poor Description',
    desc: 'Insufficient resolution details',
  },
  {
    key: 'wrong_issue',
    label: 'Wrong Issue Addressed',
    desc: 'Different problem was resolved',
  },
];

interface Coords {
  latitude: number;
  longitude: number;
}

export interface ResolutionDraftData {
  workCycle?: number;
  beforePhotos?: Id<'_storage'>[];
  afterPhotos?: Id<'_storage'>[];
  beforePhotoUrls?: (string | null)[];
  afterPhotoUrls?: (string | null)[];
  beforeLocation?: Coords;
  afterLocation?: Coords;
  beforeSource?: string;
  afterSource?: string;
  notes?: string;
  updatedAt?: number;
}

export function buildResolutionDraftStorageKey(issueId: string, workCycle?: number): string {
  return `citycare_resolution_draft_${issueId}_cycle_${workCycle ?? 1}`;
}

interface LocalResolutionDraft {
  beforeLocalUri?: string | null;
  afterLocalUri?: string | null;
  beforeStorageId?: string | null;
  afterStorageId?: string | null;
  beforeEvidenceId?: string | null;
  afterEvidenceId?: string | null;
  beforeUploadError?: string | null;
  afterUploadError?: string | null;
  beforeLocation?: Coords | null;
  afterLocation?: Coords | null;
  beforeSource?: string | null;
  afterSource?: string | null;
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
    beforeLocation: Coords | null;
    afterLocation: Coords | null;
    notes: string;
    isBeforeImageReplaced: boolean;
    isAfterImageReplaced: boolean;
    isNotesReplaced: boolean;
  }) => Promise<void> | void;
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
        Auto-captured upon photographic evidence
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
  const [beforeImage, setBeforeImage] = useState<string | null>(null);
  const [afterImage, setAfterImage] = useState<string | null>(null);
  const [beforeStorageId, setBeforeStorageId] = useState<Id<'_storage'> | null>(null);
  const [afterStorageId, setAfterStorageId] = useState<Id<'_storage'> | null>(null);
  const [beforeEvidenceId, setBeforeEvidenceId] = useState<Id<'issueEvidence'> | null>(null);
  const [afterEvidenceId, setAfterEvidenceId] = useState<Id<'issueEvidence'> | null>(null);
  const [beforeUploadError, setBeforeUploadError] = useState<string | null>(null);
  const [afterUploadError, setAfterUploadError] = useState<string | null>(null);
  const [uploadingFor, setUploadingFor] = useState<'before' | 'after' | null>(null);
  const [isSubmittingFinal, setIsSubmittingFinal] = useState(false);

  const [beforeLocation, setBeforeLocation] = useState<Coords | null>(null);
  const [afterLocation, setAfterLocation] = useState<Coords | null>(null);
  const [notes, setNotes] = useState('');
  const [capturingFor, setCapturingFor] = useState<'before' | 'after' | null>(null);
  const [showImagePicker, setShowImagePicker] = useState<'before' | 'after' | null>(null);
  const [beforeSource, setBeforeSource] = useState<string | null>(null);
  const [afterSource, setAfterSource] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{
    role: 'before' | 'after';
    meta: PreviewImageMeta;
  } | null>(null);
  const [hasLocationPermission, setHasLocationPermission] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);

  const isRework = status === 'rework_required';
  const draftStorageKey = buildResolutionDraftStorageKey(issueId, workCycle);
  const draftHydratedRef = useRef(false);
  const noteSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const authorizeUploadMutation = useMutation(api.fieldOfficers.authorizeResolutionUpload);
  const retryUploadUrlMutation = useMutation(api.fieldOfficers.retryResolutionUploadUrl);
  const attachEvidenceMutation = useMutation(api.fieldOfficers.attachResolutionEvidence);
  const selectExistingEvidenceMutation = useMutation(
    api.fieldOfficers.selectExistingEvidenceForVerification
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
        // Local AsyncStorage persistence is best-effort alongside server draft
      }
    },
    [draftStorageKey]
  );

  // Hydrate staged evidence & notes from local draft + server verificationDraft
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

      const serverBeforeId = existingDraft?.beforePhotos?.[0] ?? null;
      const serverAfterId = existingDraft?.afterPhotos?.[0] ?? null;
      const serverBeforeUrl = existingDraft?.beforePhotoUrls?.[0] ?? null;
      const serverAfterUrl = existingDraft?.afterPhotoUrls?.[0] ?? null;

      const resolvedBeforeSid =
        serverBeforeId ?? (localDraft?.beforeStorageId as Id<'_storage'> | null) ?? null;
      const resolvedAfterSid =
        serverAfterId ?? (localDraft?.afterStorageId as Id<'_storage'> | null) ?? null;

      const resolvedBeforeUri = serverBeforeUrl ?? localDraft?.beforeLocalUri ?? null;
      const resolvedAfterUri = serverAfterUrl ?? localDraft?.afterLocalUri ?? null;

      if (resolvedBeforeUri) setBeforeImage((prev) => prev ?? resolvedBeforeUri);
      if (resolvedAfterUri) setAfterImage((prev) => prev ?? resolvedAfterUri);
      if (resolvedBeforeSid) setBeforeStorageId((prev) => prev ?? resolvedBeforeSid);
      if (resolvedAfterSid) setAfterStorageId((prev) => prev ?? resolvedAfterSid);
      if (localDraft?.beforeEvidenceId) {
        setBeforeEvidenceId((prev) => prev ?? (localDraft.beforeEvidenceId as Id<'issueEvidence'>));
      }
      if (localDraft?.afterEvidenceId) {
        setAfterEvidenceId((prev) => prev ?? (localDraft.afterEvidenceId as Id<'issueEvidence'>));
      }
      if (!resolvedBeforeSid && localDraft?.beforeUploadError) {
        setBeforeUploadError((prev) => prev ?? localDraft.beforeUploadError ?? null);
      }
      if (!resolvedAfterSid && localDraft?.afterUploadError) {
        setAfterUploadError((prev) => prev ?? localDraft.afterUploadError ?? null);
      }

      const resolvedBeforeLoc = existingDraft?.beforeLocation ?? localDraft?.beforeLocation ?? null;
      const resolvedAfterLoc = existingDraft?.afterLocation ?? localDraft?.afterLocation ?? null;
      if (resolvedBeforeLoc) setBeforeLocation((prev) => prev ?? resolvedBeforeLoc);
      if (resolvedAfterLoc) setAfterLocation((prev) => prev ?? resolvedAfterLoc);
      if (existingDraft?.beforeSource ?? localDraft?.beforeSource) {
        setBeforeSource((prev) => prev ?? (existingDraft?.beforeSource ?? localDraft?.beforeSource ?? null));
      }
      if (existingDraft?.afterSource ?? localDraft?.afterSource) {
        setAfterSource((prev) => prev ?? (existingDraft?.afterSource ?? localDraft?.afterSource ?? null));
      }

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

  // Effective data getters (staged draft || previousWork fallback for rework)
  const effectiveBeforeImage = beforeImage || (isRework ? previousWork?.beforePhotos?.[0] : null);
  const effectiveAfterImage = afterImage || (isRework ? previousWork?.afterPhotos?.[0] : null);
  const effectiveBeforeLocation =
    beforeLocation || (isRework ? previousWork?.beforeLocation : null);
  const effectiveAfterLocation = afterLocation || (isRework ? previousWork?.afterLocation : null);
  const effectiveNotes = notes.trim() || (isRework ? previousWork?.notes || '' : '');

  const isBeforeReplaced = !!beforeImage;
  const isAfterReplaced = !!afterImage;
  const isNotesReplaced = notes.trim().length > 0;

  useEffect(() => {
    let active = true;
    Location.requestForegroundPermissionsAsync()
      .then(({ status: permStatus }) => {
        if (active) {
          setHasLocationPermission(permStatus === 'granted');
        }
      })
      .catch((error) => {
        console.error('Error requesting location permission:', error);
      });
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
    } catch (error) {
      Alert.alert('Location Error', 'Failed to capture GPS location. Please try again.');
      console.error('Error capturing location:', error);
      return null;
    } finally {
      setCapturingFor(null);
    }
  };

  const uploadBlobAndAttach = async (opts: {
    type: 'before' | 'after';
    imageUri: string;
    source?: 'camera' | 'gallery';
    coords?: Coords | null;
    existingEvidenceId?: Id<'issueEvidence'> | null;
  }) => {
    const { type, imageUri, source = 'camera', coords, existingEvidenceId } = opts;
    if (!userId) {
      throw new Error('Field Officer session unavailable.');
    }

    setUploadingFor(type);
    if (type === 'before') setBeforeUploadError(null);
    else setAfterUploadError(null);

    try {
      let activeEvidenceId = existingEvidenceId ?? null;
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
          evidenceType: type,
          evidenceSource: source,
        });
        activeEvidenceId = authRes.evidenceId;
        uploadUrl = authRes.uploadUrl;
        if (type === 'before') {
          setBeforeEvidenceId(activeEvidenceId);
          setBeforeSource(source);
          await persistLocalDraft({
            beforeEvidenceId: String(activeEvidenceId),
            beforeSource: source,
          });
        } else {
          setAfterEvidenceId(activeEvidenceId);
          setAfterSource(source);
          await persistLocalDraft({
            afterEvidenceId: String(activeEvidenceId),
            afterSource: source,
          });
        }
      }

      const fileRes = await fetch(imageUri);
      const blob = await fileRes.blob();
      const uploadRes = await fetch(uploadUrl, {
        method: 'POST',
        headers: { 'Content-Type': blob.type || 'image/jpeg' },
        body: blob,
      });

      if (!uploadRes.ok) {
        throw new Error(`Upload failed (${uploadRes.status}). Tap Retry Upload.`);
      }

      const uploadedJson = await uploadRes.json();
      const uploadedStorageId = uploadedJson?.storageId as Id<'_storage'> | undefined;
      if (!uploadedStorageId) {
        throw new Error('Storage upload did not return an asset ID.');
      }

      await attachEvidenceMutation({
        userId,
        issueId: issueId as Id<'issues'>,
        evidenceId: activeEvidenceId,
        storageId: uploadedStorageId,
        coordinates: coords ?? undefined,
      });

      if (type === 'before') {
        setBeforeStorageId(uploadedStorageId);
        setBeforeUploadError(null);
        await persistLocalDraft({
          beforeLocalUri: imageUri,
          beforeStorageId: String(uploadedStorageId),
          beforeEvidenceId: String(activeEvidenceId),
          beforeUploadError: null,
        });
      } else {
        setAfterStorageId(uploadedStorageId);
        setAfterUploadError(null);
        await persistLocalDraft({
          afterLocalUri: imageUri,
          afterStorageId: String(uploadedStorageId),
          afterEvidenceId: String(activeEvidenceId),
          afterUploadError: null,
        });
      }
    } catch (err: any) {
      const msg = String(err?.data ?? err?.message ?? 'Upload failed.')
        .replace(/^ConvexError:\s*/i, '')
        .trim();
      if (type === 'before') {
        setBeforeStorageId(null);
        setBeforeUploadError(msg);
        await persistLocalDraft({
          beforeLocalUri: imageUri,
          beforeStorageId: null,
          beforeUploadError: msg,
        });
      } else {
        setAfterStorageId(null);
        setAfterUploadError(msg);
        await persistLocalDraft({
          afterLocalUri: imageUri,
          afterStorageId: null,
          afterUploadError: msg,
        });
      }
    } finally {
      setUploadingFor(null);
    }
  };

  const handleRetryUpload = async (type: 'before' | 'after') => {
    const uri = type === 'before' ? beforeImage : afterImage;
    const evId = type === 'before' ? beforeEvidenceId : afterEvidenceId;
    const coords = type === 'before' ? beforeLocation : afterLocation;
    if (!uri) return;

    if (!evId && !canCaptureNewEvidence) {
      if (onRequireWorkCheckIn) {
        onRequireWorkCheckIn();
      } else {
        Alert.alert(
          'Work Visit Required',
          captureBlockReason || 'Check in on site to authorize this photo upload.'
        );
      }
      return;
    }

    await uploadBlobAndAttach({
      type,
      imageUri: uri,
      coords,
      existingEvidenceId: evId,
    });
  };

  const requestEvidencePicker = (type: 'before' | 'after') => {
    if (!canCaptureNewEvidence) {
      if (onRequireWorkCheckIn) {
        onRequireWorkCheckIn();
      } else {
        Alert.alert(
          'Active Work Visit Required',
          captureBlockReason ||
            'Check in at the issue site with an eligible work purpose before capturing or replacing evidence photos.'
        );
      }
      return;
    }
    setShowImagePicker(type);
  };

  const handleImageCaptured = async (
    imageUri: string,
    type: 'before' | 'after',
    source: 'camera' | 'gallery' = 'camera'
  ) => {
    if (type === 'before') {
      setBeforeImage(imageUri);
      setBeforeStorageId(null);
      setBeforeEvidenceId(null);
      setBeforeUploadError(null);
      setBeforeSource(source);
      void persistLocalDraft({
        beforeLocalUri: imageUri,
        beforeStorageId: null,
        beforeEvidenceId: null,
        beforeUploadError: null,
        beforeSource: source,
      });
    } else {
      setAfterImage(imageUri);
      setAfterStorageId(null);
      setAfterEvidenceId(null);
      setAfterUploadError(null);
      setAfterSource(source);
      void persistLocalDraft({
        afterLocalUri: imageUri,
        afterStorageId: null,
        afterEvidenceId: null,
        afterUploadError: null,
        afterSource: source,
      });
    }
    setShowImagePicker(null);
    const coords = await captureLocationFor(type);
    await uploadBlobAndAttach({
      type,
      imageUri,
      source,
      coords,
      existingEvidenceId: null,
    });
  };

  const handleExistingSelected = async (
    type: 'before' | 'after',
    chosen: {
      storageId: string;
      imageUrl: string | null;
      evidenceSource: string;
    }
  ) => {
    if (!userId) return;
    setUploadingFor(type);
    try {
      const coords = await captureLocationFor(type);
      const res = await selectExistingEvidenceMutation({
        userId,
        issueId: issueId as Id<'issues'>,
        role: type,
        storageId: chosen.storageId as Id<'_storage'>,
        coordinates: coords ?? undefined,
      });

      const resolvedUrl = res.url ?? chosen.imageUrl ?? null;
      if (type === 'before') {
        setBeforeImage(resolvedUrl);
        setBeforeStorageId(res.storageId);
        setBeforeUploadError(null);
        setBeforeSource(res.evidenceSource);
        await persistLocalDraft({
          beforeLocalUri: resolvedUrl,
          beforeStorageId: String(res.storageId),
          beforeSource: res.evidenceSource,
          beforeUploadError: null,
        });
      } else {
        setAfterImage(resolvedUrl);
        setAfterStorageId(res.storageId);
        setAfterUploadError(null);
        setAfterSource(res.evidenceSource);
        await persistLocalDraft({
          afterLocalUri: resolvedUrl,
          afterStorageId: String(res.storageId),
          afterSource: res.evidenceSource,
          afterUploadError: null,
        });
      }
    } catch (err: any) {
      const msg = String(err?.data ?? err?.message ?? 'Failed to select existing evidence.')
        .replace(/^ConvexError:\s*/i, '')
        .trim();
      Alert.alert('Cannot Select Evidence', msg);
    } finally {
      setUploadingFor(null);
    }
  };

  const handleNotesChange = (text: string) => {
    setNotes(text);
    if (!draftHydratedRef.current) return;
    if (noteSyncTimeoutRef.current) {
      clearTimeout(noteSyncTimeoutRef.current);
    }
    noteSyncTimeoutRef.current = setTimeout(() => {
      void persistLocalDraft({ notes: text });
      if (userId && (canCaptureNewEvidence || canSubmitResolution || Boolean(existingDraft))) {
        void saveDraftMutation({
          userId,
          issueId: issueId as Id<'issues'>,
          notes: text.trim() || undefined,
          beforeLocation: beforeLocation ?? undefined,
          afterLocation: afterLocation ?? undefined,
        }).catch(() => {
          // Best-effort draft save during typing
        });
      }
    }, 650);
  };

  const wordCount = effectiveNotes
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0).length;
  const isNotesValid = wordCount >= 10;

  const isBeforeUploadedOrKept = isBeforeReplaced
    ? Boolean(beforeStorageId) && !beforeUploadError
    : Boolean(isRework && previousWork?.beforePhotos?.[0]);
  const isAfterUploadedOrKept = isAfterReplaced
    ? Boolean(afterStorageId) && !afterUploadError
    : Boolean(isRework && previousWork?.afterPhotos?.[0]);

  const isReady =
    !!effectiveBeforeImage &&
    !!effectiveAfterImage &&
    isBeforeUploadedOrKept &&
    isAfterUploadedOrKept &&
    !!effectiveBeforeLocation &&
    !!effectiveAfterLocation &&
    !!effectiveNotes.trim() &&
    isNotesValid &&
    !uploadingFor &&
    !isSubmittingFinal;

  const handleSubmit = async () => {
    if (uploadingFor) {
      Alert.alert('Upload In Progress', 'Please wait for evidence upload to finish.');
      return;
    }
    if (!effectiveBeforeImage) {
      Alert.alert('Required', 'Please capture a before image');
      return;
    }
    if (isBeforeReplaced && (!beforeStorageId || beforeUploadError)) {
      Alert.alert(
        'Before Photo Upload Pending',
        beforeUploadError || 'Retry uploading the before photo before continuing.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Retry Upload', onPress: () => void handleRetryUpload('before') },
        ]
      );
      return;
    }
    if (!effectiveBeforeLocation) {
      Alert.alert('Required', 'Before location is missing');
      return;
    }
    if (!effectiveAfterImage) {
      Alert.alert('Required', 'Please capture an after image');
      return;
    }
    if (isAfterReplaced && (!afterStorageId || afterUploadError)) {
      Alert.alert(
        'After Photo Upload Pending',
        afterUploadError || 'Retry uploading the after photo before continuing.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Retry Upload', onPress: () => void handleRetryUpload('after') },
        ]
      );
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

    // Save draft reliably before checkout or final submit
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

    const resolvedBeforeStorageId = isBeforeReplaced
      ? beforeStorageId
      : isRework && previousWork?.beforePhotosId?.[0]
        ? (previousWork.beforePhotosId[0] as Id<'_storage'>)
        : null;

    const resolvedAfterStorageId = isAfterReplaced
      ? afterStorageId
      : isRework && previousWork?.afterPhotosId?.[0]
        ? (previousWork.afterPhotosId[0] as Id<'_storage'>)
        : null;

    const finalData = {
      beforeImage: effectiveBeforeImage ?? null,
      afterImage: effectiveAfterImage ?? null,
      beforeStorageId: resolvedBeforeStorageId,
      afterStorageId: resolvedAfterStorageId,
      beforeLocation: effectiveBeforeLocation ?? null,
      afterLocation: effectiveAfterLocation ?? null,
      notes: effectiveNotes,
      isBeforeImageReplaced: isBeforeReplaced,
      isAfterImageReplaced: isAfterReplaced,
      isNotesReplaced: isNotesReplaced,
    };

    try {
      await onSubmit(finalData);
    } finally {
      setIsSubmittingFinal(false);
    }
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
              { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' },
            ]}
            activeOpacity={0.7}>
            <X color={isDark ? '#94A3B8' : '#64748B'} size={20} strokeWidth={2.5} />
          </TouchableOpacity>
        </View>

        {/* Premium Progress Stepper */}
        <View style={styles.stepperContainer}>
          {['EVIDENCE', 'VERIFICATION', 'REMARKS', 'FINALIZE'].map((step, i) => {
            const stepDone = [
              !!effectiveBeforeImage && !!effectiveBeforeLocation,
              !!effectiveAfterImage && !!effectiveAfterLocation,
              !!effectiveNotes.trim(),
              isReady,
            ][i];
            const isCurrent =
              !stepDone &&
              (i === 0 ||
                [
                  !!effectiveBeforeImage && !!effectiveBeforeLocation,
                  !!effectiveAfterImage && !!effectiveAfterLocation,
                  !!effectiveNotes.trim(),
                ][i - 1]);

            return (
              <View key={i} style={styles.stepItem}>
                <View
                  style={[
                    styles.stepTrack,
                    isCurrent && { backgroundColor: isDark ? '#1E293B' : '#E2E8F0' },
                  ]}>
                  <View style={[styles.stepFill, { width: stepDone ? '100%' : '0%' }]} />
                </View>
                <Text
                  style={[
                    styles.stepText,
                    { color: stepDone ? '#0D9488' : isDark ? '#475569' : '#94A3B8' },
                    (isCurrent || (i === 3 && isReady)) && {
                      color: isDark ? '#F8FAFC' : '#0F172A',
                      fontWeight: '900',
                    },
                  ]}>
                  {step}
                </Text>
              </View>
            );
          })}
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
              Active site visit verified. Capture and upload photos now, then check out with outcome
              &ldquo;Work Completed&rdquo; to finalize submission.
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
                <View className="mb-4 gap-3">
                  {previousWork.reworkReasons.map((reasonLabel, idx) => {
                    const reasonData = REWORK_REASONS_MAP.find((r) => r.label === reasonLabel);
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
        {/* ── Before Image ── */}
        <View className="rounded-3xl bg-white p-5 dark:bg-slate-900" style={styles.card}>
          <SectionHeader
            icon={<Camera size={16} color="#0EA5A4" strokeWidth={2.5} />}
            title="Before Image"
            badge={
              uploadingFor === 'before'
                ? 'Uploading...'
                : beforeUploadError
                  ? 'Upload Failed'
                  : isBeforeReplaced && beforeStorageId
                    ? 'Uploaded'
                    : isRework && !isBeforeReplaced
                      ? 'Evidence Kept'
                      : 'Required'
            }
            badgeColor={
              uploadingFor === 'before'
                ? 'amber'
                : beforeUploadError
                  ? 'red'
                  : isBeforeUploadedOrKept
                    ? 'green'
                    : 'red'
            }
          />

          {effectiveBeforeImage ? (
            <TouchableOpacity
              activeOpacity={0.92}
              onPress={() =>
                setPreviewMeta({
                  role: 'before',
                  meta: {
                    uri: effectiveBeforeImage,
                    label: 'Before Evidence Photo',
                    evidenceSource: beforeSource ?? (isRework && !isBeforeReplaced ? 'rework_carry_forward' : 'camera'),
                    evidenceType: 'before',
                    workCycle,
                  },
                })
              }
              style={styles.imageWrap}>
              <Image
                source={{ uri: effectiveBeforeImage }}
                style={styles.previewImage}
                resizeMode="cover"
              />
              <LinearGradient
                colors={['transparent', 'rgba(0,0,0,0.6)']}
                style={styles.imageGradient}
              />
              <TouchableOpacity
                onPress={() => requestEvidencePicker('before')}
                style={styles.retakeBtn}
                activeOpacity={0.85}>
                <RefreshCw size={13} color="#FFFFFF" strokeWidth={2.5} />
                <Text className="ml-1 text-[12px] font-bold text-white">
                  {isBeforeReplaced ? 'Change' : 'Change Evidence'}
                </Text>
              </TouchableOpacity>
              {uploadingFor === 'before' && (
                <View className="absolute left-3 top-3 flex-row items-center gap-1.5 rounded-md bg-slate-900/80 px-2.5 py-1">
                  <ActivityIndicator size="small" color="#2DD4BF" />
                  <Text className="text-[10px] font-black text-white">UPLOADING...</Text>
                </View>
              )}
              {uploadingFor !== 'before' && isBeforeReplaced && beforeStorageId && (
                <View className="absolute left-3 top-3 rounded-md bg-emerald-600 px-2 py-1">
                  <Text className="text-[10px] font-black text-white">
                    {beforeSource === 'existing_checklist'
                      ? 'REUSED · CHECKLIST'
                      : beforeSource === 'rework_carry_forward'
                      ? 'REUSED · PRIOR CYCLE'
                      : 'SYNCED'}
                  </Text>
                </View>
              )}
              {!isBeforeReplaced && isRework && (
                <View className="absolute left-3 top-3 rounded-md bg-emerald-500 px-2 py-1">
                  <Text className="text-[10px] font-black text-white">PREVIOUS SUBMISSION</Text>
                </View>
              )}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={() => requestEvidencePicker('before')}
              activeOpacity={0.8}
              style={styles.captureZone}>
              <View className="mb-3 h-14 w-14 items-center justify-center rounded-2xl bg-teal-50 dark:bg-teal-900/30">
                <Camera size={24} color="#0EA5A4" strokeWidth={2.5} />
              </View>
              <Text className="text-[14px] font-extrabold text-teal-600 dark:text-teal-400">
                Add Before Photo
              </Text>
              <Text className="mt-1 text-[12px] font-medium text-slate-400 dark:text-slate-500">
                Camera, gallery, or reuse existing issue evidence
              </Text>
            </TouchableOpacity>
          )}

          {beforeUploadError && (
            <View className="mt-3 flex-row items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
              <Text className="flex-1 text-[12px] font-semibold text-amber-800 dark:text-amber-300">
                {beforeUploadError}
              </Text>
              <TouchableOpacity
                onPress={() => void handleRetryUpload('before')}
                disabled={uploadingFor === 'before'}
                className="rounded-lg bg-amber-600 px-3 py-1.5">
                <Text className="text-[11px] font-extrabold text-white">Retry Upload</Text>
              </TouchableOpacity>
            </View>
          )}

          <View className="mt-3">
            <LocationBlock
              label="Before Location"
              coords={effectiveBeforeLocation ?? null}
              isCapturing={capturingFor === 'before'}
            />
          </View>
        </View>

        {/* ── After Image ── */}
        <View className="rounded-3xl bg-white p-5 dark:bg-slate-900" style={styles.card}>
          <SectionHeader
            icon={<CheckCircle2 size={16} color="#0EA5A4" strokeWidth={2.5} />}
            title="After Image"
            badge={
              uploadingFor === 'after'
                ? 'Uploading...'
                : afterUploadError
                  ? 'Upload Failed'
                  : isAfterReplaced && afterStorageId
                    ? 'Uploaded'
                    : isRework && !isAfterReplaced
                      ? 'Evidence Kept'
                      : 'Required'
            }
            badgeColor={
              uploadingFor === 'after'
                ? 'amber'
                : afterUploadError
                  ? 'red'
                  : isAfterUploadedOrKept
                    ? 'green'
                    : 'red'
            }
          />

          {effectiveAfterImage ? (
            <TouchableOpacity
              activeOpacity={0.92}
              onPress={() =>
                setPreviewMeta({
                  role: 'after',
                  meta: {
                    uri: effectiveAfterImage,
                    label: 'After Evidence Photo',
                    evidenceSource: afterSource ?? (isRework && !isAfterReplaced ? 'rework_carry_forward' : 'camera'),
                    evidenceType: 'after',
                    workCycle,
                  },
                })
              }
              style={styles.imageWrap}>
              <Image
                source={{ uri: effectiveAfterImage }}
                style={styles.previewImage}
                resizeMode="cover"
              />
              <LinearGradient
                colors={['transparent', 'rgba(0,0,0,0.6)']}
                style={styles.imageGradient}
              />
              <TouchableOpacity
                onPress={() => requestEvidencePicker('after')}
                style={styles.retakeBtn}
                activeOpacity={0.85}>
                <RefreshCw size={13} color="#FFFFFF" strokeWidth={2.5} />
                <Text className="ml-1 text-[12px] font-bold text-white">
                  {isAfterReplaced ? 'Change' : 'Change Evidence'}
                </Text>
              </TouchableOpacity>
              {uploadingFor === 'after' && (
                <View className="absolute left-3 top-3 flex-row items-center gap-1.5 rounded-md bg-slate-900/80 px-2.5 py-1">
                  <ActivityIndicator size="small" color="#2DD4BF" />
                  <Text className="text-[10px] font-black text-white">UPLOADING...</Text>
                </View>
              )}
              {uploadingFor !== 'after' && isAfterReplaced && afterStorageId && (
                <View className="absolute left-3 top-3 rounded-md bg-emerald-600 px-2 py-1">
                  <Text className="text-[10px] font-black text-white">
                    {afterSource === 'existing_checklist'
                      ? 'REUSED · CHECKLIST'
                      : afterSource === 'rework_carry_forward'
                      ? 'REUSED · PRIOR CYCLE'
                      : 'SYNCED'}
                  </Text>
                </View>
              )}
              {!isAfterReplaced && isRework && (
                <View className="absolute left-3 top-3 rounded-md bg-emerald-500 px-2 py-1">
                  <Text className="text-[10px] font-black text-white">PREVIOUS SUBMISSION</Text>
                </View>
              )}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={() =>
                effectiveBeforeImage
                  ? requestEvidencePicker('after')
                  : Alert.alert('Required', 'Capture or select the before image first')
              }
              activeOpacity={effectiveBeforeImage ? 0.8 : 1}
              style={[styles.captureZone, !effectiveBeforeImage && styles.captureZoneDisabled]}>
              <View
                className={`mb-3 h-14 w-14 items-center justify-center rounded-2xl ${effectiveBeforeImage ? 'bg-teal-50 dark:bg-teal-900/30' : 'bg-slate-100 dark:bg-slate-800'}`}>
                <Camera
                  size={24}
                  color={effectiveBeforeImage ? '#0EA5A4' : '#94A3B8'}
                  strokeWidth={2.5}
                />
              </View>
              <Text
                className={`text-[14px] font-extrabold ${effectiveBeforeImage ? 'text-teal-600 dark:text-teal-400' : 'text-slate-300 dark:text-slate-600'}`}>
                Add After Photo
              </Text>
              <Text className="mt-1 text-[12px] font-medium text-slate-400 dark:text-slate-500">
                {effectiveBeforeImage
                  ? 'Camera, gallery, or reuse existing issue evidence'
                  : 'Complete before image first'}
              </Text>
            </TouchableOpacity>
          )}

          {afterUploadError && (
            <View className="mt-3 flex-row items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
              <Text className="flex-1 text-[12px] font-semibold text-amber-800 dark:text-amber-300">
                {afterUploadError}
              </Text>
              <TouchableOpacity
                onPress={() => void handleRetryUpload('after')}
                disabled={uploadingFor === 'after'}
                className="rounded-lg bg-amber-600 px-3 py-1.5">
                <Text className="text-[11px] font-extrabold text-white">Retry Upload</Text>
              </TouchableOpacity>
            </View>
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
            badge={isRework && !isNotesReplaced ? 'Notes Kept' : 'Required'}
            badgeColor={isRework && !isNotesReplaced ? 'green' : 'red'}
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
          {isRework && !isNotesReplaced && previousWork?.notes && (
            <View className="mt-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/40">
              <Text className="mb-1 text-[11px] font-bold uppercase text-slate-400 dark:text-slate-500">
                Previous Notes Preview
              </Text>
              <Text
                className="text-[12px] font-medium italic text-slate-600 dark:text-slate-400"
                numberOfLines={2}>
                {previousWork.notes}
              </Text>
            </View>
          )}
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

        {/* ── Checklist ── */}
        <View className="rounded-3xl bg-white p-5 dark:bg-slate-900" style={styles.card}>
          <SectionHeader
            icon={<CheckCircle size={16} color="#0EA5A4" strokeWidth={2.5} />}
            title="Submission Checklist"
          />
          <ChecklistItem
            done={!!effectiveBeforeImage && isBeforeUploadedOrKept}
            label={isBeforeReplaced ? 'Before image captured & uploaded' : 'Before image captured'}
          />
          <ChecklistItem done={!!effectiveBeforeLocation} label="Before location recorded" />
          <ChecklistItem
            done={!!effectiveAfterImage && isAfterUploadedOrKept}
            label={isAfterReplaced ? 'After image captured & uploaded' : 'After image captured'}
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
              {isRework
                ? 'Your corrected evidence and documentation will be sent for secondary verification.'
                : 'Your resolution protocol and evidence will be submitted for official Unit Officer verification.'}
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
            disabled={isSubmittingFinal || Boolean(uploadingFor)}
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
                {uploadingFor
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

      {/* ── Unified Evidence Picker Modal ── */}
      <IssueEvidencePickerModal
        visible={showImagePicker !== null}
        title={showImagePicker === 'before' ? 'Before Work Photo' : 'After Work Photo'}
        subtitle="Capture new evidence, pick from gallery, or reuse existing issue photos"
        userId={userId}
        issueId={issueId as Id<'issues'>}
        targetUsage={showImagePicker === 'before' ? 'verification_before' : 'verification_after'}
        contradictoryStorageIds={
          showImagePicker === 'before'
            ? afterStorageId
              ? [String(afterStorageId)]
              : []
            : beforeStorageId
            ? [String(beforeStorageId)]
            : []
        }
        maxSelectable={1}
        allowCaptionInput={false}
        onClose={() => setShowImagePicker(null)}
        onSelectCapturedImage={async (prepared) => {
          const role = showImagePicker;
          if (role) {
            await handleImageCaptured(prepared.uri, role, prepared.source);
          }
        }}
        onSelectExistingItems={async (chosen) => {
          const role = showImagePicker;
          if (role && chosen[0]) {
            await handleExistingSelected(role, chosen[0]);
          }
        }}
      />

      {/* Full Screen Preview & Safe Verification Draft Removal */}
      <FullScreenImagePreviewModal
        visible={Boolean(previewMeta)}
        image={previewMeta?.meta ?? null}
        canEditCaption={false}
        canRemove={Boolean(
          previewMeta &&
            ((previewMeta.role === 'before' && beforeImage) ||
              (previewMeta.role === 'after' && afterImage))
        )}
        onClose={() => setPreviewMeta(null)}
        onRemove={async () => {
          if (!previewMeta) return;
          const role = previewMeta.role;
          if (userId) {
            await removeDraftEvidenceMutation({
              userId,
              issueId: issueId as Id<'issues'>,
              role,
            }).catch(() => {});
          }
          if (role === 'before') {
            setBeforeImage(null);
            setBeforeStorageId(null);
            setBeforeEvidenceId(null);
            setBeforeUploadError(null);
            setBeforeSource(null);
            await persistLocalDraft({
              beforeLocalUri: null,
              beforeStorageId: null,
              beforeEvidenceId: null,
              beforeUploadError: null,
              beforeSource: null,
            });
          } else {
            setAfterImage(null);
            setAfterStorageId(null);
            setAfterEvidenceId(null);
            setAfterUploadError(null);
            setAfterSource(null);
            await persistLocalDraft({
              afterLocalUri: null,
              afterStorageId: null,
              afterEvidenceId: null,
              afterUploadError: null,
              afterSource: null,
            });
          }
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
    marginBottom: 20,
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
  imageWrap: {
    borderRadius: 24,
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1.5,
    borderColor: 'rgba(0,0,0,0.05)',
  },
  previewImage: {
    width: '100%',
    height: 240,
    backgroundColor: '#F1F5F9',
  },
  imageGradient: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 120,
  },
  retakeBtn: {
    position: 'absolute',
    bottom: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15,23,42,0.85)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  captureZone: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
    borderRadius: 24,
    borderWidth: 2.5,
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
    padding: 16,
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
    padding: 16,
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
