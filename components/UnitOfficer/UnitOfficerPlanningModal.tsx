import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Info,
  MapPin,
  MessageSquare,
  Navigation,
  Pin,
  PinOff,
  RotateCcw,
  Route,
  Send,
  ShieldCheck,
  Star,
  Users,
  Wrench,
  X,
} from 'lucide-react-native';
import { useMutation, useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import { formatDistance } from 'lib/location';
import { getVisitOutcomeLabel, getVisitPurposeLabel } from 'lib/siteVisitConfig';
import {
  formatActivityTimestamp,
  formatCategoryLabel,
  formatMinutesAsCompactDuration,
  formatSlaCountdownCompact,
  getPlanActionDisplayMeta,
  PlanActivityFilterKey,
} from 'lib/taskPlanningUtils';
import { normalizeIssuePriorityKey, PLANNING_MODES, PlanningMode } from 'lib/taskPriorityConfig';

interface UnitOfficerPlanningModalProps {
  visible: boolean;
  userId?: Id<'users'>;
  initialOfficerId?: string | null;
  onClose: () => void;
  onOpenIssue?: (issueId: string) => void;
}

type TeamFilterKey = 'all' | 'overloaded' | 'active_visits' | 'sla_risk';
type DetailSectionFilterKey = 'all' | 'visits' | 'sequence' | 'activity' | 'guidance';

const EMPTY_OFFICERS: any[] = [];
const EMPTY_STOPS: any[] = [];
const EMPTY_VISITS: any[] = [];
const EMPTY_ADJUSTMENTS: any[] = [];
const EMPTY_GUIDANCE: any[] = [];

const ACTIVITY_FILTERS: { key: PlanActivityFilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'reordering', label: 'Reordering' },
  { key: 'pinning', label: 'Pinning' },
  { key: 'duration', label: 'Duration' },
  { key: 'deferrals', label: 'Deferrals' },
];

export default function UnitOfficerPlanningModal({
  visible,
  userId,
  initialOfficerId = null,
  onClose,
  onOpenIssue,
}: UnitOfficerPlanningModalProps) {
  const isDark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();
  const tzOffset = useMemo(() => -new Date().getTimezoneOffset(), []);
  const detailScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const [selectedOfficerId, setSelectedOfficerId] = useState<string | null>(initialOfficerId);
  const [teamFilter, setTeamFilter] = useState<TeamFilterKey>('all');
  const [detailSection, setDetailSection] = useState<DetailSectionFilterKey>('all');
  const [showPlanDetails, setShowPlanDetails] = useState(false);
  const [showAllActivities, setShowAllActivities] = useState(false);
  const [activityFilter, setActivityFilter] = useState<PlanActivityFilterKey>('all');

  const [guidanceAction, setGuidanceAction] = useState<
    'prioritize' | 'sequence_change' | 'instruction'
  >('instruction');
  const [guidanceIssueId, setGuidanceIssueId] = useState<string | null>(null);
  const [guidanceText, setGuidanceText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [guidanceFeedback, setGuidanceFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const plansData = useQuery(
    api.workPlans.getUnitOfficerFieldPlans,
    visible && userId
      ? {
          userId,
          timezoneOffsetMinutes: tzOffset,
        }
      : 'skip'
  );

  const addGuidance = useMutation(api.workPlans.addUnitOfficerPlanGuidance);

  const officersList = plansData?.officers ?? EMPTY_OFFICERS;

  const teamStats = useMemo(() => {
    let totalPlanned = 0;
    let totalDone = 0;
    let activeVisits = 0;
    let slaRisk = 0;
    let overloaded = 0;
    let activeVisitOfficers = 0;
    let slaRiskOfficers = 0;

    for (const fo of officersList) {
      totalPlanned += fo.plannedTasksCount ?? 0;
      totalDone += fo.completedPlannedCount ?? 0;
      activeVisits += fo.activeVisitsCount ?? 0;
      slaRisk += fo.criticalAndSlaRiskCount ?? 0;
      if ((fo.capacityUtilizationPercent ?? 0) > 100) overloaded += 1;
      if ((fo.activeVisitsCount ?? 0) > 0) activeVisitOfficers += 1;
      if ((fo.criticalAndSlaRiskCount ?? 0) > 0) slaRiskOfficers += 1;
    }

    return {
      totalPlanned,
      totalDone,
      activeVisits,
      slaRisk,
      overloaded,
      activeVisitOfficers,
      slaRiskOfficers,
    };
  }, [officersList]);

  const filteredOfficers = useMemo(() => {
    if (teamFilter === 'overloaded') {
      return officersList.filter((o: any) => (o.capacityUtilizationPercent ?? 0) > 100);
    }
    if (teamFilter === 'active_visits') {
      return officersList.filter((o: any) => (o.activeVisitsCount ?? 0) > 0);
    }
    if (teamFilter === 'sla_risk') {
      return officersList.filter((o: any) => (o.criticalAndSlaRiskCount ?? 0) > 0);
    }
    return officersList;
  }, [officersList, teamFilter]);

  const selectedOfficer = useMemo(() => {
    if (!selectedOfficerId || officersList.length === 0) return null;
    return (
      officersList.find((o: any) => String(o.fieldOfficerId) === String(selectedOfficerId)) ?? null
    );
  }, [officersList, selectedOfficerId]);

  const selectedOrderedStops = selectedOfficer?.orderedStops ?? EMPTY_STOPS;
  const selectedVisits = selectedOfficer?.recordedVisitsToday ?? EMPTY_VISITS;
  const selectedManualAdjustments = selectedOfficer?.manualAdjustments ?? EMPTY_ADJUSTMENTS;
  const selectedSentGuidance = selectedOfficer?.unitOfficerGuidance ?? EMPTY_GUIDANCE;

  const selectedGuidanceStop = useMemo(() => {
    if (!guidanceIssueId || selectedOrderedStops.length === 0) return null;
    return (
      selectedOrderedStops.find((s: any) => String(s.issueId) === String(guidanceIssueId)) ?? null
    );
  }, [guidanceIssueId, selectedOrderedStops]);

  const filteredAdjustments = useMemo(() => {
    if (activityFilter === 'all') return selectedManualAdjustments;
    return selectedManualAdjustments.filter(
      (adj: any) => getPlanActionDisplayMeta(adj.action).filterGroup === activityFilter
    );
  }, [activityFilter, selectedManualAdjustments]);

  const visibleAdjustments = useMemo(
    () => (showAllActivities ? filteredAdjustments : filteredAdjustments.slice(0, 5)),
    [filteredAdjustments, showAllActivities]
  );

  const bgMain = isDark ? '#020617' : '#F8FAFC';
  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const borderCol = isDark ? '#1E293B' : '#E2E8F0';
  const subSurface = isDark ? '#1E293B' : '#F1F5F9';
  const subBorder = isDark ? '#334155' : '#E2E8F0';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  const handleBackOrClose = () => {
    if (selectedOfficer) {
      setSelectedOfficerId(null);
      setDetailSection('all');
      setGuidanceIssueId(null);
      setGuidanceFeedback(null);
      setShowAllActivities(false);
      setActivityFilter('all');
      setShowPlanDetails(false);
      return;
    }
    onClose();
  };

  const handleSelectOfficer = (officerId: string) => {
    setSelectedOfficerId(officerId);
    setDetailSection('all');
    setGuidanceIssueId(null);
    setGuidanceFeedback(null);
    setShowAllActivities(false);
    setActivityFilter('all');
    setShowPlanDetails(false);
  };

  const handleSelectStopForGuidance = (issueId: string, currentlySelected: boolean) => {
    if (currentlySelected) {
      setGuidanceIssueId(null);
      return;
    }
    setGuidanceIssueId(issueId);
    if (detailSection !== 'all' && detailSection !== 'guidance') {
      setDetailSection('all');
    }
    setTimeout(() => {
      detailScrollRef.current?.scrollToEnd({ animated: true });
    }, 120);
  };

  const handleSendGuidance = async () => {
    if (!userId || !selectedOfficer || isSending) return;
    const msg = guidanceText.trim();
    if (msg.length < 3) {
      setGuidanceFeedback({
        type: 'error',
        message: 'Enter a clear planning instruction (minimum 3 characters).',
      });
      return;
    }
    setIsSending(true);
    setGuidanceFeedback(null);
    try {
      await addGuidance({
        userId,
        fieldOfficerId: selectedOfficer.fieldOfficerId as Id<'fieldOfficers'>,
        issueId: guidanceIssueId ? (guidanceIssueId as Id<'issues'>) : undefined,
        suggestedAction: guidanceAction,
        message: msg,
        timezoneOffsetMinutes: tzOffset,
      });
      setGuidanceText('');
      setGuidanceIssueId(null);
      setGuidanceFeedback({
        type: 'success',
        message: `Advisory planning guidance sent to ${selectedOfficer.fullName}.`,
      });
    } catch (err: any) {
      setGuidanceFeedback({
        type: 'error',
        message: err?.message || 'Unable to send operational guidance. Please try again.',
      });
    } finally {
      setIsSending(false);
    }
  };

  const renderTimelineIcon = (action: string, color: string) => {
    const key = String(action || '').toLowerCase();
    if (key === 'move_up') return <ArrowUp size={14} color={color} />;
    if (key === 'move_down') return <ArrowDown size={14} color={color} />;
    if (key === 'pin') return <Pin size={14} color={color} />;
    if (key === 'unpin') return <PinOff size={14} color={color} />;
    if (key === 'set_duration') return <Wrench size={14} color={color} />;
    if (key.includes('defer')) return <Ban size={14} color={color} />;
    if (key === 'restore_recommended') return <RotateCcw size={14} color={color} />;
    return <Clock size={14} color={color} />;
  };

  const renderPriorityBadge = (priorityRaw?: string) => {
    const key = normalizeIssuePriorityKey(priorityRaw);
    const palette: Record<string, { bg: string; text: string; label: string }> = {
      critical: {
        bg: isDark ? 'rgba(239, 68, 68, 0.22)' : '#FEE2E2',
        text: isDark ? '#FCA5A5' : '#DC2626',
        label: 'CRITICAL',
      },
      high: {
        bg: isDark ? 'rgba(249, 115, 22, 0.2)' : '#FFEDD5',
        text: isDark ? '#FDBA74' : '#EA580C',
        label: 'HIGH',
      },
      medium: {
        bg: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
        text: isDark ? '#FCD34D' : '#B45309',
        label: 'MEDIUM',
      },
      low: {
        bg: isDark ? 'rgba(148, 163, 184, 0.2)' : '#F1F5F9',
        text: isDark ? '#CBD5E1' : '#475569',
        label: 'LOW',
      },
    };
    const p = palette[key] ?? palette.medium;
    return (
      <View
        style={{
          paddingHorizontal: 7,
          paddingVertical: 2.5,
          borderRadius: 999,
          backgroundColor: p.bg,
        }}>
        <Text style={{ fontSize: 9.5, fontWeight: '800', color: p.text }}>{p.label}</Text>
      </View>
    );
  };

  const getInitials = (name?: string) => {
    const parts = String(name || 'FO')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return 'FO';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  };

  const officerUtilPct = selectedOfficer?.capacityUtilizationPercent ?? 0;
  const officerCapacityTotal = selectedOfficer?.workdayCapacityMinutes ?? 450;
  const officerPlannedTotal =
    (selectedOfficer?.estimatedWorkMinutes ?? 0) + (selectedOfficer?.estimatedTravelMinutes ?? 0);
  const officerRemainingCap = Math.max(0, officerCapacityTotal - officerPlannedTotal);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleBackOrClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: bgMain }} edges={['top', 'bottom']}>
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          {/* Gradient Hero Header matching Field Officer Planner aesthetic */}
          <LinearGradient
            colors={isDark ? ['#0F172A', '#0C4A6E'] : ['#0284C7', '#0D9488']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14, gap: 12 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}>
              {selectedOfficer ? (
                <TouchableOpacity
                  onPress={handleBackOrClose}
                  accessibilityLabel="Back to field officers"
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 12,
                    backgroundColor: 'rgba(255,255,255,0.16)',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <ArrowLeft size={20} color="#FFFFFF" />
                </TouchableOpacity>
              ) : (
                <View
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 12,
                    backgroundColor: 'rgba(255,255,255,0.18)',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <Users size={19} color="#FFFFFF" strokeWidth={2.2} />
                </View>
              )}

              <View style={{ flex: 1 }}>
                <Text
                  style={{ fontSize: 16.5, fontWeight: '900', color: '#FFFFFF' }}
                  numberOfLines={1}>
                  {selectedOfficer ? selectedOfficer.fullName : 'Field Operations Planning'}
                </Text>
                <Text
                  style={{ fontSize: 11.5, fontWeight: '600', color: 'rgba(255,255,255,0.88)' }}
                  numberOfLines={1}>
                  {plansData?.planningDate ?? 'Today'} ·{' '}
                  {selectedOfficer
                    ? `${PLANNING_MODES[(selectedOfficer.planningMode ?? 'balanced') as PlanningMode].label} · ${formatCategoryLabel(selectedOfficer.department)}`
                    : `${officersList.length} Supervised Officer${officersList.length === 1 ? '' : 's'}`}
                </Text>
              </View>

              {selectedOfficer ? (
                <TouchableOpacity
                  onPress={() => setShowPlanDetails((p) => !p)}
                  accessibilityLabel="Toggle plan technical details"
                  style={{
                    paddingHorizontal: 10,
                    height: 36,
                    borderRadius: 11,
                    backgroundColor: 'rgba(255,255,255,0.18)',
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                  }}>
                  <Info size={14} color="#FFFFFF" />
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#FFFFFF' }}>
                    Details
                  </Text>
                  {showPlanDetails ? (
                    <ChevronUp size={13} color="#FFFFFF" />
                  ) : (
                    <ChevronDown size={13} color="#FFFFFF" />
                  )}
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  onPress={onClose}
                  accessibilityLabel="Close Field Operations Planning"
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 12,
                    backgroundColor: 'rgba(255,255,255,0.18)',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <X size={19} color="#FFFFFF" />
                </TouchableOpacity>
              )}
            </View>

            {/* Frosted Team KPI Ribbon inside Hero when browsing Team Overview */}
            {!selectedOfficer && plansData !== undefined && officersList.length > 0 && (
              <View
                style={{
                  flexDirection: 'row',
                  borderRadius: 14,
                  backgroundColor: 'rgba(255,255,255,0.14)',
                  paddingVertical: 8,
                  paddingHorizontal: 10,
                }}>
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text style={{ fontSize: 14.5, fontWeight: '900', color: '#FFFFFF' }}>
                    {teamStats.totalDone}/{teamStats.totalPlanned}
                  </Text>
                  <Text
                    style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.82)' }}>
                    Planned Done
                  </Text>
                </View>
                <View
                  style={{
                    width: 1,
                    backgroundColor: 'rgba(255,255,255,0.2)',
                    marginVertical: 2,
                  }}
                />
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text style={{ fontSize: 14.5, fontWeight: '900', color: '#FFFFFF' }}>
                    {teamStats.activeVisits}
                  </Text>
                  <Text
                    style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.82)' }}>
                    Live Visits
                  </Text>
                </View>
                <View
                  style={{
                    width: 1,
                    backgroundColor: 'rgba(255,255,255,0.2)',
                    marginVertical: 2,
                  }}
                />
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text style={{ fontSize: 14.5, fontWeight: '900', color: '#FFFFFF' }}>
                    {teamStats.slaRisk}
                  </Text>
                  <Text
                    style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.82)' }}>
                    Urgent / SLA
                  </Text>
                </View>
                <View
                  style={{
                    width: 1,
                    backgroundColor: 'rgba(255,255,255,0.2)',
                    marginVertical: 2,
                  }}
                />
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text style={{ fontSize: 14.5, fontWeight: '900', color: '#FFFFFF' }}>
                    {teamStats.overloaded}
                  </Text>
                  <Text
                    style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.82)' }}>
                    Overloaded
                  </Text>
                </View>
              </View>
            )}
          </LinearGradient>

          {plansData === undefined ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
              <ActivityIndicator size="large" color="#0284C7" />
              <Text style={{ fontSize: 13, fontWeight: '600', color: textMuted }}>
                Loading team daily work plans...
              </Text>
            </View>
          ) : !selectedOfficer ? (
            <ScrollView
              contentContainerStyle={{
                padding: 16,
                gap: 12,
                paddingBottom: Math.max(28, insets.bottom + 16),
              }}>
              {/* Team Quick Filter Pills */}
              {officersList.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 7, paddingVertical: 2 }}>
                  {(
                    [
                      { key: 'all', label: `All (${officersList.length})` },
                      { key: 'overloaded', label: `Overloaded (${teamStats.overloaded})` },
                      {
                        key: 'active_visits',
                        label: `Active Visits (${teamStats.activeVisitOfficers})`,
                      },
                      { key: 'sla_risk', label: `Urgent / SLA (${teamStats.slaRiskOfficers})` },
                    ] as { key: TeamFilterKey; label: string }[]
                  ).map((f) => {
                    const active = teamFilter === f.key;
                    return (
                      <TouchableOpacity
                        key={f.key}
                        onPress={() => setTeamFilter(f.key)}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 7,
                          borderRadius: 999,
                          backgroundColor: active ? '#0284C7' : cardBg,
                          borderWidth: 1,
                          borderColor: active ? '#0284C7' : borderCol,
                        }}>
                        <Text
                          style={{
                            fontSize: 11.5,
                            fontWeight: '800',
                            color: active ? '#FFFFFF' : textPrimary,
                          }}>
                          {f.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}

              {officersList.length === 0 ? (
                <View
                  style={{
                    padding: 24,
                    borderRadius: 20,
                    backgroundColor: cardBg,
                    borderWidth: 1,
                    borderColor: borderCol,
                    alignItems: 'center',
                    gap: 8,
                  }}>
                  <Users size={28} color={textMuted} />
                  <Text style={{ fontSize: 15, fontWeight: '800', color: textPrimary }}>
                    No Supervised Field Officers
                  </Text>
                  <Text style={{ fontSize: 12.5, textAlign: 'center', color: textMuted }}>
                    Approved Field Officers under your supervision will appear here.
                  </Text>
                </View>
              ) : filteredOfficers.length === 0 ? (
                <View
                  style={{
                    padding: 20,
                    borderRadius: 18,
                    backgroundColor: cardBg,
                    borderWidth: 1,
                    borderColor: borderCol,
                    alignItems: 'center',
                    gap: 10,
                  }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: textMuted }}>
                    No Field Officers match the selected filter.
                  </Text>
                  <TouchableOpacity
                    onPress={() => setTeamFilter('all')}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      borderRadius: 10,
                      backgroundColor: subSurface,
                    }}>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: '#0284C7' }}>
                      Show All Officers
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                filteredOfficers.map((fo: any) => {
                  const utilPct = fo.capacityUtilizationPercent ?? 0;
                  const overloaded = utilPct > 100;
                  const highLoad = utilPct > 80 && !overloaded;
                  const activeOrTodayVisits = (fo.recordedVisitsToday ?? []).length;
                  const hasActive = (fo.activeVisitsCount ?? 0) > 0;
                  const modeInfo =
                    PLANNING_MODES[(fo.planningMode ?? 'balanced') as PlanningMode];
                  const barColor = overloaded ? '#DC2626' : highLoad ? '#D97706' : '#0D9488';

                  return (
                    <TouchableOpacity
                      key={String(fo.fieldOfficerId)}
                      onPress={() => handleSelectOfficer(String(fo.fieldOfficerId))}
                      activeOpacity={0.85}
                      style={{
                        borderRadius: 20,
                        backgroundColor: cardBg,
                        borderWidth: hasActive || overloaded ? 1.5 : 1,
                        borderColor: overloaded
                          ? isDark
                            ? 'rgba(245,158,11,0.5)'
                            : '#FDBA74'
                          : hasActive
                            ? isDark
                              ? 'rgba(13,148,136,0.5)'
                              : '#5EEAD4'
                            : borderCol,
                        padding: 15,
                        gap: 11,
                        shadowColor: hasActive ? '#0D9488' : '#000',
                        shadowOffset: { width: 0, height: 3 },
                        shadowOpacity: isDark ? 0.25 : 0.05,
                        shadowRadius: 8,
                        elevation: 2,
                      }}>
                      {/* Officer Header with Initials Avatar + Live Dot + Load Pill */}
                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                        }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                          <View style={{ position: 'relative' }}>
                            <View
                              style={{
                                width: 42,
                                height: 42,
                                borderRadius: 14,
                                backgroundColor: hasActive
                                  ? isDark
                                    ? 'rgba(13,148,136,0.22)'
                                    : '#CCFBF1'
                                  : isDark
                                    ? 'rgba(14,165,233,0.18)'
                                    : '#E0F2FE',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}>
                              <Text
                                style={{
                                  fontSize: 14.5,
                                  fontWeight: '900',
                                  color: hasActive
                                    ? isDark
                                      ? '#5EEAD4'
                                      : '#0F766E'
                                    : isDark
                                      ? '#7DD3FC'
                                      : '#0284C7',
                                }}>
                                {getInitials(fo.fullName)}
                              </Text>
                            </View>
                            {hasActive && (
                              <View
                                style={{
                                  position: 'absolute',
                                  right: -2,
                                  bottom: -2,
                                  width: 12,
                                  height: 12,
                                  borderRadius: 6,
                                  backgroundColor: '#10B981',
                                  borderWidth: 2,
                                  borderColor: cardBg,
                                }}
                              />
                            )}
                          </View>

                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text
                                style={{ fontSize: 15, fontWeight: '800', color: textPrimary }}
                                numberOfLines={1}>
                                {fo.fullName}
                              </Text>
                              {typeof fo.rating === 'number' && fo.rating > 0 && (
                                <View
                                  style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 2,
                                    paddingHorizontal: 5,
                                    paddingVertical: 1.5,
                                    borderRadius: 999,
                                    backgroundColor: isDark
                                      ? 'rgba(245,158,11,0.18)'
                                      : '#FEF3C7',
                                  }}>
                                  <Star size={9} color="#F59E0B" fill="#F59E0B" />
                                  <Text
                                    style={{
                                      fontSize: 9.5,
                                      fontWeight: '800',
                                      color: isDark ? '#FCD34D' : '#B45309',
                                    }}>
                                    {fo.rating.toFixed(1)}
                                  </Text>
                                </View>
                              )}
                            </View>
                            <Text style={{ fontSize: 11.5, color: textMuted }} numberOfLines={1}>
                              {formatCategoryLabel(fo.department)} · {fo.city} · {modeInfo.shortLabel}
                            </Text>
                          </View>
                        </View>

                        <View
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 4.5,
                            borderRadius: 10,
                            backgroundColor: overloaded
                              ? isDark
                                ? 'rgba(239,68,68,0.2)'
                                : '#FEE2E2'
                              : highLoad
                                ? isDark
                                  ? 'rgba(245,158,11,0.2)'
                                  : '#FEF3C7'
                                : isDark
                                  ? 'rgba(13,148,136,0.2)'
                                  : '#ECFDF5',
                          }}>
                          <Text
                            style={{
                              fontSize: 11,
                              fontWeight: '900',
                              color: overloaded
                                ? isDark
                                  ? '#FCA5A5'
                                  : '#DC2626'
                                : highLoad
                                  ? isDark
                                    ? '#FCD34D'
                                    : '#B45309'
                                  : isDark
                                    ? '#5EEAD4'
                                    : '#047857',
                            }}>
                            {utilPct}% Load
                          </Text>
                        </View>
                      </View>

                      {/* Inline Capacity Progress Bar */}
                      <View
                        style={{
                          height: 6,
                          borderRadius: 999,
                          backgroundColor: subSurface,
                          overflow: 'hidden',
                        }}>
                        <View
                          style={{
                            height: '100%',
                            width: `${Math.min(100, Math.max(0, utilPct))}%`,
                            backgroundColor: barColor,
                            borderRadius: 999,
                          }}
                        />
                      </View>

                      {/* 4 Bordered Sub-Metric Tiles */}
                      <View style={{ flexDirection: 'row', gap: 7 }}>
                        <View
                          style={{
                            flex: 1,
                            padding: 8,
                            borderRadius: 11,
                            backgroundColor: subSurface,
                            borderWidth: 1,
                            borderColor: subBorder,
                          }}>
                          <Text style={{ fontSize: 14.5, fontWeight: '900', color: textPrimary }}>
                            {fo.plannedTasksCount}
                          </Text>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }}>
                            Planned
                          </Text>
                        </View>
                        <View
                          style={{
                            flex: 1,
                            padding: 8,
                            borderRadius: 11,
                            backgroundColor: subSurface,
                            borderWidth: 1,
                            borderColor: subBorder,
                          }}>
                          <Text
                            style={{
                              fontSize: 14.5,
                              fontWeight: '900',
                              color: isDark ? '#4ADE80' : '#16A34A',
                            }}>
                            {fo.completedPlannedCount}
                          </Text>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }}>
                            Done
                          </Text>
                        </View>
                        <View
                          style={{
                            flex: 1,
                            padding: 8,
                            borderRadius: 11,
                            backgroundColor: subSurface,
                            borderWidth: 1,
                            borderColor: subBorder,
                          }}>
                          <Text
                            style={{
                              fontSize: 14.5,
                              fontWeight: '900',
                              color:
                                fo.criticalAndSlaRiskCount > 0
                                  ? isDark
                                    ? '#FCA5A5'
                                    : '#DC2626'
                                  : textPrimary,
                            }}>
                            {fo.criticalAndSlaRiskCount}
                          </Text>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }}>
                            Urgent / SLA
                          </Text>
                        </View>
                        <View
                          style={{
                            flex: 1,
                            padding: 8,
                            borderRadius: 11,
                            backgroundColor: subSurface,
                            borderWidth: 1,
                            borderColor: subBorder,
                          }}>
                          <Text
                            style={{ fontSize: 13.5, fontWeight: '900', color: textPrimary }}
                            numberOfLines={1}>
                            {fo.estimatedTravelMeters > 0
                              ? formatDistance(fo.estimatedTravelMeters)
                              : '—'}
                          </Text>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }}>
                            Est. Travel
                          </Text>
                        </View>
                      </View>

                      {/* Footer Signal Row + Inspect Cue */}
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, flex: 1 }}>
                          <Text style={{ fontSize: 11.5, color: textMuted }}>
                            {fo.remainingWorkloadCount} remaining (~
                            {formatMinutesAsCompactDuration(fo.estimatedWorkMinutes)})
                          </Text>
                          <Text
                            style={{
                              fontSize: 11.5,
                              fontWeight: hasActive ? '800' : '600',
                              color: hasActive
                                ? isDark
                                  ? '#5EEAD4'
                                  : '#0D9488'
                                : textMuted,
                            }}>
                            ·{' '}
                            {hasActive
                              ? 'Active visit ongoing'
                              : `${activeOrTodayVisits} site visit${activeOrTodayVisits === 1 ? '' : 's'}`}
                          </Text>
                          {fo.deferredCount > 0 && (
                            <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#D97706' }}>
                              · {fo.deferredCount} deferred
                            </Text>
                          )}
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                          <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0284C7' }}>
                            Inspect
                          </Text>
                          <ChevronRight size={14} color="#0284C7" />
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          ) : (
            <ScrollView
              ref={detailScrollRef}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{
                padding: 16,
                gap: 15,
                paddingBottom: Math.max(32, insets.bottom + 18),
              }}>
              {/* Optional Collapsible Plan Technical Metadata */}
              {showPlanDetails && (
                <View
                  style={{
                    padding: 13,
                    borderRadius: 16,
                    backgroundColor: subSurface,
                    borderWidth: 1,
                    borderColor: borderCol,
                    gap: 4,
                  }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: textPrimary }}>
                    Plan Technical Information
                  </Text>
                  <Text style={{ fontSize: 11.5, color: textMuted }}>
                    Status:{' '}
                    {selectedOfficer.hasActivePlan
                      ? `Saved (Revision ${selectedOfficer.planRevision})`
                      : 'Auto Preview'}{' '}
                    · Timezone: {selectedOfficer.timezone ?? plansData.timezone}
                  </Text>
                  <Text style={{ fontSize: 11.5, color: textMuted }}>
                    Mode:{' '}
                    {
                      PLANNING_MODES[(selectedOfficer.planningMode ?? 'balanced') as PlanningMode]
                        .label
                    }
                    {selectedOfficer.generatedAt
                      ? ` · Generated ${formatActivityTimestamp(selectedOfficer.generatedAt, tzOffset)}`
                      : ''}
                  </Text>
                </View>
              )}

              {/* Modernized Daily Workload & Capacity Card matching Field Officer Screen */}
              <View
                style={{
                  padding: 15,
                  borderRadius: 20,
                  backgroundColor: cardBg,
                  borderWidth: 1,
                  borderColor: borderCol,
                  gap: 12,
                  shadowColor: '#000',
                  shadowOffset: { width: 0, height: 3 },
                  shadowOpacity: isDark ? 0.25 : 0.04,
                  shadowRadius: 8,
                  elevation: 2,
                }}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14.5, fontWeight: '800', color: textPrimary }}>
                      Workload &amp; Shift Capacity
                    </Text>
                    <Text style={{ fontSize: 11.5, color: textMuted, marginTop: 1 }}>
                      {formatCategoryLabel(selectedOfficer.department)} · {selectedOfficer.city}
                    </Text>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 12,
                      backgroundColor:
                        officerUtilPct > 100
                          ? isDark
                            ? 'rgba(239,68,68,0.2)'
                            : '#FEE2E2'
                          : officerUtilPct > 80
                            ? isDark
                              ? 'rgba(245,158,11,0.2)'
                              : '#FEF3C7'
                            : isDark
                              ? 'rgba(13,148,136,0.2)'
                              : '#ECFDF5',
                    }}>
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontWeight: '900',
                        color:
                          officerUtilPct > 100
                            ? isDark
                              ? '#FCA5A5'
                              : '#DC2626'
                            : officerUtilPct > 80
                              ? isDark
                                ? '#FCD34D'
                                : '#B45309'
                              : isDark
                                ? '#5EEAD4'
                                : '#047857',
                      }}>
                      {officerUtilPct}% Shift Load
                    </Text>
                  </View>
                </View>

                <View
                  style={{
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: subSurface,
                    overflow: 'hidden',
                  }}>
                  <View
                    style={{
                      height: '100%',
                      width: `${Math.min(100, Math.max(0, officerUtilPct))}%`,
                      backgroundColor:
                        officerUtilPct > 100
                          ? '#DC2626'
                          : officerUtilPct > 80
                            ? '#D97706'
                            : '#0D9488',
                    }}
                  />
                </View>

                {/* Responsive 2x2 Metrics Grid */}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <View
                    style={{
                      width: '48.5%',
                      padding: 10,
                      borderRadius: 12,
                      backgroundColor: subSurface,
                      gap: 2,
                    }}>
                    <Text style={{ fontSize: 10.5, fontWeight: '700', color: textMuted }}>
                      Planned Working Time
                    </Text>
                    <Text style={{ fontSize: 14, fontWeight: '900', color: textPrimary }}>
                      {officerPlannedTotal > 0
                        ? `~${formatMinutesAsCompactDuration(officerPlannedTotal)}`
                        : '—'}
                    </Text>
                    <Text style={{ fontSize: 10.5, color: textMuted }}>
                      {officerPlannedTotal > 0
                        ? `${formatMinutesAsCompactDuration(selectedOfficer.estimatedWorkMinutes)} on-site · ${formatMinutesAsCompactDuration(selectedOfficer.estimatedTravelMinutes)} travel`
                        : 'No active workload'}
                    </Text>
                  </View>

                  <View
                    style={{
                      width: '48.5%',
                      padding: 10,
                      borderRadius: 12,
                      backgroundColor: subSurface,
                      gap: 2,
                    }}>
                    <Text style={{ fontSize: 10.5, fontWeight: '700', color: textMuted }}>
                      Shift Capacity
                    </Text>
                    <Text style={{ fontSize: 14, fontWeight: '900', color: textPrimary }}>
                      {formatMinutesAsCompactDuration(officerCapacityTotal)}
                    </Text>
                    <Text style={{ fontSize: 10.5, color: textMuted }}>
                      {officerUtilPct > 100
                        ? `Over by ${formatMinutesAsCompactDuration(officerPlannedTotal - officerCapacityTotal)}`
                        : `${formatMinutesAsCompactDuration(officerRemainingCap)} remaining`}
                    </Text>
                  </View>

                  <View
                    style={{
                      width: '48.5%',
                      padding: 10,
                      borderRadius: 12,
                      backgroundColor: subSurface,
                      gap: 2,
                    }}>
                    <Text style={{ fontSize: 10.5, fontWeight: '700', color: textMuted }}>
                      Total Route Distance
                    </Text>
                    <Text style={{ fontSize: 14, fontWeight: '900', color: textPrimary }}>
                      {selectedOfficer.estimatedTravelMeters > 0
                        ? formatDistance(selectedOfficer.estimatedTravelMeters)
                        : 'Unavailable'}
                    </Text>
                    <Text style={{ fontSize: 10.5, color: textMuted }}>
                      {selectedOfficer.estimatedTravelMeters > 0
                        ? 'Straight-line estimate'
                        : 'Coordinates missing'}
                    </Text>
                  </View>

                  <View
                    style={{
                      width: '48.5%',
                      padding: 10,
                      borderRadius: 12,
                      backgroundColor: subSurface,
                      gap: 2,
                    }}>
                    <Text style={{ fontSize: 10.5, fontWeight: '700', color: textMuted }}>
                      Task Status
                    </Text>
                    <Text style={{ fontSize: 14, fontWeight: '900', color: textPrimary }}>
                      {selectedOfficer.completedPlannedCount}/{selectedOfficer.plannedTasksCount} Done
                    </Text>
                    <Text style={{ fontSize: 10.5, color: textMuted }}>
                      {selectedOfficer.deferredCount} deferred · {selectedOfficer.blockedCount} blocked
                    </Text>
                  </View>
                </View>

                {selectedOfficer.capacityOverflowMinutes > 0 && (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 7,
                      padding: 10,
                      borderRadius: 12,
                      backgroundColor: isDark ? 'rgba(239,68,68,0.16)' : '#FEF2F2',
                      borderWidth: 1,
                      borderColor: isDark ? 'rgba(239,68,68,0.35)' : '#FECACA',
                    }}>
                    <AlertTriangle size={14} color={isDark ? '#FCA5A5' : '#DC2626'} />
                    <Text
                      style={{
                        flex: 1,
                        fontSize: 11.5,
                        fontWeight: '700',
                        color: isDark ? '#FCA5A5' : '#DC2626',
                      }}>
                      Capacity conflict: Planned workload exceeds shift by{' '}
                      {formatMinutesAsCompactDuration(selectedOfficer.capacityOverflowMinutes)}.
                    </Text>
                  </View>
                )}
              </View>

              {/* Section Focus Bar for Fast Officer Drill-Down */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 7 }}>
                {(
                  [
                    { key: 'all', label: 'All Sections' },
                    { key: 'visits', label: `Site Visits (${selectedVisits.length})` },
                    { key: 'sequence', label: `Sequence (${selectedOrderedStops.length})` },
                    {
                      key: 'activity',
                      label: `Activity (${selectedManualAdjustments.length})`,
                    },
                    { key: 'guidance', label: 'Guidance' },
                  ] as { key: DetailSectionFilterKey; label: string }[]
                ).map((tab) => {
                  const active = detailSection === tab.key;
                  return (
                    <TouchableOpacity
                      key={tab.key}
                      onPress={() => setDetailSection(tab.key)}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 7,
                        borderRadius: 999,
                        backgroundColor: active ? '#0284C7' : cardBg,
                        borderWidth: 1,
                        borderColor: active ? '#0284C7' : borderCol,
                      }}>
                      <Text
                        style={{
                          fontSize: 11.5,
                          fontWeight: '800',
                          color: active ? '#FFFFFF' : textPrimary,
                        }}>
                        {tab.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {/* Site Visits Section (Active + Today) */}
              {(detailSection === 'all' || detailSection === 'visits') && (
                <View style={{ gap: 9 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 6,
                    }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <MapPin size={15} color="#0284C7" />
                      <Text style={{ fontSize: 14, fontWeight: '800', color: textPrimary }}>
                        Site Visits
                      </Text>
                    </View>
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: textMuted }}>
                      {selectedOfficer.activeVisitsCount ?? 0} active ·{' '}
                      {selectedOfficer.recordedVisitsTodayCount ?? 0} checked in today
                    </Text>
                  </View>

                  {selectedVisits.length === 0 ? (
                    <View
                      style={{
                        padding: 14,
                        borderRadius: 16,
                        backgroundColor: cardBg,
                        borderWidth: 1,
                        borderColor: borderCol,
                      }}>
                      <Text style={{ fontSize: 12.5, color: textMuted }}>
                        No active site visits or check-ins recorded for today yet.
                      </Text>
                    </View>
                  ) : (
                    selectedVisits.map((v: any) => {
                      const isActive = v.status === 'active';
                      return (
                        <View
                          key={String(v.visitId)}
                          style={{
                            padding: 14,
                            borderRadius: 16,
                            backgroundColor: cardBg,
                            borderWidth: isActive ? 1.5 : 1,
                            borderColor: isActive ? '#0D9488' : borderCol,
                            gap: 7,
                            shadowColor: isActive ? '#0D9488' : '#000',
                            shadowOffset: { width: 0, height: 2 },
                            shadowOpacity: isDark ? 0.2 : 0.04,
                            shadowRadius: 6,
                            elevation: 1,
                          }}>
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                            }}>
                            <Text style={{ fontSize: 12, fontWeight: '800', color: textPrimary }}>
                              #{v.issueCode} · {getVisitPurposeLabel(v.visitPurpose)}
                            </Text>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                              {isActive ? (
                                <View
                                  style={{
                                    paddingHorizontal: 8,
                                    paddingVertical: 3,
                                    borderRadius: 999,
                                    backgroundColor: isDark
                                      ? 'rgba(13,148,136,0.24)'
                                      : '#CCFBF1',
                                  }}>
                                  <Text
                                    style={{
                                      fontSize: 10,
                                      fontWeight: '800',
                                      color: isDark ? '#5EEAD4' : '#0F766E',
                                    }}>
                                    {v.startedPriorDay ? 'Ongoing Active Visit' : 'Active Now'}
                                  </Text>
                                </View>
                              ) : (
                                <View
                                  style={{
                                    paddingHorizontal: 8,
                                    paddingVertical: 3,
                                    borderRadius: 999,
                                    backgroundColor: subSurface,
                                  }}>
                                  <Text
                                    style={{ fontSize: 10, fontWeight: '700', color: textMuted }}>
                                    Completed
                                  </Text>
                                </View>
                              )}
                            </View>
                          </View>

                          <Text
                            style={{ fontSize: 14, fontWeight: '700', color: textPrimary }}
                            numberOfLines={2}>
                            {v.issueTitle}
                          </Text>

                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: 8,
                            }}>
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                                paddingHorizontal: 8,
                                paddingVertical: 3,
                                borderRadius: 8,
                                backgroundColor: v.hasPendingReview
                                  ? isDark
                                    ? 'rgba(245,158,11,0.2)'
                                    : '#FEF3C7'
                                  : isDark
                                    ? 'rgba(16,185,129,0.16)'
                                    : '#ECFDF5',
                              }}>
                              <ShieldCheck
                                size={11}
                                color={v.hasPendingReview ? '#D97706' : '#059669'}
                              />
                              <Text
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: '700',
                                  color: v.hasPendingReview
                                    ? isDark
                                      ? '#FCD34D'
                                      : '#B45309'
                                    : isDark
                                      ? '#6EE7B7'
                                      : '#047857',
                                }}>
                                {v.effectiveVerificationLabel}
                              </Text>
                            </View>

                            <Text style={{ fontSize: 11, color: textMuted }}>
                              Checked in {formatActivityTimestamp(v.checkInTime, tzOffset)}
                              {v.visitOutcome ? ` · ${getVisitOutcomeLabel(v.visitOutcome)}` : ''}
                            </Text>
                          </View>
                        </View>
                      );
                    })
                  )}
                </View>
              )}

              {/* Planned Sequence Section */}
              {(detailSection === 'all' || detailSection === 'sequence') && (
                <View style={{ gap: 9 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Route size={15} color="#0D9488" />
                    <Text style={{ fontSize: 14, fontWeight: '800', color: textPrimary }}>
                      Planned Issue Sequence ({selectedOrderedStops.length})
                    </Text>
                  </View>

                  {selectedOrderedStops.length === 0 ? (
                    <View
                      style={{
                        padding: 14,
                        borderRadius: 16,
                        backgroundColor: cardBg,
                        borderWidth: 1,
                        borderColor: borderCol,
                      }}>
                      <Text style={{ fontSize: 12.5, color: textMuted }}>
                        No planned tasks queued for today.
                      </Text>
                    </View>
                  ) : (
                    selectedOrderedStops.map((stop: any) => {
                      const sla = formatSlaCountdownCompact(stop.slaDeadline, stop.slaBreached);
                      const isTarget = guidanceIssueId === String(stop.issueId);
                      const isActiveStop = Boolean(stop.hasActiveVisit);
                      return (
                        <View
                          key={String(stop.issueId)}
                          style={{
                            padding: 14,
                            borderRadius: 18,
                            backgroundColor: cardBg,
                            borderWidth: isTarget || isActiveStop ? 1.5 : 1,
                            borderColor: isTarget
                              ? '#0284C7'
                              : isActiveStop
                                ? '#0D9488'
                                : borderCol,
                            gap: 9,
                            shadowColor: isTarget ? '#0284C7' : '#000',
                            shadowOffset: { width: 0, height: 2 },
                            shadowOpacity: isDark ? 0.2 : 0.04,
                            shadowRadius: 6,
                            elevation: 1,
                          }}>
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                            }}>
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 6,
                                flexWrap: 'wrap',
                                flex: 1,
                              }}>
                              {stop.sequenceOrder > 0 ? (
                                <View
                                  style={{
                                    width: 24,
                                    height: 24,
                                    borderRadius: 12,
                                    backgroundColor: isActiveStop ? '#0D9488' : '#0F766E',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                  }}>
                                  <Text style={{ color: '#FFFFFF', fontSize: 11.5, fontWeight: '900' }}>
                                    {stop.sequenceOrder}
                                  </Text>
                                </View>
                              ) : (
                                <View
                                  style={{
                                    paddingHorizontal: 7,
                                    paddingVertical: 2.5,
                                    borderRadius: 999,
                                    backgroundColor: subSurface,
                                  }}>
                                  <Text
                                    style={{ fontSize: 9.5, fontWeight: '800', color: textMuted }}>
                                    {formatCategoryLabel(stop.bucket)}
                                  </Text>
                                </View>
                              )}
                              <Text style={{ fontSize: 11.5, fontWeight: '800', color: textMuted }}>
                                #{stop.issueCode}
                              </Text>
                              {renderPriorityBadge(stop.priority)}
                              {isActiveStop && (
                                <View
                                  style={{
                                    paddingHorizontal: 7,
                                    paddingVertical: 2.5,
                                    borderRadius: 999,
                                    backgroundColor: isDark
                                      ? 'rgba(13,148,136,0.22)'
                                      : '#CCFBF1',
                                  }}>
                                  <Text
                                    style={{
                                      fontSize: 9.5,
                                      fontWeight: '800',
                                      color: isDark ? '#5EEAD4' : '#0F766E',
                                    }}>
                                    Active Visit
                                  </Text>
                                </View>
                              )}
                              {stop.pinnedByOfficer && (
                                <View
                                  style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 3,
                                    paddingHorizontal: 6,
                                    paddingVertical: 2.5,
                                    borderRadius: 999,
                                    backgroundColor: isDark
                                      ? 'rgba(56,189,248,0.16)'
                                      : '#E0F2FE',
                                  }}>
                                  <Pin size={10} color={isDark ? '#7DD3FC' : '#0284C7'} />
                                  <Text
                                    style={{
                                      fontSize: 9.5,
                                      fontWeight: '800',
                                      color: isDark ? '#7DD3FC' : '#0284C7',
                                    }}>
                                    Pinned
                                  </Text>
                                </View>
                              )}
                            </View>

                            <View
                              style={{
                                paddingHorizontal: 8,
                                paddingVertical: 3,
                                borderRadius: 999,
                                backgroundColor: sla.isOverdue
                                  ? isDark
                                    ? 'rgba(239,68,68,0.22)'
                                    : '#FEE2E2'
                                  : sla.isUrgent
                                    ? isDark
                                      ? 'rgba(245,158,11,0.2)'
                                      : '#FEF3C7'
                                    : subSurface,
                              }}>
                              <Text
                                style={{
                                  fontSize: 10,
                                  fontWeight: '800',
                                  color: sla.isOverdue
                                    ? isDark
                                      ? '#FCA5A5'
                                      : '#DC2626'
                                    : sla.isUrgent
                                      ? isDark
                                        ? '#FCD34D'
                                        : '#B45309'
                                      : textMuted,
                                }}>
                                {sla.label}
                              </Text>
                            </View>
                          </View>

                          <View style={{ gap: 2 }}>
                            <Text
                              style={{ fontSize: 14.5, fontWeight: '800', color: textPrimary }}
                              numberOfLines={2}>
                              {stop.title}
                            </Text>
                            <Text style={{ fontSize: 11.5, color: textMuted }} numberOfLines={2}>
                              {formatCategoryLabel(stop.category)}
                              {stop.address ? ` · ${stop.address}` : ''}
                              {stop.deferReason ? ` · Deferred: ${stop.deferReason}` : ''}
                            </Text>
                          </View>

                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                            {typeof stop.legDistanceMeters === 'number' && (
                              <View
                                style={{
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  gap: 4,
                                  paddingHorizontal: 8,
                                  paddingVertical: 4,
                                  borderRadius: 8,
                                  backgroundColor: subSurface,
                                }}>
                                <Navigation size={10.5} color={isDark ? '#7DD3FC' : '#0284C7'} />
                                <Text
                                  style={{ fontSize: 11, fontWeight: '700', color: textPrimary }}>
                                  {formatDistance(stop.legDistanceMeters)}
                                </Text>
                              </View>
                            )}
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                                paddingHorizontal: 8,
                                paddingVertical: 4,
                                borderRadius: 8,
                                backgroundColor: subSurface,
                              }}>
                              <Clock size={10.5} color={isDark ? '#5EEAD4' : '#0D9488'} />
                              <Text style={{ fontSize: 11, fontWeight: '700', color: textPrimary }}>
                                ~{formatMinutesAsCompactDuration(stop.estimatedWorkMinutes)} est. work
                              </Text>
                            </View>
                          </View>

                          <View style={{ flexDirection: 'row', gap: 8 }}>
                            <TouchableOpacity
                              onPress={() =>
                                handleSelectStopForGuidance(String(stop.issueId), isTarget)
                              }
                              style={{
                                flex: 1,
                                paddingHorizontal: 10,
                                paddingVertical: 8.5,
                                borderRadius: 10,
                                backgroundColor: isTarget ? '#0284C7' : subSurface,
                                alignItems: 'center',
                              }}>
                              <Text
                                style={{
                                  fontSize: 11.5,
                                  fontWeight: '800',
                                  color: isTarget ? '#FFFFFF' : '#0284C7',
                                }}>
                                {isTarget ? 'Selected for Guidance' : 'Select for Guidance'}
                              </Text>
                            </TouchableOpacity>
                            {onOpenIssue && (
                              <TouchableOpacity
                                onPress={() => onOpenIssue(String(stop.issueId))}
                                style={{
                                  flex: 1,
                                  paddingHorizontal: 10,
                                  paddingVertical: 8.5,
                                  borderRadius: 10,
                                  backgroundColor: isDark
                                    ? 'rgba(13,148,136,0.18)'
                                    : '#F0FDFA',
                                  borderWidth: 1,
                                  borderColor: isDark ? 'rgba(45,212,191,0.35)' : '#99F6E4',
                                  alignItems: 'center',
                                }}>
                                <Text
                                  style={{
                                    fontSize: 11.5,
                                    fontWeight: '800',
                                    color: isDark ? '#5EEAD4' : '#0F766E',
                                  }}>
                                  Open Issue
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>
                        </View>
                      );
                    })
                  )}
                </View>
              )}

              {/* Activity Timeline Section */}
              {(detailSection === 'all' || detailSection === 'activity') && (
                <View style={{ gap: 10 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Clock size={15} color={textPrimary} />
                      <Text style={{ fontSize: 14, fontWeight: '800', color: textPrimary }}>
                        Plan Activity History ({selectedManualAdjustments.length})
                      </Text>
                    </View>
                  </View>

                  {selectedManualAdjustments.length > 0 && (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ gap: 6 }}>
                      {ACTIVITY_FILTERS.map((f) => {
                        const active = activityFilter === f.key;
                        return (
                          <TouchableOpacity
                            key={f.key}
                            onPress={() => setActivityFilter(f.key)}
                            style={{
                              paddingHorizontal: 11,
                              paddingVertical: 6,
                              borderRadius: 999,
                              backgroundColor: active ? '#0284C7' : subSurface,
                            }}>
                            <Text
                              style={{
                                fontSize: 11,
                                fontWeight: '700',
                                color: active ? '#FFFFFF' : textPrimary,
                              }}>
                              {f.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  )}

                  {filteredAdjustments.length === 0 ? (
                    <View
                      style={{
                        padding: 14,
                        borderRadius: 16,
                        backgroundColor: cardBg,
                        borderWidth: 1,
                        borderColor: borderCol,
                      }}>
                      <Text style={{ fontSize: 12.5, color: textMuted }}>
                        {selectedManualAdjustments.length === 0
                          ? 'No manual plan adjustments recorded today.'
                          : 'No activities match the selected filter.'}
                      </Text>
                    </View>
                  ) : (
                    <View style={{ gap: 8 }}>
                      {visibleAdjustments.map((adj: any, idx: number) => {
                        const meta = getPlanActionDisplayMeta(adj.action);
                        const accent =
                          meta.tone === 'blue'
                            ? '#0284C7'
                            : meta.tone === 'teal'
                              ? '#0D9488'
                              : meta.tone === 'amber'
                                ? '#D97706'
                                : meta.tone === 'violet'
                                  ? '#7C3AED'
                                  : textMuted;
                        return (
                          <View
                            key={`${adj.adjustedAt}_${adj.action}_${idx}`}
                            style={{
                              padding: 12.5,
                              borderRadius: 15,
                              backgroundColor: cardBg,
                              borderWidth: 1,
                              borderColor: borderCol,
                              borderLeftWidth: 3.5,
                              borderLeftColor: accent,
                              flexDirection: 'row',
                              gap: 10,
                            }}>
                            <View
                              style={{
                                width: 30,
                                height: 30,
                                borderRadius: 10,
                                backgroundColor: subSurface,
                                alignItems: 'center',
                                justifyContent: 'center',
                                marginTop: 2,
                              }}>
                              {renderTimelineIcon(adj.action, accent)}
                            </View>

                            <View style={{ flex: 1, gap: 3 }}>
                              <View
                                style={{
                                  flexDirection: 'row',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  gap: 6,
                                }}>
                                <Text style={{ fontSize: 13, fontWeight: '800', color: textPrimary }}>
                                  {meta.label}
                                </Text>
                                <Text style={{ fontSize: 10.5, color: textMuted }}>
                                  {formatActivityTimestamp(adj.adjustedAt, tzOffset)}
                                </Text>
                              </View>

                              {(adj.issueTitle || adj.issueCode) && (
                                <Text
                                  style={{ fontSize: 12, fontWeight: '600', color: textPrimary }}
                                  numberOfLines={2}>
                                  {adj.issueCode ? `#${adj.issueCode} · ` : ''}
                                  {adj.issueTitle || ''}
                                </Text>
                              )}

                              {typeof adj.previousPosition === 'number' &&
                                typeof adj.newPosition === 'number' && (
                                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: accent }}>
                                    Position {adj.previousPosition} → Position {adj.newPosition}
                                  </Text>
                                )}

                              {typeof adj.previousDurationMinutes === 'number' &&
                                typeof adj.newDurationMinutes === 'number' && (
                                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: accent }}>
                                    Estimated work: {adj.previousDurationMinutes} min →{' '}
                                    {adj.newDurationMinutes} min
                                  </Text>
                                )}

                              {adj.officerName && (
                                <Text style={{ fontSize: 11, color: textMuted }}>
                                  Updated by {adj.officerName}
                                </Text>
                              )}

                              {adj.reason && (
                                <Text style={{ fontSize: 11.5, color: textMuted }}>
                                  Reason: {adj.reason}
                                </Text>
                              )}

                              {adj.warningShown && (
                                <Text style={{ fontSize: 11, fontWeight: '700', color: '#D97706' }}>
                                  {adj.warningShown}
                                </Text>
                              )}
                            </View>
                          </View>
                        );
                      })}

                      {filteredAdjustments.length > 5 && (
                        <TouchableOpacity
                          onPress={() => setShowAllActivities((p) => !p)}
                          style={{
                            paddingVertical: 10,
                            borderRadius: 12,
                            backgroundColor: subSurface,
                            alignItems: 'center',
                          }}>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: '#0284C7' }}>
                            {showAllActivities
                              ? 'Show Latest 5 Activities'
                              : `View All Activities (${filteredAdjustments.length})`}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </View>
              )}

              {/* Improved Operational Guidance Composer */}
              {(detailSection === 'all' || detailSection === 'guidance') && (
                <View
                  style={{
                    padding: 15,
                    borderRadius: 20,
                    backgroundColor: cardBg,
                    borderWidth: 1,
                    borderColor: borderCol,
                    gap: 11,
                  }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                    <LinearGradient
                      colors={['#0284C7', '#0D9488']}
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 9,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}>
                      <MessageSquare size={14} color="#FFFFFF" />
                    </LinearGradient>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 14, fontWeight: '800', color: textPrimary }}>
                        Send Operational Planning Guidance
                      </Text>
                      <Text style={{ fontSize: 11, color: textMuted }}>
                        Advisory instructions notify the Field Officer without interrupting active
                        visits.
                      </Text>
                    </View>
                  </View>

                  {selectedGuidanceStop && (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        borderRadius: 12,
                        backgroundColor: isDark ? 'rgba(14,165,233,0.16)' : '#EFF6FF',
                        borderWidth: 1,
                        borderColor: isDark ? 'rgba(56,189,248,0.35)' : '#BFDBFE',
                      }}>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={{
                            fontSize: 10.5,
                            fontWeight: '800',
                            color: isDark ? '#7DD3FC' : '#0369A1',
                          }}>
                          Selected Issue: #{selectedGuidanceStop.issueCode}
                        </Text>
                        <Text
                          style={{ fontSize: 12, fontWeight: '700', color: textPrimary }}
                          numberOfLines={1}>
                          {selectedGuidanceStop.title}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => setGuidanceIssueId(null)}
                        accessibilityLabel="Remove selected issue from guidance"
                        style={{
                          padding: 6,
                          borderRadius: 8,
                          backgroundColor: subSurface,
                        }}>
                        <X size={14} color={textPrimary} />
                      </TouchableOpacity>
                    </View>
                  )}

                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {(
                      [
                        { key: 'instruction', label: 'General Instruction' },
                        { key: 'prioritize', label: 'Prioritize Issue' },
                        { key: 'sequence_change', label: 'Suggest Sequence' },
                      ] as const
                    ).map((opt) => (
                      <TouchableOpacity
                        key={opt.key}
                        onPress={() => setGuidanceAction(opt.key)}
                        style={{
                          flex: 1,
                          paddingVertical: 8.5,
                          paddingHorizontal: 6,
                          borderRadius: 10,
                          backgroundColor: guidanceAction === opt.key ? '#0284C7' : subSurface,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.8}
                          style={{
                            fontSize: 11,
                            fontWeight: '800',
                            color: guidanceAction === opt.key ? '#FFFFFF' : textPrimary,
                          }}>
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <View style={{ gap: 4 }}>
                    <TextInput
                      placeholder="Write operational instruction or sequence recommendation..."
                      placeholderTextColor={textMuted}
                      value={guidanceText}
                      maxLength={400}
                      onChangeText={(txt) => {
                        setGuidanceText(txt);
                        if (guidanceFeedback) setGuidanceFeedback(null);
                      }}
                      multiline
                      style={{
                        minHeight: 82,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: borderCol,
                        backgroundColor: subSurface,
                        color: textPrimary,
                        padding: 12,
                        textAlignVertical: 'top',
                      }}
                    />
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: '600',
                        color: textMuted,
                        textAlign: 'right',
                      }}>
                      {guidanceText.trim().length} / 400 characters
                    </Text>
                  </View>

                  {guidanceFeedback && (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        padding: 10,
                        borderRadius: 11,
                        backgroundColor:
                          guidanceFeedback.type === 'success'
                            ? isDark
                              ? 'rgba(16,185,129,0.18)'
                              : '#ECFDF5'
                            : isDark
                              ? 'rgba(239,68,68,0.18)'
                              : '#FEF2F2',
                      }}>
                      <CheckCircle2
                        size={14}
                        color={guidanceFeedback.type === 'success' ? '#059669' : '#DC2626'}
                      />
                      <Text
                        style={{
                          flex: 1,
                          fontSize: 11.5,
                          fontWeight: '700',
                          color:
                            guidanceFeedback.type === 'success'
                              ? isDark
                                ? '#6EE7B7'
                                : '#047857'
                              : isDark
                                ? '#FCA5A5'
                                : '#DC2626',
                        }}>
                        {guidanceFeedback.message}
                      </Text>
                    </View>
                  )}

                  <TouchableOpacity
                    onPress={() => void handleSendGuidance()}
                    disabled={isSending || guidanceText.trim().length < 3}
                    activeOpacity={0.85}
                    style={{
                      borderRadius: 13,
                      overflow: 'hidden',
                      opacity: isSending || guidanceText.trim().length < 3 ? 0.55 : 1,
                    }}>
                    <LinearGradient
                      colors={['#0284C7', '#0D9488']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={{
                        paddingVertical: 12,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 7,
                      }}>
                      {isSending ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Send size={14} color="#FFFFFF" />
                      )}
                      <Text style={{ fontSize: 13, fontWeight: '800', color: '#FFFFFF' }}>
                        {isSending ? 'Sending Guidance...' : 'Send Guidance'}
                      </Text>
                    </LinearGradient>
                  </TouchableOpacity>

                  {/* Recently Sent Guidance History */}
                  {selectedSentGuidance.length > 0 && (
                    <View
                      style={{
                        marginTop: 4,
                        paddingTop: 10,
                        borderTopWidth: 1,
                        borderTopColor: borderCol,
                        gap: 6,
                      }}>
                      <Text style={{ fontSize: 11.5, fontWeight: '800', color: textMuted }}>
                        Recent Advisory Guidance ({selectedSentGuidance.length})
                      </Text>
                      {[...selectedSentGuidance]
                        .reverse()
                        .slice(0, 3)
                        .map((g: any) => (
                          <View
                            key={g.guidanceId}
                            style={{
                              padding: 9,
                              borderRadius: 11,
                              backgroundColor: subSurface,
                              gap: 2,
                            }}>
                            <View
                              style={{
                                flexDirection: 'row',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                              }}>
                              <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#0284C7' }}>
                                {formatCategoryLabel(g.suggestedAction)}
                              </Text>
                              <Text style={{ fontSize: 10, color: textMuted }}>
                                {formatActivityTimestamp(g.createdAt, tzOffset)}
                              </Text>
                            </View>
                            <Text style={{ fontSize: 12, color: textPrimary }}>{g.message}</Text>
                          </View>
                        ))}
                    </View>
                  )}
                </View>
              )}
            </ScrollView>
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
