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
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import {
  Box,
  ChevronDown,
  ChevronUp,
  Clock,
  MapPin,
  PackageCheck,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Truck,
  Users,
  Wrench,
  X,
} from 'lucide-react-native';
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import {
  getResourceConditionLabel,
  getResourceRequestStatusLabel,
  getResourceTypeLabel,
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

  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const borderCol = isDark ? '#1E293B' : '#E2E8F0';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  const isTerminalIssue = ['resolved', 'closed', 'rejected', 'withdrawn'].includes(
    String(issueStatus || '').toLowerCase()
  );

  const requests = requestsData?.requests ?? EMPTY_LIST;
  const readiness = requestsData?.readiness;

  const readinessTone = useMemo(() => {
    const st = readiness?.status;
    if (st === 'equipment_unavailable' || st === 'awaiting_materials') {
      return {
        bg: isDark ? 'rgba(239,68,68,0.18)' : '#FEF2F2',
        text: isDark ? '#FCA5A5' : '#DC2626',
      };
    }
    if (st === 'awaiting_approval' || st === 'partially_available' || st === 'manpower_requested') {
      return {
        bg: isDark ? 'rgba(245,158,11,0.18)' : '#FEF3C7',
        text: isDark ? '#FCD34D' : '#B45309',
      };
    }
    if (st === 'awaiting_collection') {
      return {
        bg: isDark ? 'rgba(14,165,233,0.18)' : '#E0F2FE',
        text: isDark ? '#7DD3FC' : '#0284C7',
      };
    }
    if (st === 'resources_ready') {
      return {
        bg: isDark ? 'rgba(16,185,129,0.18)' : '#ECFDF5',
        text: isDark ? '#6EE7B7' : '#047857',
      };
    }
    return {
      bg: subSurface,
      text: textMuted,
    };
  }, [readiness?.status, isDark, subSurface, textMuted]);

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

    // Add as editable custom/advisory entry pending UO review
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
      Alert.alert('No Resources Selected', 'Select at least one municipal or custom resource.');
      return;
    }
    if (justification.trim().length < 5) {
      Alert.alert('Justification Required', 'Provide an operational reason (at least 5 characters).');
      return;
    }
    if (isUrgent && urgencyJustification.trim().length < 5) {
      Alert.alert('Urgency Justification', 'Explain why this resource request is urgent.');
      return;
    }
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
      setShowBuilderModal(false);
    } catch (err: any) {
      Alert.alert('Request Error', err?.message || 'Could not submit resource request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const openAcknowledgeModal = (req: any) => {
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
          receivedQuantity: Math.max(0, Math.round(Number(ackQuantities[i.itemId] ?? i.issuedQuantity))),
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

    const remaining = Math.max(
      0,
      (item.receivedQuantity ?? 0) -
        (item.consumedQuantity ?? 0) -
        (item.damagedQuantity ?? 0) -
        (item.returnedQuantity ?? 0) -
        (item.pendingReturnQuantity ?? 0)
    );
    setConsumedQtyText(mode === 'consume' && isConsumableResourceType(item.resourceType) ? String(remaining) : '0');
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

  const renderTypeIcon = (type: string, color: string) => {
    if (type === 'vehicle') return <Truck size={14} color={color} />;
    if (type === 'manpower') return <Users size={14} color={color} />;
    if (type === 'reusable_equipment') return <Wrench size={14} color={color} />;
    return <Box size={14} color={color} />;
  };

  return (
    <View
      style={{
        marginHorizontal: 16,
        marginTop: 14,
        borderRadius: 22,
        backgroundColor: cardBg,
        borderWidth: 1,
        borderColor: borderCol,
        padding: 15,
        gap: 12,
      }}>
      {/* Section Header + Readiness Status Badge */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 }}>
          <LinearGradient
            colors={['#0D9488', '#0284C7']}
            style={{
              width: 34,
              height: 34,
              borderRadius: 11,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <PackageCheck size={17} color="#FFFFFF" />
          </LinearGradient>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: textPrimary }}>
              Resource Requirements
            </Text>
            <Text style={{ fontSize: 11, color: textMuted }}>
              Materials, equipment, vehicles &amp; manpower
            </Text>
          </View>
        </View>

        {readiness && (
          <View
            style={{
              paddingHorizontal: 9,
              paddingVertical: 4,
              borderRadius: 999,
              backgroundColor: readinessTone.bg,
            }}>
            <Text style={{ fontSize: 10, fontWeight: '800', color: readinessTone.text }}>
              {readiness.label}
            </Text>
          </View>
        )}
      </View>

      {/* Primary Action Row */}
      {!isTerminalIssue && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TouchableOpacity
            onPress={() => setShowBuilderModal(true)}
            activeOpacity={0.85}
            style={{ flex: 1.2, borderRadius: 12, overflow: 'hidden' }}>
            <LinearGradient
              colors={['#0D9488', '#059669']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{
                paddingVertical: 10,
                paddingHorizontal: 12,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}>
              <Plus size={15} color="#FFFFFF" strokeWidth={2.5} />
              <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>
                Request Resources{draftItems.length > 0 ? ` (${draftItems.length})` : ''}
              </Text>
            </LinearGradient>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => void handleGenerateAiSuggestions()}
            disabled={isAiGenerating}
            style={{
              flex: 1,
              paddingVertical: 10,
              paddingHorizontal: 10,
              borderRadius: 12,
              backgroundColor: subSurface,
              borderWidth: 1,
              borderColor: borderCol,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
            }}>
            {isAiGenerating ? (
              <ActivityIndicator size="small" color="#0284C7" />
            ) : (
              <Sparkles size={14} color="#0284C7" />
            )}
            <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0284C7' }}>
              {isAiGenerating ? 'Suggesting...' : 'AI Suggest'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Advisory Category & Gemini Recommendations Strip */}
      {!isTerminalIssue &&
        ((recsData?.deterministicRecommendations?.length ?? 0) > 0 ||
          (recsData?.aiAdvisoryRecommendations?.length ?? 0) > 0) && (
          <View style={{ gap: 6 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}>
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: textMuted }}>
                Recommended for Issue (Advisory — Editable)
              </Text>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8 }}>
              {[
                ...(recsData?.aiAdvisoryRecommendations ?? []),
                ...(recsData?.deterministicRecommendations ?? []),
              ]
                .slice(0, 8)
                .map((rec: any, i: number) => {
                  const hasStock = (rec.inventoryMatch?.availableQuantity ?? 0) > 0;
                  return (
                    <TouchableOpacity
                      key={`${rec.suggestionKey}_${i}`}
                      onPress={() => addRecommendationToDraft(rec)}
                      style={{
                        width: 195,
                        padding: 10,
                        borderRadius: 14,
                        backgroundColor: subSurface,
                        borderWidth: 1,
                        borderColor:
                          rec.source === 'gemini_advisory'
                            ? isDark
                              ? 'rgba(56,189,248,0.35)'
                              : '#BAE6FD'
                            : borderCol,
                        gap: 4,
                      }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 4,
                        }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          {renderTypeIcon(rec.resourceType, '#0D9488')}
                          <Text style={{ fontSize: 9.5, fontWeight: '800', color: '#0D9488' }}>
                            {rec.source === 'gemini_advisory' ? 'AI Advisory' : 'Category Fit'}
                          </Text>
                        </View>
                        <Plus size={13} color="#0284C7" />
                      </View>
                      <Text
                        style={{ fontSize: 12.5, fontWeight: '700', color: textPrimary }}
                        numberOfLines={1}>
                        {rec.resourceName}
                      </Text>
                      <Text style={{ fontSize: 10.5, color: textMuted }} numberOfLines={1}>
                        Suggest {rec.suggestedQuantity} {getUnitLabel(rec.unit)} ·{' '}
                        {rec.inventoryMatch
                          ? hasStock
                            ? `${rec.inventoryMatch.availableQuantity} in stock`
                            : 'Out of stock'
                          : 'Custom check'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>
          </View>
        )}

      {/* Existing Resource Requests */}
      {requestsData === undefined ? (
        <View style={{ paddingVertical: 14, alignItems: 'center' }}>
          <ActivityIndicator size="small" color="#0D9488" />
        </View>
      ) : requests.length === 0 ? (
        <View
          style={{
            padding: 13,
            borderRadius: 14,
            backgroundColor: subSurface,
            gap: 4,
          }}>
          <Text style={{ fontSize: 12.5, fontWeight: '700', color: textPrimary }}>
            No resource requests created for this issue yet
          </Text>
          <Text style={{ fontSize: 11.5, color: textMuted }}>
            You can request materials, tools, vehicles, or extra manpower remotely before visiting
            the site.
          </Text>
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {requests.map((req: any) => {
            const canAck =
              ['issued', 'partially_issued'].includes(req.status) ||
              (req.items ?? []).some(
                (i: any) => (i.issuedQuantity ?? 0) > (i.receivedQuantity ?? 0)
              );
            const canCancel = ['draft', 'pending_approval', 'approved', 'partially_approved', 'awaiting_availability'].includes(
              req.status
            );
            const isExpanded = expandedHistoryId === String(req._id);

            return (
              <View
                key={String(req._id)}
                style={{
                  borderRadius: 16,
                  backgroundColor: subSurface,
                  borderWidth: 1,
                  borderColor: req.urgency === 'urgent' ? '#F59E0B' : borderCol,
                  padding: 12,
                  gap: 9,
                }}>
                {/* Request Top Header */}
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '900', color: textPrimary }}>
                      #{req.requestCode}
                    </Text>
                    {req.urgency === 'urgent' && (
                      <View
                        style={{
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          borderRadius: 999,
                          backgroundColor: isDark ? 'rgba(239,68,68,0.22)' : '#FEE2E2',
                        }}>
                        <Text style={{ fontSize: 9.5, fontWeight: '800', color: '#DC2626' }}>
                          URGENT
                        </Text>
                      </View>
                    )}
                    <Text style={{ fontSize: 10.5, color: textMuted }}>Cycle #{req.workCycle}</Text>
                  </View>

                  <View
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: 999,
                      backgroundColor: isDark ? 'rgba(13,148,136,0.2)' : '#CCFBF1',
                    }}>
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: '800',
                        color: isDark ? '#5EEAD4' : '#0F766E',
                      }}>
                      {getResourceRequestStatusLabel(req.status)}
                    </Text>
                  </View>
                </View>

                {req.collectionLocation && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <MapPin size={12} color="#0284C7" />
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#0284C7' }}>
                      Collection point: {req.collectionLocation}
                    </Text>
                  </View>
                )}

                {req.clarificationPrompt && !req.clarificationResponse && (
                  <View
                    style={{
                      padding: 9,
                      borderRadius: 10,
                      backgroundColor: isDark ? 'rgba(245,158,11,0.16)' : '#FEF3C7',
                      gap: 5,
                    }}>
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: '700',
                        color: isDark ? '#FCD34D' : '#92400E',
                      }}>
                      Clarification Needed: {req.clarificationPrompt}
                    </Text>
                    <TouchableOpacity
                      onPress={() => {
                        setClarifyReply('');
                        setClarifyReq(req);
                      }}
                      style={{
                        alignSelf: 'flex-start',
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 8,
                        backgroundColor: '#D97706',
                      }}>
                      <Text style={{ fontSize: 11, fontWeight: '800', color: '#FFFFFF' }}>
                        Reply Clarification
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {/* Request Line Items */}
                {(req.items ?? []).map((item: any) => {
                  const unreturnedPossession = Math.max(
                    0,
                    (item.receivedQuantity ?? 0) -
                      (item.consumedQuantity ?? 0) -
                      (item.damagedQuantity ?? 0) -
                      (item.returnedQuantity ?? 0) -
                      (item.pendingReturnQuantity ?? 0)
                  );
                  return (
                    <View
                      key={item.itemId}
                      style={{
                        padding: 10,
                        borderRadius: 12,
                        backgroundColor: cardBg,
                        borderWidth: 1,
                        borderColor: borderCol,
                        gap: 5,
                      }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                        }}>
                        <Text
                          style={{ fontSize: 13, fontWeight: '700', color: textPrimary, flex: 1 }}>
                          {item.resourceName}
                        </Text>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#0D9488' }}>
                          Req {item.requestedQuantity} {getUnitLabel(item.unit)}
                        </Text>
                      </View>

                      <Text style={{ fontSize: 11, color: textMuted }}>
                        Approved: {item.approvedQuantity} · Issued: {item.issuedQuantity} ·
                        Received: {item.receivedQuantity}
                        {isConsumableResourceType(item.resourceType)
                          ? ` · Consumed: ${item.consumedQuantity}`
                          : ''}
                        {(item.returnedQuantity ?? 0) > 0
                          ? ` · Returned: ${item.returnedQuantity}`
                          : ''}
                        {(item.pendingReturnQuantity ?? 0) > 0
                          ? ` · Return Pending: ${item.pendingReturnQuantity}`
                          : ''}
                      </Text>

                      {item.checklistItemTitle && (
                        <Text style={{ fontSize: 10.5, fontWeight: '600', color: '#0284C7' }}>
                          Checklist Link: {item.checklistItemTitle}
                        </Text>
                      )}

                      {unreturnedPossession > 0 && (
                        <View style={{ flexDirection: 'row', gap: 6, marginTop: 3 }}>
                          {isConsumableResourceType(item.resourceType) && (
                            <TouchableOpacity
                              onPress={() => openUsageModal(req, item, 'consume')}
                              style={{
                                flex: 1,
                                paddingVertical: 6.5,
                                borderRadius: 9,
                                backgroundColor: isDark ? 'rgba(13,148,136,0.2)' : '#CCFBF1',
                                alignItems: 'center',
                              }}>
                              <Text
                                style={{
                                  fontSize: 11,
                                  fontWeight: '800',
                                  color: isDark ? '#5EEAD4' : '#0F766E',
                                }}>
                                Record Usage
                              </Text>
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity
                            onPress={() => openUsageModal(req, item, 'return')}
                            style={{
                              flex: 1,
                              paddingVertical: 6.5,
                              borderRadius: 9,
                              backgroundColor: subSurface,
                              borderWidth: 1,
                              borderColor: borderCol,
                              alignItems: 'center',
                            }}>
                            <Text style={{ fontSize: 11, fontWeight: '800', color: textPrimary }}>
                              Submit Return ({unreturnedPossession})
                            </Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  );
                })}

                {/* Request Action Buttons */}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
                  {req.status === 'draft' && (
                    <TouchableOpacity
                      onPress={() => userId && void submitDraft({ userId, requestId: req._id })}
                      style={{
                        paddingHorizontal: 11,
                        paddingVertical: 7,
                        borderRadius: 9,
                        backgroundColor: '#0D9488',
                      }}>
                      <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#FFFFFF' }}>
                        Submit Draft
                      </Text>
                    </TouchableOpacity>
                  )}

                  {canAck && (
                    <TouchableOpacity
                      onPress={() => openAcknowledgeModal(req)}
                      style={{
                        paddingHorizontal: 11,
                        paddingVertical: 7,
                        borderRadius: 9,
                        backgroundColor: '#0284C7',
                      }}>
                      <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#FFFFFF' }}>
                        Acknowledge Receipt
                      </Text>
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
                        paddingHorizontal: 10,
                        paddingVertical: 7,
                        borderRadius: 9,
                        backgroundColor: isDark ? 'rgba(239,68,68,0.16)' : '#FEF2F2',
                      }}>
                      <Text style={{ fontSize: 11, fontWeight: '800', color: '#DC2626' }}>
                        Cancel
                      </Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    onPress={() => setExpandedHistoryId(isExpanded ? null : String(req._id))}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 7,
                      borderRadius: 9,
                      backgroundColor: cardBg,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 4,
                    }}>
                    <Clock size={12} color={textMuted} />
                    <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>
                      Timeline ({(req.history ?? []).length})
                    </Text>
                    {isExpanded ? (
                      <ChevronUp size={12} color={textMuted} />
                    ) : (
                      <ChevronDown size={12} color={textMuted} />
                    )}
                  </TouchableOpacity>
                </View>

                {isExpanded && (
                  <View
                    style={{
                      paddingTop: 6,
                      borderTopWidth: 1,
                      borderTopColor: borderCol,
                      gap: 5,
                    }}>
                    {[...(req.history ?? [])].reverse().map((h: any, idx: number) => (
                      <View key={`${h.timestamp}_${idx}`} style={{ gap: 1 }}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: textPrimary }}>
                          {h.action.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase())} ·{' '}
                          {h.actorName}
                        </Text>
                        {h.note && <Text style={{ fontSize: 10.5, color: textMuted }}>{h.note}</Text>}
                      </View>
                    ))}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      {/* Multi-Resource Request Builder Modal */}
      <Modal
        visible={showBuilderModal}
        animationType="slide"
        onRequestClose={() => setShowBuilderModal(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: isDark ? '#020617' : '#F8FAFC' }}>
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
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
              <Text style={{ fontSize: 16, fontWeight: '900', color: textPrimary }}>
                Build Resource Request
              </Text>
              <TouchableOpacity
                onPress={() => setShowBuilderModal(false)}
                style={{ padding: 6, borderRadius: 10, backgroundColor: subSurface }}>
                <X size={18} color={textPrimary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
              {/* Search Available City Inventory */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 12,
                  borderRadius: 12,
                  backgroundColor: cardBg,
                  borderWidth: 1,
                  borderColor: borderCol,
                }}>
                <Search size={16} color={textMuted} />
                <TextInput
                  value={inventorySearch}
                  onChangeText={setInventorySearch}
                  placeholder="Search municipal materials, tools, manpower, vehicles..."
                  placeholderTextColor={textMuted}
                  style={{ flex: 1, paddingVertical: 10, color: textPrimary, fontSize: 13 }}
                />
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6 }}>
                {(['all', ...RESOURCE_TYPE_VALUES] as const).map((t) => {
                  const active = inventoryTypeFilter === t;
                  return (
                    <TouchableOpacity
                      key={t}
                      onPress={() => setInventoryTypeFilter(t)}
                      style={{
                        paddingHorizontal: 11,
                        paddingVertical: 6,
                        borderRadius: 999,
                        backgroundColor: active ? '#0D9488' : cardBg,
                        borderWidth: 1,
                        borderColor: active ? '#0D9488' : borderCol,
                      }}>
                      <Text
                        style={{
                          fontSize: 11.5,
                          fontWeight: '700',
                          color: active ? '#FFFFFF' : textPrimary,
                        }}>
                        {t === 'all' ? 'All Types' : getResourceTypeLabel(t)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {/* Catalogue Search Results */}
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: '800', color: textMuted }}>
                  City Inventory Catalogue ({availableInventory?.length ?? 0})
                </Text>
                {(availableInventory ?? []).slice(0, 8).map((inv: any) => (
                  <View
                    key={String(inv._id)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: 11,
                      borderRadius: 13,
                      backgroundColor: cardBg,
                      borderWidth: 1,
                      borderColor: borderCol,
                      gap: 10,
                    }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 13, fontWeight: '700', color: textPrimary }}>
                        {inv.resourceName} ({inv.resourceCode})
                      </Text>
                      <Text style={{ fontSize: 11, color: textMuted }}>
                        {getResourceTypeLabel(inv.resourceType)} · {inv.availableQuantity}{' '}
                        {getUnitLabel(inv.unit)} avail · {inv.storageLocation}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => addInventoryItemToDraft(inv, 1)}
                      style={{
                        paddingHorizontal: 11,
                        paddingVertical: 7,
                        borderRadius: 9,
                        backgroundColor: '#0D9488',
                      }}>
                      <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#FFFFFF' }}>
                        + Add
                      </Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>

              {/* Custom Resource Form Toggle */}
              <TouchableOpacity
                onPress={() => setShowCustomForm((p) => !p)}
                style={{
                  padding: 11,
                  borderRadius: 12,
                  backgroundColor: subSurface,
                  borderWidth: 1,
                  borderColor: borderCol,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}>
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0284C7' }}>
                  + Request Custom Item Not Listed in Inventory
                </Text>
                {showCustomForm ? (
                  <ChevronUp size={15} color="#0284C7" />
                ) : (
                  <ChevronDown size={15} color="#0284C7" />
                )}
              </TouchableOpacity>

              {showCustomForm && (
                <View
                  style={{
                    padding: 12,
                    borderRadius: 14,
                    backgroundColor: cardBg,
                    borderWidth: 1,
                    borderColor: borderCol,
                    gap: 9,
                  }}>
                  <TextInput
                    value={customName}
                    onChangeText={setCustomName}
                    placeholder="Custom resource description (e.g. Heavy Duty Submersible Pump)"
                    placeholderTextColor={textMuted}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: subSurface,
                      color: textPrimary,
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
                          paddingVertical: 5,
                          borderRadius: 8,
                          backgroundColor: customType === t ? '#0284C7' : subSurface,
                        }}>
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '700',
                            color: customType === t ? '#FFFFFF' : textPrimary,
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
                      placeholderTextColor={textMuted}
                      style={{
                        width: 72,
                        padding: 9,
                        borderRadius: 10,
                        backgroundColor: subSurface,
                        color: textPrimary,
                        fontWeight: '800',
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
                            paddingVertical: 6,
                            borderRadius: 8,
                            backgroundColor: customUnit === u ? '#0D9488' : subSurface,
                          }}>
                          <Text
                            style={{
                              fontSize: 11,
                              fontWeight: '700',
                              color: customUnit === u ? '#FFFFFF' : textPrimary,
                            }}>
                            {u}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                  <TouchableOpacity
                    onPress={handleAddCustomItem}
                    style={{
                      paddingVertical: 9,
                      borderRadius: 10,
                      backgroundColor: '#0284C7',
                      alignItems: 'center',
                    }}>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: '#FFFFFF' }}>
                      Add Custom Item
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Selected Request Line Items */}
              {draftItems.length > 0 && (
                <View style={{ gap: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: textPrimary }}>
                    Selected Resources ({draftItems.length})
                  </Text>
                  {draftItems.map((item) => (
                    <View
                      key={item.key}
                      style={{
                        padding: 12,
                        borderRadius: 14,
                        backgroundColor: cardBg,
                        borderWidth: 1,
                        borderColor: borderCol,
                        gap: 8,
                      }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 13, fontWeight: '700', color: textPrimary }}>
                            {item.resourceName}
                            {item.isCustomRequest ? ' (Custom — Review)' : ''}
                          </Text>
                          <Text style={{ fontSize: 11, color: textMuted }}>
                            {getResourceTypeLabel(item.resourceType)} · {item.unit}
                          </Text>
                        </View>
                        <TouchableOpacity
                          onPress={() =>
                            setDraftItems((prev) => prev.filter((p) => p.key !== item.key))
                          }>
                          <Trash2 size={16} color="#DC2626" />
                        </TouchableOpacity>
                      </View>

                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '700', color: textMuted }}>
                          Quantity:
                        </Text>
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
                          style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, backgroundColor: subSurface }}>
                          <Text style={{ fontSize: 15, fontWeight: '900', color: textPrimary }}>-</Text>
                        </TouchableOpacity>
                        <Text style={{ fontSize: 14, fontWeight: '900', color: textPrimary }}>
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
                          style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, backgroundColor: subSurface }}>
                          <Text style={{ fontSize: 15, fontWeight: '900', color: textPrimary }}>+</Text>
                        </TouchableOpacity>
                      </View>

                      {checklistItems.length > 0 && (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 5 }}>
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
                                  paddingHorizontal: 8,
                                  paddingVertical: 4,
                                  borderRadius: 8,
                                  backgroundColor: linked ? '#0284C7' : subSurface,
                                }}>
                                <Text
                                  style={{
                                    fontSize: 10,
                                    fontWeight: '700',
                                    color: linked ? '#FFFFFF' : textMuted,
                                  }}
                                  numberOfLines={1}>
                                  {linked ? '✓ ' : ''}
                                  {cl.title.slice(0, 26)}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </ScrollView>
                      )}
                    </View>
                  ))}
                </View>
              )}

              {/* Justification, Required By, Urgency */}
              <TextInput
                value={justification}
                onChangeText={setJustification}
                placeholder="Operational justification (why these resources are required)..."
                placeholderTextColor={textMuted}
                multiline
                style={{
                  minHeight: 72,
                  padding: 12,
                  borderRadius: 12,
                  backgroundColor: cardBg,
                  borderWidth: 1,
                  borderColor: borderCol,
                  color: textPrimary,
                  textAlignVertical: 'top',
                }}
              />

              <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: textMuted }}>
                  Needed within (hours):
                </Text>
                <TextInput
                  value={requiredHoursFromNow}
                  onChangeText={setRequiredHoursFromNow}
                  keyboardType="number-pad"
                  style={{
                    width: 64,
                    padding: 8,
                    borderRadius: 10,
                    backgroundColor: cardBg,
                    borderWidth: 1,
                    borderColor: borderCol,
                    color: textPrimary,
                    textAlign: 'center',
                    fontWeight: '800',
                  }}
                />
                <TouchableOpacity
                  onPress={() => setIsUrgent((u) => !u)}
                  style={{
                    flex: 1,
                    paddingVertical: 9,
                    borderRadius: 10,
                    backgroundColor: isUrgent ? '#DC2626' : cardBg,
                    borderWidth: 1,
                    borderColor: isUrgent ? '#DC2626' : borderCol,
                    alignItems: 'center',
                  }}>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '800',
                      color: isUrgent ? '#FFFFFF' : textPrimary,
                    }}>
                    {isUrgent ? 'Marked Urgent' : 'Mark Urgent'}
                  </Text>
                </TouchableOpacity>
              </View>

              {isUrgent && (
                <TextInput
                  value={urgencyJustification}
                  onChangeText={setUrgencyJustification}
                  placeholder="Mandatory urgency reason (e.g. exposed live cable / SLA critical)..."
                  placeholderTextColor={textMuted}
                  style={{
                    padding: 11,
                    borderRadius: 12,
                    backgroundColor: isDark ? 'rgba(239,68,68,0.12)' : '#FEF2F2',
                    borderWidth: 1,
                    borderColor: '#FCA5A5',
                    color: textPrimary,
                  }}
                />
              )}

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  disabled={isSubmitting}
                  onPress={() => void handleSubmitRequest(true)}
                  style={{
                    flex: 1,
                    paddingVertical: 13,
                    borderRadius: 12,
                    backgroundColor: subSurface,
                    borderWidth: 1,
                    borderColor: borderCol,
                    alignItems: 'center',
                  }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: textPrimary }}>
                    Save Draft
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={isSubmitting}
                  onPress={() => void handleSubmitRequest(false)}
                  style={{
                    flex: 1.4,
                    paddingVertical: 13,
                    borderRadius: 12,
                    backgroundColor: '#0D9488',
                    alignItems: 'center',
                  }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: '#FFFFFF' }}>
                    {isSubmitting ? 'Submitting...' : 'Submit Request'}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* Receipt Acknowledgement Modal */}
      <Modal
        visible={Boolean(ackModalReq)}
        transparent
        animationType="slide"
        onRequestClose={() => setAckModalReq(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.6)', justifyContent: 'flex-end' }}>
          <View
            style={{
              backgroundColor: cardBg,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 18,
              gap: 12,
              maxHeight: '85%',
            }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 16, fontWeight: '900', color: textPrimary }}>
                Acknowledge Receipt (#{ackModalReq?.requestCode})
              </Text>
              <TouchableOpacity onPress={() => setAckModalReq(null)}>
                <X size={20} color={textPrimary} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ gap: 10 }}>
              {(ackModalReq?.items ?? [])
                .filter((i: any) => (i.issuedQuantity ?? 0) > 0)
                .map((item: any) => (
                  <View
                    key={item.itemId}
                    style={{
                      padding: 11,
                      borderRadius: 12,
                      backgroundColor: subSurface,
                      gap: 6,
                    }}>
                    <Text style={{ fontSize: 13, fontWeight: '700', color: textPrimary }}>
                      {item.resourceName} (Issued: {item.issuedQuantity} {getUnitLabel(item.unit)})
                    </Text>
                    <TextInput
                      value={ackQuantities[item.itemId] ?? ''}
                      onChangeText={(val) =>
                        setAckQuantities((prev) => ({ ...prev, [item.itemId]: val }))
                      }
                      keyboardType="number-pad"
                      placeholder="Received quantity"
                      placeholderTextColor={textMuted}
                      style={{
                        padding: 9,
                        borderRadius: 9,
                        backgroundColor: cardBg,
                        color: textPrimary,
                        fontWeight: '800',
                      }}
                    />
                    <TextInput
                      value={ackDiscrepancies[item.itemId] ?? ''}
                      onChangeText={(val) =>
                        setAckDiscrepancies((prev) => ({ ...prev, [item.itemId]: val }))
                      }
                      placeholder="Discrepancy note (required if short received)..."
                      placeholderTextColor={textMuted}
                      style={{
                        padding: 9,
                        borderRadius: 9,
                        backgroundColor: cardBg,
                        color: textPrimary,
                        fontSize: 12,
                      }}
                    />
                  </View>
                ))}
              <TextInput
                value={ackNotes}
                onChangeText={setAckNotes}
                placeholder="Collection remarks (optional)..."
                placeholderTextColor={textMuted}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  backgroundColor: subSurface,
                  color: textPrimary,
                }}
              />
            </ScrollView>
            <TouchableOpacity
              disabled={isSubmitting}
              onPress={() => void submitAcknowledgement()}
              style={{
                paddingVertical: 13,
                borderRadius: 12,
                backgroundColor: '#0284C7',
                alignItems: 'center',
              }}>
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' }}>
                {isSubmitting ? 'Confirming...' : 'Confirm Actual Receipt'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Usage / Return Modal */}
      <Modal
        visible={Boolean(usageModalCtx)}
        transparent
        animationType="slide"
        onRequestClose={() => setUsageModalCtx(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.6)', justifyContent: 'flex-end' }}>
          <View
            style={{
              backgroundColor: cardBg,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 18,
              gap: 12,
            }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 15.5, fontWeight: '900', color: textPrimary }}>
                {usageModalCtx?.mode === 'consume'
                  ? 'Record On-Site Resource Usage'
                  : 'Submit Resource Return'}
              </Text>
              <TouchableOpacity onPress={() => setUsageModalCtx(null)}>
                <X size={20} color={textPrimary} />
              </TouchableOpacity>
            </View>
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#0D9488' }}>
              {usageModalCtx?.item.resourceName}
            </Text>

            {usageModalCtx?.mode === 'consume' && (
              <>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>
                      Consumed Qty
                    </Text>
                    <TextInput
                      value={consumedQtyText}
                      onChangeText={setConsumedQtyText}
                      keyboardType="number-pad"
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        backgroundColor: subSurface,
                        color: textPrimary,
                        fontWeight: '800',
                      }}
                    />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>
                      Damaged / Lost Qty
                    </Text>
                    <TextInput
                      value={damagedQtyText}
                      onChangeText={setDamagedQtyText}
                      keyboardType="number-pad"
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        backgroundColor: subSurface,
                        color: textPrimary,
                        fontWeight: '800',
                      }}
                    />
                  </View>
                </View>
                <View style={{ gap: 4 }}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>
                    Unused Quantity to Submit for Return (optional)
                  </Text>
                  <TextInput
                    value={returnQtyText}
                    onChangeText={setReturnQtyText}
                    keyboardType="number-pad"
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: subSurface,
                      color: textPrimary,
                      fontWeight: '800',
                    }}
                  />
                </View>
              </>
            )}

            {usageModalCtx?.mode === 'return' && (
              <>
                <View style={{ gap: 4 }}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: textMuted }}>
                    Quantity to Return
                  </Text>
                  <TextInput
                    value={returnQtyText}
                    onChangeText={setReturnQtyText}
                    keyboardType="number-pad"
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: subSurface,
                      color: textPrimary,
                      fontWeight: '800',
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
                        borderRadius: 8,
                        backgroundColor: returnCondition === c ? '#0284C7' : subSurface,
                      }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: returnCondition === c ? '#FFFFFF' : textPrimary,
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
              placeholderTextColor={textMuted}
              style={{
                padding: 10,
                borderRadius: 10,
                backgroundColor: subSurface,
                color: textPrimary,
              }}
            />

            <TouchableOpacity
              disabled={isSubmitting}
              onPress={() => void submitUsageOrReturn()}
              style={{
                paddingVertical: 13,
                borderRadius: 12,
                backgroundColor: '#0D9488',
                alignItems: 'center',
              }}>
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' }}>
                {isSubmitting ? 'Saving...' : 'Confirm'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Clarification Reply Modal */}
      <Modal
        visible={Boolean(clarifyReq)}
        transparent
        animationType="fade"
        onRequestClose={() => setClarifyReq(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.6)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: cardBg, borderRadius: 20, padding: 16, gap: 10 }}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: textPrimary }}>
              Clarification Reply (#{clarifyReq?.requestCode})
            </Text>
            <Text style={{ fontSize: 12, color: textMuted }}>{clarifyReq?.clarificationPrompt}</Text>
            <TextInput
              value={clarifyReply}
              onChangeText={setClarifyReply}
              placeholder="Write your clarification..."
              placeholderTextColor={textMuted}
              multiline
              style={{
                minHeight: 70,
                padding: 10,
                borderRadius: 10,
                backgroundColor: subSurface,
                color: textPrimary,
                textAlignVertical: 'top',
              }}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => setClarifyReq(null)}
                style={{ flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: subSurface, alignItems: 'center' }}>
                <Text style={{ fontSize: 12.5, fontWeight: '700', color: textPrimary }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  if (!userId || !clarifyReq) return;
                  void answerClarification({
                    userId,
                    requestId: clarifyReq._id,
                    response: clarifyReply,
                  }).then(() => setClarifyReq(null));
                }}
                style={{ flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: '#0284C7', alignItems: 'center' }}>
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>Send Reply</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
