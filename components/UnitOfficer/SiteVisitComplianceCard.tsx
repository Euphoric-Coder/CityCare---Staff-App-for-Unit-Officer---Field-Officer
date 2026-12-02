import React from 'react';
import { StyleSheet, Text, useColorScheme, View } from 'react-native';
import { AlertCircle, Clock, Info, ShieldCheck } from 'lucide-react-native';
import {
  formatVisitDuration,
  formatVisitTime,
  getVisitOutcomeLabel,
  getVisitPurposeLabel,
} from 'lib/siteVisitConfig';

export interface SiteVisitComplianceSummaryPayload {
  issueId: string;
  workCycle: number;
  summary: {
    hasActiveVisit: boolean;
    activeVisitId?: string | null;
    activeVisitPurpose?: string | null;
    activeVisitCustomPurpose?: string | null;
    activeVisitIsException?: boolean;
    activeVisitExceptionReviewStatus?: string | null;
    activeVisitLocationLabel?: string | null;
    preliminaryVisitCount?: number;
    eligibleWorkVisitCount?: number;
    hasEligibleWorkVisit: boolean;
    hasEligibleWorkVisitRecorded?: boolean;
    hasEligibleWorkVisitCheckedOut?: boolean;
    hasCompletedWorkVisit: boolean;
    hasWorkCompletedOutcome: boolean;
    isLocationVerificationSatisfied?: boolean | null;
    hasPendingExceptionReview?: boolean;
    hasRejectedExceptionReview?: boolean;
    operationalStatus?:
      | 'compliant'
      | 'work_in_progress'
      | 'further_work_required'
      | 'awaiting_location_review'
      | 'exception_rejected'
      | 'active_visit_conflict'
      | 'work_not_started';
    operationalStatusLabel?: string;
    operationalStatusDescription?: string;
    qualifyingVisitPurpose?: string | null;
    qualifyingVisitCustomPurpose?: string | null;
    qualifyingVisitOutcome?: string | null;
    qualifyingCheckInTime?: number | null;
    qualifyingCheckOutTime?: number | null;
    latestVisitPurpose?: string | null;
    latestVisitCustomPurpose?: string | null;
    latestVisitOutcome?: string | null;
    latestVisitCheckInTime?: number | null;
    latestVisitCheckOutTime?: number | null;
    locationVerificationLabel: string;
    exceptionReviewStatus?: string | null;
    relevantVisitCount: number;
    completedCycleVisitCount: number;
    cycleWorkDurationMs?: number;
    totalCycleDurationMs: number;
  };
}

interface SiteVisitComplianceCardProps {
  compliance: SiteVisitComplianceSummaryPayload | null | undefined;
}

function StatusRow({
  label,
  tone,
  valueText,
  isDark,
}: {
  label: string;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
  valueText: string;
  isDark: boolean;
}) {
  const mutedText = '#64748B';
  const primaryText = isDark ? '#F8FAFC' : '#0F172A';

  const valueColor =
    tone === 'good'
      ? isDark
        ? '#34D399'
        : '#059669'
      : tone === 'bad'
        ? isDark
          ? '#F87171'
          : '#DC2626'
        : tone === 'warn'
          ? isDark
            ? '#FBBF24'
            : '#D97706'
          : primaryText;

  return (
    <View style={styles.row}>
      <Text style={[styles.rowLabel, { color: mutedText }]}>{label}</Text>
      <View style={styles.rowRight}>
        <Text style={[styles.rowValue, { color: valueColor }]}>{valueText}</Text>
      </View>
    </View>
  );
}

export default function SiteVisitComplianceCard({ compliance }: SiteVisitComplianceCardProps) {
  const isDark = useColorScheme() === 'dark';

  if (!compliance) return null;

  const { summary, workCycle } = compliance;
  const isCycleCompliant =
    summary.operationalStatus === 'compliant' ||
    (summary.hasEligibleWorkVisit &&
      summary.hasCompletedWorkVisit &&
      summary.hasWorkCompletedOutcome &&
      !summary.hasActiveVisit);

  const preliminaryCount = summary.preliminaryVisitCount ?? 0;
  const hasRecordedWorkVisit = summary.hasEligibleWorkVisitRecorded ?? summary.hasEligibleWorkVisit;
  const hasCheckedOutWorkVisit =
    summary.hasEligibleWorkVisitCheckedOut ?? summary.hasCompletedWorkVisit;
  const statusBadgeLabel =
    summary.operationalStatusLabel ??
    (isCycleCompliant
      ? 'Compliant'
      : summary.hasPendingExceptionReview
        ? 'Awaiting Location Review'
        : hasRecordedWorkVisit && summary.hasActiveVisit
          ? 'Work In Progress'
          : hasCheckedOutWorkVisit && !summary.hasWorkCompletedOutcome
            ? 'Further Work Required'
            : 'Work Not Started');

  const isRejectedStatus = summary.operationalStatus === 'exception_rejected';
  const isInfoWorkStatus = summary.operationalStatus === 'work_in_progress';

  const badgeBg = isCycleCompliant
    ? isDark
      ? '#064E3B'
      : '#DCFCE7'
    : isRejectedStatus
      ? isDark
        ? '#4C0519'
        : '#FFE4E6'
      : isInfoWorkStatus
        ? isDark
          ? '#164E63'
          : '#E0F2FE'
        : isDark
          ? '#451A03'
          : '#FEF3C7';

  const badgeFg = isCycleCompliant
    ? isDark
      ? '#6EE7B7'
      : '#047857'
    : isRejectedStatus
      ? isDark
        ? '#FDA4AF'
        : '#BE123C'
      : isInfoWorkStatus
        ? isDark
          ? '#67E8F9'
          : '#0369A1'
        : isDark
          ? '#FDE68A'
          : '#B45309';

  const cardSurface = isDark ? '#0F172A' : '#FFFFFF';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const cardBorder = isDark ? '#1E293B' : '#E2E8F0';
  const primaryText = isDark ? '#F8FAFC' : '#0F172A';
  const secondaryText = isDark ? '#94A3B8' : '#475569';

  const verificationLabel = summary.locationVerificationLabel;
  const verificationTone: 'good' | 'warn' | 'bad' | 'neutral' =
    verificationLabel === 'GPS Verified' ||
    verificationLabel === 'Approved Exception' ||
    verificationLabel === 'Check-In Exception Approved'
      ? 'good'
      : verificationLabel === 'Exception Rejected'
        ? 'bad'
        : verificationLabel === 'Not Recorded'
          ? 'neutral'
          : 'warn';

  const workCheckOutText = !hasRecordedWorkVisit
    ? 'Not Applicable'
    : summary.hasActiveVisit && !hasCheckedOutWorkVisit
      ? 'Pending'
      : hasCheckedOutWorkVisit
        ? 'Complete'
        : 'Pending';
  const workCheckOutTone: 'good' | 'warn' | 'bad' | 'neutral' = !hasRecordedWorkVisit
    ? 'neutral'
    : workCheckOutText === 'Complete'
      ? 'good'
      : 'warn';

  const workDurationMs = summary.cycleWorkDurationMs ?? 0;

  return (
    <View style={[styles.card, { backgroundColor: cardSurface, borderColor: cardBorder }]}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <View
            style={[
              styles.iconBox,
              {
                backgroundColor: isDark ? '#1E293B' : '#F0FDFA',
                borderColor: cardBorder,
              },
            ]}>
            <ShieldCheck
              size={17}
              color={isCycleCompliant ? '#10B981' : isRejectedStatus ? '#EF4444' : '#F59E0B'}
              strokeWidth={2.3}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: primaryText }]}>Site Visit Compliance</Text>
            <Text style={[styles.subtitle, { color: secondaryText }]}>
              Work Cycle #{workCycle} · {summary.completedCycleVisitCount} completed visit
              {summary.completedCycleVisitCount === 1 ? '' : 's'}
            </Text>
          </View>
        </View>

        <View style={[styles.badge, { backgroundColor: badgeBg }]}>
          <Text style={[styles.badgeText, { color: badgeFg }]}>{statusBadgeLabel}</Text>
        </View>
      </View>

      {summary.operationalStatusDescription ? (
        <View
          style={[
            styles.guidanceBox,
            {
              backgroundColor: isCycleCompliant ? (isDark ? '#064E3B' : '#ECFDF5') : subSurface,
              borderColor: isCycleCompliant ? (isDark ? '#059669' : '#A7F3D0') : cardBorder,
            },
          ]}>
          <Info
            size={14}
            color={isCycleCompliant ? (isDark ? '#6EE7B7' : '#059669') : secondaryText}
          />
          <Text
            style={[
              styles.guidanceText,
              { color: isCycleCompliant ? (isDark ? '#A7F3D0' : '#065F46') : primaryText },
            ]}>
            {summary.operationalStatusDescription}
          </Text>
        </View>
      ) : null}

      <View style={[styles.grid, { backgroundColor: subSurface, borderColor: cardBorder }]}>
        {preliminaryCount > 0 ? (
          <>
            <StatusRow
              label="Preliminary Visits"
              tone="good"
              valueText={`${preliminaryCount} completed`}
              isDark={isDark}
            />
            <View style={[styles.divider, { backgroundColor: cardBorder }]} />
          </>
        ) : null}

        <StatusRow
          label="Work Visit Recorded"
          tone={hasRecordedWorkVisit ? 'good' : 'warn'}
          valueText={
            hasRecordedWorkVisit
              ? summary.hasEligibleWorkVisit
                ? 'Complete'
                : 'Active / Review Pending'
              : 'Pending'
          }
          isDark={isDark}
        />
        <View style={[styles.divider, { backgroundColor: cardBorder }]} />

        <StatusRow
          label="Work Check-Out"
          tone={workCheckOutTone}
          valueText={workCheckOutText}
          isDark={isDark}
        />
        <View style={[styles.divider, { backgroundColor: cardBorder }]} />

        <StatusRow
          label="Work Completion Outcome"
          tone={
            summary.hasWorkCompletedOutcome ? 'good' : hasRecordedWorkVisit ? 'warn' : 'neutral'
          }
          valueText={summary.hasWorkCompletedOutcome ? 'Complete' : 'Pending'}
          isDark={isDark}
        />
        <View style={[styles.divider, { backgroundColor: cardBorder }]} />

        <StatusRow
          label="Location Verification"
          tone={verificationTone}
          valueText={verificationLabel}
          isDark={isDark}
        />
        <View style={[styles.divider, { backgroundColor: cardBorder }]} />

        <StatusRow
          label="Current Work Cycle"
          tone={summary.relevantVisitCount > 0 ? 'good' : 'neutral'}
          valueText={`Cycle #${workCycle}${summary.relevantVisitCount > 0 ? ' ✓' : ' —'}`}
          isDark={isDark}
        />

        {summary.qualifyingVisitPurpose ? (
          <>
            <View style={[styles.divider, { backgroundColor: cardBorder }]} />
            <StatusRow
              label="Work Visit Purpose"
              valueText={getVisitPurposeLabel(
                summary.qualifyingVisitPurpose,
                summary.qualifyingVisitCustomPurpose
              )}
              isDark={isDark}
            />
          </>
        ) : summary.latestVisitPurpose ? (
          <>
            <View style={[styles.divider, { backgroundColor: cardBorder }]} />
            <StatusRow
              label="Latest Visit"
              valueText={`${getVisitPurposeLabel(
                summary.latestVisitPurpose,
                summary.latestVisitCustomPurpose
              )}${
                summary.latestVisitOutcome
                  ? ` (${getVisitOutcomeLabel(summary.latestVisitOutcome)})`
                  : ''
              }`}
              isDark={isDark}
            />
          </>
        ) : null}

        {summary.qualifyingVisitOutcome ? (
          <>
            <View style={[styles.divider, { backgroundColor: cardBorder }]} />
            <StatusRow
              label="Work Visit Outcome"
              valueText={getVisitOutcomeLabel(summary.qualifyingVisitOutcome)}
              isDark={isDark}
            />
          </>
        ) : null}

        {summary.qualifyingCheckInTime ? (
          <>
            <View style={[styles.divider, { backgroundColor: cardBorder }]} />
            <StatusRow
              label="Work Check-In / Out"
              valueText={`${formatVisitTime(summary.qualifyingCheckInTime)} → ${
                summary.qualifyingCheckOutTime
                  ? formatVisitTime(summary.qualifyingCheckOutTime)
                  : 'Active'
              }`}
              isDark={isDark}
            />
          </>
        ) : null}

        {workDurationMs > 0 ? (
          <>
            <View style={[styles.divider, { backgroundColor: cardBorder }]} />
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: '#64748B' }]}>Repair Work Duration</Text>
              <View style={styles.rowRight}>
                <Clock size={13} color={isDark ? '#2DD4BF' : '#0EA5A4'} />
                <Text style={[styles.rowValue, { color: primaryText }]}>
                  {formatVisitDuration(workDurationMs)}
                </Text>
              </View>
            </View>
          </>
        ) : null}

        {summary.totalCycleDurationMs > 0 ? (
          <>
            <View style={[styles.divider, { backgroundColor: cardBorder }]} />
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: '#64748B' }]}>
                Total Site Visits Duration
              </Text>
              <View style={styles.rowRight}>
                <Clock size={13} color={isDark ? '#2DD4BF' : '#0EA5A4'} />
                <Text style={[styles.rowValue, { color: primaryText }]}>
                  {formatVisitDuration(summary.totalCycleDurationMs)}
                </Text>
              </View>
            </View>
          </>
        ) : null}
      </View>

      <View style={styles.disclaimerRow}>
        <AlertCircle size={13} color={secondaryText} />
        <Text style={[styles.disclaimerText, { color: secondaryText }]}>
          Compliance verifies logged presence only. Inspect Before/After photos and notes before
          approving.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    rowGap: 8,
    columnGap: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 170,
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
    fontSize: 11,
    fontWeight: '600',
    marginTop: 1,
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  guidanceBox: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  guidanceText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  grid: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    gap: 10,
  },
  rowLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  rowValue: {
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'right',
    flexShrink: 1,
  },
  divider: {
    height: 1,
  },
  disclaimerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  disclaimerText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '500',
    lineHeight: 15,
  },
});
