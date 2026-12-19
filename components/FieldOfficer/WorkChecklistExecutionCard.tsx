import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMutation, useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ClipboardList,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react-native';
import {
  CHECKLIST_BLOCKED_REASON_CODES,
  CHECKLIST_NA_REASON_CODES,
  CHECKLIST_PHASES,
  ChecklistPhase,
  IssueChecklistItemRecord,
  WORK_CHECKLIST_POLICY,
  doesItemHaveRequiredEvidence,
} from 'lib/checklistConfig';
import { PreparedEvidenceImage } from 'lib/evidenceMedia';
import IssueEvidencePickerModal, { SelectedExistingLibraryItem } from './IssueEvidencePickerModal';
import FullScreenImagePreviewModal, { PreviewImageMeta } from './FullScreenImagePreviewModal';

interface PendingItemUpload {
  itemId: string;
  localUri: string;
  mimeType: string;
  source: 'camera' | 'gallery';
  evidenceId?: Id<'issueEvidence'>;
  caption?: string;
  error?: string;
}

interface WorkChecklistExecutionCardProps {
  issueId: Id<'issues'>;
  userId?: Id<'users'>;
  issueStatus?: string;
  isSiteVisitStatusLoaded?: boolean;
  hasActiveSiteVisit?: boolean;
  hasPendingExceptionReview?: boolean;
  hasRejectedExceptionReview?: boolean;
  hasConflictingActiveVisit?: boolean;
  canAttachChecklistEvidence?: boolean;
  uploadEvidenceReasonCode?: string;
  uploadEvidenceMessage?: string;
  onOpenEvidenceUpload?: () => void;
  onRequireSiteVisit?: (
    mode: 'check_in' | 'change_purpose' | 'enforcement',
    phase: ChecklistPhase,
    reasonMessage: string
  ) => void;
  onRegisterControls?: (controls: {
    expand: () => void;
    selectPhase: (phase: 'all' | ChecklistPhase) => void;
  }) => void;
}

export default function WorkChecklistExecutionCard({
  issueId,
  userId,
  issueStatus,
  isSiteVisitStatusLoaded = true,
  hasActiveSiteVisit = false,
  hasPendingExceptionReview = false,
  hasRejectedExceptionReview = false,
  hasConflictingActiveVisit = false,
  canAttachChecklistEvidence = false,
  uploadEvidenceReasonCode,
  uploadEvidenceMessage,
  onOpenEvidenceUpload,
  onRequireSiteVisit,
  onRegisterControls,
}: WorkChecklistExecutionCardProps) {
  const isDark = useColorScheme() === 'dark';
  const [expanded, setExpanded] = useState(true);
  const [activePhase, setActivePhase] = useState<'all' | ChecklistPhase>('all');

  useEffect(() => {
    onRegisterControls?.({
      expand: () => setExpanded(true),
      selectPhase: (phase) => {
        setExpanded(true);
        setActivePhase(phase);
      },
    });
  }, [onRegisterControls]);
  const [selectedItem, setSelectedItem] = useState<IssueChecklistItemRecord | null>(null);
  const [actionMode, setActionMode] = useState<'complete' | 'blocked' | 'na'>('complete');
  const [noteInput, setNoteInput] = useState('');
  const [reasonCode, setReasonCode] = useState('other');
  const [reasonText, setReasonText] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Per-item evidence picker, upload queue & fullscreen preview
  const [pickerItem, setPickerItem] = useState<IssueChecklistItemRecord | null>(null);
  const [uploadingItemIds, setUploadingItemIds] = useState<Record<string, boolean>>({});
  const [deletingStorageIds, setDeletingStorageIds] = useState<Record<string, boolean>>({});
  const [pendingUploads, setPendingUploads] = useState<Record<string, PendingItemUpload>>({});
  const pendingUploadsRef = useRef<Record<string, PendingItemUpload>>({});
  const [previewTarget, setPreviewTarget] = useState<{
    itemId: string;
    initialIndex: number;
    images: PreviewImageMeta[];
  } | null>(null);

  const data = useQuery(
    api.workChecklists.getIssueChecklist,
    userId ? { userId, issueId } : 'skip'
  );
  const updateItemProgress = useMutation(api.workChecklists.updateChecklistItemProgress);
  const authorizeChecklistUpload = useMutation(
    api.workChecklists.authorizeChecklistEvidenceUpload
  );
  const retryChecklistUploadUrl = useMutation(api.workChecklists.retryChecklistEvidenceUploadUrl);
  const attachChecklistUploaded = useMutation(api.workChecklists.attachChecklistUploadedEvidence);
  const linkExistingToChecklist = useMutation(
    api.workChecklists.linkExistingEvidenceToChecklistItem
  );
  const removeChecklistEvidence = useMutation(api.workChecklists.removeChecklistItemEvidence);
  const updateChecklistCaption = useMutation(api.workChecklists.updateChecklistItemEvidenceCaption);

  const checklist = data?.checklist;
  const compliance = data?.compliance;
  const itemEvidenceMap: Record<string, any[]> = data?.itemEvidence ?? {};
  const maxPhotosPerItem = data?.maxPhotosPerItem ?? WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM;

  const pendingStorageKey = checklist?._id ? `checklist_pending_uploads_${checklist._id}` : null;

  useEffect(() => {
    if (!pendingStorageKey) return;
    let active = true;
    AsyncStorage.getItem(pendingStorageKey)
      .then((raw) => {
        if (active && raw) {
          try {
            const parsed = JSON.parse(raw);
            pendingUploadsRef.current = parsed;
            setPendingUploads(parsed);
          } catch {
            // ignore corrupted storage
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pendingStorageKey]);

  const persistPendingUploads = async (next: Record<string, PendingItemUpload>) => {
    pendingUploadsRef.current = next;
    setPendingUploads(next);
    if (!pendingStorageKey) return;
    try {
      await AsyncStorage.setItem(pendingStorageKey, JSON.stringify(next));
    } catch {
      // best effort local recovery cache
    }
  };

  const filteredItems = useMemo(() => {
    const all: IssueChecklistItemRecord[] = checklist?.items ?? [];
    if (activePhase === 'all') return all;
    return all.filter((i) => i.phase === activePhase);
  }, [checklist?.items, activePhase]);

  const isReadOnly =
    !checklist ||
    !['approved', 'in_progress'].includes(checklist.status) ||
    ['resolved', 'closed', 'withdrawn', 'rejected', 'pending_uo_verification'].includes(
      String(issueStatus ?? '').toLowerCase()
    );

  if (!userId || data === undefined) {
    return null;
  }

  if (!checklist && compliance?.legacyBypass) {
    return null;
  }

  const showSiteVisitRequiredPopup = (
    item: IssueChecklistItemRecord,
    intent: 'task' | 'evidence'
  ): boolean => {
    if (!isSiteVisitStatusLoaded) {
      Alert.alert(
        'Checking Site Visit Status',
        'Verifying your active site visit requirements. Please try again in a moment.'
      );
      return true;
    }

    if (hasConflictingActiveVisit) {
      const msg =
        'You are currently checked in to another issue. Complete or cancel that visit before updating this checklist.';
      Alert.alert('Another Site Visit Is Active', msg, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'View Details',
          onPress: () => onRequireSiteVisit?.('enforcement', item.phase, msg),
        },
      ]);
      return true;
    }

    if (hasPendingExceptionReview) {
      const msg =
        'Your site check-in location exception is pending Unit Officer review. Checklist items and notes remain locked until approved.';
      Alert.alert('Location Review Pending', msg, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'View Status',
          onPress: () => onRequireSiteVisit?.('enforcement', item.phase, msg),
        },
      ]);
      return true;
    }

    if (hasRejectedExceptionReview) {
      const msg =
        'Your site check-in location exception was rejected. Check in within range before updating checklist items or attaching evidence.';
      Alert.alert('Location Exception Rejected', msg, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'View Status',
          onPress: () => onRequireSiteVisit?.('enforcement', item.phase, msg),
        },
      ]);
      return true;
    }

    if (!hasActiveSiteVisit) {
      const msg =
        intent === 'evidence'
          ? 'Please check in at the issue location before attaching photographic evidence to this checklist item.'
          : item.phase === 'pre_work'
          ? 'Check in at the issue site before opening or updating Pre-Work checklist items and notes.'
          : 'Check in at the issue site with a work visit before opening or updating checklist items and notes.';
      Alert.alert('Site Check-In Required', msg, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Check In Now',
          onPress: () => onRequireSiteVisit?.('check_in', item.phase, msg),
        },
      ]);
      return true;
    }

    if (item.phase !== 'pre_work' && !canAttachChecklistEvidence) {
      if (uploadEvidenceReasonCode === 'INVALID_ISSUE_STATUS') {
        const msg =
          uploadEvidenceMessage ||
          'You are checked in. Complete your Pre-Work items and tap Start Work on this issue before updating execution tasks or attaching checklist photos.';
        Alert.alert('Start Work Required', msg, [{ text: 'OK' }]);
        return true;
      }

      const msg =
        intent === 'evidence'
          ? 'Switch your active site visit purpose to a work visit (Start Work / Continue Work / Rework) before attaching checklist photos.'
          : 'Switch your active site visit purpose to a work visit (Start Work / Continue Work / Rework) before updating Work Execution or Post-Work checklist tasks and notes.';
      Alert.alert('Work Visit Required', msg, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Change Purpose',
          onPress: () => onRequireSiteVisit?.('change_purpose', item.phase, msg),
        },
      ]);
      return true;
    }

    return false;
  };

  const promptCheckInRequired = (message?: string) => {
    const cleanMsg =
      message ||
      'Please check in at the issue location before updating checklist tasks or attaching photographic evidence.';
    Alert.alert('Site Check-In Required', cleanMsg, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Check In Now',
        onPress: () => {
          onRequireSiteVisit?.('check_in', 'pre_work', cleanMsg);
        },
      },
    ]);
  };

  const openItemSheet = (item: IssueChecklistItemRecord) => {
    if (isReadOnly) return;
    if (showSiteVisitRequiredPopup(item, 'task')) return;
    setSelectedItem(item);
    setActionMode('complete');
    setNoteInput(item.completionNotes ?? '');
    setReasonCode(CHECKLIST_BLOCKED_REASON_CODES[0].value);
    setReasonText('');
  };

  const handleOpenEvidencePickerForItem = (item: IssueChecklistItemRecord) => {
    if (isReadOnly) return;
    if (showSiteVisitRequiredPopup(item, 'evidence')) return;
    const existingCount = (itemEvidenceMap[item.itemId] ?? []).length;
    if (existingCount >= maxPhotosPerItem) {
      Alert.alert(
        'Attachment Limit Reached',
        `Maximum of ${maxPhotosPerItem} photographs allowed per checklist item.`
      );
      return;
    }
    setPickerItem(item);
  };

  const performUploadForItem = async (
    item: IssueChecklistItemRecord,
    prepared: PreparedEvidenceImage,
    caption?: string,
    existingPending?: PendingItemUpload
  ) => {
    if (!userId || !checklist) return;
    if (showSiteVisitRequiredPopup(item, 'evidence')) return;

    const itemId = item.itemId;
    setUploadingItemIds((prev) => ({ ...prev, [itemId]: true }));

    const nextPendingState = {
      ...pendingUploadsRef.current,
      [itemId]: {
        itemId,
        localUri: prepared.uri,
        mimeType: prepared.mimeType,
        source: prepared.source,
        evidenceId: existingPending?.evidenceId,
        caption,
        error: undefined,
      },
    };
    await persistPendingUploads(nextPendingState);

    try {
      let activeEvidenceId = existingPending?.evidenceId;
      let uploadUrl: string;

      if (activeEvidenceId) {
        const retryRes = await retryChecklistUploadUrl({
          userId,
          evidenceId: activeEvidenceId,
        });
        uploadUrl = retryRes.uploadUrl;
      } else {
        const authRes = await authorizeChecklistUpload({
          userId,
          checklistId: checklist._id,
          itemId,
          evidenceSource: prepared.source,
          caption,
        });
        activeEvidenceId = authRes.evidenceId;
        uploadUrl = authRes.uploadUrl;
        await persistPendingUploads({
          ...nextPendingState,
          [itemId]: { ...nextPendingState[itemId], evidenceId: activeEvidenceId },
        });
      }

      const fileRes = await fetch(prepared.uri);
      const blob = await fileRes.blob();
      const uploadRes = await fetch(uploadUrl, {
        method: 'POST',
        headers: { 'Content-Type': blob.type || prepared.mimeType || 'image/jpeg' },
        body: blob,
      });

      if (!uploadRes.ok) {
        throw new Error(`Upload failed (${uploadRes.status}). Tap Retry Upload.`);
      }

      const uploadedJson = await uploadRes.json();
      const storageId = uploadedJson?.storageId as Id<'_storage'> | undefined;
      if (!storageId) {
        throw new Error('Upload succeeded without returning a storage ID.');
      }

      await attachChecklistUploaded({
        userId,
        checklistId: checklist._id,
        itemId,
        evidenceId: activeEvidenceId!,
        storageId,
        caption,
        contentType: blob.type || prepared.mimeType || 'image/jpeg',
        fileSizeBytes: blob.size,
      });

      const cleared = { ...pendingUploadsRef.current };
      delete cleared[itemId];
      await persistPendingUploads(cleared);
    } catch (err: any) {
      const msg = String(err?.data ?? err?.message ?? 'Upload failed.')
        .replace(/^ConvexError:\s*/i, '')
        .trim();

      if (msg.toLowerCase().includes('check in') || msg.toLowerCase().includes('work visit')) {
        const cleared = { ...pendingUploadsRef.current };
        delete cleared[itemId];
        await persistPendingUploads(cleared);
        promptCheckInRequired(msg);
      } else {
        await persistPendingUploads({
          ...pendingUploadsRef.current,
          [itemId]: {
            ...(pendingUploadsRef.current[itemId] ?? nextPendingState[itemId]),
            error: msg,
          },
        });
      }
    } finally {
      setUploadingItemIds((prev) => ({ ...prev, [itemId]: false }));
    }
  };

  const performMultiUploadForItem = async (
    item: IssueChecklistItemRecord,
    preparedList: PreparedEvidenceImage[],
    caption?: string
  ) => {
    const existingCount = (itemEvidenceMap[item.itemId] ?? []).length;
    const availableSlots = Math.max(0, maxPhotosPerItem - existingCount);
    const toUpload = preparedList.slice(0, availableSlots);
    if (toUpload.length < preparedList.length) {
      Alert.alert(
        'Attachment Limit',
        `Only ${availableSlots} slot(s) remaining for this item (max ${maxPhotosPerItem}). Uploading first ${toUpload.length} photo(s).`
      );
    }
    for (const prepared of toUpload) {
      await performUploadForItem(item, prepared, caption);
    }
  };

  const handleConfirmRemoveAttachment = (itemId: string, storageId: string) => {
    if (!userId || !checklist || isReadOnly || deletingStorageIds[storageId]) return;
    Alert.alert(
      'Delete Photograph',
      'Delete this photograph from the checklist item? If it is not linked elsewhere, it will also be permanently deleted from Convex storage.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeletingStorageIds((prev) => ({ ...prev, [storageId]: true }));
            try {
              await removeChecklistEvidence({
                userId,
                checklistId: checklist._id,
                itemId,
                storageId,
              });
            } catch (err: any) {
              Alert.alert(
                'Cannot Delete Photo',
                String(err?.data ?? err?.message ?? 'Failed to delete photograph.').replace(
                  /^ConvexError:\s*/i,
                  ''
                )
              );
            } finally {
              setDeletingStorageIds((prev) => ({ ...prev, [storageId]: false }));
            }
          },
        },
      ]
    );
  };

  const handleLinkExistingForItem = async (
    item: IssueChecklistItemRecord,
    selected: SelectedExistingLibraryItem[]
  ) => {
    if (!userId || !checklist || selected.length === 0) return;
    if (showSiteVisitRequiredPopup(item, 'evidence')) return;
    try {
      await linkExistingToChecklist({
        userId,
        checklistId: checklist._id,
        itemId: item.itemId,
        storageIds: selected.map((s) => s.storageId),
      });
    } catch (err: any) {
      const msg = String(err?.data ?? err?.message ?? 'Failed to link photo.')
        .replace(/^ConvexError:\s*/i, '')
        .trim();
      if (msg.toLowerCase().includes('check in') || msg.toLowerCase().includes('work visit')) {
        promptCheckInRequired(msg);
      } else {
        Alert.alert('Cannot Link Evidence', msg);
      }
    }
  };

  const handleSubmitAction = async () => {
    if (!userId || !checklist || !selectedItem) return;

    const currentItem =
      (checklist.items as IssueChecklistItemRecord[] | undefined)?.find(
        (i) => i.itemId === selectedItem.itemId
      ) ?? selectedItem;

    if (showSiteVisitRequiredPopup(currentItem, 'task')) {
      setSelectedItem(null);
      return;
    }

    if (actionMode === 'complete') {
      if (uploadingItemIds[currentItem.itemId]) {
        Alert.alert(
          'Upload In Progress',
          'A photograph upload is still in progress. Finish uploading before completing this item.'
        );
        return;
      }

      if (currentItem.evidenceRequirement === 'note') {
        const effectiveNote = (noteInput.trim() || currentItem.completionNotes?.trim() || '').trim();
        if (effectiveNote.length < WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH) {
          Alert.alert(
            'Completion Note Required',
            `This task requires a completion note (at least ${WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH} characters).`
          );
          return;
        }
      }

      const requiresPhoto =
        currentItem.evidenceRequirement === 'before_photo' ||
        currentItem.evidenceRequirement === 'after_photo' ||
        currentItem.evidenceRequirement === 'both';

      const attachedFallback = itemEvidenceMap[currentItem.itemId] ?? [];
      const itemWithLatestEvidence: IssueChecklistItemRecord = {
        ...currentItem,
        attachments:
          currentItem.attachments && currentItem.attachments.length > 0
            ? currentItem.attachments
            : attachedFallback.map((att: any) => ({
                attachmentId: String(att._id ?? att.storageId),
                storageId: String(att.storageId),
                evidenceSource: att.evidenceSource ?? 'gallery',
                evidenceType: att.evidenceType ?? 'checklist',
                uploadedAt: att.uploadedAt ?? Date.now(),
                attachedAt: att.attachedAt ?? att.uploadedAt ?? Date.now(),
                caption: att.caption,
              })),
      };

      if (requiresPhoto && !doesItemHaveRequiredEvidence(itemWithLatestEvidence)) {
        const target = currentItem;
        setSelectedItem(null);
        Alert.alert(
          'Photographic Evidence Required',
          'Photographic evidence is required to complete this checklist item.',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Attach Photo',
              onPress: () => handleOpenEvidencePickerForItem(target),
            },
          ]
        );
        return;
      }
    } else if (reasonText.trim().length < WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH) {
      Alert.alert(
        actionMode === 'blocked' ? 'Reason Required' : 'Justification Required',
        actionMode === 'blocked'
          ? `Enter at least ${WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH} characters explaining the blocker.`
          : `Enter at least ${WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH} characters explaining why this task is N/A.`
      );
      return;
    }

    setIsSaving(true);
    try {
      if (actionMode === 'complete') {
        await updateItemProgress({
          userId,
          checklistId: checklist._id,
          itemId: currentItem.itemId,
          status: 'completed',
          completionNotes: noteInput.trim() || undefined,
        });
      } else if (actionMode === 'blocked') {
        await updateItemProgress({
          userId,
          checklistId: checklist._id,
          itemId: currentItem.itemId,
          status: 'blocked',
          blockedReasonCode: reasonCode,
          blockedReason: reasonText.trim(),
        });
      } else {
        await updateItemProgress({
          userId,
          checklistId: checklist._id,
          itemId: currentItem.itemId,
          status: 'not_applicable',
          notApplicableReasonCode: reasonCode,
          notApplicableReason: reasonText.trim(),
        });
      }
      setSelectedItem(null);
    } catch (err: any) {
      const msg = String(err?.data ?? err?.message ?? 'Failed to update checklist item.').replace(
        /^ConvexError:\s*/i,
        ''
      );
      if (
        msg.toLowerCase().includes('check in') ||
        msg.toLowerCase().includes('work visit') ||
        msg.toLowerCase().includes('location exception')
      ) {
        setSelectedItem(null);
        promptCheckInRequired(msg);
      } else if (msg.toLowerCase().includes('photographic evidence is required')) {
        const target = currentItem;
        setSelectedItem(null);
        Alert.alert('Photographic Evidence Required', msg, [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Attach Photo',
            onPress: () => handleOpenEvidencePickerForItem(target),
          },
        ]);
      } else {
        Alert.alert('Cannot Update Task', msg);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const progressPct = compliance?.mandatoryCompletionPercentage ?? 0;

  return (
    <View
      style={{
        marginHorizontal: 16,
        marginBottom: 16,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: isDark ? '#1E293B' : '#E2E8F0',
        backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
        overflow: 'hidden',
      }}>
      {/* Header */}
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => setExpanded((p) => !p)}
        style={{
          padding: 15,
          backgroundColor: isDark ? '#131F33' : '#F8FAFC',
          gap: 10,
        }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 11,
                backgroundColor: isDark ? 'rgba(13,148,136,0.18)' : '#CCFBF1',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <ClipboardList size={18} color="#0D9488" strokeWidth={2.3} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '800', color: isDark ? '#F1F5F9' : '#0F172A' }}>
                Work Checklist
              </Text>
              <Text style={{ fontSize: 12, color: isDark ? '#94A3B8' : '#64748B', marginTop: 1 }}>
                {!checklist
                  ? 'Awaiting Unit Officer checklist setup'
                  : checklist.status === 'draft'
                  ? 'Draft awaiting Unit Officer approval'
                  : `${compliance?.mandatoryCompletedCount ?? 0} of ${compliance?.mandatoryCount ?? 0} mandatory complete`}
              </Text>
              {data?.resourceReadiness?.hasActiveRequests && (
                <Text
                  style={{
                    fontSize: 10.5,
                    fontWeight: '800',
                    marginTop: 2,
                    color: data.resourceReadiness.isConfirmedBlocker
                      ? '#DC2626'
                      : data.resourceReadiness.status === 'resources_ready'
                        ? '#10B981'
                        : '#D97706',
                  }}>
                  {data.resourceReadiness.label}
                </Text>
              )}
            </View>
          </View>
          {expanded ? (
            <ChevronUp size={18} color={isDark ? '#94A3B8' : '#64748B'} />
          ) : (
            <ChevronDown size={18} color={isDark ? '#94A3B8' : '#64748B'} />
          )}
        </View>

        {checklist && checklist.status !== 'draft' && (
          <View
            style={{
              height: 6,
              borderRadius: 999,
              backgroundColor: isDark ? '#1E293B' : '#E2E8F0',
              overflow: 'hidden',
            }}>
            <View
              style={{
                width: `${Math.min(100, Math.max(0, progressPct))}%`,
                height: '100%',
                backgroundColor: progressPct === 100 ? '#10B981' : '#0D9488',
              }}
            />
          </View>
        )}
      </TouchableOpacity>

      {expanded && (
        <View style={{ padding: 14, gap: 10 }}>
          {(!checklist || checklist.status === 'draft') && (
            <View
              style={{
                padding: 12,
                borderRadius: 14,
                backgroundColor: isDark ? 'rgba(245,158,11,0.12)' : '#FFFBEB',
                borderWidth: 1,
                borderColor: 'rgba(245,158,11,0.3)',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
              }}>
              <ShieldAlert size={16} color="#D97706" />
              <Text style={{ flex: 1, fontSize: 12, color: isDark ? '#FDE68A' : '#92400E' }}>
                Unit Officer must approve the Work Checklist before work or evidence uploads begin.
              </Text>
            </View>
          )}

          {checklist &&
            checklist.status !== 'draft' &&
            !isReadOnly &&
            isSiteVisitStatusLoaded &&
            (!hasActiveSiteVisit || hasPendingExceptionReview || hasRejectedExceptionReview) && (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  const firstItem = (checklist.items as IssueChecklistItemRecord[] | undefined)?.[0];
                  if (firstItem) {
                    showSiteVisitRequiredPopup(firstItem, 'task');
                  } else {
                    promptCheckInRequired(
                      'Check in at the issue site before updating checklist tasks and notes.'
                    );
                  }
                }}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: 12,
                  backgroundColor: isDark ? 'rgba(245,158,11,0.12)' : '#FFFBEB',
                  borderWidth: 1,
                  borderColor: 'rgba(245,158,11,0.35)',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                }}>
                <Lock size={15} color="#D97706" />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 11.5,
                    fontWeight: '600',
                    color: isDark ? '#FDE68A' : '#92400E',
                  }}>
                  {hasPendingExceptionReview
                    ? 'Location exception review pending. Checklist edits are locked until approved.'
                    : hasRejectedExceptionReview
                    ? 'Location exception rejected. Check in within range to unlock checklist tasks.'
                    : 'Site check-in required to open checklist notes and update tasks.'}
                </Text>
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0D9488' }}>
                  {hasPendingExceptionReview || hasRejectedExceptionReview ? 'Status' : 'Check In'}
                </Text>
              </TouchableOpacity>
            )}

          {checklist && (
            <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity
                    onPress={() => setActivePhase('all')}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 10,
                      backgroundColor:
                        activePhase === 'all' ? '#0D9488' : isDark ? '#1E293B' : '#F1F5F9',
                    }}>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: activePhase === 'all' ? '#FFF' : isDark ? '#CBD5E1' : '#475569',
                      }}>
                      All ({checklist.items?.length ?? 0})
                    </Text>
                  </TouchableOpacity>
                  {CHECKLIST_PHASES.map((phase) => (
                    <TouchableOpacity
                      key={phase.value}
                      onPress={() => setActivePhase(phase.value)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 10,
                        backgroundColor:
                          activePhase === phase.value ? '#0D9488' : isDark ? '#1E293B' : '#F1F5F9',
                      }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color:
                            activePhase === phase.value ? '#FFF' : isDark ? '#CBD5E1' : '#475569',
                        }}>
                        {phase.shortLabel}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>

              {/* Task Items */}
              <View style={{ gap: 10 }}>
                {filteredItems.map((item) => {
                  const isDone = item.status === 'completed';
                  const isNaApproved =
                    item.status === 'not_applicable' &&
                    item.notApplicableReviewStatus === 'approved';
                  const isBlocked = item.status === 'blocked';
                  const supportsPhotos =
                    item.evidenceRequirement === 'before_photo' ||
                    item.evidenceRequirement === 'after_photo' ||
                    item.evidenceRequirement === 'both' ||
                    item.evidenceRequirement === 'none';
                  const requiresPhoto =
                    item.evidenceRequirement === 'before_photo' ||
                    item.evidenceRequirement === 'after_photo' ||
                    item.evidenceRequirement === 'both';

                  const attachedList = itemEvidenceMap[item.itemId] ?? [];
                  const isUploading = Boolean(uploadingItemIds[item.itemId]);
                  const pendingFailed = pendingUploads[item.itemId];
                  const evidenceReady = doesItemHaveRequiredEvidence(item);

                  const evidenceStatusLabel = isUploading
                    ? 'Uploading Evidence'
                    : pendingFailed?.error
                    ? 'Upload Failed'
                    : attachedList.length > 0 && evidenceReady
                    ? `Evidence Attached (${attachedList.length}/${maxPhotosPerItem})`
                    : requiresPhoto
                    ? 'Evidence Required'
                    : attachedList.length > 0
                    ? `${attachedList.length} Photo(s)`
                    : null;

                  return (
                    <View
                      key={item.itemId}
                      style={{
                        padding: 12,
                        borderRadius: 16,
                        borderWidth: 1,
                        borderColor: isBlocked
                          ? 'rgba(239,68,68,0.35)'
                          : isDone || isNaApproved
                          ? 'rgba(16,185,129,0.35)'
                          : isDark
                          ? '#1E293B'
                          : '#E2E8F0',
                        backgroundColor: isDark ? '#0B1324' : '#F8FAFC',
                        gap: 8,
                      }}>
                      {/* Row Header: tap to complete / block / N/A */}
                      <TouchableOpacity
                        disabled={isReadOnly}
                        activeOpacity={0.78}
                        onPress={() => openItemSheet(item)}
                        style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                        <View style={{ marginTop: 2 }}>
                          {isDone || isNaApproved ? (
                            <CheckCircle2 size={20} color="#10B981" />
                          ) : isBlocked ? (
                            <AlertTriangle size={20} color="#EF4444" />
                          ) : (
                            <Circle size={20} color={isDark ? '#64748B' : '#94A3B8'} />
                          )}
                        </View>
                        <View style={{ flex: 1, gap: 4 }}>
                          <Text
                            style={{
                              fontSize: 13,
                              fontWeight: '700',
                              color: isDark ? '#F1F5F9' : '#0F172A',
                            }}>
                            {item.title}
                          </Text>
                          {item.description ? (
                            <Text style={{ fontSize: 11, color: isDark ? '#94A3B8' : '#64748B' }}>
                              {item.description}
                            </Text>
                          ) : null}
                          {item.photoGuidance ? (
                            <Text style={{ fontSize: 11, fontStyle: 'italic', color: '#0D9488' }}>
                              Photo Guide: {item.photoGuidance}
                            </Text>
                          ) : null}

                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                            {item.required ? (
                              <Text style={{ fontSize: 10, fontWeight: '800', color: '#0D9488' }}>
                                MANDATORY
                              </Text>
                            ) : (
                              <Text style={{ fontSize: 10, fontWeight: '700', color: '#64748B' }}>
                                OPTIONAL
                              </Text>
                            )}
                            {item.startWorkGate && item.phase === 'pre_work' && (
                              <Text style={{ fontSize: 10, fontWeight: '800', color: '#D97706' }}>
                                · PRE-WORK GATE
                              </Text>
                            )}
                            {evidenceStatusLabel && (
                              <View
                                style={{
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  gap: 3,
                                  paddingHorizontal: 6,
                                  paddingVertical: 1,
                                  borderRadius: 6,
                                  backgroundColor: isUploading
                                    ? 'rgba(245,158,11,0.16)'
                                    : pendingFailed?.error
                                    ? 'rgba(239,68,68,0.16)'
                                    : attachedList.length > 0 && evidenceReady
                                    ? 'rgba(16,185,129,0.16)'
                                    : 'rgba(37,99,235,0.14)',
                                }}>
                                <Camera
                                  size={10}
                                  color={
                                    isUploading
                                      ? '#D97706'
                                      : pendingFailed?.error
                                      ? '#EF4444'
                                      : attachedList.length > 0 && evidenceReady
                                      ? '#059669'
                                      : '#2563EB'
                                  }
                                />
                                <Text
                                  style={{
                                    fontSize: 10,
                                    fontWeight: '800',
                                    color: isUploading
                                      ? '#D97706'
                                      : pendingFailed?.error
                                      ? '#EF4444'
                                      : attachedList.length > 0 && evidenceReady
                                      ? '#059669'
                                      : '#2563EB',
                                  }}>
                                  {evidenceStatusLabel}
                                </Text>
                              </View>
                            )}
                          </View>
                        </View>
                        {item.protected && <Lock size={13} color="#64748B" />}
                      </TouchableOpacity>

                      {/* Blocker / Notes Display */}
                      {isBlocked && item.blockedReason ? (
                        <Text style={{ fontSize: 11, color: '#EF4444', marginLeft: 30 }}>
                          Blocker: {item.blockedReason}
                        </Text>
                      ) : item.completionNotes ? (
                        <Text style={{ fontSize: 11, color: isDark ? '#94A3B8' : '#64748B', marginLeft: 30 }}>
                          Note: {item.completionNotes}
                        </Text>
                      ) : null}

                      {/* Failed Upload Retry Bar */}
                      {pendingFailed?.error && (
                        <View
                          style={{
                            marginLeft: 30,
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: 8,
                            borderRadius: 10,
                            backgroundColor: isDark ? 'rgba(239,68,68,0.14)' : '#FEF2F2',
                          }}>
                          <Text
                            numberOfLines={2}
                            style={{ flex: 1, fontSize: 11, color: '#EF4444', marginRight: 8 }}>
                            {pendingFailed.error}
                          </Text>
                          <TouchableOpacity
                            onPress={() =>
                              performUploadForItem(
                                item,
                                {
                                  uri: pendingFailed.localUri,
                                  mimeType: pendingFailed.mimeType,
                                  width: 1200,
                                  height: 900,
                                  source: pendingFailed.source,
                                },
                                pendingFailed.caption,
                                pendingFailed
                              )
                            }
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 4,
                              paddingHorizontal: 8,
                              paddingVertical: 5,
                              borderRadius: 8,
                              backgroundColor: '#EF4444',
                            }}>
                            <RefreshCw size={11} color="#FFF" />
                            <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#FFF' }}>
                              Retry
                            </Text>
                          </TouchableOpacity>
                        </View>
                      )}

                      {/* Attached Thumbnails + Add Photo Button */}
                      {(attachedList.length > 0 ||
                        (supportsPhotos && !isReadOnly && (!item.startWorkGate || requiresPhoto))) && (
                        <View
                          style={{
                            marginLeft: 30,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}>
                          {attachedList.map((att: any) => {
                            const sid = String(att.storageId);
                            const isDeleting = Boolean(deletingStorageIds[sid]);
                            return (
                              <View
                                key={String(att._id)}
                                style={{
                                  position: 'relative',
                                  width: 56,
                                  height: 56,
                                }}>
                                <TouchableOpacity
                                  disabled={isDeleting}
                                  activeOpacity={0.85}
                                  onPress={() => {
                                    const viewables = attachedList
                                      .filter((a: any) => Boolean(a.imageUrl))
                                      .map((a: any) => ({
                                        uri: a.imageUrl as string,
                                        storageId: String(a.storageId),
                                        attachmentId: String(a._id),
                                        checklistId: String(a.checklistId ?? checklist._id),
                                        checklistItemId: item.itemId,
                                        label: item.title,
                                        evidenceSource: a.evidenceSource,
                                        evidenceType: a.evidenceType,
                                        uploadedAt: a.uploadedAt,
                                        visitPurpose: a.visitPurpose,
                                        checklistItemTitle: item.title,
                                        caption: a.caption,
                                        workCycle: a.workCycle,
                                        advisoryStatus: a.advisoryStatus,
                                        commentCount: a.commentCount ?? 0,
                                        unreadCommentCount: a.unreadCommentCount ?? 0,
                                      }));
                                    const foundIdx = viewables.findIndex((v) => v.storageId === sid);
                                    if (foundIdx >= 0) {
                                      setPreviewTarget({
                                        itemId: item.itemId,
                                        initialIndex: foundIdx,
                                        images: viewables,
                                      });
                                    }
                                  }}
                                  style={{
                                    width: 56,
                                    height: 56,
                                    borderRadius: 10,
                                    overflow: 'hidden',
                                    borderWidth: 1,
                                    borderColor: isDark ? '#334155' : '#CBD5E1',
                                    opacity: isDeleting ? 0.5 : 1,
                                  }}>
                                  {att.imageUrl ? (
                                    <Image
                                      source={{ uri: att.imageUrl }}
                                      style={{ width: '100%', height: '100%' }}
                                      resizeMode="cover"
                                    />
                                  ) : (
                                    <View
                                      style={{
                                        flex: 1,
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        backgroundColor: '#1E293B',
                                      }}>
                                      <Camera size={16} color="#94A3B8" />
                                    </View>
                                  )}
                                </TouchableOpacity>

                                {!isReadOnly && (
                                  <TouchableOpacity
                                    disabled={isDeleting}
                                    accessibilityRole="button"
                                    accessibilityLabel={`Delete photo from ${item.title}`}
                                    onPress={() => handleConfirmRemoveAttachment(item.itemId, sid)}
                                    hitSlop={{ top: 6, right: 6, bottom: 6, left: 6 }}
                                    style={{
                                      position: 'absolute',
                                      top: -5,
                                      right: -5,
                                      width: 20,
                                      height: 20,
                                      borderRadius: 10,
                                      backgroundColor: '#EF4444',
                                      borderWidth: 1.5,
                                      borderColor: isDark ? '#0B1324' : '#FFFFFF',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                    }}>
                                    {isDeleting ? (
                                      <ActivityIndicator size={10} color="#FFFFFF" />
                                    ) : (
                                      <X size={11} color="#FFFFFF" strokeWidth={3} />
                                    )}
                                  </TouchableOpacity>
                                )}
                              </View>
                            );
                          })}

                          {!isReadOnly &&
                            supportsPhotos &&
                            (!item.startWorkGate || requiresPhoto) &&
                            attachedList.length < maxPhotosPerItem && (
                              <TouchableOpacity
                                disabled={isUploading}
                                onPress={() => handleOpenEvidencePickerForItem(item)}
                                style={{
                                  height: 52,
                                  paddingHorizontal: 10,
                                  borderRadius: 10,
                                  borderWidth: 1,
                                  borderStyle: 'dashed',
                                  borderColor: '#0D9488',
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  gap: 5,
                                  backgroundColor: isDark ? 'rgba(13,148,136,0.08)' : '#F0FDFA',
                                }}>
                                {isUploading ? (
                                  <ActivityIndicator size="small" color="#0D9488" />
                                ) : (
                                  <Plus size={14} color="#0D9488" />
                                )}
                                <Text style={{ fontSize: 11, fontWeight: '800', color: '#0D9488' }}>
                                  {isUploading ? 'Uploading' : 'Add Photo'}
                                </Text>
                              </TouchableOpacity>
                            )}
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>

              {checklist.status !== 'draft' &&
                !compliance?.canCompleteWorkCheckout &&
                (compliance?.blockingReasons?.length ?? 0) > 0 && (
                  <View
                    style={{
                      padding: 10,
                      borderRadius: 12,
                      backgroundColor: isDark ? 'rgba(59,130,246,0.1)' : '#EFF6FF',
                      borderWidth: 1,
                      borderColor: 'rgba(59,130,246,0.25)',
                    }}>
                    <Text style={{ fontSize: 11, color: isDark ? '#93C5FD' : '#1D4ED8' }}>
                      {compliance?.blockingReasons[0]} (Partial/incomplete site check-out remains
                      available anytime.)
                    </Text>
                  </View>
                )}
            </>
          )}
        </View>
      )}

      {/* Checklist Item Completion / Blocker / N/A Sheet */}
      <Modal
        visible={Boolean(selectedItem)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedItem(null)}>
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.55)',
            justifyContent: 'flex-end',
          }}>
          <View
            style={{
              backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 20,
              gap: 12,
            }}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: isDark ? '#F1F5F9' : '#0F172A' }}>
                Update Checklist Task
              </Text>
              <TouchableOpacity onPress={() => setSelectedItem(null)}>
                <X size={20} color={isDark ? '#94A3B8' : '#64748B'} />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 13, fontWeight: '700', color: isDark ? '#E2E8F0' : '#1E293B' }}>
              {selectedItem?.title}
            </Text>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => setActionMode('complete')}
                style={{
                  flex: 1,
                  paddingVertical: 9,
                  borderRadius: 11,
                  alignItems: 'center',
                  backgroundColor:
                    actionMode === 'complete' ? '#10B981' : isDark ? '#1E293B' : '#F1F5F9',
                }}>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '800',
                    color: actionMode === 'complete' ? '#FFF' : isDark ? '#CBD5E1' : '#334155',
                  }}>
                  Complete
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setActionMode('blocked');
                  setReasonCode(CHECKLIST_BLOCKED_REASON_CODES[0].value);
                }}
                style={{
                  flex: 1,
                  paddingVertical: 9,
                  borderRadius: 11,
                  alignItems: 'center',
                  backgroundColor:
                    actionMode === 'blocked' ? '#EF4444' : isDark ? '#1E293B' : '#F1F5F9',
                }}>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '800',
                    color: actionMode === 'blocked' ? '#FFF' : isDark ? '#CBD5E1' : '#334155',
                  }}>
                  Blocked
                </Text>
              </TouchableOpacity>
              {!selectedItem?.protected && (
                <TouchableOpacity
                  onPress={() => {
                    setActionMode('na');
                    setReasonCode(CHECKLIST_NA_REASON_CODES[0].value);
                  }}
                  style={{
                    flex: 1,
                    paddingVertical: 9,
                    borderRadius: 11,
                    alignItems: 'center',
                    backgroundColor:
                      actionMode === 'na' ? '#D97706' : isDark ? '#1E293B' : '#F1F5F9',
                  }}>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '800',
                      color: actionMode === 'na' ? '#FFF' : isDark ? '#CBD5E1' : '#334155',
                    }}>
                    Request N/A
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {actionMode === 'complete' ? (
              <View style={{ gap: 8 }}>
                {selectedItem &&
                  (!selectedItem.startWorkGate ||
                    selectedItem.evidenceRequirement === 'before_photo' ||
                    selectedItem.evidenceRequirement === 'after_photo' ||
                    selectedItem.evidenceRequirement === 'both') &&
                  selectedItem.evidenceRequirement !== 'note' && (
                    <TouchableOpacity
                      onPress={() => {
                        const target = selectedItem;
                        setSelectedItem(null);
                        handleOpenEvidencePickerForItem(target);
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        paddingVertical: 10,
                        borderRadius: 11,
                        backgroundColor: isDark ? 'rgba(59,130,246,0.16)' : '#EFF6FF',
                      }}>
                      <Camera size={15} color="#2563EB" />
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#2563EB' }}>
                        Attach / Link Checklist Photo (
                        {(itemEvidenceMap[selectedItem.itemId] ?? []).length}/{maxPhotosPerItem})
                      </Text>
                    </TouchableOpacity>
                  )}

                {onOpenEvidenceUpload && (
                  <TouchableOpacity
                    onPress={() => {
                      setSelectedItem(null);
                      onOpenEvidenceUpload();
                    }}
                    style={{ alignItems: 'center', paddingVertical: 4 }}>
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#0D9488' }}>
                      Open General Field Verification Upload
                    </Text>
                  </TouchableOpacity>
                )}

                <TextInput
                  value={noteInput}
                  onChangeText={setNoteInput}
                  placeholder={
                    selectedItem?.evidenceRequirement === 'note'
                      ? 'Required completion note (min 5 chars)...'
                      : 'Optional completion note...'
                  }
                  placeholderTextColor="#94A3B8"
                  multiline
                  style={{
                    borderWidth: 1,
                    borderColor: isDark ? '#334155' : '#CBD5E1',
                    borderRadius: 12,
                    padding: 12,
                    color: isDark ? '#F1F5F9' : '#0F172A',
                    minHeight: 70,
                  }}
                />
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {(actionMode === 'blocked'
                      ? CHECKLIST_BLOCKED_REASON_CODES
                      : CHECKLIST_NA_REASON_CODES
                    ).map((opt) => (
                      <TouchableOpacity
                        key={opt.value}
                        onPress={() => setReasonCode(opt.value)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 7,
                          borderRadius: 10,
                          backgroundColor:
                            reasonCode === opt.value
                              ? actionMode === 'blocked'
                                ? '#EF4444'
                                : '#D97706'
                              : isDark
                              ? '#1E293B'
                              : '#F1F5F9',
                        }}>
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '700',
                            color: reasonCode === opt.value ? '#FFF' : isDark ? '#CBD5E1' : '#334155',
                          }}>
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>

                <TextInput
                  value={reasonText}
                  onChangeText={setReasonText}
                  placeholder={
                    actionMode === 'blocked'
                      ? 'Explain the site blocker for the Unit Officer...'
                      : 'Explain why this item does not apply (requires UO review)...'
                  }
                  placeholderTextColor="#94A3B8"
                  multiline
                  style={{
                    borderWidth: 1,
                    borderColor: isDark ? '#334155' : '#CBD5E1',
                    borderRadius: 12,
                    padding: 12,
                    color: isDark ? '#F1F5F9' : '#0F172A',
                    minHeight: 75,
                  }}
                />
              </View>
            )}

            <TouchableOpacity
              disabled={isSaving}
              onPress={handleSubmitAction}
              style={{
                backgroundColor:
                  actionMode === 'complete'
                    ? '#10B981'
                    : actionMode === 'blocked'
                    ? '#EF4444'
                    : '#D97706',
                paddingVertical: 14,
                borderRadius: 14,
                alignItems: 'center',
              }}>
              {isSaving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>
                  {actionMode === 'complete'
                    ? 'Save Completed Task'
                    : actionMode === 'blocked'
                    ? 'Submit Blocker to Unit Officer'
                    : 'Submit N/A Request'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Shared Checklist Evidence Picker (Camera / Gallery / Existing Issue Library) */}
      <IssueEvidencePickerModal
        visible={Boolean(pickerItem)}
        title="Attach Checklist Photo"
        subtitle={pickerItem?.title}
        userId={userId}
        issueId={issueId}
        targetUsage="checklist_item"
        targetItemId={pickerItem?.itemId}
        maxSelectable={
          pickerItem
            ? Math.max(1, maxPhotosPerItem - (itemEvidenceMap[pickerItem.itemId] ?? []).length)
            : maxPhotosPerItem
        }
        allowCaptionInput={true}
        onClose={() => setPickerItem(null)}
        onSelectCapturedImage={async (prepared, cap) => {
          if (pickerItem) {
            await performUploadForItem(pickerItem, prepared, cap);
          }
        }}
        onSelectCapturedImages={async (preparedList, cap) => {
          if (pickerItem) {
            await performMultiUploadForItem(pickerItem, preparedList, cap);
          }
        }}
        onSelectExistingItems={async (chosen) => {
          if (pickerItem) {
            await handleLinkExistingForItem(pickerItem, chosen);
          }
        }}
      />

      {/* Full Screen Preview + Carousel + Caption + Confirmation-Guarded Remove */}
      <FullScreenImagePreviewModal
        visible={Boolean(previewTarget)}
        images={previewTarget?.images ?? []}
        initialIndex={previewTarget?.initialIndex ?? 0}
        issueId={issueId}
        userId={userId}
        canEditCaption={!isReadOnly}
        canRemove={!isReadOnly}
        onClose={() => setPreviewTarget(null)}
        onSaveCaptionAt={async (idx, itemMeta, newCaption) => {
          if (!userId || !checklist || !previewTarget || !itemMeta.storageId) return;
          await updateChecklistCaption({
            userId,
            checklistId: checklist._id,
            itemId: previewTarget.itemId,
            storageId: itemMeta.storageId,
            caption: newCaption,
          });
          setPreviewTarget((prev) =>
            prev
              ? {
                  ...prev,
                  images: prev.images.map((im, i) =>
                    i === idx ? { ...im, caption: newCaption } : im
                  ),
                }
              : null
          );
        }}
        onRemoveAt={async (idx, itemMeta) => {
          if (!userId || !checklist || !previewTarget || !itemMeta.storageId) return;
          await removeChecklistEvidence({
            userId,
            checklistId: checklist._id,
            itemId: previewTarget.itemId,
            storageId: itemMeta.storageId,
          });
          setPreviewTarget((prev) => {
            if (!prev) return null;
            const nextImages = prev.images.filter((_, i) => i !== idx);
            return nextImages.length > 0 ? { ...prev, images: nextImages } : null;
          });
        }}
      />
    </View>
  );
}
