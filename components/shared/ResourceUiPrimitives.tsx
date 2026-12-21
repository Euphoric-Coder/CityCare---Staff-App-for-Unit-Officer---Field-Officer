import React from 'react';
import { Text, View } from 'react-native';
import {
  AlertTriangle,
  Check,
  Clock,
  Package,
  Truck,
  Users,
  Wrench,
  XCircle,
} from 'lucide-react-native';

export interface ToneStyle {
  bg: string;
  text: string;
  border: string;
  accent: string;
}

export function getResourceTypeVisual(resourceType: string, isDark: boolean) {
  switch (resourceType) {
    case 'reusable_equipment':
      return {
        label: 'Equipment',
        Icon: Wrench,
        color: isDark ? '#A78BFA' : '#7C3AED',
        bg: isDark ? 'rgba(124, 58, 237, 0.18)' : '#F3E8FF',
        border: isDark ? 'rgba(167, 139, 250, 0.35)' : '#DDD6FE',
      };
    case 'manpower':
      return {
        label: 'Manpower',
        Icon: Users,
        color: isDark ? '#FBBF24' : '#D97706',
        bg: isDark ? 'rgba(217, 119, 6, 0.18)' : '#FEF3C7',
        border: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
      };
    case 'vehicle':
      return {
        label: 'Vehicle',
        Icon: Truck,
        color: isDark ? '#38BDF8' : '#0284C7',
        bg: isDark ? 'rgba(2, 132, 199, 0.18)' : '#E0F2FE',
        border: isDark ? 'rgba(56, 189, 248, 0.35)' : '#BAE6FD',
      };
    case 'consumable_material':
    default:
      return {
        label: 'Material',
        Icon: Package,
        color: isDark ? '#2DD4BF' : '#0D9488',
        bg: isDark ? 'rgba(13, 148, 136, 0.18)' : '#CCFBF1',
        border: isDark ? 'rgba(45, 212, 191, 0.35)' : '#99F6E4',
      };
  }
}

export function getRequestStatusTone(status: string, isDark: boolean): ToneStyle {
  switch (status) {
    case 'completed':
      return {
        bg: isDark ? 'rgba(16, 185, 129, 0.18)' : '#D1FAE5',
        text: isDark ? '#6EE7B7' : '#047857',
        border: isDark ? 'rgba(52, 211, 153, 0.35)' : '#A7F3D0',
        accent: '#059669',
      };
    case 'issued':
    case 'partially_issued':
    case 'received':
    case 'in_use':
      return {
        bg: isDark ? 'rgba(14, 165, 233, 0.18)' : '#E0F2FE',
        text: isDark ? '#7DD3FC' : '#0369A1',
        border: isDark ? 'rgba(56, 189, 248, 0.35)' : '#BAE6FD',
        accent: '#0284C7',
      };
    case 'approved':
    case 'partially_approved':
      return {
        bg: isDark ? 'rgba(20, 184, 166, 0.18)' : '#CCFBF1',
        text: isDark ? '#5EEAD4' : '#0F766E',
        border: isDark ? 'rgba(45, 212, 191, 0.35)' : '#99F6E4',
        accent: '#0D9488',
      };
    case 'awaiting_availability':
      return {
        bg: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
        text: isDark ? '#FCD34D' : '#B45309',
        border: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
        accent: '#D97706',
      };
    case 'rejected':
      return {
        bg: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEE2E2',
        text: isDark ? '#FCA5A5' : '#B91C1C',
        border: isDark ? 'rgba(248, 113, 113, 0.35)' : '#FECACA',
        accent: '#DC2626',
      };
    case 'cancelled':
    case 'draft':
      return {
        bg: isDark ? 'rgba(148, 163, 184, 0.16)' : '#F1F5F9',
        text: isDark ? '#CBD5E1' : '#475569',
        border: isDark ? 'rgba(148, 163, 184, 0.3)' : '#CBD5E1',
        accent: '#64748B',
      };
    case 'pending_approval':
    default:
      return {
        bg: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FEF3C7',
        text: isDark ? '#FBBF24' : '#B45309',
        border: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
        accent: '#D97706',
      };
  }
}

export function getAvailabilityTone(availabilityStatus: string, isDark: boolean): ToneStyle {
  switch (availabilityStatus) {
    case 'available':
      return {
        bg: isDark ? 'rgba(16, 185, 129, 0.18)' : '#D1FAE5',
        text: isDark ? '#6EE7B7' : '#047857',
        border: isDark ? 'rgba(52, 211, 153, 0.35)' : '#A7F3D0',
        accent: '#10B981',
      };
    case 'low_stock':
      return {
        bg: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7',
        text: isDark ? '#FCD34D' : '#B45309',
        border: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
        accent: '#F59E0B',
      };
    case 'allocated':
      return {
        bg: isDark ? 'rgba(124, 58, 237, 0.2)' : '#F3E8FF',
        text: isDark ? '#C4B5FD' : '#6D28D9',
        border: isDark ? 'rgba(167, 139, 250, 0.35)' : '#DDD6FE',
        accent: '#7C3AED',
      };
    case 'maintenance':
    case 'under_maintenance':
      return {
        bg: isDark ? 'rgba(234, 88, 12, 0.2)' : '#FFEDD5',
        text: isDark ? '#FDBA74' : '#C2410C',
        border: isDark ? 'rgba(251, 146, 60, 0.35)' : '#FED7AA',
        accent: '#EA580C',
      };
    default:
      return {
        bg: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEE2E2',
        text: isDark ? '#FCA5A5' : '#B91C1C',
        border: isDark ? 'rgba(248, 113, 113, 0.35)' : '#FECACA',
        accent: '#EF4444',
      };
  }
}

export function StockHealthBar({
  available,
  total,
  minThreshold,
  availabilityStatus,
  isDark,
}: {
  available: number;
  total: number;
  minThreshold: number;
  availabilityStatus: string;
  isDark: boolean;
}) {
  const denom = Math.max(total, available, minThreshold * 2, 1);
  const ratio = Math.max(0, Math.min(1, available / denom));
  const tone = getAvailabilityTone(availabilityStatus, isDark);

  return (
    <View
      style={{
        height: 6,
        borderRadius: 999,
        backgroundColor: isDark ? '#1E293B' : '#E2E8F0',
        overflow: 'hidden',
      }}>
      <View
        style={{
          height: '100%',
          width: `${Math.round(ratio * 100)}%`,
          borderRadius: 999,
          backgroundColor: tone.accent,
        }}
      />
    </View>
  );
}

const PIPELINE_STEPS = [
  { key: 'requested', label: 'Req' },
  { key: 'approved', label: 'Appr' },
  { key: 'issued', label: 'Issued' },
  { key: 'received', label: 'Ack' },
  { key: 'completed', label: 'Done' },
] as const;

function resolvePipelineStage(req: any): number {
  const status = String(req?.status ?? '');
  if (status === 'completed') return 5;
  if (status === 'in_use' || status === 'received') return 4;
  if (status === 'issued' || status === 'partially_issued') return 3;
  if (
    status === 'approved' ||
    status === 'partially_approved' ||
    (req?.items ?? []).some((i: any) => (i.reservedQuantity ?? 0) > 0)
  ) {
    return 2;
  }
  return 1;
}

export function ResourceLifecycleStepper({
  request,
  isDark,
  compact = false,
}: {
  request: any;
  isDark: boolean;
  compact?: boolean;
}) {
  const status = String(request?.status ?? '');
  const isDarkSurface = isDark;

  if (status === 'rejected' || status === 'cancelled') {
    const tone = getRequestStatusTone(status, isDarkSurface);
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: compact ? 5 : 7,
          borderRadius: 10,
          backgroundColor: tone.bg,
          borderWidth: 1,
          borderColor: tone.border,
        }}>
        <XCircle size={13} color={tone.text} />
        <Text style={{ fontSize: 11, fontWeight: '700', color: tone.text }} numberOfLines={1}>
          {status === 'rejected'
            ? request.rejectionReason || 'Request rejected by Unit Officer'
            : request.cancellationReason || 'Request cancelled'}
        </Text>
      </View>
    );
  }

  if (status === 'awaiting_availability') {
    const tone = getRequestStatusTone(status, isDarkSurface);
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: compact ? 5 : 7,
          borderRadius: 10,
          backgroundColor: tone.bg,
          borderWidth: 1,
          borderColor: tone.border,
        }}>
        <AlertTriangle size={13} color={tone.text} />
        <Text style={{ fontSize: 11, fontWeight: '700', color: tone.text }} numberOfLines={1}>
          Awaiting depot stock replenishment or City Admin escalation
        </Text>
      </View>
    );
  }

  const stage = resolvePipelineStage(request);
  const trackBg = isDarkSurface ? '#1E293B' : '#E2E8F0';
  const mutedText = isDarkSurface ? '#64748B' : '#94A3B8';
  const activeColor = '#0D9488';

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      {PIPELINE_STEPS.map((step, idx) => {
        const stepNum = idx + 1;
        const reached = stage >= stepNum;
        const isCurrent = stage === stepNum;
        return (
          <React.Fragment key={step.key}>
            <View style={{ alignItems: 'center', gap: 2 }}>
              <View
                style={{
                  width: compact ? 16 : 20,
                  height: compact ? 16 : 20,
                  borderRadius: 999,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: reached ? activeColor : trackBg,
                  borderWidth: isCurrent ? 2 : 0,
                  borderColor: isDarkSurface ? '#5EEAD4' : '#99F6E4',
                }}>
                {reached ? (
                  <Check size={compact ? 9 : 11} color="#FFFFFF" strokeWidth={3} />
                ) : (
                  <Clock size={compact ? 8 : 10} color={mutedText} />
                )}
              </View>
              {!compact && (
                <Text
                  style={{
                    fontSize: 9.5,
                    fontWeight: reached ? '800' : '600',
                    color: reached ? (isDarkSurface ? '#5EEAD4' : '#0F766E') : mutedText,
                  }}>
                  {step.label}
                </Text>
              )}
            </View>
            {idx < PIPELINE_STEPS.length - 1 && (
              <View
                style={{
                  flex: 1,
                  height: 2,
                  marginBottom: compact ? 0 : 12,
                  borderRadius: 999,
                  backgroundColor: stage > stepNum ? activeColor : trackBg,
                }}
              />
            )}
          </React.Fragment>
        );
      })}
    </View>
  );
}

export function formatResourceTimestamp(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}
