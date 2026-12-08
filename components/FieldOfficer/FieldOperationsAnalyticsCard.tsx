import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { useQuery } from 'convex/react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  MapPin,
  ShieldCheck,
  Wrench,
} from 'lucide-react-native';
import { api } from '../../convex/_generated/api';
import { Id } from '../../convex/_generated/dataModel';
import { formatVisitDuration } from '../../lib/siteVisitConfig';

type PersonalPeriod = 'today' | '7d' | '30d' | '90d';

interface FieldOperationsAnalyticsCardProps {
  userId: Id<'users'> | null;
  enabled: boolean;
}

const PERIOD_OPTIONS: { key: PersonalPeriod; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7D' },
  { key: '30d', label: '30D' },
  { key: '90d', label: '90D' },
];

export const FieldOperationsAnalyticsCard = React.memo(function FieldOperationsAnalyticsCard({
  userId,
  enabled,
}: FieldOperationsAnalyticsCardProps) {
  const isDark = useColorScheme() === 'dark';
  const [period, setPeriod] = useState<PersonalPeriod>('30d');
  const [showDetails, setShowDetails] = useState(false);

  const tzOffset = useMemo(() => -new Date().getTimezoneOffset(), []);

  const data = useQuery(
    api.siteVisitAnalytics.getFieldOfficerVisitAnalytics,
    userId && enabled ? { userId, period, timezoneOffsetMinutes: tzOffset } : 'skip'
  );

  const checklistAnalytics = useQuery(
    api.siteVisitAnalytics.getChecklistAnalytics,
    userId && enabled ? { userId, period } : 'skip'
  );

  const weeklyMax = useMemo(() => {
    const items = data?.weeklyActivity ?? [];
    return Math.max(1, ...items.map((d: any) => Number(d?.visitsStarted || 0)));
  }, [data?.weeklyActivity]);

  if (!enabled || !userId) {
    return null;
  }

  const summary = data?.summary;
  const exceptionSummary = data?.exceptionSummary;
  const weeklyActivity = data?.weeklyActivity ?? [];
  const purposeItems = (data?.purposeDistribution?.items ?? []).filter(
    (item: any) => item.finalCount > 0 || item.durationMs > 0
  );

  const tileBg = isDark ? '#1E293B' : '#F8FAFC';
  const tileBorder = isDark ? '#334155' : '#E2E8F0';
  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const mutedText = isDark ? '#94A3B8' : '#64748B';
  const primaryText = isDark ? '#F8FAFC' : '#0F172A';

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: cardBg,
          borderColor: isDark ? '#1E293B' : '#E2E8F0',
        },
      ]}>
      {/* Header + Period Pills */}
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <View style={[styles.headerIconBox, { backgroundColor: isDark ? '#132A2E' : '#F0FDFA' }]}>
            <Compass size={16} color={isDark ? '#2DD4BF' : '#0EA5A4'} strokeWidth={2.5} />
          </View>
          <View style={{ flexShrink: 1 }}>
            <Text style={[styles.sectionTitle, { color: primaryText }]}>My Field Operations</Text>
            <Text style={[styles.sectionSub, { color: mutedText }]}>
              Personal site visit &amp; GPS activity
            </Text>
          </View>
        </View>

        <View style={styles.periodRow}>
          {PERIOD_OPTIONS.map((opt) => {
            const active = period === opt.key;
            return (
              <TouchableOpacity
                key={opt.key}
                onPress={() => setPeriod(opt.key)}
                activeOpacity={0.75}
                style={[
                  styles.periodPill,
                  {
                    backgroundColor: active ? '#0D9488' : isDark ? '#1E293B' : '#F1F5F9',
                    borderColor: active ? '#0D9488' : isDark ? '#334155' : '#E2E8F0',
                  },
                ]}>
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color: active ? '#FFFFFF' : mutedText,
                    backgroundColor: 'transparent',
                  }}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {data === undefined ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="small" color="#0D9488" />
          <Text style={[styles.loadingText, { color: mutedText }]}>
            Loading site visit metrics...
          </Text>
        </View>
      ) : (
        <>
          {/* Compact 2x2 Summary Metrics */}
          <View style={styles.gridRow}>
            <View style={[styles.metricTile, { backgroundColor: tileBg, borderColor: tileBorder }]}>
              <Text style={[styles.tileValue, { color: isDark ? '#2DD4BF' : '#0F766E' }]}>
                {summary?.visitsToday ?? 0}
              </Text>
              <Text style={[styles.tileLabel, { color: mutedText }]}>Visits Today</Text>
            </View>

            <View style={[styles.metricTile, { backgroundColor: tileBg, borderColor: tileBorder }]}>
              <Text style={[styles.tileValue, { color: isDark ? '#38BDF8' : '#0284C7' }]}>
                {summary?.totalVisits ?? 0}
              </Text>
              <Text style={[styles.tileLabel, { color: mutedText }]}>
                Period Visits ({summary?.completedVisits ?? 0} done)
              </Text>
            </View>
          </View>

          <View style={styles.gridRow}>
            <View style={[styles.metricTile, { backgroundColor: tileBg, borderColor: tileBorder }]}>
              <Text style={[styles.tileValue, { color: isDark ? '#A78BFA' : '#7C3AED' }]}>
                {summary?.distinctIssues ?? 0}
              </Text>
              <Text style={[styles.tileLabel, { color: mutedText }]}>
                Issues Attended ({summary?.activeVisits ?? 0} active)
              </Text>
            </View>

            <View style={[styles.metricTile, { backgroundColor: tileBg, borderColor: tileBorder }]}>
              <Text style={[styles.tileValue, { color: isDark ? '#34D399' : '#059669' }]}>
                {summary?.completedWorkVisits ?? 0}
              </Text>
              <Text style={[styles.tileLabel, { color: mutedText }]}>Completed Work Visits</Text>
            </View>
          </View>

          {/* Duration Comparison (Distinguishing Total Site Time vs Work-Purpose Time) */}
          <View style={[styles.durationCard, { backgroundColor: tileBg, borderColor: tileBorder }]}>
            <View style={styles.durationCol}>
              <View style={styles.inlineLabel}>
                <Clock size={12} color={isDark ? '#94A3B8' : '#64748B'} strokeWidth={2.5} />
                <Text style={[styles.durationLabel, { color: mutedText }]}>Total Site Time</Text>
              </View>
              <Text style={[styles.durationVal, { color: primaryText }]}>
                {formatVisitDuration(summary?.totalDurationMs ?? 0)}
              </Text>
              <Text style={[styles.durationHint, { color: mutedText }]}>All completed visits</Text>
            </View>

            <View style={[styles.dividerVertical, { backgroundColor: tileBorder }]} />

            <View style={styles.durationCol}>
              <View style={styles.inlineLabel}>
                <Wrench size={12} color={isDark ? '#2DD4BF' : '#0D9488'} strokeWidth={2.5} />
                <Text style={[styles.durationLabel, { color: isDark ? '#5EEAD4' : '#0F766E' }]}>
                  Work-Purpose Time
                </Text>
              </View>
              <Text style={[styles.durationVal, { color: isDark ? '#2DD4BF' : '#0D9488' }]}>
                {formatVisitDuration(summary?.workPurposeDurationMs ?? 0)}
              </Text>
              <Text style={[styles.durationHint, { color: mutedText }]}>
                Repair &amp; execution intervals
              </Text>
            </View>
          </View>

          {/* Verification Status Pills */}
          <View style={styles.badgesWrap}>
            <View
              style={[
                styles.statusPill,
                {
                  backgroundColor: isDark ? '#072C22' : '#ECFDF5',
                  borderColor: isDark ? '#065F46' : '#A7F3D0',
                },
              ]}>
              <ShieldCheck size={12} color={isDark ? '#34D399' : '#059669'} strokeWidth={2.5} />
              <Text style={[styles.pillText, { color: isDark ? '#6EE7B7' : '#047857' }]}>
                GPS Verified: {summary?.gpsVerifiedVisits ?? 0}
              </Text>
            </View>

            <View
              style={[
                styles.statusPill,
                {
                  backgroundColor: isDark ? '#122442' : '#EFF6FF',
                  borderColor: isDark ? '#1E40AF' : '#BFDBFE',
                },
              ]}>
              <MapPin size={12} color={isDark ? '#60A5FA' : '#2563EB'} strokeWidth={2.5} />
              <Text style={[styles.pillText, { color: isDark ? '#93C5FD' : '#1D4ED8' }]}>
                Approved Exceptions: {summary?.approvedExceptionVisits ?? 0}
              </Text>
            </View>

            {checklistAnalytics && (
              <View
                style={[
                  styles.statusPill,
                  {
                    backgroundColor: isDark ? '#132A2E' : '#F0FDFA',
                    borderColor: isDark ? '#0F766E' : '#99F6E4',
                  },
                ]}>
                <ShieldCheck size={12} color={isDark ? '#2DD4BF' : '#0D9488'} strokeWidth={2.5} />
                <Text style={[styles.pillText, { color: isDark ? '#5EEAD4' : '#0F766E' }]}>
                  Checklist QA:{' '}
                  {checklistAnalytics.summary.mandatoryCompletionRate !== null
                    ? `${checklistAnalytics.summary.mandatoryCompletionRate}%`
                    : `${checklistAnalytics.summary.totalChecklists} active`}
                </Text>
              </View>
            )}

            <View
              style={[
                styles.statusPill,
                {
                  backgroundColor: isDark ? '#2E1E08' : '#FFFBEB',
                  borderColor: isDark ? '#78350F' : '#FDE68A',
                },
              ]}>
              <Text style={[styles.pillText, { color: isDark ? '#FCD34D' : '#B45309' }]}>
                Pending Review: {exceptionSummary?.pendingReviewsTotal ?? 0}
              </Text>
            </View>
          </View>

          {/* Compact Weekly Activity Trend */}
          <View style={[styles.weeklyBox, { backgroundColor: tileBg, borderColor: tileBorder }]}>
            <View style={styles.weeklyHeader}>
              <View style={styles.inlineLabel}>
                <Calendar size={12} color="#F59E0B" strokeWidth={2.5} />
                <Text style={[styles.weeklyTitle, { color: primaryText }]}>
                  7-Day Visit Activity
                </Text>
              </View>
              <Text style={[styles.weeklyMeta, { color: mutedText }]}>Visits Started</Text>
            </View>

            <View style={styles.barsRow}>
              {weeklyActivity.map((day: any, idx: number) => {
                const count = Number(day?.visitsStarted ?? 0);
                const pct = count > 0 ? Math.max(18, Math.round((count / weeklyMax) * 100)) : 8;
                const isLast = idx === weeklyActivity.length - 1;
                return (
                  <View key={day.date || idx} style={styles.barCol}>
                    <Text style={[styles.barCount, { color: count > 0 ? primaryText : mutedText }]}>
                      {count}
                    </Text>
                    <View
                      style={[
                        styles.barTrack,
                        { backgroundColor: isDark ? '#0F172A' : '#E2E8F0' },
                      ]}>
                      <View
                        style={[
                          styles.barFill,
                          {
                            height: `${pct}%`,
                            backgroundColor:
                              count === 0
                                ? isDark
                                  ? '#334155'
                                  : '#CBD5E1'
                                : isLast
                                  ? '#0D9488'
                                  : '#38BDF8',
                          },
                        ]}
                      />
                    </View>
                    <Text
                      style={[
                        styles.barDay,
                        { color: isLast ? (isDark ? '#2DD4BF' : '#0F766E') : mutedText },
                      ]}>
                      {day.dayShort}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>

          {/* Expandable View Details */}
          <TouchableOpacity
            onPress={() => setShowDetails((prev) => !prev)}
            activeOpacity={0.75}
            style={[styles.detailsToggle, { borderColor: tileBorder }]}>
            <Text
              style={{ fontSize: 12, fontWeight: '800', color: isDark ? '#2DD4BF' : '#0F766E' }}>
              {showDetails ? 'Hide Visit Breakdown' : 'View Visit Details'}
            </Text>
            {showDetails ? (
              <ChevronUp size={15} color={isDark ? '#2DD4BF' : '#0F766E'} />
            ) : (
              <ChevronDown size={15} color={isDark ? '#2DD4BF' : '#0F766E'} />
            )}
          </TouchableOpacity>

          {showDetails && (
            <View style={styles.detailsBody}>
              <Text style={[styles.detailsHeading, { color: mutedText }]}>
                Purpose Breakdown ({purposeItems.length})
              </Text>
              {purposeItems.length === 0 ? (
                <Text style={{ fontSize: 12, color: mutedText, fontStyle: 'italic' }}>
                  No recorded site visits in this period.
                </Text>
              ) : (
                purposeItems.map((item: any) => (
                  <View key={item.purpose} style={styles.detailLine}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: primaryText }}>
                      {item.label}
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: mutedText }}>
                      {item.finalCount} {item.finalCount === 1 ? 'visit' : 'visits'} ·{' '}
                      {formatVisitDuration(item.durationMs)}
                    </Text>
                  </View>
                ))
              )}

              <View style={[styles.detailLine, { marginTop: 6 }]}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: primaryText }}>
                  GPS Verification Rate
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '800',
                    color: isDark ? '#34D399' : '#059669',
                  }}>
                  {summary?.gpsVerificationRate !== null &&
                  summary?.gpsVerificationRate !== undefined
                    ? `${summary.gpsVerificationRate}%`
                    : 'Not Available'}
                </Text>
              </View>
              <View style={styles.detailLine}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: primaryText }}>
                  Cancelled Visits
                </Text>
                <Text style={{ fontSize: 12, fontWeight: '700', color: mutedText }}>
                  {summary?.cancelledVisits ?? 0}
                </Text>
              </View>
            </View>
          )}
        </>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    marginBottom: 16,
    borderRadius: 24,
    borderWidth: 1,
    padding: 18,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  headerIconBox: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: -0.2,
    backgroundColor: 'transparent',
  },
  sectionSub: {
    fontSize: 11,
    fontWeight: '600',
    backgroundColor: 'transparent',
  },
  periodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  periodPill: {
    borderRadius: 9999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  loadingWrap: {
    paddingVertical: 20,
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 12,
    fontWeight: '600',
  },
  gridRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  metricTile: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
  },
  tileValue: {
    fontSize: 20,
    fontWeight: '900',
    marginBottom: 2,
    backgroundColor: 'transparent',
  },
  tileLabel: {
    fontSize: 11,
    fontWeight: '700',
    backgroundColor: 'transparent',
  },
  durationCard: {
    flexDirection: 'row',
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10,
    alignItems: 'center',
  },
  durationCol: {
    flex: 1,
    gap: 2,
  },
  dividerVertical: {
    width: 1,
    height: 38,
    marginHorizontal: 10,
  },
  inlineLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  durationLabel: {
    fontSize: 10.5,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  durationVal: {
    fontSize: 17,
    fontWeight: '900',
  },
  durationHint: {
    fontSize: 10,
    fontWeight: '600',
  },
  badgesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 9999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  weeklyBox: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10,
  },
  weeklyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  weeklyTitle: {
    fontSize: 12,
    fontWeight: '800',
  },
  weeklyMeta: {
    fontSize: 10,
    fontWeight: '700',
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 6,
  },
  barCol: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  barCount: {
    fontSize: 10,
    fontWeight: '800',
  },
  barTrack: {
    width: '65%',
    height: 44,
    borderRadius: 8,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
    borderRadius: 8,
  },
  barDay: {
    fontSize: 10,
    fontWeight: '800',
  },
  detailsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderTopWidth: 1,
    paddingTop: 10,
  },
  detailsBody: {
    marginTop: 10,
    gap: 6,
  },
  detailsHeading: {
    fontSize: 10.5,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  detailLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
