import React from 'react';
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
  RefreshCw,
  Route,
  Sparkles,
} from 'lucide-react-native';
import { useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import { formatDistance } from 'lib/location';
import { PLANNING_MODES, PlanningMode } from 'lib/taskPriorityConfig';
import { formatMinutesAsCompactDuration } from 'lib/taskPlanningUtils';

interface SmartWorkPlannerCardProps {
  userId?: string;
  onOpenPlanner: () => void;
}

export default function SmartWorkPlannerCard({
  userId,
  onOpenPlanner,
}: SmartWorkPlannerCardProps) {
  const isDark = useColorScheme() === 'dark';
  const tzOffset = React.useMemo(() => -new Date().getTimezoneOffset(), []);

  const planData = useQuery(
    api.workPlans.getFieldOfficerDailyPlan,
    userId
      ? {
          userId: userId as Id<'users'>,
          timezoneOffsetMinutes: tzOffset,
        }
      : 'skip'
  );

  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(45, 212, 191, 0.25)' : '#CCFBF1';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const subBorder = isDark ? '#334155' : '#E2E8F0';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  if (planData === undefined) {
    return (
      <View
        style={{
          marginHorizontal: 16,
          marginTop: 14,
          padding: 16,
          borderRadius: 22,
          backgroundColor: cardBg,
          borderWidth: 1,
          borderColor: cardBorder,
          alignItems: 'center',
          flexDirection: 'row',
          gap: 10,
        }}>
        <ActivityIndicator size="small" color="#0D9488" />
        <Text style={{ fontSize: 13, fontWeight: '600', color: textMuted }}>
          Preparing Smart Work Planner summary...
        </Text>
      </View>
    );
  }

  const summary = planData?.summary;
  const modeInfo = PLANNING_MODES[(planData?.mode ?? 'balanced') as PlanningMode];
  const recommended = planData?.activeVisitTask ?? planData?.recommendedUpcomingTask ?? planData?.recommendedNextTask;
  const distMeters =
    typeof summary?.estimatedRoadDistanceMeters === 'number'
      ? summary.estimatedRoadDistanceMeters
      : (summary?.estimatedStraightLineDistanceMeters ?? 0);
  const distLabel = distMeters > 0 ? (formatDistance(distMeters) ?? 'Unavailable') : '—';
  const travelTag =
    distMeters > 0
      ? summary?.travelEstimateSource === 'google_routes'
        ? 'Road Est.'
        : 'Straight-line'
      : 'Distance';

  return (
    <View
      style={{
        marginHorizontal: 16,
        marginTop: 14,
        borderRadius: 24,
        backgroundColor: cardBg,
        borderWidth: 1,
        borderColor: cardBorder,
        overflow: 'hidden',
        shadowColor: isDark ? '#000' : '#0D9488',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: isDark ? 0.35 : 0.1,
        shadowRadius: 14,
        elevation: 5,
      }}>
      {/* Subtle Top Emerald Strip */}
      <LinearGradient
        colors={isDark ? ['rgba(13, 148, 136, 0.22)', 'rgba(15, 23, 42, 0)'] : ['rgba(20, 184, 166, 0.12)', 'rgba(255, 255, 255, 0)']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: 16 }}>
        {/* Header Row */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            <LinearGradient
              colors={['#0D9488', '#059669']}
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
              <Text style={{ fontSize: 15, fontWeight: '800', color: textPrimary }} numberOfLines={1}>
                Smart Work Planner
              </Text>
              <Text style={{ fontSize: 11, fontWeight: '600', color: textMuted }} numberOfLines={1}>
                {planData?.planningDate} · {modeInfo.label}
                {planData?.hasPersistedPlan ? '' : ' (Preview)'}
              </Text>
            </View>
          </View>

          {planData?.needsRecalculation ? (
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
              <RefreshCw size={11} color={isDark ? '#FCD34D' : '#B45309'} />
              <Text style={{ fontSize: 10, fontWeight: '800', color: isDark ? '#FCD34D' : '#B45309' }}>
                Update Ready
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
                backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5',
              }}>
              <Compass size={11} color={isDark ? '#6EE7B7' : '#047857'} />
              <Text style={{ fontSize: 10, fontWeight: '800', color: isDark ? '#6EE7B7' : '#047857' }}>
                {summary?.actionableCount ?? 0} Active
              </Text>
            </View>
          )}
        </View>

        {/* Compact 4-Metric Workload Grid */}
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
            <Text style={{ fontSize: 16, fontWeight: '900', color: isDark ? '#5EEAD4' : '#0F766E' }}>
              {summary?.remainingCount ?? 0}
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
            <Text style={{ fontSize: 16, fontWeight: '900', color: isDark ? '#4ADE80' : '#15803D' }}>
              {summary?.completedTodayCount ?? 0}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              Done Today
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
                fontSize: 16,
                fontWeight: '900',
                color:
                  (summary?.slaCriticalCount ?? 0) > 0
                    ? isDark
                      ? '#FCA5A5'
                      : '#DC2626'
                    : textPrimary,
              }}>
              {summary?.slaCriticalCount ?? 0}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              SLA Critical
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
            <Text style={{ fontSize: 15, fontWeight: '900', color: textPrimary }} numberOfLines={1}>
              {distLabel}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              {travelTag}
            </Text>
          </View>
        </View>

        {/* Secondary Signals Row: High Priority / Rework / Est. Travel */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
          {(summary?.highPriorityCount ?? 0) > 0 && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 999,
                backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEF2F2',
              }}>
              <AlertTriangle size={11} color={isDark ? '#FCA5A5' : '#DC2626'} />
              <Text style={{ fontSize: 10.5, fontWeight: '700', color: isDark ? '#FCA5A5' : '#B91C1C' }}>
                {summary?.highPriorityCount} High Priority
              </Text>
            </View>
          )}
          {(summary?.reworkCount ?? 0) > 0 && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 999,
                backgroundColor: isDark ? 'rgba(249, 115, 22, 0.18)' : '#FFEDD5',
              }}>
              <Text style={{ fontSize: 10.5, fontWeight: '700', color: isDark ? '#FDBA74' : '#C2410C' }}>
                {summary?.reworkCount} Rework Required
              </Text>
            </View>
          )}
          {(summary?.estimatedTravelMinutes ?? 0) > 0 && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 999,
                backgroundColor: isDark ? 'rgba(56, 189, 248, 0.14)' : '#EFF6FF',
              }}>
              <Navigation size={10} color={isDark ? '#7DD3FC' : '#0369A1'} />
              <Text style={{ fontSize: 10.5, fontWeight: '700', color: isDark ? '#7DD3FC' : '#0369A1' }}>
                ~{formatMinutesAsCompactDuration(summary?.estimatedTravelMinutes)} travel
              </Text>
            </View>
          )}
        </View>

        {/* Recommended Next Issue */}
        {recommended ? (
          <View
            style={{
              marginTop: 10,
              padding: 10,
              borderRadius: 14,
              backgroundColor: isDark ? 'rgba(13, 148, 136, 0.12)' : '#F0FDFA',
              borderWidth: 1,
              borderColor: isDark ? 'rgba(45, 212, 191, 0.28)' : '#99F6E4',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}>
            <Sparkles size={15} color={isDark ? '#5EEAD4' : '#0D9488'} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 10, fontWeight: '800', color: isDark ? '#5EEAD4' : '#0F766E' }}>
                {recommended.hasActiveVisit ? 'ACTIVE SITE VISIT' : 'RECOMMENDED NEXT'} · #
                {recommended.issueCode}
              </Text>
              <Text
                style={{ fontSize: 12.5, fontWeight: '700', color: textPrimary, marginTop: 1 }}
                numberOfLines={1}>
                {recommended.title}
              </Text>
              {Array.isArray(recommended.recommendationReasons) &&
                recommended.recommendationReasons.length > 0 && (
                  <Text style={{ fontSize: 11, color: textMuted }} numberOfLines={1}>
                    {recommended.recommendationReasons[0]}
                  </Text>
                )}
            </View>
          </View>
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
              No remaining actionable tasks queued for today.
            </Text>
          </View>
        )}

        {/* Primary CTA */}
        <TouchableOpacity
          onPress={onOpenPlanner}
          activeOpacity={0.85}
          style={{ marginTop: 12, borderRadius: 14, overflow: 'hidden' }}>
          <LinearGradient
            colors={['#0D9488', '#059669']}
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
              View Work Plan
            </Text>
            <ArrowRight size={16} color="#FFFFFF" strokeWidth={2.5} />
          </LinearGradient>
        </TouchableOpacity>
      </LinearGradient>
    </View>
  );
}
