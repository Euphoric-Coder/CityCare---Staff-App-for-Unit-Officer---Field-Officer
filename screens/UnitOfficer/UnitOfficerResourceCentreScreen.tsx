import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useNavigation } from '@react-navigation/native';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Cpu,
  ExternalLink,
  Flame,
  History,
  MapPin,
  MessageSquare,
  Minus,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react-native';
import { useMutation, useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import { useUser } from 'context/UserContext';
import {
  ResourceCondition,
  getResourceAvailabilityLabel,
  getResourceRequestStatusLabel,
  getResourceTypeLabel,
  getUnitLabel,
} from 'lib/resourceConfig';
import { getSpatialTheme } from 'lib/spatialTheme';
import {
  FuturisticBeaconBadge,
  RadialTelemetryRing,
  ResourceLifecycleStepper,
  SpatialGlassCard,
  StockHealthBar,
  formatQuantityWithUnit,
  formatResourceTimestamp,
  getAvailabilityTone,
  getRequestStatusTone,
  getResourceTypeVisual,
} from 'components/shared/ResourceUiPrimitives';

const EMPTY_LIST: any[] = [];

type UOTabKey = 'pending' | 'approved' | 'issued' | 'returns' | 'shortages' | 'inventory';

const RESOURCE_TYPE_FILTERS = [
  { key: 'all', label: 'All Types' },
  { key: 'consumable_material', label: 'Materials' },
  { key: 'reusable_equipment', label: 'Equipment' },
  { key: 'manpower', label: 'Manpower' },
  { key: 'vehicle', label: 'Vehicles' },
] as const;

const DEPOT_PRESETS = [
  'Central Municipal Depot',
  'Electrical Store Yard',
  'Civil Maintenance Yard',
] as const;

const RETURN_CONDITIONS: { key: ResourceCondition; label: string }[] = [
  { key: 'operational', label: 'Operational' },
  { key: 'needs_maintenance', label: 'Needs Maint.' },
  { key: 'damaged', label: 'Damaged' },
  { key: 'lost', label: 'Lost' },
];

export default function UnitOfficerResourceCentreScreen() {
  const navigation = useNavigation<any>();
  const user = useUser();
  const isDark = useColorScheme() === 'dark';
  const spatial = getSpatialTheme(isDark);
  const insets = useSafeAreaInsets();
  const userId = user?.id as Id<'users'> | undefined;

  const reqData = useQuery(
    api.resources.getUnitOfficerResourceRequests,
    userId ? { userId } : 'skip'
  );
  const dashData = useQuery(
    api.resources.getUnitOfficerResourceDashboard,
    userId ? { userId } : 'skip'
  );
  const cityInventory = useQuery(
    api.resources.getAvailableResources,
    userId ? { userId } : 'skip'
  );

  const reviewRequest = useMutation(api.resources.reviewResourceRequest);
  const reserveResources = useMutation(api.resources.reserveResources);
  const issueResources = useMutation(api.resources.issueResources);
  const confirmReturn = useMutation(api.resources.confirmResourceReturn);
  const escalateShortage = useMutation(api.resources.escalateResourceShortage);

  const [activeTab, setActiveTab] = useState<UOTabKey>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [stockTypeFilter, setStockTypeFilter] = useState<string>('all');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [selectedReqId, setSelectedReqId] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);

  // Review / Issuance / Escalation form states inside Detail Sheet
  const [itemApprovedQty, setItemApprovedQty] = useState<Record<string, string>>({});
  const [itemAltInvId, setItemAltInvId] = useState<Record<string, string>>({});
  const [altPickerItemId, setAltPickerItemId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [decisionNote, setDecisionNote] = useState('');
  const [reviewValidationError, setReviewValidationError] = useState<string | null>(null);
  const [collectionLocation, setCollectionLocation] = useState('Central Municipal Depot');
  const [escalateReason, setEscalateReason] = useState('');

  // Confirm Return modal state
  const [returnItemCtx, setReturnItemCtx] = useState<{ req: any; item: any } | null>(null);
  const [retGoodQty, setRetGoodQty] = useState('0');
  const [retDamagedQty, setRetDamagedQty] = useState('0');
  const [retCondition, setRetCondition] = useState<ResourceCondition>('operational');
  const [retNotes, setRetNotes] = useState('');

  const bgMain = isDark ? '#030712' : '#EEF2F7';

  const requests = reqData?.requests ?? EMPTY_LIST;
  const openEscalations = dashData?.openEscalations ?? EMPTY_LIST;
  const invSum = dashData?.inventorySummary;
  const stockReadinessPct =
    invSum && invSum.totalItems > 0
      ? Math.round(
          (Math.max(0, invSum.totalItems - invSum.lowStockItems - invSum.outOfStockItems) /
            invSum.totalItems) *
            100
        )
      : 100;

  const selectedReq = useMemo(
    () =>
      selectedReqId
        ? requests.find((r: any) => String(r._id) === String(selectedReqId)) ?? null
        : null,
    [requests, selectedReqId]
  );

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let base = requests;
    if (activeTab === 'pending') {
      base = requests.filter(
        (r: any) => r.status === 'pending_approval' || r.status === 'partially_approved'
      );
    } else if (activeTab === 'approved') {
      base = requests.filter((r: any) => r.status === 'approved' || r.status === 'partially_approved');
    } else if (activeTab === 'issued') {
      base = requests.filter((r: any) =>
        ['partially_issued', 'issued', 'received', 'in_use', 'completed'].includes(r.status)
      );
    } else if (activeTab === 'returns') {
      base = requests.filter((r: any) =>
        (r.items ?? []).some(
          (i: any) =>
            (i.pendingReturnQuantity ?? 0) > 0 ||
            (i.returnRequired &&
              (i.issuedQuantity ?? 0) > (i.returnedQuantity ?? 0) + (i.damagedQuantity ?? 0))
        )
      );
    } else if (activeTab === 'shortages') {
      base = requests.filter(
        (r: any) => r.status === 'awaiting_availability' || r.hasShortageEscalation
      );
    }

    return base
      .filter((r: any) => (urgentOnly ? r.urgency === 'urgent' : true))
      .filter((r: any) => {
        if (!q) return true;
        return (
          String(r.requestCode || '').toLowerCase().includes(q) ||
          String(r.issueCode || '').toLowerCase().includes(q) ||
          String(r.issueTitle || '').toLowerCase().includes(q) ||
          String(r.fieldOfficerName || '').toLowerCase().includes(q) ||
          (r.items ?? []).some((i: any) => String(i.resourceName || '').toLowerCase().includes(q))
        );
      });
  }, [requests, activeTab, searchQuery, urgentOnly]);

  const filteredInventory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (cityInventory ?? [])
      .filter((inv: any) => (stockTypeFilter === 'all' ? true : inv.resourceType === stockTypeFilter))
      .filter((inv: any) =>
        lowStockOnly
          ? inv.availabilityStatus === 'low_stock' ||
            inv.availabilityStatus === 'out_of_stock' ||
            inv.availabilityStatus === 'unavailable' ||
            inv.availableQuantity <= inv.minStockThreshold
          : true
      )
      .filter((inv: any) => {
        if (!q) return true;
        return (
          String(inv.resourceName || '').toLowerCase().includes(q) ||
          String(inv.resourceCode || '').toLowerCase().includes(q) ||
          String(inv.storageLocation || '').toLowerCase().includes(q) ||
          String(inv.department || '').toLowerCase().includes(q)
        );
      });
  }, [cityInventory, stockTypeFilter, lowStockOnly, searchQuery]);

  const openRequestDetail = (req: any) => {
    Haptics.selectionAsync().catch(() => {});
    const qtyMap: Record<string, string> = {};
    const altMap: Record<string, string> = {};
    for (const item of req.items ?? []) {
      qtyMap[item.itemId] = String(
        item.approvedQuantity > 0 ? item.approvedQuantity : item.requestedQuantity
      );
      if (item.alternativeInventoryId) altMap[item.itemId] = String(item.alternativeInventoryId);
    }
    setItemApprovedQty(qtyMap);
    setItemAltInvId(altMap);
    setAltPickerItemId(null);
    setShowHistory(false);
    setDecisionNote('');
    setReviewValidationError(null);
    setEscalateReason('');
    if (req.collectionLocation) setCollectionLocation(req.collectionLocation);
    setSelectedReqId(String(req._id));
  };

  const adjustItemApprovedQty = (itemId: string, delta: number, maxFallback = 500) => {
    Haptics.selectionAsync().catch(() => {});
    setItemApprovedQty((prev) => {
      const curr = Math.max(0, Math.round(Number(prev[itemId] ?? 0) || 0));
      const next = Math.max(0, Math.min(maxFallback, curr + delta));
      return { ...prev, [itemId]: String(next) };
    });
  };

  const handleReviewAction = async (
    decision:
      | 'approve_all'
      | 'partial_approve'
      | 'reject'
      | 'request_clarification'
      | 'suggest_alternative'
  ) => {
    if (!userId || !selectedReq || isMutating) return;
    const trimmedNote = decisionNote.trim();

    if (decision === 'request_clarification' && trimmedNote.length < 5) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      setReviewValidationError(
        'Enter your clarification question for the Field Officer (at least 5 characters) in Officer Note above.'
      );
      return;
    }

    if (decision === 'reject' && trimmedNote.length < 5) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      setReviewValidationError(
        'Enter a clear rejection reason (at least 5 characters) in Officer Note above before rejecting.'
      );
      return;
    }

    const itemDecisions = (selectedReq.items ?? []).map((item: any) => {
      const appr = Math.max(
        0,
        Math.min(
          item.requestedQuantity,
          Math.round(Number(itemApprovedQty[item.itemId] ?? item.requestedQuantity))
        )
      );
      return {
        itemId: item.itemId,
        approvedQuantity: appr,
        awaitingQuantity: Math.max(0, item.requestedQuantity - appr),
        alternativeInventoryId: itemAltInvId[item.itemId]
          ? (itemAltInvId[item.itemId] as Id<'resourceInventory'>)
          : undefined,
        decisionReason: trimmedNote || undefined,
      };
    });

    const hasReducedQty = itemDecisions.some((d: any) => d.awaitingQuantity > 0);
    if (decision === 'partial_approve') {
      if (!hasReducedQty) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        setReviewValidationError(
          'Reduce Approve Qty below Requested on at least one item to apply a Partial Approval, or tap Approve All.'
        );
        return;
      }
      if (trimmedNote.length < 5) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        setReviewValidationError(
          'Enter a brief reason (min 5 characters) explaining the partial quantity reduction.'
        );
        return;
      }
    }

    setReviewValidationError(null);
    setIsMutating(true);
    try {
      await reviewRequest({
        userId,
        requestId: selectedReq._id,
        decision,
        itemDecisions,
        notes: trimmedNote || undefined,
        reason: trimmedNote || undefined,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setDecisionNote('');
      setAltPickerItemId(null);
    } catch (err: any) {
      const msg = err?.data || err?.message || 'Unable to submit review decision.';
      setReviewValidationError(String(msg));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } finally {
      setIsMutating(false);
    }
  };

  const handleReserve = async () => {
    if (!userId || !selectedReq || isMutating) return;
    setIsMutating(true);
    try {
      await reserveResources({
        userId,
        requestId: selectedReq._id,
        collectionLocation: collectionLocation.trim() || undefined,
        idempotencyKey: `res_${selectedReq._id}_${Date.now()}`,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err: any) {
      Alert.alert('Reservation Error', err?.message || 'Unable to reserve resources.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleIssue = async () => {
    if (!userId || !selectedReq || isMutating) return;
    if (collectionLocation.trim().length < 2) {
      Alert.alert('Collection Location Required', 'Enter the municipal collection depot/location.');
      return;
    }
    setIsMutating(true);
    try {
      await issueResources({
        userId,
        requestId: selectedReq._id,
        collectionLocation: collectionLocation.trim(),
        notes: decisionNote.trim() || undefined,
        idempotencyKey: `iss_${selectedReq._id}_${Date.now()}`,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err: any) {
      Alert.alert('Issuance Error', err?.message || 'Unable to issue resources.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleEscalateShortageItem = async (req: any, item: any) => {
    if (!userId || isMutating) return;
    const reason =
      escalateReason.trim() ||
      `Insufficient stock of ${item.resourceName} (need ${item.requestedQuantity}, avail ${item.liveAvailableQuantity ?? 0}).`;
    setIsMutating(true);
    try {
      await escalateShortage({
        userId,
        requestId: req._id,
        inventoryId: item.inventoryId,
        resourceName: item.resourceName,
        resourceType: item.resourceType,
        unit: item.unit,
        requiredQuantity: item.requestedQuantity,
        availableQuantity: item.liveAvailableQuantity ?? 0,
        affectedIssueIds: [req.issueId],
        priority: req.urgency === 'urgent' || req.issuePriority === 'critical' ? 'critical' : 'high',
        shortageExplanation: reason,
        slaImpactSummary: req.issueSlaBreached ? 'SLA already breached' : undefined,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      Alert.alert(
        'Escalated to City Admin',
        `${item.resourceName} shortage escalated for stock replenishment.`
      );
    } catch (err: any) {
      Alert.alert('Escalation Error', err?.message || 'Unable to escalate shortage.');
    } finally {
      setIsMutating(false);
    }
  };

  const summary = reqData?.summary;
  const anyAltChosen = Object.values(itemAltInvId).some(Boolean);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: bgMain }} edges={['top']}>
      {/* Spatial Cockpit Header */}
      <LinearGradient
        colors={
          isDark
            ? ['#020617', '#082F49', '#064E3B']
            : ['#0F172A', '#0E7490', '#059669']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: 15,
          gap: 12,
          borderBottomLeftRadius: 26,
          borderBottomRightRadius: 26,
        }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={{
              width: 40,
              height: 40,
              borderRadius: 14,
              backgroundColor: 'rgba(255,255,255,0.12)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.22)',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <ArrowLeft size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Cpu size={11} color="#67E8F9" />
              <Text
                style={{
                  fontSize: 9.5,
                  fontWeight: '900',
                  color: '#67E8F9',
                  letterSpacing: 1.15,
                }}>
                UNIT LOGISTICS · TELEMETRY HUB
              </Text>
            </View>
            <Text style={{ fontSize: 18.5, fontWeight: '900', color: '#FFFFFF', letterSpacing: -0.3 }}>
              Resource Command
            </Text>
          </View>
          <RadialTelemetryRing
            percentage={stockReadinessPct}
            size={48}
            strokeWidth={4.5}
            centerValue={`${stockReadinessPct}%`}
            isDark={isDark}
            gradientId="uoHeaderStockRing"
            invertColors
          />
        </View>

        {/* Frosted HUD Telemetry Dock */}
        {summary && (
          <View
            style={{
              flexDirection: 'row',
              borderRadius: 16,
              backgroundColor: 'rgba(255,255,255,0.11)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.18)',
              paddingVertical: 8,
              paddingHorizontal: 6,
            }}>
            {(
              [
                { label: 'Pending', count: summary.pendingCount, tab: 'pending' as UOTabKey },
                { label: 'Ready', count: summary.approvedCount, tab: 'approved' as UOTabKey },
                { label: 'Urgent', count: summary.urgentCount, tab: 'pending' as UOTabKey, urgent: true },
                {
                  label: 'Shortage',
                  count: Math.max(summary.awaitingAvailabilityCount, openEscalations.length),
                  tab: 'shortages' as UOTabKey,
                },
                { label: 'Returns', count: summary.outstandingReturnsCount, tab: 'returns' as UOTabKey },
              ]
            ).map((kpi, idx) => {
              const selected = activeTab === kpi.tab && Boolean(kpi.urgent) === urgentOnly;
              return (
                <TouchableOpacity
                  key={kpi.label}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setActiveTab(kpi.tab);
                    setUrgentOnly(Boolean(kpi.urgent));
                  }}
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    paddingVertical: 2,
                    borderLeftWidth: idx === 0 ? 0 : 1,
                    borderLeftColor: 'rgba(255,255,255,0.14)',
                  }}>
                  <Text
                    style={{
                      fontSize: 15.5,
                      fontWeight: '900',
                      color: '#FFFFFF',
                      fontVariant: ['tabular-nums'],
                    }}>
                    {kpi.count}
                  </Text>
                  <Text style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.82)' }}>
                    {kpi.label}
                  </Text>
                  {selected && (
                    <View
                      style={{
                        marginTop: 3,
                        width: 16,
                        height: 2.5,
                        borderRadius: 999,
                        backgroundColor: '#67E8F9',
                      }}
                    />
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </LinearGradient>

      {/* Command Search + Spatial Queue Filter Bar */}
      <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 9 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 13,
              borderRadius: 15,
              backgroundColor: spatial.surfaceOpaque,
              borderWidth: 1,
              borderColor: spatial.borderHairline,
            }}>
            <Search size={15} color={spatial.accentCyan} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={
                activeTab === 'inventory'
                  ? 'Search SKU, item name, depot...'
                  : 'Jump to #request, #issue, officer, item...'
              }
              placeholderTextColor={spatial.textMuted}
              style={{ flex: 1, paddingVertical: 10, color: spatial.textPrimary, fontSize: 13 }}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <X size={15} color={spatial.textMuted} />
              </TouchableOpacity>
            )}
          </View>

          {activeTab !== 'inventory' ? (
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setUrgentOnly((u) => !u);
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 12,
                paddingVertical: 10.5,
                borderRadius: 15,
                backgroundColor: urgentOnly ? '#DC2626' : spatial.surfaceOpaque,
                borderWidth: 1,
                borderColor: urgentOnly ? '#DC2626' : spatial.borderHairline,
              }}>
              <Flame size={14} color={urgentOnly ? '#FFFFFF' : '#EF4444'} />
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: '800',
                  color: urgentOnly ? '#FFFFFF' : spatial.textPrimary,
                }}>
                Urgent
              </Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setLowStockOnly((l) => !l);
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 12,
                paddingVertical: 10.5,
                borderRadius: 15,
                backgroundColor: lowStockOnly ? '#D97706' : spatial.surfaceOpaque,
                borderWidth: 1,
                borderColor: lowStockOnly ? '#D97706' : spatial.borderHairline,
              }}>
              <AlertTriangle size={14} color={lowStockOnly ? '#FFFFFF' : '#F59E0B'} />
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: '800',
                  color: lowStockOnly ? '#FFFFFF' : spatial.textPrimary,
                }}>
                Low
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Queue Pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 7, paddingRight: 16 }}>
          {(
            [
              { key: 'pending', label: 'Approval Queue', count: summary?.pendingCount ?? 0 },
              { key: 'approved', label: 'Reserve / Issue', count: summary?.approvedCount ?? 0 },
              { key: 'issued', label: 'Issued & Active', count: summary?.awaitingAckCount ?? 0 },
              { key: 'returns', label: 'Returns', count: summary?.outstandingReturnsCount ?? 0 },
              {
                key: 'shortages',
                label: 'Shortages',
                count: Math.max(summary?.awaitingAvailabilityCount ?? 0, openEscalations.length),
              },
              { key: 'inventory', label: 'City Stock', count: (cityInventory ?? []).length },
            ] as { key: UOTabKey; label: string; count: number }[]
          ).map((tab) => {
            const active = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setActiveTab(tab.key);
                }}
                style={{ borderRadius: 999, overflow: 'hidden' }}>
                {active ? (
                  <LinearGradient
                    colors={['#0891B2', '#10B981']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 13,
                      paddingVertical: 8,
                    }}>
                    <Text style={{ fontSize: 12, fontWeight: '900', color: '#FFFFFF' }}>
                      {tab.label}
                    </Text>
                    <View
                      style={{
                        paddingHorizontal: 6,
                        paddingVertical: 1.5,
                        borderRadius: 999,
                        backgroundColor: 'rgba(255,255,255,0.22)',
                      }}>
                      <Text
                        style={{
                          fontSize: 10,
                          fontWeight: '900',
                          color: '#FFFFFF',
                          fontVariant: ['tabular-nums'],
                        }}>
                        {tab.count}
                      </Text>
                    </View>
                  </LinearGradient>
                ) : (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 13,
                      paddingVertical: 8,
                      borderRadius: 999,
                      backgroundColor: spatial.surfaceOpaque,
                      borderWidth: 1,
                      borderColor: spatial.borderHairline,
                    }}>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: spatial.textSecondary }}>
                      {tab.label}
                    </Text>
                    <View
                      style={{
                        paddingHorizontal: 6,
                        paddingVertical: 1.5,
                        borderRadius: 999,
                        backgroundColor: spatial.surfaceMuted,
                      }}>
                      <Text
                        style={{
                          fontSize: 10,
                          fontWeight: '800',
                          color: spatial.textMuted,
                          fontVariant: ['tabular-nums'],
                        }}>
                        {tab.count}
                      </Text>
                    </View>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {activeTab === 'inventory' && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, paddingRight: 16 }}>
            {RESOURCE_TYPE_FILTERS.map((tf) => {
              const active = stockTypeFilter === tf.key;
              return (
                <TouchableOpacity
                  key={tf.key}
                  onPress={() => setStockTypeFilter(tf.key)}
                  style={{
                    paddingHorizontal: 11,
                    paddingVertical: 5.5,
                    borderRadius: 10,
                    backgroundColor: active ? spatial.accentCyanSoftBg : spatial.surfaceOpaque,
                    borderWidth: 1,
                    borderColor: active ? spatial.accentCyan : spatial.borderHairline,
                  }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '800',
                      color: active ? spatial.accentCyan : spatial.textMuted,
                    }}>
                    {tf.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}
      </View>

      {/* Main Spatial Workspace */}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          gap: 13,
          paddingBottom: Math.max(28, insets.bottom + 18),
        }}>
        {reqData === undefined || dashData === undefined ? (
          <ActivityIndicator size="large" color={spatial.accentCyan} style={{ marginTop: 32 }} />
        ) : activeTab === 'inventory' ? (
          filteredInventory.length === 0 ? (
            <SpatialGlassCard isDark={isDark} innerStyle={{ padding: 28, alignItems: 'center', gap: 8 }}>
              <PackageCheck size={32} color={spatial.textMuted} />
              <Text style={{ fontSize: 15, fontWeight: '800', color: spatial.textPrimary }}>
                No Matching Stock SKUs
              </Text>
              <Text style={{ fontSize: 12, color: spatial.textMuted, textAlign: 'center' }}>
                Adjust search query or resource type filters above.
              </Text>
            </SpatialGlassCard>
          ) : (
            filteredInventory.map((inv: any) => {
              const visual = getResourceTypeVisual(inv.resourceType, isDark);
              const availTone = getAvailabilityTone(inv.availabilityStatus, isDark);
              const TypeIcon = visual.Icon;
              const pct =
                (inv.totalStock ?? 0) > 0
                  ? Math.round(((inv.availableQuantity ?? 0) / inv.totalStock) * 100)
                  : (inv.availableQuantity ?? 0) > 0
                    ? 100
                    : 0;
              return (
                <SpatialGlassCard key={String(inv._id)} isDark={isDark} innerStyle={{ padding: 15, gap: 11 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                    <View
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 13,
                        backgroundColor: visual.bg,
                        borderWidth: 1,
                        borderColor: visual.border,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}>
                      <TypeIcon size={19} color={visual.color} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 14.5, fontWeight: '800', color: spatial.textPrimary }} numberOfLines={1}>
                        {inv.resourceName}
                      </Text>
                      <Text style={{ fontSize: 11, color: spatial.textMuted }} numberOfLines={1}>
                        {inv.resourceCode} · {visual.label} · {inv.department}
                      </Text>
                    </View>
                    <RadialTelemetryRing
                      percentage={pct}
                      size={46}
                      strokeWidth={4.5}
                      centerValue={`${pct}%`}
                      isDark={isDark}
                      gradientId={`uoInv_${String(inv._id).slice(-6)}`}
                    />
                  </View>

                  <StockHealthBar
                    available={inv.availableQuantity ?? 0}
                    total={inv.totalStock ?? 0}
                    minThreshold={inv.minStockThreshold ?? 1}
                    availabilityStatus={inv.availabilityStatus}
                    isDark={isDark}
                  />

                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <View style={{ flexDirection: 'row', gap: 12 }}>
                      <View>
                        <Text
                          style={{
                            fontSize: 13.5,
                            fontWeight: '900',
                            color: availTone.text,
                            fontVariant: ['tabular-nums'],
                          }}>
                          {inv.availableQuantity} {getUnitLabel(inv.unit)}
                        </Text>
                        <Text style={{ fontSize: 9.5, fontWeight: '700', color: spatial.textMuted }}>
                          Available
                        </Text>
                      </View>
                      <View>
                        <Text
                          style={{
                            fontSize: 13.5,
                            fontWeight: '800',
                            color: spatial.textPrimary,
                            fontVariant: ['tabular-nums'],
                          }}>
                          {inv.reservedQuantity}
                        </Text>
                        <Text style={{ fontSize: 9.5, fontWeight: '700', color: spatial.textMuted }}>
                          Reserved
                        </Text>
                      </View>
                      <View>
                        <Text
                          style={{
                            fontSize: 13.5,
                            fontWeight: '800',
                            color: spatial.accentCyan,
                            fontVariant: ['tabular-nums'],
                          }}>
                          {inv.issuedQuantity}
                        </Text>
                        <Text style={{ fontSize: 9.5, fontWeight: '700', color: spatial.textMuted }}>
                          Issued
                        </Text>
                      </View>
                    </View>

                    <FuturisticBeaconBadge
                      label={getResourceAvailabilityLabel(inv.availabilityStatus).toUpperCase()}
                      tone={availTone}
                    />
                  </View>

                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      paddingHorizontal: 9,
                      paddingVertical: 5,
                      borderRadius: 9,
                      backgroundColor: spatial.surfaceMuted,
                    }}>
                    <MapPin size={11} color={spatial.accentCyan} />
                    <Text style={{ fontSize: 11, fontWeight: '600', color: spatial.textSecondary }} numberOfLines={1}>
                      {inv.storageLocation}
                    </Text>
                  </View>
                </SpatialGlassCard>
              );
            })
          )
        ) : (
          <>
            {activeTab === 'shortages' && openEscalations.length > 0 && (
              <View style={{ gap: 9 }}>
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '900',
                    color: spatial.warning,
                    letterSpacing: 0.9,
                  }}>
                  ACTIVE CITY ADMIN ESCALATIONS ({openEscalations.length})
                </Text>
                {openEscalations.map((esc: any) => (
                  <SpatialGlassCard
                    key={String(esc._id)}
                    isDark={isDark}
                    accentOverride={spatial.warning}
                    innerStyle={{ padding: 14, gap: 6 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <Text style={{ fontSize: 13.5, fontWeight: '900', color: spatial.textPrimary, flex: 1 }}>
                        #{esc.escalationCode} · {esc.resourceName}
                      </Text>
                      <FuturisticBeaconBadge
                        label={`SHORTFALL ${esc.shortfallQuantity} ${getUnitLabel(esc.unit)}`}
                        tone={getRequestStatusTone(esc.priority === 'critical' ? 'rejected' : 'pending_approval', isDark)}
                      />
                    </View>
                    <Text style={{ fontSize: 12, color: spatial.textSecondary }}>{esc.shortageExplanation}</Text>
                    <Text style={{ fontSize: 10.5, fontWeight: '800', color: spatial.warning }}>
                      STATUS: {String(esc.status || 'open').replace(/_/g, ' ').toUpperCase()}
                      {esc.slaImpactSummary ? ` · ${esc.slaImpactSummary}` : ''}
                    </Text>
                  </SpatialGlassCard>
                ))}
              </View>
            )}

            {filteredRequests.length === 0 ? (
              <SpatialGlassCard isDark={isDark} innerStyle={{ padding: 28, alignItems: 'center', gap: 8 }}>
                <PackageCheck size={32} color={spatial.textMuted} />
                <Text style={{ fontSize: 15, fontWeight: '800', color: spatial.textPrimary }}>
                  Queue Clear
                </Text>
                <Text style={{ fontSize: 12, color: spatial.textMuted, textAlign: 'center' }}>
                  Switch tabs or clear search/urgent filters to inspect other dispatch cycles.
                </Text>
              </SpatialGlassCard>
            ) : (
              filteredRequests.map((req: any) => {
                const statusTone = getRequestStatusTone(req.status, isDark);
                const items = req.items ?? [];
                const previewItems = items.slice(0, 3);
                const hasReturnPending = items.some((i: any) => (i.pendingReturnQuantity ?? 0) > 0);
                const hasShortfall = items.some(
                  (i: any) =>
                    i.liveAvailableQuantity !== null &&
                    i.liveAvailableQuantity < i.requestedQuantity
                );
                const ctaText =
                  req.status === 'pending_approval'
                    ? 'Review Request'
                    : ['approved', 'partially_approved', 'partially_issued'].includes(req.status)
                      ? 'Reserve / Issue Stock'
                      : hasReturnPending
                        ? 'Confirm Return'
                        : 'Inspect Details';

                return (
                  <TouchableOpacity
                    key={String(req._id)}
                    activeOpacity={0.86}
                    onPress={() => openRequestDetail(req)}>
                    <SpatialGlassCard
                      isDark={isDark}
                      highlighted={req.status === 'pending_approval'}
                      accentOverride={req.urgency === 'urgent' ? '#EF4444' : undefined}
                      innerStyle={{ padding: 15, gap: 11 }}>
                      {/* Card Header */}
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, flexWrap: 'wrap' }}>
                          <View
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 3.5,
                              borderRadius: 9,
                              backgroundColor: spatial.surfaceMuted,
                              borderWidth: 1,
                              borderColor: spatial.borderHairline,
                            }}>
                            <Text
                              style={{
                                fontSize: 11.5,
                                fontWeight: '900',
                                color: spatial.textPrimary,
                                fontVariant: ['tabular-nums'],
                              }}>
                              #{req.requestCode}
                            </Text>
                          </View>
                          <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.accentCyan }}>
                            #{req.issueCode}
                          </Text>
                          {req.urgency === 'urgent' && (
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 3,
                                paddingHorizontal: 7,
                                paddingVertical: 3,
                                borderRadius: 999,
                                backgroundColor: spatial.dangerSoftBg,
                              }}>
                              <Flame size={10} color={spatial.danger} />
                              <Text style={{ fontSize: 9.5, fontWeight: '900', color: spatial.danger }}>
                                URGENT
                              </Text>
                            </View>
                          )}
                        </View>
                        <FuturisticBeaconBadge
                          label={getResourceRequestStatusLabel(req.status)}
                          tone={statusTone}
                        />
                      </View>

                      {/* Title & Officer */}
                      <View style={{ gap: 4 }}>
                        <Text style={{ fontSize: 15, fontWeight: '800', color: spatial.textPrimary }} numberOfLines={2}>
                          {req.issueTitle}
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <UserCheck size={12} color={spatial.textMuted} />
                            <Text style={{ fontSize: 11.5, fontWeight: '700', color: spatial.textSecondary }}>
                              {req.fieldOfficerName}
                            </Text>
                          </View>
                          {req.createdAt && (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                              <Clock size={11} color={spatial.textMuted} />
                              <Text style={{ fontSize: 11, color: spatial.textMuted }}>
                                {formatResourceTimestamp(req.createdAt)}
                              </Text>
                            </View>
                          )}
                        </View>
                      </View>

                      {/* Compact Pipeline Stepper */}
                      <ResourceLifecycleStepper request={req} isDark={isDark} compact />

                      {/* Frosted Line Item Chips */}
                      <View style={{ gap: 5 }}>
                        {previewItems.map((item: any) => {
                          const visual = getResourceTypeVisual(item.resourceType, isDark);
                          const TypeIcon = visual.Icon;
                          const itemShort =
                            item.liveAvailableQuantity !== null &&
                            item.liveAvailableQuantity < item.requestedQuantity;
                          return (
                            <View
                              key={item.itemId}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 8,
                                paddingHorizontal: 10,
                                paddingVertical: 8,
                                borderRadius: 12,
                                backgroundColor: spatial.surfaceMuted,
                                borderWidth: 1,
                                borderColor: spatial.borderHairline,
                              }}>
                              <TypeIcon size={14} color={visual.color} />
                              <Text
                                style={{ flex: 1, fontSize: 12, fontWeight: '700', color: spatial.textPrimary }}
                                numberOfLines={1}>
                                {item.resourceName}
                              </Text>
                              {item.isCustomRequest && (
                                <Text style={{ fontSize: 9.5, fontWeight: '900', color: '#A78BFA' }}>
                                  CUSTOM
                                </Text>
                              )}
                              {itemShort && (
                                <Text style={{ fontSize: 9.5, fontWeight: '900', color: spatial.warning }}>
                                  LOW ({item.liveAvailableQuantity})
                                </Text>
                              )}
                              <Text
                                style={{
                                  fontSize: 12,
                                  fontWeight: '900',
                                  color: spatial.accentBright,
                                  fontVariant: ['tabular-nums'],
                                }}>
                                {item.requestedQuantity} {getUnitLabel(item.unit)}
                              </Text>
                            </View>
                          );
                        })}
                        {items.length > 3 && (
                          <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textMuted }}>
                            +{items.length - 3} more item(s)
                          </Text>
                        )}
                      </View>

                      {/* Footer Bar */}
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingTop: 8,
                          borderTopWidth: 1,
                          borderTopColor: spatial.borderHairline,
                        }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                          {hasReturnPending ? (
                            <>
                              <RotateCcw size={13} color={spatial.accentCyan} />
                              <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.accentCyan }}>
                                Return confirmation pending
                              </Text>
                            </>
                          ) : hasShortfall ? (
                            <>
                              <AlertTriangle size={13} color={spatial.warning} />
                              <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.warning }}>
                                Depot stock shortfall detected
                              </Text>
                            </>
                          ) : (
                            <Text style={{ fontSize: 11, color: spatial.textMuted }} numberOfLines={1}>
                              {req.justification}
                            </Text>
                          )}
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                          <Text style={{ fontSize: 12, fontWeight: '900', color: spatial.accentBright }}>
                            {ctaText}
                          </Text>
                          <ChevronRight size={15} color={spatial.accentBright} />
                        </View>
                      </View>
                    </SpatialGlassCard>
                  </TouchableOpacity>
                );
              })
            )}
          </>
        )}
      </ScrollView>

      {/* Spatial Request Detail & Command Sheet */}
      <Modal
        visible={Boolean(selectedReq)}
        animationType="slide"
        onRequestClose={() => setSelectedReqId(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: bgMain }} edges={['top', 'bottom']}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 16,
              paddingVertical: 13,
              backgroundColor: spatial.surfaceOpaque,
              borderBottomWidth: 1,
              borderBottomColor: spatial.borderHairline,
            }}>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                <Text style={{ fontSize: 17, fontWeight: '900', color: spatial.textPrimary }}>
                  #{selectedReq?.requestCode}
                </Text>
                {selectedReq?.urgency === 'urgent' && (
                  <View
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 2.5,
                      borderRadius: 999,
                      backgroundColor: spatial.dangerSoftBg,
                    }}>
                    <Text style={{ fontSize: 9.5, fontWeight: '900', color: spatial.danger }}>URGENT</Text>
                  </View>
                )}
              </View>
              <Text style={{ fontSize: 11.5, color: spatial.textMuted }} numberOfLines={1}>
                #{selectedReq?.issueCode} · Field Officer: {selectedReq?.fieldOfficerName}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setSelectedReqId(null)}
              style={{
                padding: 9,
                borderRadius: 12,
                backgroundColor: spatial.surfaceMuted,
                borderWidth: 1,
                borderColor: spatial.borderHairline,
              }}>
              <X size={19} color={spatial.textPrimary} />
            </TouchableOpacity>
          </View>

          {selectedReq && (
            <ScrollView
              contentContainerStyle={{
                padding: 16,
                gap: 14,
                paddingBottom: Math.max(42, insets.bottom + 24),
              }}>
              {/* Full Lifecycle Stepper + Issue Summary */}
              <SpatialGlassCard isDark={isDark} highlighted innerStyle={{ padding: 16, gap: 12 }}>
                <ResourceLifecycleStepper request={selectedReq} isDark={isDark} />

                <View style={{ gap: 4 }}>
                  <Text style={{ fontSize: 15, fontWeight: '800', color: spatial.textPrimary }}>
                    {selectedReq.issueTitle}
                  </Text>
                  <Text style={{ fontSize: 12.5, color: spatial.textSecondary }}>
                    Justification: {selectedReq.justification}
                  </Text>
                  {selectedReq.urgencyJustification && (
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: spatial.danger }}>
                      Urgency Note: {selectedReq.urgencyJustification}
                    </Text>
                  )}
                </View>

                {selectedReq.clarificationPrompt && (
                  <View
                    style={{
                      padding: 11,
                      borderRadius: 12,
                      backgroundColor: spatial.surfaceMuted,
                      borderWidth: 1,
                      borderColor: spatial.borderHairline,
                      gap: 4,
                    }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <MessageSquare size={12} color={spatial.accentCyan} />
                      <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.accentCyan }}>
                        Clarification Thread
                      </Text>
                    </View>
                    <Text style={{ fontSize: 12, color: spatial.textPrimary }}>
                      UO Question: {selectedReq.clarificationPrompt}
                    </Text>
                    {selectedReq.clarificationResponse && (
                      <Text style={{ fontSize: 12, fontWeight: '700', color: spatial.accentBright }}>
                        FO Reply: {selectedReq.clarificationResponse}
                      </Text>
                    )}
                  </View>
                )}

                <TouchableOpacity
                  onPress={() => {
                    const issueId = String(selectedReq.issueId);
                    setSelectedReqId(null);
                    navigation.navigate('IssueDetail', { issueId });
                  }}
                  style={{
                    alignSelf: 'flex-start',
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 12,
                    paddingVertical: 7.5,
                    borderRadius: 11,
                    backgroundColor: spatial.accentCyanSoftBg,
                    borderWidth: 1,
                    borderColor: isDark ? 'rgba(34,211,238,0.28)' : 'rgba(8,145,178,0.2)',
                  }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: spatial.accentCyan }}>
                    Inspect Associated Issue
                  </Text>
                  <ExternalLink size={13} color={spatial.accentCyan} />
                </TouchableOpacity>
              </SpatialGlassCard>

              {/* Line Items with Steppers & Alternative Selector */}
              {(selectedReq.items ?? []).map((item: any) => {
                const visual = getResourceTypeVisual(item.resourceType, isDark);
                const TypeIcon = visual.Icon;
                const unconfirmedReturnCap = Math.max(
                  0,
                  (item.issuedQuantity ?? 0) -
                    (item.consumedQuantity ?? 0) -
                    (item.returnedQuantity ?? 0) -
                    (item.damagedQuantity ?? 0)
                );
                const stockShortfall =
                  item.liveAvailableQuantity !== null &&
                  item.liveAvailableQuantity < item.requestedQuantity;
                const isReviewable = [
                  'pending_approval',
                  'partially_approved',
                  'awaiting_availability',
                ].includes(selectedReq.status);
                const altOpen = altPickerItemId === item.itemId;
                const selectedAltInv = itemAltInvId[item.itemId]
                  ? (cityInventory ?? []).find(
                      (c: any) => String(c._id) === String(itemAltInvId[item.itemId])
                    )
                  : null;

                return (
                  <SpatialGlassCard
                    key={item.itemId}
                    isDark={isDark}
                    accentOverride={stockShortfall ? spatial.warning : undefined}
                    innerStyle={{ padding: 15, gap: 11 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <View
                        style={{
                          width: 38,
                          height: 38,
                          borderRadius: 12,
                          backgroundColor: visual.bg,
                          borderWidth: 1,
                          borderColor: visual.border,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <TypeIcon size={18} color={visual.color} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 14.5, fontWeight: '800', color: spatial.textPrimary }}>
                          {item.resourceName}
                        </Text>
                        <Text style={{ fontSize: 11, color: spatial.textMuted }}>
                          {getResourceTypeLabel(item.resourceType)}
                          {item.checklistItemTitle ? ` · Task: ${item.checklistItemTitle}` : ''}
                        </Text>
                      </View>
                      <View
                        style={{
                          paddingHorizontal: 9,
                          paddingVertical: 5,
                          borderRadius: 10,
                          backgroundColor: spatial.accentSoftBg,
                        }}>
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: '900',
                            color: spatial.accentBright,
                            fontVariant: ['tabular-nums'],
                          }}>
                          Req {formatQuantityWithUnit(item.requestedQuantity, getUnitLabel(item.unit))}
                        </Text>
                      </View>
                    </View>

                    {/* 4-Pill Telemetry Strip */}
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {[
                        {
                          label: 'Depot Avail',
                          val:
                            item.liveAvailableQuantity !== null
                              ? `${item.liveAvailableQuantity}`
                              : 'Custom',
                          color:
                            item.liveAvailableQuantity === null
                              ? '#A78BFA'
                              : stockShortfall
                                ? spatial.warning
                                : spatial.accentBright,
                        },
                        { label: 'Approved', val: `${item.approvedQuantity}`, color: spatial.textPrimary },
                        { label: 'Reserved', val: `${item.reservedQuantity}`, color: '#8B5CF6' },
                        {
                          label: 'Issued',
                          val: `${item.issuedQuantity}${item.returnedQuantity ? ` (${item.returnedQuantity} ret)` : ''}`,
                          color: spatial.accentCyan,
                        },
                      ].map((cell) => (
                        <View
                          key={cell.label}
                          style={{
                            flex: 1,
                            paddingVertical: 7,
                            paddingHorizontal: 6,
                            borderRadius: 10,
                            backgroundColor: spatial.surfaceMuted,
                            borderWidth: 1,
                            borderColor: spatial.borderHairline,
                            alignItems: 'center',
                          }}>
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: '900',
                              color: cell.color,
                              fontVariant: ['tabular-nums'],
                            }}
                            numberOfLines={1}>
                            {cell.val}
                          </Text>
                          <Text style={{ fontSize: 9.5, fontWeight: '700', color: spatial.textMuted }}>
                            {cell.label}
                          </Text>
                        </View>
                      ))}
                    </View>

                    {selectedAltInv && (
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: 10,
                          borderRadius: 11,
                          backgroundColor: spatial.accentCyanSoftBg,
                        }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.accentCyan, flex: 1 }}>
                          Alternative: {selectedAltInv.resourceName} ({selectedAltInv.availableQuantity}{' '}
                          {getUnitLabel(selectedAltInv.unit)} avail)
                        </Text>
                        <TouchableOpacity
                          onPress={() =>
                            setItemAltInvId((p) => {
                              const next = { ...p };
                              delete next[item.itemId];
                              return next;
                            })
                          }>
                          <X size={14} color={spatial.accentCyan} />
                        </TouchableOpacity>
                      </View>
                    )}

                    {isReviewable && (
                      <View style={{ gap: 9 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <Text style={{ fontSize: 12, fontWeight: '700', color: spatial.textSecondary }}>
                            Approve Qty:
                          </Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <TouchableOpacity
                              onPress={() => adjustItemApprovedQty(item.itemId, -1)}
                              style={{
                                width: 34,
                                height: 34,
                                borderRadius: 10,
                                backgroundColor: spatial.surfaceMuted,
                                borderWidth: 1,
                                borderColor: spatial.borderHairline,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}>
                              <Minus size={14} color={spatial.textPrimary} />
                            </TouchableOpacity>
                            <TextInput
                              value={itemApprovedQty[item.itemId] ?? ''}
                              onChangeText={(v) =>
                                setItemApprovedQty((prev) => ({ ...prev, [item.itemId]: v }))
                              }
                              keyboardType="number-pad"
                              style={{
                                width: 58,
                                paddingVertical: 7,
                                borderRadius: 10,
                                backgroundColor: spatial.surfaceMuted,
                                color: spatial.textPrimary,
                                textAlign: 'center',
                                fontWeight: '900',
                              }}
                            />
                            <TouchableOpacity
                              onPress={() => adjustItemApprovedQty(item.itemId, 1)}
                              style={{
                                width: 34,
                                height: 34,
                                borderRadius: 10,
                                backgroundColor: spatial.surfaceMuted,
                                borderWidth: 1,
                                borderColor: spatial.borderHairline,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}>
                              <Plus size={14} color={spatial.textPrimary} />
                            </TouchableOpacity>
                            {typeof item.liveAvailableQuantity === 'number' && (
                              <TouchableOpacity
                                onPress={() =>
                                  setItemApprovedQty((prev) => ({
                                    ...prev,
                                    [item.itemId]: String(
                                      Math.min(item.requestedQuantity, item.liveAvailableQuantity)
                                    ),
                                  }))
                                }
                                style={{
                                  paddingHorizontal: 10,
                                  paddingVertical: 8,
                                  borderRadius: 10,
                                  backgroundColor: spatial.accentSoftBg,
                                }}>
                                <Text style={{ fontSize: 10.5, fontWeight: '800', color: spatial.accentBright }}>
                                  Max Avail
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>
                        </View>

                        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                          <TouchableOpacity
                            onPress={() => setAltPickerItemId(altOpen ? null : item.itemId)}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 4,
                              paddingHorizontal: 10,
                              paddingVertical: 7,
                              borderRadius: 10,
                              backgroundColor: spatial.surfaceMuted,
                            }}>
                            <RefreshCw size={12} color={spatial.accentCyan} />
                            <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.accentCyan }}>
                              {altOpen
                                ? 'Hide Stock Picker'
                                : !item.inventoryId
                                  ? 'Link City Stock'
                                  : 'Suggest Alternative'}
                            </Text>
                          </TouchableOpacity>

                          {stockShortfall && (
                            <TouchableOpacity
                              onPress={() => void handleEscalateShortageItem(selectedReq, item)}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                                paddingHorizontal: 10,
                                paddingVertical: 7,
                                borderRadius: 10,
                                backgroundColor: spatial.warningSoftBg,
                              }}>
                              <AlertTriangle size={12} color={spatial.warning} />
                              <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.warning }}>
                                Escalate Shortage
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>

                        {altOpen && (
                          <View
                            style={{
                              padding: 10,
                              borderRadius: 12,
                              backgroundColor: spatial.surfaceMuted,
                              gap: 6,
                            }}>
                            <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.textMuted }}>
                              Select Available City Stock Replacement:
                            </Text>
                            {(cityInventory ?? [])
                              .filter(
                                (c: any) =>
                                  c.availableQuantity > 0 &&
                                  String(c._id) !== String(item.inventoryId || '')
                              )
                              .slice(0, 6)
                              .map((cand: any) => (
                                <TouchableOpacity
                                  key={String(cand._id)}
                                  onPress={() => {
                                    setItemAltInvId((p) => ({
                                      ...p,
                                      [item.itemId]: String(cand._id),
                                    }));
                                    setAltPickerItemId(null);
                                  }}
                                  style={{
                                    flexDirection: 'row',
                                    justifyContent: 'space-between',
                                    padding: 9,
                                    borderRadius: 10,
                                    backgroundColor: spatial.surfaceOpaque,
                                    borderWidth: 1,
                                    borderColor: spatial.borderHairline,
                                  }}>
                                  <Text style={{ fontSize: 12, fontWeight: '700', color: spatial.textPrimary }}>
                                    {cand.resourceName} ({cand.resourceCode})
                                  </Text>
                                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.accentBright }}>
                                    {cand.availableQuantity} {getUnitLabel(cand.unit)}
                                  </Text>
                                </TouchableOpacity>
                              ))}
                          </View>
                        )}
                      </View>
                    )}

                    {unconfirmedReturnCap > 0 && (
                      <TouchableOpacity
                        onPress={() => {
                          setRetGoodQty(
                            String(
                              item.pendingReturnQuantity > 0
                                ? item.pendingReturnQuantity
                                : unconfirmedReturnCap
                            )
                          );
                          setRetDamagedQty('0');
                          setRetCondition('operational');
                          setRetNotes('');
                          setReturnItemCtx({ req: selectedReq, item });
                        }}
                        style={{ borderRadius: 12, overflow: 'hidden' }}>
                        <LinearGradient
                          colors={['#0284C7', '#0D9488']}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 6,
                            paddingVertical: 10,
                          }}>
                          <RotateCcw size={14} color="#FFFFFF" />
                          <Text style={{ fontSize: 12, fontWeight: '900', color: '#FFFFFF' }}>
                            Confirm Return (
                            {item.pendingReturnQuantity > 0
                              ? `${item.pendingReturnQuantity} FO submitted`
                              : `${unconfirmedReturnCap} ${getUnitLabel(item.unit)} out`}
                            )
                          </Text>
                        </LinearGradient>
                      </TouchableOpacity>
                    )}
                  </SpatialGlassCard>
                );
              })}

              {/* Action Command Deck */}
              {!['rejected', 'cancelled', 'completed'].includes(selectedReq.status) && (() => {
                const isReviewStage = [
                  'pending_approval',
                  'partially_approved',
                  'awaiting_availability',
                ].includes(selectedReq.status);
                const isFulfillStage = [
                  'approved',
                  'partially_approved',
                  'awaiting_availability',
                  'partially_issued',
                ].includes(selectedReq.status);
                const hasPartialEdit = (selectedReq.items ?? []).some((it: any) => {
                  const appr = Math.max(
                    0,
                    Math.round(Number(itemApprovedQty[it.itemId] ?? it.requestedQuantity))
                  );
                  return appr < (it.requestedQuantity ?? 0);
                });
                const noteLen = decisionNote.trim().length;

                return (
                  <SpatialGlassCard isDark={isDark} highlighted innerStyle={{ padding: 15, gap: 12 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Sparkles size={15} color={spatial.accentCyan} />
                        <Text style={{ fontSize: 14.5, fontWeight: '900', color: spatial.textPrimary }}>
                          Command Action Controls
                        </Text>
                      </View>
                      {isReviewStage && (
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: '800',
                            color: noteLen >= 5 ? spatial.accentBright : spatial.textMuted,
                          }}>
                          {noteLen}/5+ chars
                        </Text>
                      )}
                    </View>

                    <View style={{ gap: 5 }}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textSecondary }}>
                        Officer Note / Reason / Clarification Question
                      </Text>
                      <TextInput
                        value={decisionNote}
                        onChangeText={(val) => {
                          setDecisionNote(val);
                          if (reviewValidationError) setReviewValidationError(null);
                        }}
                        multiline
                        placeholder="Write approval note, clarification question (5+ chars), or rejection reason..."
                        placeholderTextColor={spatial.textMuted}
                        style={{
                          minHeight: 68,
                          padding: 11,
                          borderRadius: 12,
                          backgroundColor: spatial.surfaceMuted,
                          borderWidth: 1,
                          borderColor: reviewValidationError
                            ? spatial.danger
                            : spatial.borderHairline,
                          color: spatial.textPrimary,
                          fontSize: 12.5,
                          textAlignVertical: 'top',
                        }}
                      />
                    </View>

                    {reviewValidationError && (
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 8,
                          padding: 10,
                          borderRadius: 11,
                          backgroundColor: spatial.dangerSoftBg,
                          borderWidth: 1,
                          borderColor: isDark ? 'rgba(248,113,113,0.4)' : '#FECACA',
                        }}>
                        <AlertTriangle size={14} color={spatial.danger} />
                        <Text style={{ flex: 1, fontSize: 11.5, fontWeight: '700', color: spatial.danger }}>
                          {reviewValidationError}
                        </Text>
                      </View>
                    )}

                    {isReviewStage && (
                      <View style={{ gap: 8 }}>
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          <TouchableOpacity
                            disabled={isMutating}
                            onPress={() => void handleReviewAction('approve_all')}
                            style={{ flex: 1, borderRadius: 13, overflow: 'hidden' }}>
                            <LinearGradient
                              colors={['#0D9488', '#10B981']}
                              start={{ x: 0, y: 0 }}
                              end={{ x: 1, y: 0 }}
                              style={{
                                paddingVertical: 12,
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 5,
                              }}>
                              <CheckCircle2 size={14} color="#FFFFFF" />
                              <Text style={{ fontSize: 12.5, fontWeight: '900', color: '#FFFFFF' }}>
                                Approve All
                              </Text>
                            </LinearGradient>
                          </TouchableOpacity>
                          <TouchableOpacity
                            disabled={isMutating || (!hasPartialEdit && !anyAltChosen)}
                            onPress={() =>
                              void handleReviewAction(
                                anyAltChosen ? 'suggest_alternative' : 'partial_approve'
                              )
                            }
                            style={{
                              flex: 1,
                              borderRadius: 13,
                              overflow: 'hidden',
                              opacity: isMutating || (!hasPartialEdit && !anyAltChosen) ? 0.5 : 1,
                            }}>
                            <LinearGradient
                              colors={['#0284C7', '#0891B2']}
                              start={{ x: 0, y: 0 }}
                              end={{ x: 1, y: 0 }}
                              style={{ paddingVertical: 12, alignItems: 'center' }}>
                              <Text style={{ fontSize: 12.5, fontWeight: '900', color: '#FFFFFF' }}>
                                {anyAltChosen ? 'Approve Link/Alt' : 'Partial Approve'}
                              </Text>
                            </LinearGradient>
                          </TouchableOpacity>
                        </View>

                        {!hasPartialEdit && !anyAltChosen && (
                          <Text style={{ fontSize: 10.5, color: spatial.textMuted }}>
                            Tip: Lower any item&apos;s Approve Qty above below Requested to authorize partial stock while remaining units await replenishment.
                          </Text>
                        )}

                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          <TouchableOpacity
                            disabled={isMutating}
                            onPress={() => void handleReviewAction('request_clarification')}
                            style={{
                              flex: 1,
                              paddingVertical: 11,
                              borderRadius: 13,
                              backgroundColor: spatial.accentCyanSoftBg,
                              borderWidth: 1,
                              borderColor: isDark ? 'rgba(34,211,238,0.34)' : 'rgba(8,145,178,0.22)',
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 5,
                            }}>
                            <MessageSquare size={13} color={spatial.accentCyan} />
                            <Text style={{ fontSize: 12, fontWeight: '800', color: spatial.accentCyan }}>
                              Ask Clarification
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            disabled={isMutating}
                            onPress={() => void handleReviewAction('reject')}
                            style={{
                              flex: 1,
                              paddingVertical: 11,
                              borderRadius: 13,
                              backgroundColor: spatial.dangerSoftBg,
                              borderWidth: 1,
                              borderColor: isDark ? 'rgba(248,113,113,0.35)' : '#FECACA',
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 5,
                            }}>
                            <XCircle size={13} color={spatial.danger} />
                            <Text style={{ fontSize: 12, fontWeight: '800', color: spatial.danger }}>
                              Reject
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    )}

                    {isFulfillStage && (
                      <View style={{ gap: 10, paddingTop: 4, borderTopWidth: isReviewStage ? 1 : 0, borderTopColor: spatial.borderHairline }}>
                        <View style={{ gap: 6 }}>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textMuted }}>
                            Collection Depot / Yard:
                          </Text>
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                            {DEPOT_PRESETS.map((depot) => (
                              <TouchableOpacity
                                key={depot}
                                onPress={() => setCollectionLocation(depot)}
                                style={{
                                  paddingHorizontal: 10,
                                  paddingVertical: 5.5,
                                  borderRadius: 9,
                                  backgroundColor:
                                    collectionLocation === depot ? '#0891B2' : spatial.surfaceMuted,
                                }}>
                                <Text
                                  style={{
                                    fontSize: 10.5,
                                    fontWeight: '800',
                                    color:
                                      collectionLocation === depot
                                        ? '#FFFFFF'
                                        : spatial.textSecondary,
                                  }}>
                                  {depot}
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </ScrollView>
                          <TextInput
                            value={collectionLocation}
                            onChangeText={setCollectionLocation}
                            placeholder="Custom depot or pickup location..."
                            placeholderTextColor={spatial.textMuted}
                            style={{
                              padding: 11,
                              borderRadius: 12,
                              backgroundColor: spatial.surfaceMuted,
                              color: spatial.textPrimary,
                              fontSize: 12.5,
                            }}
                          />
                        </View>

                        {(() => {
                          const unreservedApprovedTotal = (selectedReq.items ?? []).reduce(
                            (sum: number, it: any) =>
                              sum +
                              Math.max(
                                0,
                                (it.approvedQuantity ?? 0) -
                                  (it.reservedQuantity ?? 0) -
                                  (it.issuedQuantity ?? 0)
                              ),
                            0
                          );
                          const reservedReadyTotal = (selectedReq.items ?? []).reduce(
                            (sum: number, it: any) =>
                              sum +
                              Math.min(
                                Math.max(0, it.reservedQuantity ?? 0),
                                Math.max(0, (it.approvedQuantity ?? 0) - (it.issuedQuantity ?? 0))
                              ),
                            0
                          );
                          const canReserve = unreservedApprovedTotal > 0;
                          const canIssue = reservedReadyTotal > 0;

                          return (
                            <View style={{ gap: 7 }}>
                              <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textSecondary }}>
                                {canReserve && !canIssue
                                  ? `Step 1: Reserve ${unreservedApprovedTotal} approved unit(s) before issuing.`
                                  : canIssue && !canReserve
                                    ? `Step 2: ${reservedReadyTotal} reserved unit(s) ready to issue at depot.`
                                    : canReserve && canIssue
                                      ? `${unreservedApprovedTotal} unreserved · ${reservedReadyTotal} reserved ready to issue.`
                                      : 'All approved items have been reserved or issued.'}
                              </Text>
                              <View style={{ flexDirection: 'row', gap: 8 }}>
                                <TouchableOpacity
                                  disabled={!canReserve || isMutating}
                                  onPress={() => void handleReserve()}
                                  style={{
                                    flex: 1,
                                    borderRadius: 13,
                                    overflow: 'hidden',
                                    opacity: !canReserve || isMutating ? 0.45 : 1,
                                  }}>
                                  <LinearGradient
                                    colors={['#7C3AED', '#6D28D9']}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={{ paddingVertical: 12, alignItems: 'center' }}>
                                    <Text style={{ fontSize: 12.5, fontWeight: '900', color: '#FFFFFF' }}>
                                      {canReserve
                                        ? `Reserve (${unreservedApprovedTotal})`
                                        : canIssue
                                          ? 'Reserved ✓'
                                          : 'No Unreserved'}
                                    </Text>
                                  </LinearGradient>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  disabled={!canIssue || isMutating}
                                  onPress={() => void handleIssue()}
                                  style={{
                                    flex: 1,
                                    borderRadius: 13,
                                    overflow: 'hidden',
                                    opacity: !canIssue || isMutating ? 0.45 : 1,
                                  }}>
                                  <LinearGradient
                                    colors={['#059669', '#0D9488']}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    style={{ paddingVertical: 12, alignItems: 'center' }}>
                                    <Text style={{ fontSize: 12.5, fontWeight: '900', color: '#FFFFFF' }}>
                                      {canIssue
                                        ? `Issue Reserved (${reservedReadyTotal})`
                                        : 'Reserve First'}
                                    </Text>
                                  </LinearGradient>
                                </TouchableOpacity>
                              </View>
                            </View>
                          );
                        })()}
                      </View>
                    )}
                  </SpatialGlassCard>
                );
              })()}

              {/* Operational Audit Timeline */}
              {Array.isArray(selectedReq.history) && selectedReq.history.length > 0 && (
                <SpatialGlassCard isDark={isDark} innerStyle={{ padding: 15, gap: 9 }}>
                  <TouchableOpacity
                    onPress={() => setShowHistory((h) => !h)}
                    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <History size={15} color={spatial.accentCyan} />
                      <Text style={{ fontSize: 13, fontWeight: '800', color: spatial.textPrimary }}>
                        Operational History ({selectedReq.history.length})
                      </Text>
                    </View>
                    {showHistory ? (
                      <ChevronUp size={16} color={spatial.textMuted} />
                    ) : (
                      <ChevronDown size={16} color={spatial.textMuted} />
                    )}
                  </TouchableOpacity>

                  {showHistory &&
                    [...selectedReq.history].reverse().map((h: any, idx: number) => (
                      <View
                        key={`${h.action}_${h.timestamp}_${idx}`}
                        style={{
                          paddingLeft: 10,
                          borderLeftWidth: 2,
                          borderLeftColor: spatial.accentCyan,
                          gap: 2,
                        }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.textPrimary }}>
                          {String(h.action || '').replace(/_/g, ' ').toUpperCase()} · {h.actorName}
                        </Text>
                        {h.note && <Text style={{ fontSize: 11, color: spatial.textSecondary }}>{h.note}</Text>}
                        <Text style={{ fontSize: 10, color: spatial.textMuted }}>
                          {formatResourceTimestamp(h.timestamp)}
                        </Text>
                      </View>
                    ))}
                </SpatialGlassCard>
              )}
            </ScrollView>
          )}

          {/* Confirm Return Spatial Modal */}
          <Modal
            visible={Boolean(returnItemCtx)}
            transparent
            animationType="fade"
            onRequestClose={() => setReturnItemCtx(null)}>
            <View
              style={{
                flex: 1,
                backgroundColor: spatial.backdropScrim,
                justifyContent: 'center',
                padding: 20,
              }}>
              {Platform.OS === 'ios' && (
                <BlurView
                  intensity={25}
                  tint={isDark ? 'dark' : 'light'}
                  style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
                />
              )}
              <SpatialGlassCard isDark={isDark} highlighted innerStyle={{ padding: 18, gap: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                    <CheckCircle2 size={18} color={spatial.accentBright} />
                    <Text style={{ fontSize: 16, fontWeight: '900', color: spatial.textPrimary }}>
                      Confirm Resource Return
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => setReturnItemCtx(null)}>
                    <X size={18} color={spatial.textMuted} />
                  </TouchableOpacity>
                </View>

                <Text style={{ fontSize: 13, color: spatial.accentCyan, fontWeight: '800' }}>
                  {returnItemCtx?.item.resourceName}
                </Text>

                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textMuted }}>
                      Good Returned
                    </Text>
                    <TextInput
                      value={retGoodQty}
                      onChangeText={setRetGoodQty}
                      keyboardType="number-pad"
                      style={{
                        padding: 10,
                        borderRadius: 11,
                        backgroundColor: spatial.surfaceMuted,
                        color: spatial.textPrimary,
                        fontWeight: '900',
                        textAlign: 'center',
                      }}
                    />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textMuted }}>
                      Damaged / Lost
                    </Text>
                    <TextInput
                      value={retDamagedQty}
                      onChangeText={setRetDamagedQty}
                      keyboardType="number-pad"
                      style={{
                        padding: 10,
                        borderRadius: 11,
                        backgroundColor: spatial.surfaceMuted,
                        color: spatial.textPrimary,
                        fontWeight: '900',
                        textAlign: 'center',
                      }}
                    />
                  </View>
                </View>

                <View style={{ gap: 5 }}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textMuted }}>
                    Condition on Return:
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {RETURN_CONDITIONS.map((cond) => (
                      <TouchableOpacity
                        key={cond.key}
                        onPress={() => setRetCondition(cond.key)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5.5,
                          borderRadius: 9,
                          backgroundColor: retCondition === cond.key ? '#0891B2' : spatial.surfaceMuted,
                        }}>
                        <Text
                          style={{
                            fontSize: 10.5,
                            fontWeight: '800',
                            color: retCondition === cond.key ? '#FFFFFF' : spatial.textSecondary,
                          }}>
                          {cond.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                <TextInput
                  value={retNotes}
                  onChangeText={setRetNotes}
                  placeholder="Condition / discrepancy remarks..."
                  placeholderTextColor={spatial.textMuted}
                  style={{
                    padding: 11,
                    borderRadius: 11,
                    backgroundColor: spatial.surfaceMuted,
                    color: spatial.textPrimary,
                  }}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => setReturnItemCtx(null)}
                    style={{
                      flex: 1,
                      paddingVertical: 11,
                      borderRadius: 12,
                      backgroundColor: spatial.surfaceMuted,
                      alignItems: 'center',
                    }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: spatial.textPrimary }}>
                      Cancel
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={isMutating}
                    onPress={() => {
                      if (!userId || !returnItemCtx) return;
                      void confirmReturn({
                        userId,
                        requestId: returnItemCtx.req._id,
                        itemId: returnItemCtx.item.itemId,
                        returnedGoodQuantity: Math.max(0, Math.round(Number(retGoodQty) || 0)),
                        damagedOrLostQuantity: Math.max(0, Math.round(Number(retDamagedQty) || 0)),
                        condition: retCondition,
                        notes: retNotes.trim() || undefined,
                        idempotencyKey: `ret_${returnItemCtx.req._id}_${returnItemCtx.item.itemId}_${Date.now()}`,
                      })
                        .then(() => {
                          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                          setReturnItemCtx(null);
                        })
                        .catch((err) =>
                          Alert.alert('Return Error', err?.message || 'Unable to confirm return.')
                        );
                    }}
                    style={{ flex: 1, borderRadius: 12, overflow: 'hidden' }}>
                    <LinearGradient
                      colors={['#0891B2', '#10B981']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={{ paddingVertical: 11, alignItems: 'center' }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '900', color: '#FFFFFF' }}>
                        Confirm Return
                      </Text>
                    </LinearGradient>
                  </TouchableOpacity>
                </View>
              </SpatialGlassCard>
            </View>
          </Modal>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}
