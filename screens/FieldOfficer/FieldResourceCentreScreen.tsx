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
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cpu,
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
  computeLineItemQuantities,
  getResourceAvailabilityLabel,
  getResourceRequestStatusLabel,
  getResourceSourceTypeLabel,
  getResourceTypeLabel,
  getShortageEscalationStatusLabel,
  getUnitLabel,
} from 'lib/resourceConfig';
import { getSpatialTheme } from 'lib/spatialTheme';
import {
  FuturisticBeaconBadge,
  RadialTelemetryRing,
  ResourceFulfilmentProgressBar,
  ResourceLifecycleStepper,
  SpatialGlassCard,
  StockHealthBar,
  formatResourceTimestamp,
  getAvailabilityTone,
  getEscalationStatusTone,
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
  const spatial = getSpatialTheme(isDark);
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

  const bgMain = isDark ? '#030712' : '#EEF2F7';

  const requestsList = reqData?.requests ?? EMPTY_LIST;
  const summary = reqData?.summary;

  const readyPct = summary
    ? summary.activeRequestsCount === 0
      ? 100
      : Math.min(
          100,
          Math.round(
            ((summary.approvedCount + summary.readyForCollectionCount) /
              Math.max(1, summary.activeRequestsCount)) *
              100
          )
        )
    : 100;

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
      <SpatialGlassCard
        key={String(req._id)}
        isDark={isDark}
        highlighted={canAck || needsClarificationReply}
        accentOverride={req.urgency === 'urgent' ? '#EF4444' : undefined}
        innerStyle={{ padding: 15, gap: 11 }}>
        {/* Header Metadata */}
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
            {(req.updatedAt || req.createdAt) && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                <Clock size={10.5} color={spatial.textMuted} />
                <Text style={{ fontSize: 10.5, color: spatial.textMuted }}>
                  {formatResourceTimestamp(req.updatedAt ?? req.createdAt)}
                </Text>
              </View>
            )}
          </View>
          <FuturisticBeaconBadge
            label={getResourceRequestStatusLabel(req.status)}
            tone={statusTone}
          />
        </View>

        {!groupByIssue && (
          <Text style={{ fontSize: 13.5, fontWeight: '800', color: spatial.accentCyan }} numberOfLines={1}>
            #{req.issueCode} · {req.issueTitle}
          </Text>
        )}

        {/* Compact Neon Progress Stepper */}
        <ResourceLifecycleStepper request={req} isDark={isDark} compact />

        {/* Shortage Escalations Progress (No GPS Check-In Required) */}
        {Array.isArray(req.escalations) && req.escalations.length > 0 && (
          <View style={{ gap: 5 }}>
            {req.escalations.map((esc: any) => {
              const escTone = getEscalationStatusTone(esc.normalizedStatus ?? esc.status, isDark);
              return (
                <View
                  key={String(esc._id)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 7.5,
                    borderRadius: 11,
                    backgroundColor: escTone.bg,
                    borderWidth: 1,
                    borderColor: escTone.border,
                    gap: 2,
                  }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 11, fontWeight: '900', color: escTone.text }}>
                      Shortage #{esc.escalationCode} · {esc.addressedQuantity ?? 0}/{esc.shortfallQuantity} addressed
                    </Text>
                    <Text style={{ fontSize: 9.5, fontWeight: '900', color: escTone.text }}>
                      {(esc.statusLabel ?? getShortageEscalationStatusLabel(esc.status)).toUpperCase()}
                    </Text>
                  </View>
                  {esc.resolutionNotes && (
                    <Text style={{ fontSize: 11, color: spatial.textPrimary }} numberOfLines={2}>
                      {esc.resolutionNotes}
                    </Text>
                  )}
                </View>
              );
            })}
          </View>
        )}

        {/* Structured Telemetry Item Cards */}
        <View style={{ gap: 6 }}>
          {(req.items ?? []).map((item: any) => {
            const visual = getResourceTypeVisual(item.resourceType, isDark);
            const TypeIcon = visual.Icon;
            const q = computeLineItemQuantities(item);
            return (
              <View
                key={item.itemId}
                style={{
                  padding: 10.5,
                  borderRadius: 13,
                  backgroundColor: spatial.surfaceMuted,
                  borderWidth: 1,
                  borderColor: spatial.borderHairline,
                  gap: 6,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 9,
                      backgroundColor: visual.bg,
                      borderWidth: 1,
                      borderColor: visual.border,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                    <TypeIcon size={14} color={visual.color} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{ fontSize: 13, fontWeight: '800', color: spatial.textPrimary }}
                      numberOfLines={1}>
                      {item.resourceName}
                    </Text>
                    <Text style={{ fontSize: 9.5, color: spatial.textMuted }}>
                      {getResourceSourceTypeLabel(q.sourceType)}
                    </Text>
                  </View>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '900',
                      color: spatial.accentCyan,
                      fontVariant: ['tabular-nums'],
                    }}>
                    Req {q.requestedQuantity} {getUnitLabel(item.unit)}
                  </Text>
                </View>

                <ResourceFulfilmentProgressBar
                  requested={q.requestedQuantity}
                  approved={q.approvedQuantity}
                  issued={q.issuedQuantity}
                  isDark={isDark}
                />

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '700',
                      color: spatial.textSecondary,
                      fontVariant: ['tabular-nums'],
                    }}>
                    Appr {q.approvedQuantity} · Res {q.reservedQuantity} · Iss {q.issuedQuantity} · Rec{' '}
                    {q.receivedQuantity}
                    {q.outstandingFulfilmentQuantity > 0 ? ` · Outst ${q.outstandingFulfilmentQuantity}` : ''}
                  </Text>
                  {q.consumedQuantity > 0 && (
                    <Text style={{ fontSize: 10.5, fontWeight: '800', color: spatial.accentBright }}>
                      · Used {q.consumedQuantity}
                    </Text>
                  )}
                  {q.returnedQuantity > 0 && (
                    <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#A78BFA' }}>
                      · Returned {q.returnedQuantity}
                    </Text>
                  )}
                  {q.pendingReturnQuantity > 0 && (
                    <Text style={{ fontSize: 10.5, fontWeight: '800', color: spatial.warning }}>
                      · Pending Ret {q.pendingReturnQuantity}
                    </Text>
                  )}
                </View>
                {item.decisionReason && q.remainingUnapprovedQuantity > 0 && (
                  <Text style={{ fontSize: 10.5, fontWeight: '700', color: spatial.warning }}>
                    Partial Reason: {item.decisionReason}
                  </Text>
                )}
              </View>
            );
          })}
        </View>

        {/* Clarification Thread */}
        {req.clarificationPrompt && (
          <View
            style={{
              padding: 11,
              borderRadius: 13,
              backgroundColor: spatial.accentCyanSoftBg,
              borderWidth: 1,
              borderColor: isDark ? 'rgba(34,211,238,0.32)' : 'rgba(8,145,178,0.22)',
              gap: 4,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <MessageSquare size={12} color={spatial.accentCyan} />
              <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.accentCyan }}>
                Unit Officer Clarification
              </Text>
            </View>
            <Text style={{ fontSize: 12, color: spatial.textPrimary }}>{req.clarificationPrompt}</Text>
            {req.clarificationResponse && (
              <Text style={{ fontSize: 11.5, fontWeight: '700', color: spatial.accentBright }}>
                Your Reply: {req.clarificationResponse}
              </Text>
            )}
          </View>
        )}

        {/* Pickup Yard HUD Strip */}
        {req.collectionLocation && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 7.5,
              borderRadius: 11,
              backgroundColor: spatial.accentSoftBg,
              borderWidth: 1,
              borderColor: spatial.borderAccent,
            }}>
            <MapPin size={13} color={spatial.accentBright} />
            <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.accentBright }}>
              Pickup Yard: {req.collectionLocation}
            </Text>
          </View>
        )}

        {/* Command Footer */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
          {needsClarificationReply && (
            <TouchableOpacity
              onPress={() => {
                setClarifyReply('');
                setClarifyReq(req);
              }}
              style={{ flex: 1, minWidth: '45%', borderRadius: 12, overflow: 'hidden' }}>
              <LinearGradient
                colors={['#7C3AED', '#6D28D9']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ paddingVertical: 10, alignItems: 'center' }}>
                <Text style={{ fontSize: 11.5, fontWeight: '900', color: '#FFFFFF' }}>
                  Reply Clarification
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          )}
          {canAck && (
            <TouchableOpacity
              onPress={() => openAckModal(req)}
              style={{ flex: 1, minWidth: '45%', borderRadius: 12, overflow: 'hidden' }}>
              <LinearGradient
                colors={['#0284C7', '#0891B2', '#10B981']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ paddingVertical: 10, alignItems: 'center' }}>
                <Text style={{ fontSize: 11.5, fontWeight: '900', color: '#FFFFFF' }}>
                  Acknowledge Receipt
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          )}
          {firstReturnable && firstReturnableQty > 0 && (
            <TouchableOpacity
              onPress={() => openReturnModal(req, firstReturnable, firstReturnableQty)}
              style={{
                flex: 1,
                minWidth: '45%',
                paddingVertical: 10,
                borderRadius: 12,
                backgroundColor: spatial.warningSoftBg,
                borderWidth: 1,
                borderColor: isDark ? 'rgba(251, 191, 36, 0.34)' : 'rgba(217, 119, 6, 0.25)',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
              }}>
              <RotateCcw size={13} color={spatial.warning} />
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.warning }}>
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
              paddingVertical: 10,
              borderRadius: 12,
              backgroundColor: spatial.surfaceMuted,
              borderWidth: 1,
              borderColor: spatial.borderHairline,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
            }}>
            <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.accentBright }}>
              Open Issue
            </Text>
            <ChevronRight size={14} color={spatial.accentBright} />
          </TouchableOpacity>
        </View>
      </SpatialGlassCard>
    );
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: bgMain }} edges={['top']}>
      {/* Spatial Cockpit Header */}
      <LinearGradient
        colors={
          isDark
            ? ['#020617', '#082F49', '#064E3B']
            : ['#0F172A', '#0284C7', '#059669']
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
                FIELD LOGISTICS · ASSET LINK
              </Text>
            </View>
            <Text style={{ fontSize: 18.5, fontWeight: '900', color: '#FFFFFF', letterSpacing: -0.3 }}>
              Field Resource Centre
            </Text>
          </View>
          <RadialTelemetryRing
            percentage={readyPct}
            size={48}
            strokeWidth={4.5}
            centerValue={`${readyPct}%`}
            isDark={isDark}
            gradientId="foHeaderReadyRing"
            invertColors
          />
        </View>

        {/* Interactive HUD KPI Strip */}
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
            {[
              { label: 'Active', val: summary.activeRequestsCount, filter: 'all' },
              { label: 'Pending', val: summary.pendingApprovalCount, filter: 'pending_approval' },
              { label: 'Collect Ready', val: summary.readyForCollectionCount, filter: 'issued' },
              { label: 'Returns Due', val: summary.outstandingReturnsCount, filter: 'in_use' },
            ].map((k, idx) => {
              const selected = viewMode === 'requests' && statusFilter === k.filter;
              return (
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
                    {k.val}
                  </Text>
                  <Text style={{ fontSize: 9.5, fontWeight: '700', color: 'rgba(255,255,255,0.82)' }}>
                    {k.label}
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

        {/* Glowing Mode Switcher */}
        <View
          style={{
            flexDirection: 'row',
            padding: 3.5,
            borderRadius: 14,
            backgroundColor: 'rgba(255,255,255,0.12)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.16)',
            gap: 4,
          }}>
          <TouchableOpacity
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setViewMode('requests');
            }}
            style={{
              flex: 1,
              paddingVertical: 8.5,
              borderRadius: 11,
              backgroundColor: viewMode === 'requests' ? '#FFFFFF' : 'transparent',
              alignItems: 'center',
            }}>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '900',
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
              paddingVertical: 8.5,
              borderRadius: 11,
              backgroundColor: viewMode === 'inventory' ? '#FFFFFF' : 'transparent',
              alignItems: 'center',
            }}>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '900',
                color: viewMode === 'inventory' ? '#059669' : '#FFFFFF',
              }}>
              City Stock ({inventoryItems?.length ?? 0})
            </Text>
          </TouchableOpacity>
        </View>
      </LinearGradient>

      {/* Command Search + Filter Row */}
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
                viewMode === 'inventory'
                  ? 'Search resource name, code, depot...'
                  : 'Jump to #request, #issue, or resource...'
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
                paddingHorizontal: 12,
                paddingVertical: 10.5,
                borderRadius: 15,
                backgroundColor: groupByIssue ? '#0891B2' : spatial.surfaceOpaque,
                borderWidth: 1,
                borderColor: groupByIssue ? '#0891B2' : spatial.borderHairline,
              }}>
              <Layers size={14} color={groupByIssue ? '#FFFFFF' : spatial.textPrimary} />
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '800',
                  color: groupByIssue ? '#FFFFFF' : spatial.textPrimary,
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
                paddingHorizontal: 12,
                paddingVertical: 10.5,
                borderRadius: 15,
                backgroundColor: inStockOnly ? '#059669' : spatial.surfaceOpaque,
                borderWidth: 1,
                borderColor: inStockOnly ? '#059669' : spatial.borderHairline,
              }}>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '800',
                  color: inStockOnly ? '#FFFFFF' : spatial.textPrimary,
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
            contentContainerStyle={{ gap: 7, paddingRight: 16 }}>
            {STATUS_CHIPS.map((c) => {
              const active = statusFilter === c.key;
              return (
                <TouchableOpacity
                  key={c.key}
                  onPress={() => setStatusFilter(c.key)}
                  style={{ borderRadius: 999, overflow: 'hidden' }}>
                  {active ? (
                    <LinearGradient
                      colors={['#0284C7', '#0D9488']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={{ paddingHorizontal: 13, paddingVertical: 7.5 }}>
                      <Text style={{ fontSize: 11.5, fontWeight: '900', color: '#FFFFFF' }}>
                        {c.label}
                      </Text>
                    </LinearGradient>
                  ) : (
                    <View
                      style={{
                        paddingHorizontal: 13,
                        paddingVertical: 7.5,
                        borderRadius: 999,
                        backgroundColor: spatial.surfaceOpaque,
                        borderWidth: 1,
                        borderColor: spatial.borderHairline,
                      }}>
                      <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.textSecondary }}>
                        {c.label}
                      </Text>
                    </View>
                  )}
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

      {/* Main Content */}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          gap: 13,
          paddingBottom: Math.max(28, insets.bottom + 18),
        }}>
        {viewMode === 'requests' ? (
          reqData === undefined ? (
            <ActivityIndicator size="large" color={spatial.accentCyan} style={{ marginTop: 30 }} />
          ) : filteredRequests.length === 0 ? (
            <SpatialGlassCard isDark={isDark} innerStyle={{ padding: 28, alignItems: 'center', gap: 8 }}>
              <PackageCheck size={32} color={spatial.textMuted} />
              <Text style={{ fontSize: 15, fontWeight: '800', color: spatial.textPrimary }}>
                No Matching Resource Requests
              </Text>
              <Text style={{ fontSize: 12, color: spatial.textMuted, textAlign: 'center' }}>
                Open any assigned issue to request materials, equipment, vehicles, or manpower.
              </Text>
            </SpatialGlassCard>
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
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 12,
                    backgroundColor: spatial.accentCyanSoftBg,
                    borderWidth: 1,
                    borderColor: isDark ? 'rgba(34,211,238,0.28)' : 'rgba(8,145,178,0.2)',
                  }}>
                  <Text
                    style={{ fontSize: 12, fontWeight: '900', color: spatial.accentCyan, flex: 1 }}
                    numberOfLines={1}>
                    #{grp.issueCode} · {grp.issueTitle}
                  </Text>
                  <ChevronRight size={14} color={spatial.accentCyan} />
                </TouchableOpacity>
                {grp.requests.map(renderRequestCard)}
              </View>
            ))
          ) : (
            filteredRequests.map(renderRequestCard)
          )
        ) : inventoryItems === undefined ? (
          <ActivityIndicator size="large" color={spatial.accentBright} style={{ marginTop: 30 }} />
        ) : filteredInventory.length === 0 ? (
          <SpatialGlassCard isDark={isDark} innerStyle={{ padding: 28, alignItems: 'center', gap: 8 }}>
            <PackageCheck size={32} color={spatial.textMuted} />
            <Text style={{ fontSize: 15, fontWeight: '800', color: spatial.textPrimary }}>
              No Matching City Stock
            </Text>
            <Text style={{ fontSize: 12, color: spatial.textMuted, textAlign: 'center' }}>
              Clear search text or stock filter toggles above.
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
              <SpatialGlassCard key={String(inv._id)} isDark={isDark} innerStyle={{ padding: 15, gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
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
                    <Text style={{ fontSize: 14.5, fontWeight: '800', color: spatial.textPrimary }} numberOfLines={1}>
                      {inv.resourceName}
                    </Text>
                    <Text style={{ fontSize: 11, color: spatial.textMuted }}>
                      {inv.resourceCode} · {getResourceTypeLabel(inv.resourceType)}
                    </Text>
                  </View>
                  <RadialTelemetryRing
                    percentage={pct}
                    size={44}
                    strokeWidth={4}
                    centerValue={`${pct}%`}
                    isDark={isDark}
                    gradientId={`foInv_${String(inv._id).slice(-6)}`}
                  />
                </View>

                <StockHealthBar
                  available={inv.availableQuantity ?? 0}
                  total={inv.totalStock ?? 0}
                  minThreshold={inv.minStockThreshold ?? 1}
                  availabilityStatus={inv.availabilityStatus}
                  isDark={isDark}
                />

                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: '900',
                      color: availTone.text,
                      fontVariant: ['tabular-nums'],
                    }}>
                    {inv.availableQuantity} {getUnitLabel(inv.unit)} available
                  </Text>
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
        )}
      </ScrollView>

      {/* Spatial Receipt Acknowledgement Modal */}
      <Modal
        visible={Boolean(ackReq)}
        transparent
        animationType="slide"
        onRequestClose={() => setAckReq(null)}>
        <View style={{ flex: 1, backgroundColor: spatial.backdropScrim, justifyContent: 'flex-end' }}>
          {Platform.OS === 'ios' && (
            <BlurView
              intensity={24}
              tint={isDark ? 'dark' : 'light'}
              style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
            />
          )}
          <View
            style={{
              backgroundColor: spatial.surfaceOpaque,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              borderTopWidth: 1.5,
              borderColor: spatial.borderAccent,
              padding: 18,
              paddingBottom: Math.max(22, insets.bottom + 14),
              gap: 12,
            }}>
            <View
              style={{
                alignSelf: 'center',
                width: 40,
                height: 4,
                borderRadius: 999,
                backgroundColor: spatial.borderHairline,
                marginBottom: 2,
              }}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                <CheckCircle2 size={18} color={spatial.accentCyan} />
                <Text style={{ fontSize: 16.5, fontWeight: '900', color: spatial.textPrimary }}>
                  Acknowledge Receipt (#{ackReq?.requestCode})
                </Text>
              </View>
              <TouchableOpacity onPress={() => setAckReq(null)}>
                <X size={20} color={spatial.textPrimary} />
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
                      borderRadius: 15,
                      backgroundColor: spatial.surfaceMuted,
                      borderWidth: 1,
                      borderColor: spatial.borderHairline,
                      gap: 8,
                    }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontSize: 13.5, fontWeight: '800', color: spatial.textPrimary, flex: 1 }}>
                        {item.resourceName}
                      </Text>
                      <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.accentCyan }}>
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
                          width: 36,
                          height: 36,
                          borderRadius: 10,
                          backgroundColor: spatial.surfaceOpaque,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <Minus size={14} color={spatial.textPrimary} />
                      </TouchableOpacity>
                      <TextInput
                        value={ackQtyMap[item.itemId] ?? ''}
                        onChangeText={(v) => setAckQtyMap((p) => ({ ...p, [item.itemId]: v }))}
                        keyboardType="number-pad"
                        style={{
                          flex: 1,
                          paddingVertical: 8,
                          borderRadius: 10,
                          backgroundColor: spatial.surfaceOpaque,
                          color: spatial.textPrimary,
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
                          width: 36,
                          height: 36,
                          borderRadius: 10,
                          backgroundColor: spatial.surfaceOpaque,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <Plus size={14} color={spatial.textPrimary} />
                      </TouchableOpacity>
                    </View>
                    {discrepancy && (
                      <Text style={{ fontSize: 10.5, fontWeight: '700', color: spatial.warning }}>
                        Receiving fewer than issued logs a collection discrepancy for UO review.
                      </Text>
                    )}
                  </View>
                );
              })}

            <TextInput
              value={ackNotes}
              onChangeText={setAckNotes}
              placeholder="Collection / condition notes..."
              placeholderTextColor={spatial.textMuted}
              style={{
                padding: 11,
                borderRadius: 12,
                backgroundColor: spatial.surfaceMuted,
                color: spatial.textPrimary,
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
              style={{ borderRadius: 14, overflow: 'hidden' }}>
              <LinearGradient
                colors={['#0284C7', '#0891B2', '#10B981']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ paddingVertical: 13.5, alignItems: 'center' }}>
                <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#FFFFFF' }}>
                  Confirm Collection Receipt
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Spatial Submit Return Modal */}
      <Modal
        visible={Boolean(retCtx)}
        transparent
        animationType="slide"
        onRequestClose={() => setRetCtx(null)}>
        <View style={{ flex: 1, backgroundColor: spatial.backdropScrim, justifyContent: 'flex-end' }}>
          {Platform.OS === 'ios' && (
            <BlurView
              intensity={24}
              tint={isDark ? 'dark' : 'light'}
              style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
            />
          )}
          <View
            style={{
              backgroundColor: spatial.surfaceOpaque,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              borderTopWidth: 1.5,
              borderColor: spatial.borderAccent,
              padding: 18,
              paddingBottom: Math.max(22, insets.bottom + 14),
              gap: 12,
            }}>
            <View
              style={{
                alignSelf: 'center',
                width: 40,
                height: 4,
                borderRadius: 999,
                backgroundColor: spatial.borderHairline,
                marginBottom: 2,
              }}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                <RotateCcw size={18} color={spatial.warning} />
                <Text style={{ fontSize: 16.5, fontWeight: '900', color: spatial.textPrimary }}>
                  Submit Resource Return
                </Text>
              </View>
              <TouchableOpacity onPress={() => setRetCtx(null)}>
                <X size={20} color={spatial.textPrimary} />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 13, fontWeight: '800', color: spatial.accentCyan }}>
              {retCtx?.item.resourceName} (Returnable: {retCtx?.maxQty}{' '}
              {getUnitLabel(retCtx?.item.unit)})
            </Text>

            <TextInput
              value={retQty}
              onChangeText={setRetQty}
              keyboardType="number-pad"
              placeholder="Quantity to return"
              placeholderTextColor={spatial.textMuted}
              style={{
                padding: 11,
                borderRadius: 12,
                backgroundColor: spatial.surfaceMuted,
                color: spatial.textPrimary,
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
                    borderRadius: 10,
                    backgroundColor: retCondition === c.key ? '#0891B2' : spatial.surfaceMuted,
                  }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '800',
                      color: retCondition === c.key ? '#FFFFFF' : spatial.textSecondary,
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
              placeholderTextColor={spatial.textMuted}
              style={{
                padding: 11,
                borderRadius: 12,
                backgroundColor: spatial.surfaceMuted,
                color: spatial.textPrimary,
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
              style={{ borderRadius: 14, overflow: 'hidden' }}>
              <LinearGradient
                colors={['#0891B2', '#10B981']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ paddingVertical: 13.5, alignItems: 'center' }}>
                <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#FFFFFF' }}>
                  Submit Return to Unit Officer
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Spatial Clarification Reply Modal */}
      <Modal
        visible={Boolean(clarifyReq)}
        transparent
        animationType="fade"
        onRequestClose={() => setClarifyReq(null)}>
        <View
          style={{
            flex: 1,
            backgroundColor: spatial.backdropScrim,
            justifyContent: 'center',
            padding: 20,
          }}>
          <SpatialGlassCard isDark={isDark} highlighted innerStyle={{ padding: 18, gap: 12 }}>
            <Text style={{ fontSize: 16, fontWeight: '900', color: spatial.textPrimary }}>
              Reply to Clarification (#{clarifyReq?.requestCode})
            </Text>
            <Text style={{ fontSize: 12.5, color: spatial.textSecondary }}>
              {clarifyReq?.clarificationPrompt}
            </Text>
            <TextInput
              value={clarifyReply}
              onChangeText={setClarifyReply}
              multiline
              placeholder="Explain exact site need or adjusted quantity..."
              placeholderTextColor={spatial.textMuted}
              style={{
                minHeight: 86,
                padding: 11,
                borderRadius: 12,
                backgroundColor: spatial.surfaceMuted,
                color: spatial.textPrimary,
                textAlignVertical: 'top',
              }}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => setClarifyReq(null)}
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
                style={{ flex: 1, borderRadius: 12, overflow: 'hidden' }}>
                <LinearGradient
                  colors={['#7C3AED', '#6D28D9']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ paddingVertical: 11, alignItems: 'center' }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '900', color: '#FFFFFF' }}>
                    Send Reply
                  </Text>
                </LinearGradient>
              </TouchableOpacity>
            </View>
          </SpatialGlassCard>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
