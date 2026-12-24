import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native';
import { ArrowRightLeft, ChevronDown, ChevronUp, Clock, User, X } from 'lucide-react-native';
import { useMutation } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import SiteVisitExceptionBreakdown, {
  VerificationStatusPill,
} from 'components/SiteVisitExceptionBreakdown';
import {
  ExceptionPhaseReviewRecord,
  formatAccuracyLabel,
  formatVisitDate,
  formatVisitDistanceLabel,
  formatVisitDuration,
  formatVisitNumber,
  formatVisitTime,
  getVisitOutcomeLabel,
  getVisitPurposeLabel,
  resolveEffectiveVisitVerification,
  SITE_VISIT_POLICY,
} from 'lib/siteVisitConfig';

export interface SiteVisitPurposeChangeItem {
  previousPurpose: string;
  newPurpose: string;
  reason: string;
  changedAt: number;
  previousCustomPurpose?: string;
  newCustomPurpose?: string;
}

export interface SiteVisitExceptionReviewItem {
  decision: 'approved' | 'rejected';
  reviewedBy: string;
  reviewerName?: string | null;
  reviewerRole: string;
  reviewedAt: number;
  notes?: string;
  phase: 'check_in' | 'check_out';
}

export interface SiteVisitHistoryItem {
  _id: string;
  visitNumber?: number;
  officerName?: string;
  checkInTime: number;
  checkInAccuracy?: number;
  checkInDistance: number;
  checkOutTime?: number | null;
  checkOutAccuracy?: number | null;
  checkOutDistance?: number | null;
  duration?: number | null;
  initialVisitPurpose?: string | null;
  visitPurpose?: string | null;
  customPurpose?: string | null;
  checkInNotes?: string | null;
  visitOutcome?: string | null;
  checkOutNotes?: string | null;
  purposeHistory?: SiteVisitPurposeChangeItem[];
  isLegacyVisit?: boolean;
  workCycle?: number | null;
  status: 'active' | 'completed' | 'cancelled';
  verificationStatus: 'verified' | 'requires_review';
  locationVerificationLabel?: string;
  requiresExceptionReview?: boolean;
  exceptionReviewStatus?: 'pending' | 'approved' | 'rejected' | null;
  exceptionReviewerName?: string | null;
  exceptionReviewedAt?: number | null;
  exceptionReviewNotes?: string | null;
  checkInExceptionReview?: ExceptionPhaseReviewRecord | null;
  checkOutExceptionReview?: ExceptionPhaseReviewRecord | null;
  exceptionReviewHistory?: SiteVisitExceptionReviewItem[];
  exceptionReason?: string | null;
  cancellationReason?: string | null;
  isExceptionVisit?: boolean;
  isMockedCheckIn?: boolean;
  isMockedCheckOut?: boolean;
}

interface SiteVisitHistorySectionProps {
  visits: SiteVisitHistoryItem[] | undefined;
  title?: string;
  showOfficerName?: boolean;
  defaultExpanded?: boolean;
  isLoading?: boolean;
  compactEmbedded?: boolean;
  showStatsSummary?: boolean;
  canReviewExceptions?: boolean;
  reviewerUserId?: Id<'users'>;
  issueCode?: string;
  onRegisterControls?: (controls: { expand: () => void }) => void;
}

export default function SiteVisitHistorySection({
  visits,
  title = 'Site Visit History',
  showOfficerName = false,
  defaultExpanded = false,
  isLoading = false,
  compactEmbedded = false,
  showStatsSummary = false,
  canReviewExceptions = false,
  reviewerUserId,
  issueCode,
  onRegisterControls,
}: SiteVisitHistorySectionProps) {
  const isDark = useColorScheme() === 'dark';
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    onRegisterControls?.({ expand: () => setExpanded(true) });
  }, [onRegisterControls]);
  const [expandedPurposeHistories, setExpandedPurposeHistories] = useState<Record<string, boolean>>(
    {}
  );

  const reviewExceptionMutation = useMutation(api.fieldVisits.reviewVisitException);
  const [reviewModalTarget, setReviewModalTarget] = useState<{
    visit: SiteVisitHistoryItem;
    decision: 'approved' | 'rejected';
    targetEvent: 'check_in' | 'check_out';
  } | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);

  const togglePurposeHistory = (visitId: string) => {
    setExpandedPurposeHistories((prev) => ({
      ...prev,
      [visitId]: !prev[visitId],
    }));
  };

  const handleOpenReviewModal = (
    visit: SiteVisitHistoryItem,
    decision: 'approved' | 'rejected',
    targetEvent: 'check_in' | 'check_out'
  ) => {
    setReviewNotes('');
    setReviewModalTarget({ visit, decision, targetEvent });
  };

  const handleConfirmExceptionReview = async () => {
    if (!reviewModalTarget || !reviewerUserId || isSubmittingReview) return;
    const { visit, decision, targetEvent } = reviewModalTarget;
    const cleanNotes = reviewNotes.trim();
    const eventLabel = targetEvent === 'check_in' ? 'Check-In' : 'Check-Out';

    if (
      decision === 'rejected' &&
      cleanNotes.length < SITE_VISIT_POLICY.MIN_EXCEPTION_REJECTION_REASON_LENGTH
    ) {
      Alert.alert(
        'Rejection Reason Required',
        `Please enter at least ${SITE_VISIT_POLICY.MIN_EXCEPTION_REJECTION_REASON_LENGTH} characters explaining why this location exception is rejected.`
      );
      return;
    }

    setIsSubmittingReview(true);
    try {
      await reviewExceptionMutation({
        userId: reviewerUserId,
        visitId: visit._id as Id<'fieldVisits'>,
        decision,
        targetEvent,
        notes: cleanNotes || undefined,
      });
      setReviewModalTarget(null);
      setReviewNotes('');
      Alert.alert(
        decision === 'approved'
          ? `${eventLabel} Exception Approved`
          : `${eventLabel} Exception Rejected`,
        decision === 'approved'
          ? `The ${eventLabel.toLowerCase()} exception has been approved. Original GPS audit metrics remain preserved.`
          : `The Field Officer has been notified that the ${eventLabel.toLowerCase()} location exception was rejected.`
      );
    } catch (error: any) {
      const msg = String(error?.data ?? error?.message ?? 'Unable to save review decision.')
        .replace(/^ConvexError:\s*/i, '')
        .trim();
      Alert.alert('Review Failed', msg);
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const summary = useMemo(() => {
    const list = visits ?? [];
    const total = list.length;
    const completed = list.filter((v) => v.status === 'completed');
    const reviewCount = list.filter(
      (v) => v.status !== 'cancelled' && resolveEffectiveVisitVerification(v).hasPendingReview
    ).length;
    const activeCount = list.filter((v) => v.status === 'active').length;
    const cancelledCount = list.filter((v) => v.status === 'cancelled').length;
    const totalDurationMs = completed.reduce(
      (acc, v) => acc + (typeof v.duration === 'number' && v.duration > 0 ? v.duration : 0),
      0
    );

    return {
      total,
      completedCount: completed.length,
      reviewCount,
      activeCount,
      cancelledCount,
      totalDurationMs,
    };
  }, [visits]);

  const cardSurface = isDark ? '#0F172A' : '#FFFFFF';
  const cardBorder = isDark ? '#1E293B' : '#E2E8F0';
  const itemSurface = isDark ? '#1E293B' : '#F8FAFC';
  const primaryText = isDark ? '#F8FAFC' : '#0F172A';
  const secondaryText = isDark ? '#94A3B8' : '#475569';
  const mutedText = '#64748B';

  const containerStyle = compactEmbedded
    ? [
        styles.embeddedCard,
        {
          backgroundColor: cardSurface,
          borderColor: cardBorder,
        },
      ]
    : [
        styles.card,
        {
          backgroundColor: cardSurface,
          borderColor: cardBorder,
        },
      ];

  return (
    <View style={containerStyle}>
      <TouchableOpacity
        onPress={() => setExpanded((prev) => !prev)}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${summary.total} ${summary.total === 1 ? 'visit' : 'visits'}`}
        accessibilityState={{ expanded }}
        style={styles.headerTouchable}>
        <View style={styles.headerLeft}>
          <View
            style={[
              styles.iconBox,
              {
                backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                borderColor: cardBorder,
              },
            ]}>
            <Clock size={17} color={isDark ? '#2DD4BF' : '#0EA5A4'} strokeWidth={2.2} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: primaryText }]}>{title}</Text>
            <Text style={[styles.subtitle, { color: secondaryText }]}>
              {isLoading || visits === undefined
                ? 'Loading site visits...'
                : summary.total === 0
                  ? 'No site visits recorded yet'
                  : `${summary.total} ${summary.total === 1 ? 'visit' : 'visits'}${
                      summary.totalDurationMs > 0
                        ? ` · ${formatVisitDuration(summary.totalDurationMs)} total`
                        : ''
                    }${summary.reviewCount > 0 ? ` · ${summary.reviewCount} pending review` : ''}`}
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          {summary.total > 0 && (
            <View
              style={[
                styles.countPill,
                {
                  backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                  borderColor: cardBorder,
                },
              ]}>
              <Text style={[styles.countPillText, { color: primaryText }]}>{summary.total}</Text>
            </View>
          )}
          {expanded ? (
            <ChevronUp size={18} color={secondaryText} strokeWidth={2.2} />
          ) : (
            <ChevronDown size={18} color={secondaryText} strokeWidth={2.2} />
          )}
        </View>
      </TouchableOpacity>

      {expanded && (
        <View style={[styles.body, { borderTopColor: cardBorder }]}>
          {showStatsSummary && !isLoading && visits !== undefined && summary.total > 0 && (
            <View
              style={[styles.statsRow, { backgroundColor: itemSurface, borderColor: cardBorder }]}>
              <View style={styles.statCell}>
                <Text style={[styles.statNumber, { color: primaryText }]}>{summary.total}</Text>
                <Text style={[styles.statLabel, { color: mutedText }]}>Total</Text>
              </View>
              <View style={styles.statCell}>
                <Text style={[styles.statNumber, { color: isDark ? '#34D399' : '#059669' }]}>
                  {summary.completedCount}
                </Text>
                <Text style={[styles.statLabel, { color: mutedText }]}>Completed</Text>
              </View>
              <View style={styles.statCell}>
                <Text style={[styles.statNumber, { color: isDark ? '#2DD4BF' : '#0EA5A4' }]}>
                  {summary.activeCount}
                </Text>
                <Text style={[styles.statLabel, { color: mutedText }]}>Active</Text>
              </View>
              <View style={styles.statCell}>
                <Text style={[styles.statNumber, { color: secondaryText }]}>
                  {summary.cancelledCount}
                </Text>
                <Text style={[styles.statLabel, { color: mutedText }]}>Cancelled</Text>
              </View>
            </View>
          )}

          {isLoading || visits === undefined ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator size="small" color="#0EA5A4" />
              <Text style={[styles.emptyText, { color: secondaryText }]}>
                Loading site visit records...
              </Text>
            </View>
          ) : visits.length === 0 ? (
            <Text style={[styles.emptyText, { color: mutedText }]}>
              No field officer check-ins or check-outs have been logged for this issue yet.
            </Text>
          ) : (
            visits.map((visit, index) => {
              const visitNum = visit.visitNumber ?? index + 1;
              const isCancelled = visit.status === 'cancelled';
              const effective = resolveEffectiveVisitVerification(visit);
              const verificationLabel = effective.badgeLabel;

              const purposeLabel = getVisitPurposeLabel(visit.visitPurpose, visit.customPurpose);
              const purposeHistory = Array.isArray(visit.purposeHistory)
                ? visit.purposeHistory
                : [];
              const initialDiffers =
                Boolean(visit.initialVisitPurpose) &&
                Boolean(visit.visitPurpose) &&
                visit.initialVisitPurpose !== visit.visitPurpose;
              const isPurposeHistoryExpanded = Boolean(expandedPurposeHistories[visit._id]);

              return (
                <View
                  key={visit._id}
                  style={[
                    styles.visitItem,
                    {
                      backgroundColor: itemSurface,
                      borderColor: cardBorder,
                    },
                  ]}>
                  <View style={styles.visitTopRow}>
                    <View style={styles.visitTitleCol}>
                      <Text style={[styles.visitNumberText, { color: primaryText }]}>
                        {formatVisitNumber(visitNum)} — {purposeLabel}
                      </Text>
                      <Text style={[styles.visitDateText, { color: secondaryText }]}>
                        {formatVisitDate(visit.checkInTime)}
                        {typeof visit.workCycle === 'number' ? ` · Cycle #${visit.workCycle}` : ''}
                      </Text>
                    </View>

                    <VerificationStatusPill
                      label={verificationLabel}
                      isCancelled={isCancelled}
                      isDark={isDark}
                    />
                  </View>

                  {showOfficerName && visit.officerName ? (
                    <View style={styles.officerRow}>
                      <User size={13} color={secondaryText} strokeWidth={2.1} />
                      <Text style={[styles.officerNameText, { color: primaryText }]}>
                        {visit.officerName}
                      </Text>
                    </View>
                  ) : null}

                  <View style={styles.detailsList}>
                    {initialDiffers && (
                      <View style={styles.detailRow}>
                        <Text style={[styles.detailLabel, { color: mutedText }]}>
                          Initial Purpose
                        </Text>
                        <Text style={[styles.detailValue, { color: secondaryText }]}>
                          {getVisitPurposeLabel(visit.initialVisitPurpose)}
                        </Text>
                      </View>
                    )}

                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: mutedText }]}>Check-in</Text>
                      <Text style={[styles.detailValue, { color: primaryText }]}>
                        {formatVisitTime(visit.checkInTime)} (
                        {formatVisitDistanceLabel(visit.checkInDistance)}
                        {typeof visit.checkInAccuracy === 'number' && visit.checkInAccuracy >= 0
                          ? `, ${formatAccuracyLabel(visit.checkInAccuracy)}`
                          : ''}
                        )
                      </Text>
                    </View>

                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: mutedText }]}>Check-out</Text>
                      <Text style={[styles.detailValue, { color: primaryText }]}>
                        {visit.status === 'active'
                          ? 'Active session'
                          : isCancelled
                            ? 'Cancelled'
                            : visit.checkOutTime
                              ? `${formatVisitTime(visit.checkOutTime)} (${formatVisitDistanceLabel(
                                  visit.checkOutDistance
                                )})`
                              : '--:--'}
                      </Text>
                    </View>

                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: mutedText }]}>Duration</Text>
                      <Text style={[styles.detailValue, { color: primaryText }]}>
                        {visit.status === 'active'
                          ? 'In progress'
                          : isCancelled
                            ? 'Cancelled'
                            : formatVisitDuration(visit.duration)}
                      </Text>
                    </View>

                    {!isCancelled && visit.status !== 'active' && (
                      <View style={styles.detailRow}>
                        <Text style={[styles.detailLabel, { color: mutedText }]}>Outcome</Text>
                        <Text style={[styles.detailValue, { color: primaryText }]}>
                          {getVisitOutcomeLabel(visit.visitOutcome)}
                        </Text>
                      </View>
                    )}
                  </View>

                  {visit.checkInNotes ? (
                    <View
                      style={[
                        styles.noteBox,
                        {
                          backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                          borderColor: cardBorder,
                        },
                      ]}>
                      <Text style={[styles.noteText, { color: secondaryText }]}>
                        Check-In Note: {visit.checkInNotes}
                      </Text>
                    </View>
                  ) : null}

                  {visit.checkOutNotes ? (
                    <View
                      style={[
                        styles.noteBox,
                        {
                          backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                          borderColor: cardBorder,
                        },
                      ]}>
                      <Text style={[styles.noteText, { color: primaryText }]}>
                        Summary: {visit.checkOutNotes}
                      </Text>
                    </View>
                  ) : null}

                  {purposeHistory.length > 0 && (
                    <View
                      style={[
                        styles.purposeHistoryBox,
                        {
                          backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                          borderColor: cardBorder,
                        },
                      ]}>
                      <TouchableOpacity
                        onPress={() => togglePurposeHistory(visit._id)}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isPurposeHistoryExpanded }}
                        style={styles.purposeHistoryToggle}>
                        <View style={styles.purposeHistoryToggleLeft}>
                          <ArrowRightLeft
                            size={13}
                            color={isDark ? '#2DD4BF' : '#0EA5A4'}
                            strokeWidth={2.2}
                          />
                          <Text style={[styles.purposeHistoryTitle, { color: primaryText }]}>
                            Purpose History ({purposeHistory.length}{' '}
                            {purposeHistory.length === 1 ? 'change' : 'changes'})
                          </Text>
                        </View>
                        {isPurposeHistoryExpanded ? (
                          <ChevronUp size={15} color={secondaryText} />
                        ) : (
                          <ChevronDown size={15} color={secondaryText} />
                        )}
                      </TouchableOpacity>

                      {isPurposeHistoryExpanded && (
                        <View style={[styles.purposeHistoryList, { borderTopColor: cardBorder }]}>
                          {purposeHistory.map((entry, hIdx) => (
                            <View key={`${visit._id}-ph-${hIdx}`} style={styles.purposeHistoryRow}>
                              <Text style={[styles.purposeHistoryStep, { color: primaryText }]}>
                                {formatVisitTime(entry.changedAt)} — Changed from{' '}
                                {getVisitPurposeLabel(
                                  entry.previousPurpose,
                                  entry.previousCustomPurpose
                                )}{' '}
                                to {getVisitPurposeLabel(entry.newPurpose, entry.newCustomPurpose)}
                              </Text>
                              <Text style={[styles.purposeHistoryReason, { color: secondaryText }]}>
                                Reason: {entry.reason}
                              </Text>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  )}

                  <SiteVisitExceptionBreakdown
                    visit={visit}
                    canReviewExceptions={canReviewExceptions}
                    hasReviewer={Boolean(reviewerUserId)}
                    onPressReview={(decision, targetEvent) =>
                      handleOpenReviewModal(visit, decision, targetEvent)
                    }
                  />

                  {visit.cancellationReason ? (
                    <View
                      style={[
                        styles.noteBox,
                        {
                          backgroundColor: isDark ? '#0F172A' : '#F1F5F9',
                          borderColor: cardBorder,
                        },
                      ]}>
                      <Text style={[styles.noteText, { color: secondaryText }]}>
                        Cancellation: {visit.cancellationReason}
                      </Text>
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      )}

      {/* ── Unit Officer Exception Review Modal ── */}
      <Modal
        visible={reviewModalTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSubmittingReview) setReviewModalTarget(null);
        }}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}>
          <View
            style={[styles.modalCard, { backgroundColor: cardSurface, borderColor: cardBorder }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalTitle, { color: primaryText }]}>
                  {reviewModalTarget?.decision === 'approved' ? 'Approve ' : 'Reject '}
                  {reviewModalTarget?.targetEvent === 'check_out'
                    ? 'Check-Out Location Exception'
                    : 'Check-In Location Exception'}
                </Text>
                <Text style={[styles.modalSubtitle, { color: secondaryText }]}>
                  {issueCode ? `Issue #${issueCode} · ` : ''}
                  {reviewModalTarget?.visit.officerName || 'Field Officer'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setReviewModalTarget(null)}
                disabled={isSubmittingReview}
                accessibilityRole="button"
                accessibilityLabel="Close review modal"
                style={styles.closeModalBtn}>
                <X size={20} color={secondaryText} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={{ maxHeight: 360 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled">
              {reviewModalTarget &&
                (() => {
                  const eff = resolveEffectiveVisitVerification(reviewModalTarget.visit);
                  const eventReason =
                    reviewModalTarget.targetEvent === 'check_out'
                      ? eff.checkOutReason
                      : eff.checkInReason;
                  const eventDistance =
                    reviewModalTarget.targetEvent === 'check_out'
                      ? reviewModalTarget.visit.checkOutDistance
                      : reviewModalTarget.visit.checkInDistance;
                  return (
                    <View
                      style={[
                        styles.reviewDetailBox,
                        { backgroundColor: itemSurface, borderColor: cardBorder },
                      ]}>
                      <Text style={[styles.reviewDetailLine, { color: primaryText }]}>
                        Purpose:{' '}
                        {getVisitPurposeLabel(
                          reviewModalTarget.visit.visitPurpose,
                          reviewModalTarget.visit.customPurpose
                        )}
                      </Text>
                      <Text style={[styles.reviewDetailLine, { color: secondaryText }]}>
                        Event:{' '}
                        {reviewModalTarget.targetEvent === 'check_out'
                          ? 'Check-Out (Departure)'
                          : 'Check-In (Arrival)'}{' '}
                        · Distance: {formatVisitDistanceLabel(eventDistance)}
                      </Text>
                      {eventReason ? (
                        <Text style={[styles.reviewDetailLine, { color: primaryText }]}>
                          Reason: {eventReason}
                        </Text>
                      ) : null}
                      {reviewModalTarget.visit.checkOutNotes ? (
                        <Text style={[styles.reviewDetailLine, { color: secondaryText }]}>
                          Summary: {reviewModalTarget.visit.checkOutNotes}
                        </Text>
                      ) : null}
                    </View>
                  );
                })()}

              <Text style={[styles.reviewInputLabel, { color: primaryText }]}>
                {reviewModalTarget?.decision === 'rejected'
                  ? 'Rejection Reason * (min 5 chars)'
                  : 'Approval Notes (Optional)'}
              </Text>
              <TextInput
                value={reviewNotes}
                onChangeText={setReviewNotes}
                placeholder={
                  reviewModalTarget?.decision === 'rejected'
                    ? 'Explain why this location exception is rejected...'
                    : 'Optional verification remarks...'
                }
                placeholderTextColor={mutedText}
                multiline
                maxLength={SITE_VISIT_POLICY.MAX_EXCEPTION_REVIEW_NOTES_LENGTH}
                style={[
                  styles.reviewTextArea,
                  {
                    backgroundColor: itemSurface,
                    borderColor: cardBorder,
                    color: primaryText,
                  },
                ]}
              />
            </ScrollView>

            <View style={styles.modalActions}>
              <TouchableOpacity
                onPress={() => setReviewModalTarget(null)}
                disabled={isSubmittingReview}
                style={[
                  styles.modalCancelBtn,
                  { backgroundColor: itemSurface, borderColor: cardBorder },
                ]}>
                <Text style={[styles.modalCancelText, { color: secondaryText }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void handleConfirmExceptionReview()}
                disabled={isSubmittingReview}
                style={[
                  styles.modalSubmitBtn,
                  {
                    backgroundColor: isSubmittingReview
                      ? '#94A3B8'
                      : reviewModalTarget?.decision === 'approved'
                        ? '#0EA5A4'
                        : '#DC2626',
                  },
                ]}>
                <Text style={styles.modalSubmitText}>
                  {isSubmittingReview
                    ? 'Saving...'
                    : reviewModalTarget?.decision === 'approved'
                      ? 'Confirm Approval'
                      : 'Confirm Rejection'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginTop: 25,
    marginBottom: 16,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  embeddedCard: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  headerTouchable: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    minHeight: 56,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  countPill: {
    minWidth: 26,
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPillText: {
    fontSize: 12,
    fontWeight: '800',
  },
  body: {
    borderTopWidth: 1,
    padding: 14,
    gap: 10,
  },
  statsRow: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statNumber: {
    fontSize: 15,
    fontWeight: '800',
  },
  statLabel: {
    fontSize: 10,
    fontWeight: '700',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  emptyText: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 18,
  },
  visitItem: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  visitTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    rowGap: 6,
    columnGap: 10,
  },
  visitTitleCol: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 170,
  },
  visitNumberText: {
    fontSize: 14,
    fontWeight: '800',
  },
  visitDateText: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 1,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  officerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  officerNameText: {
    fontSize: 12,
    fontWeight: '700',
  },
  detailsList: {
    gap: 4,
    marginTop: 2,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  detailLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  detailValue: {
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'right',
    flexShrink: 1,
  },
  noteBox: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 4,
  },
  noteText: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
  },
  reviewMetaText: {
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 16,
  },
  reviewActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  reviewRejectBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
  },
  reviewRejectText: {
    fontSize: 12,
    fontWeight: '800',
  },
  reviewApproveBtn: {
    flex: 1.1,
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: '#0EA5A4',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
  },
  reviewApproveText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  purposeHistoryBox: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
  purposeHistoryToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  purposeHistoryToggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  purposeHistoryTitle: {
    fontSize: 11,
    fontWeight: '800',
  },
  purposeHistoryList: {
    borderTopWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  purposeHistoryRow: {
    gap: 2,
  },
  purposeHistoryStep: {
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 15,
  },
  purposeHistoryReason: {
    fontSize: 11,
    fontWeight: '500',
    lineHeight: 15,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.65)',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  modalCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  modalSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
  },
  closeModalBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewDetailBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 6,
    marginBottom: 14,
  },
  reviewDetailLine: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  reviewInputLabel: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 8,
  },
  reviewTextArea: {
    minHeight: 86,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  modalCancelBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    fontSize: 13,
    fontWeight: '700',
  },
  modalSubmitBtn: {
    flex: 1.4,
    minHeight: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  modalSubmitText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
