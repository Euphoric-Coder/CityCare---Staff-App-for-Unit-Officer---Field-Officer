import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ClipboardCheck,
  MessageSquare,
  X,
} from 'lucide-react-native';
import { EVIDENCE_ADVISORY_STATUS_META, EvidenceAdvisoryStatus } from 'lib/checklistConfig';
import { getSpatialTheme } from 'lib/spatialTheme';
import FullScreenImagePreviewModal, {
  PreviewImageMeta,
} from 'components/FieldOfficer/FullScreenImagePreviewModal';
import EvidenceCommentsSheet, {
  EvidenceCommentTarget,
} from 'components/shared/EvidenceCommentsSheet';

type ChecklistEvidenceFilter =
  | 'all'
  | 'has_evidence'
  | 'missing_evidence'
  | 'commented'
  | 'needs_attention';

interface ChecklistEvidenceReviewModalProps {
  visible: boolean;
  issueId?: Id<'issues'>;
  userId?: Id<'users'>;
  onClose: () => void;
}

const FILTERS: { key: ChecklistEvidenceFilter; label: string }[] = [
  { key: 'all', label: 'All Items' },
  { key: 'has_evidence', label: 'With Photos' },
  { key: 'missing_evidence', label: 'Missing Photos' },
  { key: 'commented', label: 'Commented' },
  { key: 'needs_attention', label: 'Attention' },
];

export default function ChecklistEvidenceReviewModal({
  visible,
  issueId,
  userId,
  onClose,
}: ChecklistEvidenceReviewModalProps) {
  const isDark = useColorScheme() === 'dark';
  const theme = useMemo(() => getSpatialTheme(isDark), [isDark]);
  const insets = useSafeAreaInsets();
  const [filter, setFilter] = useState<ChecklistEvidenceFilter>('all');
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const [previewState, setPreviewState] = useState<{
    images: PreviewImageMeta[];
    initialIndex: number;
  } | null>(null);
  const [commentTarget, setCommentTarget] = useState<EvidenceCommentTarget | null>(null);

  const gallery = useQuery(
    api.workChecklists.getIssuePhotoGallery,
    visible && issueId && userId ? { userId, issueId } : 'skip'
  );

  const filteredItems = useMemo(() => {
    const items: any[] = gallery?.checklistReviewItems ?? [];
    switch (filter) {
      case 'has_evidence':
        return items.filter((i) => i.attachedCount > 0);
      case 'missing_evidence':
        return items.filter((i) => i.isMissingEvidence);
      case 'commented':
        return items.filter((i) => i.totalCommentCount > 0);
      case 'needs_attention':
        return items.filter((i) => i.hasAttentionPhoto || i.isMissingEvidence);
      default:
        return items;
    }
  }, [filter, gallery?.checklistReviewItems]);

  const toggleItem = (itemId: string) => {
    setCollapsedMap((prev) => ({ ...prev, [itemId]: !prev[itemId] }));
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: isDark ? '#040814' : '#F8FAFC',
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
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
              <ClipboardCheck size={17} color={theme.accent} strokeWidth={2.2} />
              <Text
                style={{
                  fontSize: 16.5,
                  fontWeight: '800',
                  letterSpacing: -0.3,
                  color: theme.textPrimary,
                }}>
                Checklist Evidence Review
              </Text>
            </View>
            {gallery && (
              <Text style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 2 }} numberOfLines={1}>
                #{gallery.issueCode} · Cycle #{gallery.currentWorkCycle} ·{' '}
                {gallery.totalComments ?? 0} comment{gallery.totalComments === 1 ? '' : 's'}
              </Text>
            )}
          </View>
          <TouchableOpacity
            onPress={onClose}
            accessibilityLabel="Close checklist evidence review"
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

        {/* Compact Filter Bar */}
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
            {FILTERS.map((f) => {
              const isActive = filter === f.key;
              return (
                <TouchableOpacity
                  key={f.key}
                  onPress={() => setFilter(f.key)}
                  activeOpacity={0.78}
                  style={{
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
                    {f.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* Task List */}
        <ScrollView contentContainerStyle={{ padding: 14, gap: 10, paddingBottom: 32 }}>
          {gallery === undefined ? (
            <View style={{ paddingVertical: 40, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={{ marginTop: 8, fontSize: 12.5, color: theme.textMuted }}>
                Loading checklist evidence...
              </Text>
            </View>
          ) : filteredItems.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 52, gap: 8 }}>
              <ClipboardCheck size={26} color={theme.textMuted} />
              <Text style={{ fontSize: 14, fontWeight: '700', color: theme.textPrimary }}>
                No matching checklist items
              </Text>
              <Text style={{ fontSize: 12, color: theme.textMuted }}>
                Adjust the filter or approve the work checklist first.
              </Text>
            </View>
          ) : (
            filteredItems.map((item: any) => {
              const isCompleted = item.status === 'completed' || item.status === 'not_applicable';
              const isAttention = Boolean(item.isMissingEvidence || item.hasAttentionPhoto);
              const isCollapsed = Boolean(collapsedMap[item.itemId]);

              return (
                <View
                  key={item.itemId}
                  style={{
                    borderRadius: 20,
                    borderWidth: 1,
                    borderColor: isAttention ? theme.warning : theme.borderHairline,
                    backgroundColor: theme.surfaceOpaque,
                    overflow: 'hidden',
                  }}>
                  {/* Compact Collapsible Task Header */}
                  <TouchableOpacity
                    activeOpacity={0.78}
                    onPress={() => toggleItem(item.itemId)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                    }}>
                    {isCompleted ? (
                      <CheckCircle2 size={18} color={theme.accent} strokeWidth={2.2} />
                    ) : isAttention ? (
                      <AlertTriangle size={18} color={theme.warning} strokeWidth={2.2} />
                    ) : (
                      <Circle size={18} color={theme.textMuted} strokeWidth={2} />
                    )}

                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        style={{
                          fontSize: 13.5,
                          fontWeight: '700',
                          color: theme.textPrimary,
                        }}
                        numberOfLines={2}>
                        {item.title}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={{ fontSize: 11, color: theme.textMuted }}>
                          {item.required ? 'Required' : 'Optional'} · {item.attachedCount}
                          {item.minRequiredCount > 0 ? `/${item.minRequiredCount}` : ''} photo
                          {item.attachedCount === 1 ? '' : 's'}
                        </Text>
                        {item.totalCommentCount > 0 && (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                            <MessageSquare size={10.5} color={theme.accent} />
                            <Text style={{ fontSize: 11, fontWeight: '700', color: theme.accent }}>
                              {item.totalCommentCount}
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>

                    <View
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 999,
                        backgroundColor: isCompleted
                          ? theme.accentSoftBg
                          : isAttention
                          ? theme.warningSoftBg
                          : theme.surfaceMuted,
                      }}>
                      <Text
                        style={{
                          fontSize: 10,
                          fontWeight: '700',
                          color: isCompleted
                            ? theme.accentBright
                            : isAttention
                            ? theme.warning
                            : theme.textSecondary,
                        }}>
                        {isAttention && item.isMissingEvidence
                          ? 'Missing'
                          : String(item.status || 'pending').replace(/_/g, ' ')}
                      </Text>
                    </View>

                    {isCollapsed ? (
                      <ChevronDown size={16} color={theme.textMuted} />
                    ) : (
                      <ChevronUp size={16} color={theme.textMuted} />
                    )}
                  </TouchableOpacity>

                  {/* Expanded Details + Thumbnails */}
                  {!isCollapsed && (
                    <View
                      style={{
                        paddingHorizontal: 14,
                        paddingBottom: 14,
                        paddingTop: 4,
                        borderTopWidth: 1,
                        borderTopColor: theme.borderHairline,
                        gap: 10,
                      }}>
                      {item.description ? (
                        <Text style={{ fontSize: 12, lineHeight: 17, color: theme.textMuted }}>
                          {item.description}
                        </Text>
                      ) : null}

                      {item.completionNotes ? (
                        <View
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 8,
                            borderRadius: 12,
                            backgroundColor: theme.surfaceMuted,
                          }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: theme.textMuted }}>
                            FIELD NOTES
                          </Text>
                          <Text style={{ fontSize: 12, color: theme.textSecondary, marginTop: 2 }}>
                            {item.completionNotes}
                          </Text>
                        </View>
                      ) : null}

                      {item.attachedPhotos?.length > 0 ? (
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={{ gap: 10 }}>
                          {item.attachedPhotos.map((att: any, idx: number) => {
                            const advKey = (att.advisoryStatus ??
                              'not_reviewed') as EvidenceAdvisoryStatus;
                            const advMeta = EVIDENCE_ADVISORY_STATUS_META[advKey];

                            return (
                              <View
                                key={att.attachmentId}
                                style={{
                                  width: 146,
                                  borderRadius: 14,
                                  borderWidth: 1,
                                  borderColor: theme.borderHairline,
                                  backgroundColor: theme.surfaceElevated,
                                  overflow: 'hidden',
                                }}>
                                <TouchableOpacity
                                  activeOpacity={0.86}
                                  onPress={() => {
                                    const viewables: PreviewImageMeta[] = item.attachedPhotos
                                      .filter((p: any) => Boolean(p.imageUrl))
                                      .map((p: any) => ({
                                        uri: p.imageUrl as string,
                                        storageId: p.storageId,
                                        attachmentId: p.attachmentId,
                                        checklistId: p.checklistId,
                                        checklistItemId: p.checklistItemId,
                                        checklistItemTitle: item.title,
                                        label: item.title,
                                        evidenceSource: p.evidenceSource,
                                        evidenceType: p.evidenceType,
                                        uploadedAt: p.uploadedAt,
                                        visitPurpose: p.visitPurpose,
                                        caption: p.caption,
                                        isReusedReference: p.isReusedReference,
                                        workCycle: p.workCycle,
                                        advisoryStatus: p.advisoryStatus,
                                        commentCount: p.commentCount,
                                        unreadCommentCount: p.unreadCommentCount,
                                      }));
                                    if (viewables[idx]) {
                                      setPreviewState({ images: viewables, initialIndex: idx });
                                    }
                                  }}
                                  style={{ width: '100%', height: 108 }}>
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
                                        backgroundColor: theme.surfaceMuted,
                                      }}>
                                      <Camera size={18} color={theme.textMuted} />
                                    </View>
                                  )}

                                  {advKey !== 'not_reviewed' && advMeta && (
                                    <View
                                      style={{
                                        position: 'absolute',
                                        top: 6,
                                        right: 6,
                                        paddingHorizontal: 6,
                                        paddingVertical: 2,
                                        borderRadius: 999,
                                        backgroundColor: 'rgba(2,6,23,0.72)',
                                      }}>
                                      <Text
                                        style={{
                                          fontSize: 9.5,
                                          fontWeight: '700',
                                          color: advMeta.color,
                                        }}>
                                        {advMeta.shortLabel}
                                      </Text>
                                    </View>
                                  )}
                                </TouchableOpacity>

                                <View style={{ padding: 8, gap: 6 }}>
                                  <Text
                                    style={{
                                      fontSize: 10.5,
                                      fontWeight: '600',
                                      color: theme.textSecondary,
                                    }}
                                    numberOfLines={1}>
                                    {att.evidenceSource === 'camera'
                                      ? 'Camera'
                                      : att.evidenceSource === 'gallery'
                                      ? 'Gallery'
                                      : 'Reused'}{' '}
                                    · C{att.workCycle}
                                  </Text>

                                  <TouchableOpacity
                                    onPress={() =>
                                      setCommentTarget({
                                        storageId: att.storageId,
                                        imageUrl: att.imageUrl,
                                        attachmentId: att.attachmentId,
                                        checklistId: att.checklistId,
                                        checklistItemId: att.checklistItemId,
                                        checklistItemTitle: item.title,
                                        workCycle: att.workCycle,
                                        label: item.title,
                                      })
                                    }
                                    style={{
                                      flexDirection: 'row',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      gap: 5,
                                      paddingVertical: 6,
                                      borderRadius: 9,
                                      backgroundColor: theme.accentSoftBg,
                                    }}>
                                    <MessageSquare size={12} color={theme.accent} />
                                    <Text
                                      style={{
                                        fontSize: 11,
                                        fontWeight: '700',
                                        color: theme.accentBright,
                                      }}>
                                      {att.commentCount > 0
                                        ? `Comments (${att.commentCount})`
                                        : 'Add Comment'}
                                    </Text>
                                  </TouchableOpacity>
                                </View>
                              </View>
                            );
                          })}
                        </ScrollView>
                      ) : (
                        <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                          No photographs attached to this task yet.
                        </Text>
                      )}
                    </View>
                  )}
                </View>
              );
            })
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

        <EvidenceCommentsSheet
          visible={commentTarget !== null}
          issueId={issueId}
          userId={userId}
          target={commentTarget}
          onClose={() => setCommentTarget(null)}
        />
      </View>
    </Modal>
  );
}
