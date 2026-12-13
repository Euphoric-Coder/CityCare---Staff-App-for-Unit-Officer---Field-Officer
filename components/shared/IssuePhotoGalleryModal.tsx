import React, { useEffect, useMemo, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import {
  Camera,
  Image as ImageIcon,
  Layers,
  Lock,
  MessageSquare,
  X,
} from 'lucide-react-native';
import { EVIDENCE_ADVISORY_STATUS_META, EvidenceAdvisoryStatus } from 'lib/checklistConfig';
import { getSpatialTheme } from 'lib/spatialTheme';
import FullScreenImagePreviewModal, {
  PreviewImageMeta,
} from 'components/FieldOfficer/FullScreenImagePreviewModal';

interface IssuePhotoGalleryModalProps {
  visible: boolean;
  issueId?: Id<'issues'>;
  userId?: Id<'users'>;
  onClose: () => void;
}

function formatShortSource(source?: string): string {
  switch (source) {
    case 'citizen':
      return 'Citizen';
    case 'camera':
      return 'Camera';
    case 'gallery':
      return 'Gallery';
    case 'existing_checklist':
      return 'Checklist';
    case 'existing_verification':
      return 'Verification';
    case 'rework_carry_forward':
      return 'Carry Forward';
    default:
      return 'Photo';
  }
}

export default function IssuePhotoGalleryModal({
  visible,
  issueId,
  userId,
  onClose,
}: IssuePhotoGalleryModalProps) {
  const isDark = useColorScheme() === 'dark';
  const theme = useMemo(() => getSpatialTheme(isDark), [isDark]);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [previewState, setPreviewState] = useState<{
    images: PreviewImageMeta[];
    initialIndex: number;
  } | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [scaleAnim] = useState(() => new Animated.Value(0.95));
  const [opacityAnim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (mounted) setReduceMotion(Boolean(v));
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (visible) {
      if (reduceMotion) {
        opacityAnim.setValue(1);
        scaleAnim.setValue(1);
      } else {
        opacityAnim.setValue(0);
        scaleAnim.setValue(0.95);
        Animated.parallel([
          Animated.timing(opacityAnim, { toValue: 1, duration: 220, useNativeDriver: true }),
          Animated.spring(scaleAnim, {
            toValue: 1,
            damping: 22,
            stiffness: 250,
            useNativeDriver: true,
          }),
        ]).start();
      }
    }
  }, [opacityAnim, reduceMotion, scaleAnim, visible]);

  const gallery = useQuery(
    api.workChecklists.getIssuePhotoGallery,
    visible && issueId && userId ? { userId, issueId } : 'skip'
  );

  const categories = gallery?.categories ?? [];
  const activeCatKey = categories.some((c: any) => c.key === selectedCategory)
    ? selectedCategory
    : 'all';

  const filteredPhotos = useMemo(() => {
    const all = gallery?.photos ?? [];
    if (activeCatKey === 'all') return all;
    return all.filter((p: any) => Array.isArray(p.categories) && p.categories.includes(activeCatKey));
  }, [activeCatKey, gallery?.photos]);

  const numColumns = width >= 720 ? 3 : 2;
  const horizontalPad = 14;
  const gap = 10;
  const cardWidth = Math.floor((width - horizontalPad * 2 - gap * (numColumns - 1)) / numColumns);

  const handleClose = () => {
    setPreviewState(null);
    if (reduceMotion) {
      onClose();
      return;
    }
    Animated.timing(opacityAnim, {
      toValue: 0,
      duration: 170,
      useNativeDriver: true,
    }).start(() => onClose());
  };

  const openPhotoAt = (index: number) => {
    const previewList: PreviewImageMeta[] = filteredPhotos
      .filter((p: any) => Boolean(p.imageUrl))
      .map((p: any) => ({
        uri: p.imageUrl as string,
        storageId: p.storageId,
        attachmentId: p.primaryAttachmentId ?? undefined,
        evidenceId: p.primaryEvidenceId ?? undefined,
        checklistId: p.primaryChecklistId ?? undefined,
        checklistItemId: p.primaryChecklistItemId ?? undefined,
        checklistItemTitle: p.primaryChecklistItemTitle ?? null,
        label: p.primaryChecklistItemTitle || formatShortSource(p.evidenceSource),
        evidenceSource: p.evidenceSource,
        evidenceType: p.evidenceType,
        uploadedAt: p.uploadedAt,
        visitPurpose: p.visitPurpose,
        caption: p.caption,
        isReusedReference: p.isReusedReference,
        workCycle: p.workCycle,
        advisoryStatus: p.latestAdvisoryStatus,
        commentCount: p.commentCount,
        unreadCommentCount: p.unreadCommentCount,
      }));
    const target = filteredPhotos[index];
    const mappedIdx = previewList.findIndex((p) => p.storageId === target?.storageId);
    if (mappedIdx >= 0) {
      setPreviewState({ images: previewList, initialIndex: mappedIdx });
    }
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={handleClose}>
      <Animated.View
        style={{
          flex: 1,
          backgroundColor: isDark ? '#040814' : '#F8FAFC',
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          opacity: opacityAnim,
          transform: [{ scale: scaleAnim }],
        }}>
        {/* Frosted Header */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 16,
            paddingVertical: 12,
            borderBottomWidth: 1,
            borderBottomColor: theme.borderHairline,
            backgroundColor: Platform.OS === 'ios' ? theme.surfaceTranslucent : theme.surfaceOpaque,
          }}>
          {Platform.OS === 'ios' && (
            <BlurView intensity={40} tint={isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
          )}
          <View style={{ flex: 1, paddingRight: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ImageIcon size={17} color={theme.accent} strokeWidth={2.2} />
              <Text
                style={{
                  fontSize: 17,
                  fontWeight: '800',
                  letterSpacing: -0.3,
                  color: theme.textPrimary,
                }}>
                Issue Photo Gallery
              </Text>
              {typeof gallery?.totalUniqueCount === 'number' && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 999,
                    backgroundColor: theme.accentSoftBg,
                  }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '700',
                      color: theme.accentBright,
                    }}>
                    {gallery.totalUniqueCount}
                  </Text>
                </View>
              )}
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 3 }}>
              {gallery ? (
                <Text
                  style={{ fontSize: 11.5, color: theme.textMuted, flexShrink: 1 }}
                  numberOfLines={1}>
                  #{gallery.issueCode} · {gallery.issueTitle}
                </Text>
              ) : null}
              {gallery && gallery.viewerRole === 'field_officer' && !gallery.hasActiveCheckIn && (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: 999,
                    backgroundColor: theme.surfaceMuted,
                    borderWidth: 1,
                    borderColor: theme.borderHairline,
                  }}>
                  <Lock size={10} color={theme.accent} />
                  <Text style={{ fontSize: 10, fontWeight: '700', color: theme.textSecondary }}>
                    Read-only
                  </Text>
                </View>
              )}
            </View>
          </View>

          <TouchableOpacity
            onPress={handleClose}
            accessibilityRole="button"
            accessibilityLabel="Close photo gallery"
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              backgroundColor: theme.surfaceMuted,
              borderWidth: 1,
              borderColor: theme.borderHairline,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <X size={18} color={theme.textSecondary} strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        {/* Compact Category Filter Strip */}
        {categories.length > 0 && (
          <View
            style={{
              borderBottomWidth: 1,
              borderBottomColor: theme.borderHairline,
              backgroundColor: theme.surfaceOpaque,
            }}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 9, gap: 7 }}>
              {categories.map((cat: any) => {
                const isActive = cat.key === activeCatKey;
                return (
                  <TouchableOpacity
                    key={cat.key}
                    onPress={() => setSelectedCategory(cat.key)}
                    activeOpacity={0.78}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 11,
                      paddingVertical: 6,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: isActive ? theme.accent : theme.borderHairline,
                      backgroundColor: isActive ? theme.accentSoftBg : theme.surfaceMuted,
                    }}>
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: isActive ? '700' : '500',
                        color: isActive ? theme.accentBright : theme.textSecondary,
                      }}>
                      {cat.label}
                    </Text>
                    <Text
                      style={{
                        fontSize: 10.5,
                        fontWeight: '700',
                        color: isActive ? theme.accentBright : theme.textMuted,
                      }}>
                      {cat.count}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* Photo-First Responsive Grid */}
        <ScrollView contentContainerStyle={{ padding: horizontalPad, paddingBottom: 32 }}>
          {gallery === undefined ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
              {[1, 2, 3, 4, 5, 6].map((skeleton) => (
                <View
                  key={skeleton}
                  style={{
                    width: cardWidth,
                    height: cardWidth * 1.05,
                    borderRadius: 18,
                    backgroundColor: theme.surfaceMuted,
                    borderWidth: 1,
                    borderColor: theme.borderHairline,
                  }}
                />
              ))}
            </View>
          ) : filteredPhotos.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 68, gap: 10 }}>
              <View
                style={{
                  width: 54,
                  height: 54,
                  borderRadius: 27,
                  backgroundColor: theme.surfaceMuted,
                  borderWidth: 1,
                  borderColor: theme.borderHairline,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Camera size={24} color={theme.textMuted} />
              </View>
              <Text style={{ fontSize: 15, fontWeight: '700', color: theme.textPrimary }}>
                No Photographs Available
              </Text>
              <Text
                style={{
                  fontSize: 12.5,
                  color: theme.textMuted,
                  textAlign: 'center',
                  maxWidth: 270,
                }}>
                Authorized citizen, inspection, checklist, and verification photos for this issue
                will appear here automatically.
              </Text>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
              {filteredPhotos.map((photo: any, index: number) => {
                const advKey = (photo.latestAdvisoryStatus ??
                  'not_reviewed') as EvidenceAdvisoryStatus;
                const advMeta = EVIDENCE_ADVISORY_STATUS_META[advKey];

                return (
                  <TouchableOpacity
                    key={photo.storageId}
                    activeOpacity={0.86}
                    onPress={() => openPhotoAt(index)}
                    style={{
                      width: cardWidth,
                      height: cardWidth * 1.08,
                      borderRadius: 18,
                      borderWidth: 1,
                      borderColor: theme.borderHairline,
                      backgroundColor: theme.surfaceOpaque,
                      overflow: 'hidden',
                    }}>
                    {photo.imageUrl ? (
                      <Image
                        source={{ uri: photo.imageUrl }}
                        style={StyleSheet.absoluteFill}
                        resizeMode="cover"
                      />
                    ) : (
                      <View
                        style={{
                          flex: 1,
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: theme.surfaceMuted,
                        }}>
                        <Camera size={22} color={theme.textMuted} />
                      </View>
                    )}

                    {/* Minimal Top Metadata Pill */}
                    <View
                      style={{
                        position: 'absolute',
                        top: 8,
                        left: 8,
                        right: 8,
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}>
                      <View
                        style={{
                          paddingHorizontal: 7,
                          paddingVertical: 3,
                          borderRadius: 999,
                          backgroundColor: 'rgba(2, 6, 23, 0.56)',
                        }}>
                        <Text style={{ color: '#F8FAFC', fontSize: 10, fontWeight: '700' }}>
                          {formatShortSource(photo.evidenceSource)} · C{photo.workCycle}
                        </Text>
                      </View>

                      {advKey !== 'not_reviewed' && advMeta && (
                        <View
                          style={{
                            width: 9,
                            height: 9,
                            borderRadius: 4.5,
                            backgroundColor: advMeta.color,
                            borderWidth: 1.5,
                            borderColor: '#FFFFFF',
                          }}
                        />
                      )}
                    </View>

                    {/* Subtle Bottom Scrim Caption + Comment Count */}
                    <LinearGradient
                      colors={['transparent', 'rgba(2, 6, 23, 0.78)']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 0, y: 1 }}
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        paddingHorizontal: 10,
                        paddingTop: 22,
                        paddingBottom: 9,
                        flexDirection: 'row',
                        alignItems: 'flex-end',
                        justifyContent: 'space-between',
                        gap: 6,
                      }}>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={{ color: '#F8FAFC', fontSize: 11.5, fontWeight: '700' }}
                          numberOfLines={1}>
                          {photo.primaryChecklistItemTitle ||
                            (photo.evidenceType === 'before'
                              ? 'Before Work'
                              : photo.evidenceType === 'after'
                              ? 'After Work'
                              : photo.evidenceType === 'citizen'
                              ? 'Citizen Report'
                              : 'Evidence')}
                        </Text>
                        <Text style={{ color: 'rgba(226,232,240,0.8)', fontSize: 9.5 }}>
                          {new Date(photo.uploadedAt).toLocaleDateString()}
                          {photo.checklistAssociations?.length > 1
                            ? ` · ${photo.checklistAssociations.length} tasks`
                            : ''}
                        </Text>
                      </View>

                      {(photo.commentCount ?? 0) > 0 && (
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 3,
                            paddingHorizontal: 6,
                            paddingVertical: 2.5,
                            borderRadius: 999,
                            backgroundColor: 'rgba(15, 23, 42, 0.75)',
                          }}>
                          <MessageSquare size={10} color="#6EE7B7" />
                          <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '700' }}>
                            {photo.commentCount}
                          </Text>
                          {(photo.unreadCommentCount ?? 0) > 0 && (
                            <View
                              style={{
                                width: 5,
                                height: 5,
                                borderRadius: 2.5,
                                backgroundColor: '#FBBF24',
                              }}
                            />
                          )}
                        </View>
                      )}
                      {photo.checklistAssociations?.length > 1 && !(photo.commentCount > 0) && (
                        <Layers size={12} color="rgba(255,255,255,0.85)" />
                      )}
                    </LinearGradient>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </ScrollView>

        <FullScreenImagePreviewModal
          visible={previewState !== null}
          images={previewState?.images}
          initialIndex={previewState?.initialIndex ?? 0}
          issueId={issueId}
          userId={userId}
          onClose={() => setPreviewState(null)}
        />
      </Animated.View>
    </Modal>
  );
}
