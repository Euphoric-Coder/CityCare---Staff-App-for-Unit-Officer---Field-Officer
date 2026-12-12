import React, { useMemo, useState } from 'react';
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
import { useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Image as ImageIcon,
  Layers,
  Lock,
  Plus,
  Trash2,
  X,
} from 'lucide-react-native';
import {
  PreparedEvidenceImage,
  captureEvidenceFromCamera,
  pickGalleryBatchWithValidation,
} from 'lib/evidenceMedia';
import MultiCameraCaptureModal from './MultiCameraCaptureModal';
import FullScreenImagePreviewModal, { PreviewImageMeta } from './FullScreenImagePreviewModal';

export interface SelectedExistingLibraryItem {
  storageId: string;
  imageUrl: string | null;
  evidenceType: string;
  evidenceSource: string;
  checklistItemId?: string | null;
  checklistItemTitle?: string | null;
  caption?: string | null;
  uploadedAt?: number;
  workCycle: number;
  isHistoricalCarryForward?: boolean;
}

interface IssueEvidencePickerModalProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  userId?: Id<'users'>;
  issueId: Id<'issues'>;
  targetUsage: 'checklist_item' | 'verification_before' | 'verification_after';
  targetItemId?: string;
  existingTargetStorageIds?: string[];
  contradictoryStorageIds?: string[];
  maxSelectable?: number;
  allowCaptionInput?: boolean;
  onClose: () => void;
  onSelectCapturedImage: (prepared: PreparedEvidenceImage, caption?: string) => Promise<void> | void;
  onSelectCapturedImages?: (
    preparedList: PreparedEvidenceImage[],
    caption?: string
  ) => Promise<void> | void;
  onSelectExistingItems: (items: SelectedExistingLibraryItem[]) => Promise<void> | void;
}

type LibraryFilter = 'all' | 'checklist' | 'before' | 'after' | 'current_visit' | 'prior_visits';

const FILTER_OPTIONS: { key: LibraryFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'checklist', label: 'Checklist' },
  { key: 'before', label: 'Before' },
  { key: 'after', label: 'After' },
  { key: 'current_visit', label: 'Current Visit' },
  { key: 'prior_visits', label: 'Prior Visits' },
];

export default function IssueEvidencePickerModal({
  visible,
  title,
  subtitle = 'Capture, upload, or reuse eligible issue evidence',
  userId,
  issueId,
  targetUsage,
  targetItemId,
  existingTargetStorageIds,
  contradictoryStorageIds,
  maxSelectable = 5,
  allowCaptionInput = true,
  onClose,
  onSelectCapturedImage,
  onSelectCapturedImages,
  onSelectExistingItems,
}: IssueEvidencePickerModalProps) {
  const isDark = useColorScheme() === 'dark';
  const [step, setStep] = useState<'source' | 'gallery_batch' | 'library'>('source');
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [libraryLimit, setLibraryLimit] = useState(24);
  const [showIneligible, setShowIneligible] = useState(false);

  // Batch gallery & camera states
  const [galleryBatch, setGalleryBatch] = useState<PreparedEvidenceImage[]>([]);
  const [cameraBatchInitial, setCameraBatchInitial] = useState<PreparedEvidenceImage[] | null>(null);
  const [previewList, setPreviewList] = useState<{
    images: PreviewImageMeta[];
    index: number;
  } | null>(null);

  const libraryData = useQuery(
    api.workChecklists.getIssueEvidenceLibrary,
    visible && userId
      ? {
          userId,
          issueId,
          targetUsage,
          targetItemId,
          existingTargetStorageIds,
          contradictoryStorageIds,
          offset: 0,
          limit: libraryLimit,
        }
      : 'skip'
  );

  const filteredItems = useMemo(() => {
    const items = libraryData?.items ?? [];
    return items.filter((item: any) => {
      if (filter === 'checklist') return Boolean(item.isFromChecklist);
      if (filter === 'before') return item.evidenceType === 'before' || item.isSubmittedBefore;
      if (filter === 'after') return item.evidenceType === 'after' || item.isSubmittedAfter;
      if (filter === 'current_visit') return Boolean(item.isCurrentVisit);
      if (filter === 'prior_visits') return !item.isCurrentVisit;
      return true;
    });
  }, [libraryData?.items, filter]);

  const eligibleFiltered = useMemo(
    () => filteredItems.filter((i: any) => i.eligible),
    [filteredItems]
  );
  const ineligibleFiltered = useMemo(
    () => filteredItems.filter((i: any) => !i.eligible),
    [filteredItems]
  );

  const resetAndClose = () => {
    setStep('source');
    setSelectedIds([]);
    setGalleryBatch([]);
    setCameraBatchInitial(null);
    setCaption('');
    setShowIneligible(false);
    setLibraryLimit(24);
    onClose();
  };

  const dispatchCapturedBatch = async (batch: PreparedEvidenceImage[], finalCaption?: string) => {
    if (batch.length === 0) return;
    if (onSelectCapturedImages) {
      await onSelectCapturedImages(batch, finalCaption);
    } else {
      for (const prepared of batch) {
        await onSelectCapturedImage(prepared, finalCaption);
      }
    }
  };

  const handleCameraStart = async () => {
    setBusy(true);
    try {
      const prepared = await captureEvidenceFromCamera();
      if (!prepared) {
        setBusy(false);
        return;
      }
      if (maxSelectable <= 1) {
        const finalCaption = caption.trim() || undefined;
        resetAndClose();
        await dispatchCapturedBatch([prepared], finalCaption);
        return;
      }
      setCameraBatchInitial([prepared]);
    } catch (err: any) {
      Alert.alert('Camera Unavailable', String(err?.message ?? 'Failed to open camera.'));
    } finally {
      setBusy(false);
    }
  };

  const handleGalleryPick = async (appendToExisting = false) => {
    const currentCount = appendToExisting ? galleryBatch.length : 0;
    const remaining = Math.max(0, maxSelectable - currentCount);
    if (remaining <= 0) {
      Alert.alert(
        'Capacity Reached',
        `Maximum of ${maxSelectable} photograph(s) can be added right now.`
      );
      return;
    }

    setBusy(true);
    try {
      const result = await pickGalleryBatchWithValidation(remaining);
      if (result.rejectedErrors.length > 0 || result.truncatedCount > 0) {
        const parts: string[] = [];
        if (result.truncatedCount > 0) {
          parts.push(
            `${result.truncatedCount} extra photo(s) exceeded remaining capacity (${remaining}).`
          );
        }
        if (result.rejectedErrors.length > 0) {
          parts.push(`${result.rejectedErrors.length} file(s) failed validation (${result.rejectedErrors[0]}).`);
        }
        Alert.alert('Selection Notice', parts.join('\n'));
      }

      if (result.items.length === 0) {
        setBusy(false);
        return;
      }

      if (maxSelectable <= 1 && !appendToExisting) {
        const finalCaption = caption.trim() || undefined;
        resetAndClose();
        await dispatchCapturedBatch(result.items.slice(0, 1), finalCaption);
        return;
      }

      setGalleryBatch((prev) => {
        const existingUris = new Set(prev.map((p) => p.uri));
        const deduped = result.items.filter((i) => !existingUris.has(i.uri));
        const merged = appendToExisting ? [...prev, ...deduped] : deduped;
        return merged.slice(0, maxSelectable);
      });
      setStep('gallery_batch');
    } catch (err: any) {
      Alert.alert(
        'Gallery Unavailable',
        String(err?.message ?? 'Failed to select photographs from gallery.')
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmGalleryBatch = async () => {
    if (galleryBatch.length === 0) return;
    const finalCaption = caption.trim() || undefined;
    const batchCopy = [...galleryBatch];
    resetAndClose();
    await dispatchCapturedBatch(batchCopy, finalCaption);
  };

  const toggleLibrarySelection = (storageId: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(storageId)) {
        return prev.filter((id) => id !== storageId);
      }
      if (maxSelectable === 1) {
        return [storageId];
      }
      if (prev.length >= maxSelectable) {
        Alert.alert(
          'Capacity Reached',
          `You can select up to ${maxSelectable} remaining photograph(s) for this section.`
        );
        return prev;
      }
      return [...prev, storageId];
    });
  };

  const handleSelectAllEligible = () => {
    if (eligibleFiltered.length === 0) return;
    const picked = eligibleFiltered.slice(0, maxSelectable).map((i: any) => i.storageId);
    setSelectedIds(picked);
    if (eligibleFiltered.length > maxSelectable) {
      Alert.alert(
        'Selection Capped at Remaining Capacity',
        `Selected the first ${maxSelectable} eligible photographs based on remaining section capacity.`
      );
    }
  };

  const handleConfirmExisting = async () => {
    const allItems = libraryData?.items ?? [];
    const chosen = allItems.filter((i: any) => selectedIds.includes(i.storageId));
    if (chosen.length === 0) return;

    setBusy(true);
    try {
      resetAndClose();
      await onSelectExistingItems(chosen);
    } catch (err: any) {
      Alert.alert(
        'Cannot Link Evidence',
        String(err?.data ?? err?.message ?? 'Could not attach selected evidence.').replace(
          /^ConvexError:\s*/i,
          ''
        )
      );
    } finally {
      setBusy(false);
    }
  };

  const eligibleCount = (libraryData?.items ?? []).filter((i: any) => i.eligible).length;
  const totalCount = libraryData?.totalCount ?? (libraryData?.items ?? []).length;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={resetAndClose}>
      <View className="flex-1 justify-end bg-black/55">
        <View
          style={{ maxHeight: '90%' }}
          className="rounded-t-3xl bg-white px-5 pb-7 pt-5 dark:bg-slate-900">
          {/* Modal Header */}
          <View className="mb-3 flex-row items-center justify-between">
            <View className="flex-1 flex-row items-center gap-2 pr-3">
              {step !== 'source' && (
                <TouchableOpacity
                  onPress={() => setStep('source')}
                  className="h-9 w-9 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800">
                  <ChevronLeft size={18} color={isDark ? '#CBD5E1' : '#334155'} />
                </TouchableOpacity>
              )}
              <View className="flex-1">
                <Text
                  className="text-[17px] font-extrabold text-slate-900 dark:text-slate-100"
                  numberOfLines={1}>
                  {step === 'library'
                    ? 'Existing Issue Evidence'
                    : step === 'gallery_batch'
                    ? 'Review Selected Gallery Photos'
                    : title}
                </Text>
                <Text
                  className="mt-0.5 text-[12px] font-medium text-slate-500 dark:text-slate-400"
                  numberOfLines={1}>
                  {step === 'library'
                    ? `${eligibleCount} eligible · ${maxSelectable} slot(s) left · Cycle #${libraryData?.currentWorkCycle ?? 1}`
                    : step === 'gallery_batch'
                    ? `${galleryBatch.length} of ${maxSelectable} slot(s) selected`
                    : subtitle}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={resetAndClose}
              className="h-9 w-9 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800">
              <X color="#64748B" size={18} strokeWidth={2.5} />
            </TouchableOpacity>
          </View>

          {step === 'source' ? (
            <View className="gap-3">
              {allowCaptionInput && (
                <TextInput
                  value={caption}
                  onChangeText={setCaption}
                  placeholder="Optional caption for newly captured photos..."
                  placeholderTextColor="#94A3B8"
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              )}

              <TouchableOpacity
                disabled={busy}
                onPress={handleCameraStart}
                activeOpacity={0.82}
                className="flex-row items-center gap-4 rounded-2xl border border-teal-200 bg-teal-50 p-4 dark:border-teal-800/50 dark:bg-teal-900/20">
                <View className="h-12 w-12 items-center justify-center rounded-xl bg-white shadow-sm dark:bg-slate-800">
                  <Camera color="#0EA5A4" size={23} strokeWidth={2.3} />
                </View>
                <View className="flex-1">
                  <Text className="text-[15px] font-extrabold text-slate-900 dark:text-slate-100">
                    {maxSelectable > 1 ? 'Take Photos' : 'Take Photo'}
                  </Text>
                  <Text className="text-[12px] text-slate-500 dark:text-slate-400">
                    {maxSelectable > 1
                      ? `Capture up to ${maxSelectable} photo(s) consecutively`
                      : 'Capture fresh evidence using camera'}
                  </Text>
                </View>
                <ChevronRight size={16} color="#94A3B8" />
              </TouchableOpacity>

              <TouchableOpacity
                disabled={busy}
                onPress={() => void handleGalleryPick(false)}
                activeOpacity={0.82}
                className="flex-row items-center gap-4 rounded-2xl border border-teal-200 bg-teal-50 p-4 dark:border-teal-800/50 dark:bg-teal-900/20">
                <View className="h-12 w-12 items-center justify-center rounded-xl bg-white shadow-sm dark:bg-slate-800">
                  <ImageIcon color="#0EA5A4" size={23} strokeWidth={2.3} />
                </View>
                <View className="flex-1">
                  <Text className="text-[15px] font-extrabold text-slate-900 dark:text-slate-100">
                    Choose from Gallery
                  </Text>
                  <Text className="text-[12px] text-slate-500 dark:text-slate-400">
                    {maxSelectable > 1
                      ? `Select up to ${maxSelectable} photos with preview`
                      : 'Select from device photo library'}
                  </Text>
                </View>
                <ChevronRight size={16} color="#94A3B8" />
              </TouchableOpacity>

              <TouchableOpacity
                disabled={busy}
                onPress={() => setStep('library')}
                activeOpacity={0.82}
                className="flex-row items-center gap-4 rounded-2xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-800/50 dark:bg-blue-900/20">
                <View className="h-12 w-12 items-center justify-center rounded-xl bg-white shadow-sm dark:bg-slate-800">
                  <Layers color="#2563EB" size={23} strokeWidth={2.3} />
                </View>
                <View className="flex-1">
                  <Text className="text-[15px] font-extrabold text-slate-900 dark:text-slate-100">
                    {targetUsage === 'checklist_item'
                      ? 'Link Existing Evidence'
                      : 'Select Existing Evidence'}
                  </Text>
                  <Text className="text-[12px] text-slate-500 dark:text-slate-400">
                    Reuse checklist or site visit photos ({eligibleCount} eligible)
                  </Text>
                </View>
                <ChevronRight size={16} color="#94A3B8" />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={resetAndClose}
                className="mt-1 h-12 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800">
                <Text className="text-[14px] font-bold text-slate-600 dark:text-slate-300">
                  Cancel
                </Text>
              </TouchableOpacity>
            </View>
          ) : step === 'gallery_batch' ? (
            <View className="gap-3">
              <ScrollView style={{ maxHeight: 330 }} showsVerticalScrollIndicator={false}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                  {galleryBatch.map((img, idx) => (
                    <View
                      key={`${img.uri}-${idx}`}
                      style={{
                        width: '31%',
                        aspectRatio: 1,
                        borderRadius: 14,
                        overflow: 'hidden',
                        borderWidth: 1,
                        borderColor: isDark ? '#334155' : '#CBD5E1',
                        position: 'relative',
                      }}>
                      <TouchableOpacity
                        style={{ flex: 1 }}
                        activeOpacity={0.85}
                        onPress={() =>
                          setPreviewList({
                            index: idx,
                            images: galleryBatch.map((g, gi) => ({
                              uri: g.uri,
                              label: `Gallery Photo ${gi + 1}`,
                              evidenceSource: 'gallery',
                            })),
                          })
                        }>
                        <Image
                          source={{ uri: img.uri }}
                          style={{ width: '100%', height: '100%' }}
                          resizeMode="cover"
                        />
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() =>
                          setGalleryBatch((prev) => prev.filter((_, i) => i !== idx))
                        }
                        style={{
                          position: 'absolute',
                          top: 5,
                          right: 5,
                          width: 24,
                          height: 24,
                          borderRadius: 12,
                          backgroundColor: 'rgba(239,68,68,0.92)',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <Trash2 size={12} color="#FFFFFF" />
                      </TouchableOpacity>
                    </View>
                  ))}

                  {galleryBatch.length < maxSelectable && (
                    <TouchableOpacity
                      onPress={() => void handleGalleryPick(true)}
                      style={{
                        width: '31%',
                        aspectRatio: 1,
                        borderRadius: 14,
                        borderWidth: 1.5,
                        borderStyle: 'dashed',
                        borderColor: '#0D9488',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        backgroundColor: isDark ? 'rgba(13,148,136,0.1)' : '#F0FDFA',
                      }}>
                      <Plus size={18} color="#0D9488" />
                      <Text style={{ fontSize: 11, fontWeight: '800', color: '#0D9488' }}>
                        Add More
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </ScrollView>

              <TouchableOpacity
                disabled={busy || galleryBatch.length === 0}
                onPress={() => void handleConfirmGalleryBatch()}
                style={{
                  backgroundColor: galleryBatch.length > 0 ? '#0D9488' : '#94A3B8',
                  paddingVertical: 14,
                  borderRadius: 14,
                  alignItems: 'center',
                }}>
                <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>
                  {galleryBatch.length > 0
                    ? `Upload ${galleryBatch.length} Photo${galleryBatch.length === 1 ? '' : 's'}`
                    : 'Select Photos First'}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View className="gap-3">
              {/* Library Filter Pills */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View className="flex-row gap-2">
                  {FILTER_OPTIONS.map((opt) => (
                    <TouchableOpacity
                      key={opt.key}
                      onPress={() => setFilter(opt.key)}
                      style={{
                        paddingHorizontal: 11,
                        paddingVertical: 6,
                        borderRadius: 10,
                        backgroundColor:
                          filter === opt.key ? '#0D9488' : isDark ? '#1E293B' : '#F1F5F9',
                      }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: filter === opt.key ? '#FFF' : isDark ? '#CBD5E1' : '#334155',
                        }}>
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>

              {/* Bulk Selection Toolbar */}
              {maxSelectable > 1 && (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingHorizontal: 2,
                  }}>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: isDark ? '#94A3B8' : '#475569',
                    }}>
                    {selectedIds.length} photograph{selectedIds.length === 1 ? '' : 's'} selected
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    {eligibleFiltered.length > 0 && (
                      <TouchableOpacity onPress={handleSelectAllEligible}>
                        <Text style={{ fontSize: 12, fontWeight: '800', color: '#0D9488' }}>
                          Select All Eligible
                        </Text>
                      </TouchableOpacity>
                    )}
                    {selectedIds.length > 0 && (
                      <TouchableOpacity onPress={() => setSelectedIds([])}>
                        <Text style={{ fontSize: 12, fontWeight: '700', color: '#EF4444' }}>
                          Clear
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              )}

              {/* Library Items Grid */}
              {libraryData === undefined ? (
                <View className="items-center py-10">
                  <ActivityIndicator color="#0D9488" />
                </View>
              ) : filteredItems.length === 0 ? (
                <View className="items-center rounded-2xl border border-dashed border-slate-300 p-6 dark:border-slate-700">
                  <Text className="text-[13px] font-bold text-slate-700 dark:text-slate-200">
                    No issue photographs found in this filter.
                  </Text>
                  <Text className="mt-1 text-center text-[11px] text-slate-500">
                    Take photos or choose from your gallery instead.
                  </Text>
                </View>
              ) : (
                <ScrollView style={{ maxHeight: 350 }} showsVerticalScrollIndicator={false}>
                  {eligibleFiltered.length > 0 && (
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        gap: 10,
                      }}>
                      {eligibleFiltered.map((item: any, idx: number) => {
                        const isSelected = selectedIds.includes(item.storageId);
                        return (
                          <TouchableOpacity
                            key={item.storageId}
                            onPress={() => toggleLibrarySelection(item.storageId)}
                            activeOpacity={0.82}
                            style={{
                              width: '48.5%',
                              borderRadius: 16,
                              overflow: 'hidden',
                              borderWidth: 1.5,
                              borderColor: isSelected
                                ? '#0D9488'
                                : isDark
                                ? '#1E293B'
                                : '#E2E8F0',
                              backgroundColor: isDark ? '#0B1324' : '#F8FAFC',
                            }}>
                            <View style={{ position: 'relative', height: 105, width: '100%' }}>
                              {item.imageUrl ? (
                                <Image
                                  source={{ uri: item.imageUrl }}
                                  style={{ width: '100%', height: '100%' }}
                                  resizeMode="cover"
                                />
                              ) : (
                                <View
                                  style={{
                                    flex: 1,
                                    backgroundColor: '#1E293B',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                  }}>
                                  <ImageIcon size={20} color="#64748B" />
                                </View>
                              )}

                              {/* Checkbox */}
                              <View
                                style={{
                                  position: 'absolute',
                                  top: 7,
                                  right: 7,
                                  width: 24,
                                  height: 24,
                                  borderRadius: 12,
                                  borderWidth: 2,
                                  borderColor: isSelected ? '#0D9488' : '#FFFFFF',
                                  backgroundColor: isSelected ? '#0D9488' : 'rgba(15,23,42,0.55)',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                }}>
                                {isSelected && <Check size={13} color="#FFFFFF" strokeWidth={3} />}
                              </View>

                              {/* Preview Button */}
                              {item.imageUrl && (
                                <TouchableOpacity
                                  onPress={() =>
                                    setPreviewList({
                                      index: idx,
                                      images: eligibleFiltered
                                        .filter((e: any) => e.imageUrl)
                                        .map((e: any) => ({
                                          uri: e.imageUrl,
                                          storageId: e.storageId,
                                          label: e.checklistItemTitle || `${e.evidenceType.toUpperCase()} Evidence`,
                                          evidenceSource: e.evidenceSource,
                                          evidenceType: e.evidenceType,
                                          uploadedAt: e.uploadedAt,
                                          visitPurpose: e.visitPurpose,
                                          checklistItemTitle: e.checklistItemTitle,
                                          caption: e.caption,
                                          workCycle: e.workCycle,
                                        })),
                                    })
                                  }
                                  style={{
                                    position: 'absolute',
                                    bottom: 7,
                                    right: 7,
                                    width: 26,
                                    height: 26,
                                    borderRadius: 13,
                                    backgroundColor: 'rgba(15,23,42,0.7)',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                  }}>
                                  <Eye size={13} color="#FFFFFF" />
                                </TouchableOpacity>
                              )}

                              <View
                                style={{
                                  position: 'absolute',
                                  top: 7,
                                  left: 7,
                                  paddingHorizontal: 6,
                                  paddingVertical: 2,
                                  borderRadius: 6,
                                  backgroundColor:
                                    item.evidenceType === 'before'
                                      ? 'rgba(37,99,235,0.9)'
                                      : item.evidenceType === 'after'
                                      ? 'rgba(5,150,105,0.9)'
                                      : 'rgba(13,148,136,0.9)',
                                }}>
                                <Text style={{ fontSize: 9, fontWeight: '800', color: '#FFFFFF' }}>
                                  {String(item.evidenceType).toUpperCase()}
                                </Text>
                              </View>
                            </View>

                            <View style={{ padding: 8, gap: 3 }}>
                              <Text
                                numberOfLines={1}
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: '700',
                                  color: isDark ? '#CBD5E1' : '#334155',
                                }}>
                                Cycle #{item.workCycle} ·{' '}
                                {String(item.evidenceSource).replace(/_/g, ' ')}
                              </Text>
                              {item.checklistItemTitle ? (
                                <Text
                                  numberOfLines={1}
                                  style={{
                                    fontSize: 11,
                                    fontWeight: '700',
                                    color: isDark ? '#F8FAFC' : '#0F172A',
                                  }}>
                                  {item.checklistItemTitle}
                                </Text>
                              ) : null}
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                                <Clock size={10} color="#94A3B8" />
                                <Text numberOfLines={1} style={{ fontSize: 10, color: '#94A3B8' }}>
                                  {item.uploadedAt
                                    ? new Date(item.uploadedAt).toLocaleDateString()
                                    : 'Uploaded'}
                                </Text>
                              </View>
                              {item.isHistoricalCarryForward && (
                                <Text style={{ fontSize: 9.5, fontWeight: '700', color: '#D97706' }}>
                                  Eligible carry-forward
                                </Text>
                              )}
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}

                  {ineligibleFiltered.length > 0 && (
                    <View style={{ marginTop: 14, gap: 8 }}>
                      <TouchableOpacity
                        onPress={() => setShowIneligible((p) => !p)}
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          paddingVertical: 6,
                        }}>
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: '800',
                            color: isDark ? '#94A3B8' : '#64748B',
                          }}>
                          Ineligible / Already Attached ({ineligibleFiltered.length})
                        </Text>
                        <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#0D9488' }}>
                          {showIneligible ? 'Hide' : 'Show'}
                        </Text>
                      </TouchableOpacity>

                      {showIneligible &&
                        ineligibleFiltered.map((item: any) => (
                          <View
                            key={`inelig-${item.storageId}`}
                            style={{
                              flexDirection: 'row',
                              gap: 10,
                              padding: 9,
                              borderRadius: 14,
                              borderWidth: 1,
                              borderColor: isDark ? '#1E293B' : '#E2E8F0',
                              backgroundColor: isDark ? '#0B1324' : '#F8FAFC',
                              opacity: 0.65,
                            }}>
                            {item.imageUrl ? (
                              <Image
                                source={{ uri: item.imageUrl }}
                                style={{ width: 48, height: 48, borderRadius: 10 }}
                                resizeMode="cover"
                              />
                            ) : (
                              <View
                                style={{
                                  width: 48,
                                  height: 48,
                                  borderRadius: 10,
                                  backgroundColor: '#1E293B',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                }}
                              />
                            )}
                            <View style={{ flex: 1, gap: 3 }}>
                              <Text
                                style={{
                                  fontSize: 11,
                                  fontWeight: '700',
                                  color: isDark ? '#E2E8F0' : '#0F172A',
                                }}>
                                {item.checklistItemTitle ||
                                  `${String(item.evidenceType).toUpperCase()} · Cycle #${item.workCycle}`}
                              </Text>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                <Lock size={11} color="#EF4444" />
                                <Text
                                  style={{
                                    fontSize: 10.5,
                                    fontWeight: '700',
                                    color: '#EF4444',
                                    flex: 1,
                                  }}>
                                  {item.ineligibleReason || 'Not eligible for this section'}
                                </Text>
                              </View>
                            </View>
                          </View>
                        ))}
                    </View>
                  )}

                  {libraryData?.hasMore && (
                    <TouchableOpacity
                      onPress={() => setLibraryLimit((l) => l + 24)}
                      style={{
                        marginTop: 12,
                        paddingVertical: 10,
                        borderRadius: 12,
                        alignItems: 'center',
                        backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                      }}>
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '800',
                          color: isDark ? '#CBD5E1' : '#334155',
                        }}>
                        Load More ({libraryData.items.length} of {totalCount})
                      </Text>
                    </TouchableOpacity>
                  )}
                </ScrollView>
              )}

              <TouchableOpacity
                disabled={busy || selectedIds.length === 0}
                onPress={handleConfirmExisting}
                style={{
                  backgroundColor: selectedIds.length > 0 ? '#0D9488' : isDark ? '#1E293B' : '#CBD5E1',
                  paddingVertical: 14,
                  borderRadius: 14,
                  alignItems: 'center',
                }}>
                {busy ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>
                    {selectedIds.length > 0
                      ? `Add ${selectedIds.length} Photo${selectedIds.length === 1 ? '' : 's'}`
                      : 'Select Photograph(s) to Add'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>

      {/* Multi-Camera Batch Capture Modal */}
      <MultiCameraCaptureModal
        visible={Boolean(cameraBatchInitial)}
        title={title}
        maxCaptures={maxSelectable}
        initialImages={cameraBatchInitial ?? []}
        onClose={() => setCameraBatchInitial(null)}
        onConfirm={async (capturedList) => {
          const finalCaption = caption.trim() || undefined;
          setCameraBatchInitial(null);
          resetAndClose();
          await dispatchCapturedBatch(capturedList, finalCaption);
        }}
      />

      {/* Library / Gallery Batch Full-Screen Preview */}
      <FullScreenImagePreviewModal
        visible={Boolean(previewList)}
        images={previewList?.images ?? []}
        initialIndex={previewList?.index ?? 0}
        onClose={() => setPreviewList(null)}
      />
    </Modal>
  );
}
