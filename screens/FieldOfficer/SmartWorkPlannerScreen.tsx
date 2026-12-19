import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Modal,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Ban,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Compass,
  ExternalLink,
  Info,
  List,
  Map as MapIcon,
  MessageSquare,
  MoreVertical,
  Navigation,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react-native';
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import { useUser } from 'context/UserContext';
import { useCurrentLocation } from 'hooks/useCurrentLocation';
import { formatDistance } from 'lib/location';
import { openExternalNavigation } from 'lib/navigation';
import {
  normalizeIssuePriorityKey,
  PLANNING_CAPACITY_CONFIG,
  PLANNING_MODES,
  PlanningMode,
} from 'lib/taskPriorityConfig';
import {
  formatActivityTimestamp,
  formatCategoryLabel,
  formatChecklistProgressSummary,
  formatDurationBreakdownLabel,
  formatMinutesAsCompactDuration,
  formatSlaCountdownCompact,
  getGpsStatusPresentation,
} from 'lib/taskPlanningUtils';
import WorkPlanMapView, { WorkPlanMapStop } from 'components/FieldOfficer/WorkPlanMapView';

const MODE_KEYS: PlanningMode[] = ['balanced', 'priority_first', 'distance_efficient'];
const ROUTE_ENRICH_DEBOUNCE_MS = 15_000;
const EMPTY_TASKS: any[] = [];

export default function SmartWorkPlannerScreen() {
  const navigation = useNavigation<any>();
  const user = useUser();
  const isDark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();
  const tzOffset = useMemo(() => -new Date().getTimezoneOffset(), []);

  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [routeMessage, setRouteMessage] = useState<string | null>(null);
  const [showPlanDetailsModal, setShowPlanDetailsModal] = useState(false);

  // Manage Task Bottom Sheet state
  const [manageTaskId, setManageTaskId] = useState<string | null>(null);

  // Defer / Duration Modal
  const [deviationModal, setDeviationModal] = useState<{
    visible: boolean;
    type: 'defer' | 'duration';
    task: any | null;
    reasonText: string;
    durationText: string;
    warning?: string | null;
  }>({
    visible: false,
    type: 'defer',
    task: null,
    reasonText: '',
    durationText: '',
    warning: null,
  });

  // Non-blocking toast banner
  const [toastState, setToastState] = useState<{
    visible: boolean;
    message: string;
    tone: 'success' | 'warning' | 'info';
  }>({ visible: false, message: '', tone: 'info' });
  const [toastOpacity] = useState(() => new Animated.Value(0));
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEnrichCallAtRef = useRef<number>(0);

  const showToast = useCallback(
    (message: string, tone: 'success' | 'warning' | 'info' = 'info') => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToastState({ visible: true, message, tone });
      Animated.timing(toastOpacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }).start();

      toastTimerRef.current = setTimeout(() => {
        Animated.timing(toastOpacity, {
          toValue: 0,
          duration: 240,
          useNativeDriver: true,
        }).start(() => {
          setToastState((p) => ({ ...p, visible: false }));
        });
      }, 2800);
    },
    [toastOpacity]
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const {
    location: officerLocation,
    status: gpsStatus,
    canAskAgain,
    refresh: refreshGps,
    enableLocation,
    openAppSettings,
  } = useCurrentLocation({
    enabled: true,
    distanceInterval: 100,
    timeInterval: 30000,
  });

  const planData = useQuery(
    api.workPlans.getFieldOfficerDailyPlan,
    user?.id
      ? {
          userId: user.id as Id<'users'>,
          originLatitude: officerLocation?.latitude,
          originLongitude: officerLocation?.longitude,
          timezoneOffsetMinutes: tzOffset,
        }
      : 'skip'
  );

  const generatePlan = useMutation(api.workPlans.generateFieldOfficerDailyPlan);
  const refreshPlan = useMutation(api.workPlans.refreshFieldOfficerDailyPlan);
  const updateTaskOrder = useMutation(api.workPlans.updatePlannedTaskOrder);
  const deferTask = useMutation(api.workPlans.deferPlannedTask);
  const acknowledgeGuidance = useMutation(api.workPlans.acknowledgePlanGuidance);
  const enrichWithGoogleRoutes = useAction(api.workPlansActions.enrichWorkPlanWithGoogleRoutes);

  const autoGeneratedOnceRef = useRef(false);
  const userId = user?.id;

  const runGoogleEnrichment = useCallback(
    async (planId: Id<'fieldOfficerWorkPlans'>, force = false) => {
      if (!userId) return;
      const now = Date.now();
      if (!force && now - lastEnrichCallAtRef.current < ROUTE_ENRICH_DEBOUNCE_MS) {
        return;
      }
      lastEnrichCallAtRef.current = now;
      try {
        const res = await enrichWithGoogleRoutes({
          userId: userId as Id<'users'>,
          planId,
          forceRefresh: force,
        });
        if (res?.reason && !res.roadDataAvailable) {
          setRouteMessage(res.reason);
        } else if (res?.roadDataAvailable) {
          setRouteMessage(null);
        }
      } catch {
        // Non-fatal: straight-line fallback remains active
      }
    },
    [enrichWithGoogleRoutes, userId]
  );

  // Auto-persist initial daily plan cleanly once when officer opens planner today
  useEffect(() => {
    if (
      !userId ||
      !planData ||
      planData.hasPersistedPlan ||
      autoGeneratedOnceRef.current ||
      (planData.summary?.actionableCount ?? 0) === 0
    ) {
      return;
    }
    autoGeneratedOnceRef.current = true;
    generatePlan({
      userId: userId as Id<'users'>,
      mode: planData.mode ?? 'balanced',
      originLatitude: officerLocation?.latitude,
      originLongitude: officerLocation?.longitude,
      timezoneOffsetMinutes: tzOffset,
      recalculateReason: 'Initial daily work plan generation',
    })
      .then((res) => {
        if (res?.planId) {
          void runGoogleEnrichment(res.planId);
        }
      })
      .catch(() => {
        autoGeneratedOnceRef.current = false;
      });
  }, [
    generatePlan,
    officerLocation?.latitude,
    officerLocation?.longitude,
    planData,
    runGoogleEnrichment,
    tzOffset,
    userId,
  ]);

  const handleModeSelect = async (mode: PlanningMode) => {
    if (!userId || isMutating || planData?.mode === mode) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setIsMutating(true);
    setIsRefreshing(true);
    try {
      const res = await generatePlan({
        userId: userId as Id<'users'>,
        mode,
        originLatitude: officerLocation?.latitude,
        originLongitude: officerLocation?.longitude,
        timezoneOffsetMinutes: tzOffset,
        expectedRevision: planData?.hasPersistedPlan ? planData.planRevision : undefined,
        recalculateReason: `Switched planning mode to ${PLANNING_MODES[mode].label}`,
      });
      showToast(`Planning mode updated to ${PLANNING_MODES[mode].label}.`, 'success');
      if (res?.planId) {
        void runGoogleEnrichment(res.planId, true);
      }
    } catch (err: any) {
      const msg = String(err?.message || '');
      showToast(
        msg.includes('CONCURRENT_PLAN_UPDATE')
          ? 'Your work plan has changed. Please review the updated sequence.'
          : msg || 'Unable to update planning mode.',
        'warning'
      );
    } finally {
      setIsMutating(false);
      setIsRefreshing(false);
    }
  };

  const handleRefreshPlan = async (clearOverrides = false) => {
    if (!userId || isMutating) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setIsMutating(true);
    setIsRefreshing(true);
    try {
      await refreshGps().catch(() => {});
      const res = await refreshPlan({
        userId: userId as Id<'users'>,
        mode: planData?.mode ?? 'balanced',
        originLatitude: officerLocation?.latitude,
        originLongitude: officerLocation?.longitude,
        timezoneOffsetMinutes: tzOffset,
        expectedRevision: planData?.hasPersistedPlan ? planData.planRevision : undefined,
        clearManualOverrides: clearOverrides,
        reason: clearOverrides
          ? 'Restored recommended sequence'
          : 'Officer refreshed daily work plan',
      });
      showToast(
        clearOverrides ? 'Recommended sequence restored.' : 'Daily work plan refreshed.',
        'success'
      );
      if (res?.planId) {
        void runGoogleEnrichment(res.planId, true);
      }
    } catch (err: any) {
      const msg = String(err?.message || '');
      showToast(
        msg.includes('CONCURRENT_PLAN_UPDATE')
          ? 'Your work plan has changed. Please review the updated sequence.'
          : msg || 'Unable to refresh daily work plan.',
        'warning'
      );
    } finally {
      setIsMutating(false);
      setIsRefreshing(false);
    }
  };

  const ensurePersistedPlanId = async (): Promise<Id<'fieldOfficerWorkPlans'> | null> => {
    if (planData?.plan?._id) return planData.plan._id;
    if (!userId) return null;
    const res = await generatePlan({
      userId: userId as Id<'users'>,
      mode: planData?.mode ?? 'balanced',
      originLatitude: officerLocation?.latitude,
      originLongitude: officerLocation?.longitude,
      timezoneOffsetMinutes: tzOffset,
    });
    return res?.planId ?? null;
  };

  const handleReorderAction = async (
    task: any,
    action: 'move_up' | 'move_down' | 'pin' | 'unpin' | 'restore_recommended'
  ) => {
    if (!userId || isMutating) return;
    Haptics.selectionAsync().catch(() => {});
    setIsMutating(true);
    try {
      const planId = await ensurePersistedPlanId();
      if (!planId) return;
      const res = await updateTaskOrder({
        userId: userId as Id<'users'>,
        planId,
        issueId: task.issueId as Id<'issues'>,
        action,
        expectedRevision: planData?.hasPersistedPlan ? planData.planRevision : undefined,
      });

      setManageTaskId(null);

      if (res?.changed === false) {
        showToast(res.message || 'No change made to task position.', 'warning');
        return;
      }

      if (res?.warningShown) {
        showToast(res.warningShown, 'warning');
      } else {
        showToast(res?.message || 'Task sequence updated.', 'success');
      }

      if (res?.planId) {
        void runGoogleEnrichment(res.planId);
      }
    } catch (err: any) {
      const msg = String(err?.message || '');
      showToast(
        msg.includes('CONCURRENT_PLAN_UPDATE')
          ? 'Your work plan has changed. Please review the updated sequence.'
          : msg || 'Unable to update task sequence.',
        'warning'
      );
    } finally {
      setIsMutating(false);
    }
  };

  const confirmRestoreRecommended = () => {
    if (!planData?.hasManualDeviation) {
      showToast('Your plan already matches the recommended sequence.', 'info');
      return;
    }
    const target = orderedTasks.find((t: any) => t.sequenceOrder > 0);
    if (!target) return;

    Alert.alert(
      'Restore Recommended Sequence',
      'Reset manual reordering, pins, and custom overrides back to the recommended visiting order? Active checked-in visits will stay protected.',
      [
        { text: 'Keep Changes', style: 'cancel' },
        {
          text: 'Restore Order',
          style: 'default',
          onPress: () => {
            void handleReorderAction(target, 'restore_recommended');
          },
        },
      ]
    );
  };

  const handleRestoreDeferred = async (task: any) => {
    if (!userId || !planData?.plan?._id || isMutating) return;
    setIsMutating(true);
    try {
      await deferTask({
        userId: userId as Id<'users'>,
        planId: planData.plan._id,
        issueId: task.issueId as Id<'issues'>,
        defer: false,
        expectedRevision: planData.planRevision,
      });
      showToast('Deferred task restored to plan.', 'success');
    } catch (err: any) {
      const msg = String(err?.message || '');
      showToast(
        msg.includes('CONCURRENT_PLAN_UPDATE')
          ? 'Your work plan has changed. Please review the updated sequence.'
          : msg || 'Unable to restore deferred task.',
        'warning'
      );
    } finally {
      setIsMutating(false);
    }
  };

  const submitDeviationModal = async () => {
    if (!userId || !deviationModal.task || isMutating) return;
    setIsMutating(true);
    try {
      const planId = await ensurePersistedPlanId();
      if (!planId) return;

      if (deviationModal.type === 'defer') {
        await deferTask({
          userId: userId as Id<'users'>,
          planId,
          issueId: deviationModal.task.issueId as Id<'issues'>,
          defer: true,
          reason: deviationModal.reasonText.trim() || undefined,
          expectedRevision: planData?.hasPersistedPlan ? planData.planRevision : undefined,
        });
        showToast('Task deferred for later review.', 'success');
      } else {
        const mins = Number(deviationModal.durationText);
        if (!Number.isFinite(mins) || mins < 10 || mins > 360) {
          Alert.alert('Invalid Duration', 'Enter an estimated duration between 10 and 360 minutes.');
          setIsMutating(false);
          return;
        }
        const res = await updateTaskOrder({
          userId: userId as Id<'users'>,
          planId,
          issueId: deviationModal.task.issueId as Id<'issues'>,
          action: 'set_duration',
          manualEstimatedWorkMinutes: mins,
          expectedRevision: planData?.hasPersistedPlan ? planData.planRevision : undefined,
        });
        showToast(res?.message || 'Estimated duration updated.', res?.changed ? 'success' : 'info');
      }

      setDeviationModal({
        visible: false,
        type: 'defer',
        task: null,
        reasonText: '',
        durationText: '',
        warning: null,
      });
    } catch (err: any) {
      const msg = String(err?.message || '');
      Alert.alert(
        'Update Error',
        msg.includes('CONCURRENT_PLAN_UPDATE')
          ? 'Your work plan has changed. Please review the updated sequence.'
          : msg || 'Could not update planned task.'
      );
    } finally {
      setIsMutating(false);
    }
  };

  const openIssueDetail = (issueId: string) => {
    navigation.navigate('FieldIssueDetail', { issueId });
  };

  const bgMain = isDark ? '#020617' : '#F8FAFC';
  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const borderCol = isDark ? '#1E293B' : '#E2E8F0';
  const subSurface = isDark ? '#1E293B' : '#F1F5F9';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  const summary = planData?.summary;
  const orderedTasks = planData?.orderedTasks ?? EMPTY_TASKS;

  const activeSequenceStops = useMemo(
    () =>
      orderedTasks
        .filter((t: any) => t.bucket === 'in_progress' || t.bucket === 'upcoming')
        .sort((a: any, b: any) => (a.sequenceOrder ?? 999) - (b.sequenceOrder ?? 999)),
    [orderedTasks]
  );

  // Deduplicated presentation groups matching exact hierarchy (Section 6)
  const activeVisitTask = useMemo(
    () => activeSequenceStops.find((t: any) => Boolean(t.hasActiveVisit)) ?? null,
    [activeSequenceStops]
  );

  const recommendedUpcomingTask = useMemo(
    () => activeSequenceStops.find((t: any) => !t.hasActiveVisit) ?? null,
    [activeSequenceStops]
  );

  const activeVisitIssueId = activeVisitTask?.issueId ?? '';
  const recommendedUpcomingIssueId = recommendedUpcomingTask?.issueId ?? '';

  const remainingOtherTasks = useMemo(
    () =>
      activeSequenceStops.filter(
        (t: any) =>
          String(t.issueId) !== String(activeVisitIssueId) &&
          String(t.issueId) !== String(recommendedUpcomingIssueId)
      ),
    [activeSequenceStops, activeVisitIssueId, recommendedUpcomingIssueId]
  );

  const deferredTasks = useMemo(
    () => orderedTasks.filter((t: any) => t.bucket === 'deferred'),
    [orderedTasks]
  );
  const blockedTasks = useMemo(
    () => orderedTasks.filter((t: any) => t.bucket === 'blocked'),
    [orderedTasks]
  );
  const pendingVerificationTasks = useMemo(
    () =>
      orderedTasks.filter(
        (t: any) =>
          t.bucket === 'completed_today' && t.completionKind !== 'officially_resolved'
      ),
    [orderedTasks]
  );
  const officiallyResolvedTasks = useMemo(
    () =>
      orderedTasks.filter(
        (t: any) =>
          t.bucket === 'completed_today' && t.completionKind === 'officially_resolved'
      ),
    [orderedTasks]
  );

  const manageTargetTask = useMemo(
    () =>
      manageTaskId
        ? activeSequenceStops.find((t: any) => String(t.issueId) === String(manageTaskId)) ?? null
        : null,
    [activeSequenceStops, manageTaskId]
  );

  const manageGuards = useMemo(() => {
    if (!manageTargetTask) return null;
    const idx = activeSequenceStops.findIndex(
      (t: any) => String(t.issueId) === String(manageTargetTask.issueId)
    );
    const activeAtZero = Boolean(activeSequenceStops[0]?.hasActiveVisit);
    const minIdx = activeAtZero ? 1 : 0;

    let moveUpDisabled = false;
    let moveUpHint = 'Move 1 position earlier';
    if (manageTargetTask.hasActiveVisit) {
      moveUpDisabled = true;
      moveUpHint = 'Active site visit stays first';
    } else if (idx <= minIdx) {
      moveUpDisabled = true;
      moveUpHint = activeAtZero && idx === 1
        ? 'Current site visit must remain first'
        : 'Already at highest available position';
    } else if (
      (activeSequenceStops[idx - 1]?.urgencyTier ?? 3) === 1 &&
      (manageTargetTask.urgencyTier ?? 3) > 1
    ) {
      moveUpDisabled = true;
      moveUpHint = 'Cannot move ahead of an urgent issue';
    }

    let moveDownDisabled = false;
    let moveDownHint = 'Move 1 position later';
    if (manageTargetTask.hasActiveVisit) {
      moveDownDisabled = true;
      moveDownHint = 'Check out before moving active site visit';
    } else if (idx === -1 || idx >= activeSequenceStops.length - 1) {
      moveDownDisabled = true;
      moveDownHint = 'Already at lowest available position';
    } else if (
      (manageTargetTask.urgencyTier ?? 3) === 1 &&
      (activeSequenceStops[idx + 1]?.urgencyTier ?? 3) > 1
    ) {
      moveDownHint = 'Moves below a lower-urgency stop (SLA warning)';
    }

    let pinDisabled = false;
    let pinHint = manageTargetTask.pinnedByOfficer
      ? 'Remove pin from work plan'
      : 'Pin near top of movable stops';
    if (manageTargetTask.hasActiveVisit) {
      pinDisabled = true;
      pinHint = 'Active visit is already first';
    } else if (!manageTargetTask.pinnedByOfficer) {
      let dest = minIdx;
      if ((manageTargetTask.urgencyTier ?? 3) > 1) {
        while (dest < activeSequenceStops.length && (activeSequenceStops[dest]?.urgencyTier ?? 3) === 1) {
          dest++;
        }
      }
      if (idx <= dest && activeSequenceStops.length <= 2 && activeAtZero) {
        pinDisabled = true;
        pinHint = 'Only eligible stop below active visit';
      }
    }

    return {
      position: idx + 1,
      moveUpDisabled,
      moveUpHint,
      moveDownDisabled,
      moveDownHint,
      pinDisabled,
      pinHint,
    };
  }, [activeSequenceStops, manageTargetTask]);

  const capacityTotal =
    planData?.workdayCapacityMinutes ?? PLANNING_CAPACITY_CONFIG.DEFAULT_NET_CAPACITY_MINUTES;
  const estWorkMins = summary?.estimatedWorkMinutes ?? 0;
  const estTravelMins = summary?.estimatedTravelMinutes ?? 0;
  const plannedTotalMins = estWorkMins + estTravelMins;
  const remainingCapacityMins = Math.max(0, capacityTotal - plannedTotalMins);
  const capacityPct =
    activeSequenceStops.length > 0
      ? Math.round((plannedTotalMins / Math.max(1, capacityTotal)) * 100)
      : 0;
  const routeDistanceMeters =
    typeof summary?.estimatedRoadDistanceMeters === 'number'
      ? summary.estimatedRoadDistanceMeters
      : (summary?.estimatedStraightLineDistanceMeters ?? 0);

  const gpsInfo = useMemo(
    () => getGpsStatusPresentation(gpsStatus, canAskAgain),
    [canAskAgain, gpsStatus]
  );

  const unacknowledgedGuidance = useMemo(
    () => (planData?.unitOfficerGuidance ?? []).filter((g: any) => !g.acknowledgedAt),
    [planData?.unitOfficerGuidance]
  );

  const mapStops: WorkPlanMapStop[] = useMemo(
    () =>
      orderedTasks
        .filter((t: any) => t.bucket !== 'deferred' && t.bucket !== 'blocked')
        .map((t: any) => ({
          issueId: String(t.issueId),
          issueCode: t.issueCode,
          title: t.title,
          priority: t.priority,
          status: t.status,
          bucket: t.bucket,
          sequenceOrder: t.sequenceOrder,
          latitude: t.latitude ?? null,
          longitude: t.longitude ?? null,
          hasValidCoordinates: Boolean(t.hasValidCoordinates),
          slaDeadline: t.slaDeadline ?? null,
          slaBreached: Boolean(t.slaBreached),
          hasActiveVisit: Boolean(t.hasActiveVisit),
          legDistanceMeters: t.legDistanceMeters ?? null,
          legDistanceSource: t.legDistanceSource,
          legTravelMinutes: t.legTravelMinutes ?? null,
          estimatedWorkMinutes: t.estimatedWorkMinutes,
        })),
    [orderedTasks]
  );

  const renderPriorityBadge = (priority: string) => {
    const p = normalizeIssuePriorityKey(priority);
    const palette =
      p === 'critical'
        ? { bg: isDark ? 'rgba(239,68,68,0.22)' : '#FEE2E2', fg: isDark ? '#FCA5A5' : '#DC2626' }
        : p === 'high'
          ? { bg: isDark ? 'rgba(245,158,11,0.22)' : '#FEF3C7', fg: isDark ? '#FCD34D' : '#B45309' }
          : p === 'medium'
            ? { bg: isDark ? 'rgba(59,130,246,0.22)' : '#DBEAFE', fg: isDark ? '#93C5FD' : '#1D4ED8' }
            : { bg: subSurface, fg: textMuted };
    return (
      <View
        style={{
          paddingHorizontal: 7,
          paddingVertical: 2.5,
          borderRadius: 999,
          backgroundColor: palette.bg,
        }}>
        <Text style={{ fontSize: 10, fontWeight: '800', color: palette.fg }}>
          {p.toUpperCase()}
        </Text>
      </View>
    );
  };

  const renderTaskCard = (
    task: any,
    options: {
      showSequence?: boolean;
      canManage?: boolean;
      inlineTag?: string | null;
      isActiveHighlight?: boolean;
    }
  ) => {
    const sla = formatSlaCountdownCompact(task.slaDeadline, task.slaBreached);
    const checklistProgress = formatChecklistProgressSummary(task.checklistSummary);
    const hasCoords = Boolean(task.hasValidCoordinates);
    const categoryText = formatCategoryLabel(task.category);
    const durationBreakdown = formatDurationBreakdownLabel(
      task.estimatedInspectionMinutes,
      task.estimatedRepairMinutes
    );

    const cardBorderColor = options.isActiveHighlight
      ? '#0D9488'
      : task.exceedsCapacity
        ? isDark
          ? 'rgba(245,158,11,0.45)'
          : '#FDBA74'
        : borderCol;

    return (
      <View
        key={String(task.issueId)}
        style={{
          borderRadius: 18,
          backgroundColor: cardBg,
          borderWidth: options.isActiveHighlight ? 1.5 : 1,
          borderColor: cardBorderColor,
          padding: 14,
          gap: 10,
          shadowColor: options.isActiveHighlight ? '#0D9488' : '#000',
          shadowOffset: { width: 0, height: 3 },
          shadowOpacity: isDark ? 0.25 : 0.05,
          shadowRadius: 8,
          elevation: 2,
        }}>
        {/* Top Row: Sequence Badge + Code + Priority + Inline Highlight + SLA */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: 1 }}>
            {options.showSequence && task.sequenceOrder > 0 && (
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  backgroundColor: options.isActiveHighlight ? '#0D9488' : '#0F766E',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Text style={{ color: '#FFFFFF', fontSize: 11.5, fontWeight: '900' }}>
                  {task.sequenceOrder}
                </Text>
              </View>
            )}
            <Text style={{ fontSize: 11.5, fontWeight: '800', color: textMuted }}>
              #{task.issueCode}
            </Text>
            {renderPriorityBadge(task.priority)}
            {options.inlineTag && (
              <View
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 2.5,
                  borderRadius: 999,
                  backgroundColor: isDark ? 'rgba(13,148,136,0.22)' : '#CCFBF1',
                }}>
                <Text style={{ fontSize: 9.5, fontWeight: '800', color: isDark ? '#5EEAD4' : '#0F766E' }}>
                  {options.inlineTag}
                </Text>
              </View>
            )}
            {task.pinnedByOfficer && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 3,
                  paddingHorizontal: 6,
                  paddingVertical: 2.5,
                  borderRadius: 999,
                  backgroundColor: isDark ? 'rgba(56,189,248,0.16)' : '#E0F2FE',
                }}>
                <Pin size={10} color={isDark ? '#7DD3FC' : '#0284C7'} />
                <Text style={{ fontSize: 9.5, fontWeight: '800', color: isDark ? '#7DD3FC' : '#0284C7' }}>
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

        {/* Title & Readable Category / Address */}
        <View style={{ gap: 2 }}>
          <Text style={{ fontSize: 15, fontWeight: '800', color: textPrimary }} numberOfLines={2}>
            {task.title}
          </Text>
          <Text style={{ fontSize: 12, color: textMuted }} numberOfLines={2}>
            {categoryText} · {task.address || task.city || 'Location details inside issue'}
          </Text>
        </View>

        {/* Distance & Duration Details */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {typeof task.legDistanceMeters === 'number' ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingHorizontal: 9,
                paddingVertical: 4.5,
                borderRadius: 9,
                backgroundColor: subSurface,
              }}>
              <Navigation size={11} color={isDark ? '#7DD3FC' : '#0284C7'} />
              <Text style={{ fontSize: 11.5, fontWeight: '700', color: textPrimary }}>
                {formatDistance(task.legDistanceMeters)} (
                {task.legDistanceSource === 'google_routes' ? 'road estimate' : 'straight-line'})
                {typeof task.legTravelMinutes === 'number' && task.legTravelMinutes > 0
                  ? ` · ~${task.legTravelMinutes} min`
                  : ''}
              </Text>
            </View>
          ) : !hasCoords ? (
            <View
              style={{
                paddingHorizontal: 9,
                paddingVertical: 4.5,
                borderRadius: 9,
                backgroundColor: isDark ? 'rgba(245,158,11,0.16)' : '#FEF3C7',
              }}>
              <Text style={{ fontSize: 11, fontWeight: '700', color: isDark ? '#FCD34D' : '#B45309' }}>
                Coordinates missing — excluded from route distance
              </Text>
            </View>
          ) : null}

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              paddingHorizontal: 9,
              paddingVertical: 4.5,
              borderRadius: 9,
              backgroundColor: subSurface,
            }}>
            <Clock size={11} color={isDark ? '#5EEAD4' : '#0D9488'} />
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: textPrimary }}>
              ~{formatMinutesAsCompactDuration(task.estimatedWorkMinutes)} ({durationBreakdown})
            </Text>
          </View>

          {task.resourceReadiness?.hasActiveRequests && (
            <View
              style={{
                paddingHorizontal: 9,
                paddingVertical: 4.5,
                borderRadius: 9,
                backgroundColor: task.resourceReadiness.isConfirmedBlocker
                  ? isDark
                    ? 'rgba(239,68,68,0.2)'
                    : '#FEF2F2'
                  : task.resourceReadiness.status === 'resources_ready'
                    ? isDark
                      ? 'rgba(16,185,129,0.18)'
                      : '#ECFDF5'
                    : isDark
                      ? 'rgba(245,158,11,0.18)'
                      : '#FEF3C7',
              }}>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '800',
                  color: task.resourceReadiness.isConfirmedBlocker
                    ? '#DC2626'
                    : task.resourceReadiness.status === 'resources_ready'
                      ? isDark
                        ? '#6EE7B7'
                        : '#047857'
                      : isDark
                        ? '#FCD34D'
                        : '#B45309',
                }}>
                {task.resourceReadiness.label}
              </Text>
            </View>
          )}
        </View>

        {/* Visual Checklist Progress Indicator */}
        {checklistProgress.hasChecklist && (
          <View
            style={{
              padding: 10,
              borderRadius: 12,
              backgroundColor: subSurface,
              gap: 6,
            }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <ClipboardCheck size={13} color={isDark ? '#4ADE80' : '#16A34A'} />
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: textPrimary }}>
                  {checklistProgress.progressText}
                </Text>
              </View>
              {checklistProgress.photosText && (
                <View
                  style={{
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: 999,
                    backgroundColor: isDark ? 'rgba(245,158,11,0.2)' : '#FEF3C7',
                  }}>
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '800',
                      color: isDark ? '#FCD34D' : '#B45309',
                    }}>
                    {checklistProgress.photosText}
                  </Text>
                </View>
              )}
            </View>
            <View
              style={{
                height: 5,
                borderRadius: 3,
                backgroundColor: isDark ? '#0F172A' : '#E2E8F0',
                overflow: 'hidden',
              }}>
              <View
                style={{
                  height: '100%',
                  width: `${Math.round(checklistProgress.ratio * 100)}%`,
                  backgroundColor: '#10B981',
                }}
              />
            </View>
          </View>
        )}

        {/* Explainable Recommendation Reasons */}
        {Array.isArray(task.recommendationReasons) && task.recommendationReasons.length > 0 && (
          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 11,
              backgroundColor: isDark ? 'rgba(13, 148, 136, 0.12)' : '#F0FDFA',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
            }}>
            <Sparkles size={13} color={isDark ? '#5EEAD4' : '#0D9488'} />
            <Text
              style={{
                fontSize: 11.5,
                fontWeight: '600',
                color: isDark ? '#99F6E4' : '#0F766E',
                flex: 1,
              }}>
              {task.recommendationReasons.join(' · ')}
            </Text>
          </View>
        )}

        {/* Capacity Warning or Completion State */}
        {task.exceedsCapacity && (
          <Text style={{ fontSize: 11, fontWeight: '700', color: isDark ? '#FDBA74' : '#C2410C' }}>
            Exceeds remaining {formatMinutesAsCompactDuration(capacityTotal)} daily shift capacity — consider deferring non-critical stops.
          </Text>
        )}
        {task.bucket === 'completed_today' && (
          <View
            style={{
              paddingHorizontal: 9,
              paddingVertical: 4.5,
              borderRadius: 9,
              backgroundColor:
                task.completionKind === 'officially_resolved'
                  ? isDark
                    ? 'rgba(16,185,129,0.18)'
                    : '#D1FAE5'
                  : isDark
                    ? 'rgba(139,92,246,0.18)'
                    : '#F3E8FF',
              alignSelf: 'flex-start',
            }}>
            <Text
              style={{
                fontSize: 11,
                fontWeight: '800',
                color:
                  task.completionKind === 'officially_resolved'
                    ? isDark
                      ? '#6EE7B7'
                      : '#047857'
                    : isDark
                      ? '#D8B4FE'
                      : '#6B21A8',
              }}>
              {task.completionKind === 'officially_resolved'
                ? 'Officially Resolved by Unit Officer'
                : 'Submitted for Unit Officer Verification'}
            </Text>
          </View>
        )}
        {task.bucket === 'deferred' && task.deferReason && (
          <Text style={{ fontSize: 11.5, fontWeight: '600', color: textMuted }}>
            Defer reason: {task.deferReason}
          </Text>
        )}

        {/* Spacious Action Bar: Max 2 Primary Actions + Manage Menu */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
          {task.hasActiveVisit ? (
            <>
              <TouchableOpacity
                onPress={() => openIssueDetail(String(task.issueId))}
                activeOpacity={0.85}
                style={{
                  flex: 1,
                  minHeight: 40,
                  paddingHorizontal: 14,
                  paddingVertical: 9,
                  borderRadius: 12,
                  backgroundColor: '#0D9488',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}>
                <Play size={14} color="#FFFFFF" fill="#FFFFFF" />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                  Continue Work
                </Text>
              </TouchableOpacity>
              {hasCoords && (
                <TouchableOpacity
                  onPress={() =>
                    void openExternalNavigation({
                      latitude: task.latitude,
                      longitude: task.longitude,
                    })
                  }
                  activeOpacity={0.85}
                  style={{
                    minHeight: 40,
                    paddingHorizontal: 14,
                    paddingVertical: 9,
                    borderRadius: 12,
                    backgroundColor: subSurface,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                  }}>
                  <Navigation size={14} color={textPrimary} />
                  <Text style={{ fontSize: 12, fontWeight: '700', color: textPrimary }}>
                    Navigate
                  </Text>
                </TouchableOpacity>
              )}
            </>
          ) : task.bucket === 'deferred' ? (
            <>
              <TouchableOpacity
                onPress={() => openIssueDetail(String(task.issueId))}
                style={{
                  flex: 1,
                  minHeight: 38,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 11,
                  backgroundColor: subSurface,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                }}>
                <ExternalLink size={13} color={textPrimary} />
                <Text style={{ fontSize: 12, fontWeight: '700', color: textPrimary }}>
                  View Issue
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void handleRestoreDeferred(task)}
                disabled={isMutating}
                style={{
                  flex: 1,
                  minHeight: 38,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 11,
                  backgroundColor: isDark ? 'rgba(13,148,136,0.22)' : '#CCFBF1',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '800',
                    color: isDark ? '#5EEAD4' : '#0F766E',
                  }}>
                  Restore to Plan
                </Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity
                onPress={() => openIssueDetail(String(task.issueId))}
                activeOpacity={0.8}
                style={{
                  flex: 1,
                  minHeight: 40,
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                  borderRadius: 12,
                  backgroundColor: subSurface,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                }}>
                <ExternalLink size={13} color={textPrimary} />
                <Text style={{ fontSize: 12.5, fontWeight: '700', color: textPrimary }}>
                  View Issue
                </Text>
              </TouchableOpacity>

              {hasCoords && task.bucket !== 'completed_today' && (
                <TouchableOpacity
                  onPress={() =>
                    void openExternalNavigation({
                      latitude: task.latitude,
                      longitude: task.longitude,
                    })
                  }
                  activeOpacity={0.85}
                  style={{
                    flex: 1,
                    minHeight: 40,
                    paddingHorizontal: 12,
                    paddingVertical: 9,
                    borderRadius: 12,
                    backgroundColor: '#0D9488',
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                  }}>
                  <Navigation size={13} color="#FFFFFF" />
                  <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                    Navigate
                  </Text>
                </TouchableOpacity>
              )}

              {options.canManage && (
                <TouchableOpacity
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setManageTaskId(String(task.issueId));
                  }}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel={`Manage task ${task.issueCode}`}
                  style={{
                    width: 42,
                    height: 40,
                    borderRadius: 12,
                    backgroundColor: subSurface,
                    borderWidth: 1,
                    borderColor: borderCol,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <MoreVertical size={17} color={textPrimary} />
                </TouchableOpacity>
              )}
            </>
          )}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: bgMain }} edges={['top']}>
      {/* Top Header */}
      <LinearGradient
        colors={isDark ? ['#0F172A', '#064E3B'] : ['#0D9488', '#059669']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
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

          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 17, fontWeight: '900', color: '#FFFFFF' }} numberOfLines={1}>
              Smart Work Planner
            </Text>
            <Text style={{ fontSize: 11.5, fontWeight: '600', color: 'rgba(255,255,255,0.88)' }} numberOfLines={1}>
              {planData?.planningDate ?? 'Today'} ·{' '}
              {PLANNING_MODES[(planData?.mode ?? 'balanced') as PlanningMode].label}
            </Text>
          </View>

          <TouchableOpacity
            onPress={() => setShowPlanDetailsModal(true)}
            accessibilityLabel="View Plan Details"
            style={{
              width: 36,
              height: 36,
              borderRadius: 11,
              backgroundColor: 'rgba(255,255,255,0.16)',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Info size={17} color="#FFFFFF" />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => void handleRefreshPlan(false)}
            disabled={isRefreshing || isMutating}
            style={{
              paddingHorizontal: 11,
              paddingVertical: 8,
              borderRadius: 12,
              backgroundColor: 'rgba(255,255,255,0.2)',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
            }}>
            {isRefreshing ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <RefreshCw size={14} color="#FFFFFF" />
            )}
            <Text style={{ fontSize: 12, fontWeight: '800', color: '#FFFFFF' }}>Refresh</Text>
          </TouchableOpacity>
        </View>

        {/* Consistent Mode Selector */}
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 12 }}>
          {MODE_KEYS.map((m) => {
            const active = (planData?.mode ?? 'balanced') === m;
            return (
              <TouchableOpacity
                key={m}
                onPress={() => void handleModeSelect(m)}
                disabled={isMutating}
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  paddingHorizontal: 6,
                  borderRadius: 11,
                  backgroundColor: active ? '#FFFFFF' : 'rgba(255,255,255,0.14)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.82}
                  style={{
                    fontSize: 11.5,
                    fontWeight: '800',
                    color: active ? '#0F766E' : '#FFFFFF',
                  }}>
                  {PLANNING_MODES[m].label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </LinearGradient>

      {planData === undefined ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
          <ActivityIndicator size="large" color="#0D9488" />
          <Text style={{ fontSize: 13, fontWeight: '600', color: textMuted }}>
            Building your prioritized route and daily plan...
          </Text>
        </View>
      ) : (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: Math.max(32, insets.bottom + 24) }}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void handleRefreshPlan(false)}
              tintColor="#0D9488"
            />
          }>
          {/* Drift / Recalculation Banner */}
          {planData.needsRecalculation && (
            <View
              style={{
                marginHorizontal: 16,
                marginTop: 12,
                padding: 13,
                borderRadius: 16,
                backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FFFBEB',
                borderWidth: 1,
                borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
                gap: 8,
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={16} color={isDark ? '#FCD34D' : '#B45309'} />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 12.5,
                    fontWeight: '700',
                    color: isDark ? '#FDE68A' : '#92400E',
                  }}>
                  {planData.recalculationPrompt ||
                    'Your work plan has changed. Please review the updated sequence.'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => void handleRefreshPlan(false)}
                style={{
                  alignSelf: 'flex-start',
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 10,
                  backgroundColor: '#D97706',
                }}>
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#FFFFFF' }}>
                  Review &amp; Update Plan
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Unit Officer Planning Guidance */}
          {unacknowledgedGuidance.map((g: any) => (
            <View
              key={g.guidanceId}
              style={{
                marginHorizontal: 16,
                marginTop: 10,
                padding: 13,
                borderRadius: 16,
                backgroundColor: isDark ? 'rgba(14, 165, 233, 0.14)' : '#EFF6FF',
                borderWidth: 1,
                borderColor: isDark ? 'rgba(56, 189, 248, 0.35)' : '#BFDBFE',
                gap: 6,
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <MessageSquare size={14} color={isDark ? '#7DD3FC' : '#0284C7'} />
                  <Text
                    style={{ fontSize: 11.5, fontWeight: '800', color: isDark ? '#7DD3FC' : '#0369A1' }}
                    numberOfLines={1}>
                    Guidance from {g.unitOfficerName}
                  </Text>
                </View>
                {planData.plan?._id && (
                  <TouchableOpacity
                    onPress={() =>
                      void acknowledgeGuidance({
                        userId: userId as Id<'users'>,
                        planId: planData.plan!._id,
                        guidanceId: g.guidanceId,
                      })
                    }>
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: isDark ? '#5EEAD4' : '#0D9488' }}>
                      Acknowledge
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
              <Text style={{ fontSize: 13, fontWeight: '600', color: textPrimary }}>
                {g.message}
              </Text>
            </View>
          ))}

          {/* Section 1: Daily Work Overview */}
          <View
            style={{
              marginHorizontal: 16,
              marginTop: 12,
              padding: 15,
              borderRadius: 20,
              backgroundColor: cardBg,
              borderWidth: 1,
              borderColor: borderCol,
              gap: 12,
            }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14.5, fontWeight: '800', color: textPrimary }}>
                  Daily Work Overview
                </Text>
                <Text style={{ fontSize: 11.5, color: textMuted, marginTop: 1 }}>
                  {PLANNING_MODES[(planData.mode ?? 'balanced') as PlanningMode].description}
                </Text>
              </View>
              <View
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 12,
                  backgroundColor:
                    capacityPct > 100
                      ? isDark
                        ? 'rgba(239,68,68,0.2)'
                        : '#FEE2E2'
                      : capacityPct > 80
                        ? isDark
                          ? 'rgba(245,158,11,0.2)'
                          : '#FEF3C7'
                        : isDark
                          ? 'rgba(13,148,136,0.2)'
                          : '#ECFDF5',
                }}>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '900',
                    color:
                      capacityPct > 100
                        ? isDark
                          ? '#FCA5A5'
                          : '#DC2626'
                        : capacityPct > 80
                          ? isDark
                            ? '#FCD34D'
                            : '#B45309'
                          : isDark
                            ? '#5EEAD4'
                            : '#047857',
                  }}>
                  {capacityPct}% Used
                </Text>
              </View>
            </View>

            {/* Clean Utilization Progress Bar */}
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
                  width: `${Math.min(100, Math.max(0, capacityPct))}%`,
                  backgroundColor:
                    capacityPct > 100 ? '#DC2626' : capacityPct > 80 ? '#D97706' : '#0D9488',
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
                  {activeSequenceStops.length > 0
                    ? `~${formatMinutesAsCompactDuration(plannedTotalMins)}`
                    : '—'}
                </Text>
                <Text style={{ fontSize: 10.5, color: textMuted }}>
                  {activeSequenceStops.length > 0
                    ? `${formatMinutesAsCompactDuration(estWorkMins)} on-site · ${formatMinutesAsCompactDuration(estTravelMins)} travel`
                    : 'No remaining workload'}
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
                  {formatMinutesAsCompactDuration(capacityTotal)}
                </Text>
                <Text style={{ fontSize: 10.5, color: textMuted }}>
                  {capacityPct > 100
                    ? `Over by ${formatMinutesAsCompactDuration(plannedTotalMins - capacityTotal)}`
                    : `${formatMinutesAsCompactDuration(remainingCapacityMins)} remaining`}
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
                  {routeDistanceMeters > 0 ? formatDistance(routeDistanceMeters) : 'Unavailable'}
                </Text>
                <Text style={{ fontSize: 10.5, color: textMuted }}>
                  {routeDistanceMeters > 0
                    ? summary?.travelEstimateSource === 'google_routes'
                      ? 'Estimated road route'
                      : 'Straight-line estimate'
                    : 'Requires geolocated stops'}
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
                  Daily Progress
                </Text>
                <Text style={{ fontSize: 14, fontWeight: '900', color: textPrimary }}>
                  {summary?.remainingCount ?? 0} remaining
                </Text>
                <Text style={{ fontSize: 10.5, color: textMuted }}>
                  {summary?.completedTodayCount ?? 0} submitted / completed today
                </Text>
              </View>
            </View>

            {/* Clear Contextual GPS State Banner */}
            {gpsStatus !== 'granted' && (
              <View
                style={{
                  padding: 10,
                  borderRadius: 12,
                  backgroundColor: isDark ? 'rgba(245,158,11,0.14)' : '#FFFBEB',
                  borderWidth: 1,
                  borderColor: isDark ? 'rgba(245,158,11,0.3)' : '#FDE68A',
                  gap: 6,
                }}>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: isDark ? '#FCD34D' : '#92400E',
                  }}>
                  {gpsInfo.title}
                </Text>
                <Text style={{ fontSize: 11, color: isDark ? '#FDE68A' : '#B45309' }}>
                  {gpsInfo.subtitle}
                </Text>
                {(gpsInfo.showRetry || gpsInfo.showEnable || gpsInfo.showOpenSettings) && (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                    {gpsInfo.showEnable && (
                      <TouchableOpacity
                        onPress={() => void enableLocation()}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 8,
                          backgroundColor: '#D97706',
                        }}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#FFFFFF' }}>
                          Enable Location
                        </Text>
                      </TouchableOpacity>
                    )}
                    {gpsInfo.showOpenSettings && (
                      <TouchableOpacity
                        onPress={() => void openAppSettings()}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 8,
                          backgroundColor: '#D97706',
                        }}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#FFFFFF' }}>
                          Open Settings
                        </Text>
                      </TouchableOpacity>
                    )}
                    {gpsInfo.showRetry && (
                      <TouchableOpacity
                        onPress={() => void refreshGps()}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 8,
                          backgroundColor: subSurface,
                        }}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: textPrimary }}>
                          Retry Location
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            )}

            {routeMessage && summary?.travelEstimateSource !== 'google_routes' && (
              <Text style={{ fontSize: 11, fontWeight: '600', color: textMuted }}>
                {routeMessage}
              </Text>
            )}

            {/* Full-Width Responsive Segmented Control + Standalone Reset Button */}
            <View style={{ gap: 8 }}>
              <View
                style={{
                  flexDirection: 'row',
                  padding: 4,
                  borderRadius: 12,
                  backgroundColor: subSurface,
                }}>
                <TouchableOpacity
                  onPress={() => setViewMode('list')}
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    paddingVertical: 8,
                    borderRadius: 9,
                    backgroundColor: viewMode === 'list' ? cardBg : 'transparent',
                  }}>
                  <List size={14} color={viewMode === 'list' ? '#0D9488' : textMuted} />
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: '800',
                      color: viewMode === 'list' ? textPrimary : textMuted,
                    }}>
                    Sequence ({activeSequenceStops.length})
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setViewMode('map')}
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    paddingVertical: 8,
                    borderRadius: 9,
                    backgroundColor: viewMode === 'map' ? cardBg : 'transparent',
                  }}>
                  <MapIcon size={14} color={viewMode === 'map' ? '#0D9488' : textMuted} />
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: '800',
                      color: viewMode === 'map' ? textPrimary : textMuted,
                    }}>
                    Route Map
                  </Text>
                </TouchableOpacity>
              </View>

              {planData.hasManualDeviation && (
                <TouchableOpacity
                  onPress={confirmRestoreRecommended}
                  disabled={isMutating}
                  style={{
                    alignSelf: 'flex-start',
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 10,
                    backgroundColor: isDark ? 'rgba(13, 148, 136, 0.16)' : '#F0FDFA',
                    borderWidth: 1,
                    borderColor: isDark ? 'rgba(45, 212, 191, 0.32)' : '#99F6E4',
                  }}>
                  <RotateCcw size={13} color={isDark ? '#5EEAD4' : '#0D9488'} />
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '800',
                      color: isDark ? '#5EEAD4' : '#0F766E',
                    }}>
                    Restore Recommended Sequence
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {viewMode === 'map' ? (
            <WorkPlanMapView
              stops={mapStops}
              officerOrigin={officerLocation}
              hasLocationPermission={gpsStatus === 'granted'}
              routePolyline={planData.plan?.routePolyline}
              travelEstimateSource={summary?.travelEstimateSource}
              onOpenIssue={openIssueDetail}
            />
          ) : (
            <View style={{ paddingHorizontal: 16, marginTop: 14, gap: 18 }}>
              {/* Section 2: Active Site Visit (Shown ONCE, never duplicated) */}
              {activeVisitTask && (
                <View style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Play size={14} color="#0D9488" fill="#0D9488" />
                    <Text style={{ fontSize: 13, fontWeight: '800', color: textPrimary }}>
                      Active Site Visit
                    </Text>
                  </View>
                  {renderTaskCard(activeVisitTask, {
                    showSequence: true,
                    canManage: false,
                    inlineTag: 'Checked In',
                    isActiveHighlight: true,
                  })}
                </View>
              )}

              {/* Section 3: Recommended Upcoming Task (First eligible non-active task) */}
              {recommendedUpcomingTask && (
                <View style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Compass size={15} color={isDark ? '#5EEAD4' : '#0D9488'} />
                    <Text style={{ fontSize: 13, fontWeight: '800', color: textPrimary }}>
                      Recommended Upcoming Task
                    </Text>
                  </View>
                  {renderTaskCard(recommendedUpcomingTask, {
                    showSequence: true,
                    canManage: true,
                    inlineTag: 'Recommended Next',
                  })}
                </View>
              )}

              {/* Section 4: Remaining Planned Tasks */}
              {remainingOtherTasks.length > 0 && (
                <View style={{ gap: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: textPrimary }}>
                    Remaining Planned Tasks ({remainingOtherTasks.length})
                  </Text>
                  {remainingOtherTasks.map((t: any) =>
                    renderTaskCard(t, {
                      showSequence: true,
                      canManage: true,
                    })
                  )}
                </View>
              )}

              {activeSequenceStops.length === 0 && (
                <View
                  style={{
                    padding: 22,
                    borderRadius: 18,
                    backgroundColor: cardBg,
                    borderWidth: 1,
                    borderColor: borderCol,
                    alignItems: 'center',
                    gap: 6,
                  }}>
                  <CheckCircle2 size={26} color="#10B981" />
                  <Text style={{ fontSize: 14.5, fontWeight: '800', color: textPrimary }}>
                    No Upcoming Route Stops Remaining
                  </Text>
                  <Text style={{ fontSize: 12, color: textMuted, textAlign: 'center' }}>
                    Remaining issues are either deferred, blocked, submitted for verification, or
                    completed.
                  </Text>
                </View>
              )}

              {/* Section 5: Deferred Tasks */}
              {deferredTasks.length > 0 && (
                <View style={{ gap: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: textMuted }}>
                    Deferred Tasks ({deferredTasks.length})
                  </Text>
                  {deferredTasks.map((t: any) =>
                    renderTaskCard(t, { showSequence: false, canManage: false })
                  )}
                </View>
              )}

              {/* Section 6: Blocked Tasks */}
              {blockedTasks.length > 0 && (
                <View style={{ gap: 8 }}>
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: '800',
                      color: isDark ? '#FDBA74' : '#C2410C',
                    }}>
                    Blocked or Awaiting Resources ({blockedTasks.length})
                  </Text>
                  {blockedTasks.map((t: any) =>
                    renderTaskCard(t, { showSequence: false, canManage: false })
                  )}
                </View>
              )}

              {/* Section 7: Work Submitted for Verification */}
              {pendingVerificationTasks.length > 0 && (
                <View style={{ gap: 8 }}>
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: '800',
                      color: isDark ? '#C4B5FD' : '#6D28D9',
                    }}>
                    Work Submitted for Verification ({pendingVerificationTasks.length})
                  </Text>
                  {pendingVerificationTasks.map((t: any) =>
                    renderTaskCard(t, { showSequence: false, canManage: false })
                  )}
                </View>
              )}

              {/* Section 8: Completed Tasks (Officially Resolved) */}
              {officiallyResolvedTasks.length > 0 && (
                <View style={{ gap: 8 }}>
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: '800',
                      color: isDark ? '#4ADE80' : '#15803D',
                    }}>
                    Completed Tasks ({officiallyResolvedTasks.length})
                  </Text>
                  {officiallyResolvedTasks.map((t: any) =>
                    renderTaskCard(t, { showSequence: false, canManage: false })
                  )}
                </View>
              )}
            </View>
          )}
        </ScrollView>
      )}

      {/* Non-blocking Floating Action Toast */}
      {toastState.visible && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: Math.max(16, insets.bottom + 12),
            opacity: toastOpacity,
            borderRadius: 14,
            backgroundColor:
              toastState.tone === 'warning'
                ? '#B45309'
                : toastState.tone === 'success'
                  ? '#047857'
                  : '#0F172A',
            paddingHorizontal: 14,
            paddingVertical: 11,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            shadowColor: '#000',
            shadowOpacity: 0.25,
            shadowRadius: 12,
            elevation: 8,
          }}>
          {toastState.tone === 'warning' ? (
            <AlertTriangle size={16} color="#FFFFFF" />
          ) : (
            <CheckCircle2 size={16} color="#FFFFFF" />
          )}
          <Text style={{ flex: 1, fontSize: 12.5, fontWeight: '700', color: '#FFFFFF' }}>
            {toastState.message}
          </Text>
        </Animated.View>
      )}

      {/* Manage Task Bottom Sheet */}
      <Modal
        visible={Boolean(manageTargetTask)}
        transparent
        animationType="slide"
        onRequestClose={() => setManageTaskId(null)}>
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(2, 6, 23, 0.55)',
            justifyContent: 'flex-end',
          }}>
          <TouchableOpacity
            style={{ flex: 1 }}
            activeOpacity={1}
            onPress={() => setManageTaskId(null)}
          />
          {manageTargetTask && manageGuards && (
            <View
              style={{
                borderTopLeftRadius: 26,
                borderTopRightRadius: 26,
                backgroundColor: cardBg,
                borderTopWidth: 1,
                borderColor: borderCol,
                paddingHorizontal: 18,
                paddingTop: 14,
                paddingBottom: Math.max(20, insets.bottom + 14),
                gap: 10,
              }}>
              <View
                style={{
                  width: 38,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: borderCol,
                  alignSelf: 'center',
                  marginBottom: 4,
                }}
              />
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: textMuted }}>
                    Manage Stop #{manageGuards.position} · #{manageTargetTask.issueCode}
                  </Text>
                  <Text style={{ fontSize: 15, fontWeight: '800', color: textPrimary }} numberOfLines={1}>
                    {manageTargetTask.title}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setManageTaskId(null)}
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    backgroundColor: subSurface,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <X size={17} color={textPrimary} />
                </TouchableOpacity>
              </View>

              {/* Move Up */}
              <TouchableOpacity
                onPress={() => void handleReorderAction(manageTargetTask, 'move_up')}
                disabled={manageGuards.moveUpDisabled || isMutating}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 12,
                  borderRadius: 14,
                  backgroundColor: subSurface,
                  opacity: manageGuards.moveUpDisabled ? 0.45 : 1,
                }}>
                <ArrowUp size={18} color={textPrimary} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: textPrimary }}>
                    Move Up
                  </Text>
                  <Text style={{ fontSize: 11, color: textMuted }}>{manageGuards.moveUpHint}</Text>
                </View>
              </TouchableOpacity>

              {/* Move Down */}
              <TouchableOpacity
                onPress={() => void handleReorderAction(manageTargetTask, 'move_down')}
                disabled={manageGuards.moveDownDisabled || isMutating}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 12,
                  borderRadius: 14,
                  backgroundColor: subSurface,
                  opacity: manageGuards.moveDownDisabled ? 0.45 : 1,
                }}>
                <ArrowDown size={18} color={textPrimary} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: textPrimary }}>
                    Move Down
                  </Text>
                  <Text style={{ fontSize: 11, color: textMuted }}>{manageGuards.moveDownHint}</Text>
                </View>
              </TouchableOpacity>

              {/* Pin / Unpin */}
              <TouchableOpacity
                onPress={() =>
                  void handleReorderAction(
                    manageTargetTask,
                    manageTargetTask.pinnedByOfficer ? 'unpin' : 'pin'
                  )
                }
                disabled={manageGuards.pinDisabled || isMutating}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 12,
                  borderRadius: 14,
                  backgroundColor: subSurface,
                  opacity: manageGuards.pinDisabled ? 0.45 : 1,
                }}>
                {manageTargetTask.pinnedByOfficer ? (
                  <PinOff size={18} color="#0D9488" />
                ) : (
                  <Pin size={18} color="#0D9488" />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: textPrimary }}>
                    {manageTargetTask.pinnedByOfficer ? 'Unpin Task' : 'Pin Near Top'}
                  </Text>
                  <Text style={{ fontSize: 11, color: textMuted }}>{manageGuards.pinHint}</Text>
                </View>
              </TouchableOpacity>

              {/* Adjust Duration */}
              <TouchableOpacity
                onPress={() => {
                  const target = manageTargetTask;
                  setManageTaskId(null);
                  setDeviationModal({
                    visible: true,
                    type: 'duration',
                    task: target,
                    reasonText: '',
                    durationText: String(target.estimatedWorkMinutes ?? 45),
                  });
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 12,
                  borderRadius: 14,
                  backgroundColor: subSurface,
                }}>
                <Wrench size={18} color={textPrimary} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: textPrimary }}>
                    Adjust Estimated Duration
                  </Text>
                  <Text style={{ fontSize: 11, color: textMuted }}>
                    Currently ~{formatMinutesAsCompactDuration(manageTargetTask.estimatedWorkMinutes)}
                  </Text>
                </View>
              </TouchableOpacity>

              {/* Defer Task */}
              {!manageTargetTask.hasActiveVisit && (
                <TouchableOpacity
                  onPress={() => {
                    const target = manageTargetTask;
                    setManageTaskId(null);
                    setDeviationModal({
                      visible: true,
                      type: 'defer',
                      task: target,
                      reasonText: '',
                      durationText: '',
                      warning:
                        normalizeIssuePriorityKey(target.priority) === 'critical' ||
                        target.slaBreached
                          ? 'Deferring a critical or overdue issue requires an operational reason.'
                          : null,
                    });
                  }}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    padding: 12,
                    borderRadius: 14,
                    backgroundColor: isDark ? 'rgba(239,68,68,0.14)' : '#FEF2F2',
                  }}>
                  <Ban size={18} color={isDark ? '#FCA5A5' : '#DC2626'} />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 13.5,
                        fontWeight: '700',
                        color: isDark ? '#FCA5A5' : '#DC2626',
                      }}>
                      Defer Task
                    </Text>
                    <Text style={{ fontSize: 11, color: textMuted }}>
                      Move out of today’s active route sequence
                    </Text>
                  </View>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      </Modal>

      {/* Plan Details Modal */}
      <Modal
        visible={showPlanDetailsModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowPlanDetailsModal(false)}>
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(2, 6, 23, 0.6)',
            justifyContent: 'center',
            padding: 20,
          }}>
          <View
            style={{
              borderRadius: 22,
              backgroundColor: cardBg,
              borderWidth: 1,
              borderColor: borderCol,
              padding: 18,
              gap: 10,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: textPrimary }}>
                Plan Details
              </Text>
              <TouchableOpacity onPress={() => setShowPlanDetailsModal(false)}>
                <X size={18} color={textMuted} />
              </TouchableOpacity>
            </View>
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 12.5, color: textMuted }}>
                Planning Date: <Text style={{ fontWeight: '700', color: textPrimary }}>{planData?.planningDate}</Text>
              </Text>
              <Text style={{ fontSize: 12.5, color: textMuted }}>
                Timezone: <Text style={{ fontWeight: '700', color: textPrimary }}>{planData?.timezone}</Text>
              </Text>
              <Text style={{ fontSize: 12.5, color: textMuted }}>
                Planning Mode:{' '}
                <Text style={{ fontWeight: '700', color: textPrimary }}>
                  {PLANNING_MODES[(planData?.mode ?? 'balanced') as PlanningMode].label}
                </Text>
              </Text>
              <Text style={{ fontSize: 12.5, color: textMuted }}>
                Plan Revision:{' '}
                <Text style={{ fontWeight: '700', color: textPrimary }}>
                  {planData?.hasPersistedPlan ? `Revision ${planData.planRevision}` : 'Preview (unsaved)'}
                </Text>
              </Text>
              {planData?.plan?.algorithmVersion && (
                <Text style={{ fontSize: 12.5, color: textMuted }}>
                  Engine Version:{' '}
                  <Text style={{ fontWeight: '700', color: textPrimary }}>
                    {planData.plan.algorithmVersion}
                  </Text>
                </Text>
              )}
              {planData?.generatedAt && (
                <Text style={{ fontSize: 12.5, color: textMuted }}>
                  Generated:{' '}
                  <Text style={{ fontWeight: '700', color: textPrimary }}>
                    {formatActivityTimestamp(planData.generatedAt, tzOffset)}
                  </Text>
                </Text>
              )}
              {planData?.plan?.lastRecalculationReason && (
                <Text style={{ fontSize: 12.5, color: textMuted }}>
                  Last Update:{' '}
                  <Text style={{ fontWeight: '700', color: textPrimary }}>
                    {planData.plan.lastRecalculationReason}
                  </Text>
                </Text>
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* Manual Defer / Duration Edit Modal */}
      <Modal
        visible={deviationModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setDeviationModal((p) => ({ ...p, visible: false }))}>
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(2, 6, 23, 0.65)',
            justifyContent: 'center',
            padding: 20,
          }}>
          <View
            style={{
              borderRadius: 22,
              backgroundColor: cardBg,
              borderWidth: 1,
              borderColor: borderCol,
              padding: 18,
              gap: 12,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: textPrimary }}>
                {deviationModal.type === 'defer'
                  ? 'Defer Planned Task'
                  : 'Adjust Estimated On-Site Time'}
              </Text>
              <TouchableOpacity
                onPress={() => setDeviationModal((p) => ({ ...p, visible: false }))}>
                <X size={18} color={textMuted} />
              </TouchableOpacity>
            </View>

            {deviationModal.warning && (
              <View
                style={{
                  padding: 10,
                  borderRadius: 10,
                  backgroundColor: isDark ? 'rgba(245,158,11,0.18)' : '#FEF3C7',
                }}>
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: isDark ? '#FCD34D' : '#92400E' }}>
                  {deviationModal.warning}
                </Text>
              </View>
            )}

            {deviationModal.type === 'defer' ? (
              <TextInput
                placeholder="Reason for deferring (required for critical or overdue issues)..."
                placeholderTextColor={textMuted}
                value={deviationModal.reasonText}
                onChangeText={(txt) => setDeviationModal((p) => ({ ...p, reasonText: txt }))}
                multiline
                style={{
                  minHeight: 84,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: borderCol,
                  backgroundColor: subSurface,
                  color: textPrimary,
                  padding: 12,
                  textAlignVertical: 'top',
                }}
              />
            ) : (
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: textMuted }}>
                  Approximate total minutes on site (10–360 minutes). Official SLA deadlines
                  remain unchanged.
                </Text>
                <TextInput
                  placeholder="45"
                  placeholderTextColor={textMuted}
                  keyboardType="number-pad"
                  value={deviationModal.durationText}
                  onChangeText={(txt) => setDeviationModal((p) => ({ ...p, durationText: txt }))}
                  style={{
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: borderCol,
                    backgroundColor: subSurface,
                    color: textPrimary,
                    padding: 12,
                    fontSize: 15,
                    fontWeight: '700',
                  }}
                />
              </View>
            )}

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
              <TouchableOpacity
                onPress={() => setDeviationModal((p) => ({ ...p, visible: false }))}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: 12,
                  backgroundColor: subSurface,
                  alignItems: 'center',
                }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: textPrimary }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void submitDeviationModal()}
                disabled={isMutating}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: 12,
                  backgroundColor: '#0D9488',
                  alignItems: 'center',
                  flexDirection: 'row',
                  justifyContent: 'center',
                  gap: 6,
                }}>
                <Check size={15} color="#FFFFFF" />
                <Text style={{ fontSize: 13, fontWeight: '800', color: '#FFFFFF' }}>Confirm</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
