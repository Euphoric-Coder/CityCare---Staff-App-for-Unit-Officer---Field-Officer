import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, useColorScheme, View } from 'react-native';
import { CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react-native';
import {
  ExceptionPhaseReviewRecord,
  formatStructuredExceptionReason,
  formatVisitTime,
  resolveEffectiveVisitVerification,
  VisitVerificationInput,
} from 'lib/siteVisitConfig';

export function VerificationStatusPill({
  label,
  isCancelled = false,
  isDark,
}: {
  label: string;
  isCancelled?: boolean;
  isDark: boolean;
}) {
  const isGpsVerified = label === 'GPS Verified';
  const isApproved = label === 'Approved Exception' || label === 'Check-In Exception Approved';
  const isRejected = label === 'Exception Rejected';
  const isCancelledState = isCancelled || label === 'Cancelled';

  const bg = isCancelledState
    ? isDark
      ? '#334155'
      : '#E2E8F0'
    : isGpsVerified
      ? isDark
        ? '#064E3B'
        : '#DCFCE7'
      : isApproved
        ? isDark
          ? '#164E63'
          : '#E0F2FE'
        : isRejected
          ? isDark
            ? '#4C0519'
            : '#FFE4E6'
          : isDark
            ? '#451A03'
            : '#FEF3C7';

  const fg = isCancelledState
    ? isDark
      ? '#E2E8F0'
      : '#334155'
    : isGpsVerified
      ? isDark
        ? '#6EE7B7'
        : '#047857'
      : isApproved
        ? isDark
          ? '#67E8F9'
          : '#0369A1'
        : isRejected
          ? isDark
            ? '#FDA4AF'
            : '#BE123C'
          : isDark
            ? '#FDE68A'
            : '#B45309';

  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      {isCancelledState ? (
        <XCircle size={12} color={fg} strokeWidth={2.3} />
      ) : isGpsVerified ? (
        <ShieldCheck size={12} color={fg} strokeWidth={2.3} />
      ) : isApproved ? (
        <CheckCircle2 size={12} color={fg} strokeWidth={2.3} />
      ) : isRejected ? (
        <XCircle size={12} color={fg} strokeWidth={2.3} />
      ) : (
        <ShieldAlert size={12} color={fg} strokeWidth={2.3} />
      )}
      <Text style={[styles.badgeText, { color: fg }]}>
        {isCancelledState ? 'Cancelled' : label}
      </Text>
    </View>
  );
}

export interface SiteVisitExceptionVisitInput extends VisitVerificationInput {
  _id?: string;
  checkInTime?: number;
  checkOutTime?: number | null;
  exceptionReviewerName?: string | null;
  exceptionReviewedAt?: number | null;
  exceptionReviewNotes?: string | null;
}

interface SiteVisitExceptionBreakdownProps {
  visit: SiteVisitExceptionVisitInput;
  canReviewExceptions?: boolean;
  hasReviewer?: boolean;
  onPressReview?: (
    decision: 'approved' | 'rejected',
    targetEvent: 'check_in' | 'check_out'
  ) => void;
}

function getReviewerLabel(
  review?: ExceptionPhaseReviewRecord | null,
  fallbackName?: string | null
) {
  if (review?.reviewerName) return review.reviewerName;
  if (fallbackName) return fallbackName;
  if (review?.reviewerRole === 'unit_officer') return 'Unit Officer';
  if (review?.reviewerRole === 'city_admin') return 'City Admin';
  if (review?.reviewerRole === 'admin') return 'Administrator';
  return 'Unit Officer';
}

function ExceptionPhaseCard({
  phase,
  title,
  rawReason,
  status,
  review,
  fallbackReviewerName,
  fallbackReviewedAt,
  fallbackReviewNotes,
  isCancelled,
  isAmbiguousLegacy,
  canReview,
  onPressReview,
  isDark,
}: {
  phase: 'check_in' | 'check_out';
  title: string;
  rawReason: string | null;
  status: 'pending' | 'approved' | 'rejected' | null;
  review: ExceptionPhaseReviewRecord | null | undefined;
  fallbackReviewerName?: string | null;
  fallbackReviewedAt?: number | null;
  fallbackReviewNotes?: string | null;
  isCancelled: boolean;
  isAmbiguousLegacy: boolean;
  canReview: boolean;
  onPressReview?: (
    decision: 'approved' | 'rejected',
    targetEvent: 'check_in' | 'check_out'
  ) => void;
  isDark: boolean;
}) {
  const [expandedText, setExpandedText] = useState(false);

  const parsed = formatStructuredExceptionReason(rawReason);
  const explanation = parsed.explanation;
  const isLongExplanation = Boolean(
    explanation && (explanation.length > 110 || explanation.includes('\n'))
  );

  const isApproved = status === 'approved' && !isAmbiguousLegacy;
  const isRejected = status === 'rejected' && !isAmbiguousLegacy;
  const isPending = !isApproved && !isRejected;

  const primaryText = isDark ? '#F8FAFC' : '#0F172A';
  const secondaryText = isDark ? '#94A3B8' : '#475569';
  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const cardBorder = isRejected
    ? isDark
      ? '#9F1239'
      : '#FECDD3'
    : isPending
      ? isDark
        ? '#92400E'
        : '#FDE68A'
      : isDark
        ? '#1E293B'
        : '#E2E8F0';
  const explanationBg = isDark ? '#1E293B' : '#F8FAFC';

  const statusPillBg = isApproved
    ? isDark
      ? '#164E63'
      : '#E0F2FE'
    : isRejected
      ? isDark
        ? '#4C0519'
        : '#FFE4E6'
      : isDark
        ? '#451A03'
        : '#FEF3C7';
  const statusPillFg = isApproved
    ? isDark
      ? '#67E8F9'
      : '#0369A1'
    : isRejected
      ? isDark
        ? '#FDA4AF'
        : '#BE123C'
      : isDark
        ? '#FDE68A'
        : '#B45309';

  const statusLabel = isAmbiguousLegacy
    ? 'Legacy Review'
    : isApproved
      ? 'Approved'
      : isRejected
        ? 'Rejected'
        : 'Pending Review';

  const reviewerName = getReviewerLabel(review, fallbackReviewerName);
  const reviewedAt = review?.reviewedAt ?? fallbackReviewedAt ?? null;
  const reviewNotes = review?.reviewNotes ?? fallbackReviewNotes ?? null;

  return (
    <View style={[styles.phaseCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
      <View style={styles.phaseHeader}>
        <Text style={[styles.phaseTitle, { color: primaryText }]}>{title}</Text>
        <View style={[styles.miniStatusPill, { backgroundColor: statusPillBg }]}>
          <Text style={[styles.miniStatusText, { color: statusPillFg }]}>{statusLabel}</Text>
        </View>
      </View>

      <Text style={[styles.reasonLine, { color: primaryText }]}>
        Reason: <Text style={{ color: secondaryText, fontWeight: '600' }}>{parsed.category}</Text>
      </Text>

      {explanation ? (
        <View
          style={[
            styles.explanationBox,
            { backgroundColor: explanationBg, borderColor: isDark ? '#334155' : '#E2E8F0' },
          ]}>
          <Text style={[styles.explanationHeader, { color: secondaryText }]}>
            Officer&apos;s Explanation
          </Text>
          <Text
            style={[styles.explanationBody, { color: primaryText }]}
            numberOfLines={expandedText ? undefined : 3}>
            {explanation}
          </Text>
          {isLongExplanation && (
            <TouchableOpacity
              onPress={() => setExpandedText((prev) => !prev)}
              activeOpacity={0.75}
              style={styles.expandBtn}>
              <Text style={[styles.expandBtnText, { color: isDark ? '#2DD4BF' : '#0EA5A4' }]}>
                {expandedText ? 'Show less' : 'Show more'}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      ) : null}

      {(isApproved || isRejected) && (
        <View
          style={[
            styles.reviewSummaryBox,
            {
              backgroundColor: isApproved
                ? isDark
                  ? '#082F49'
                  : '#F0F9FF'
                : isDark
                  ? '#4C0519'
                  : '#FFF1F2',
              borderColor: isApproved
                ? isDark
                  ? '#0369A1'
                  : '#BAE6FD'
                : isDark
                  ? '#9F1239'
                  : '#FECDD3',
            },
          ]}>
          <Text style={[styles.reviewLine, { color: statusPillFg }]}>
            Review: {isApproved ? 'Approved' : 'Rejected'}
          </Text>
          <Text style={[styles.reviewDetailLine, { color: secondaryText }]}>
            Reviewed by: {reviewerName}
            {reviewedAt ? ` · Reviewed at: ${formatVisitTime(reviewedAt)}` : ''}
          </Text>
          {reviewNotes ? (
            <Text style={[styles.reviewDetailLine, { color: primaryText }]}>
              Notes: {reviewNotes}
            </Text>
          ) : null}
        </View>
      )}

      {isAmbiguousLegacy && (
        <Text style={[styles.legacyNote, { color: isDark ? '#FDE68A' : '#B45309' }]}>
          Legacy combined exception record: separate arrival and departure approval history is
          unavailable.
        </Text>
      )}

      {canReview && !isCancelled && isPending && onPressReview && (
        <View style={styles.reviewActionRow}>
          <TouchableOpacity
            onPress={() => onPressReview('rejected', phase)}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={`Reject ${title}`}
            style={[
              styles.reviewRejectBtn,
              {
                borderColor: isDark ? '#9F1239' : '#FECDD3',
                backgroundColor: isDark ? '#4C0519' : '#FFF1F2',
              },
            ]}>
            <XCircle size={14} color={isDark ? '#FDA4AF' : '#BE123C'} />
            <Text style={[styles.reviewRejectText, { color: isDark ? '#FDA4AF' : '#BE123C' }]}>
              Reject
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => onPressReview('approved', phase)}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={`Approve ${title}`}
            style={styles.reviewApproveBtn}>
            <CheckCircle2 size={14} color="#FFFFFF" />
            <Text style={styles.reviewApproveText}>
              Approve {phase === 'check_in' ? 'Check-In' : 'Check-Out'}
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

export default function SiteVisitExceptionBreakdown({
  visit,
  canReviewExceptions = false,
  hasReviewer = false,
  onPressReview,
}: SiteVisitExceptionBreakdownProps) {
  const isDark = useColorScheme() === 'dark';
  const effective = resolveEffectiveVisitVerification(visit);

  if (!effective.requiresExceptionReview) {
    return null;
  }

  const isCancelled = visit.status === 'cancelled';
  const allowReviewActions = canReviewExceptions && hasReviewer && !isCancelled;

  const canFallbackToSingleReview =
    !effective.hasCheckInException && !effective.hasCheckOutException;

  const showCheckIn = effective.hasCheckInException || canFallbackToSingleReview;
  const showCheckOut = effective.hasCheckOutException;

  // Use legacy top-level review fields only when unambiguously single-phase
  const singlePhase =
    showCheckIn && !showCheckOut ? 'check_in' : !showCheckIn && showCheckOut ? 'check_out' : null;

  return (
    <View style={styles.wrapper}>
      <Text style={[styles.sectionLabel, { color: isDark ? '#94A3B8' : '#64748B' }]}>
        Location Exceptions
      </Text>

      {showCheckIn && (
        <ExceptionPhaseCard
          phase="check_in"
          title="Check-In Exception"
          rawReason={effective.checkInReason}
          status={effective.checkInStatus}
          review={visit.checkInExceptionReview}
          fallbackReviewerName={singlePhase === 'check_in' ? visit.exceptionReviewerName : null}
          fallbackReviewedAt={singlePhase === 'check_in' ? visit.exceptionReviewedAt : null}
          fallbackReviewNotes={singlePhase === 'check_in' ? visit.exceptionReviewNotes : null}
          isCancelled={isCancelled}
          isAmbiguousLegacy={effective.hasAmbiguousLegacyReview}
          canReview={allowReviewActions}
          onPressReview={onPressReview}
          isDark={isDark}
        />
      )}

      {showCheckOut && (
        <ExceptionPhaseCard
          phase="check_out"
          title="Check-Out Exception"
          rawReason={effective.checkOutReason}
          status={effective.checkOutStatus}
          review={visit.checkOutExceptionReview}
          fallbackReviewerName={singlePhase === 'check_out' ? visit.exceptionReviewerName : null}
          fallbackReviewedAt={singlePhase === 'check_out' ? visit.exceptionReviewedAt : null}
          fallbackReviewNotes={singlePhase === 'check_out' ? visit.exceptionReviewNotes : null}
          isCancelled={isCancelled}
          isAmbiguousLegacy={effective.hasAmbiguousLegacyReview}
          canReview={allowReviewActions}
          onPressReview={onPressReview}
          isDark={isDark}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: 8,
    marginTop: 2,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  phaseCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 6,
  },
  phaseHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  phaseTitle: {
    fontSize: 12,
    fontWeight: '800',
    flexShrink: 1,
  },
  miniStatusPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    flexShrink: 0,
  },
  miniStatusText: {
    fontSize: 10,
    fontWeight: '800',
  },
  reasonLine: {
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 17,
  },
  explanationBox: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 3,
  },
  explanationHeader: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  explanationBody: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
  },
  expandBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 2,
  },
  expandBtnText: {
    fontSize: 11,
    fontWeight: '800',
  },
  reviewSummaryBox: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 2,
  },
  reviewLine: {
    fontSize: 11,
    fontWeight: '800',
  },
  reviewDetailLine: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
  },
  legacyNote: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 15,
  },
  reviewActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  reviewRejectBtn: {
    flex: 1,
    minWidth: 100,
    minHeight: 38,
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
    flex: 1.4,
    minWidth: 130,
    minHeight: 38,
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
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
});
