import React, { useEffect, useMemo, useState } from 'react';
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
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Edit3,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import {
  CHECKLIST_PHASES,
  ChecklistEvidenceRequirement,
  ChecklistPhase,
  IssueChecklistItemRecord,
  WORK_CHECKLIST_POLICY,
  doesItemHaveRequiredEvidence,
} from 'lib/checklistConfig';
import FullScreenImagePreviewModal, {
  PreviewImageMeta,
} from 'components/FieldOfficer/FullScreenImagePreviewModal';

interface WorkChecklistReviewCardProps {
  issueId: Id<'issues'>;
  userId?: Id<'users'>;
  issueStatus?: string;
  onApproved?: () => void;
  onOpenEvidenceReview?: () => void;
  onRegisterControls?: (controls: { expand: () => void }) => void;
}

const EVIDENCE_OPTIONS: Array<{ value: ChecklistEvidenceRequirement; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'before_photo', label: 'Before Photo' },
  { value: 'after_photo', label: 'After Photo' },
  { value: 'both', label: 'Before & After' },
  { value: 'note', label: 'Note Required' },
];

function getEvidenceLabel(req: ChecklistEvidenceRequirement): string {
  return EVIDENCE_OPTIONS.find((o) => o.value === req)?.label ?? 'None';
}

function getPhaseLabel(phase: ChecklistPhase): string {
  return CHECKLIST_PHASES.find((p) => p.value === phase)?.shortLabel ?? phase;
}

export default function WorkChecklistReviewCard({
  issueId,
  userId,
  issueStatus,
  onApproved,
  onOpenEvidenceReview,
  onRegisterControls,
}: WorkChecklistReviewCardProps) {
  const isDark = useColorScheme() === 'dark';
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    onRegisterControls?.({ expand: () => setExpanded(true) });
  }, [onRegisterControls]);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [isMutating, setIsMutating] = useState(false);

  // Add / Amend item modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPhase, setNewPhase] = useState<ChecklistPhase>('work_execution');
  const [newRequired, setNewRequired] = useState(true);
  const [newEvidence, setNewEvidence] = useState<ChecklistEvidenceRequirement>('after_photo');
  const [amendReason, setAmendReason] = useState('');

  // N/A review modal state
  const [naDecisionTarget, setNaDecisionTarget] = useState<IssueChecklistItemRecord | null>(null);
  const [naReviewNote, setNaReviewNote] = useState('');
  const [previewState, setPreviewState] = useState<{
    images: PreviewImageMeta[];
    initialIndex: number;
  } | null>(null);

  const data = useQuery(
    api.workChecklists.getIssueChecklist,
    userId ? { userId, issueId } : 'skip'
  );
  const itemEvidenceMap: Record<string, any[]> = data?.itemEvidence ?? {};

  const generateAiChecklist = useAction(api.workChecklistAi.generateIssueChecklistWithGemini);
  const createFromTemplate = useMutation(api.workChecklists.createChecklistFromTemplate);
  const updateDraft = useMutation(api.workChecklists.updateChecklistDraft);
  const approveChecklist = useMutation(api.workChecklists.approveIssueChecklist);
  const amendChecklist = useMutation(api.workChecklists.amendApprovedChecklist);

  const checklist = data?.checklist;
  const compliance = data?.compliance;
  const templateInfo = data?.templateInfo;
  const isTerminal = ['resolved', 'closed', 'withdrawn', 'rejected'].includes(
    String(issueStatus ?? '').toLowerCase()
  );

  const isDraft = checklist?.status === 'draft';
  const isApprovedOrActive =
    checklist &&
    ['approved', 'in_progress', 'submitted', 'verified'].includes(checklist.status);

  const pendingNaItems = useMemo(
    () =>
      (checklist?.items ?? []).filter(
        (i: IssueChecklistItemRecord) =>
          i.status === 'not_applicable' && i.notApplicableReviewStatus === 'pending'
      ),
    [checklist?.items]
  );

  const blockedItems = useMemo(
    () =>
      (checklist?.items ?? []).filter((i: IssueChecklistItemRecord) => i.status === 'blocked'),
    [checklist?.items]
  );

  const handleGenerateAi = async (forceRegenerate = false) => {
    if (!userId) return;
    setIsGeneratingAi(true);
    try {
      const res: any = await generateAiChecklist({
        userId,
        issueId,
        forceRegenerate,
      });
      if (res?.aiFallbackUsed && res?.aiFallbackReason) {
        Alert.alert('Baseline Template Applied', res.aiFallbackReason);
      }
    } catch (err: any) {
      Alert.alert(
        'Checklist Generation Failed',
        String(err?.data ?? err?.message ?? 'Could not generate checklist right now.').replace(
          /^ConvexError:\s*/i,
          ''
        )
      );
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const handleApplyTemplate = async () => {
    if (!userId) return;
    setIsMutating(true);
    try {
      await createFromTemplate({
        userId,
        issueId,
        includeCarryForwardFromPriorCycle: (data?.workCycle ?? 1) > 1,
      });
    } catch (err: any) {
      Alert.alert(
        'Error',
        String(err?.data ?? err?.message ?? 'Failed to apply template.').replace(
          /^ConvexError:\s*/i,
          ''
        )
      );
    } finally {
      setIsMutating(false);
    }
  };

  const handleToggleItemRequired = async (target: IssueChecklistItemRecord) => {
    if (!userId || !checklist || !isDraft) return;
    if (target.protected) {
      Alert.alert('Protected Item', 'System baseline safety requirements cannot be made optional.');
      return;
    }
    setIsMutating(true);
    try {
      const updated = (checklist.items ?? []).map((item: IssueChecklistItemRecord) => ({
        itemId: item.itemId,
        title: item.title,
        description: item.description,
        phase: item.phase,
        required: item.itemId === target.itemId ? !item.required : item.required,
        protected: item.protected,
        startWorkGate: item.startWorkGate,
        evidenceRequirement: item.evidenceRequirement,
        source: item.source,
        aiConfidence: item.aiConfidence,
        aiRationale: item.aiRationale,
        order: item.order,
      }));
      await updateDraft({ userId, checklistId: checklist._id, items: updated });
    } catch (err: any) {
      Alert.alert('Update Failed', String(err?.message ?? 'Could not update item.'));
    } finally {
      setIsMutating(false);
    }
  };

  const handleDeleteDraftItem = async (target: IssueChecklistItemRecord) => {
    if (!userId || !checklist || !isDraft) return;
    if (target.protected) {
      Alert.alert('Protected Item', 'System baseline safety tasks cannot be deleted.');
      return;
    }
    if ((checklist.items ?? []).length <= WORK_CHECKLIST_POLICY.MIN_ITEMS_PER_CHECKLIST) {
      Alert.alert(
        'Minimum Tasks',
        `A work checklist requires at least ${WORK_CHECKLIST_POLICY.MIN_ITEMS_PER_CHECKLIST} tasks.`
      );
      return;
    }
    setIsMutating(true);
    try {
      const filtered = (checklist.items ?? [])
        .filter((i: IssueChecklistItemRecord) => i.itemId !== target.itemId)
        .map((item: IssueChecklistItemRecord) => ({
          itemId: item.itemId,
          title: item.title,
          description: item.description,
          phase: item.phase,
          required: item.required,
          protected: item.protected,
          startWorkGate: item.startWorkGate,
          evidenceRequirement: item.evidenceRequirement,
          source: item.source,
          aiConfidence: item.aiConfidence,
          aiRationale: item.aiRationale,
          order: item.order,
        }));
      await updateDraft({ userId, checklistId: checklist._id, items: filtered });
    } catch (err: any) {
      Alert.alert('Remove Failed', String(err?.message ?? 'Could not remove task.'));
    } finally {
      setIsMutating(false);
    }
  };

  const handleSaveNewItem = async () => {
    if (!userId || !checklist) return;
    const cleanTitle = newTitle.trim();
    if (cleanTitle.length < WORK_CHECKLIST_POLICY.MIN_TITLE_LENGTH) {
      Alert.alert('Invalid Title', 'Enter a clear task title of at least 4 characters.');
      return;
    }

    setIsMutating(true);
    try {
      if (isDraft) {
        const existingItems = (checklist.items ?? []).map((item: IssueChecklistItemRecord) => ({
          itemId: item.itemId,
          title: item.title,
          description: item.description,
          phase: item.phase,
          required: item.required,
          protected: item.protected,
          startWorkGate: item.startWorkGate,
          evidenceRequirement: item.evidenceRequirement,
          source: item.source,
          aiConfidence: item.aiConfidence,
          aiRationale: item.aiRationale,
          order: item.order,
        }));
        existingItems.push({
          title: cleanTitle,
          description: newDesc.trim() || undefined,
          phase: newPhase,
          required: newRequired,
          protected: false,
          startWorkGate: false,
          evidenceRequirement: newEvidence,
          source: 'unit_officer_custom' as const,
        });
        await updateDraft({ userId, checklistId: checklist._id, items: existingItems });
      } else {
        if (amendReason.trim().length < WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH) {
          Alert.alert(
            'Reason Required',
            'Enter a reason (min 5 characters) for adding a task after checklist approval.'
          );
          setIsMutating(false);
          return;
        }
        await amendChecklist({
          userId,
          checklistId: checklist._id,
          reason: amendReason.trim(),
          addItems: [
            {
              title: cleanTitle,
              description: newDesc.trim() || undefined,
              phase: newPhase,
              required: newRequired,
              protected: false,
              startWorkGate: false,
              evidenceRequirement: newEvidence,
              source: 'unit_officer_custom',
            },
          ],
        });
      }
      setShowAddModal(false);
      setNewTitle('');
      setNewDesc('');
      setAmendReason('');
    } catch (err: any) {
      Alert.alert(
        'Save Failed',
        String(err?.data ?? err?.message ?? 'Failed to add task.').replace(/^ConvexError:\s*/i, '')
      );
    } finally {
      setIsMutating(false);
    }
  };

  const handleApproveChecklist = async () => {
    if (!userId || !checklist) return;
    setIsMutating(true);
    try {
      await approveChecklist({ userId, checklistId: checklist._id });
      Alert.alert(
        'Work Checklist Approved',
        'Checklist is now locked in and ready for Field Officer assignment.'
      );
      onApproved?.();
    } catch (err: any) {
      Alert.alert(
        'Approval Failed',
        String(err?.data ?? err?.message ?? 'Could not approve checklist.').replace(
          /^ConvexError:\s*/i,
          ''
        )
      );
    } finally {
      setIsMutating(false);
    }
  };

  const handleNaDecision = async (decision: 'approved' | 'rejected') => {
    if (!userId || !checklist || !naDecisionTarget) return;
    setIsMutating(true);
    try {
      await amendChecklist({
        userId,
        checklistId: checklist._id,
        reason:
          naReviewNote.trim().length >= 5
            ? naReviewNote.trim()
            : `Unit Officer ${decision} N/A request for "${naDecisionTarget.title}"`,
        markItemNotApplicableDecision: {
          itemId: naDecisionTarget.itemId,
          decision,
          reviewNote: naReviewNote.trim() || undefined,
        },
      });
      setNaDecisionTarget(null);
      setNaReviewNote('');
    } catch (err: any) {
      Alert.alert(
        'Review Failed',
        String(err?.data ?? err?.message ?? 'Could not record decision.').replace(
          /^ConvexError:\s*/i,
          ''
        )
      );
    } finally {
      setIsMutating(false);
    }
  };

  if (!userId || data === undefined) {
    return null;
  }

  const badgeTone = !checklist
    ? { bg: isDark ? 'rgba(245,158,11,0.16)' : '#FEF3C7', text: '#D97706', label: 'Not Created' }
    : isDraft
    ? { bg: isDark ? 'rgba(59,130,246,0.16)' : '#DBEAFE', text: '#2563EB', label: 'Draft · Approval Needed' }
    : checklist.status === 'verified'
    ? { bg: isDark ? 'rgba(16,185,129,0.18)' : '#D1FAE5', text: '#059669', label: 'Verified' }
    : {
        bg: isDark ? 'rgba(13,148,136,0.18)' : '#CCFBF1',
        text: '#0D9488',
        label: checklist.status === 'submitted' ? 'Submitted' : 'Approved',
      };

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
        activeOpacity={0.8}
        onPress={() => setExpanded((prev) => !prev)}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 16,
          paddingVertical: 14,
          backgroundColor: isDark ? '#131F33' : '#F8FAFC',
        }}>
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
            <ClipboardCheck size={18} color="#0D9488" strokeWidth={2.3} />
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: '800',
                  color: isDark ? '#F1F5F9' : '#0F172A',
                }}>
                Work Checklist
              </Text>
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  borderRadius: 999,
                  backgroundColor: badgeTone.bg,
                }}>
                <Text style={{ fontSize: 10, fontWeight: '800', color: badgeTone.text }}>
                  {badgeTone.label}
                </Text>
              </View>
            </View>
            <Text style={{ fontSize: 12, color: isDark ? '#94A3B8' : '#64748B', marginTop: 2 }}>
              {checklist
                ? `Cycle #${checklist.workCycle} · ${compliance?.mandatoryCompletedCount ?? 0}/${compliance?.mandatoryCount ?? 0} mandatory done`
                : `AI recommends, Unit Officer approves · Cycle #${data?.workCycle ?? 1}`}
            </Text>
          </View>
        </View>
        {expanded ? (
          <ChevronUp size={18} color={isDark ? '#94A3B8' : '#64748B'} />
        ) : (
          <ChevronDown size={18} color={isDark ? '#94A3B8' : '#64748B'} />
        )}
      </TouchableOpacity>

      {expanded && (
        <View style={{ padding: 14, gap: 12 }}>
          {/* Empty State */}
          {!checklist && !isTerminal && (
            <View
              style={{
                padding: 14,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: isDark ? '#1E293B' : '#E2E8F0',
                backgroundColor: isDark ? '#0B1324' : '#F8FAFC',
                gap: 10,
              }}>
              <Text style={{ fontSize: 13, fontWeight: '700', color: isDark ? '#E2E8F0' : '#1E293B' }}>
                Work Checklist Required Before Field Assignment
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 17, color: isDark ? '#94A3B8' : '#64748B' }}>
                Combine protected baseline tasks ({templateInfo?.templateName ?? 'Standard Baseline'}) with
                Gemini issue-specific recommendations, then approve to unlock Field Officer assignment.
              </Text>

              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <TouchableOpacity
                  disabled={isGeneratingAi || isMutating}
                  onPress={() => handleGenerateAi(false)}
                  style={{
                    flex: 1,
                    minWidth: 150,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    paddingVertical: 11,
                    paddingHorizontal: 12,
                    borderRadius: 12,
                    backgroundColor: '#0D9488',
                    opacity: isGeneratingAi ? 0.7 : 1,
                  }}>
                  {isGeneratingAi ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Sparkles size={15} color="#FFFFFF" />
                  )}
                  <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>
                    {isGeneratingAi ? 'Generating...' : 'Generate AI Checklist'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  disabled={isGeneratingAi || isMutating}
                  onPress={handleApplyTemplate}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    paddingVertical: 11,
                    paddingHorizontal: 12,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: isDark ? '#334155' : '#CBD5E1',
                    backgroundColor: isDark ? '#1E293B' : '#FFFFFF',
                  }}>
                  <ClipboardCheck size={15} color={isDark ? '#CBD5E1' : '#334155'} />
                  <Text
                    style={{
                      color: isDark ? '#E2E8F0' : '#334155',
                      fontSize: 12,
                      fontWeight: '700',
                    }}>
                    Use Standard Template
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Pending N/A & Blocker Alerts */}
          {pendingNaItems.length > 0 && (
            <View
              style={{
                padding: 12,
                borderRadius: 14,
                backgroundColor: isDark ? 'rgba(245,158,11,0.12)' : '#FFFBEB',
                borderWidth: 1,
                borderColor: 'rgba(245,158,11,0.35)',
                gap: 8,
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <ShieldAlert size={15} color="#D97706" />
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#D97706' }}>
                  {pendingNaItems.length} N/A Request(s) Awaiting UO Authorization
                </Text>
              </View>
              {pendingNaItems.map((item: IssueChecklistItemRecord) => (
                <View
                  key={item.itemId}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    paddingTop: 4,
                  }}>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '700',
                        color: isDark ? '#FDE68A' : '#92400E',
                      }}>
                      {item.title}
                    </Text>
                    <Text style={{ fontSize: 11, color: isDark ? '#FCD34D' : '#B45309' }}>
                      {item.notApplicableReason}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setNaDecisionTarget(item)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 9,
                      backgroundColor: '#D97706',
                    }}>
                    <Text style={{ color: '#FFF', fontSize: 11, fontWeight: '800' }}>Review</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}

          {blockedItems.length > 0 && (
            <View
              style={{
                padding: 12,
                borderRadius: 14,
                backgroundColor: isDark ? 'rgba(239,68,68,0.12)' : '#FEF2F2',
                borderWidth: 1,
                borderColor: 'rgba(239,68,68,0.3)',
                gap: 4,
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={15} color="#EF4444" />
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#EF4444' }}>
                  {blockedItems.length} Blocked Checklist Item(s)
                </Text>
              </View>
              {blockedItems.map((b: IssueChecklistItemRecord) => (
                <Text key={b.itemId} style={{ fontSize: 11, color: isDark ? '#FCA5A5' : '#991B1B' }}>
                  • {b.title}: {b.blockedReason || b.blockedReasonCode}
                </Text>
              ))}
            </View>
          )}

          {/* Checklist Items */}
          {checklist && (
            <View style={{ gap: 8 }}>
              {(checklist.items ?? []).map((item: IssueChecklistItemRecord, idx: number) => {
                const isDone = item.status === 'completed';
                const isNaApproved =
                  item.status === 'not_applicable' && item.notApplicableReviewStatus === 'approved';
                return (
                  <View
                    key={item.itemId}
                    style={{
                      padding: 12,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor:
                        item.status === 'blocked'
                          ? 'rgba(239,68,68,0.35)'
                          : isDone || isNaApproved
                          ? 'rgba(16,185,129,0.35)'
                          : isDark
                          ? '#1E293B'
                          : '#E2E8F0',
                      backgroundColor: isDark ? '#0B1324' : '#F8FAFC',
                      gap: 6,
                    }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: '700',
                            color: isDark ? '#F1F5F9' : '#0F172A',
                          }}>
                          {idx + 1}. {item.title}
                        </Text>
                        {item.description ? (
                          <Text
                            style={{
                              fontSize: 11,
                              color: isDark ? '#94A3B8' : '#64748B',
                              marginTop: 2,
                            }}>
                            {item.description}
                          </Text>
                        ) : null}
                      </View>
                      {isDraft && !item.protected && (
                        <TouchableOpacity
                          onPress={() => handleDeleteDraftItem(item)}
                          disabled={isMutating}
                          style={{ padding: 4 }}>
                          <Trash2 size={15} color="#EF4444" />
                        </TouchableOpacity>
                      )}
                      {item.protected && <Lock size={14} color="#0D9488" />}
                    </View>

                    {/* Tags row */}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <View
                        style={{
                          paddingHorizontal: 7,
                          paddingVertical: 2,
                          borderRadius: 8,
                          backgroundColor: isDark ? '#1E293B' : '#E2E8F0',
                        }}>
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: '700',
                            color: isDark ? '#CBD5E1' : '#334155',
                          }}>
                          {getPhaseLabel(item.phase)}
                        </Text>
                      </View>

                      <TouchableOpacity
                        disabled={!isDraft || item.protected || isMutating}
                        onPress={() => handleToggleItemRequired(item)}
                        style={{
                          paddingHorizontal: 7,
                          paddingVertical: 2,
                          borderRadius: 8,
                          backgroundColor: item.required
                            ? isDark
                              ? 'rgba(13,148,136,0.2)'
                              : '#CCFBF1'
                            : isDark
                            ? '#1E293B'
                            : '#F1F5F9',
                        }}>
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: '700',
                            color: item.required ? '#0D9488' : isDark ? '#94A3B8' : '#64748B',
                          }}>
                          {item.required ? 'Mandatory' : 'Optional'}
                        </Text>
                      </TouchableOpacity>

                      {item.source === 'ai_suggested' && (
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 3,
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: 8,
                            backgroundColor: isDark ? 'rgba(124,58,237,0.2)' : '#EDE9FE',
                          }}>
                          <Sparkles size={10} color="#7C3AED" />
                          <Text style={{ fontSize: 10, fontWeight: '700', color: '#7C3AED' }}>
                            AI Suggested
                          </Text>
                        </View>
                      )}

                      {item.evidenceRequirement !== 'none' && (
                        <View
                          style={{
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: 8,
                            backgroundColor: isDark ? 'rgba(59,130,246,0.16)' : '#DBEAFE',
                          }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: '#2563EB' }}>
                            {getEvidenceLabel(item.evidenceRequirement)}
                          </Text>
                        </View>
                      )}

                      {isApprovedOrActive && (
                        <View
                          style={{
                            marginLeft: 'auto',
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: 8,
                            backgroundColor:
                              isDone || isNaApproved
                                ? 'rgba(16,185,129,0.16)'
                                : item.status === 'blocked'
                                ? 'rgba(239,68,68,0.16)'
                                : isDark
                                ? '#1E293B'
                                : '#E2E8F0',
                          }}>
                          <Text
                            style={{
                              fontSize: 10,
                              fontWeight: '800',
                              color:
                                isDone || isNaApproved
                                  ? '#10B981'
                                  : item.status === 'blocked'
                                  ? '#EF4444'
                                  : isDark
                                  ? '#94A3B8'
                                  : '#64748B',
                            }}>
                            {isDone
                              ? 'Completed'
                              : isNaApproved
                              ? 'N/A Approved'
                              : item.status === 'not_applicable'
                              ? 'N/A Pending'
                              : item.status === 'blocked'
                              ? 'Blocked'
                              : 'Pending'}
                          </Text>
                        </View>
                      )}
                    </View>

                    {/* Checklist-Specific Evidence Thumbnails & Missing Evidence Indicator */}
                    {(() => {
                      const attachedList = itemEvidenceMap[item.itemId] ?? [];
                      const requiresPhoto =
                        item.evidenceRequirement === 'before_photo' ||
                        item.evidenceRequirement === 'after_photo' ||
                        item.evidenceRequirement === 'both';
                      const satisfied = doesItemHaveRequiredEvidence(item);
                      if (attachedList.length === 0 && !requiresPhoto) return null;
                      return (
                        <View style={{ marginTop: 4, gap: 6 }}>
                          {requiresPhoto && !satisfied && isApprovedOrActive && (
                            <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#D97706' }}>
                              Missing required checklist photographic evidence
                            </Text>
                          )}
                          {attachedList.length > 0 && (
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                              {attachedList.map((att: any) => (
                                <TouchableOpacity
                                  key={String(att._id)}
                                  activeOpacity={0.85}
                                  onPress={() => {
                                      const viewables: PreviewImageMeta[] = attachedList
                                        .filter((a: any) => Boolean(a.imageUrl))
                                        .map((a: any) => ({
                                          uri: a.imageUrl as string,
                                          storageId: String(a.storageId),
                                          attachmentId: String(a._id),
                                          checklistId: String(a.checklistId ?? checklist._id),
                                          checklistItemId: item.itemId,
                                          label: item.title,
                                          evidenceSource: a.evidenceSource,
                                          evidenceType: a.evidenceType,
                                          uploadedAt: a.uploadedAt,
                                          visitPurpose: a.visitPurpose,
                                          checklistItemTitle: item.title,
                                          caption: a.caption,
                                          isReusedReference: Boolean(a.isReusedReference),
                                          workCycle: a.workCycle,
                                          advisoryStatus: a.advisoryStatus,
                                          commentCount: a.commentCount ?? 0,
                                          unreadCommentCount: a.unreadCommentCount ?? 0,
                                        }));
                                    const idx = viewables.findIndex(
                                      (v) => v.storageId === String(att.storageId)
                                    );
                                    if (idx >= 0) {
                                      setPreviewState({ images: viewables, initialIndex: idx });
                                    }
                                  }}
                                  style={{
                                    width: 48,
                                    height: 48,
                                    borderRadius: 9,
                                    overflow: 'hidden',
                                    borderWidth: 1,
                                    borderColor: isDark ? '#334155' : '#CBD5E1',
                                  }}>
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
                                      }}>
                                      <Camera size={14} color="#64748B" />
                                    </View>
                                  )}
                                </TouchableOpacity>
                              ))}
                            </View>
                          )}
                        </View>
                      );
                    })()}
                  </View>
                );
              })}

                  {onOpenEvidenceReview && isApprovedOrActive && (
                    <TouchableOpacity
                      onPress={onOpenEvidenceReview}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderRadius: 11,
                        borderWidth: 1,
                        borderColor: 'rgba(16,185,129,0.4)',
                        backgroundColor: isDark ? 'rgba(16,185,129,0.14)' : '#ECFDF5',
                      }}>
                      <Camera size={14} color="#10B981" />
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '700',
                          color: isDark ? '#6EE7B7' : '#047857',
                        }}>
                        Evidence Review
                        {(data?.checklistEvidenceCommentSummary?.totalComments ?? 0) > 0
                          ? ` (${data?.checklistEvidenceCommentSummary?.totalComments})`
                          : ''}
                      </Text>
                    </TouchableOpacity>
                  )}

              {/* Footer Actions */}
              {!isTerminal && (
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                  {(isDraft || (isApprovedOrActive && checklist.status !== 'verified')) && (
                    <TouchableOpacity
                      disabled={isMutating}
                      onPress={() => setShowAddModal(true)}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderRadius: 11,
                        borderWidth: 1,
                        borderColor: isDark ? '#334155' : '#CBD5E1',
                        backgroundColor: isDark ? '#1E293B' : '#FFFFFF',
                      }}>
                      {isDraft ? (
                        <Plus size={14} color={isDark ? '#E2E8F0' : '#334155'} />
                      ) : (
                        <Edit3 size={14} color={isDark ? '#E2E8F0' : '#334155'} />
                      )}
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '700',
                          color: isDark ? '#E2E8F0' : '#334155',
                        }}>
                        {isDraft ? 'Add Task' : 'Amend (+ Task)'}
                      </Text>
                    </TouchableOpacity>
                  )}

                  {isDraft && (
                    <TouchableOpacity
                      disabled={isGeneratingAi || isMutating}
                      onPress={() => handleGenerateAi(true)}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderRadius: 11,
                        borderWidth: 1,
                        borderColor: 'rgba(124,58,237,0.35)',
                        backgroundColor: isDark ? 'rgba(124,58,237,0.12)' : '#F5F3FF',
                      }}>
                      {isGeneratingAi ? (
                        <ActivityIndicator size="small" color="#7C3AED" />
                      ) : (
                        <RefreshCw size={14} color="#7C3AED" />
                      )}
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#7C3AED' }}>
                        Regenerate AI
                      </Text>
                    </TouchableOpacity>
                  )}

                  {isDraft && (
                    <TouchableOpacity
                      disabled={isMutating || isGeneratingAi}
                      onPress={handleApproveChecklist}
                      style={{
                        flex: 1,
                        minWidth: 150,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        paddingHorizontal: 14,
                        paddingVertical: 11,
                        borderRadius: 11,
                        backgroundColor: '#10B981',
                      }}>
                      <ShieldCheck size={16} color="#FFFFFF" />
                      <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>
                        Approve Checklist
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>
          )}
        </View>
      )}

      {/* Add / Amend Task Modal */}
      <Modal
        visible={showAddModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowAddModal(false)}>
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
              maxHeight: '85%',
            }}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 14,
              }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: isDark ? '#F1F5F9' : '#0F172A' }}>
                {isDraft ? 'Add Checklist Task' : 'Controlled Post-Approval Amendment'}
              </Text>
              <TouchableOpacity onPress={() => setShowAddModal(false)}>
                <X size={20} color={isDark ? '#94A3B8' : '#64748B'} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ gap: 10 }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: isDark ? '#CBD5E1' : '#334155', marginBottom: 4 }}>
                Task Title *
              </Text>
              <TextInput
                value={newTitle}
                onChangeText={setNewTitle}
                placeholder="e.g., Compact gravel base & check drainage slope"
                placeholderTextColor="#94A3B8"
                style={{
                  borderWidth: 1,
                  borderColor: isDark ? '#334155' : '#CBD5E1',
                  borderRadius: 12,
                  padding: 12,
                  color: isDark ? '#F1F5F9' : '#0F172A',
                  marginBottom: 12,
                }}
              />

              <Text style={{ fontSize: 12, fontWeight: '700', color: isDark ? '#CBD5E1' : '#334155', marginBottom: 4 }}>
                Instructions / Note
              </Text>
              <TextInput
                value={newDesc}
                onChangeText={setNewDesc}
                placeholder="Optional operational standard..."
                placeholderTextColor="#94A3B8"
                multiline
                style={{
                  borderWidth: 1,
                  borderColor: isDark ? '#334155' : '#CBD5E1',
                  borderRadius: 12,
                  padding: 12,
                  color: isDark ? '#F1F5F9' : '#0F172A',
                  marginBottom: 12,
                }}
              />

              <Text style={{ fontSize: 12, fontWeight: '700', color: isDark ? '#CBD5E1' : '#334155', marginBottom: 6 }}>
                Phase
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                {CHECKLIST_PHASES.map((p) => (
                  <TouchableOpacity
                    key={p.value}
                    onPress={() => setNewPhase(p.value)}
                    style={{
                      flex: 1,
                      paddingVertical: 8,
                      borderRadius: 10,
                      alignItems: 'center',
                      backgroundColor:
                        newPhase === p.value ? '#0D9488' : isDark ? '#1E293B' : '#F1F5F9',
                    }}>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: newPhase === p.value ? '#FFF' : isDark ? '#CBD5E1' : '#334155',
                      }}>
                      {p.shortLabel}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={{ fontSize: 12, fontWeight: '700', color: isDark ? '#CBD5E1' : '#334155', marginBottom: 6 }}>
                Required Evidence
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                {EVIDENCE_OPTIONS.map((ev) => (
                  <TouchableOpacity
                    key={ev.value}
                    onPress={() => setNewEvidence(ev.value)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 10,
                      backgroundColor:
                        newEvidence === ev.value ? '#2563EB' : isDark ? '#1E293B' : '#F1F5F9',
                    }}>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: newEvidence === ev.value ? '#FFF' : isDark ? '#CBD5E1' : '#334155',
                      }}>
                      {ev.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TouchableOpacity
                onPress={() => setNewRequired((r) => !r)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingVertical: 8,
                  marginBottom: 12,
                }}>
                <CheckCircle2 size={18} color={newRequired ? '#10B981' : '#94A3B8'} />
                <Text style={{ fontSize: 13, fontWeight: '700', color: isDark ? '#E2E8F0' : '#1E293B' }}>
                  Mandatory Task {newRequired ? '(Required before completion)' : '(Optional)'}
                </Text>
              </TouchableOpacity>

              {!isDraft && (
                <>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: isDark ? '#CBD5E1' : '#334155',
                      marginBottom: 4,
                    }}>
                    Amendment Reason *
                  </Text>
                  <TextInput
                    value={amendReason}
                    onChangeText={setAmendReason}
                    placeholder="Why is this task being added post-approval?"
                    placeholderTextColor="#94A3B8"
                    style={{
                      borderWidth: 1,
                      borderColor: isDark ? '#334155' : '#CBD5E1',
                      borderRadius: 12,
                      padding: 12,
                      color: isDark ? '#F1F5F9' : '#0F172A',
                      marginBottom: 12,
                    }}
                  />
                </>
              )}

              <TouchableOpacity
                disabled={isMutating}
                onPress={handleSaveNewItem}
                style={{
                  backgroundColor: '#0D9488',
                  paddingVertical: 14,
                  borderRadius: 14,
                  alignItems: 'center',
                  marginTop: 4,
                }}>
                <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>
                  {isDraft ? 'Save Task to Draft' : 'Record Post-Approval Amendment'}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* N/A Authorization Modal */}
      <Modal
        visible={Boolean(naDecisionTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setNaDecisionTarget(null)}>
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.55)',
            justifyContent: 'center',
            padding: 20,
          }}>
          <View
            style={{
              backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
              borderRadius: 20,
              padding: 18,
              gap: 12,
            }}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: isDark ? '#F1F5F9' : '#0F172A' }}>
              Review N/A Request
            </Text>
            <Text style={{ fontSize: 13, fontWeight: '700', color: isDark ? '#CBD5E1' : '#334155' }}>
              {naDecisionTarget?.title}
            </Text>
            <Text style={{ fontSize: 12, color: isDark ? '#94A3B8' : '#64748B' }}>
              Field Officer Reason: {naDecisionTarget?.notApplicableReason}
            </Text>
            <TextInput
              value={naReviewNote}
              onChangeText={setNaReviewNote}
              placeholder="Optional Unit Officer review note..."
              placeholderTextColor="#94A3B8"
              style={{
                borderWidth: 1,
                borderColor: isDark ? '#334155' : '#CBD5E1',
                borderRadius: 12,
                padding: 10,
                color: isDark ? '#F1F5F9' : '#0F172A',
              }}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                disabled={isMutating}
                onPress={() => handleNaDecision('rejected')}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: 11,
                  backgroundColor: '#EF4444',
                  alignItems: 'center',
                }}>
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>
                  Reject (Must Complete)
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={isMutating}
                onPress={() => handleNaDecision('approved')}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: 11,
                  backgroundColor: '#10B981',
                  alignItems: 'center',
                }}>
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Approve N/A</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              onPress={() => setNaDecisionTarget(null)}
              style={{ alignItems: 'center', paddingVertical: 6 }}>
              <Text style={{ color: isDark ? '#94A3B8' : '#64748B', fontWeight: '600' }}>
                Cancel
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <FullScreenImagePreviewModal
        visible={Boolean(previewState)}
        images={previewState?.images ?? []}
        initialIndex={previewState?.initialIndex ?? 0}
        issueId={issueId}
        userId={userId}
        canEditCaption={false}
        canRemove={false}
        onClose={() => setPreviewState(null)}
      />
    </View>
  );
}
