import React, { useEffect, useMemo, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  Animated,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { useMutation, useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import {
  Check,
  Edit3,
  MessageSquare,
  Reply,
  Send,
  X,
} from 'lucide-react-native';
import {
  EVIDENCE_ADVISORY_STATUS_META,
  EvidenceAdvisoryStatus,
  WORK_CHECKLIST_POLICY,
} from 'lib/checklistConfig';
import { getSpatialTheme } from 'lib/spatialTheme';

export interface EvidenceCommentTarget {
  storageId: string;
  imageUrl?: string | null;
  attachmentId?: string | null;
  checklistId?: string | null;
  checklistItemId?: string | null;
  checklistItemTitle?: string | null;
  workCycle?: number | null;
  label?: string | null;
}

interface EvidenceCommentsSheetProps {
  visible: boolean;
  issueId?: Id<'issues'>;
  userId?: Id<'users'>;
  target: EvidenceCommentTarget | null;
  onClose: () => void;
}

const ADVISORY_ORDER: EvidenceAdvisoryStatus[] = [
  'not_reviewed',
  'reviewed',
  'clarification_requested',
  'additional_evidence_requested',
];

function getInitials(name?: string): string {
  const parts = String(name || 'Officer')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'OF';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function EvidenceCommentsSheet({
  visible,
  issueId,
  userId,
  target,
  onClose,
}: EvidenceCommentsSheetProps) {
  const isDark = useColorScheme() === 'dark';
  const theme = useMemo(() => getSpatialTheme(isDark), [isDark]);
  const insets = useSafeAreaInsets();
  const [commentDraft, setCommentDraft] = useState('');
  const [selectedAdvisory, setSelectedAdvisory] = useState<EvidenceAdvisoryStatus | null>(null);
  const [replyTo, setReplyTo] = useState<{ id: string; authorName: string } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);

  const [slideY] = useState(() => new Animated.Value(360));
  const [backdropOpacity] = useState(() => new Animated.Value(0));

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
        slideY.setValue(0);
        backdropOpacity.setValue(1);
      } else {
        slideY.setValue(320);
        backdropOpacity.setValue(0);
        Animated.parallel([
          Animated.timing(backdropOpacity, {
            toValue: 1,
            duration: 210,
            useNativeDriver: true,
          }),
          Animated.spring(slideY, {
            toValue: 0,
            damping: 24,
            stiffness: 260,
            useNativeDriver: true,
          }),
        ]).start();
      }
    }
  }, [backdropOpacity, reduceMotion, slideY, visible]);

  const queryArgs =
    visible && issueId && userId && target?.storageId
      ? {
          userId,
          issueId,
          storageId: target.storageId,
          attachmentId: target.attachmentId
            ? (target.attachmentId as Id<'checklistEvidence'>)
            : undefined,
          checklistItemId: target.checklistItemId ?? undefined,
        }
      : 'skip';

  const commentData = useQuery(api.workChecklists.getEvidenceComments, queryArgs);
  const addCommentMut = useMutation(api.workChecklists.addEvidenceComment);
  const editCommentMut = useMutation(api.workChecklists.editEvidenceComment);
  const setAdvisoryMut = useMutation(api.workChecklists.updateEvidenceAdvisoryStatus);
  const markReadMut = useMutation(api.workChecklists.markEvidenceCommentsRead);

  // Mark unread UO comments read when opened by Field Officer (communication only, no check-in required)
  useEffect(() => {
    if (!visible || !issueId || !userId || !target?.storageId || !commentData) return;
    if (commentData.viewerRole !== 'field_officer') return;
    const hasUnread = (commentData.comments ?? []).some(
      (c: any) => c.authorRole !== 'field_officer' && !c.readByFieldOfficerAt
    );
    if (!hasUnread) return;
    markReadMut({
      userId,
      issueId,
      storageId: target.storageId,
      attachmentId: target.attachmentId
        ? (target.attachmentId as Id<'checklistEvidence'>)
        : undefined,
    }).catch(() => {});
  }, [commentData, issueId, markReadMut, target, userId, visible]);

  const handleAnimatedClose = () => {
    setEditingId(null);
    setReplyTo(null);
    setSelectedAdvisory(null);
    if (reduceMotion) {
      onClose();
      return;
    }
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }),
      Animated.timing(slideY, {
        toValue: 340,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start(() => onClose());
  };

  if (!visible || !target) return null;

  const currentAdvisory: EvidenceAdvisoryStatus =
    (commentData?.latestAdvisoryStatus as EvidenceAdvisoryStatus) ?? 'not_reviewed';
  const advisoryMeta = EVIDENCE_ADVISORY_STATUS_META[currentAdvisory];
  const canSetAdvisory = Boolean(commentData?.canSetAdvisoryStatus);
  const comments: any[] = commentData?.comments ?? [];

  const handleSend = async () => {
    if (!issueId || !userId || !target.storageId) return;
    const clean = commentDraft.trim();
    if (clean.length < WORK_CHECKLIST_POLICY.MIN_EVIDENCE_COMMENT_LENGTH) {
      Alert.alert(
        'Comment Too Short',
        `Please enter at least ${WORK_CHECKLIST_POLICY.MIN_EVIDENCE_COMMENT_LENGTH} characters.`
      );
      return;
    }

    setSubmitting(true);
    try {
      await addCommentMut({
        userId,
        issueId,
        storageId: target.storageId,
        commentText: clean,
        attachmentId: target.attachmentId
          ? (target.attachmentId as Id<'checklistEvidence'>)
          : undefined,
        checklistId: target.checklistId
          ? (target.checklistId as Id<'issueChecklists'>)
          : undefined,
        checklistItemId: target.checklistItemId ?? undefined,
        parentCommentId: replyTo ? (replyTo.id as Id<'evidenceComments'>) : undefined,
        advisoryStatus: canSetAdvisory && selectedAdvisory ? selectedAdvisory : undefined,
      });
      setCommentDraft('');
      setReplyTo(null);
      setSelectedAdvisory(null);
    } catch (err: any) {
      Alert.alert(
        'Unable to Post Comment',
        String(err?.data ?? err?.message ?? 'Failed to add photograph comment.').replace(
          /^ConvexError:\s*/i,
          ''
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAdvisorySelect = async (status: EvidenceAdvisoryStatus) => {
    if (!canSetAdvisory || !issueId || !userId || !target.storageId || updatingStatus) return;
    if (commentDraft.trim().length > 0) {
      setSelectedAdvisory((prev) => (prev === status ? null : status));
      return;
    }

    setUpdatingStatus(true);
    try {
      await setAdvisoryMut({
        userId,
        issueId,
        storageId: target.storageId,
        advisoryStatus: status,
        attachmentId: target.attachmentId
          ? (target.attachmentId as Id<'checklistEvidence'>)
          : undefined,
        checklistId: target.checklistId
          ? (target.checklistId as Id<'issueChecklists'>)
          : undefined,
        checklistItemId: target.checklistItemId ?? undefined,
      });
    } catch (err: any) {
      Alert.alert(
        'Advisory Update Failed',
        String(err?.data ?? err?.message ?? 'Failed to update review indicator.').replace(
          /^ConvexError:\s*/i,
          ''
        )
      );
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleSaveEdit = async (commentId: string) => {
    if (!userId) return;
    const clean = editDraft.trim();
    if (clean.length < WORK_CHECKLIST_POLICY.MIN_EVIDENCE_COMMENT_LENGTH) {
      Alert.alert(
        'Comment Too Short',
        `Comment must be at least ${WORK_CHECKLIST_POLICY.MIN_EVIDENCE_COMMENT_LENGTH} characters.`
      );
      return;
    }
    setSubmitting(true);
    try {
      await editCommentMut({
        userId,
        commentId: commentId as Id<'evidenceComments'>,
        commentText: clean,
      });
      setEditingId(null);
      setEditDraft('');
    } catch (err: any) {
      Alert.alert(
        'Edit Failed',
        String(err?.data ?? err?.message ?? 'Unable to edit comment.').replace(
          /^ConvexError:\s*/i,
          ''
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={handleAnimatedClose}>
      <KeyboardAvoidingView
        style={{ flex: 1, justifyContent: 'flex-end' }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Animated.View
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            opacity: backdropOpacity,
          }}>
          <BlurView
            intensity={Platform.OS === 'ios' ? 20 : 12}
            tint="dark"
            style={StyleSheet.absoluteFill}
          />
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: 'rgba(2, 6, 23, 0.56)',
            }}
          />
          <TouchableOpacity
            style={{ flex: 1 }}
            activeOpacity={1}
            onPress={handleAnimatedClose}
            accessibilityLabel="Close comments sheet"
          />
        </Animated.View>

        <Animated.View
          style={{
            maxHeight: '84%',
            backgroundColor:
              Platform.OS === 'ios' ? theme.surfaceTranslucent : theme.surfaceOpaque,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            borderTopWidth: 1,
            borderColor: theme.borderHairline,
            overflow: 'hidden',
            paddingBottom: Math.max(insets.bottom, 12),
            transform: [{ translateY: slideY }],
          }}>
          {Platform.OS === 'ios' && (
            <BlurView intensity={55} tint={isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
          )}

          {/* Drag indicator */}
          <View style={{ alignItems: 'center', paddingTop: 10, paddingBottom: 2 }}>
            <View
              style={{
                width: 36,
                height: 4,
                borderRadius: 2,
                backgroundColor: theme.borderHairline,
              }}
            />
          </View>

          {/* Minimal Photo Context Header */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 11,
              paddingHorizontal: 16,
              paddingVertical: 10,
              borderBottomWidth: 1,
              borderBottomColor: theme.borderHairline,
            }}>
            {target.imageUrl ? (
              <Image
                source={{ uri: target.imageUrl }}
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  backgroundColor: theme.surfaceMuted,
                }}
                resizeMode="cover"
              />
            ) : (
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  backgroundColor: theme.surfaceMuted,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <MessageSquare size={18} color={theme.accent} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text
                style={{ fontSize: 15, fontWeight: '800', color: theme.textPrimary }}
                numberOfLines={1}>
                Inspection Notes ({comments.length})
              </Text>
              <Text style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 1 }} numberOfLines={1}>
                {target.checklistItemTitle || target.label || 'Issue Evidence'}
                {typeof target.workCycle === 'number' ? ` · Cycle #${target.workCycle}` : ''}
              </Text>
            </View>
            <TouchableOpacity
              onPress={handleAnimatedClose}
              accessibilityRole="button"
              accessibilityLabel="Close comments"
              style={{
                width: 32,
                height: 32,
                borderRadius: 16,
                backgroundColor: theme.surfaceMuted,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <X size={16} color={theme.textSecondary} />
            </TouchableOpacity>
          </View>

          {/* Lightweight Advisory Indicator Strip */}
          <View
            style={{
              paddingHorizontal: 16,
              paddingVertical: 9,
              borderBottomWidth: 1,
              borderBottomColor: theme.borderHairline,
              gap: 7,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 11, fontWeight: '700', color: theme.textMuted }}>
                Advisory Review
              </Text>
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 2.5,
                  borderRadius: 999,
                  backgroundColor: isDark ? advisoryMeta.bgDark : advisoryMeta.bgLight,
                }}>
                <Text style={{ fontSize: 10.5, fontWeight: '700', color: advisoryMeta.color }}>
                  {advisoryMeta.label}
                </Text>
              </View>
            </View>

            {canSetAdvisory && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {ADVISORY_ORDER.map((statusKey) => {
                  const meta = EVIDENCE_ADVISORY_STATUS_META[statusKey];
                  const isActive =
                    selectedAdvisory === statusKey ||
                    (!selectedAdvisory && currentAdvisory === statusKey);
                  return (
                    <TouchableOpacity
                      key={statusKey}
                      disabled={updatingStatus}
                      onPress={() => handleQuickAdvisorySelect(statusKey)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: isActive ? meta.color : theme.borderHairline,
                        backgroundColor: isActive
                          ? isDark
                            ? meta.bgDark
                            : meta.bgLight
                          : theme.surfaceMuted,
                      }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: isActive ? '700' : '500',
                          color: isActive ? meta.color : theme.textSecondary,
                        }}>
                        {meta.shortLabel}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </View>

          {/* Comment Thread */}
          <ScrollView
            style={{ maxHeight: 300 }}
            contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 12, gap: 10 }}
            keyboardShouldPersistTaps="handled">
            {commentData === undefined ? (
              <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={{ marginTop: 8, fontSize: 12, color: theme.textMuted }}>
                  Loading inspection thread...
                </Text>
              </View>
            ) : comments.length === 0 ? (
              <View style={{ paddingVertical: 26, alignItems: 'center', gap: 6 }}>
                <MessageSquare size={24} color={theme.textMuted} />
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: theme.textPrimary }}>
                  No notes yet
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    color: theme.textMuted,
                    textAlign: 'center',
                    maxWidth: 260,
                  }}>
                  {canSetAdvisory
                    ? 'Leave targeted guidance or request clearer angles on this photograph.'
                    : 'View officer remarks or post a quick acknowledgment without checking in.'}
                </Text>
              </View>
            ) : (
              comments.map((c: any) => {
                const isOwn = Boolean(userId && String(c.authorUserId) === String(userId));
                const isUO = c.authorRole !== 'field_officer';
                const cAdv = c.advisoryStatus
                  ? EVIDENCE_ADVISORY_STATUS_META[c.advisoryStatus as EvidenceAdvisoryStatus]
                  : null;
                const isEditing = editingId === String(c._id);

                return (
                  <View
                    key={String(c._id)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'flex-start',
                      gap: 10,
                    }}>
                    {/* Compact Initials Avatar */}
                    <View
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 15,
                        backgroundColor: isUO ? theme.accentSoftBg : theme.blueSoftBg,
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginTop: 2,
                      }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '800',
                          color: isUO ? theme.accentBright : theme.blue,
                        }}>
                        {getInitials(c.authorName)}
                      </Text>
                    </View>

                    {/* Thread Bubble */}
                    <View
                      style={{
                        flex: 1,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderRadius: 16,
                        borderWidth: 1,
                        borderColor: theme.borderHairline,
                        backgroundColor: theme.surfaceMuted,
                        gap: 5,
                      }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                          <Text
                            style={{ fontSize: 12.5, fontWeight: '700', color: theme.textPrimary }}
                            numberOfLines={1}>
                            {c.authorName}
                          </Text>
                          <Text
                            style={{
                              fontSize: 10,
                              fontWeight: '700',
                              color: isUO ? theme.accentBright : theme.blue,
                            }}>
                            {isUO ? 'UO' : 'FO'}
                          </Text>
                        </View>
                        <Text style={{ fontSize: 10, color: theme.textMuted }}>
                          {new Date(c.createdAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {c.isEdited ? ' · Edited' : ''}
                        </Text>
                      </View>

                      {cAdv && (
                        <View
                          style={{
                            alignSelf: 'flex-start',
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: 999,
                            backgroundColor: isDark ? cAdv.bgDark : cAdv.bgLight,
                          }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: cAdv.color }}>
                            {cAdv.label}
                          </Text>
                        </View>
                      )}

                      {isEditing ? (
                        <View style={{ gap: 6, marginTop: 2 }}>
                          <TextInput
                            value={editDraft}
                            onChangeText={setEditDraft}
                            multiline
                            maxLength={WORK_CHECKLIST_POLICY.MAX_EVIDENCE_COMMENT_LENGTH}
                            style={{
                              borderWidth: 1,
                              borderColor: theme.accent,
                              borderRadius: 10,
                              padding: 8,
                              fontSize: 13,
                              color: theme.textPrimary,
                              backgroundColor: theme.surfaceOpaque,
                            }}
                          />
                          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                            <TouchableOpacity
                              onPress={() => {
                                setEditingId(null);
                                setEditDraft('');
                              }}
                              style={{ paddingHorizontal: 10, paddingVertical: 5 }}>
                              <Text style={{ fontSize: 12, color: theme.textMuted }}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              disabled={submitting}
                              onPress={() => handleSaveEdit(String(c._id))}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                                paddingHorizontal: 11,
                                paddingVertical: 5,
                                borderRadius: 999,
                                backgroundColor: theme.accent,
                              }}>
                              <Check size={12} color="#FFFFFF" />
                              <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>
                                Save
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : (
                        <Text style={{ fontSize: 13, lineHeight: 19, color: theme.textSecondary }}>
                          {c.commentText}
                        </Text>
                      )}

                      {!isEditing && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 1 }}>
                          <TouchableOpacity
                            onPress={() => setReplyTo({ id: String(c._id), authorName: c.authorName })}
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Reply size={11.5} color={theme.textMuted} />
                            <Text style={{ fontSize: 11, fontWeight: '600', color: theme.textMuted }}>
                              Reply
                            </Text>
                          </TouchableOpacity>
                          {isOwn && (
                            <TouchableOpacity
                              onPress={() => {
                                setEditingId(String(c._id));
                                setEditDraft(c.commentText);
                              }}
                              style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                              <Edit3 size={11.5} color={theme.accent} />
                              <Text style={{ fontSize: 11, fontWeight: '600', color: theme.accent }}>
                                Edit
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>

          {/* Frosted Keyboard-Aware Composer */}
          <View
            style={{
              paddingHorizontal: 16,
              paddingTop: 10,
              borderTopWidth: 1,
              borderTopColor: theme.borderHairline,
              gap: 6,
            }}>
            {replyTo && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 10,
                  backgroundColor: theme.accentSoftBg,
                }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: theme.accentBright }}>
                  Replying to {replyTo.authorName}
                </Text>
                <TouchableOpacity onPress={() => setReplyTo(null)}>
                  <X size={13} color={theme.textMuted} />
                </TouchableOpacity>
              </View>
            )}
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
              <TextInput
                value={commentDraft}
                onChangeText={setCommentDraft}
                placeholder={
                  canSetAdvisory
                    ? 'Add inspection comment...'
                    : 'Reply or acknowledge (no check-in needed)...'
                }
                placeholderTextColor={theme.textMuted}
                multiline
                maxLength={WORK_CHECKLIST_POLICY.MAX_EVIDENCE_COMMENT_LENGTH}
                style={{
                  flex: 1,
                  minHeight: 40,
                  maxHeight: 92,
                  borderRadius: 20,
                  borderWidth: 1,
                  borderColor: theme.borderHairline,
                  backgroundColor: theme.surfaceMuted,
                  color: theme.textPrimary,
                  paddingHorizontal: 14,
                  paddingVertical: 9,
                  fontSize: 13.5,
                }}
              />
              <TouchableOpacity
                disabled={submitting || commentDraft.trim().length === 0}
                onPress={handleSend}
                accessibilityRole="button"
                accessibilityLabel="Send comment"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor:
                    submitting || commentDraft.trim().length === 0
                      ? theme.surfaceMuted
                      : theme.accent,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Send
                    size={16}
                    color={commentDraft.trim().length === 0 ? theme.textMuted : '#FFFFFF'}
                  />
                )}
              </TouchableOpacity>
            </View>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
