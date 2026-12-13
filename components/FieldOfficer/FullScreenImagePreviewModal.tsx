import React, { useState } from 'react';
import {
  Alert,
  Image,
  Modal,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Id } from 'convex/_generated/dataModel';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Image as ImageIcon,
  Info,
  Layers,
  MapPin,
  MessageSquare,
  Trash2,
  X,
} from 'lucide-react-native';
import { EVIDENCE_ADVISORY_STATUS_META, EvidenceAdvisoryStatus } from 'lib/checklistConfig';
import EvidenceCommentsSheet from 'components/shared/EvidenceCommentsSheet';

export interface PreviewImageMeta {
  uri: string;
  storageId?: string;
  attachmentId?: string;
  evidenceId?: string;
  checklistId?: string;
  checklistItemId?: string;
  label?: string;
  evidenceSource?: string;
  evidenceType?: string;
  uploadedAt?: number;
  visitPurpose?: string | null;
  checklistItemTitle?: string | null;
  caption?: string | null;
  isReusedReference?: boolean;
  workCycle?: number;
  advisoryStatus?: EvidenceAdvisoryStatus;
  commentCount?: number;
  unreadCommentCount?: number;
}

interface FullScreenImagePreviewModalProps {
  visible: boolean;
  image?: PreviewImageMeta | null;
  images?: PreviewImageMeta[];
  initialIndex?: number;
  issueId?: Id<'issues'>;
  userId?: Id<'users'>;
  canEditCaption?: boolean;
  canRemove?: boolean;
  onClose: () => void;
  onIndexChange?: (idx: number) => void;
  onSaveCaption?: (caption: string) => Promise<void> | void;
  onSaveCaptionAt?: (index: number, item: PreviewImageMeta, caption: string) => Promise<void> | void;
  onRemove?: () => Promise<void> | void;
  onRemoveAt?: (index: number, item: PreviewImageMeta) => Promise<void> | void;
}

function formatSourceLabel(source?: string): string {
  switch (source) {
    case 'camera':
      return 'Camera Capture';
    case 'gallery':
      return 'Gallery Upload';
    case 'existing_checklist':
      return 'Checklist Photo';
    case 'existing_verification':
      return 'Verification Photo';
    case 'rework_carry_forward':
      return 'Carried Forward';
    default:
      return 'Attachment';
  }
}

function formatClassLabel(kind?: string): string {
  if (kind === 'before') return 'Before Work';
  if (kind === 'after') return 'After Work';
  if (kind === 'checklist') return 'Checklist';
  return 'Evidence';
}

export default function FullScreenImagePreviewModal({
  visible,
  image,
  images,
  initialIndex = 0,
  issueId,
  userId,
  canEditCaption = false,
  canRemove = false,
  onClose,
  onIndexChange,
  onSaveCaption,
  onSaveCaptionAt,
  onRemove,
  onRemoveAt,
}: FullScreenImagePreviewModalProps) {
  const insets = useSafeAreaInsets();
  const [indexOverride, setIndexOverride] = useState<number | null>(null);
  const [editingCaption, setEditingCaption] = useState(false);
  const [captionDraft, setCaptionDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [commentsSheetOpen, setCommentsSheetOpen] = useState(false);

  const imageList: PreviewImageMeta[] =
    images && images.length > 0 ? images : image ? [image] : [];

  const currentIndex = Math.max(
    0,
    Math.min(indexOverride ?? initialIndex, Math.max(0, imageList.length - 1))
  );

  const activeImage = imageList[currentIndex] ?? imageList[0] ?? null;
  if (!activeImage) return null;

  const handleClose = () => {
    setIndexOverride(null);
    setEditingCaption(false);
    setDetailsExpanded(false);
    setCommentsSheetOpen(false);
    onClose();
  };

  const setIndexSafely = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(nextIdx, imageList.length - 1));
    setIndexOverride(clamped);
    setEditingCaption(false);
    onIndexChange?.(clamped);
  };

  const startCaptionEdit = () => {
    setCaptionDraft(activeImage.caption ?? '');
    setEditingCaption(true);
    setDetailsExpanded(true);
  };

  const handleSaveCaption = async () => {
    const handler = onSaveCaptionAt
      ? (c: string) => onSaveCaptionAt(currentIndex, activeImage, c)
      : onSaveCaption;
    if (!handler) return;
    setBusy(true);
    try {
      await handler(captionDraft.trim());
      setEditingCaption(false);
    } finally {
      setBusy(false);
    }
  };

  const removeHandler = onRemoveAt ? () => onRemoveAt(currentIndex, activeImage) : onRemove;

  const confirmRemove = () => {
    if (!removeHandler) return;
    Alert.alert(
      'Delete Photograph',
      'Remove this photograph? If it is not linked elsewhere, it will also be permanently deleted from Convex storage.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              await removeHandler();
              if (imageList.length <= 1) {
                handleClose();
              } else {
                setIndexOverride(Math.max(0, Math.min(currentIndex, imageList.length - 2)));
              }
            } catch (err: any) {
              Alert.alert(
                'Cannot Delete Photo',
                String(err?.data ?? err?.message ?? 'Failed to delete photograph.').replace(
                  /^ConvexError:\s*/i,
                  ''
                )
              );
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
  };

  const advMeta =
    activeImage.advisoryStatus &&
    activeImage.advisoryStatus !== 'not_reviewed' &&
    EVIDENCE_ADVISORY_STATUS_META[activeImage.advisoryStatus]
      ? EVIDENCE_ADVISORY_STATUS_META[activeImage.advisoryStatus]
      : null;

  return (
    <Modal visible={visible} transparent={false} animationType="fade" onRequestClose={handleClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: '#030712',
          paddingTop: insets.top,
          paddingBottom: Math.max(insets.bottom, 10),
        }}>
        {/* Minimal Floating Top Bar */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 14,
            paddingVertical: 10,
          }}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {imageList.length > 1 && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    backgroundColor: 'rgba(255,255,255,0.12)',
                  }}>
                  <Text style={{ color: '#F8FAFC', fontSize: 11, fontWeight: '700' }}>
                    {currentIndex + 1} / {imageList.length}
                  </Text>
                </View>
              )}
              <Text
                style={{ color: '#F8FAFC', fontSize: 14.5, fontWeight: '700', flexShrink: 1 }}
                numberOfLines={1}>
                {activeImage.label || formatClassLabel(activeImage.evidenceType)}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TouchableOpacity
              onPress={() => setDetailsExpanded((v) => !v)}
              accessibilityLabel="Toggle photo details"
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: detailsExpanded
                  ? 'rgba(16,185,129,0.28)'
                  : 'rgba(255,255,255,0.12)',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Info size={17} color={detailsExpanded ? '#6EE7B7' : '#F8FAFC'} />
            </TouchableOpacity>

            {canRemove && removeHandler && (
              <TouchableOpacity
                disabled={busy}
                onPress={confirmRemove}
                accessibilityLabel="Delete photograph"
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: 'rgba(239,68,68,0.22)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Trash2 size={17} color="#FCA5A5" />
              </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={handleClose}
              accessibilityLabel="Close full screen photo"
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: 'rgba(255,255,255,0.14)',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <X size={18} color="#F8FAFC" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Maximum-Area Pinch-to-Zoom Viewport */}
        <View style={{ flex: 1, position: 'relative' }}>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{
              flexGrow: 1,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            maximumZoomScale={4}
            minimumZoomScale={1}
            centerContent>
            <Image
              source={{ uri: activeImage.uri }}
              style={{ width: '100%', height: '100%', minHeight: 420 }}
              resizeMode="contain"
            />
          </ScrollView>

          {imageList.length > 1 && currentIndex > 0 && (
            <TouchableOpacity
              onPress={() => setIndexSafely(currentIndex - 1)}
              style={{
                position: 'absolute',
                left: 10,
                top: '46%',
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: 'rgba(15,23,42,0.72)',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <ChevronLeft size={19} color="#F8FAFC" />
            </TouchableOpacity>
          )}
          {imageList.length > 1 && currentIndex < imageList.length - 1 && (
            <TouchableOpacity
              onPress={() => setIndexSafely(currentIndex + 1)}
              style={{
                position: 'absolute',
                right: 10,
                top: '46%',
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: 'rgba(15,23,42,0.72)',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <ChevronRight size={19} color="#F8FAFC" />
            </TouchableOpacity>
          )}
        </View>

        {/* Compact Multi-Photo Thumbnail Strip */}
        {imageList.length > 1 && (
          <View style={{ paddingHorizontal: 14, paddingTop: 8 }}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8 }}>
              {imageList.map((thumb, idx) => (
                <TouchableOpacity
                  key={`${thumb.uri}-${idx}`}
                  onPress={() => setIndexSafely(idx)}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 10,
                    overflow: 'hidden',
                    borderWidth: 2,
                    borderColor: idx === currentIndex ? '#10B981' : 'rgba(255,255,255,0.16)',
                    opacity: idx === currentIndex ? 1 : 0.55,
                  }}>
                  <Image
                    source={{ uri: thumb.uri }}
                    style={{ width: '100%', height: '100%' }}
                    resizeMode="cover"
                  />
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Expandable Details Drawer (keeps image unobstructed unless tapped) */}
        {detailsExpanded && (
          <View
            style={{
              marginHorizontal: 14,
              marginTop: 8,
              padding: 12,
              borderRadius: 16,
              backgroundColor: 'rgba(15, 23, 42, 0.92)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.1)',
              gap: 8,
            }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 999,
                  backgroundColor: 'rgba(16,185,129,0.16)',
                }}>
                {activeImage.evidenceSource === 'camera' ? (
                  <Camera size={11} color="#6EE7B7" />
                ) : activeImage.evidenceSource === 'gallery' ? (
                  <ImageIcon size={11} color="#6EE7B7" />
                ) : (
                  <Layers size={11} color="#6EE7B7" />
                )}
                <Text style={{ color: '#A7F3D0', fontSize: 10.5, fontWeight: '700' }}>
                  {formatSourceLabel(activeImage.evidenceSource)}
                </Text>
              </View>

              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 999,
                  backgroundColor: 'rgba(59,130,246,0.18)',
                }}>
                <Text style={{ color: '#BFDBFE', fontSize: 10.5, fontWeight: '700' }}>
                  {formatClassLabel(activeImage.evidenceType)}
                </Text>
              </View>

              {typeof activeImage.workCycle === 'number' && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    backgroundColor: 'rgba(255,255,255,0.1)',
                  }}>
                  <Text style={{ color: '#E2E8F0', fontSize: 10.5, fontWeight: '700' }}>
                    Cycle #{activeImage.workCycle}
                  </Text>
                </View>
              )}
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              {activeImage.uploadedAt ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Clock size={11} color="#94A3B8" />
                  <Text style={{ color: '#CBD5E1', fontSize: 11 }}>
                    {new Date(activeImage.uploadedAt).toLocaleString()}
                  </Text>
                </View>
              ) : null}
              {activeImage.visitPurpose ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <MapPin size={11} color="#94A3B8" />
                  <Text style={{ color: '#CBD5E1', fontSize: 11 }}>
                    {activeImage.visitPurpose.replace(/_/g, ' ')}
                  </Text>
                </View>
              ) : null}
            </View>

            {editingCaption ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <TextInput
                  value={captionDraft}
                  onChangeText={setCaptionDraft}
                  placeholder="Add concise caption..."
                  placeholderTextColor="#64748B"
                  style={{
                    flex: 1,
                    backgroundColor: '#020617',
                    color: '#F8FAFC',
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    fontSize: 12,
                  }}
                />
                <TouchableOpacity
                  disabled={busy}
                  onPress={handleSaveCaption}
                  style={{
                    paddingHorizontal: 11,
                    paddingVertical: 8,
                    borderRadius: 10,
                    backgroundColor: '#059669',
                  }}>
                  <Check size={15} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ color: activeImage.caption ? '#F1F5F9' : '#94A3B8', fontSize: 12, flex: 1 }}>
                  {activeImage.caption || 'No caption added.'}
                </Text>
                {canEditCaption && (onSaveCaption || onSaveCaptionAt) && (
                  <TouchableOpacity
                    onPress={startCaptionEdit}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 10 }}>
                    <Edit3 size={12} color="#6EE7B7" />
                    <Text style={{ color: '#6EE7B7', fontSize: 11, fontWeight: '700' }}>Edit</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        )}

        {/* Discreet Bottom Control Bar (always compact so photo fills viewport) */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 14,
            paddingTop: 10,
            gap: 8,
          }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
            <TouchableOpacity
              onPress={() => setDetailsExpanded((v) => !v)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: 'rgba(255,255,255,0.10)',
              }}>
              <Text style={{ color: '#CBD5E1', fontSize: 11.5, fontWeight: '600' }} numberOfLines={1}>
                {formatSourceLabel(activeImage.evidenceSource)}
                {typeof activeImage.workCycle === 'number' ? ` · C${activeImage.workCycle}` : ''}
                {detailsExpanded ? ' ▾' : ' ▸'}
              </Text>
            </TouchableOpacity>

            {advMeta && (
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 5,
                  borderRadius: 999,
                  backgroundColor: 'rgba(255,255,255,0.08)',
                }}>
                <Text style={{ color: advMeta.color, fontSize: 10.5, fontWeight: '700' }}>
                  {advMeta.shortLabel}
                </Text>
              </View>
            )}
          </View>

          {issueId && userId && activeImage.storageId && (
            <TouchableOpacity
              onPress={() => setCommentsSheetOpen(true)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 999,
                backgroundColor: 'rgba(16,185,129,0.2)',
                borderWidth: 1,
                borderColor: 'rgba(52,211,153,0.45)',
              }}>
              <MessageSquare size={13} color="#6EE7B7" />
              <Text style={{ color: '#6EE7B7', fontSize: 11.5, fontWeight: '700' }}>
                Comments
                {typeof activeImage.commentCount === 'number' ? ` (${activeImage.commentCount})` : ''}
              </Text>
              {(activeImage.unreadCommentCount ?? 0) > 0 && (
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: '#FBBF24',
                  }}
                />
              )}
            </TouchableOpacity>
          )}
        </View>
      </View>

      {issueId && userId && activeImage.storageId && (
        <EvidenceCommentsSheet
          visible={commentsSheetOpen}
          issueId={issueId}
          userId={userId}
          target={{
            storageId: activeImage.storageId,
            imageUrl: activeImage.uri,
            attachmentId: activeImage.attachmentId ?? null,
            checklistId: activeImage.checklistId ?? null,
            checklistItemId: activeImage.checklistItemId ?? null,
            checklistItemTitle: activeImage.checklistItemTitle ?? null,
            workCycle: activeImage.workCycle ?? null,
            label: activeImage.label ?? null,
          }}
          onClose={() => setCommentsSheetOpen(false)}
        />
      )}
    </Modal>
  );
}
