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
  ArrowLeft,
  PackageCheck,
  X,
} from 'lucide-react-native';
import { useMutation, useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import { useUser } from 'context/UserContext';
import {
  getResourceAvailabilityLabel,
  getResourceRequestStatusLabel,
  getResourceTypeLabel,
  getUnitLabel,
} from 'lib/resourceConfig';

const EMPTY_LIST: any[] = [];

type UOTabKey = 'pending' | 'approved' | 'issued' | 'returns' | 'shortages' | 'inventory';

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
  const [selectedReqId, setSelectedReqId] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);

  // Review / Issuance / Escalation form states inside Detail Sheet
  const [itemApprovedQty, setItemApprovedQty] = useState<Record<string, string>>({});
  const [itemAltInvId, setItemAltInvId] = useState<Record<string, string>>({});
  const [decisionNote, setDecisionNote] = useState('');
  const [collectionLocation, setCollectionLocation] = useState('Central Municipal Depot');
  const [escalateReason, setEscalateReason] = useState('');

  // Confirm Return modal state
  const [returnItemCtx, setReturnItemCtx] = useState<{ req: any; item: any } | null>(null);
  const [retGoodQty, setRetGoodQty] = useState('0');
  const [retDamagedQty, setRetDamagedQty] = useState('0');
  const [retNotes, setRetNotes] = useState('');

  const bgMain = isDark ? '#020617' : '#F8FAFC';
  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const borderCol = isDark ? '#1E293B' : '#E2E8F0';
  const subSurface = isDark ? '#1E293B' : '#F1F5F9';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  const requests = reqData?.requests ?? EMPTY_LIST;

  const selectedReq = useMemo(
    () =>
      selectedReqId
        ? requests.find((r: any) => String(r._id) === String(selectedReqId)) ?? null
        : null,
    [requests, selectedReqId]
  );

  const filteredRequests = useMemo(() => {
    if (activeTab === 'pending') {
      return requests.filter(
        (r: any) => r.status === 'pending_approval' || r.status === 'partially_approved'
      );
    }
    if (activeTab === 'approved') {
      return requests.filter((r: any) => r.status === 'approved' || r.status === 'partially_approved');
    }
    if (activeTab === 'issued') {
      return requests.filter((r: any) =>
        ['partially_issued', 'issued', 'received', 'in_use', 'completed'].includes(r.status)
      );
    }
    if (activeTab === 'returns') {
      return requests.filter((r: any) =>
        (r.items ?? []).some(
          (i: any) =>
            (i.pendingReturnQuantity ?? 0) > 0 ||
            (i.returnRequired &&
              (i.issuedQuantity ?? 0) > (i.returnedQuantity ?? 0) + (i.damagedQuantity ?? 0))
        )
      );
    }
    if (activeTab === 'shortages') {
      return requests.filter(
        (r: any) => r.status === 'awaiting_availability' || r.hasShortageEscalation
      );
    }
    return requests;
  }, [requests, activeTab]);

  const openRequestDetail = (req: any) => {
    const qtyMap: Record<string, string> = {};
    const altMap: Record<string, string> = {};
    for (const item of req.items ?? []) {
      qtyMap[item.itemId] = String(item.approvedQuantity > 0 ? item.approvedQuantity : item.requestedQuantity);
      if (item.alternativeInventoryId) altMap[item.itemId] = String(item.alternativeInventoryId);
    }
    setItemApprovedQty(qtyMap);
    setItemAltInvId(altMap);
    setDecisionNote('');
    setEscalateReason('');
    if (req.collectionLocation) setCollectionLocation(req.collectionLocation);
    setSelectedReqId(String(req._id));
  };

  const handleReviewAction = async (
    decision: 'approve_all' | 'partial_approve' | 'reject' | 'request_clarification'
  ) => {
    if (!userId || !selectedReq || isMutating) return;
    setIsMutating(true);
    try {
      const itemDecisions = (selectedReq.items ?? []).map((item: any) => {
        const appr = Math.max(0, Math.round(Number(itemApprovedQty[item.itemId] ?? item.requestedQuantity)));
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
      Alert.alert('Escalated to City Admin', `${item.resourceName} shortage escalated for intervention.`);
    } catch (err: any) {
      Alert.alert('Escalation Error', err?.message || 'Unable to escalate shortage.');
    } finally {
      setIsMutating(false);
    }
  };

  const summary = reqData?.summary;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: bgMain }} edges={['top']}>
      <LinearGradient
        colors={isDark ? ['#0F172A', '#064E3B'] : ['#0D9488', '#0284C7']}
        style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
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
            <Text style={{ fontSize: 17, fontWeight: '900', color: '#FFFFFF' }}>
              Unit Officer Resource Management
            </Text>
            <Text style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.85)' }}>
              Approvals, stock reservations, issuance, returns &amp; shortage escalations
            </Text>
          </View>
        </View>

        {summary && (
          <View
            style={{
              flexDirection: 'row',
              borderRadius: 14,
              backgroundColor: 'rgba(255,255,255,0.15)',
              paddingVertical: 8,
              paddingHorizontal: 10,
            }}>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ fontSize: 14.5, fontWeight: '900', color: '#FFFFFF' }}>
                {summary.pendingCount}
              </Text>
              <Text style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.85)' }}>
                Pending
              </Text>
            </View>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ fontSize: 14.5, fontWeight: '900', color: '#FFFFFF' }}>
                {summary.urgentCount}
              </Text>
              <Text style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.85)' }}>
                Urgent
              </Text>
            </View>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ fontSize: 14.5, fontWeight: '900', color: '#FFFFFF' }}>
                {summary.awaitingAvailabilityCount}
              </Text>
              <Text style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.85)' }}>
                Shortage
              </Text>
            </View>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ fontSize: 14.5, fontWeight: '900', color: '#FFFFFF' }}>
                {summary.outstandingReturnsCount}
              </Text>
              <Text style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.85)' }}>
                Returns
              </Text>
            </View>
          </View>
        )}
      </LinearGradient>

      {/* Section Tabs */}
      <View style={{ paddingVertical: 10, paddingLeft: 16 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7, paddingRight: 16 }}>
          {(
            [
              { key: 'pending', label: `Approval Queue (${summary?.pendingCount ?? 0})` },
              { key: 'approved', label: `Ready to Reserve/Issue (${summary?.approvedCount ?? 0})` },
              { key: 'issued', label: 'Issued & Active' },
              { key: 'returns', label: `Returns (${summary?.outstandingReturnsCount ?? 0})` },
              { key: 'shortages', label: 'Shortage Alerts' },
              { key: 'inventory', label: 'City Stock' },
            ] as { key: UOTabKey; label: string }[]
          ).map((tab) => {
            const active = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                onPress={() => setActiveTab(tab.key)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 999,
                  backgroundColor: active ? '#0D9488' : cardBg,
                  borderWidth: 1,
                  borderColor: active ? '#0D9488' : borderCol,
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
      </View>

      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 16,
          gap: 11,
          paddingBottom: Math.max(28, insets.bottom + 16),
        }}>
        {reqData === undefined || dashData === undefined ? (
          <ActivityIndicator size="large" color="#0D9488" style={{ marginTop: 30 }} />
        ) : activeTab === 'inventory' ? (
          (cityInventory ?? []).map((inv: any) => (
            <View
              key={String(inv._id)}
              style={{
                padding: 13,
                borderRadius: 15,
                backgroundColor: cardBg,
                borderWidth: 1,
                borderColor: borderCol,
                gap: 4,
              }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 13.5, fontWeight: '800', color: textPrimary }}>
                  {inv.resourceName} ({inv.resourceCode})
                </Text>
                <Text
                  style={{
                    fontSize: 11.5,
                    fontWeight: '800',
                    color: inv.availableQuantity > 0 ? '#0D9488' : '#DC2626',
                  }}>
                  {getResourceAvailabilityLabel(inv.availabilityStatus)}
                </Text>
              </View>
              <Text style={{ fontSize: 11.5, color: textMuted }}>
                {getResourceTypeLabel(inv.resourceType)} · Avail: {inv.availableQuantity}{' '}
                {getUnitLabel(inv.unit)} · Reserved: {inv.reservedQuantity} · Issued:{' '}
                {inv.issuedQuantity} · {inv.storageLocation}
              </Text>
            </View>
          ))
        ) : filteredRequests.length === 0 ? (
          <View
            style={{
              padding: 24,
              borderRadius: 18,
              backgroundColor: cardBg,
              borderWidth: 1,
              borderColor: borderCol,
              alignItems: 'center',
              gap: 8,
            }}>
            <PackageCheck size={28} color={textMuted} />
            <Text style={{ fontSize: 14, fontWeight: '800', color: textPrimary }}>
              No Requests in This Queue
            </Text>
            <Text style={{ fontSize: 12, color: textMuted, textAlign: 'center' }}>
              Switch tabs above to inspect approved allocations, returns, or shortage escalations.
            </Text>
          </View>
        ) : (
          filteredRequests.map((req: any) => (
            <TouchableOpacity
              key={String(req._id)}
              activeOpacity={0.85}
              onPress={() => openRequestDetail(req)}
              style={{
                padding: 14,
                borderRadius: 18,
                backgroundColor: cardBg,
                borderWidth: req.urgency === 'urgent' ? 1.5 : 1,
                borderColor: req.urgency === 'urgent' ? '#EF4444' : borderCol,
                gap: 7,
              }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <Text style={{ fontSize: 13, fontWeight: '900', color: textPrimary }}>
                    #{req.requestCode}
                  </Text>
                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#0284C7' }}>
                    #{req.issueCode}
                  </Text>
                  {req.urgency === 'urgent' && (
                    <Text style={{ fontSize: 10, fontWeight: '900', color: '#DC2626' }}>
                      URGENT
                    </Text>
                  )}
                </View>
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    backgroundColor: isDark ? 'rgba(13,148,136,0.2)' : '#CCFBF1',
                  }}>
                  <Text style={{ fontSize: 10, fontWeight: '800', color: isDark ? '#5EEAD4' : '#0F766E' }}>
                    {getResourceRequestStatusLabel(req.status)}
                  </Text>
                </View>
              </View>

              <Text style={{ fontSize: 14, fontWeight: '800', color: textPrimary }} numberOfLines={1}>
                {req.issueTitle}
              </Text>
              <Text style={{ fontSize: 11.5, color: textMuted }}>
                Officer: {req.fieldOfficerName} · {(req.items ?? []).length} item(s) · {req.justification}
              </Text>
            </TouchableOpacity>
          ))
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
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 16, fontWeight: '900', color: textPrimary }}>
                Request #{selectedReq?.requestCode}
              </Text>
              <Text style={{ fontSize: 11.5, color: textMuted }} numberOfLines={1}>
                #{selectedReq?.issueCode} · {selectedReq?.fieldOfficerName}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setSelectedReqId(null)}
              style={{ padding: 7, borderRadius: 10, backgroundColor: subSurface }}>
              <X size={19} color={textPrimary} />
            </TouchableOpacity>
          </View>

          {selectedReq && (
            <ScrollView contentContainerStyle={{ padding: 16, gap: 13, paddingBottom: 34 }}>
              <View style={{ padding: 13, borderRadius: 15, backgroundColor: cardBg, borderWidth: 1, borderColor: borderCol, gap: 6 }}>
                <Text style={{ fontSize: 14, fontWeight: '800', color: textPrimary }}>
                  {selectedReq.issueTitle}
                </Text>
                <Text style={{ fontSize: 12, color: textMuted }}>
                  Status: {getResourceRequestStatusLabel(selectedReq.status)} · Urgency:{' '}
                  {selectedReq.urgency.toUpperCase()}
                </Text>
                <Text style={{ fontSize: 12, color: textPrimary }}>
                  Justification: {selectedReq.justification}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    const issueId = String(selectedReq.issueId);
                    setSelectedReqId(null);
                    navigation.navigate('IssueDetail', { issueId });
                  }}
                  style={{
                    alignSelf: 'flex-start',
                    paddingHorizontal: 11,
                    paddingVertical: 6,
                    borderRadius: 9,
                    backgroundColor: subSurface,
                  }}>
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0284C7' }}>
                    Inspect Associated Issue →
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Line Items with Stock & Partial Approval Controls */}
              {(selectedReq.items ?? []).map((item: any) => {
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

                return (
                  <View
                    key={item.itemId}
                    style={{
                      padding: 13,
                      borderRadius: 15,
                      backgroundColor: cardBg,
                      borderWidth: 1,
                      borderColor: stockShortfall ? '#F59E0B' : borderCol,
                      gap: 7,
                    }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={{ fontSize: 13.5, fontWeight: '800', color: textPrimary, flex: 1 }}>
                        {item.resourceName}
                      </Text>
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#0D9488' }}>
                        Req {item.requestedQuantity} {getUnitLabel(item.unit)}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 11.5, color: textMuted }}>
                      Avail Stock: {item.liveAvailableQuantity ?? 'Custom / Unlinked'} · Approved:{' '}
                      {item.approvedQuantity} · Reserved: {item.reservedQuantity} · Issued:{' '}
                      {item.issuedQuantity} · Ret: {item.returnedQuantity}
                    </Text>

                    {['pending_approval', 'partially_approved', 'awaiting_availability'].includes(
                      selectedReq.status
                    ) && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '700', color: textMuted }}>
                          Approve Qty:
                        </Text>
                        <TextInput
                          value={itemApprovedQty[item.itemId] ?? ''}
                          onChangeText={(v) =>
                            setItemApprovedQty((prev) => ({ ...prev, [item.itemId]: v }))
                          }
                          keyboardType="number-pad"
                          style={{
                            width: 68,
                            padding: 7,
                            borderRadius: 8,
                            backgroundColor: subSurface,
                            color: textPrimary,
                            textAlign: 'center',
                            fontWeight: '800',
                          }}
                        />
                        {stockShortfall && (
                          <TouchableOpacity
                            onPress={() => void handleEscalateShortageItem(selectedReq, item)}
                            style={{
                              paddingHorizontal: 10,
                              paddingVertical: 7,
                              borderRadius: 9,
                              backgroundColor: isDark ? 'rgba(245,158,11,0.2)' : '#FEF3C7',
                            }}>
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#B45309' }}>
                              Escalate Shortage
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}

                    {unconfirmedReturnCap > 0 && (
                      <TouchableOpacity
                        onPress={() => {
                          setRetGoodQty(String(item.pendingReturnQuantity > 0 ? item.pendingReturnQuantity : unconfirmedReturnCap));
                          setRetDamagedQty('0');
                          setRetNotes('');
                          setReturnItemCtx({ req: selectedReq, item });
                        }}
                        style={{
                          paddingVertical: 8,
                          borderRadius: 9,
                          backgroundColor: '#0284C7',
                          alignItems: 'center',
                        }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#FFFFFF' }}>
                          Confirm Return ({unconfirmedReturnCap} {getUnitLabel(item.unit)} out)
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })}

              {/* Decision / Issuance Controls */}
              {!['rejected', 'cancelled', 'completed'].includes(selectedReq.status) && (
                <View
                  style={{
                    padding: 14,
                    borderRadius: 16,
                    backgroundColor: cardBg,
                    borderWidth: 1,
                    borderColor: borderCol,
                    gap: 10,
                  }}>
                  <TextInput
                    value={decisionNote}
                    onChangeText={setDecisionNote}
                    placeholder="Decision reason, clarification prompt, or issuance notes..."
                    placeholderTextColor={textMuted}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: subSurface,
                      color: textPrimary,
                    }}
                  />

                  <TextInput
                    value={collectionLocation}
                    onChangeText={setCollectionLocation}
                    placeholder="Collection Depot / Yard Location..."
                    placeholderTextColor={textMuted}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: subSurface,
                      color: textPrimary,
                    }}
                  />

                  {['pending_approval', 'partially_approved', 'awaiting_availability'].includes(
                    selectedReq.status
                  ) && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() => void handleReviewAction('approve_all')}
                        style={{ flex: 1, minWidth: '45%', paddingVertical: 11, borderRadius: 11, backgroundColor: '#0D9488', alignItems: 'center' }}>
                        <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                          Approve All
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() => void handleReviewAction('partial_approve')}
                        style={{ flex: 1, minWidth: '45%', paddingVertical: 11, borderRadius: 11, backgroundColor: '#0284C7', alignItems: 'center' }}>
                        <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                          Apply Partial Qty
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() => void handleReviewAction('request_clarification')}
                        style={{ flex: 1, minWidth: '45%', paddingVertical: 10, borderRadius: 11, backgroundColor: subSurface, alignItems: 'center' }}>
                        <Text style={{ fontSize: 12, fontWeight: '800', color: textPrimary }}>
                          Ask Clarification
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() => void handleReviewAction('reject')}
                        style={{ flex: 1, minWidth: '45%', paddingVertical: 10, borderRadius: 11, backgroundColor: '#FEF2F2', alignItems: 'center' }}>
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
                        style={{ flex: 1, paddingVertical: 11, borderRadius: 11, backgroundColor: '#7C3AED', alignItems: 'center' }}>
                        <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                          Reserve Stock
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={isMutating}
                        onPress={() => void handleIssue()}
                        style={{ flex: 1, paddingVertical: 11, borderRadius: 11, backgroundColor: '#059669', alignItems: 'center' }}>
                        <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                          Issue Reserved
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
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
            <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.65)', justifyContent: 'center', padding: 20 }}>
              <View style={{ backgroundColor: cardBg, borderRadius: 20, padding: 16, gap: 10 }}>
                <Text style={{ fontSize: 15.5, fontWeight: '900', color: textPrimary }}>
                  Confirm Resource Return
                </Text>
                <Text style={{ fontSize: 12.5, color: '#0D9488', fontWeight: '700' }}>
                  {returnItemCtx?.item.resourceName}
                </Text>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>Good Returned</Text>
                    <TextInput
                      value={retGoodQty}
                      onChangeText={setRetGoodQty}
                      keyboardType="number-pad"
                      style={{ padding: 9, borderRadius: 9, backgroundColor: subSurface, color: textPrimary, fontWeight: '800' }}
                    />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>Damaged / Lost</Text>
                    <TextInput
                      value={retDamagedQty}
                      onChangeText={setRetDamagedQty}
                      keyboardType="number-pad"
                      style={{ padding: 9, borderRadius: 9, backgroundColor: subSurface, color: textPrimary, fontWeight: '800' }}
                    />
                  </View>
                </View>
                <TextInput
                  value={retNotes}
                  onChangeText={setRetNotes}
                  placeholder="Condition / discrepancy remarks..."
                  placeholderTextColor={textMuted}
                  style={{ padding: 9, borderRadius: 9, backgroundColor: subSurface, color: textPrimary }}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => setReturnItemCtx(null)}
                    style={{ flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: subSurface, alignItems: 'center' }}>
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
                        notes: retNotes.trim() || undefined,
                        idempotencyKey: `ret_${returnItemCtx.req._id}_${returnItemCtx.item.itemId}_${Date.now()}`,
                      })
                        .then(() => setReturnItemCtx(null))
                        .catch((err) => Alert.alert('Return Error', err?.message || 'Unable to confirm return.'));
                    }}
                    style={{ flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: '#0D9488', alignItems: 'center' }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>Confirm Return</Text>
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
