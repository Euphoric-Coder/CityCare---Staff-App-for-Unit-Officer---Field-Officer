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
  Image as ImageIcon,
  Layers,
  Lock,
  X,
} from 'lucide-react-native';
import {
  PreparedEvidenceImage,
  captureEvidenceFromCamera,
  pickMultipleEvidenceFromGallery,
} from 'lib/evidenceMedia';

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
  const [step, setStep] = useState<'source' | 'library'>('source');
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);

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

  const resetAndClose = () => {
    setStep('source');
    setSelectedIds([]);
    setCaption('');
    onClose();
  };

  const handleCapture = async (mode: 'camera' | 'gallery') => {
    setBusy(true);
    try {
      const finalCaption = caption.trim() || undefined;
      if (mode === 'camera') {
        const prepared = await captureEvidenceFromCamera();
        if (!prepared) {
          setBusy(false);
          return;
        }
        resetAndClose();
        if (onSelectCapturedImages) {
          await onSelectCapturedImages([prepared], finalCaption);
        } else {
          await onSelectCapturedImage(prepared, finalCaption);
        }
        return;
      }

      const galleryList = await pickMultipleEvidenceFromGallery(maxSelectable);
      if (galleryList.length === 0) {
        setBusy(false);
        return;
      }
      resetAndClose();
      if (onSelectCapturedImages) {
        await onSelectCapturedImages(galleryList, finalCaption);
      } else {
        for (const prepared of galleryList) {
          await onSelectCapturedImage(prepared, finalCaption);
        }
      }
    } catch (err: any) {
      Alert.alert(
        mode === 'camera' ? 'Camera Unavailable' : 'Gallery Unavailable',
        String(err?.message ?? 'Failed to select photograph.')
      );
    } finally {
      setBusy(false);
    }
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
        Alert.alert('Limit Reached', `You can select up to ${maxSelectable} photograph(s).`);
        return prev;
      }
      return [...prev, storageId];
    });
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

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={resetAndClose}>
      <View className="flex-1 justify-end bg-black/55">
        <View
          style={{ maxHeight: '88%' }}
          className="rounded-t-3xl bg-white px-5 pb-8 pt-5 dark:bg-slate-900">
          {/* Modal Header */}
          <View className="mb-3 flex-row items-center justify-between">
            <View className="flex-row items-center gap-2 flex-1 pr-3">
              {step === 'library' && (
                <TouchableOpacity
                  onPress={() => setStep('source')}
                  className="h-9 w-9 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800">
                  <ChevronLeft size={18} color={isDark ? '#CBD5E1' : '#334155'} />
                </TouchableOpacity>
              )}
              <View className="flex-1">
                <Text className="text-[18px] font-extrabold text-slate-900 dark:text-slate-100" numberOfLines={1}>
                  {step === 'library' ? 'Existing Issue Evidence' : title}
                </Text>
                <Text className="mt-0.5 text-[12px] font-medium text-slate-500 dark:text-slate-400" numberOfLines={1}>
                  {step === 'library'
                    ? `${eligibleCount} eligible photo(s) · Cycle #${libraryData?.currentWorkCycle ?? 1}`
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
                  placeholder="Optional caption for newly captured photo..."
                  placeholderTextColor="#94A3B8"
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              )}

              <TouchableOpacity
                disabled={busy}
                onPress={() => handleCapture('camera')}
                activeOpacity={0.82}
                className="flex-row items-center gap-4 rounded-2xl border border-teal-200 bg-teal-50 p-4 dark:border-teal-800/50 dark:bg-teal-900/20">
                <View className="h-12 w-12 items-center justify-center rounded-xl bg-white shadow-sm dark:bg-slate-800">
                  <Camera color="#0EA5A4" size={23} strokeWidth={2.3} />
                </View>
                <View className="flex-1">
                  <Text className="text-[15px] font-extrabold text-slate-900 dark:text-slate-100">
                    Take Photo
                  </Text>
                  <Text className="text-[12px] text-slate-500 dark:text-slate-400">
                    Capture fresh evidence using camera
                  </Text>
                </View>
                <ChevronRight size={16} color="#94A3B8" />
              </TouchableOpacity>

              <TouchableOpacity
                disabled={busy}
                onPress={() => handleCapture('gallery')}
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
                      ? `Select up to ${maxSelectable} photos from device library`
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
                    Reuse issue checklist or site visit photos ({eligibleCount} eligible)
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

              {/* Library Items List */}
              {libraryData === undefined ? (
                <View className="py-10 items-center">
                  <ActivityIndicator color="#0D9488" />
                </View>
              ) : filteredItems.length === 0 ? (
                <View className="rounded-2xl border border-dashed border-slate-300 p-6 items-center dark:border-slate-700">
                  <Text className="text-[13px] font-bold text-slate-700 dark:text-slate-200">
                    No issue photographs found in this filter.
                  </Text>
                  <Text className="mt-1 text-center text-[11px] text-slate-500">
                    Take a new photo or choose one from your gallery instead.
                  </Text>
                </View>
              ) : (
                <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 10 }}>
                  {filteredItems.map((item: any) => {
                    const isSelected = selectedIds.includes(item.storageId);
                    const disabled = !item.eligible;
                    return (
                      <TouchableOpacity
                        key={item.storageId}
                        disabled={disabled}
                        onPress={() => toggleLibrarySelection(item.storageId)}
                        activeOpacity={0.8}
                        style={{
                          flexDirection: 'row',
                          gap: 10,
                          padding: 10,
                          borderRadius: 16,
                          borderWidth: 1.5,
                          borderColor: isSelected
                            ? '#0D9488'
                            : isDark
                            ? '#1E293B'
                            : '#E2E8F0',
                          backgroundColor: isDark ? '#0B1324' : '#F8FAFC',
                          opacity: disabled ? 0.55 : 1,
                        }}>
                        {item.imageUrl ? (
                          <Image
                            source={{ uri: item.imageUrl }}
                            style={{ width: 64, height: 64, borderRadius: 12 }}
                            resizeMode="cover"
                          />
                        ) : (
                          <View
                            style={{
                              width: 64,
                              height: 64,
                              borderRadius: 12,
                              backgroundColor: '#1E293B',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}>
                            <ImageIcon size={20} color="#64748B" />
                          </View>
                        )}

                        <View style={{ flex: 1, gap: 4 }}>
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
                            <View
                              style={{
                                paddingHorizontal: 6,
                                paddingVertical: 2,
                                borderRadius: 6,
                                backgroundColor:
                                  item.evidenceType === 'before'
                                    ? 'rgba(59,130,246,0.16)'
                                    : item.evidenceType === 'after'
                                    ? 'rgba(16,185,129,0.16)'
                                    : 'rgba(13,148,136,0.16)',
                              }}>
                              <Text
                                style={{
                                  fontSize: 10,
                                  fontWeight: '800',
                                  color:
                                    item.evidenceType === 'before'
                                      ? '#2563EB'
                                      : item.evidenceType === 'after'
                                      ? '#059669'
                                      : '#0D9488',
                                }}>
                                {item.evidenceType.toUpperCase()}
                              </Text>
                            </View>
                            <Text style={{ fontSize: 10, fontWeight: '700', color: '#64748B' }}>
                              Cycle #{item.workCycle} · {String(item.evidenceSource).replace(/_/g, ' ')}
                            </Text>
                          </View>

                          {item.checklistItemTitle ? (
                            <Text
                              numberOfLines={1}
                              style={{
                                fontSize: 12,
                                fontWeight: '700',
                                color: isDark ? '#E2E8F0' : '#0F172A',
                              }}>
                              Task: {item.checklistItemTitle}
                            </Text>
                          ) : null}

                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Clock size={11} color="#94A3B8" />
                            <Text style={{ fontSize: 10.5, color: '#94A3B8' }}>
                              {item.uploadedAt
                                ? new Date(item.uploadedAt).toLocaleString()
                                : 'Uploaded'}
                            </Text>
                          </View>

                          {disabled && item.ineligibleReason ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                              <Lock size={11} color="#EF4444" />
                              <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#EF4444', flex: 1 }}>
                                {item.ineligibleReason}
                              </Text>
                            </View>
                          ) : item.isHistoricalCarryForward ? (
                            <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#D97706' }}>
                              Eligible carry-forward from previous submission
                            </Text>
                          ) : null}
                        </View>

                        {!disabled && (
                          <View
                            style={{
                              width: 24,
                              height: 24,
                              borderRadius: 12,
                              borderWidth: 2,
                              borderColor: isSelected ? '#0D9488' : '#94A3B8',
                              backgroundColor: isSelected ? '#0D9488' : 'transparent',
                              alignItems: 'center',
                              justifyContent: 'center',
                              alignSelf: 'center',
                            }}>
                            {isSelected && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
                          </View>
                        )}
                      </TouchableOpacity>
                    );
                  })}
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
                      ? `Attach Selected (${selectedIds.length})`
                      : 'Select Photograph(s) to Attach'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}
