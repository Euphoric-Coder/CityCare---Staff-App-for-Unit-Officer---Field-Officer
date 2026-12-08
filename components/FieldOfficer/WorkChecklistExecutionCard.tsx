import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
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
} from 'lib/checklistConfig';

interface WorkChecklistExecutionCardProps {
  issueId: Id<'issues'>;
  userId?: Id<'users'>;
  issueStatus?: string;
  beforePhotoCount?: number;
  afterPhotoCount?: number;
  onOpenEvidenceUpload?: () => void;
  onRequireSiteVisit?: (reasonMessage: string) => void;
}

export default function WorkChecklistExecutionCard({
  issueId,
  userId,
  issueStatus,
  beforePhotoCount = 0,
  afterPhotoCount = 0,
  onOpenEvidenceUpload,
  onRequireSiteVisit,
}: WorkChecklistExecutionCardProps) {
  const isDark = useColorScheme() === 'dark';
  const [expanded, setExpanded] = useState(true);
  const [activePhase, setActivePhase] = useState<'all' | ChecklistPhase>('all');
  const [selectedItem, setSelectedItem] = useState<IssueChecklistItemRecord | null>(null);
  const [actionMode, setActionMode] = useState<'complete' | 'blocked' | 'na'>('complete');
  const [noteInput, setNoteInput] = useState('');
  const [reasonCode, setReasonCode] = useState('other');
  const [reasonText, setReasonText] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const data = useQuery(
    api.workChecklists.getIssueChecklist,
    userId ? { userId, issueId } : 'skip'
  );
  const updateItemProgress = useMutation(api.workChecklists.updateChecklistItemProgress);

  const checklist = data?.checklist;
  const compliance = data?.compliance;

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

  // Legacy pre-V2.3 issue with no checklist: keep card subtle and non-blocking
  if (!checklist && compliance?.legacyBypass) {
    return null;
  }

  const openItemSheet = (item: IssueChecklistItemRecord) => {
    if (isReadOnly) return;
    setSelectedItem(item);
    setActionMode('complete');
    setNoteInput(item.completionNotes ?? '');
    setReasonCode(CHECKLIST_BLOCKED_REASON_CODES[0].value);
    setReasonText('');
  };

  const handleSubmitAction = async () => {
    if (!userId || !checklist || !selectedItem) return;
    setIsSaving(true);
    try {
      if (actionMode === 'complete') {
        await updateItemProgress({
          userId,
          checklistId: checklist._id,
          itemId: selectedItem.itemId,
          status: 'completed',
          completionNotes: noteInput.trim() || undefined,
        });
      } else if (actionMode === 'blocked') {
        if (reasonText.trim().length < WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH) {
          Alert.alert(
            'Reason Required',
            `Enter at least ${WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH} characters explaining the blocker.`
          );
          setIsSaving(false);
          return;
        }
        await updateItemProgress({
          userId,
          checklistId: checklist._id,
          itemId: selectedItem.itemId,
          status: 'blocked',
          blockedReasonCode: reasonCode,
          blockedReason: reasonText.trim(),
        });
      } else {
        if (reasonText.trim().length < WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH) {
          Alert.alert(
            'Justification Required',
            `Enter at least ${WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH} characters explaining why this task is N/A.`
          );
          setIsSaving(false);
          return;
        }
        await updateItemProgress({
          userId,
          checklistId: checklist._id,
          itemId: selectedItem.itemId,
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
        if (onRequireSiteVisit) {
          onRequireSiteVisit(msg);
        } else {
          Alert.alert('Site Visit Required', msg);
        }
      } else if (
        msg.toLowerCase().includes('photo') &&
        onOpenEvidenceUpload
      ) {
        Alert.alert('Photo Evidence Needed', msg, [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Open Evidence Upload',
            onPress: () => {
              setSelectedItem(null);
              onOpenEvidenceUpload();
            },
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
            </View>
          </View>
          {expanded ? (
            <ChevronUp size={18} color={isDark ? '#94A3B8' : '#64748B'} />
          ) : (
            <ChevronDown size={18} color={isDark ? '#94A3B8' : '#64748B'} />
          )}
        </View>

        {checklist && checklist.status !== 'draft' && (
          <View style={{ gap: 4 }}>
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

          {checklist && (
            <>
              {/* Phase Filter Tabs */}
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

              {/* Task List */}
              <View style={{ gap: 8 }}>
                {filteredItems.map((item) => {
                  const isDone = item.status === 'completed';
                  const isNaApproved =
                    item.status === 'not_applicable' &&
                    item.notApplicableReviewStatus === 'approved';
                  const isBlocked = item.status === 'blocked';
                  const needsEvidence =
                    item.evidenceRequirement === 'before_photo' ||
                    item.evidenceRequirement === 'after_photo' ||
                    item.evidenceRequirement === 'both';

                  return (
                    <TouchableOpacity
                      key={item.itemId}
                      disabled={isReadOnly}
                      activeOpacity={0.78}
                      onPress={() => openItemSheet(item)}
                      style={{
                        padding: 12,
                        borderRadius: 14,
                        borderWidth: 1,
                        borderColor: isBlocked
                          ? 'rgba(239,68,68,0.35)'
                          : isDone || isNaApproved
                          ? 'rgba(16,185,129,0.35)'
                          : isDark
                          ? '#1E293B'
                          : '#E2E8F0',
                        backgroundColor: isDark ? '#0B1324' : '#F8FAFC',
                        flexDirection: 'row',
                        alignItems: 'flex-start',
                        gap: 10,
                      }}>
                      <View style={{ marginTop: 2 }}>
                        {isDone || isNaApproved ? (
                          <CheckCircle2 size={19} color="#10B981" />
                        ) : isBlocked ? (
                          <AlertTriangle size={19} color="#EF4444" />
                        ) : (
                          <Circle size={19} color={isDark ? '#64748B' : '#94A3B8'} />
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

                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                          {item.required && (
                            <Text style={{ fontSize: 10, fontWeight: '800', color: '#0D9488' }}>
                              MANDATORY
                            </Text>
                          )}
                          {item.startWorkGate && item.phase === 'pre_work' && (
                            <Text style={{ fontSize: 10, fontWeight: '800', color: '#D97706' }}>
                              · PRE-WORK GATE
                            </Text>
                          )}
                          {needsEvidence && (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                              <Camera size={11} color="#2563EB" />
                              <Text style={{ fontSize: 10, fontWeight: '700', color: '#2563EB' }}>
                                {item.evidenceRequirement === 'before_photo'
                                  ? `Before Photo (${beforePhotoCount})`
                                  : item.evidenceRequirement === 'after_photo'
                                  ? `After Photo (${afterPhotoCount})`
                                  : `Before & After Photos`}
                              </Text>
                            </View>
                          )}
                          {item.status === 'not_applicable' && (
                            <Text
                              style={{
                                fontSize: 10,
                                fontWeight: '700',
                                color: isNaApproved ? '#10B981' : '#D97706',
                              }}>
                              {isNaApproved ? 'N/A Approved' : 'N/A Pending UO'}
                            </Text>
                          )}
                        </View>
                      </View>
                      {item.protected && <Lock size={13} color="#64748B" />}
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Blocking summary hint if Work Completed checkout isn't unlocked yet */}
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
                      {compliance?.blockingReasons[0]} (Partial/incomplete site check-out remains available anytime.)
                    </Text>
                  </View>
                )}
            </>
          )}
        </View>
      )}

      {/* Field Officer Task Action Modal */}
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

            {/* Status mode pills */}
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
                  selectedItem.evidenceRequirement !== 'none' &&
                  selectedItem.evidenceRequirement !== 'note' &&
                  onOpenEvidenceUpload && (
                    <TouchableOpacity
                      onPress={() => {
                        setSelectedItem(null);
                        onOpenEvidenceUpload();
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
                        Upload / Verify Evidence Photo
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
    </View>
  );
}
