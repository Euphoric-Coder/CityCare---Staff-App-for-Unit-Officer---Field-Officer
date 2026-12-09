import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { useQuery } from 'convex/react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Compass,
  Layers,
  TrendingUp,
  X,
} from 'lucide-react-native';
import { api } from '../../convex/_generated/api';
import { Id } from '../../convex/_generated/dataModel';
import { formatVisitDuration } from '../../lib/siteVisitConfig';

type RangeKey = '7d' | '30d' | '90d' | 'all';
type SectionSubView = 'summary' | 'purposes' | 'outcomes' | 'exceptions';

interface FieldOperationsAnalyticsSectionProps {
  userId: Id<'users'>;
  period: RangeKey;
  mode: 'overview' | 'officers';
}

const SUB_VIEWS: { key: SectionSubView; label: string }[] = [
  { key: 'summary', label: 'Summary & Trend' },
  { key: 'purposes', label: 'Purposes' },
  { key: 'outcomes', label: 'Outcomes' },
  { key: 'exceptions', label: 'Exceptions & Cycles' },
];

const PURPOSE_COLORS = [
  '#0EA5E9',
  '#10B981',
  '#8B5CF6',
  '#F59E0B',
  '#14B8A6',
  '#EC4899',
  '#6366F1',
  '#64748B',
];

function formatRate(rate?: number | null): string {
  return typeof rate === 'number' && Number.isFinite(rate) ? `${rate}%` : 'N/A';
}

export const FieldOperationsAnalyticsSection = React.memo(function FieldOperationsAnalyticsSection({
  userId,
  period,
  mode,
}: FieldOperationsAnalyticsSectionProps) {
  const isDark = useColorScheme() === 'dark';
  const [subView, setSubView] = useState<SectionSubView>('summary');
  const [selectedOfficerId, setSelectedOfficerId] = useState<Id<'fieldOfficers'> | null>(null);

  const tzOffset = useMemo(() => -new Date().getTimezoneOffset(), []);

  const analytics = useQuery(
    api.siteVisitAnalytics.getUnitOfficerVisitAnalytics,
    userId ? { userId, period, timezoneOffsetMinutes: tzOffset } : 'skip'
  );

  const checklistAnalytics = useQuery(
    api.siteVisitAnalytics.getChecklistAnalytics,
    userId ? { userId, period } : 'skip'
  );

  const inspectedOfficerData = useQuery(
    api.siteVisitAnalytics.getUnitOfficerVisitAnalytics,
    userId && selectedOfficerId
      ? {
          userId,
          period,
          fieldOfficerId: selectedOfficerId,
          timezoneOffsetMinutes: tzOffset,
        }
      : 'skip'
  );

  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const cardBorder = isDark ? '#1E293B' : '#E2E8F0';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const subBorder = isDark ? '#334155' : '#E2E8F0';
  const primaryText = isDark ? '#F8FAFC' : '#0F172A';
  const mutedText = isDark ? '#94A3B8' : '#64748B';

  const summary = analytics?.summary;
  const purposeItems = useMemo(
    () =>
      (analytics?.purposeDistribution?.items ?? []).filter(
        (i: any) => i.finalCount > 0 || i.initialCount > 0 || i.durationMs > 0
      ),
    [analytics?.purposeDistribution?.items]
  );
  const outcomeItems = useMemo(
    () => (analytics?.outcomeDistribution?.items ?? []).filter((i: any) => i.count > 0),
    [analytics?.outcomeDistribution?.items]
  );
  const trendSlice = useMemo(() => {
    const arr = analytics?.activityTrend ?? [];
    return arr.slice(-10);
  }, [analytics?.activityTrend]);

  const maxTrendVal = useMemo(
    () =>
      Math.max(
        1,
        ...trendSlice.map((t: any) =>
          Math.max(t.visitsStarted || 0, t.visitsCompleted || 0, t.exceptionRequests || 0)
        )
      ),
    [trendSlice]
  );

  const officerList = analytics?.officerBreakdown ?? [];
  const exceptionSummary = analytics?.exceptionSummary;
  const workCycleSummary = analytics?.workCycleSummary;

  if (mode === 'officers') {
    return (
      <View style={[styles.sectionCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleWrap}>
            <View style={[styles.iconBadge, { backgroundColor: isDark ? '#102A3A' : '#E0F2FE' }]}>
              <Compass size={16} color={isDark ? '#38BDF8' : '#0284C7'} strokeWidth={2.5} />
            </View>
            <View style={{ flexShrink: 1 }}>
              <Text style={[styles.title, { color: primaryText }]}>
                Field Operations by Officer
              </Text>
              <Text style={[styles.subtitle, { color: mutedText }]}>
                Jurisdiction-scoped visit volume, durations &amp; verification
              </Text>
            </View>
          </View>
        </View>

        {analytics === undefined ? (
          <View style={styles.loadingState}>
            <ActivityIndicator size="small" color="#0EA5E9" />
          </View>
        ) : officerList.length === 0 ? (
          <View style={[styles.emptyBox, { backgroundColor: subSurface, borderColor: subBorder }]}>
            <Text style={[styles.emptyTitle, { color: primaryText }]}>
              No Field Officer Visit Activity
            </Text>
            <Text style={[styles.emptySub, { color: mutedText }]}>
              No site visits recorded by authorized officers in this reporting period.
            </Text>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {officerList.map((officer: any) => (
              <TouchableOpacity
                key={officer.fieldOfficerId}
                onPress={() => setSelectedOfficerId(officer.fieldOfficerId as Id<'fieldOfficers'>)}
                activeOpacity={0.75}
                style={[
                  styles.officerCard,
                  { backgroundColor: subSurface, borderColor: subBorder },
                ]}>
                <View style={styles.officerTopRow}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={[styles.officerName, { color: primaryText }]}>
                      {officer.fullName}
                    </Text>
                    <Text style={{ fontSize: 11, fontWeight: '600', color: mutedText }}>
                      {officer.totalVisits} visits · {officer.completedWorkVisits} work completed
                      visits
                    </Text>
                  </View>
                  <ChevronRight size={16} color={mutedText} />
                </View>

                <View style={styles.officerMetricsRow}>
                  <View style={styles.officerMetricItem}>
                    <Text style={[styles.officerMetricLabel, { color: mutedText }]}>
                      Total Site
                    </Text>
                    <Text style={[styles.officerMetricVal, { color: primaryText }]}>
                      {formatVisitDuration(officer.totalDurationMs)}
                    </Text>
                  </View>
                  <View style={styles.officerMetricItem}>
                    <Text style={[styles.officerMetricLabel, { color: mutedText }]}>
                      Work-Purpose
                    </Text>
                    <Text
                      style={[styles.officerMetricVal, { color: isDark ? '#2DD4BF' : '#0D9488' }]}>
                      {formatVisitDuration(officer.workPurposeDurationMs)}
                    </Text>
                  </View>
                  <View style={styles.officerMetricItem}>
                    <Text style={[styles.officerMetricLabel, { color: mutedText }]}>GPS Rate</Text>
                    <Text
                      style={[styles.officerMetricVal, { color: isDark ? '#34D399' : '#059669' }]}>
                      {formatRate(officer.gpsVerificationRate)}
                    </Text>
                  </View>
                </View>

                <View style={styles.officerPillsRow}>
                  <View
                    style={[
                      styles.smallPill,
                      {
                        backgroundColor: isDark ? '#072C22' : '#ECFDF5',
                        borderColor: isDark ? '#065F46' : '#A7F3D0',
                      },
                    ]}>
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: '800',
                        color: isDark ? '#6EE7B7' : '#047857',
                      }}>
                      GPS: {officer.gpsVerifiedVisits}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.smallPill,
                      {
                        backgroundColor: isDark ? '#122442' : '#EFF6FF',
                        borderColor: isDark ? '#1E40AF' : '#BFDBFE',
                      },
                    ]}>
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: '800',
                        color: isDark ? '#93C5FD' : '#1D4ED8',
                      }}>
                      Approved Exc: {officer.approvedExceptionVisits}
                    </Text>
                  </View>
                  {officer.pendingExceptionsCount > 0 && (
                    <View
                      style={[
                        styles.smallPill,
                        {
                          backgroundColor: isDark ? '#2E1E08' : '#FFFBEB',
                          borderColor: isDark ? '#78350F' : '#FDE68A',
                        },
                      ]}>
                      <Text
                        style={{
                          fontSize: 10,
                          fontWeight: '800',
                          color: isDark ? '#FCD34D' : '#B45309',
                        }}>
                        Pending Review: {officer.pendingExceptionsCount}
                      </Text>
                    </View>
                  )}
                </View>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Officer Inspection Modal */}
        <Modal
          visible={Boolean(selectedOfficerId)}
          transparent
          statusBarTranslucent
          animationType="slide"
          onRequestClose={() => setSelectedOfficerId(null)}>
          <View style={styles.modalBackdrop}>
            <View style={[styles.modalCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.title, { color: primaryText }]}>
                    {officerList.find((o: any) => o.fieldOfficerId === selectedOfficerId)
                      ?.fullName || 'Field Officer Analytics'}
                  </Text>
                  <Text style={[styles.subtitle, { color: mutedText }]}>
                    Period: {period.toUpperCase()} · Aggregate site visit metrics only
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setSelectedOfficerId(null)}
                  style={[styles.closeBtn, { backgroundColor: subSurface }]}>
                  <X size={18} color={primaryText} />
                </TouchableOpacity>
              </View>

              {inspectedOfficerData === undefined ? (
                <View style={styles.loadingState}>
                  <ActivityIndicator size="small" color="#0EA5E9" />
                </View>
              ) : (
                <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 420 }}>
                  <View style={{ gap: 10, paddingBottom: 12 }}>
                    <View style={styles.kpiGrid}>
                      <View
                        style={[
                          styles.compactKpi,
                          { backgroundColor: subSurface, borderColor: subBorder },
                        ]}>
                        <Text style={[styles.kpiVal, { color: isDark ? '#38BDF8' : '#0284C7' }]}>
                          {inspectedOfficerData.summary?.visitsStartedInPeriod ?? 0}
                        </Text>
                        <Text style={[styles.kpiLbl, { color: mutedText }]}>Visits Started</Text>
                      </View>
                      <View
                        style={[
                          styles.compactKpi,
                          { backgroundColor: subSurface, borderColor: subBorder },
                        ]}>
                        <Text style={[styles.kpiVal, { color: isDark ? '#34D399' : '#059669' }]}>
                          {inspectedOfficerData.summary?.completedVisits ?? 0}
                        </Text>
                        <Text style={[styles.kpiLbl, { color: mutedText }]}>Completed</Text>
                      </View>
                    </View>

                    <View style={styles.kpiGrid}>
                      <View
                        style={[
                          styles.compactKpi,
                          { backgroundColor: subSurface, borderColor: subBorder },
                        ]}>
                        <Text style={[styles.kpiVal, { color: primaryText }]}>
                          {formatVisitDuration(inspectedOfficerData.summary?.totalDurationMs ?? 0)}
                        </Text>
                        <Text style={[styles.kpiLbl, { color: mutedText }]}>
                          Total Site Duration
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.compactKpi,
                          { backgroundColor: subSurface, borderColor: subBorder },
                        ]}>
                        <Text style={[styles.kpiVal, { color: isDark ? '#2DD4BF' : '#0D9488' }]}>
                          {formatVisitDuration(
                            inspectedOfficerData.summary?.workPurposeDurationMs ?? 0
                          )}
                        </Text>
                        <Text style={[styles.kpiLbl, { color: mutedText }]}>
                          Work-Purpose Duration
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        styles.subPanel,
                        { backgroundColor: subSurface, borderColor: subBorder },
                      ]}>
                      <Text style={[styles.subPanelTitle, { color: mutedText }]}>
                        Verification &amp; Compliance
                      </Text>
                      <View style={styles.statLine}>
                        <Text style={{ fontSize: 12, color: primaryText, fontWeight: '600' }}>
                          GPS Verification Rate
                        </Text>
                        <Text
                          style={{
                            fontSize: 12,
                            color: isDark ? '#34D399' : '#059669',
                            fontWeight: '800',
                          }}>
                          {formatRate(inspectedOfficerData.summary?.gpsVerificationRate)}
                        </Text>
                      </View>
                      <View style={styles.statLine}>
                        <Text style={{ fontSize: 12, color: primaryText, fontWeight: '600' }}>
                          Location Compliance Rate
                        </Text>
                        <Text
                          style={{
                            fontSize: 12,
                            color: isDark ? '#60A5FA' : '#2563EB',
                            fontWeight: '800',
                          }}>
                          {formatRate(inspectedOfficerData.summary?.locationComplianceRate)}
                        </Text>
                      </View>
                      <View style={styles.statLine}>
                        <Text style={{ fontSize: 12, color: primaryText, fontWeight: '600' }}>
                          Pending Exceptions
                        </Text>
                        <Text
                          style={{
                            fontSize: 12,
                            color: isDark ? '#FCD34D' : '#B45309',
                            fontWeight: '800',
                          }}>
                          {inspectedOfficerData.exceptionSummary?.pendingReviewsTotal ?? 0}
                        </Text>
                      </View>
                    </View>
                  </View>
                </ScrollView>
              )}
            </View>
          </View>
        </Modal>
      </View>
    );
  }

  return (
    <View style={[styles.sectionCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
      {/* Section Header */}
      <View style={styles.sectionHeaderRow}>
        <View style={styles.sectionTitleWrap}>
          <View style={[styles.iconBadge, { backgroundColor: isDark ? '#102A3A' : '#E0F2FE' }]}>
            <Compass size={16} color={isDark ? '#38BDF8' : '#0284C7'} strokeWidth={2.5} />
          </View>
          <View style={{ flexShrink: 1 }}>
            <Text style={[styles.title, { color: primaryText }]}>Field Operations Analytics</Text>
            <Text style={[styles.subtitle, { color: mutedText }]}>
              Site visit verification, durations, purposes &amp; cycles
            </Text>
          </View>
        </View>
      </View>

      {analytics === undefined ? (
        <View style={styles.loadingState}>
          <ActivityIndicator size="small" color="#0EA5E9" />
          <Text style={{ fontSize: 12, color: mutedText, marginTop: 6 }}>
            Computing field operations intelligence...
          </Text>
        </View>
      ) : (
        <>
          {/* Compact Primary KPI Grid (3 compact rows x 2 + 1 strip) */}
          <View style={styles.kpiGrid}>
            <View
              style={[styles.compactKpi, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <Text style={[styles.kpiVal, { color: isDark ? '#38BDF8' : '#0284C7' }]}>
                {summary?.totalVisits ?? 0}
              </Text>
              <Text style={[styles.kpiLbl, { color: mutedText }]}>
                Total Visits ({summary?.completedVisits ?? 0} completed)
              </Text>
            </View>

            <View
              style={[styles.compactKpi, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <Text style={[styles.kpiVal, { color: isDark ? '#A78BFA' : '#7C3AED' }]}>
                {summary?.activeOfficersCount ?? 0}
              </Text>
              <Text style={[styles.kpiLbl, { color: mutedText }]}>
                Active Officers · {summary?.distinctIssues ?? 0} Issues
              </Text>
            </View>
          </View>

          <View style={styles.kpiGrid}>
            <View
              style={[styles.compactKpi, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <Text style={[styles.kpiVal, { color: primaryText }]}>
                {summary?.averageDurationMs !== null && summary?.averageDurationMs !== undefined
                  ? formatVisitDuration(summary.averageDurationMs)
                  : 'N/A'}
              </Text>
              <Text style={[styles.kpiLbl, { color: mutedText }]}>
                Avg Visit Duration (All Purposes)
              </Text>
            </View>

            <View
              style={[styles.compactKpi, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <Text style={[styles.kpiVal, { color: isDark ? '#2DD4BF' : '#0D9488' }]}>
                {formatVisitDuration(summary?.workPurposeDurationMs ?? 0)}
              </Text>
              <Text style={[styles.kpiLbl, { color: mutedText }]}>Work-Purpose Duration</Text>
            </View>
          </View>

          <View style={styles.kpiGrid}>
            <View
              style={[styles.compactKpi, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <Text style={[styles.kpiVal, { color: isDark ? '#34D399' : '#059669' }]}>
                {formatRate(summary?.gpsVerificationRate)}
              </Text>
              <Text style={[styles.kpiLbl, { color: mutedText }]}>GPS Verification Rate</Text>
            </View>

            <View
              style={[styles.compactKpi, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <Text style={[styles.kpiVal, { color: isDark ? '#60A5FA' : '#2563EB' }]}>
                {formatRate(summary?.locationComplianceRate)}
              </Text>
              <Text style={[styles.kpiLbl, { color: mutedText }]}>Location Compliance Rate</Text>
            </View>
          </View>

          <View style={styles.kpiGrid}>
            <View
              style={[styles.compactKpi, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <Text style={[styles.kpiVal, { color: isDark ? '#FCD34D' : '#D97706' }]}>
                {exceptionSummary?.pendingReviewsTotal ?? 0}
              </Text>
              <Text style={[styles.kpiLbl, { color: mutedText }]}>Pending Exception Reviews</Text>
            </View>

            <View
              style={[styles.compactKpi, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <Text style={[styles.kpiVal, { color: primaryText }]}>
                {summary?.averageVisitsPerResolvedIssue !== null &&
                summary?.averageVisitsPerResolvedIssue !== undefined
                  ? `${summary.averageVisitsPerResolvedIssue}`
                  : 'N/A'}
              </Text>
              <Text style={[styles.kpiLbl, { color: mutedText }]}>Avg Visits / Resolved Issue</Text>
            </View>
          </View>

          {checklistAnalytics && (
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingHorizontal: 12,
                paddingVertical: 10,
                borderRadius: 12,
                backgroundColor: subSurface,
                borderWidth: 1,
                borderColor: subBorder,
              }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: primaryText }}>
                  Work Checklist QA Compliance
                </Text>
                <Text style={{ fontSize: 10.5, color: mutedText, marginTop: 1 }}>
                  {checklistAnalytics.summary.totalChecklists} checklists ·{' '}
                  {checklistAnalytics.summary.aiAssistedCount} AI-assisted ·{' '}
                  {checklistAnalytics.summary.blockedTasksCount} blocked ·{' '}
                  {checklistAnalytics.summary.newUploadsCount ?? 0} uploads /{' '}
                  {checklistAnalytics.summary.reusedEvidenceCount ?? 0} reused
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ fontSize: 14, fontWeight: '900', color: '#0D9488' }}>
                  {formatRate(checklistAnalytics.summary.mandatoryCompletionRate)}
                </Text>
                <Text style={{ fontSize: 10, fontWeight: '700', color: '#2563EB' }}>
                  Evid: {formatRate(checklistAnalytics.summary.evidenceComplianceRate)}
                </Text>
              </View>
            </View>
          )}

          {/* Compact Segmented Sub-View Switcher (prevents mobile clutter) */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.subTabsRow}>
            {SUB_VIEWS.map((tab) => {
              const active = subView === tab.key;
              return (
                <TouchableOpacity
                  key={tab.key}
                  onPress={() => setSubView(tab.key)}
                  activeOpacity={0.75}
                  style={[
                    styles.subTabPill,
                    {
                      backgroundColor: active ? '#0284C7' : subSurface,
                      borderColor: active ? '#0284C7' : subBorder,
                    },
                  ]}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '800',
                      color: active ? '#FFFFFF' : mutedText,
                    }}>
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Sub-view 1: Visit Activity Trend */}
          {subView === 'summary' && (
            <View
              style={[styles.subPanel, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <View style={styles.subPanelHeader}>
                <TrendingUp size={14} color="#0EA5E9" strokeWidth={2.5} />
                <Text style={[styles.subPanelTitle, { color: primaryText, marginBottom: 0 }]}>
                  Visit Activity Trend
                </Text>
              </View>

              {trendSlice.length === 0 ? (
                <Text style={{ fontSize: 12, color: mutedText, fontStyle: 'italic' }}>
                  No visit activity recorded in this reporting window.
                </Text>
              ) : (
                <View style={{ gap: 8 }}>
                  {trendSlice.map((day: any) => {
                    const startW = Math.round(((day.visitsStarted || 0) / maxTrendVal) * 100);
                    const compW = Math.round(((day.visitsCompleted || 0) / maxTrendVal) * 100);
                    const excW = Math.round(((day.exceptionRequests || 0) / maxTrendVal) * 100);
                    return (
                      <View key={day.date} style={{ gap: 3 }}>
                        <View style={styles.statLine}>
                          <Text style={{ fontSize: 11, fontWeight: '800', color: primaryText }}>
                            {day.label}
                          </Text>
                          <Text style={{ fontSize: 10.5, fontWeight: '700', color: mutedText }}>
                            {day.visitsStarted} started · {day.visitsCompleted} done ·{' '}
                            {day.exceptionRequests} exc
                          </Text>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
                          <View
                            style={{
                              flex: 1,
                              height: 6,
                              borderRadius: 3,
                              backgroundColor: isDark ? '#0F172A' : '#E2E8F0',
                              overflow: 'hidden',
                            }}>
                            <View
                              style={{
                                width: `${Math.max(day.visitsStarted > 0 ? 8 : 0, startW)}%`,
                                height: '100%',
                                backgroundColor: '#0EA5E9',
                              }}
                            />
                          </View>
                          <View
                            style={{
                              flex: 1,
                              height: 6,
                              borderRadius: 3,
                              backgroundColor: isDark ? '#0F172A' : '#E2E8F0',
                              overflow: 'hidden',
                            }}>
                            <View
                              style={{
                                width: `${Math.max(day.visitsCompleted > 0 ? 8 : 0, compW)}%`,
                                height: '100%',
                                backgroundColor: '#10B981',
                              }}
                            />
                          </View>
                          <View
                            style={{
                              width: 48,
                              height: 6,
                              borderRadius: 3,
                              backgroundColor: isDark ? '#0F172A' : '#E2E8F0',
                              overflow: 'hidden',
                            }}>
                            <View
                              style={{
                                width: `${Math.max(day.exceptionRequests > 0 ? 15 : 0, excW)}%`,
                                height: '100%',
                                backgroundColor: '#F59E0B',
                              }}
                            />
                          </View>
                        </View>
                      </View>
                    );
                  })}
                  <View style={styles.legendRow}>
                    <View style={styles.legendItem}>
                      <View style={[styles.legendDot, { backgroundColor: '#0EA5E9' }]} />
                      <Text style={{ fontSize: 10, color: mutedText, fontWeight: '700' }}>
                        Started
                      </Text>
                    </View>
                    <View style={styles.legendItem}>
                      <View style={[styles.legendDot, { backgroundColor: '#10B981' }]} />
                      <Text style={{ fontSize: 10, color: mutedText, fontWeight: '700' }}>
                        Completed
                      </Text>
                    </View>
                    <View style={styles.legendItem}>
                      <View style={[styles.legendDot, { backgroundColor: '#F59E0B' }]} />
                      <Text style={{ fontSize: 10, color: mutedText, fontWeight: '700' }}>
                        Exceptions
                      </Text>
                    </View>
                  </View>
                </View>
              )}
            </View>
          )}

          {/* Sub-view 2: Purpose Distribution */}
          {subView === 'purposes' && (
            <View
              style={[styles.subPanel, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <View style={styles.subPanelHeader}>
                <BarChart3 size={14} color="#8B5CF6" strokeWidth={2.5} />
                <Text style={[styles.subPanelTitle, { color: primaryText, marginBottom: 0 }]}>
                  Visit Purposes (Final Purpose ·{' '}
                  {analytics.purposeDistribution?.visitsWithPurposeChange ?? 0} changed)
                </Text>
              </View>

              {purposeItems.length === 0 ? (
                <Text style={{ fontSize: 12, color: mutedText, fontStyle: 'italic' }}>
                  No recorded visit purposes in this period.
                </Text>
              ) : (
                <View style={{ gap: 10 }}>
                  {purposeItems.map((item: any, idx: number) => {
                    const color = PURPOSE_COLORS[idx % PURPOSE_COLORS.length];
                    const pct = item.percentage ?? 0;
                    return (
                      <View key={item.purpose} style={{ gap: 4 }}>
                        <View style={styles.statLine}>
                          <Text style={{ fontSize: 12, fontWeight: '700', color: primaryText }}>
                            {item.label}
                          </Text>
                          <Text style={{ fontSize: 11, fontWeight: '800', color: mutedText }}>
                            {item.finalCount} ({pct}%) · {formatVisitDuration(item.durationMs)}
                          </Text>
                        </View>
                        <View
                          style={{
                            height: 7,
                            borderRadius: 4,
                            backgroundColor: isDark ? '#0F172A' : '#E2E8F0',
                            overflow: 'hidden',
                          }}>
                          <View
                            style={{
                              width: `${Math.max(item.finalCount > 0 ? 4 : 0, pct)}%`,
                              height: '100%',
                              borderRadius: 4,
                              backgroundColor: color,
                            }}
                          />
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          )}

          {/* Sub-view 3: Outcome Distribution */}
          {subView === 'outcomes' && (
            <View
              style={[styles.subPanel, { backgroundColor: subSurface, borderColor: subBorder }]}>
              <View style={styles.subPanelHeader}>
                <CheckCircle2 size={14} color="#10B981" strokeWidth={2.5} />
                <Text style={[styles.subPanelTitle, { color: primaryText, marginBottom: 0 }]}>
                  Reported Visit Outcomes
                </Text>
              </View>
              <Text style={{ fontSize: 10.5, color: mutedText, marginBottom: 8 }}>
                Officer-reported check-out outcomes only (cancelled visits:{' '}
                {summary?.cancelledVisits ?? 0}). Not equivalent to approved issue resolutions.
              </Text>

              {outcomeItems.length === 0 ? (
                <Text style={{ fontSize: 12, color: mutedText, fontStyle: 'italic' }}>
                  No completed visit outcomes recorded yet.
                </Text>
              ) : (
                <View style={{ gap: 8 }}>
                  {outcomeItems.map((item: any) => (
                    <View key={item.outcome} style={styles.statLine}>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: primaryText }}>
                        {item.label}
                      </Text>
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '800',
                          color: isDark ? '#34D399' : '#059669',
                        }}>
                        {item.count} ({item.percentage ?? 0}%)
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}

          {/* Sub-view 4: Exceptions & Work Cycles */}
          {subView === 'exceptions' && (
            <View style={{ gap: 10 }}>
              <View
                style={[styles.subPanel, { backgroundColor: subSurface, borderColor: subBorder }]}>
                <View style={styles.subPanelHeader}>
                  <AlertTriangle size={14} color="#F59E0B" strokeWidth={2.5} />
                  <Text style={[styles.subPanelTitle, { color: primaryText, marginBottom: 0 }]}>
                    Location Exception Breakdown
                  </Text>
                </View>
                <View style={styles.statLine}>
                  <Text style={{ fontSize: 12, color: mutedText }}>
                    Pending / Approved / Rejected
                  </Text>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: primaryText }}>
                    {exceptionSummary?.pendingReviewsTotal ?? 0} /{' '}
                    {exceptionSummary?.approvedReviewsTotal ?? 0} /{' '}
                    {exceptionSummary?.rejectedReviewsTotal ?? 0}
                  </Text>
                </View>
                <View style={styles.statLine}>
                  <Text style={{ fontSize: 12, color: mutedText }}>
                    Arrival Exceptions (Req / App)
                  </Text>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: primaryText }}>
                    {exceptionSummary?.arrivalExceptionRequests ?? 0} /{' '}
                    {exceptionSummary?.approvedArrivalExceptions ?? 0}
                  </Text>
                </View>
                <View style={styles.statLine}>
                  <Text style={{ fontSize: 12, color: mutedText }}>
                    Departure Exceptions (Req / App)
                  </Text>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: primaryText }}>
                    {exceptionSummary?.departureExceptionRequests ?? 0} /{' '}
                    {exceptionSummary?.approvedDepartureExceptions ?? 0}
                  </Text>
                </View>
                <View style={styles.statLine}>
                  <Text style={{ fontSize: 12, color: mutedText }}>Avg Review Response Time</Text>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '800',
                      color: isDark ? '#38BDF8' : '#0284C7',
                    }}>
                    {exceptionSummary?.averageReviewResponseMs !== null &&
                    exceptionSummary?.averageReviewResponseMs !== undefined
                      ? formatVisitDuration(exceptionSummary.averageReviewResponseMs)
                      : 'N/A'}
                  </Text>
                </View>
              </View>

              <View
                style={[styles.subPanel, { backgroundColor: subSurface, borderColor: subBorder }]}>
                <View style={styles.subPanelHeader}>
                  <Layers size={14} color="#0D9488" strokeWidth={2.5} />
                  <Text style={[styles.subPanelTitle, { color: primaryText, marginBottom: 0 }]}>
                    Work Cycle Compliance ({workCycleSummary?.totalDistinctCycles ?? 0} cycles)
                  </Text>
                </View>
                <View style={styles.statLine}>
                  <Text style={{ fontSize: 12, color: mutedText }}>Cycle Compliance Rate</Text>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '800',
                      color: isDark ? '#34D399' : '#059669',
                    }}>
                    {formatRate(workCycleSummary?.complianceRate)}
                  </Text>
                </View>
                <View style={styles.statLine}>
                  <Text style={{ fontSize: 12, color: mutedText }}>Ready for Submission</Text>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: primaryText }}>
                    {workCycleSummary?.cyclesReadyForSubmission ?? 0}
                  </Text>
                </View>
                <View style={styles.statLine}>
                  <Text style={{ fontSize: 12, color: mutedText }}>
                    Preliminary Only / Further Work
                  </Text>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: primaryText }}>
                    {workCycleSummary?.cyclesPreliminaryOnly ?? 0} /{' '}
                    {workCycleSummary?.cyclesRequiringFurtherWork ?? 0}
                  </Text>
                </View>
                <View style={styles.statLine}>
                  <Text style={{ fontSize: 12, color: mutedText }}>Rework Cycles</Text>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: isDark ? '#FB923C' : '#C2410C',
                    }}>
                    {workCycleSummary?.reworkCycles ?? 0}
                  </Text>
                </View>
              </View>
            </View>
          )}
        </>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  sectionCard: {
    marginBottom: 16,
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    shadowColor: '#64748B',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sectionTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 15.5,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  subtitle: {
    fontSize: 11,
    fontWeight: '600',
  },
  loadingState: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  emptyBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 18,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  emptySub: {
    fontSize: 11.5,
    textAlign: 'center',
  },
  kpiGrid: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  compactKpi: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  kpiVal: {
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 2,
  },
  kpiLbl: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  subTabsRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 6,
    marginBottom: 8,
  },
  subTabPill: {
    borderRadius: 9999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  subPanel: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 13,
    gap: 6,
  },
  subPanelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  subPanelTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    marginBottom: 4,
  },
  statLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  legendRow: {
    flexDirection: 'row',
    gap: 14,
    marginTop: 4,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  officerCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  officerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  officerName: {
    fontSize: 14,
    fontWeight: '800',
  },
  officerMetricsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  officerMetricItem: {
    flex: 1,
  },
  officerMetricLabel: {
    fontSize: 10,
    fontWeight: '700',
  },
  officerMetricVal: {
    fontSize: 13,
    fontWeight: '800',
  },
  officerPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  smallPill: {
    borderRadius: 9999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2,6,23,0.62)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    padding: 20,
    paddingBottom: 32,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
