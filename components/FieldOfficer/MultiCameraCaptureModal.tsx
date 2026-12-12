import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Camera, Check, RefreshCw, Trash2, X } from 'lucide-react-native';
import { PreparedEvidenceImage, captureEvidenceFromCamera } from 'lib/evidenceMedia';

interface MultiCameraCaptureModalProps {
  visible: boolean;
  title?: string;
  maxCaptures: number;
  initialImages?: PreparedEvidenceImage[];
  onClose: () => void;
  onConfirm: (captured: PreparedEvidenceImage[]) => Promise<void> | void;
}

function MultiCameraCaptureContent({
  title,
  maxCaptures,
  initialImages,
  onClose,
  onConfirm,
}: Omit<MultiCameraCaptureModalProps, 'visible'>) {
  const isDark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();
  const [captures, setCaptures] = useState<PreparedEvidenceImage[]>(() => initialImages ?? []);
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(0, (initialImages?.length ?? 1) - 1)
  );
  const [busy, setBusy] = useState(false);

  const remaining = Math.max(0, maxCaptures - captures.length);
  const activePhoto = captures[activeIndex] ?? captures[0] ?? null;

  const handleCaptureAnother = async () => {
    if (remaining <= 0) {
      Alert.alert(
        'Capacity Reached',
        `Maximum of ${maxCaptures} photograph(s) can be added to this section.`
      );
      return;
    }
    setBusy(true);
    try {
      const prepared = await captureEvidenceFromCamera();
      if (prepared) {
        setCaptures((prev) => {
          const next = [...prev, prepared];
          setActiveIndex(next.length - 1);
          return next;
        });
      }
    } catch (err: any) {
      Alert.alert('Camera Unavailable', String(err?.message ?? 'Failed to capture photograph.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRetakeActive = async () => {
    if (!activePhoto) return;
    setBusy(true);
    try {
      const prepared = await captureEvidenceFromCamera();
      if (prepared) {
        setCaptures((prev) => prev.map((p, idx) => (idx === activeIndex ? prepared : p)));
      }
    } catch (err: any) {
      Alert.alert('Camera Unavailable', String(err?.message ?? 'Failed to retake photograph.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveActive = () => {
    if (!activePhoto) return;
    setCaptures((prev) => {
      const next = prev.filter((_, idx) => idx !== activeIndex);
      setActiveIndex(Math.max(0, Math.min(activeIndex, next.length - 1)));
      return next;
    });
  };

  const handleDone = async () => {
    if (captures.length === 0) return;
    setBusy(true);
    try {
      await onConfirm(captures);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: isDark ? '#020617' : '#F8FAFC',
        paddingTop: insets.top,
        paddingBottom: Math.max(insets.bottom, 14),
      }}>
      {/* Header */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 16,
          paddingVertical: 12,
          borderBottomWidth: 1,
          borderBottomColor: isDark ? '#1E293B' : '#E2E8F0',
        }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 16, fontWeight: '800', color: isDark ? '#F8FAFC' : '#0F172A' }}>
            {title}
          </Text>
          <Text style={{ fontSize: 12, color: isDark ? '#94A3B8' : '#64748B', marginTop: 2 }}>
            {captures.length} captured · {remaining} slot(s) remaining
          </Text>
        </View>
        <TouchableOpacity
          disabled={busy}
          onPress={onClose}
          style={{
            width: 36,
            height: 36,
            borderRadius: 12,
            backgroundColor: isDark ? '#1E293B' : '#E2E8F0',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <X size={18} color={isDark ? '#CBD5E1' : '#334155'} />
        </TouchableOpacity>
      </View>

      {/* Active Preview */}
      <View style={{ flex: 1, padding: 16, justifyContent: 'center', alignItems: 'center' }}>
        {activePhoto ? (
          <View
            style={{
              width: '100%',
              flex: 1,
              borderRadius: 20,
              overflow: 'hidden',
              backgroundColor: '#0F172A',
              borderWidth: 1,
              borderColor: isDark ? '#1E293B' : '#CBD5E1',
            }}>
            <Image
              source={{ uri: activePhoto.uri }}
              style={{ width: '100%', height: '100%' }}
              resizeMode="contain"
            />
            <View
              style={{
                position: 'absolute',
                top: 12,
                left: 12,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: 'rgba(15,23,42,0.78)',
              }}>
              <Text style={{ color: '#5EEAD4', fontSize: 11, fontWeight: '800' }}>
                Photo {activeIndex + 1} of {captures.length}
              </Text>
            </View>
          </View>
        ) : (
          <View
            style={{
              width: '100%',
              padding: 28,
              borderRadius: 20,
              borderWidth: 1.5,
              borderStyle: 'dashed',
              borderColor: isDark ? '#334155' : '#CBD5E1',
              alignItems: 'center',
              gap: 10,
            }}>
            <Camera size={32} color="#0D9488" />
            <Text style={{ fontSize: 14, fontWeight: '700', color: isDark ? '#E2E8F0' : '#1E293B' }}>
              No photos captured yet
            </Text>
            <Text style={{ fontSize: 12, color: isDark ? '#94A3B8' : '#64748B', textAlign: 'center' }}>
              Capture up to {maxCaptures} site photographs consecutively without leaving this screen.
            </Text>
          </View>
        )}
      </View>

      {/* Captured Thumbnail Strip */}
      {captures.length > 0 && (
        <View style={{ paddingHorizontal: 16, marginBottom: 12 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {captures.map((item, idx) => (
              <TouchableOpacity
                key={`${item.uri}-${idx}`}
                onPress={() => setActiveIndex(idx)}
                style={{
                  width: 58,
                  height: 58,
                  borderRadius: 12,
                  overflow: 'hidden',
                  borderWidth: 2,
                  borderColor: idx === activeIndex ? '#0D9488' : isDark ? '#334155' : '#CBD5E1',
                }}>
                <Image source={{ uri: item.uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Controls: Retake / Remove / Capture Another / Done */}
      <View style={{ paddingHorizontal: 16, gap: 10 }}>
        {activePhoto && (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity
              disabled={busy}
              onPress={handleRetakeActive}
              style={{
                flex: 1,
                paddingVertical: 11,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: isDark ? '#334155' : '#CBD5E1',
                backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}>
              <RefreshCw size={15} color={isDark ? '#CBD5E1' : '#334155'} />
              <Text style={{ fontSize: 13, fontWeight: '700', color: isDark ? '#E2E8F0' : '#1E293B' }}>
                Retake
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={busy}
              onPress={handleRemoveActive}
              style={{
                flex: 1,
                paddingVertical: 11,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: 'rgba(239,68,68,0.35)',
                backgroundColor: isDark ? 'rgba(239,68,68,0.12)' : '#FEF2F2',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}>
              <Trash2 size={15} color="#EF4444" />
              <Text style={{ fontSize: 13, fontWeight: '700', color: '#EF4444' }}>Remove</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity
            disabled={busy || remaining <= 0}
            onPress={handleCaptureAnother}
            style={{
              flex: 1,
              paddingVertical: 13,
              borderRadius: 14,
              backgroundColor: remaining <= 0 ? '#64748B' : '#0284C7',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              opacity: remaining <= 0 ? 0.55 : 1,
            }}>
            {busy ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Camera size={16} color="#FFFFFF" />
            )}
            <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' }}>
              {captures.length === 0 ? 'Take Photo' : 'Capture Another'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            disabled={busy || captures.length === 0}
            onPress={handleDone}
            style={{
              flex: 1,
              paddingVertical: 13,
              borderRadius: 14,
              backgroundColor: captures.length === 0 ? '#64748B' : '#0D9488',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              opacity: captures.length === 0 ? 0.5 : 1,
            }}>
            <Check size={16} color="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' }}>
              Done ({captures.length})
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

export default function MultiCameraCaptureModal({
  visible,
  title = 'Capture Evidence Photos',
  maxCaptures,
  initialImages = [],
  onClose,
  onConfirm,
}: MultiCameraCaptureModalProps) {
  return (
    <Modal visible={visible} transparent={false} animationType="slide" onRequestClose={onClose}>
      {visible ? (
        <MultiCameraCaptureContent
          title={title}
          maxCaptures={maxCaptures}
          initialImages={initialImages}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      ) : null}
    </Modal>
  );
}
