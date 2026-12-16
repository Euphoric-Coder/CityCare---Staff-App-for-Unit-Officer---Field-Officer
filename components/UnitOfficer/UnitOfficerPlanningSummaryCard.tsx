import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Compass,
  Navigation,
  Route,
  Sparkles,
  Users,
} from 'lucide-react-native';
import { useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import { formatDistance } from 'lib/location';
import { formatMinutesAsCompactDuration } from 'lib/taskPlanningUtils';
import UnitOfficerPlanningModal from './UnitOfficerPlanningModal';

interface UnitOfficerPlanningSummaryCardProps {
  userId?: Id<'users'>;
  onOpenIssue?: (issueId: string) => void;
}

const EMPTY_OFFICERS: any[] = [];

export default function UnitOfficerPlanningSummaryCard({
  userId,
  onOpenIssue,
}: UnitOfficerPlanningSummaryCardProps) {
  const isDark = useColorScheme() === 'dark';
  const [modalVisible, setModalVisible] = useState(false);
  const [initialOfficerId, setInitialOfficerId] = useState<string | null>(null);
  const [modalSessionKey, setModalSessionKey] = useState(0);
  const tzOffset = useMemo(() => -new Date().getTimezoneOffset(), []);

  const teamPlans = useQuery(
    api.workPlans.getUnitOfficerFieldPlans,
    userId ? { userId, timezoneOffsetMinutes: tzOffset } : 'skip'
  );

  const officers = teamPlans?.officers ?? EMPTY_OFFICERS;

  const stats = useMemo(() => {
    let totalPlanned = 0;
    let totalDone = 0;
    let totalRemaining = 0;
    let totalSlaRisk = 0;
    let totalActiveVisits = 0;
    let totalDeferred = 0;
    let totalBlocked = 0;
    let totalTravelMeters = 0;
    let totalEstWorkMins = 0;
    let totalAdjustments = 0;
    let overloadedCount = 0;
    let utilizationSum = 0;

    for (const o of officers) {
      totalPlanned += o.plannedTasksCount ?? 0;
      totalDone += o.completedPlannedCount ?? 0;
      totalRemaining += o.remainingWorkloadCount ?? 0;
      totalSlaRisk += o.criticalAndSlaRiskCount ?? 0;
      totalActiveVisits += o.activeVisitsCount ?? 0;
      totalDeferred += o.deferredCount ?? 0;
      totalBlocked += o.blockedCount ?? 0;
      if (typeof o.estimatedTravelMeters === 'number' && o.estimatedTravelMeters > 0) {
        totalTravelMeters += o.estimatedTravelMeters;
      }
      if (typeof o.estimatedWorkMinutes === 'number' && o.estimatedWorkMinutes > 0) {
        totalEstWorkMins += o.estimatedWorkMinutes;
      }
      totalAdjustments += (o.manualAdjustments ?? []).length;
      const util = o.capacityUtilizationPercent ?? 0;
      utilizationSum += util;
      if (util > 100) overloadedCount += 1;
    }

    const avgUtilization = officers.length > 0 ? Math.round(utilizationSum / officers.length) : 0;
    const completionPct =
      totalPlanned > 0 ? Math.min(100, Math.round((totalDone / totalPlanned) * 100)) : 0;

    const spotlightOfficer =
      officers.find((o: any) => (o.capacityUtilizationPercent ?? 0) > 100) ??
      officers.find((o: any) => (o.criticalAndSlaRiskCount ?? 0) > 0) ??
      officers.find((o: any) => (o.activeVisitsCount ?? 0) > 0) ??
      officers[0] ??
      null;

    return {
      totalPlanned,
      totalDone,
      totalRemaining,
      totalSlaRisk,
      totalActiveVisits,
      totalDeferred,
      totalBlocked,
      totalTravelMeters,
      totalEstWorkMins,
      totalAdjustments,
      overloadedCount,
      avgUtilization,
      completionPct,
      spotlightOfficer,
    };
  }, [officers]);

  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(56, 189, 248, 0.25)' : '#BAE6FD';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const subBorder = isDark ? '#334155' : '#E2E8F0';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  const openTeamConsole = (focusOfficerId: string | null = null) => {
    setInitialOfficerId(focusOfficerId);
    setModalSessionKey((k) => k + 1);
    setModalVisible(true);
  };

  if (teamPlans === undefined) {
    return (
      <View
        style={{
          padding: 16,
          borderRadius: 22,
          backgroundColor: cardBg,
          borderWidth: 1,
          borderColor: cardBorder,
          alignItems: 'center',
          flexDirection: 'row',
          gap: 10,
        }}>
        <ActivityIndicator size="small" color="#0284C7" />
        <Text style={{ fontSize: 13, fontWeight: '600', color: textMuted }}>
          Preparing Field Operations Planning summary...
        </Text>
      </View>
    );
  }

  const distLabel =
    stats.totalTravelMeters > 0
      ? (formatDistance(stats.totalTravelMeters) ?? 'Unavailable')
      : '—';

  const spotlight = stats.spotlightOfficer;
  const spotlightOverloaded = (spotlight?.capacityUtilizationPercent ?? 0) > 100;
  const spotlightUrgent = (spotlight?.criticalAndSlaRiskCount ?? 0) > 0;
  const spotlightActive = (spotlight?.activeVisitsCount ?? 0) > 0;

  return (
    <>
      <View
        style={{
          borderRadius: 24,
          backgroundColor: cardBg,
          borderWidth: 1,
          borderColor: cardBorder,
          overflow: 'hidden',
          shadowColor: isDark ? '#000' : '#0284C7',
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: isDark ? 0.35 : 0.1,
          shadowRadius: 14,
          elevation: 5,
        }}>
        <LinearGradient
          colors={
            isDark
              ? ['rgba(2, 132, 199, 0.22)', 'rgba(13, 148, 136, 0.08)', 'rgba(15, 23, 42, 0)']
              : ['rgba(14, 165, 233, 0.12)', 'rgba(20, 184, 166, 0.04)', 'rgba(255, 255, 255, 0)']
          }
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ padding: 16 }}>
          {/* Header Row */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <LinearGradient
                colors={['#0284C7', '#0D9488']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Route size={19} color="#FFFFFF" strokeWidth={2.3} />
              </LinearGradient>
              <View style={{ flex: 1 }}>
                <Text
                  style={{ fontSize: 15, fontWeight: '800', color: textPrimary }}
                  numberOfLines={1}>
                  Field Operations Planning
                </Text>
                <Text
                  style={{ fontSize: 11, fontWeight: '600', color: textMuted }}
                  numberOfLines={1}>
                  {officers.length} supervised officer{officers.length === 1 ? '' : 's'} ·{' '}
                  {teamPlans?.planningDate ?? 'Today'}
                </Text>
              </View>
            </View>

            {stats.overloadedCount > 0 ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
                }}>
                <AlertTriangle size={11} color={isDark ? '#FCD34D' : '#B45309'} />
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color: isDark ? '#FCD34D' : '#B45309',
                  }}>
                  {stats.overloadedCount} Overloaded
                </Text>
              </View>
            ) : stats.totalActiveVisits > 0 ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: isDark ? 'rgba(16, 185, 129, 0.18)' : '#ECFDF5',
                }}>
                <Compass size={11} color={isDark ? '#6EE7B7' : '#047857'} />
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color: isDark ? '#6EE7B7' : '#047857',
                  }}>
                  {stats.totalActiveVisits} Live Visit{stats.totalActiveVisits > 1 ? 's' : ''}
                </Text>
              </View>
            ) : (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: isDark ? 'rgba(14, 165, 233, 0.18)' : '#E0F2FE',
                }}>
                <Users size={11} color={isDark ? '#7DD3FC' : '#0369A1'} />
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color: isDark ? '#7DD3FC' : '#0369A1',
                  }}>
                  Team Ready
                </Text>
              </View>
            )}
          </View>

          {/* Compact 4-Metric Team Grid */}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            <View
              style={{
                flex: 1,
                backgroundColor: subSurface,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: subBorder,
                paddingVertical: 8,
                paddingHorizontal: 9,
              }}>
              <Text
                style={{
                  fontSize: 15.5,
                  fontWeight: '900',
                  color: isDark ? '#4ADE80' : '#15803D',
                }}
                numberOfLines={1}>
                {stats.totalDone}/{stats.totalPlanned}
              </Text>
              <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
                Planned Done
              </Text>
            </View>

            <View
              style={{
                flex: 1,
                backgroundColor: subSurface,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: subBorder,
                paddingVertical: 8,
                paddingHorizontal: 9,
              }}>
              <Text
                style={{
                  fontSize: 15.5,
                  fontWeight: '900',
                  color: isDark ? '#7DD3FC' : '#0284C7',
                }}
                numberOfLines={1}>
                {stats.totalRemaining}
              </Text>
              <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
                Remaining
              </Text>
            </View>

            <View
              style={{
                flex: 1,
                backgroundColor: subSurface,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: subBorder,
                paddingVertical: 8,
                paddingHorizontal: 9,
              }}>
              <Text
                style={{
                  fontSize: 15.5,
                  fontWeight: '900',
                  color:
                    stats.totalSlaRisk > 0
                      ? isDark
                        ? '#FCA5A5'
                        : '#DC2626'
                      : textPrimary,
                }}
                numberOfLines={1}>
                {stats.totalSlaRisk}
              </Text>
              <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
                Urgent / SLA
              </Text>
            </View>

            <View
              style={{
                flex: 1,
                backgroundColor: subSurface,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: subBorder,
                paddingVertical: 8,
                paddingHorizontal: 9,
              }}>
              <Text
                style={{ fontSize: 14.5, fontWeight: '900', color: textPrimary }}
                numberOfLines={1}>
                {distLabel}
              </Text>
              <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
                Team Route
              </Text>
            </View>
          </View>

          {/* Team Completion & Shift Load Strip */}
          {officers.length > 0 && (
            <View style={{ marginTop: 10, gap: 5 }}>
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}>
                <Text style={{ fontSize: 10.5, fontWeight: '700', color: textMuted }}>
                  Daily Plan Completion ({stats.completionPct}%)
                </Text>
                <Text
                  style={{
                    fontSize: 10.5,
                    fontWeight: '800',
                    color:
                      stats.avgUtilization > 100
                        ? isDark
                          ? '#FCA5A5'
                          : '#DC2626'
                        : isDark
                          ? '#5EEAD4'
                          : '#0F766E',
                  }}>
                  Avg {stats.avgUtilization}% Shift Load
                </Text>
              </View>
              <View
                style={{
                  height: 6,
                  borderRadius: 999,
                  backgroundColor: subSurface,
                  borderWidth: 1,
                  borderColor: subBorder,
                  overflow: 'hidden',
                }}>
                <View
                  style={{
                    height: '100%',
                    width: `${stats.completionPct}%`,
                    backgroundColor: '#0D9488',
                    borderRadius: 999,
                  }}
                />
              </View>
            </View>
          )}

          {/* Secondary Operational Signal Pills */}
          {(stats.totalActiveVisits > 0 ||
            stats.totalEstWorkMins > 0 ||
            stats.totalDeferred > 0 ||
            stats.totalBlocked > 0 ||
            stats.totalAdjustments > 0) && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
              {stats.totalActiveVisits > 0 && (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    backgroundColor: isDark ? 'rgba(13, 148, 136, 0.2)' : '#CCFBF1',
                  }}>
                  <Navigation size={10} color={isDark ? '#5EEAD4' : '#0F766E'} />
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '700',
                      color: isDark ? '#5EEAD4' : '#0F766E',
                    }}>
                    {stats.totalActiveVisits} Active Site Visit
                    {stats.totalActiveVisits > 1 ? 's' : ''}
                  </Text>
                </View>
              )}

              {stats.totalEstWorkMins > 0 && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    backgroundColor: isDark ? 'rgba(56, 189, 248, 0.14)' : '#EFF6FF',
                  }}>
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '700',
                      color: isDark ? '#7DD3FC' : '#0369A1',
                    }}>
                    ~{formatMinutesAsCompactDuration(stats.totalEstWorkMins)} on-site load
                  </Text>
                </View>
              )}

              {stats.totalDeferred > 0 && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FEF3C7',
                  }}>
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '700',
                      color: isDark ? '#FCD34D' : '#B45309',
                    }}>
                    {stats.totalDeferred} Deferred
                  </Text>
                </View>
              )}

              {stats.totalBlocked > 0 && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    backgroundColor: isDark ? 'rgba(249, 115, 22, 0.18)' : '#FFEDD5',
                  }}>
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '700',
                      color: isDark ? '#FDBA74' : '#C2410C',
                    }}>
                    {stats.totalBlocked} Blocked
                  </Text>
                </View>
              )}

              {stats.totalAdjustments > 0 && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    backgroundColor: isDark ? 'rgba(139, 92, 246, 0.18)' : '#F5F3FF',
                  }}>
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '700',
                      color: isDark ? '#C4B5FD' : '#6D28D9',
                    }}>
                    {stats.totalAdjustments} Plan Update{stats.totalAdjustments > 1 ? 's' : ''}
                  </Text>
                </View>
              )}
            </View>
          )}

          {/* Spotlight Officer Card (Tap opens that officer directly) */}
          {spotlight ? (
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => openTeamConsole(String(spotlight.fieldOfficerId))}
              style={{
                marginTop: 10,
                padding: 10.5,
                borderRadius: 14,
                backgroundColor: spotlightOverloaded
                  ? isDark
                    ? 'rgba(245, 158, 11, 0.14)'
                    : '#FFFBEB'
                  : isDark
                    ? 'rgba(14, 165, 233, 0.12)'
                    : '#F0F9FF',
                borderWidth: 1,
                borderColor: spotlightOverloaded
                  ? isDark
                    ? 'rgba(245, 158, 11, 0.35)'
                    : '#FDE68A'
                  : isDark
                    ? 'rgba(56, 189, 248, 0.28)'
                    : '#BAE6FD',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 9,
              }}>
              {spotlightOverloaded || spotlightUrgent ? (
                <AlertTriangle size={15} color={isDark ? '#FCD34D' : '#D97706'} />
              ) : (
                <Sparkles size={15} color={isDark ? '#7DD3FC' : '#0284C7'} />
              )}
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color: spotlightOverloaded
                      ? isDark
                        ? '#FCD34D'
                        : '#B45309'
                      : isDark
                        ? '#7DD3FC'
                        : '#0369A1',
                  }}
                  numberOfLines={1}>
                  {spotlightOverloaded
                    ? 'CAPACITY ATTENTION NEEDED'
                    : spotlightUrgent
                      ? 'URGENT / SLA PRIORITY FOCUS'
                      : spotlightActive
                        ? 'LIVE FIELD ACTIVITY'
                        : 'OFFICER SPOTLIGHT'}{' '}
                  · {spotlight.capacityUtilizationPercent}% LOAD
                </Text>
                <Text
                  style={{ fontSize: 12.5, fontWeight: '700', color: textPrimary, marginTop: 1 }}
                  numberOfLines={1}>
                  {spotlight.fullName} — {spotlight.remainingWorkloadCount} remaining
                  {spotlight.criticalAndSlaRiskCount > 0
                    ? ` · ${spotlight.criticalAndSlaRiskCount} SLA risk`
                    : ''}
                </Text>
                <Text style={{ fontSize: 11, color: textMuted }} numberOfLines={1}>
                  {spotlightActive
                    ? 'Active site visit in progress — tap to inspect plan & guide'
                    : spotlight.estimatedWorkMinutes > 0
                      ? `Est. ${formatMinutesAsCompactDuration(spotlight.estimatedWorkMinutes)} on-site · tap to review`
                      : 'Tap to inspect daily sequence & activity timeline'}
                </Text>
              </View>
            </TouchableOpacity>
          ) : (
            <View
              style={{
                marginTop: 10,
                padding: 10,
                borderRadius: 14,
                backgroundColor: subSurface,
                borderWidth: 1,
                borderColor: subBorder,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
              }}>
              <CheckCircle2 size={15} color={isDark ? '#4ADE80' : '#16A34A'} />
              <Text style={{ fontSize: 12, fontWeight: '600', color: textMuted, flex: 1 }}>
                No approved Field Officers assigned under your supervision yet.
              </Text>
            </View>
          )}

          {/* Primary Gradient CTA */}
          <TouchableOpacity
            onPress={() => openTeamConsole(null)}
            activeOpacity={0.85}
            style={{ marginTop: 12, borderRadius: 14, overflow: 'hidden' }}>
            <LinearGradient
              colors={['#0284C7', '#0D9488']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{
                paddingVertical: 11,
                paddingHorizontal: 14,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}>
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' }}>
                Manage Team Work Plans
              </Text>
              <ArrowRight size={16} color="#FFFFFF" strokeWidth={2.5} />
            </LinearGradient>
          </TouchableOpacity>
        </LinearGradient>
      </View>

      <UnitOfficerPlanningModal
        key={modalSessionKey}
        visible={modalVisible}
        userId={userId}
        initialOfficerId={initialOfficerId}
        onClose={() => {
          setModalVisible(false);
          setInitialOfficerId(null);
        }}
        onOpenIssue={onOpenIssue}
      />
    </>
  );
}
