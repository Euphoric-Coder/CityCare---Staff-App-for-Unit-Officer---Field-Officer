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
  image: PreviewImageMeta | null;
  canEditCaption?: boolean;
  canRemove?: boolean;
  onClose: () => void;
  onSaveCaption?: (caption: string) => Promise<void> | void;
  onRemove?: () => Promise<void> | void;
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
  canEditCaption = false,
  canRemove = false,
  onClose,
  onSaveCaption,
  onRemove,
}: FullScreenImagePreviewModalProps) {
  const insets = useSafeAreaInsets();
  const isDark = useColorScheme() === 'dark';
  const [editingCaption, setEditingCaption] = useState(false);
  const [captionDraft, setCaptionDraft] = useState('');
  const [busy, setBusy] = useState(false);

  if (!image) return null;

  const startCaptionEdit = () => {
    setCaptionDraft(image.caption ?? '');
    setEditingCaption(true);
  };

  const handleSaveCaption = async () => {
    if (!onSaveCaption) return;
    setBusy(true);
    try {
      await onSaveCaption(captionDraft.trim());
      setEditingCaption(false);
    } finally {
      setBusy(false);
    }
  };

  const confirmRemove = () => {
    if (!onRemove) return;
    Alert.alert(
      'Delete Photograph',
      'Remove this photograph from the checklist item? If it is not linked elsewhere, it will also be permanently deleted from Convex storage.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              await onRemove();
              onClose();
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
    <Modal visible={visible} transparent={false} animationType="fade" onRequestClose={onClose}>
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
          <View style={{ flex: 1, pr: 12 } as any}>
            <Text style={{ color: '#F8FAFC', fontSize: 15, fontWeight: '800' }} numberOfLines={1}>
              {image.label || formatClassLabel(image.evidenceType)}
            </Text>
            {image.checklistItemTitle ? (
              <Text style={{ color: '#94A3B8', fontSize: 11, marginTop: 2 }} numberOfLines={1}>
                {image.checklistItemTitle}
              </Text>
            ) : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {canRemove && onRemove && (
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
              onPress={onClose}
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

        {/* Zoomable image viewport */}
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
            source={{ uri: image.uri }}
            style={{ width: '100%', height: 420 }}
            resizeMode="contain"
          />
        </ScrollView>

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
              {image.evidenceSource === 'camera' ? (
                <Camera size={12} color="#5EEAD4" />
              ) : image.evidenceSource === 'gallery' ? (
                <ImageIcon size={12} color="#5EEAD4" />
              ) : (
                <Layers size={12} color="#5EEAD4" />
              )}
              <Text style={{ color: '#99F6E4', fontSize: 11, fontWeight: '700' }}>
                {formatSourceLabel(image.evidenceSource)}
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
                {formatClassLabel(image.evidenceType)}
              </Text>
            </View>

            {typeof image.workCycle === 'number' && (
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 8,
                  backgroundColor: 'rgba(255,255,255,0.1)',
                }}>
                <Text style={{ color: '#E2E8F0', fontSize: 11, fontWeight: '700' }}>
                  Cycle #{image.workCycle}
                </Text>
              </View>
            )}
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {image.uploadedAt ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Clock size={12} color="#94A3B8" />
                <Text style={{ color: '#CBD5E1', fontSize: 11 }}>
                  {new Date(image.uploadedAt).toLocaleString()}
                </Text>
              </View>
            ) : null}
            {image.visitPurpose ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <MapPin size={12} color="#94A3B8" />
                <Text style={{ color: '#CBD5E1', fontSize: 11 }}>
                  Visit: {image.visitPurpose.replace(/_/g, ' ')}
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
              <Text style={{ color: image.caption ? '#F1F5F9' : '#94A3B8', fontSize: 12, flex: 1 }}>
                {image.caption || 'No caption added.'}
              </Text>
              {canEditCaption && onSaveCaption && (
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
