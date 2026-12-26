import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Flame,
  History,
  Link2,
  MapPin,
  MessageSquare,
  Minus,
  PackageCheck,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import {
  computeLineItemQuantities,
  getResourceConditionLabel,
  getResourceRequestStatusLabel,
  getResourceSourceTypeLabel,
  getResourceTypeLabel,
  getShortageEscalationStatusLabel,
  getUnitLabel,
  isConsumableResourceType,
  RESOURCE_CATEGORY_VALUES,
  RESOURCE_CONDITION_VALUES,
  RESOURCE_TYPE_VALUES,
  RESOURCE_UNIT_VALUES,
  ResourceCategory,
  ResourceCondition,
  ResourceType,
  ResourceUnit,
} from 'lib/resourceConfig';
import { getSpatialTheme } from 'lib/spatialTheme';
import {
  FuturisticBeaconBadge,
  RadialTelemetryRing,
  ResourceFulfilmentProgressBar,
  ResourceLifecycleStepper,
  SpatialGlassCard,
  StockHealthBar,
  formatQuantityWithUnit,
  formatResourceTimestamp,
  getEscalationStatusTone,
  getRequestStatusTone,
  getResourceTypeVisual,
} from 'components/shared/ResourceUiPrimitives';

interface IssueResourcesSectionProps {
  issueId: Id<'issues'>;
  userId?: Id<'users'>;
  issueStatus: string;
  checklistItems?: { itemId: string; title: string }[];
  hasEligibleActiveVisit: boolean;
  onRequireSiteVisit?: (reasonMessage: string) => void;
  onScrollSectionFocus?: (subSection: 'requests' | 'received' | 'consumption') => void;
}

interface DraftRequestLineItem {
  key: string;
  inventoryId?: Id<'resourceInventory'>;
  isCustomRequest: boolean;
  resourceName: string;
  resourceCode?: string;
  resourceType: ResourceType;
  resourceCategory: ResourceCategory;
  unit: ResourceUnit;
  requestedQuantity: number;
  checklistItemId?: string;
  checklistItemTitle?: string;
  availableHint?: number;
}

const EMPTY_LIST: any[] = [];

export default function IssueResourcesSection({
  issueId,
  userId,
  issueStatus,
  checklistItems = EMPTY_LIST,
  hasEligibleActiveVisit,
  onRequireSiteVisit,
}: IssueResourcesSectionProps) {
  const isDark = useColorScheme() === 'dark';
  const spatial = getSpatialTheme(isDark);
  const insets = useSafeAreaInsets();

  const requestsData = useQuery(
    api.resources.getIssueResourceRequests,
    userId ? { userId, issueId } : 'skip'
  );
  const recsData = useQuery(
    api.resources.getIssueResourceRecommendations,
    userId ? { userId, issueId } : 'skip'
  );

  const [inventorySearch, setInventorySearch] = useState('');
  const [inventoryTypeFilter, setInventoryTypeFilter] = useState<ResourceType | 'all'>('all');
  const availableInventory = useQuery(
    api.resources.getAvailableResources,
    userId
      ? {
          userId,
          issueId,
          search: inventorySearch.trim() || undefined,
          resourceType: inventoryTypeFilter === 'all' ? undefined : inventoryTypeFilter,
        }
      : 'skip'
  );

  const generateAiRecs = useAction(
    api.resourceRecommendationsAi.generateIssueResourceRecommendationsWithGemini
  );
  const createRequest = useMutation(api.resources.createResourceRequest);
  const submitDraft = useMutation(api.resources.submitDraftResourceRequest);
  const cancelRequest = useMutation(api.resources.cancelResourceRequest);
  const acknowledgeReceipt = useMutation(api.resources.acknowledgeResourceReceipt);
  const recordConsumption = useMutation(api.resources.recordResourceConsumption);
  const requestReturn = useMutation(api.resources.requestResourceReturn);
  const answerClarification = useMutation(api.resources.answerResourceClarification);

  const [showBuilderModal, setShowBuilderModal] = useState(false);
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [isAiGenerating, setIsAiGenerating] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  // Request Builder State
  const [draftItems, setDraftItems] = useState<DraftRequestLineItem[]>([]);
  const [justification, setJustification] = useState('');
  const [isUrgent, setIsUrgent] = useState(false);
  const [urgencyJustification, setUrgencyJustification] = useState('');
  const [requiredHoursFromNow, setRequiredHoursFromNow] = useState('4');
  const [builderValidationError, setBuilderValidationError] = useState<string | null>(null);

  // Custom Item State
  const [customName, setCustomName] = useState('');
  const [customType, setCustomType] = useState<ResourceType>('consumable_material');
  const [customUnit, setCustomUnit] = useState<ResourceUnit>('pieces');
  const [customQty, setCustomQty] = useState('1');

  // Receipt Acknowledgement Modal State
  const [ackModalReq, setAckModalReq] = useState<any | null>(null);
  const [ackQuantities, setAckQuantities] = useState<Record<string, string>>({});
  const [ackDiscrepancies, setAckDiscrepancies] = useState<Record<string, string>>({});
  const [ackNotes, setAckNotes] = useState('');

  // Consumption / Return Modal State
  const [usageModalCtx, setUsageModalCtx] = useState<{
    req: any;
    item: any;
    mode: 'consume' | 'return';
  } | null>(null);
  const [consumedQtyText, setConsumedQtyText] = useState('0');
  const [damagedQtyText, setDamagedQtyText] = useState('0');
  const [returnQtyText, setReturnQtyText] = useState('0');
  const [returnCondition, setReturnCondition] = useState<ResourceCondition>('operational');
  const [usageNotes, setUsageNotes] = useState('');

  // Clarification Modal State
  const [clarifyReq, setClarifyReq] = useState<any | null>(null);
  const [clarifyReply, setClarifyReply] = useState('');

  const isTerminalIssue = ['resolved', 'closed', 'rejected', 'withdrawn'].includes(
    String(issueStatus || '').toLowerCase()
  );

  const requests = requestsData?.requests ?? EMPTY_LIST;
  const readiness = requestsData?.readiness;

  const readinessTone = useMemo(() => {
    const st = readiness?.status;
    if (st === 'equipment_unavailable' || st === 'awaiting_materials') {
      return getRequestStatusTone('rejected', isDark);
    }
    if (st === 'awaiting_approval' || st === 'partially_available' || st === 'manpower_requested') {
      return getRequestStatusTone('pending_approval', isDark);
    }
    if (st === 'awaiting_collection') {
      return getRequestStatusTone('issued', isDark);
    }
    if (st === 'resources_ready') {
      return getRequestStatusTone('completed', isDark);
    }
    return getRequestStatusTone('draft', isDark);
  }, [readiness?.status, isDark]);

  const issueTelemetry = useMemo(() => {
    let totalReqUnits = 0;
    let totalApprUnits = 0;
    let totalRecUnits = 0;
    let pendingReturnItems = 0;

    for (const r of requests) {
      if (r.status === 'cancelled' || r.status === 'rejected') continue;
      for (const item of r.items ?? []) {
        totalReqUnits += item.requestedQuantity ?? 0;
        totalApprUnits += item.approvedQuantity ?? 0;
        totalRecUnits += item.receivedQuantity ?? 0;
        const unret = Math.max(
          0,
          (item.receivedQuantity ?? 0) -
            (item.consumedQuantity ?? 0) -
            (item.damagedQuantity ?? 0) -
            (item.returnedQuantity ?? 0) -
            (item.pendingReturnQuantity ?? 0)
        );
        if (unret > 0) pendingReturnItems += 1;
      }
    }

    const fulfillmentPct =
      totalReqUnits > 0 ? Math.min(100, Math.round((totalApprUnits / totalReqUnits) * 100)) : 100;

    return {
      activeCount: requests.filter((r: any) => !['cancelled', 'rejected'].includes(r.status)).length,
      totalReqUnits,
      totalApprUnits,
      totalRecUnits,
      pendingReturnItems,
      fulfillmentPct,
    };
  }, [requests]);

  const addInventoryItemToDraft = (inv: any, suggestedQty = 1) => {
    Haptics.selectionAsync().catch(() => {});
    setDraftItems((prev) => {
      const existingIdx = prev.findIndex((p) => String(p.inventoryId) === String(inv._id));
      if (existingIdx !== -1) {
        const copy = [...prev];
        copy[existingIdx] = {
          ...copy[existingIdx],
          requestedQuantity: copy[existingIdx].requestedQuantity + Math.max(1, suggestedQty),
        };
        return copy;
      }
      return [
        ...prev,
        {
          key: `inv_${String(inv._id)}`,
          inventoryId: inv._id,
          isCustomRequest: false,
          resourceName: inv.resourceName,
          resourceCode: inv.resourceCode,
          resourceType: inv.resourceType,
          resourceCategory: inv.resourceCategory,
          unit: inv.unit,
          requestedQuantity: Math.max(1, Math.round(suggestedQty)),
          availableHint: inv.availableQuantity,
        },
      ];
    });
    setShowBuilderModal(true);
  };

  const addRecommendationToDraft = (rec: any) => {
    Haptics.selectionAsync().catch(() => {});
    if (rec.inventoryMatch?.inventoryId) {
      addInventoryItemToDraft(
        {
          _id: rec.inventoryMatch.inventoryId,
          resourceName: rec.inventoryMatch.matchedResourceName,
          resourceCode: rec.inventoryMatch.matchedResourceCode,
          resourceType: rec.resourceType,
          resourceCategory: rec.resourceCategory,
          unit: rec.inventoryMatch.unit,
          availableQuantity: rec.inventoryMatch.availableQuantity,
        },
        rec.suggestedQuantity
      );
      return;
    }

    setDraftItems((prev) => {
      const key = `rec_${rec.suggestionKey}`;
      if (prev.some((p) => p.key === key)) return prev;
      return [
        ...prev,
        {
          key,
          isCustomRequest: true,
          resourceName: rec.resourceName,
          resourceType: rec.resourceType,
          resourceCategory: rec.resourceCategory,
          unit: rec.unit,
          requestedQuantity: Math.max(1, Math.round(rec.suggestedQuantity ?? 1)),
        },
      ];
    });
    setShowBuilderModal(true);
  };

  const handleAddCustomItem = () => {
    const cleanName = customName.trim();
    const qty = Math.round(Number(customQty));
    if (cleanName.length < 2) {
      Alert.alert('Custom Resource', 'Enter a resource name (at least 2 characters).');
      return;
    }
    if (!Number.isFinite(qty) || qty < 1) {
      Alert.alert('Custom Resource', 'Quantity must be at least 1.');
      return;
    }
    Haptics.selectionAsync().catch(() => {});
    setDraftItems((prev) => [
      ...prev,
      {
        key: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        isCustomRequest: true,
        resourceName: cleanName,
        resourceType: customType,
        resourceCategory: RESOURCE_CATEGORY_VALUES[0],
        unit: customUnit,
        requestedQuantity: qty,
      },
    ]);
    setCustomName('');
    setCustomQty('1');
    setShowCustomForm(false);
  };

  const handleGenerateAiSuggestions = async () => {
    if (!userId || isAiGenerating) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setIsAiGenerating(true);
    try {
      await generateAiRecs({ userId, issueId });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err: any) {
      Alert.alert('Resource Suggestions', err?.message || 'Unable to generate AI suggestions.');
    } finally {
      setIsAiGenerating(false);
    }
  };

  const handleSubmitRequest = async (saveAsDraft: boolean) => {
    if (!userId || isSubmitting) return;
    if (draftItems.length === 0) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      setBuilderValidationError('Select or add at least one municipal or custom resource above.');
      return;
    }
    if (justification.trim().length < 5) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      setBuilderValidationError(
        'Enter an operational justification (at least 5 characters) explaining why these resources are needed.'
      );
      return;
    }
    if (isUrgent && urgencyJustification.trim().length < 5) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      setBuilderValidationError(
        'Provide a mandatory urgency reason (at least 5 characters) when Marked Urgent.'
      );
      return;
    }
    setBuilderValidationError(null);
    const hrs = Number(requiredHoursFromNow);
    const requiredByDate =
      Number.isFinite(hrs) && hrs > 0 ? Date.now() + hrs * 3_600_000 : undefined;

    setIsSubmitting(true);
    try {
      await createRequest({
        userId,
        issueId,
        items: draftItems.map((d) => ({
          inventoryId: d.inventoryId,
          isCustomRequest: d.isCustomRequest,
          resourceName: d.resourceName,
          resourceType: d.resourceType,
          resourceCategory: d.resourceCategory,
          unit: d.unit,
          requestedQuantity: d.requestedQuantity,
          checklistItemId: d.checklistItemId,
          checklistItemTitle: d.checklistItemTitle,
        })),
        justification: justification.trim(),
        requiredByDate,
        urgency: isUrgent ? 'urgent' : 'normal',
        urgencyJustification: isUrgent ? urgencyJustification.trim() : undefined,
        saveAsDraft,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setDraftItems([]);
      setJustification('');
      setUrgencyJustification('');
      setIsUrgent(false);
      setBuilderValidationError(null);
      setShowBuilderModal(false);
    } catch (err: any) {
      setBuilderValidationError(String(err?.data || err?.message || 'Could not submit resource request.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const openAcknowledgeModal = (req: any) => {
    Haptics.selectionAsync().catch(() => {});
    const qtyInit: Record<string, string> = {};
    const discInit: Record<string, string> = {};
    for (const item of req.items ?? []) {
      if ((item.issuedQuantity ?? 0) > (item.receivedQuantity ?? 0)) {
        qtyInit[item.itemId] = String(item.issuedQuantity);
        discInit[item.itemId] = '';
      }
    }
    setAckQuantities(qtyInit);
    setAckDiscrepancies(discInit);
    setAckNotes('');
    setAckModalReq(req);
  };

  const submitAcknowledgement = async () => {
    if (!userId || !ackModalReq || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const receipts = (ackModalReq.items ?? [])
        .filter((i: any) => (i.issuedQuantity ?? 0) > 0 && ackQuantities[i.itemId] !== undefined)
        .map((i: any) => ({
          itemId: i.itemId,
          receivedQuantity: Math.max(
            0,
            Math.round(Number(ackQuantities[i.itemId] ?? i.issuedQuantity))
          ),
          discrepancyNotes: ackDiscrepancies[i.itemId]?.trim() || undefined,
        }));
      await acknowledgeReceipt({
        userId,
        requestId: ackModalReq._id,
        receipts,
        notes: ackNotes.trim() || undefined,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setAckModalReq(null);
    } catch (err: any) {
      Alert.alert('Receipt Error', err?.message || 'Unable to confirm receipt.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const openUsageModal = (req: any, item: any, mode: 'consume' | 'return') => {
    if (mode === 'consume' && !hasEligibleActiveVisit) {
      if (onRequireSiteVisit) {
        onRequireSiteVisit(
          'Active eligible GPS site check-in is required at the issue location before recording on-site resource consumption.'
        );
        return;
      }
      Alert.alert(
        'Site Check-In Required',
        'Check in at the issue location before recording on-site resource consumption.'
      );
      return;
    }

    Haptics.selectionAsync().catch(() => {});
    const remaining = Math.max(
      0,
      (item.receivedQuantity ?? 0) -
        (item.consumedQuantity ?? 0) -
        (item.damagedQuantity ?? 0) -
        (item.returnedQuantity ?? 0) -
        (item.pendingReturnQuantity ?? 0)
    );
    setConsumedQtyText(
      mode === 'consume' && isConsumableResourceType(item.resourceType) ? String(remaining) : '0'
    );
    setDamagedQtyText('0');
    setReturnQtyText(mode === 'return' ? String(remaining) : '0');
    setReturnCondition('operational');
    setUsageNotes('');
    setUsageModalCtx({ req, item, mode });
  };

  const submitUsageOrReturn = async () => {
    if (!userId || !usageModalCtx || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const { req, item, mode } = usageModalCtx;
      if (mode === 'consume') {
        const consumedDelta = Math.max(0, Math.round(Number(consumedQtyText) || 0));
        const damagedDelta = Math.max(0, Math.round(Number(damagedQtyText) || 0));
        const submitRet = Math.max(0, Math.round(Number(returnQtyText) || 0));
        await recordConsumption({
          userId,
          requestId: req._id,
          itemId: item.itemId,
          consumedDelta,
          damagedDelta,
          unusedQuantity: submitRet,
          submitUnusedForReturn: submitRet > 0,
          equipmentConditionAfterUse: returnCondition,
          notes: usageNotes.trim() || undefined,
          idempotencyKey: `usage_${req._id}_${item.itemId}_${Date.now()}`,
        });
      } else {
        const retQty = Math.max(0, Math.round(Number(returnQtyText) || 0));
        await requestReturn({
          userId,
          requestId: req._id,
          itemId: item.itemId,
          returnQuantity: retQty,
          condition: returnCondition,
          notes: usageNotes.trim() || undefined,
        });
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setUsageModalCtx(null);
    } catch (err: any) {
      Alert.alert('Update Error', err?.message || 'Could not update resource usage.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const recommendationsList = useMemo(
    () => [
      ...(recsData?.aiAdvisoryRecommendations ?? []),
      ...(recsData?.deterministicRecommendations ?? []),
    ],
    [recsData?.aiAdvisoryRecommendations, recsData?.deterministicRecommendations]
  );

  return (
    <SpatialGlassCard
      isDark={isDark}
      highlighted
      style={{ marginHorizontal: 16, marginTop: 14 }}>
      <LinearGradient
        colors={
          isDark
            ? ['rgba(34, 211, 238, 0.12)', 'rgba(16, 185, 129, 0.06)', 'rgba(11, 17, 32, 0)']
            : ['rgba(8, 145, 178, 0.09)', 'rgba(16, 185, 129, 0.05)', 'rgba(255, 255, 255, 0)']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: 16, gap: 13 }}>
        {/* Futuristic Cockpit Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1 }}>
            <LinearGradient
              colors={['#0891B2', '#0D9488', '#10B981']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                width: 42,
                height: 42,
                borderRadius: 14,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.28)',
              }}>
              <PackageCheck size={20} color="#FFFFFF" strokeWidth={2.2} />
            </LinearGradient>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Cpu size={10} color={spatial.accentCyan} />
                <Text
                  style={{
                    fontSize: 9.5,
                    fontWeight: '900',
                    color: spatial.accentCyan,
                    letterSpacing: 1.1,
                  }}>
                  LOGISTICS TELEMETRY
                </Text>
              </View>
              <Text style={{ fontSize: 16, fontWeight: '900', color: spatial.textPrimary }}>
                Resource Requirements
              </Text>
            </View>
          </View>

          {readiness && <FuturisticBeaconBadge label={readiness.label} tone={readinessTone} />}
        </View>

        {/* Live Telemetry Summary Panel when Requests Exist */}
        {requests.length > 0 && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              padding: 11,
              borderRadius: 16,
              backgroundColor: spatial.surfaceMuted,
              borderWidth: 1,
              borderColor: spatial.borderHairline,
            }}>
            <RadialTelemetryRing
              percentage={issueTelemetry.fulfillmentPct}
              size={52}
              strokeWidth={5}
              centerValue={`${issueTelemetry.fulfillmentPct}%`}
              centerSublabel="APPR"
              isDark={isDark}
              gradientId={`issueResRing_${String(issueId).slice(-6)}`}
            />
            <View style={{ flex: 1, flexDirection: 'row', gap: 8 }}>
              {[
                { label: 'Dispatches', val: issueTelemetry.activeCount, color: spatial.textPrimary },
                { label: 'Received', val: issueTelemetry.totalRecUnits, color: spatial.accentBright },
                {
                  label: 'Possession',
                  val: issueTelemetry.pendingReturnItems,
                  color: issueTelemetry.pendingReturnItems > 0 ? spatial.warning : spatial.textMuted,
                },
              ].map((stat) => (
                <View
                  key={stat.label}
                  style={{
                    flex: 1,
                    paddingVertical: 6,
                    paddingHorizontal: 8,
                    borderRadius: 11,
                    backgroundColor: isDark ? 'rgba(15, 23, 42, 0.72)' : '#FFFFFF',
                    borderWidth: 1,
                    borderColor: spatial.borderHairline,
                  }}>
                  <Text
                    style={{
                      fontSize: 14.5,
                      fontWeight: '900',
                      color: stat.color,
                      fontVariant: ['tabular-nums'],
                    }}>
                    {stat.val}
                  </Text>
                  <Text style={{ fontSize: 9.5, fontWeight: '700', color: spatial.textMuted }} numberOfLines={1}>
                    {stat.label}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Command Action Buttons */}
        {!isTerminalIssue && (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                setShowBuilderModal(true);
              }}
              activeOpacity={0.85}
              style={{
                flex: 1.35,
                borderRadius: 14,
                overflow: 'hidden',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.22)',
              }}>
              <LinearGradient
                colors={['#0891B2', '#0D9488', '#10B981']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{
                  paddingVertical: 11,
                  paddingHorizontal: 12,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}>
                <Plus size={15} color="#FFFFFF" strokeWidth={2.8} />
                <Text style={{ fontSize: 12.5, fontWeight: '900', color: '#FFFFFF' }}>
                  Request Resources{draftItems.length > 0 ? ` (${draftItems.length})` : ''}
                </Text>
              </LinearGradient>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => void handleGenerateAiSuggestions()}
              disabled={isAiGenerating}
              style={{
                flex: 1,
                paddingVertical: 11,
                paddingHorizontal: 10,
                borderRadius: 14,
                backgroundColor: spatial.accentCyanSoftBg,
                borderWidth: 1,
                borderColor: isDark ? 'rgba(34,211,238,0.36)' : 'rgba(8,145,178,0.28)',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
              }}>
              {isAiGenerating ? (
                <ActivityIndicator size="small" color={spatial.accentCyan} />
              ) : (
                <Sparkles size={14} color={spatial.accentCyan} />
              )}
              <Text style={{ fontSize: 12, fontWeight: '800', color: spatial.accentCyan }}>
                {isAiGenerating ? 'Scanning...' : 'AI Suggest'}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Advisory Category & Gemini Smart Recommendations Carousel */}
        {!isTerminalIssue && recommendationsList.length > 0 && (
          <View style={{ gap: 7 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text
                style={{
                  fontSize: 10.5,
                  fontWeight: '900',
                  color: spatial.textMuted,
                  letterSpacing: 0.7,
                }}>
                SMART RECOMMENDATIONS (ADVISORY · TAP TO ADD)
              </Text>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 9 }}>
              {recommendationsList.slice(0, 8).map((rec: any, i: number) => {
                const visual = getResourceTypeVisual(rec.resourceType, isDark);
                const TypeIcon = visual.Icon;
                const hasStock = (rec.inventoryMatch?.availableQuantity ?? 0) > 0;
                const isAi = rec.source === 'gemini_advisory';
                return (
                  <TouchableOpacity
                    key={`${rec.suggestionKey}_${i}`}
                    activeOpacity={0.86}
                    onPress={() => addRecommendationToDraft(rec)}
                    style={{
                      width: 210,
                      padding: 11.5,
                      borderRadius: 16,
                      backgroundColor: spatial.surfaceMuted,
                      borderWidth: 1,
                      borderColor: isAi
                        ? isDark
                          ? 'rgba(34,211,238,0.42)'
                          : 'rgba(8,145,178,0.32)'
                        : spatial.borderHairline,
                      gap: 7,
                    }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <View
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: 8,
                            backgroundColor: visual.bg,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}>
                          <TypeIcon size={12.5} color={visual.color} />
                        </View>
                        <Text
                          style={{
                            fontSize: 9.5,
                            fontWeight: '900',
                            color: isAi ? spatial.accentCyan : spatial.accentBright,
                            letterSpacing: 0.4,
                          }}>
                          {isAi ? 'AI ADVISORY' : 'CATEGORY FIT'}
                        </Text>
                      </View>
                      <View
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 999,
                          backgroundColor: spatial.accentSoftBg,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <Plus size={12} color={spatial.accentBright} strokeWidth={2.8} />
                      </View>
                    </View>

                    <Text style={{ fontSize: 13, fontWeight: '800', color: spatial.textPrimary }} numberOfLines={1}>
                      {rec.resourceName}
                    </Text>

                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textSecondary }}>
                        {formatQuantityWithUnit(rec.suggestedQuantity, getUnitLabel(rec.unit))}
                      </Text>
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: '800',
                          color: rec.inventoryMatch
                            ? hasStock
                              ? spatial.accentBright
                              : spatial.danger
                            : spatial.accentCyan,
                        }}
                        numberOfLines={1}>
                        {rec.inventoryMatch
                          ? hasStock
                            ? `${rec.inventoryMatch.availableQuantity} avail`
                            : 'Out of stock'
                          : 'Custom'}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* Active & Historical Issue Resource Requests */}
        {requestsData === undefined ? (
          <View style={{ paddingVertical: 16, alignItems: 'center' }}>
            <ActivityIndicator size="small" color={spatial.accentCyan} />
          </View>
        ) : requests.length === 0 ? (
          <View
            style={{
              padding: 14,
              borderRadius: 16,
              backgroundColor: spatial.surfaceMuted,
              borderWidth: 1,
              borderColor: spatial.borderHairline,
              gap: 4,
            }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: spatial.textPrimary }}>
              No Resource Dispatches Linked
            </Text>
            <Text style={{ fontSize: 11.5, color: spatial.textSecondary }}>
              Select recommendations above or launch Request Resources remotely prior to arriving at site.
            </Text>
          </View>
        ) : (
          <View style={{ gap: 11 }}>
            {requests.map((req: any) => {
              const statusTone = getRequestStatusTone(req.status, isDark);
              const canAck =
                ['issued', 'partially_issued'].includes(req.status) ||
                (req.items ?? []).some(
                  (i: any) => (i.issuedQuantity ?? 0) > (i.receivedQuantity ?? 0)
                );
              const canCancel = [
                'draft',
                'pending_approval',
                'approved',
                'partially_approved',
                'awaiting_availability',
              ].includes(req.status);
              const isExpanded = expandedHistoryId === String(req._id);

              return (
                <View
                  key={String(req._id)}
                  style={{
                    borderRadius: 18,
                    backgroundColor: spatial.surfaceMuted,
                    borderWidth: req.urgency === 'urgent' ? 1.4 : 1,
                    borderColor: req.urgency === 'urgent' ? '#EF4444' : spatial.borderHairline,
                    padding: 13.5,
                    gap: 10,
                  }}>
                  {/* Request Top Header */}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                    }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, flexWrap: 'wrap' }}>
                      <View
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 8,
                          backgroundColor: isDark ? 'rgba(15, 23, 42, 0.78)' : '#FFFFFF',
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
                            paddingHorizontal: 6,
                            paddingVertical: 2.5,
                            borderRadius: 999,
                            backgroundColor: spatial.dangerSoftBg,
                          }}>
                          <Flame size={10} color={spatial.danger} />
                          <Text style={{ fontSize: 9.5, fontWeight: '900', color: spatial.danger }}>
                            URGENT
                          </Text>
                        </View>
                      )}
                      <Text style={{ fontSize: 10.5, fontWeight: '700', color: spatial.textMuted }}>
                        Cycle #{req.workCycle}
                      </Text>
                    </View>

                    <FuturisticBeaconBadge
                      label={getResourceRequestStatusLabel(req.status)}
                      tone={statusTone}
                    />
                  </View>

                  {/* Compact Neon Pipeline Stepper */}
                  <ResourceLifecycleStepper request={req} isDark={isDark} compact />

                  {req.collectionLocation && (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        paddingHorizontal: 10,
                        paddingVertical: 6.5,
                        borderRadius: 10,
                        backgroundColor: spatial.accentSoftBg,
                        borderWidth: 1,
                        borderColor: spatial.borderAccent,
                      }}>
                      <MapPin size={12} color={spatial.accentBright} />
                      <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.accentBright }}>
                        Pickup Yard: {req.collectionLocation}
                      </Text>
                    </View>
                  )}

                  {req.clarificationPrompt && !req.clarificationResponse && (
                    <View
                      style={{
                        padding: 10,
                        borderRadius: 12,
                        backgroundColor: spatial.warningSoftBg,
                        borderWidth: 1,
                        borderColor: isDark ? 'rgba(251,191,36,0.34)' : 'rgba(217,119,6,0.26)',
                        gap: 6,
                      }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                        <MessageSquare size={12} color={spatial.warning} />
                        <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.warning }}>
                          Clarification Required
                        </Text>
                      </View>
                      <Text style={{ fontSize: 12, color: spatial.textPrimary }}>
                        {req.clarificationPrompt}
                      </Text>
                      <TouchableOpacity
                        onPress={() => {
                          setClarifyReply('');
                          setClarifyReq(req);
                        }}
                        style={{
                          alignSelf: 'flex-start',
                          paddingHorizontal: 11,
                          paddingVertical: 6,
                          borderRadius: 9,
                          backgroundColor: '#D97706',
                        }}>
                        <Text style={{ fontSize: 11, fontWeight: '900', color: '#FFFFFF' }}>
                          Reply Clarification
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {/* Linked Shortage Escalations Tracker (No GPS Required) */}
                  {Array.isArray(req.escalations) && req.escalations.length > 0 && (
                    <View style={{ gap: 6 }}>
                      {req.escalations.map((esc: any) => {
                        const escTone = getEscalationStatusTone(esc.normalizedStatus ?? esc.status, isDark);
                        return (
                          <View
                            key={String(esc._id)}
                            style={{
                              padding: 10,
                              borderRadius: 12,
                              backgroundColor: escTone.bg,
                              borderWidth: 1,
                              borderColor: escTone.border,
                              gap: 4,
                            }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flex: 1 }}>
                                <AlertTriangle size={12} color={escTone.text} />
                                <Text style={{ fontSize: 11, fontWeight: '900', color: escTone.text }} numberOfLines={1}>
                                  Shortage #{esc.escalationCode} · {esc.addressedQuantity ?? 0}/{esc.shortfallQuantity} addressed
                                </Text>
                              </View>
                              <Text style={{ fontSize: 10, fontWeight: '900', color: escTone.text }}>
                                {(esc.statusLabel ?? getShortageEscalationStatusLabel(esc.status)).toUpperCase()}
                              </Text>
                            </View>
                            {esc.alternativeResourceName && (
                              <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.accentCyan }}>
                                Proposed Alternative: {esc.alternativeResourceName}
                              </Text>
                            )}
                            {esc.resolutionNotes && (
                              <Text style={{ fontSize: 11, color: spatial.textPrimary }}>
                                City Admin Update: {esc.resolutionNotes}
                              </Text>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  )}

                  {/* Line Items Sub-Cards */}
                  {(req.items ?? []).map((item: any) => {
                    const visual = getResourceTypeVisual(item.resourceType, isDark);
                    const TypeIcon = visual.Icon;
                    const q = computeLineItemQuantities(item);
                    const unreturnedPossession = q.returnableInPossessionQuantity;
                    return (
                      <View
                        key={item.itemId}
                        style={{
                          padding: 11,
                          borderRadius: 14,
                          backgroundColor: isDark ? 'rgba(15, 23, 42, 0.72)' : '#FFFFFF',
                          borderWidth: 1,
                          borderColor: spatial.borderHairline,
                          gap: 7,
                        }}>
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 9,
                          }}>
                          <View
                            style={{
                              width: 30,
                              height: 30,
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
                            <Text style={{ fontSize: 13.5, fontWeight: '800', color: spatial.textPrimary }}>
                              {item.resourceName}
                            </Text>
                            <Text style={{ fontSize: 10, fontWeight: '700', color: spatial.textMuted }}>
                              {getResourceSourceTypeLabel(q.sourceType)}
                              {item.externalVendorOrSource ? ` · ${item.externalVendorOrSource}` : ''}
                            </Text>
                          </View>
                          <View
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                              borderRadius: 8,
                              backgroundColor: spatial.accentSoftBg,
                            }}>
                            <Text
                              style={{
                                fontSize: 11.5,
                                fontWeight: '900',
                                color: spatial.accentBright,
                                fontVariant: ['tabular-nums'],
                              }}>
                              Req {formatQuantityWithUnit(item.requestedQuantity, getUnitLabel(item.unit))}
                            </Text>
                          </View>
                        </View>

                        <ResourceFulfilmentProgressBar
                          requested={q.requestedQuantity}
                          approved={q.approvedQuantity}
                          issued={q.issuedQuantity}
                          isDark={isDark}
                        />

                        {/* Explicit Quantity Breakdown Grid */}
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                          {[
                            { label: 'Requested', val: q.requestedQuantity, col: spatial.textPrimary },
                            { label: 'Approved', val: q.approvedQuantity, col: spatial.accentBright },
                            { label: 'Reserved', val: q.reservedQuantity, col: '#8B5CF6' },
                            { label: 'Issued', val: q.issuedQuantity, col: spatial.accentCyan },
                            { label: 'Received', val: q.receivedQuantity, col: spatial.textSecondary },
                            {
                              label: 'Outstanding',
                              val: q.outstandingFulfilmentQuantity,
                              col: q.outstandingFulfilmentQuantity > 0 ? spatial.warning : spatial.textMuted,
                            },
                          ].map((cell) => (
                            <View
                              key={cell.label}
                              style={{
                                minWidth: '30%',
                                flex: 1,
                                paddingVertical: 4.5,
                                paddingHorizontal: 6,
                                borderRadius: 8,
                                backgroundColor: spatial.surfaceMuted,
                                alignItems: 'center',
                              }}>
                              <Text
                                style={{
                                  fontSize: 11.5,
                                  fontWeight: '900',
                                  color: cell.col,
                                  fontVariant: ['tabular-nums'],
                                }}>
                                {cell.val}
                              </Text>
                              <Text style={{ fontSize: 9, fontWeight: '700', color: spatial.textMuted }}>
                                {cell.label}
                              </Text>
                            </View>
                          ))}
                        </View>

                        {((item.consumedQuantity ?? 0) > 0 ||
                          (item.returnedQuantity ?? 0) > 0 ||
                          (item.pendingReturnQuantity ?? 0) > 0) && (
                          <Text style={{ fontSize: 10.5, fontWeight: '700', color: spatial.accentBright }}>
                            {isConsumableResourceType(item.resourceType) ? `Consumed: ${item.consumedQuantity}` : ''}
                            {(item.returnedQuantity ?? 0) > 0 ? ` · Returned: ${item.returnedQuantity}` : ''}
                            {(item.pendingReturnQuantity ?? 0) > 0
                              ? ` · Pending Return: ${item.pendingReturnQuantity}`
                              : ''}
                          </Text>
                        )}

                        {item.decisionReason && (q.remainingUnapprovedQuantity > 0 || q.approvedQuantity < q.requestedQuantity) && (
                          <Text style={{ fontSize: 10.5, color: spatial.warning, fontWeight: '700' }}>
                            Partial Approval Note: {item.decisionReason}
                          </Text>
                        )}

                        {item.checklistItemTitle && (
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 5,
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                              borderRadius: 8,
                              backgroundColor: spatial.accentCyanSoftBg,
                              alignSelf: 'flex-start',
                            }}>
                            <Link2 size={11} color={spatial.accentCyan} />
                            <Text style={{ fontSize: 10.5, fontWeight: '700', color: spatial.accentCyan }}>
                              Checklist Task: {item.checklistItemTitle}
                            </Text>
                          </View>
                        )}

                        {unreturnedPossession > 0 && (
                          <View style={{ flexDirection: 'row', gap: 7, marginTop: 2 }}>
                            {isConsumableResourceType(item.resourceType) && (
                              <TouchableOpacity
                                onPress={() => openUsageModal(req, item, 'consume')}
                                style={{ flex: 1, borderRadius: 10, overflow: 'hidden' }}>
                                <LinearGradient
                                  colors={
                                    hasEligibleActiveVisit
                                      ? ['#0891B2', '#10B981']
                                      : isDark
                                        ? ['#334155', '#1E293B']
                                        : ['#CBD5E1', '#94A3B8']
                                  }
                                  start={{ x: 0, y: 0 }}
                                  end={{ x: 1, y: 0 }}
                                  style={{ paddingVertical: 8, alignItems: 'center' }}>
                                  <Text style={{ fontSize: 11, fontWeight: '900', color: '#FFFFFF' }}>
                                    {hasEligibleActiveVisit ? 'Record Usage' : 'GPS Required · Usage'}
                                  </Text>
                                </LinearGradient>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity
                              onPress={() => openUsageModal(req, item, 'return')}
                              style={{
                                flex: 1,
                                paddingVertical: 8,
                                borderRadius: 10,
                                backgroundColor: spatial.warningSoftBg,
                                borderWidth: 1,
                                borderColor: isDark ? 'rgba(251,191,36,0.3)' : 'rgba(217,119,6,0.22)',
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 4,
                              }}>
                              <RotateCcw size={12} color={spatial.warning} />
                              <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.warning }}>
                                Return ({unreturnedPossession})
                              </Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    );
                  })}

                  {/* Request Action Controls */}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
                    {req.status === 'draft' && (
                      <TouchableOpacity
                        onPress={() => userId && void submitDraft({ userId, requestId: req._id })}
                        style={{ borderRadius: 10, overflow: 'hidden' }}>
                        <LinearGradient
                          colors={['#0D9488', '#10B981']}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
                          <Text style={{ fontSize: 11.5, fontWeight: '900', color: '#FFFFFF' }}>
                            Submit Draft
                          </Text>
                        </LinearGradient>
                      </TouchableOpacity>
                    )}

                    {canAck && (
                      <TouchableOpacity
                        onPress={() => openAcknowledgeModal(req)}
                        style={{ borderRadius: 10, overflow: 'hidden' }}>
                        <LinearGradient
                          colors={['#0284C7', '#0891B2']}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
                          <Text style={{ fontSize: 11.5, fontWeight: '900', color: '#FFFFFF' }}>
                            Acknowledge Receipt
                          </Text>
                        </LinearGradient>
                      </TouchableOpacity>
                    )}

                    {canCancel && (
                      <TouchableOpacity
                        onPress={() => {
                          Alert.alert(
                            'Cancel Resource Request?',
                            'Any unissued stock reservations will be released back to municipal inventory.',
                            [
                              { text: 'Keep Request', style: 'cancel' },
                              {
                                text: 'Cancel Request',
                                style: 'destructive',
                                onPress: () => {
                                  if (userId) {
                                    void cancelRequest({
                                      userId,
                                      requestId: req._id,
                                      reason: 'Cancelled by assigned Field Officer',
                                    });
                                  }
                                },
                              },
                            ]
                          );
                        }}
                        style={{
                          paddingHorizontal: 11,
                          paddingVertical: 8,
                          borderRadius: 10,
                          backgroundColor: spatial.dangerSoftBg,
                        }}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.danger }}>
                          Cancel
                        </Text>
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      onPress={() => setExpandedHistoryId(isExpanded ? null : String(req._id))}
                      style={{
                        paddingHorizontal: 11,
                        paddingVertical: 8,
                        borderRadius: 10,
                        backgroundColor: isDark ? 'rgba(15, 23, 42, 0.72)' : '#FFFFFF',
                        borderWidth: 1,
                        borderColor: spatial.borderHairline,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 4,
                      }}>
                      <History size={12} color={spatial.accentCyan} />
                      <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.textSecondary }}>
                        Timeline ({(req.history ?? []).length})
                      </Text>
                      {isExpanded ? (
                        <ChevronUp size={12} color={spatial.textMuted} />
                      ) : (
                        <ChevronDown size={12} color={spatial.textMuted} />
                      )}
                    </TouchableOpacity>
                  </View>

                  {isExpanded && (
                    <View
                      style={{
                        paddingTop: 8,
                        borderTopWidth: 1,
                        borderTopColor: spatial.borderHairline,
                        gap: 6,
                      }}>
                      {[...(req.history ?? [])].reverse().map((h: any, idx: number) => (
                        <View
                          key={`${h.timestamp}_${idx}`}
                          style={{
                            paddingLeft: 9,
                            borderLeftWidth: 2,
                            borderLeftColor: spatial.accentCyan,
                            gap: 1.5,
                          }}>
                          <Text style={{ fontSize: 11, fontWeight: '800', color: spatial.textPrimary }}>
                            {h.action
                              .replace(/_/g, ' ')
                              .replace(/\b\w/g, (c: string) => c.toUpperCase())}{' '}
                            · {h.actorName}
                          </Text>
                          {h.note && <Text style={{ fontSize: 10.5, color: spatial.textSecondary }}>{h.note}</Text>}
                          <Text style={{ fontSize: 9.5, color: spatial.textMuted }}>
                            {formatResourceTimestamp(h.timestamp)}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </LinearGradient>

      {/* Spatial Multi-Resource Request Builder Modal */}
      <Modal
        visible={showBuilderModal}
        animationType="slide"
        onRequestClose={() => setShowBuilderModal(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: isDark ? '#030712' : '#EEF2F7' }}>
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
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
              <View style={{ gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Cpu size={10} color={spatial.accentCyan} />
                  <Text
                    style={{
                      fontSize: 9.5,
                      fontWeight: '900',
                      color: spatial.accentCyan,
                      letterSpacing: 1,
                    }}>
                    DISPATCH BUILDER
                  </Text>
                </View>
                <Text style={{ fontSize: 17, fontWeight: '900', color: spatial.textPrimary }}>
                  Build Resource Request
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {draftItems.length > 0 && (
                  <View
                    style={{
                      paddingHorizontal: 9,
                      paddingVertical: 4.5,
                      borderRadius: 999,
                      backgroundColor: spatial.accentSoftBg,
                      borderWidth: 1,
                      borderColor: spatial.borderAccent,
                    }}>
                    <Text style={{ fontSize: 11, fontWeight: '900', color: spatial.accentBright }}>
                      {draftItems.length} selected
                    </Text>
                  </View>
                )}
                <TouchableOpacity
                  onPress={() => setShowBuilderModal(false)}
                  style={{
                    padding: 8,
                    borderRadius: 11,
                    backgroundColor: spatial.surfaceMuted,
                    borderWidth: 1,
                    borderColor: spatial.borderHairline,
                  }}>
                  <X size={19} color={spatial.textPrimary} />
                </TouchableOpacity>
              </View>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{
                padding: 16,
                gap: 14,
                paddingBottom: Math.max(42, insets.bottom + 24),
              }}>
              {/* Search Available City Inventory */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 13,
                  borderRadius: 14,
                  backgroundColor: spatial.surfaceOpaque,
                  borderWidth: 1,
                  borderColor: spatial.borderHairline,
                }}>
                <Search size={16} color={spatial.accentCyan} />
                <TextInput
                  value={inventorySearch}
                  onChangeText={setInventorySearch}
                  placeholder="Search municipal materials, tools, manpower, vehicles..."
                  placeholderTextColor={spatial.textMuted}
                  style={{ flex: 1, paddingVertical: 10.5, color: spatial.textPrimary, fontSize: 13 }}
                />
                {inventorySearch.length > 0 && (
                  <TouchableOpacity onPress={() => setInventorySearch('')}>
                    <X size={15} color={spatial.textMuted} />
                  </TouchableOpacity>
                )}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 7 }}>
                {(
                  [
                    { key: 'all', label: 'All' },
                    { key: 'consumable_material', label: 'Materials' },
                    { key: 'reusable_equipment', label: 'Equipment' },
                    { key: 'manpower', label: 'Manpower' },
                    { key: 'vehicle', label: 'Vehicles' },
                  ] as const
                ).map((t) => {
                  const active = inventoryTypeFilter === t.key;
                  return (
                    <TouchableOpacity
                      key={t.key}
                      onPress={() => setInventoryTypeFilter(t.key)}
                      style={{ borderRadius: 999, overflow: 'hidden' }}>
                      {active ? (
                        <LinearGradient
                          colors={['#0891B2', '#10B981']}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={{ paddingHorizontal: 13, paddingVertical: 7.5 }}>
                          <Text style={{ fontSize: 11.5, fontWeight: '900', color: '#FFFFFF' }}>
                            {t.label}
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
                            {t.label}
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {/* Catalogue Search Results */}
              <View style={{ gap: 8 }}>
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '900',
                    color: spatial.textMuted,
                    letterSpacing: 0.7,
                  }}>
                  CITY INVENTORY CATALOGUE ({availableInventory?.length ?? 0})
                </Text>
                {(availableInventory ?? []).length === 0 ? (
                  <View
                    style={{
                      padding: 13,
                      borderRadius: 14,
                      backgroundColor: spatial.surfaceMuted,
                      borderWidth: 1,
                      borderColor: spatial.borderHairline,
                      gap: 3,
                    }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '800', color: spatial.textPrimary }}>
                      No matching stocked inventory items
                    </Text>
                    <Text style={{ fontSize: 11.5, color: spatial.textMuted }}>
                      Add a custom / unlisted resource below to submit it for Unit Officer review.
                    </Text>
                  </View>
                ) : (
                  (availableInventory ?? []).slice(0, 8).map((inv: any) => {
                  const visual = getResourceTypeVisual(inv.resourceType, isDark);
                  const TypeIcon = visual.Icon;
                  return (
                    <SpatialGlassCard
                      key={String(inv._id)}
                      isDark={isDark}
                      innerStyle={{ padding: 12, gap: 8 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <View
                          style={{
                            width: 36,
                            height: 36,
                            borderRadius: 11,
                            backgroundColor: visual.bg,
                            borderWidth: 1,
                            borderColor: visual.border,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}>
                          <TypeIcon size={17} color={visual.color} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 13.5, fontWeight: '800', color: spatial.textPrimary }}>
                            {inv.resourceName} ({inv.resourceCode})
                          </Text>
                          <Text style={{ fontSize: 11, color: spatial.textMuted }}>
                            {inv.availableQuantity} {getUnitLabel(inv.unit)} avail · {inv.storageLocation}
                          </Text>
                        </View>
                        <TouchableOpacity
                          onPress={() => addInventoryItemToDraft(inv, 1)}
                          style={{ borderRadius: 10, overflow: 'hidden' }}>
                          <LinearGradient
                            colors={['#0891B2', '#10B981']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                            style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
                            <Text style={{ fontSize: 11.5, fontWeight: '900', color: '#FFFFFF' }}>
                              + Add
                            </Text>
                          </LinearGradient>
                        </TouchableOpacity>
                      </View>
                      <StockHealthBar
                        available={inv.availableQuantity ?? 0}
                        total={inv.totalStock ?? 0}
                        minThreshold={inv.minStockThreshold ?? 1}
                        availabilityStatus={inv.availabilityStatus}
                        isDark={isDark}
                      />
                    </SpatialGlassCard>
                  );
                })
                )}
              </View>

              {/* Custom Resource Drawer */}
              <TouchableOpacity
                onPress={() => setShowCustomForm((p) => !p)}
                style={{
                  padding: 12.5,
                  borderRadius: 14,
                  backgroundColor: spatial.accentCyanSoftBg,
                  borderWidth: 1,
                  borderColor: isDark ? 'rgba(34,211,238,0.34)' : 'rgba(8,145,178,0.24)',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}>
                <Text style={{ fontSize: 12.5, fontWeight: '900', color: spatial.accentCyan }}>
                  + Request Custom Item Not Listed in Inventory
                </Text>
                {showCustomForm ? (
                  <ChevronUp size={15} color={spatial.accentCyan} />
                ) : (
                  <ChevronDown size={15} color={spatial.accentCyan} />
                )}
              </TouchableOpacity>

              {showCustomForm && (
                <SpatialGlassCard isDark={isDark} highlighted innerStyle={{ padding: 13, gap: 10 }}>
                  <TextInput
                    value={customName}
                    onChangeText={setCustomName}
                    placeholder="Custom resource description (e.g. Heavy Duty Submersible Pump)"
                    placeholderTextColor={spatial.textMuted}
                    style={{
                      padding: 10.5,
                      borderRadius: 11,
                      backgroundColor: spatial.surfaceMuted,
                      color: spatial.textPrimary,
                      fontSize: 13,
                    }}
                  />
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {RESOURCE_TYPE_VALUES.map((t) => (
                      <TouchableOpacity
                        key={t}
                        onPress={() => setCustomType(t)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5.5,
                          borderRadius: 9,
                          backgroundColor: customType === t ? '#0891B2' : spatial.surfaceMuted,
                        }}>
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '800',
                            color: customType === t ? '#FFFFFF' : spatial.textSecondary,
                          }}>
                          {getResourceTypeLabel(t)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <TextInput
                      value={customQty}
                      onChangeText={setCustomQty}
                      keyboardType="number-pad"
                      placeholder="Qty"
                      placeholderTextColor={spatial.textMuted}
                      style={{
                        width: 72,
                        padding: 9.5,
                        borderRadius: 10,
                        backgroundColor: spatial.surfaceMuted,
                        color: spatial.textPrimary,
                        fontWeight: '900',
                        textAlign: 'center',
                      }}
                    />
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 5 }}>
                      {RESOURCE_UNIT_VALUES.slice(0, 8).map((u) => (
                        <TouchableOpacity
                          key={u}
                          onPress={() => setCustomUnit(u)}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 6.5,
                            borderRadius: 9,
                            backgroundColor: customUnit === u ? '#0D9488' : spatial.surfaceMuted,
                          }}>
                          <Text
                            style={{
                              fontSize: 11,
                              fontWeight: '800',
                              color: customUnit === u ? '#FFFFFF' : spatial.textSecondary,
                            }}>
                            {u}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                  <TouchableOpacity
                    onPress={handleAddCustomItem}
                    style={{ borderRadius: 11, overflow: 'hidden' }}>
                    <LinearGradient
                      colors={['#0284C7', '#0891B2']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={{ paddingVertical: 10, alignItems: 'center' }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '900', color: '#FFFFFF' }}>
                        Add Custom Item
                      </Text>
                    </LinearGradient>
                  </TouchableOpacity>
                </SpatialGlassCard>
              )}

              {/* Selected Request Line Items Basket */}
              {draftItems.length > 0 && (
                <View style={{ gap: 9 }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '900',
                      color: spatial.accentBright,
                      letterSpacing: 0.7,
                    }}>
                    SELECTED RESOURCES ({draftItems.length})
                  </Text>
                  {draftItems.map((item) => {
                    const visual = getResourceTypeVisual(item.resourceType, isDark);
                    const TypeIcon = visual.Icon;
                    return (
                      <SpatialGlassCard
                        key={item.key}
                        isDark={isDark}
                        highlighted
                        innerStyle={{ padding: 13, gap: 9 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 }}>
                            <View
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 10,
                                backgroundColor: visual.bg,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}>
                              <TypeIcon size={15} color={visual.color} />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={{ fontSize: 13.5, fontWeight: '800', color: spatial.textPrimary }}>
                                {item.resourceName}
                                {item.isCustomRequest ? ' (Custom)' : ''}
                              </Text>
                              <Text style={{ fontSize: 11, color: spatial.textMuted }}>
                                {getResourceTypeLabel(item.resourceType)} ·{' '}
                                {formatQuantityWithUnit(item.requestedQuantity, getUnitLabel(item.unit))}
                              </Text>
                            </View>
                          </View>
                          <TouchableOpacity
                            onPress={() =>
                              setDraftItems((prev) => prev.filter((p) => p.key !== item.key))
                            }
                            style={{
                              padding: 6,
                              borderRadius: 8,
                              backgroundColor: spatial.dangerSoftBg,
                            }}>
                            <Trash2 size={15} color={spatial.danger} />
                          </TouchableOpacity>
                        </View>

                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Text style={{ fontSize: 11.5, fontWeight: '700', color: spatial.textSecondary }}>
                            Quantity Requested:
                          </Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <TouchableOpacity
                              onPress={() =>
                                setDraftItems((prev) =>
                                  prev.map((p) =>
                                    p.key === item.key
                                      ? { ...p, requestedQuantity: Math.max(1, p.requestedQuantity - 1) }
                                      : p
                                  )
                                )
                              }
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 9,
                                backgroundColor: spatial.surfaceMuted,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}>
                              <Minus size={14} color={spatial.textPrimary} />
                            </TouchableOpacity>
                            <Text
                              style={{
                                fontSize: 15,
                                fontWeight: '900',
                                color: spatial.textPrimary,
                                fontVariant: ['tabular-nums'],
                              }}>
                              {item.requestedQuantity}
                            </Text>
                            <TouchableOpacity
                              onPress={() =>
                                setDraftItems((prev) =>
                                  prev.map((p) =>
                                    p.key === item.key
                                      ? { ...p, requestedQuantity: p.requestedQuantity + 1 }
                                      : p
                                  )
                                )
                              }
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 9,
                                backgroundColor: spatial.surfaceMuted,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}>
                              <Plus size={14} color={spatial.textPrimary} />
                            </TouchableOpacity>
                          </View>
                        </View>

                        {checklistItems.length > 0 && (
                          <View style={{ gap: 6, paddingTop: 2 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                              <Link2 size={11.5} color={spatial.accentCyan} />
                              <Text style={{ fontSize: 10.5, fontWeight: '800', color: spatial.textSecondary }}>
                                Link to Checklist Task (optional):
                              </Text>
                            </View>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                              {checklistItems.slice(0, 5).map((cl) => {
                                const linked = item.checklistItemId === cl.itemId;
                                return (
                                  <TouchableOpacity
                                    key={cl.itemId}
                                    onPress={() =>
                                      setDraftItems((prev) =>
                                        prev.map((p) =>
                                          p.key === item.key
                                            ? {
                                                ...p,
                                                checklistItemId: linked ? undefined : cl.itemId,
                                                checklistItemTitle: linked ? undefined : cl.title,
                                              }
                                            : p
                                        )
                                      )
                                    }
                                    style={{
                                      maxWidth: 220,
                                      paddingHorizontal: 10,
                                      paddingVertical: 6,
                                      borderRadius: 10,
                                      backgroundColor: linked ? '#0891B2' : spatial.surfaceMuted,
                                      borderWidth: 1,
                                      borderColor: linked ? '#0891B2' : spatial.borderHairline,
                                    }}>
                                    <Text
                                      style={{
                                        fontSize: 11,
                                        fontWeight: '800',
                                        color: linked ? '#FFFFFF' : spatial.textSecondary,
                                      }}
                                      numberOfLines={1}
                                      ellipsizeMode="tail">
                                      {linked ? '✓ ' : ''}
                                      {cl.title}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </ScrollView>
                          </View>
                        )}
                      </SpatialGlassCard>
                    );
                  })}
                </View>
              )}

              {/* Operational Justification & Priority Controls */}
              <SpatialGlassCard isDark={isDark} innerStyle={{ padding: 15, gap: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: spatial.textPrimary }}>
                    Operational Justification *
                  </Text>
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '800',
                      color:
                        justification.trim().length >= 5
                          ? spatial.accentBright
                          : spatial.textMuted,
                    }}>
                    {justification.trim().length >= 5
                      ? 'Ready ✓'
                      : `${justification.trim().length}/5+ chars`}
                  </Text>
                </View>
                <TextInput
                  value={justification}
                  onChangeText={(val) => {
                    setJustification(val);
                    if (builderValidationError) setBuilderValidationError(null);
                  }}
                  placeholder="Describe why these materials/equipment are needed on site..."
                  placeholderTextColor={spatial.textMuted}
                  multiline
                  style={{
                    minHeight: 74,
                    padding: 12,
                    borderRadius: 12,
                    backgroundColor: spatial.surfaceMuted,
                    borderWidth: 1,
                    borderColor: builderValidationError ? spatial.danger : spatial.borderHairline,
                    color: spatial.textPrimary,
                    textAlignVertical: 'top',
                  }}
                />

                <View style={{ gap: 7 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Clock size={12.5} color={spatial.accentCyan} />
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: spatial.textSecondary }}>
                      Delivery Window &amp; Priority
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                    {['2', '4', '8', '24'].map((preset) => (
                      <TouchableOpacity
                        key={preset}
                        onPress={() => setRequiredHoursFromNow(preset)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 8,
                          borderRadius: 10,
                          backgroundColor:
                            requiredHoursFromNow === preset
                              ? '#0891B2'
                              : spatial.surfaceMuted,
                        }}>
                        <Text
                          style={{
                            fontSize: 11.5,
                            fontWeight: '800',
                            color:
                              requiredHoursFromNow === preset
                                ? '#FFFFFF'
                                : spatial.textSecondary,
                          }}>
                          {preset}h
                        </Text>
                      </TouchableOpacity>
                    ))}
                    <TextInput
                      value={requiredHoursFromNow}
                      onChangeText={setRequiredHoursFromNow}
                      keyboardType="number-pad"
                      style={{
                        width: 48,
                        paddingVertical: 7,
                        borderRadius: 10,
                        backgroundColor: spatial.surfaceMuted,
                        color: spatial.textPrimary,
                        textAlign: 'center',
                        fontWeight: '900',
                      }}
                    />
                    <TouchableOpacity
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setIsUrgent((u) => !u);
                      }}
                      style={{
                        flex: 1,
                        flexDirection: 'row',
                        justifyContent: 'center',
                        alignItems: 'center',
                        gap: 5,
                        paddingVertical: 9,
                        borderRadius: 11,
                        backgroundColor: isUrgent ? '#DC2626' : spatial.surfaceMuted,
                        borderWidth: 1,
                        borderColor: isUrgent ? '#DC2626' : spatial.borderHairline,
                      }}>
                      <Flame size={13} color={isUrgent ? '#FFFFFF' : '#EF4444'} />
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '800',
                          color: isUrgent ? '#FFFFFF' : spatial.textPrimary,
                        }}>
                        {isUrgent ? 'Urgent' : 'Normal'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {isUrgent && (
                  <TextInput
                    value={urgencyJustification}
                    onChangeText={(val) => {
                      setUrgencyJustification(val);
                      if (builderValidationError) setBuilderValidationError(null);
                    }}
                    placeholder="Mandatory urgency reason (e.g. exposed live cable / SLA critical)..."
                    placeholderTextColor={spatial.textMuted}
                    style={{
                      padding: 11,
                      borderRadius: 12,
                      backgroundColor: spatial.dangerSoftBg,
                      borderWidth: 1,
                      borderColor: isDark ? 'rgba(248,113,113,0.4)' : '#FCA5A5',
                      color: spatial.textPrimary,
                    }}
                  />
                )}
              </SpatialGlassCard>

              {builderValidationError && (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    padding: 11,
                    borderRadius: 12,
                    backgroundColor: spatial.dangerSoftBg,
                    borderWidth: 1,
                    borderColor: isDark ? 'rgba(248,113,113,0.4)' : '#FECACA',
                  }}>
                  <AlertTriangle size={15} color={spatial.danger} />
                  <Text style={{ flex: 1, fontSize: 12, fontWeight: '700', color: spatial.danger }}>
                    {builderValidationError}
                  </Text>
                </View>
              )}

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  disabled={isSubmitting}
                  onPress={() => void handleSubmitRequest(true)}
                  style={{
                    flex: 1,
                    paddingVertical: 13.5,
                    borderRadius: 13,
                    backgroundColor: spatial.surfaceOpaque,
                    borderWidth: 1,
                    borderColor: spatial.borderHairline,
                    alignItems: 'center',
                  }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: spatial.textPrimary }}>
                    Save Draft
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={isSubmitting}
                  onPress={() => void handleSubmitRequest(false)}
                  style={{ flex: 1.5, borderRadius: 13, overflow: 'hidden' }}>
                  <LinearGradient
                    colors={['#0891B2', '#0D9488', '#10B981']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={{ paddingVertical: 13.5, alignItems: 'center' }}>
                    <Text style={{ fontSize: 13, fontWeight: '900', color: '#FFFFFF' }}>
                      {isSubmitting ? 'Submitting...' : 'Submit Request'}
                    </Text>
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* Spatial Receipt Acknowledgement Bottom Sheet */}
      <Modal
        visible={Boolean(ackModalReq)}
        transparent
        animationType="slide"
        onRequestClose={() => setAckModalReq(null)}>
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
              maxHeight: '85%',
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
                  Acknowledge Receipt (#{ackModalReq?.requestCode})
                </Text>
              </View>
              <TouchableOpacity onPress={() => setAckModalReq(null)}>
                <X size={20} color={spatial.textPrimary} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ gap: 10 }}>
              {(ackModalReq?.items ?? [])
                .filter((i: any) => (i.issuedQuantity ?? 0) > 0)
                .map((item: any) => (
                  <View
                    key={item.itemId}
                    style={{
                      padding: 12,
                      borderRadius: 14,
                      backgroundColor: spatial.surfaceMuted,
                      borderWidth: 1,
                      borderColor: spatial.borderHairline,
                      gap: 7,
                    }}>
                    <Text style={{ fontSize: 13.5, fontWeight: '800', color: spatial.textPrimary }}>
                      {item.resourceName} (Issued: {item.issuedQuantity} {getUnitLabel(item.unit)})
                    </Text>
                    <TextInput
                      value={ackQuantities[item.itemId] ?? ''}
                      onChangeText={(val) =>
                        setAckQuantities((prev) => ({ ...prev, [item.itemId]: val }))
                      }
                      keyboardType="number-pad"
                      placeholder="Received quantity"
                      placeholderTextColor={spatial.textMuted}
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        backgroundColor: spatial.surfaceOpaque,
                        color: spatial.textPrimary,
                        fontWeight: '900',
                      }}
                    />
                    <TextInput
                      value={ackDiscrepancies[item.itemId] ?? ''}
                      onChangeText={(val) =>
                        setAckDiscrepancies((prev) => ({ ...prev, [item.itemId]: val }))
                      }
                      placeholder="Discrepancy note (required if short received)..."
                      placeholderTextColor={spatial.textMuted}
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        backgroundColor: spatial.surfaceOpaque,
                        color: spatial.textPrimary,
                        fontSize: 12,
                      }}
                    />
                  </View>
                ))}
              <TextInput
                value={ackNotes}
                onChangeText={setAckNotes}
                placeholder="Collection remarks (optional)..."
                placeholderTextColor={spatial.textMuted}
                style={{
                  padding: 11,
                  borderRadius: 12,
                  backgroundColor: spatial.surfaceMuted,
                  color: spatial.textPrimary,
                }}
              />
            </ScrollView>
            <TouchableOpacity
              disabled={isSubmitting}
              onPress={() => void submitAcknowledgement()}
              style={{ borderRadius: 14, overflow: 'hidden' }}>
              <LinearGradient
                colors={['#0284C7', '#0891B2', '#10B981']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ paddingVertical: 13.5, alignItems: 'center' }}>
                <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#FFFFFF' }}>
                  {isSubmitting ? 'Confirming...' : 'Confirm Actual Receipt'}
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Spatial Usage / Return Bottom Sheet */}
      <Modal
        visible={Boolean(usageModalCtx)}
        transparent
        animationType="slide"
        onRequestClose={() => setUsageModalCtx(null)}>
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
                {usageModalCtx?.mode === 'consume' ? (
                  <AlertTriangle size={18} color={spatial.accentCyan} />
                ) : (
                  <RotateCcw size={18} color={spatial.warning} />
                )}
                <Text style={{ fontSize: 16, fontWeight: '900', color: spatial.textPrimary }}>
                  {usageModalCtx?.mode === 'consume'
                    ? 'Record On-Site Usage'
                    : 'Submit Resource Return'}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setUsageModalCtx(null)}>
                <X size={20} color={spatial.textPrimary} />
              </TouchableOpacity>
            </View>
            <Text style={{ fontSize: 13, fontWeight: '800', color: spatial.accentCyan }}>
              {usageModalCtx?.item.resourceName}
            </Text>

            {usageModalCtx?.mode === 'consume' && (
              <>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textMuted }}>
                      Consumed Qty
                    </Text>
                    <TextInput
                      value={consumedQtyText}
                      onChangeText={setConsumedQtyText}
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
                      value={damagedQtyText}
                      onChangeText={setDamagedQtyText}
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
                <View style={{ gap: 4 }}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textMuted }}>
                    Unused Qty for Return (optional)
                  </Text>
                  <TextInput
                    value={returnQtyText}
                    onChangeText={setReturnQtyText}
                    keyboardType="number-pad"
                    style={{
                      padding: 10,
                      borderRadius: 11,
                      backgroundColor: spatial.surfaceMuted,
                      color: spatial.textPrimary,
                      fontWeight: '900',
                    }}
                  />
                </View>
              </>
            )}

            {usageModalCtx?.mode === 'return' && (
              <>
                <View style={{ gap: 4 }}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.textMuted }}>
                    Quantity to Return
                  </Text>
                  <TextInput
                    value={returnQtyText}
                    onChangeText={setReturnQtyText}
                    keyboardType="number-pad"
                    style={{
                      padding: 10,
                      borderRadius: 11,
                      backgroundColor: spatial.surfaceMuted,
                      color: spatial.textPrimary,
                      fontWeight: '900',
                    }}
                  />
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  {RESOURCE_CONDITION_VALUES.filter((c) => c !== 'retired').map((c) => (
                    <TouchableOpacity
                      key={c}
                      onPress={() => setReturnCondition(c)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 9,
                        backgroundColor: returnCondition === c ? '#0891B2' : spatial.surfaceMuted,
                      }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '800',
                          color: returnCondition === c ? '#FFFFFF' : spatial.textSecondary,
                        }}>
                        {getResourceConditionLabel(c)}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </>
            )}

            <TextInput
              value={usageNotes}
              onChangeText={setUsageNotes}
              placeholder="Operational or condition notes..."
              placeholderTextColor={spatial.textMuted}
              style={{
                padding: 11,
                borderRadius: 12,
                backgroundColor: spatial.surfaceMuted,
                color: spatial.textPrimary,
              }}
            />

            <TouchableOpacity
              disabled={isSubmitting}
              onPress={() => void submitUsageOrReturn()}
              style={{ borderRadius: 14, overflow: 'hidden' }}>
              <LinearGradient
                colors={['#0891B2', '#10B981']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ paddingVertical: 13.5, alignItems: 'center' }}>
                <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#FFFFFF' }}>
                  {isSubmitting ? 'Saving...' : 'Confirm Update'}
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
              Clarification Reply (#{clarifyReq?.requestCode})
            </Text>
            <Text style={{ fontSize: 12.5, color: spatial.textSecondary }}>
              {clarifyReq?.clarificationPrompt}
            </Text>
            <TextInput
              value={clarifyReply}
              onChangeText={setClarifyReply}
              placeholder="Write your clarification..."
              placeholderTextColor={spatial.textMuted}
              multiline
              style={{
                minHeight: 78,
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
                onPress={() => {
                  if (!userId || !clarifyReq) return;
                  void answerClarification({
                    userId,
                    requestId: clarifyReq._id,
                    response: clarifyReply,
                  }).then(() => {
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                    setClarifyReq(null);
                  });
                }}
                style={{ flex: 1, borderRadius: 12, overflow: 'hidden' }}>
                <LinearGradient
                  colors={['#0891B2', '#7C3AED']}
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
    </SpatialGlassCard>
  );
}
