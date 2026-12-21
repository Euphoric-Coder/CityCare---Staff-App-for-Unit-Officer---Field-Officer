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
  CheckCircle2,
  ChevronRight,
  Clock,
  Flame,
  Layers,
  MapPin,
  MessageSquare,
  Minus,
  PackageCheck,
  Plus,
  RotateCcw,
  Search,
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

const STATUS_CHIPS = [
  { key: 'all', label: 'All' },
  { key: 'issued', label: 'Ready to Collect' },
  { key: 'pending_approval', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'in_use', label: 'In Use' },
  { key: 'completed', label: 'Completed' },
] as const;

const TYPE_FILTERS = [
  { key: 'all', label: 'All Types' },
  { key: 'consumable_material', label: 'Materials' },
  { key: 'reusable_equipment', label: 'Equipment' },
  { key: 'manpower', label: 'Manpower' },
  { key: 'vehicle', label: 'Vehicles' },
] as const;

const FO_RETURN_CONDITIONS: { key: ResourceCondition; label: string }[] = [
  { key: 'operational', label: 'Operational' },
  { key: 'needs_maintenance', label: 'Needs Maint.' },
  { key: 'damaged', label: 'Damaged' },
];

export default function FieldResourceCentreScreen() {
  const navigation = useNavigation<any>();
  const user = useUser();
  const isDark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();
  const userId = user?.id;

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [groupByIssue, setGroupByIssue] = useState<boolean>(true);
  const [viewMode, setViewMode] = useState<'requests' | 'inventory'>('requests');
  const [invTypeFilter, setInvTypeFilter] = useState<string>('all');
  const [inStockOnly, setInStockOnly] = useState<boolean>(false);

  // Acknowledge Receipt Modal
  const [ackReq, setAckReq] = useState<any | null>(null);
  const [ackQtyMap, setAckQtyMap] = useState<Record<string, string>>({});
  const [ackNotes, setAckNotes] = useState('');

  // Return Unused / Equipment Modal
  const [retCtx, setRetCtx] = useState<{ req: any; item: any; maxQty: number } | null>(null);
  const [retQty, setRetQty] = useState('1');
  const [retCondition, setRetCondition] = useState<ResourceCondition>('operational');
  const [retNotes, setRetNotes] = useState('');

  // Clarification Reply Modal
  const [clarifyReq, setClarifyReq] = useState<any | null>(null);
  const [clarifyReply, setClarifyReply] = useState('');

  const [isMutating, setIsMutating] = useState(false);

  const reqData = useQuery(
    api.resources.getFieldOfficerResourceRequests,
    userId ? { userId: userId as Id<'users'> } : 'skip'
  );
  const inventoryItems = useQuery(
    api.resources.getAvailableResources,
    userId ? { userId: userId as Id<'users'>, search: searchQuery.trim() || undefined } : 'skip'
  );
  const acknowledgeReceipt = useMutation(api.resources.acknowledgeResourceReceipt);
  const requestReturn = useMutation(api.resources.requestResourceReturn);
  const answerClarification = useMutation(api.resources.answerResourceClarification);

  const bgMain = isDark ? '#020617' : '#F1F5F9';
  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const borderCol = isDark ? '#1E293B' : '#E2E8F0';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  const requestsList = reqData?.requests ?? EMPTY_LIST;
  const summary = reqData?.summary;

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requestsList
      .filter((r: any) => {
        if (statusFilter === 'all') return true;
        if (statusFilter === 'issued') {
          return r.status === 'issued' || r.status === 'partially_issued';
        }
        return r.status === statusFilter;
      })
      .filter((r: any) => {
        if (!q) return true;
        return (
          String(r.requestCode || '').toLowerCase().includes(q) ||
          String(r.issueCode || '').toLowerCase().includes(q) ||
          String(r.issueTitle || '').toLowerCase().includes(q) ||
          (r.items ?? []).some((i: any) => String(i.resourceName || '').toLowerCase().includes(q))
        );
      });
  }, [requestsList, searchQuery, statusFilter]);

  const filteredInventory = useMemo(() => {
    return (inventoryItems ?? [])
      .filter((inv: any) => (invTypeFilter === 'all' ? true : inv.resourceType === invTypeFilter))
      .filter((inv: any) => (inStockOnly ? (inv.availableQuantity ?? 0) > 0 : true));
  }, [inventoryItems, invTypeFilter, inStockOnly]);

  const groupedByIssue = useMemo(() => {
    const map = new Map<
      string,
      { issueId: string; issueCode: string; issueTitle: string; requests: any[] }
    >();
    for (const req of filteredRequests) {
      const id = String(req.issueId);
      const group = map.get(id) ?? {
        issueId: id,
        issueCode: req.issueCode,
        issueTitle: req.issueTitle || `Issue #${req.issueCode}`,
        requests: [] as any[],
      };
      group.requests.push(req);
      map.set(id, group);
    }
    return Array.from(map.values());
  }, [filteredRequests]);

  const openAckModal = (req: any) => {
    Haptics.selectionAsync().catch(() => {});
    const init: Record<string, string> = {};
    for (const item of req.items ?? []) {
      if ((item.issuedQuantity ?? 0) > (item.receivedQuantity ?? 0)) {
        init[item.itemId] = String(item.issuedQuantity);
      }
    }
    setAckQtyMap(init);
    setAckNotes('');
    setAckReq(req);
  };

  const openReturnModal = (req: any, item: any, maxQty: number) => {
    Haptics.selectionAsync().catch(() => {});
    setRetCtx({ req, item, maxQty });
    setRetQty(String(maxQty));
    setRetCondition('operational');
    setRetNotes('');
  };

  const renderRequestCard = (req: any) => {
    const statusTone = getRequestStatusTone(req.status, isDark);
    const canAck = (req.items ?? []).some(
      (i: any) => (i.issuedQuantity ?? 0) > (i.receivedQuantity ?? 0)
    );
    const firstReturnable = (req.items ?? []).find((i: any) => {
      const availRet = Math.max(
        0,
        (i.receivedQuantity ?? 0) -
          (i.consumedQuantity ?? 0) -
          (i.damagedQuantity ?? 0) -
          (i.returnedQuantity ?? 0) -
          (i.pendingReturnQuantity ?? 0)
      );
      return availRet > 0;
    });
    const firstReturnableQty = firstReturnable
      ? Math.max(
          0,
          (firstReturnable.receivedQuantity ?? 0) -
            (firstReturnable.consumedQuantity ?? 0) -
            (firstReturnable.damagedQuantity ?? 0) -
            (firstReturnable.returnedQuantity ?? 0) -
            (firstReturnable.pendingReturnQuantity ?? 0)
        )
      : 0;
    const needsClarificationReply = Boolean(req.clarificationPrompt && !req.clarificationResponse);

    return (
      <View
        key={String(req._id)}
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
        {/* Top Metadata */}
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
            {(req.updatedAt || req.createdAt) && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                <Clock size={10.5} color={textMuted} />
                <Text style={{ fontSize: 10.5, color: textMuted }}>
                  {formatResourceTimestamp(req.updatedAt ?? req.createdAt)}
                </Text>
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

        {!groupByIssue && (
          <Text style={{ fontSize: 13, fontWeight: '800', color: '#0284C7' }} numberOfLines={1}>
            #{req.issueCode} · {req.issueTitle}
          </Text>
        )}

        {/* Compact Progress Pipeline */}
        <ResourceLifecycleStepper request={req} isDark={isDark} compact />

        {/* Structured Line Items */}
        <View style={{ gap: 6 }}>
          {(req.items ?? []).map((item: any) => {
            const visual = getResourceTypeVisual(item.resourceType, isDark);
            const TypeIcon = visual.Icon;
            return (
              <View
                key={item.itemId}
                style={{
                  padding: 10,
                  borderRadius: 12,
                  backgroundColor: subSurface,
                  gap: 5,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: 8,
                      backgroundColor: visual.bg,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                    <TypeIcon size={13} color={visual.color} />
                  </View>
                  <Text style={{ flex: 1, fontSize: 12.5, fontWeight: '800', color: textPrimary }} numberOfLines={1}>
                    {item.resourceName}
                  </Text>
                  <Text style={{ fontSize: 12, fontWeight: '900', color: '#0284C7' }}>
                    {item.requestedQuantity} {getUnitLabel(item.unit)}
                  </Text>
                </View>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  <Text style={{ fontSize: 10.5, fontWeight: '700', color: textMuted }}>
                    Appr {item.approvedQuantity} · Iss {item.issuedQuantity} · Rec{' '}
                    {item.receivedQuantity}
                  </Text>
                  {(item.consumedQuantity ?? 0) > 0 && (
                    <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#0D9488' }}>
                      · Used {item.consumedQuantity}
                    </Text>
                  )}
                  {(item.returnedQuantity ?? 0) > 0 && (
                    <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#7C3AED' }}>
                      · Returned {item.returnedQuantity}
                    </Text>
                  )}
                  {(item.pendingReturnQuantity ?? 0) > 0 && (
                    <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#D97706' }}>
                      · Pending Ret {item.pendingReturnQuantity}
                    </Text>
                  )}
                </View>
              </View>
            );
          })}
        </View>

        {/* Clarification Banner if UO asked a question */}
        {req.clarificationPrompt && (
          <View
            style={{
              padding: 10,
              borderRadius: 12,
              backgroundColor: isDark ? 'rgba(2,132,199,0.14)' : '#E0F2FE',
              borderWidth: 1,
              borderColor: isDark ? 'rgba(56,189,248,0.3)' : '#BAE6FD',
              gap: 4,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <MessageSquare size={12} color="#0284C7" />
              <Text style={{ fontSize: 11, fontWeight: '800', color: '#0284C7' }}>
                Unit Officer Clarification
              </Text>
            </View>
            <Text style={{ fontSize: 12, color: textPrimary }}>{req.clarificationPrompt}</Text>
            {req.clarificationResponse && (
              <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#0D9488' }}>
                Your Reply: {req.clarificationResponse}
              </Text>
            )}
          </View>
        )}

        {/* Collection Location Banner */}
        {req.collectionLocation && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 10,
              backgroundColor: isDark ? 'rgba(13,148,136,0.14)' : '#F0FDFA',
            }}>
            <MapPin size={13} color="#0D9488" />
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: isDark ? '#5EEAD4' : '#0F766E' }}>
              Pickup Yard: {req.collectionLocation}
            </Text>
          </View>
        )}

        {/* Action Footer */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
          {needsClarificationReply && (
            <TouchableOpacity
              onPress={() => {
                setClarifyReply('');
                setClarifyReq(req);
              }}
              style={{
                flex: 1,
                minWidth: '45%',
                paddingVertical: 9.5,
                borderRadius: 11,
                backgroundColor: '#7C3AED',
                alignItems: 'center',
              }}>
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#FFFFFF' }}>
                Reply Clarification
              </Text>
            </TouchableOpacity>
          )}
          {canAck && (
            <TouchableOpacity
              onPress={() => openAckModal(req)}
              style={{
                flex: 1,
                minWidth: '45%',
                paddingVertical: 9.5,
                borderRadius: 11,
                backgroundColor: '#0284C7',
                alignItems: 'center',
              }}>
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#FFFFFF' }}>
                Acknowledge Receipt
              </Text>
            </TouchableOpacity>
          )}
          {firstReturnable && firstReturnableQty > 0 && (
            <TouchableOpacity
              onPress={() => openReturnModal(req, firstReturnable, firstReturnableQty)}
              style={{
                flex: 1,
                minWidth: '45%',
                paddingVertical: 9.5,
                borderRadius: 11,
                backgroundColor: isDark ? 'rgba(245,158,11,0.2)' : '#FEF3C7',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
              }}>
              <RotateCcw size={13} color={isDark ? '#FCD34D' : '#B45309'} />
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: isDark ? '#FCD34D' : '#B45309' }}>
                Submit Return
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={() =>
              navigation.navigate('FieldIssueDetail', { issueId: String(req.issueId) })
            }
            style={{
              flex: 1,
              minWidth: '45%',
              paddingVertical: 9.5,
              borderRadius: 11,
              backgroundColor: subSurface,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
            }}>
            <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0D9488' }}>
              Open Issue
            </Text>
            <ChevronRight size={14} color="#0D9488" />
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: bgMain }} edges={['top']}>
      {/* Hero Header */}
      <LinearGradient
        colors={isDark ? ['#0F172A', '#0C4A6E', '#064E3B'] : ['#0369A1', '#0284C7', '#0D9488']}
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
              Field Resource Centre
            </Text>
            <Text style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.85)' }}>
              Track requests, depot pickups, returns &amp; city stock
            </Text>
          </View>
        </View>

        {/* Interactive KPI Strip */}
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
            {[
              { label: 'Active', val: summary.activeRequestsCount, filter: 'all' },
              { label: 'Pending', val: summary.pendingApprovalCount, filter: 'pending_approval' },
              { label: 'Collect Ready', val: summary.readyForCollectionCount, filter: 'issued' },
              { label: 'Returns Due', val: summary.outstandingReturnsCount, filter: 'in_use' },
            ].map((k, idx) => (
              <TouchableOpacity
                key={k.label}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setViewMode('requests');
                  setStatusFilter(k.filter);
                }}
                style={{
                  flex: 1,
                  alignItems: 'center',
                  borderLeftWidth: idx === 0 ? 0 : 1,
                  borderLeftColor: 'rgba(255,255,255,0.16)',
                }}>
                <Text style={{ fontSize: 15, fontWeight: '900', color: '#FFFFFF' }}>{k.val}</Text>
                <Text style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.86)' }}>
                  {k.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Segmented Switcher */}
        <View
          style={{
            flexDirection: 'row',
            padding: 3,
            borderRadius: 12,
            backgroundColor: 'rgba(255,255,255,0.15)',
            gap: 4,
          }}>
          <TouchableOpacity
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setViewMode('requests');
            }}
            style={{
              flex: 1,
              paddingVertical: 8,
              borderRadius: 9.5,
              backgroundColor: viewMode === 'requests' ? '#FFFFFF' : 'transparent',
              alignItems: 'center',
            }}>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '800',
                color: viewMode === 'requests' ? '#0284C7' : '#FFFFFF',
              }}>
              My Requests ({requestsList.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setViewMode('inventory');
            }}
            style={{
              flex: 1,
              paddingVertical: 8,
              borderRadius: 9.5,
              backgroundColor: viewMode === 'inventory' ? '#FFFFFF' : 'transparent',
              alignItems: 'center',
            }}>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '800',
                color: viewMode === 'inventory' ? '#0D9488' : '#FFFFFF',
              }}>
              City Stock ({inventoryItems?.length ?? 0})
            </Text>
          </TouchableOpacity>
        </View>
      </LinearGradient>

      {/* Search & Contextual Filters */}
      <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 9 }}>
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
                viewMode === 'inventory'
                  ? 'Search resource name, code, depot...'
                  : 'Search #request, #issue, or resource...'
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

          {viewMode === 'requests' ? (
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setGroupByIssue((g) => !g);
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 11,
                paddingVertical: 10,
                borderRadius: 13,
                backgroundColor: groupByIssue ? '#0284C7' : cardBg,
                borderWidth: 1,
                borderColor: groupByIssue ? '#0284C7' : borderCol,
              }}>
              <Layers size={14} color={groupByIssue ? '#FFFFFF' : textPrimary} />
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '800',
                  color: groupByIssue ? '#FFFFFF' : textPrimary,
                }}>
                {groupByIssue ? 'Grouped' : 'Flat'}
              </Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setInStockOnly((v) => !v);
              }}
              style={{
                paddingHorizontal: 11,
                paddingVertical: 10,
                borderRadius: 13,
                backgroundColor: inStockOnly ? '#0D9488' : cardBg,
                borderWidth: 1,
                borderColor: inStockOnly ? '#0D9488' : borderCol,
              }}>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '800',
                  color: inStockOnly ? '#FFFFFF' : textPrimary,
                }}>
                In Stock
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {viewMode === 'requests' ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, paddingRight: 16 }}>
            {STATUS_CHIPS.map((c) => {
              const active = statusFilter === c.key;
              return (
                <TouchableOpacity
                  key={c.key}
                  onPress={() => setStatusFilter(c.key)}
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
                    {c.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, paddingRight: 16 }}>
            {TYPE_FILTERS.map((tf) => {
              const active = invTypeFilter === tf.key;
              return (
                <TouchableOpacity
                  key={tf.key}
                  onPress={() => setInvTypeFilter(tf.key)}
                  style={{
                    paddingHorizontal: 11,
                    paddingVertical: 6,
                    borderRadius: 9,
                    backgroundColor: active
                      ? isDark
                        ? 'rgba(13,148,136,0.26)'
                        : '#CCFBF1'
                      : cardBg,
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

      {/* Main Content */}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          gap: 12,
          paddingBottom: Math.max(28, insets.bottom + 18),
        }}>
        {viewMode === 'requests' ? (
          reqData === undefined ? (
            <ActivityIndicator size="large" color="#0284C7" style={{ marginTop: 28 }} />
          ) : filteredRequests.length === 0 ? (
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
                No Matching Resource Requests
              </Text>
              <Text style={{ fontSize: 12, color: textMuted, textAlign: 'center' }}>
                Open any assigned issue to request materials, equipment, vehicles, or manpower.
              </Text>
            </View>
          ) : groupByIssue ? (
            groupedByIssue.map((grp) => (
              <View key={grp.issueId} style={{ gap: 9 }}>
                <TouchableOpacity
                  onPress={() =>
                    navigation.navigate('FieldIssueDetail', { issueId: grp.issueId })
                  }
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 10,
                    backgroundColor: isDark ? 'rgba(2,132,199,0.16)' : '#E0F2FE',
                  }}>
                  <Text
                    style={{ fontSize: 12, fontWeight: '800', color: '#0284C7', flex: 1 }}
                    numberOfLines={1}>
                    #{grp.issueCode} · {grp.issueTitle}
                  </Text>
                  <ChevronRight size={14} color="#0284C7" />
                </TouchableOpacity>
                {grp.requests.map(renderRequestCard)}
              </View>
            ))
          ) : (
            filteredRequests.map(renderRequestCard)
          )
        ) : inventoryItems === undefined ? (
          <ActivityIndicator size="large" color="#0D9488" style={{ marginTop: 28 }} />
        ) : filteredInventory.length === 0 ? (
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
              No Matching City Stock
            </Text>
            <Text style={{ fontSize: 12, color: textMuted, textAlign: 'center' }}>
              Clear search text or stock filter toggles above.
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
                  gap: 9,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 11,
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
                    <Text style={{ fontSize: 11, color: textMuted }}>
                      {inv.resourceCode} · {getResourceTypeLabel(inv.resourceType)}
                    </Text>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 999,
                      backgroundColor: availTone.bg,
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

                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '900', color: availTone.text }}>
                    {inv.availableQuantity} {getUnitLabel(inv.unit)} available
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <MapPin size={11} color={textMuted} />
                    <Text style={{ fontSize: 11, color: textMuted }}>{inv.storageLocation}</Text>
                  </View>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Receipt Acknowledgement Modal */}
      <Modal
        visible={Boolean(ackReq)}
        transparent
        animationType="slide"
        onRequestClose={() => setAckReq(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.65)', justifyContent: 'flex-end' }}>
          <View
            style={{
              backgroundColor: cardBg,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 18,
              paddingBottom: Math.max(20, insets.bottom + 14),
              gap: 12,
            }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                <CheckCircle2 size={18} color="#0284C7" />
                <Text style={{ fontSize: 16, fontWeight: '900', color: textPrimary }}>
                  Acknowledge Receipt (#{ackReq?.requestCode})
                </Text>
              </View>
              <TouchableOpacity onPress={() => setAckReq(null)}>
                <X size={20} color={textPrimary} />
              </TouchableOpacity>
            </View>

            {(ackReq?.items ?? [])
              .filter((i: any) => (i.issuedQuantity ?? 0) > (i.receivedQuantity ?? 0))
              .map((item: any) => {
                const currentNum = Math.max(0, Math.round(Number(ackQtyMap[item.itemId] ?? 0) || 0));
                const issuedNum = item.issuedQuantity ?? 0;
                const discrepancy = currentNum < issuedNum;
                return (
                  <View
                    key={item.itemId}
                    style={{
                      padding: 12,
                      borderRadius: 14,
                      backgroundColor: subSurface,
                      gap: 8,
                    }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontSize: 13, fontWeight: '800', color: textPrimary, flex: 1 }}>
                        {item.resourceName}
                      </Text>
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#0284C7' }}>
                        Issued: {issuedNum} {getUnitLabel(item.unit)}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <TouchableOpacity
                        onPress={() =>
                          setAckQtyMap((p) => ({
                            ...p,
                            [item.itemId]: String(Math.max(0, currentNum - 1)),
                          }))
                        }
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 9,
                          backgroundColor: cardBg,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <Minus size={14} color={textPrimary} />
                      </TouchableOpacity>
                      <TextInput
                        value={ackQtyMap[item.itemId] ?? ''}
                        onChangeText={(v) => setAckQtyMap((p) => ({ ...p, [item.itemId]: v }))}
                        keyboardType="number-pad"
                        style={{
                          flex: 1,
                          paddingVertical: 8,
                          borderRadius: 9,
                          backgroundColor: cardBg,
                          color: textPrimary,
                          fontWeight: '900',
                          textAlign: 'center',
                        }}
                      />
                      <TouchableOpacity
                        onPress={() =>
                          setAckQtyMap((p) => ({
                            ...p,
                            [item.itemId]: String(Math.min(issuedNum, currentNum + 1)),
                          }))
                        }
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 9,
                          backgroundColor: cardBg,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <Plus size={14} color={textPrimary} />
                      </TouchableOpacity>
                    </View>
                    {discrepancy && (
                      <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#D97706' }}>
                        Receiving fewer than issued will record a collection discrepancy for UO review.
                      </Text>
                    )}
                  </View>
                );
              })}

            <TextInput
              value={ackNotes}
              onChangeText={setAckNotes}
              placeholder="Collection / condition notes..."
              placeholderTextColor={textMuted}
              style={{
                padding: 11,
                borderRadius: 11,
                backgroundColor: subSurface,
                color: textPrimary,
              }}
            />

            <TouchableOpacity
              disabled={isMutating}
              onPress={() => {
                if (!userId || !ackReq || isMutating) return;
                setIsMutating(true);
                const receipts = (ackReq.items ?? [])
                  .filter((i: any) => ackQtyMap[i.itemId] !== undefined)
                  .map((i: any) => ({
                    itemId: i.itemId,
                    receivedQuantity: Math.max(0, Math.round(Number(ackQtyMap[i.itemId]))),
                  }));
                void acknowledgeReceipt({
                  userId: userId as Id<'users'>,
                  requestId: ackReq._id,
                  receipts,
                  notes: ackNotes.trim() || undefined,
                })
                  .then(() => {
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                    setAckReq(null);
                  })
                  .catch((err) =>
                    Alert.alert('Receipt Error', err?.message || 'Unable to confirm receipt.')
                  )
                  .finally(() => setIsMutating(false));
              }}
              style={{
                paddingVertical: 13,
                borderRadius: 13,
                backgroundColor: '#0284C7',
                alignItems: 'center',
              }}>
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' }}>
                Confirm Collection Receipt
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Submit Return Modal */}
      <Modal
        visible={Boolean(retCtx)}
        transparent
        animationType="slide"
        onRequestClose={() => setRetCtx(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.65)', justifyContent: 'flex-end' }}>
          <View
            style={{
              backgroundColor: cardBg,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 18,
              paddingBottom: Math.max(20, insets.bottom + 14),
              gap: 12,
            }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                <RotateCcw size={18} color="#D97706" />
                <Text style={{ fontSize: 16, fontWeight: '900', color: textPrimary }}>
                  Submit Resource Return
                </Text>
              </View>
              <TouchableOpacity onPress={() => setRetCtx(null)}>
                <X size={20} color={textPrimary} />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 13, fontWeight: '800', color: '#0284C7' }}>
              {retCtx?.item.resourceName} (Returnable: {retCtx?.maxQty}{' '}
              {getUnitLabel(retCtx?.item.unit)})
            </Text>

            <TextInput
              value={retQty}
              onChangeText={setRetQty}
              keyboardType="number-pad"
              placeholder="Quantity to return"
              placeholderTextColor={textMuted}
              style={{
                padding: 11,
                borderRadius: 11,
                backgroundColor: subSurface,
                color: textPrimary,
                fontWeight: '900',
              }}
            />

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {FO_RETURN_CONDITIONS.map((c) => (
                <TouchableOpacity
                  key={c.key}
                  onPress={() => setRetCondition(c.key)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 9,
                    backgroundColor: retCondition === c.key ? '#0D9488' : subSurface,
                  }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '800',
                      color: retCondition === c.key ? '#FFFFFF' : textMuted,
                    }}>
                    {c.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              value={retNotes}
              onChangeText={setRetNotes}
              placeholder="Return condition or handover notes..."
              placeholderTextColor={textMuted}
              style={{
                padding: 11,
                borderRadius: 11,
                backgroundColor: subSurface,
                color: textPrimary,
              }}
            />

            <TouchableOpacity
              disabled={isMutating}
              onPress={() => {
                if (!userId || !retCtx || isMutating) return;
                setIsMutating(true);
                const qty = Math.max(1, Math.min(retCtx.maxQty, Math.round(Number(retQty) || 1)));
                void requestReturn({
                  userId: userId as Id<'users'>,
                  requestId: retCtx.req._id,
                  itemId: retCtx.item.itemId,
                  returnQuantity: qty,
                  condition: retCondition,
                  notes: retNotes.trim() || undefined,
                })
                  .then(() => {
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                    setRetCtx(null);
                  })
                  .catch((err) =>
                    Alert.alert('Return Error', err?.message || 'Unable to submit return.')
                  )
                  .finally(() => setIsMutating(false));
              }}
              style={{
                paddingVertical: 13,
                borderRadius: 13,
                backgroundColor: '#0D9488',
                alignItems: 'center',
              }}>
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' }}>
                Submit Return to Unit Officer
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Answer Clarification Modal */}
      <Modal
        visible={Boolean(clarifyReq)}
        transparent
        animationType="fade"
        onRequestClose={() => setClarifyReq(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.65)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: cardBg, borderRadius: 22, padding: 18, gap: 12 }}>
            <Text style={{ fontSize: 16, fontWeight: '900', color: textPrimary }}>
              Reply to Clarification (#{clarifyReq?.requestCode})
            </Text>
            <Text style={{ fontSize: 12.5, color: textMuted }}>
              {clarifyReq?.clarificationPrompt}
            </Text>
            <TextInput
              value={clarifyReply}
              onChangeText={setClarifyReply}
              multiline
              placeholder="Explain exact site need or adjusted quantity..."
              placeholderTextColor={textMuted}
              style={{
                minHeight: 84,
                padding: 11,
                borderRadius: 11,
                backgroundColor: subSurface,
                color: textPrimary,
                textAlignVertical: 'top',
              }}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => setClarifyReq(null)}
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
                  if (!userId || !clarifyReq || isMutating) return;
                  setIsMutating(true);
                  void answerClarification({
                    userId: userId as Id<'users'>,
                    requestId: clarifyReq._id,
                    response: clarifyReply.trim(),
                  })
                    .then(() => {
                      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                      setClarifyReq(null);
                    })
                    .catch((err) =>
                      Alert.alert('Clarification Error', err?.message || 'Unable to submit reply.')
                    )
                    .finally(() => setIsMutating(false));
                }}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: 11,
                  backgroundColor: '#7C3AED',
                  alignItems: 'center',
                }}>
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                  Send Reply
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
