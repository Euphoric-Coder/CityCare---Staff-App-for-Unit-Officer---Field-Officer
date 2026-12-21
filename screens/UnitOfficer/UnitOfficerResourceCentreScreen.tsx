import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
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
import {
  ResourceLifecycleStepper,
  StockHealthBar,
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
  const [collectionLocation, setCollectionLocation] = useState('Central Municipal Depot');
  const [escalateReason, setEscalateReason] = useState('');

  // Confirm Return modal state
  const [returnItemCtx, setReturnItemCtx] = useState<{ req: any; item: any } | null>(null);
  const [retGoodQty, setRetGoodQty] = useState('0');
  const [retDamagedQty, setRetDamagedQty] = useState('0');
  const [retCondition, setRetCondition] = useState<ResourceCondition>('operational');
  const [retNotes, setRetNotes] = useState('');

  const bgMain = isDark ? '#020617' : '#F1F5F9';
  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const borderCol = isDark ? '#1E293B' : '#E2E8F0';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  const requests = reqData?.requests ?? EMPTY_LIST;
  const openEscalations = dashData?.openEscalations ?? EMPTY_LIST;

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
    setIsMutating(true);
    try {
      const itemDecisions = (selectedReq.items ?? []).map((item: any) => {
        const appr = Math.max(
          0,
          Math.round(Number(itemApprovedQty[item.itemId] ?? item.requestedQuantity))
        );
        return {
          itemId: item.itemId,
          approvedQuantity: appr,
          awaitingQuantity: Math.max(0, item.requestedQuantity - appr),
          alternativeInventoryId: itemAltInvId[item.itemId]
            ? (itemAltInvId[item.itemId] as Id<'resourceInventory'>)
            : undefined,
          decisionReason: decisionNote.trim() || undefined,
        };
      });

      await reviewRequest({
        userId,
        requestId: selectedReq._id,
        decision,
        itemDecisions,
        notes: decisionNote.trim() || undefined,
        reason: decisionNote.trim() || undefined,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setDecisionNote('');
      setAltPickerItemId(null);
    } catch (err: any) {
      Alert.alert('Review Error', err?.message || 'Unable to submit review decision.');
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
      {/* Hero Command Header */}
      <LinearGradient
        colors={isDark ? ['#0F172A', '#064E3B', '#0C4A6E'] : ['#0F766E', '#0D9488', '#0284C7']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14, gap: 11 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              backgroundColor: 'rgba(255,255,255,0.16)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.2)',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <ArrowLeft size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 17.5, fontWeight: '900', color: '#FFFFFF', letterSpacing: -0.2 }}>
              Resource Command Console
            </Text>
            <Text style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.85)' }}>
              Approvals, stock reservations, issuance, returns &amp; escalations
            </Text>
          </View>
          {dashData?.inventorySummary && (
            <View
              style={{
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: 11,
                backgroundColor: 'rgba(255,255,255,0.16)',
              }}>
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#FFFFFF' }}>
                {dashData.inventorySummary.totalItems} SKUs
              </Text>
            </View>
          )}
        </View>

        {/* Interactive KPI Strip — Tapping switches directly to that queue */}
        {summary && (
          <View
            style={{
              flexDirection: 'row',
              borderRadius: 15,
              backgroundColor: 'rgba(255,255,255,0.14)',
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
            ).map((kpi, idx) => (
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
                  borderLeftWidth: idx === 0 ? 0 : 1,
                  borderLeftColor: 'rgba(255,255,255,0.15)',
                }}>
                <Text style={{ fontSize: 15, fontWeight: '900', color: '#FFFFFF' }}>{kpi.count}</Text>
                <Text style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.86)' }}>
                  {kpi.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </LinearGradient>

      {/* Search + Quick Filters */}
      <View style={{ paddingHorizontal: 16, paddingTop: 11, gap: 9 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 12,
              borderRadius: 13,
              backgroundColor: cardBg,
              borderWidth: 1,
              borderColor: borderCol,
            }}>
            <Search size={15} color={textMuted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={
                activeTab === 'inventory'
                  ? 'Search SKU, item name, depot...'
                  : 'Search #request, #issue, officer, item...'
              }
              placeholderTextColor={textMuted}
              style={{ flex: 1, paddingVertical: 9.5, color: textPrimary, fontSize: 13 }}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <X size={15} color={textMuted} />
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
                paddingHorizontal: 11,
                paddingVertical: 10,
                borderRadius: 13,
                backgroundColor: urgentOnly ? '#DC2626' : cardBg,
                borderWidth: 1,
                borderColor: urgentOnly ? '#DC2626' : borderCol,
              }}>
              <Flame size={14} color={urgentOnly ? '#FFFFFF' : '#DC2626'} />
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: '800',
                  color: urgentOnly ? '#FFFFFF' : textPrimary,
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
                paddingHorizontal: 11,
                paddingVertical: 10,
                borderRadius: 13,
                backgroundColor: lowStockOnly ? '#D97706' : cardBg,
                borderWidth: 1,
                borderColor: lowStockOnly ? '#D97706' : borderCol,
              }}>
              <AlertTriangle size={14} color={lowStockOnly ? '#FFFFFF' : '#D97706'} />
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: '800',
                  color: lowStockOnly ? '#FFFFFF' : textPrimary,
                }}>
                Low
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Queue Section Tabs */}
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
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingHorizontal: 12,
                  paddingVertical: 7.5,
                  borderRadius: 999,
                  backgroundColor: active ? '#0D9488' : cardBg,
                  borderWidth: 1,
                  borderColor: active ? '#0D9488' : borderCol,
                }}>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '800',
                    color: active ? '#FFFFFF' : textPrimary,
                  }}>
                  {tab.label}
                </Text>
                <View
                  style={{
                    paddingHorizontal: 6,
                    paddingVertical: 1.5,
                    borderRadius: 999,
                    backgroundColor: active ? 'rgba(255,255,255,0.22)' : subSurface,
                  }}>
                  <Text
                    style={{
                      fontSize: 10,
                      fontWeight: '900',
                      color: active ? '#FFFFFF' : textMuted,
                    }}>
                    {tab.count}
                  </Text>
                </View>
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
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 9,
                    backgroundColor: active ? (isDark ? 'rgba(13,148,136,0.26)' : '#CCFBF1') : subSurface,
                    borderWidth: 1,
                    borderColor: active ? '#0D9488' : borderCol,
                  }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '800',
                      color: active ? (isDark ? '#5EEAD4' : '#0F766E') : textMuted,
                    }}>
                    {tf.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}
      </View>

      {/* Main Scrollable Workspace */}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          gap: 12,
          paddingBottom: Math.max(28, insets.bottom + 18),
        }}>
        {reqData === undefined || dashData === undefined ? (
          <ActivityIndicator size="large" color="#0D9488" style={{ marginTop: 32 }} />
        ) : activeTab === 'inventory' ? (
          filteredInventory.length === 0 ? (
            <View
              style={{
                padding: 26,
                borderRadius: 20,
                backgroundColor: cardBg,
                borderWidth: 1,
                borderColor: borderCol,
                alignItems: 'center',
                gap: 8,
              }}>
              <PackageCheck size={30} color={textMuted} />
              <Text style={{ fontSize: 14.5, fontWeight: '800', color: textPrimary }}>
                No Matching Stock Items
              </Text>
              <Text style={{ fontSize: 12, color: textMuted, textAlign: 'center' }}>
                Adjust search text or resource type filters above.
              </Text>
            </View>
          ) : (
            filteredInventory.map((inv: any) => {
              const visual = getResourceTypeVisual(inv.resourceType, isDark);
              const availTone = getAvailabilityTone(inv.availabilityStatus, isDark);
              const TypeIcon = visual.Icon;
              return (
                <View
                  key={String(inv._id)}
                  style={{
                    padding: 14,
                    borderRadius: 18,
                    backgroundColor: cardBg,
                    borderWidth: 1,
                    borderColor: borderCol,
                    gap: 10,
                    shadowColor: '#000',
                    shadowOffset: { width: 0, height: 2 },
                    shadowOpacity: isDark ? 0.25 : 0.04,
                    shadowRadius: 6,
                    elevation: 2,
                  }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View
                      style={{
                        width: 40,
                        height: 40,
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
                      <Text style={{ fontSize: 14, fontWeight: '800', color: textPrimary }} numberOfLines={1}>
                        {inv.resourceName}
                      </Text>
                      <Text style={{ fontSize: 11, color: textMuted }} numberOfLines={1}>
                        {inv.resourceCode} · {visual.label} · {inv.department}
                      </Text>
                    </View>
                    <View
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 999,
                        backgroundColor: availTone.bg,
                        borderWidth: 1,
                        borderColor: availTone.border,
                      }}>
                      <Text style={{ fontSize: 10, fontWeight: '800', color: availTone.text }}>
                        {getResourceAvailabilityLabel(inv.availabilityStatus)}
                      </Text>
                    </View>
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
                        <Text style={{ fontSize: 13.5, fontWeight: '900', color: availTone.text }}>
                          {inv.availableQuantity} {getUnitLabel(inv.unit)}
                        </Text>
                        <Text style={{ fontSize: 9.5, fontWeight: '700', color: textMuted }}>Available</Text>
                      </View>
                      <View>
                        <Text style={{ fontSize: 13.5, fontWeight: '800', color: textPrimary }}>
                          {inv.reservedQuantity}
                        </Text>
                        <Text style={{ fontSize: 9.5, fontWeight: '700', color: textMuted }}>Reserved</Text>
                      </View>
                      <View>
                        <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0284C7' }}>
                          {inv.issuedQuantity}
                        </Text>
                        <Text style={{ fontSize: 9.5, fontWeight: '700', color: textMuted }}>Issued</Text>
                      </View>
                    </View>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 4,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 8,
                        backgroundColor: subSurface,
                        maxWidth: '48%',
                      }}>
                      <MapPin size={11} color={textMuted} />
                      <Text style={{ fontSize: 10.5, fontWeight: '600', color: textMuted }} numberOfLines={1}>
                        {inv.storageLocation}
                      </Text>
                    </View>
                  </View>
                </View>
              );
            })
          )
        ) : (
          <>
            {/* Open City Admin Shortage Escalations Overview on Shortages Tab */}
            {activeTab === 'shortages' && openEscalations.length > 0 && (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 12, fontWeight: '900', color: '#D97706', letterSpacing: 0.4 }}>
                  ACTIVE CITY ADMIN ESCALATIONS ({openEscalations.length})
                </Text>
                {openEscalations.map((esc: any) => (
                  <View
                    key={String(esc._id)}
                    style={{
                      padding: 13,
                      borderRadius: 16,
                      backgroundColor: isDark ? 'rgba(245,158,11,0.12)' : '#FFFBEB',
                      borderWidth: 1,
                      borderColor: isDark ? 'rgba(251,191,36,0.35)' : '#FDE68A',
                      gap: 5,
                    }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontSize: 13, fontWeight: '900', color: textPrimary }}>
                        #{esc.escalationCode} · {esc.resourceName}
                      </Text>
                      <View
                        style={{
                          paddingHorizontal: 7,
                          paddingVertical: 2.5,
                          borderRadius: 999,
                          backgroundColor: esc.priority === 'critical' ? '#FEE2E2' : '#FEF3C7',
                        }}>
                        <Text
                          style={{
                            fontSize: 9.5,
                            fontWeight: '900',
                            color: esc.priority === 'critical' ? '#DC2626' : '#B45309',
                          }}>
                          {String(esc.priority || 'high').toUpperCase()} · SHORTFALL {esc.shortfallQuantity}{' '}
                          {getUnitLabel(esc.unit)}
                        </Text>
                      </View>
                    </View>
                    <Text style={{ fontSize: 11.5, color: textMuted }}>{esc.shortageExplanation}</Text>
                    <Text style={{ fontSize: 10.5, fontWeight: '700', color: isDark ? '#FCD34D' : '#92400E' }}>
                      Status: {String(esc.status || 'open').replace(/_/g, ' ').toUpperCase()}
                      {esc.slaImpactSummary ? ` · ${esc.slaImpactSummary}` : ''}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            {filteredRequests.length === 0 ? (
              <View
                style={{
                  padding: 26,
                  borderRadius: 20,
                  backgroundColor: cardBg,
                  borderWidth: 1,
                  borderColor: borderCol,
                  alignItems: 'center',
                  gap: 8,
                }}>
                <PackageCheck size={30} color={textMuted} />
                <Text style={{ fontSize: 14.5, fontWeight: '800', color: textPrimary }}>
                  No Requests in This Queue
                </Text>
                <Text style={{ fontSize: 12, color: textMuted, textAlign: 'center' }}>
                  Switch queue tabs above or clear search/urgent filters to inspect other requests.
                </Text>
              </View>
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
                    onPress={() => openRequestDetail(req)}
                    style={{
                      padding: 15,
                      borderRadius: 20,
                      backgroundColor: cardBg,
                      borderWidth: req.urgency === 'urgent' ? 1.5 : 1,
                      borderColor: req.urgency === 'urgent' ? '#EF4444' : borderCol,
                      gap: 10,
                      shadowColor: '#000',
                      shadowOffset: { width: 0, height: 3 },
                      shadowOpacity: isDark ? 0.28 : 0.05,
                      shadowRadius: 8,
                      elevation: 2,
                    }}>
                    {/* Card Header */}
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, flexWrap: 'wrap' }}>
                        <View
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 3,
                            borderRadius: 8,
                            backgroundColor: subSurface,
                          }}>
                          <Text style={{ fontSize: 11.5, fontWeight: '900', color: textPrimary }}>
                            #{req.requestCode}
                          </Text>
                        </View>
                        <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0284C7' }}>
                          #{req.issueCode}
                        </Text>
                        {req.urgency === 'urgent' && (
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 3,
                              paddingHorizontal: 6,
                              paddingVertical: 2.5,
                              borderRadius: 999,
                              backgroundColor: '#FEE2E2',
                            }}>
                            <Flame size={10} color="#DC2626" />
                            <Text style={{ fontSize: 9.5, fontWeight: '900', color: '#DC2626' }}>URGENT</Text>
                          </View>
                        )}
                      </View>
                      <View
                        style={{
                          paddingHorizontal: 9,
                          paddingVertical: 4,
                          borderRadius: 999,
                          backgroundColor: statusTone.bg,
                          borderWidth: 1,
                          borderColor: statusTone.border,
                        }}>
                        <Text style={{ fontSize: 10, fontWeight: '800', color: statusTone.text }}>
                          {getResourceRequestStatusLabel(req.status)}
                        </Text>
                      </View>
                    </View>

                    {/* Issue + Officer Meta */}
                    <View style={{ gap: 4 }}>
                      <Text style={{ fontSize: 14.5, fontWeight: '800', color: textPrimary }} numberOfLines={2}>
                        {req.issueTitle}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <UserCheck size={12} color={textMuted} />
                          <Text style={{ fontSize: 11.5, fontWeight: '700', color: textMuted }}>
                            {req.fieldOfficerName}
                          </Text>
                        </View>
                        {req.createdAt && (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Clock size={11} color={textMuted} />
                            <Text style={{ fontSize: 11, color: textMuted }}>
                              {formatResourceTimestamp(req.createdAt)}
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>

                    {/* Compact Pipeline Stepper */}
                    <ResourceLifecycleStepper request={req} isDark={isDark} compact />

                    {/* Line Item Preview Chips */}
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
                              paddingVertical: 7,
                              borderRadius: 11,
                              backgroundColor: subSurface,
                            }}>
                            <TypeIcon size={14} color={visual.color} />
                            <Text
                              style={{ flex: 1, fontSize: 12, fontWeight: '700', color: textPrimary }}
                              numberOfLines={1}>
                              {item.resourceName}
                            </Text>
                            {item.isCustomRequest && (
                              <Text style={{ fontSize: 9.5, fontWeight: '800', color: '#7C3AED' }}>
                                CUSTOM
                              </Text>
                            )}
                            {itemShort && (
                              <Text style={{ fontSize: 9.5, fontWeight: '800', color: '#D97706' }}>
                                LOW ({item.liveAvailableQuantity})
                              </Text>
                            )}
                            <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0D9488' }}>
                              {item.requestedQuantity} {getUnitLabel(item.unit)}
                            </Text>
                          </View>
                        );
                      })}
                      {items.length > 3 && (
                        <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>
                          +{items.length - 3} more item(s)
                        </Text>
                      )}
                    </View>

                    {/* Contextual Alert & CTA Footer */}
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingTop: 4,
                        borderTopWidth: 1,
                        borderTopColor: borderCol,
                      }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                        {hasReturnPending ? (
                          <>
                            <RotateCcw size={13} color="#0284C7" />
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#0284C7' }}>
                              Return confirmation pending
                            </Text>
                          </>
                        ) : hasShortfall ? (
                          <>
                            <AlertTriangle size={13} color="#D97706" />
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#D97706' }}>
                              Depot stock shortfall detected
                            </Text>
                          </>
                        ) : (
                          <Text style={{ fontSize: 11, color: textMuted }} numberOfLines={1}>
                            {req.justification}
                          </Text>
                        )}
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                        <Text style={{ fontSize: 12, fontWeight: '900', color: '#0D9488' }}>
                          {ctaText}
                        </Text>
                        <ChevronRight size={15} color="#0D9488" />
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </>
        )}
      </ScrollView>

      {/* Focused Detail & Action Modal */}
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
              paddingVertical: 12,
              backgroundColor: cardBg,
              borderBottomWidth: 1,
              borderBottomColor: borderCol,
            }}>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                <Text style={{ fontSize: 16.5, fontWeight: '900', color: textPrimary }}>
                  #{selectedReq?.requestCode}
                </Text>
                {selectedReq?.urgency === 'urgent' && (
                  <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: '#FEE2E2' }}>
                    <Text style={{ fontSize: 9.5, fontWeight: '900', color: '#DC2626' }}>URGENT</Text>
                  </View>
                )}
              </View>
              <Text style={{ fontSize: 11.5, color: textMuted }} numberOfLines={1}>
                #{selectedReq?.issueCode} · Field Officer: {selectedReq?.fieldOfficerName}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setSelectedReqId(null)}
              style={{ padding: 8, borderRadius: 11, backgroundColor: subSurface }}>
              <X size={19} color={textPrimary} />
            </TouchableOpacity>
          </View>

          {selectedReq && (
            <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 38 }}>
              {/* Full Lifecycle Stepper + Issue Summary */}
              <View
                style={{
                  padding: 15,
                  borderRadius: 18,
                  backgroundColor: cardBg,
                  borderWidth: 1,
                  borderColor: borderCol,
                  gap: 11,
                }}>
                <ResourceLifecycleStepper request={selectedReq} isDark={isDark} />

                <View style={{ gap: 4 }}>
                  <Text style={{ fontSize: 14.5, fontWeight: '800', color: textPrimary }}>
                    {selectedReq.issueTitle}
                  </Text>
                  <Text style={{ fontSize: 12, color: textMuted }}>
                    Justification: {selectedReq.justification}
                  </Text>
                  {selectedReq.urgencyJustification && (
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#DC2626' }}>
                      Urgency Note: {selectedReq.urgencyJustification}
                    </Text>
                  )}
                </View>

                {selectedReq.clarificationPrompt && (
                  <View
                    style={{
                      padding: 10,
                      borderRadius: 11,
                      backgroundColor: subSurface,
                      borderWidth: 1,
                      borderColor: borderCol,
                      gap: 4,
                    }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <MessageSquare size={12} color="#0284C7" />
                      <Text style={{ fontSize: 11, fontWeight: '800', color: '#0284C7' }}>
                        Clarification Thread
                      </Text>
                    </View>
                    <Text style={{ fontSize: 12, color: textPrimary }}>
                      UO Question: {selectedReq.clarificationPrompt}
                    </Text>
                    {selectedReq.clarificationResponse && (
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#0D9488' }}>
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
                    paddingVertical: 7,
                    borderRadius: 10,
                    backgroundColor: subSurface,
                  }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: '#0284C7' }}>
                    Inspect Associated Issue
                  </Text>
                  <ExternalLink size={13} color="#0284C7" />
                </TouchableOpacity>
              </View>

              {/* Line Items with Stock Bar, Stepper Qty & Alternative Picker */}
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
                  <View
                    key={item.itemId}
                    style={{
                      padding: 14,
                      borderRadius: 18,
                      backgroundColor: cardBg,
                      borderWidth: 1,
                      borderColor: stockShortfall ? '#F59E0B' : borderCol,
                      gap: 10,
                    }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
                      <View
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 11,
                          backgroundColor: visual.bg,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <TypeIcon size={17} color={visual.color} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 14, fontWeight: '800', color: textPrimary }}>
                          {item.resourceName}
                        </Text>
                        <Text style={{ fontSize: 11, color: textMuted }}>
                          {getResourceTypeLabel(item.resourceType)}
                          {item.checklistItemTitle ? ` · Task: ${item.checklistItemTitle}` : ''}
                        </Text>
                      </View>
                      <View
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                          borderRadius: 8,
                          backgroundColor: subSurface,
                        }}>
                        <Text style={{ fontSize: 12, fontWeight: '900', color: '#0D9488' }}>
                          Req {item.requestedQuantity} {getUnitLabel(item.unit)}
                        </Text>
                      </View>
                    </View>

                    {/* Stock Comparison Row */}
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        gap: 8,
                        padding: 9,
                        borderRadius: 11,
                        backgroundColor: subSurface,
                      }}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: stockShortfall ? '#D97706' : '#0D9488' }}>
                        Live Avail: {item.liveAvailableQuantity ?? 'Custom'}
                      </Text>
                      <Text style={{ fontSize: 11, color: textMuted }}>
                        · Appr: {item.approvedQuantity} · Res: {item.reservedQuantity} · Iss:{' '}
                        {item.issuedQuantity} · Ret: {item.returnedQuantity}
                      </Text>
                    </View>

                    {selectedAltInv && (
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: 9,
                          borderRadius: 10,
                          backgroundColor: isDark ? 'rgba(2,132,199,0.16)' : '#E0F2FE',
                        }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#0284C7', flex: 1 }}>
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
                          <X size={14} color="#0284C7" />
                        </TouchableOpacity>
                      </View>
                    )}

                    {isReviewable && (
                      <View style={{ gap: 8 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <Text style={{ fontSize: 12, fontWeight: '700', color: textMuted }}>
                            Approve Qty:
                          </Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <TouchableOpacity
                              onPress={() => adjustItemApprovedQty(item.itemId, -1)}
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 9,
                                backgroundColor: subSurface,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}>
                              <Minus size={14} color={textPrimary} />
                            </TouchableOpacity>
                            <TextInput
                              value={itemApprovedQty[item.itemId] ?? ''}
                              onChangeText={(v) =>
                                setItemApprovedQty((prev) => ({ ...prev, [item.itemId]: v }))
                              }
                              keyboardType="number-pad"
                              style={{
                                width: 56,
                                paddingVertical: 6,
                                borderRadius: 9,
                                backgroundColor: subSurface,
                                color: textPrimary,
                                textAlign: 'center',
                                fontWeight: '900',
                              }}
                            />
                            <TouchableOpacity
                              onPress={() => adjustItemApprovedQty(item.itemId, 1)}
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 9,
                                backgroundColor: subSurface,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}>
                              <Plus size={14} color={textPrimary} />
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
                                  paddingHorizontal: 9,
                                  paddingVertical: 7,
                                  borderRadius: 9,
                                  backgroundColor: isDark ? 'rgba(13,148,136,0.2)' : '#CCFBF1',
                                }}>
                                <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#0D9488' }}>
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
                              borderRadius: 9,
                              backgroundColor: subSurface,
                            }}>
                            <RefreshCw size={12} color="#0284C7" />
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#0284C7' }}>
                              {altOpen ? 'Hide Alternatives' : 'Suggest Alternative'}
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
                                borderRadius: 9,
                                backgroundColor: isDark ? 'rgba(245,158,11,0.2)' : '#FEF3C7',
                              }}>
                              <AlertTriangle size={12} color="#B45309" />
                              <Text style={{ fontSize: 11, fontWeight: '800', color: '#B45309' }}>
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
                              backgroundColor: subSurface,
                              gap: 6,
                            }}>
                            <Text style={{ fontSize: 11, fontWeight: '800', color: textMuted }}>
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
                                    padding: 8,
                                    borderRadius: 9,
                                    backgroundColor: cardBg,
                                    borderWidth: 1,
                                    borderColor: borderCol,
                                  }}>
                                  <Text style={{ fontSize: 12, fontWeight: '700', color: textPrimary }}>
                                    {cand.resourceName} ({cand.resourceCode})
                                  </Text>
                                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0D9488' }}>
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
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 6,
                          paddingVertical: 9.5,
                          borderRadius: 11,
                          backgroundColor: '#0284C7',
                        }}>
                        <RotateCcw size={14} color="#FFFFFF" />
                        <Text style={{ fontSize: 12, fontWeight: '800', color: '#FFFFFF' }}>
                          Confirm Return (
                          {item.pendingReturnQuantity > 0
                            ? `${item.pendingReturnQuantity} FO submitted`
                            : `${unconfirmedReturnCap} ${getUnitLabel(item.unit)} out`}
                          )
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })}

              {/* Action Command Deck */}
              {!['rejected', 'cancelled', 'completed'].includes(selectedReq.status) && (
                <View
                  style={{
                    padding: 15,
                    borderRadius: 18,
                    backgroundColor: cardBg,
                    borderWidth: 1,
                    borderColor: borderCol,
                    gap: 11,
                  }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Sparkles size={15} color="#0D9488" />
                    <Text style={{ fontSize: 13.5, fontWeight: '900', color: textPrimary }}>
                      Unit Officer Action Controls
                    </Text>
                  </View>

                  <TextInput
                    value={decisionNote}
                    onChangeText={setDecisionNote}
                    placeholder="Decision reason, clarification question, or issuance note..."
                    placeholderTextColor={textMuted}
                    style={{
                      padding: 11,
                      borderRadius: 11,
                      backgroundColor: subSurface,
                      color: textPrimary,
                      fontSize: 12.5,
                    }}
                  />

                  <View style={{ gap: 6 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>
                      Collection Depot / Yard:
                    </Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                      {DEPOT_PRESETS.map((depot) => (
                        <TouchableOpacity
                          key={depot}
                          onPress={() => setCollectionLocation(depot)}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 5,
                            borderRadius: 9,
                            backgroundColor:
                              collectionLocation === depot ? '#0D9488' : subSurface,
                          }}>
                          <Text
                            style={{
                              fontSize: 10.5,
                              fontWeight: '700',
                              color: collectionLocation === depot ? '#FFFFFF' : textMuted,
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
                      placeholderTextColor={textMuted}
                      style={{
                        padding: 11,
                        borderRadius: 11,
                        backgroundColor: subSurface,
                        color: textPrimary,
                        fontSize: 12.5,
                      }}
                    />
                  </View>

                  {['pending_approval', 'partially_approved', 'awaiting_availability'].includes(
                    selectedReq.status
                  ) && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() => void handleReviewAction('approve_all')}
                        style={{
                          flex: 1,
                          minWidth: '46%',
                          paddingVertical: 11.5,
                          borderRadius: 12,
                          backgroundColor: '#0D9488',
                          alignItems: 'center',
                        }}>
                        <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                          Approve All
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() =>
                          void handleReviewAction(
                            anyAltChosen ? 'suggest_alternative' : 'partial_approve'
                          )
                        }
                        style={{
                          flex: 1,
                          minWidth: '46%',
                          paddingVertical: 11.5,
                          borderRadius: 12,
                          backgroundColor: '#0284C7',
                          alignItems: 'center',
                        }}>
                        <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                          {anyAltChosen ? 'Approve Alternative' : 'Apply Partial Qty'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() => void handleReviewAction('request_clarification')}
                        style={{
                          flex: 1,
                          minWidth: '46%',
                          paddingVertical: 10.5,
                          borderRadius: 12,
                          backgroundColor: subSurface,
                          alignItems: 'center',
                        }}>
                        <Text style={{ fontSize: 12, fontWeight: '800', color: textPrimary }}>
                          Ask Clarification
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() => void handleReviewAction('reject')}
                        style={{
                          flex: 1,
                          minWidth: '46%',
                          paddingVertical: 10.5,
                          borderRadius: 12,
                          backgroundColor: isDark ? 'rgba(239,68,68,0.2)' : '#FEF2F2',
                          alignItems: 'center',
                        }}>
                        <Text style={{ fontSize: 12, fontWeight: '800', color: '#DC2626' }}>
                          Reject
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {['approved', 'partially_approved', 'awaiting_availability', 'partially_issued'].includes(
                    selectedReq.status
                  ) && (
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() => void handleReserve()}
                        style={{
                          flex: 1,
                          paddingVertical: 11.5,
                          borderRadius: 12,
                          backgroundColor: '#7C3AED',
                          alignItems: 'center',
                        }}>
                        <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                          Reserve Stock
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() => void handleIssue()}
                        style={{
                          flex: 1,
                          paddingVertical: 11.5,
                          borderRadius: 12,
                          backgroundColor: '#059669',
                          alignItems: 'center',
                        }}>
                        <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                          Issue Reserved
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              )}

              {/* Audit & History Timeline */}
              {Array.isArray(selectedReq.history) && selectedReq.history.length > 0 && (
                <View
                  style={{
                    padding: 14,
                    borderRadius: 18,
                    backgroundColor: cardBg,
                    borderWidth: 1,
                    borderColor: borderCol,
                    gap: 8,
                  }}>
                  <TouchableOpacity
                    onPress={() => setShowHistory((h) => !h)}
                    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <History size={15} color="#0D9488" />
                      <Text style={{ fontSize: 13, fontWeight: '800', color: textPrimary }}>
                        Operational History ({selectedReq.history.length})
                      </Text>
                    </View>
                    {showHistory ? (
                      <ChevronUp size={16} color={textMuted} />
                    ) : (
                      <ChevronDown size={16} color={textMuted} />
                    )}
                  </TouchableOpacity>

                  {showHistory &&
                    [...selectedReq.history].reverse().map((h: any, idx: number) => (
                      <View
                        key={`${h.action}_${h.timestamp}_${idx}`}
                        style={{
                          paddingLeft: 10,
                          borderLeftWidth: 2,
                          borderLeftColor: '#0D9488',
                          gap: 2,
                        }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '800', color: textPrimary }}>
                          {String(h.action || '').replace(/_/g, ' ').toUpperCase()} · {h.actorName}
                        </Text>
                        {h.note && <Text style={{ fontSize: 11, color: textMuted }}>{h.note}</Text>}
                        <Text style={{ fontSize: 10, color: textMuted }}>
                          {formatResourceTimestamp(h.timestamp)}
                        </Text>
                      </View>
                    ))}
                </View>
              )}
            </ScrollView>
          )}

          {/* Confirm Return Nested Modal */}
          <Modal
            visible={Boolean(returnItemCtx)}
            transparent
            animationType="fade"
            onRequestClose={() => setReturnItemCtx(null)}>
            <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.68)', justifyContent: 'center', padding: 20 }}>
              <View style={{ backgroundColor: cardBg, borderRadius: 22, padding: 18, gap: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                    <CheckCircle2 size={18} color="#0D9488" />
                    <Text style={{ fontSize: 15.5, fontWeight: '900', color: textPrimary }}>
                      Confirm Resource Return
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => setReturnItemCtx(null)}>
                    <X size={18} color={textMuted} />
                  </TouchableOpacity>
                </View>

                <Text style={{ fontSize: 13, color: '#0D9488', fontWeight: '800' }}>
                  {returnItemCtx?.item.resourceName}
                </Text>

                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>
                      Good Returned
                    </Text>
                    <TextInput
                      value={retGoodQty}
                      onChangeText={setRetGoodQty}
                      keyboardType="number-pad"
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        backgroundColor: subSurface,
                        color: textPrimary,
                        fontWeight: '900',
                        textAlign: 'center',
                      }}
                    />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>
                      Damaged / Lost
                    </Text>
                    <TextInput
                      value={retDamagedQty}
                      onChangeText={setRetDamagedQty}
                      keyboardType="number-pad"
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        backgroundColor: subSurface,
                        color: textPrimary,
                        fontWeight: '900',
                        textAlign: 'center',
                      }}
                    />
                  </View>
                </View>

                <View style={{ gap: 5 }}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>
                    Condition on Return:
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {RETURN_CONDITIONS.map((cond) => (
                      <TouchableOpacity
                        key={cond.key}
                        onPress={() => setRetCondition(cond.key)}
                        style={{
                          paddingHorizontal: 9,
                          paddingVertical: 5,
                          borderRadius: 8,
                          backgroundColor: retCondition === cond.key ? '#0D9488' : subSurface,
                        }}>
                        <Text
                          style={{
                            fontSize: 10.5,
                            fontWeight: '800',
                            color: retCondition === cond.key ? '#FFFFFF' : textMuted,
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
                  placeholderTextColor={textMuted}
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    backgroundColor: subSurface,
                    color: textPrimary,
                  }}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => setReturnItemCtx(null)}
                    style={{
                      flex: 1,
                      paddingVertical: 11,
                      borderRadius: 11,
                      backgroundColor: subSurface,
                      alignItems: 'center',
                    }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: textPrimary }}>Cancel</Text>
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
                    style={{
                      flex: 1,
                      paddingVertical: 11,
                      borderRadius: 11,
                      backgroundColor: '#0D9488',
                      alignItems: 'center',
                    }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                      Confirm Return
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}
