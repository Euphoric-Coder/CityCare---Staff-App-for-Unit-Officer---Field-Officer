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
  useColorScheme,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Image as ImageIcon,
  Layers,
  MapPin,
  Trash2,
  X,
} from 'lucide-react-native';

export interface PreviewImageMeta {
  uri: string;
  storageId?: string;
  label?: string;
  evidenceSource?: string;
  evidenceType?: string;
  uploadedAt?: number;
  visitPurpose?: string | null;
  checklistItemTitle?: string | null;
  caption?: string | null;
  isReusedReference?: boolean;
  workCycle?: number;
}

interface FullScreenImagePreviewModalProps {
  visible: boolean;
  image?: PreviewImageMeta | null;
  images?: PreviewImageMeta[];
  initialIndex?: number;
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
      return 'Reused from Checklist';
    case 'existing_verification':
      return 'Existing Verification Photo';
    case 'rework_carry_forward':
      return 'Carried Forward (Rework)';
    default:
      return 'Verified Attachment';
  }
}

function formatClassLabel(kind?: string): string {
  if (kind === 'before') return 'Before Work';
  if (kind === 'after') return 'After Work';
  if (kind === 'checklist') return 'Checklist Task';
  return 'Evidence';
}

export default function FullScreenImagePreviewModal({
  visible,
  image,
  images,
  initialIndex = 0,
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
  const isDark = useColorScheme() === 'dark';
  const [indexOverride, setIndexOverride] = useState<number | null>(null);
  const [editingCaption, setEditingCaption] = useState(false);
  const [captionDraft, setCaptionDraft] = useState('');
  const [busy, setBusy] = useState(false);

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

  const removeHandler = onRemoveAt
    ? () => onRemoveAt(currentIndex, activeImage)
    : onRemove;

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

  return (
    <Modal visible={visible} transparent={false} animationType="fade" onRequestClose={handleClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: '#020617',
          paddingTop: insets.top,
          paddingBottom: Math.max(insets.bottom, 12),
        }}>
        {/* Top bar */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ color: '#F8FAFC', fontSize: 15, fontWeight: '800', flexShrink: 1 }} numberOfLines={1}>
                {activeImage.label || formatClassLabel(activeImage.evidenceType)}
              </Text>
              {imageList.length > 1 && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 999,
                    backgroundColor: 'rgba(20,184,166,0.22)',
                  }}>
                  <Text style={{ color: '#5EEAD4', fontSize: 11, fontWeight: '800' }}>
                    {currentIndex + 1} / {imageList.length}
                  </Text>
                </View>
              )}
            </View>
            {activeImage.checklistItemTitle ? (
              <Text style={{ color: '#94A3B8', fontSize: 11, marginTop: 2 }} numberOfLines={1}>
                {activeImage.checklistItemTitle}
              </Text>
            ) : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {canRemove && removeHandler && (
              <TouchableOpacity
                disabled={busy}
                onPress={confirmRemove}
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 19,
                  backgroundColor: 'rgba(239,68,68,0.2)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Trash2 size={18} color="#FCA5A5" />
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={handleClose}
              style={{
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: 'rgba(255,255,255,0.12)',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <X size={20} color="#F8FAFC" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Zoomable image viewport + Left/Right Carousel Controls */}
        <View style={{ flex: 1, position: 'relative' }}>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{
              flexGrow: 1,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            maximumZoomScale={3.5}
            minimumZoomScale={1}
            centerContent>
            <Image
              source={{ uri: activeImage.uri }}
              style={{ width: '100%', height: 400 }}
              resizeMode="contain"
            />
          </ScrollView>

          {imageList.length > 1 && currentIndex > 0 && (
            <TouchableOpacity
              onPress={() => setIndexSafely(currentIndex - 1)}
              style={{
                position: 'absolute',
                left: 10,
                top: '45%',
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: 'rgba(15,23,42,0.75)',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.18)',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <ChevronLeft size={20} color="#F8FAFC" />
            </TouchableOpacity>
          )}
          {imageList.length > 1 && currentIndex < imageList.length - 1 && (
            <TouchableOpacity
              onPress={() => setIndexSafely(currentIndex + 1)}
              style={{
                position: 'absolute',
                right: 10,
                top: '45%',
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: 'rgba(15,23,42,0.75)',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.18)',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <ChevronRight size={20} color="#F8FAFC" />
            </TouchableOpacity>
          )}
        </View>

        {/* Multi-Photo Strip */}
        {imageList.length > 1 && (
          <View style={{ paddingHorizontal: 14, paddingTop: 8 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {imageList.map((thumb, idx) => (
                <TouchableOpacity
                  key={`${thumb.uri}-${idx}`}
                  onPress={() => setIndexSafely(idx)}
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 10,
                    overflow: 'hidden',
                    borderWidth: 2,
                    borderColor: idx === currentIndex ? '#14B8A6' : 'rgba(255,255,255,0.18)',
                    opacity: idx === currentIndex ? 1 : 0.6,
                  }}>
                  <Image source={{ uri: thumb.uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Provenance & Caption Drawer */}
        <View
          style={{
            marginHorizontal: 14,
            marginTop: 10,
            padding: 14,
            borderRadius: 18,
            backgroundColor: isDark ? '#0F172A' : '#1E293B',
            gap: 8,
          }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 8,
                backgroundColor: 'rgba(13,148,136,0.22)',
              }}>
              {activeImage.evidenceSource === 'camera' ? (
                <Camera size={12} color="#5EEAD4" />
              ) : activeImage.evidenceSource === 'gallery' ? (
                <ImageIcon size={12} color="#5EEAD4" />
              ) : (
                <Layers size={12} color="#5EEAD4" />
              )}
              <Text style={{ color: '#99F6E4', fontSize: 11, fontWeight: '700' }}>
                {formatSourceLabel(activeImage.evidenceSource)}
              </Text>
            </View>

            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 8,
                backgroundColor: 'rgba(59,130,246,0.2)',
              }}>
              <Text style={{ color: '#BFDBFE', fontSize: 11, fontWeight: '700' }}>
                {formatClassLabel(activeImage.evidenceType)}
              </Text>
            </View>

            {activeImage.isReusedReference && (
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 8,
                  backgroundColor: 'rgba(168,85,247,0.22)',
                }}>
                <Text style={{ color: '#E9D5FF', fontSize: 11, fontWeight: '700' }}>Reused</Text>
              </View>
            )}

            {typeof activeImage.workCycle === 'number' && (
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 8,
                  backgroundColor: 'rgba(255,255,255,0.1)',
                }}>
                <Text style={{ color: '#E2E8F0', fontSize: 11, fontWeight: '700' }}>
                  Cycle #{activeImage.workCycle}
                </Text>
              </View>
            )}
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {activeImage.uploadedAt ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Clock size={12} color="#94A3B8" />
                <Text style={{ color: '#CBD5E1', fontSize: 11 }}>
                  {new Date(activeImage.uploadedAt).toLocaleString()}
                </Text>
              </View>
            ) : null}
            {activeImage.visitPurpose ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <MapPin size={12} color="#94A3B8" />
                <Text style={{ color: '#CBD5E1', fontSize: 11 }}>
                  Visit: {activeImage.visitPurpose.replace(/_/g, ' ')}
                </Text>
              </View>
            ) : null}
          </View>

          {editingCaption ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
              <TextInput
                value={captionDraft}
                onChangeText={setCaptionDraft}
                placeholder="Add concise photo caption..."
                placeholderTextColor="#64748B"
                style={{
                  flex: 1,
                  backgroundColor: '#020617',
                  color: '#F8FAFC',
                  borderRadius: 10,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  fontSize: 12,
                }}
              />
              <TouchableOpacity
                disabled={busy}
                onPress={handleSaveCaption}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                  borderRadius: 10,
                  backgroundColor: '#0D9488',
                }}>
                <Check size={16} color="#FFFFFF" />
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
                  <Edit3 size={13} color="#5EEAD4" />
                  <Text style={{ color: '#5EEAD4', fontSize: 11, fontWeight: '700' }}>Caption</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}
