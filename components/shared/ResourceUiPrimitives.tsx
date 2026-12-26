import React from 'react';
import { Platform, StyleProp, Text, View, ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Defs, LinearGradient as SvgGradient, Stop } from 'react-native-svg';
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
import { getSpatialTheme } from 'lib/spatialTheme';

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
        color: isDark ? '#C4B5FD' : '#7C3AED',
        bg: isDark ? 'rgba(139, 92, 246, 0.18)' : 'rgba(124, 58, 237, 0.09)',
        border: isDark ? 'rgba(167, 139, 250, 0.36)' : 'rgba(124, 58, 237, 0.22)',
      };
    case 'manpower':
      return {
        label: 'Manpower',
        Icon: Users,
        color: isDark ? '#FCD34D' : '#D97706',
        bg: isDark ? 'rgba(245, 158, 11, 0.18)' : 'rgba(217, 119, 6, 0.09)',
        border: isDark ? 'rgba(251, 191, 36, 0.36)' : 'rgba(217, 119, 6, 0.24)',
      };
    case 'vehicle':
      return {
        label: 'Vehicle',
        Icon: Truck,
        color: isDark ? '#38BDF8' : '#0284C7',
        bg: isDark ? 'rgba(14, 165, 233, 0.18)' : 'rgba(2, 132, 199, 0.09)',
        border: isDark ? 'rgba(56, 189, 248, 0.36)' : 'rgba(2, 132, 199, 0.22)',
      };
    case 'consumable_material':
    default:
      return {
        label: 'Material',
        Icon: Package,
        color: isDark ? '#34D399' : '#059669',
        bg: isDark ? 'rgba(16, 185, 129, 0.18)' : 'rgba(5, 150, 105, 0.09)',
        border: isDark ? 'rgba(52, 211, 153, 0.36)' : 'rgba(5, 150, 105, 0.22)',
      };
  }
}

export function getRequestStatusTone(status: string, isDark: boolean): ToneStyle {
  switch (status) {
    case 'completed':
      return {
        bg: isDark ? 'rgba(16, 185, 129, 0.18)' : 'rgba(16, 185, 129, 0.12)',
        text: isDark ? '#6EE7B7' : '#047857',
        border: isDark ? 'rgba(52, 211, 153, 0.38)' : 'rgba(16, 185, 129, 0.28)',
        accent: '#10B981',
      };
    case 'issued':
    case 'partially_issued':
    case 'received':
    case 'in_use':
      return {
        bg: isDark ? 'rgba(34, 211, 238, 0.16)' : 'rgba(8, 145, 178, 0.11)',
        text: isDark ? '#67E8F9' : '#0E7490',
        border: isDark ? 'rgba(34, 211, 238, 0.38)' : 'rgba(8, 145, 178, 0.28)',
        accent: '#0891B2',
      };
    case 'approved':
    case 'partially_approved':
      return {
        bg: isDark ? 'rgba(20, 184, 166, 0.18)' : 'rgba(13, 148, 136, 0.11)',
        text: isDark ? '#5EEAD4' : '#0F766E',
        border: isDark ? 'rgba(45, 212, 191, 0.38)' : 'rgba(13, 148, 136, 0.28)',
        accent: '#0D9488',
      };
    case 'awaiting_availability':
      return {
        bg: isDark ? 'rgba(245, 158, 11, 0.18)' : 'rgba(245, 158, 11, 0.12)',
        text: isDark ? '#FCD34D' : '#B45309',
        border: isDark ? 'rgba(251, 191, 36, 0.38)' : 'rgba(245, 158, 11, 0.28)',
        accent: '#F59E0B',
      };
    case 'rejected':
      return {
        bg: isDark ? 'rgba(239, 68, 68, 0.18)' : 'rgba(239, 68, 68, 0.11)',
        text: isDark ? '#FCA5A5' : '#B91C1C',
        border: isDark ? 'rgba(248, 113, 113, 0.38)' : 'rgba(239, 68, 68, 0.28)',
        accent: '#EF4444',
      };
    case 'cancelled':
    case 'draft':
      return {
        bg: isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.10)',
        text: isDark ? '#CBD5E1' : '#475569',
        border: isDark ? 'rgba(148, 163, 184, 0.30)' : 'rgba(100, 116, 139, 0.24)',
        accent: '#64748B',
      };
    case 'pending_approval':
    default:
      return {
        bg: isDark ? 'rgba(245, 158, 11, 0.18)' : 'rgba(245, 158, 11, 0.12)',
        text: isDark ? '#FBBF24' : '#B45309',
        border: isDark ? 'rgba(245, 158, 11, 0.38)' : 'rgba(245, 158, 11, 0.28)',
        accent: '#D97706',
      };
  }
}

export function getAvailabilityTone(availabilityStatus: string, isDark: boolean): ToneStyle {
  switch (availabilityStatus) {
    case 'available':
      return {
        bg: isDark ? 'rgba(16, 185, 129, 0.18)' : 'rgba(16, 185, 129, 0.12)',
        text: isDark ? '#6EE7B7' : '#047857',
        border: isDark ? 'rgba(52, 211, 153, 0.38)' : 'rgba(16, 185, 129, 0.28)',
        accent: '#10B981',
      };
    case 'low_stock':
      return {
        bg: isDark ? 'rgba(245, 158, 11, 0.18)' : 'rgba(245, 158, 11, 0.12)',
        text: isDark ? '#FCD34D' : '#B45309',
        border: isDark ? 'rgba(251, 191, 36, 0.38)' : 'rgba(245, 158, 11, 0.28)',
        accent: '#F59E0B',
      };
    case 'allocated':
      return {
        bg: isDark ? 'rgba(139, 92, 246, 0.18)' : 'rgba(124, 58, 237, 0.11)',
        text: isDark ? '#C4B5FD' : '#6D28D9',
        border: isDark ? 'rgba(167, 139, 250, 0.38)' : 'rgba(124, 58, 237, 0.26)',
        accent: '#8B5CF6',
      };
    case 'maintenance':
    case 'under_maintenance':
      return {
        bg: isDark ? 'rgba(234, 88, 12, 0.18)' : 'rgba(234, 88, 12, 0.11)',
        text: isDark ? '#FDBA74' : '#C2410C',
        border: isDark ? 'rgba(251, 146, 60, 0.38)' : 'rgba(234, 88, 12, 0.26)',
        accent: '#F97316',
      };
    default:
      return {
        bg: isDark ? 'rgba(239, 68, 68, 0.18)' : 'rgba(239, 68, 68, 0.11)',
        text: isDark ? '#FCA5A5' : '#B91C1C',
        border: isDark ? 'rgba(248, 113, 113, 0.38)' : 'rgba(239, 68, 68, 0.26)',
        accent: '#EF4444',
      };
  }
}

export function SpatialGlassCard({
  children,
  isDark,
  highlighted = false,
  accentOverride,
  style,
  innerStyle,
}: {
  children: React.ReactNode;
  isDark: boolean;
  highlighted?: boolean;
  accentOverride?: string;
  style?: StyleProp<ViewStyle>;
  innerStyle?: StyleProp<ViewStyle>;
}) {
  const spatial = getSpatialTheme(isDark);
  const borderColor = accentOverride ?? (highlighted ? spatial.borderAccent : spatial.borderHairline);

  return (
    <View
      style={[
        {
          borderRadius: 24,
          overflow: 'hidden',
          borderWidth: highlighted || accentOverride ? 1.25 : 1,
          borderColor,
          backgroundColor: Platform.OS === 'ios' ? spatial.surfaceTranslucent : spatial.surfaceOpaque,
          shadowColor: accentOverride ?? spatial.shadowColor,
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: isDark ? 0.42 : 0.08,
          shadowRadius: 16,
          elevation: 5,
        },
        style,
      ]}>
      {Platform.OS === 'ios' && (
        <BlurView
          intensity={isDark ? 36 : 45}
          tint={isDark ? 'dark' : 'light'}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
        />
      )}
      <LinearGradient
        colors={
          isDark
            ? ['rgba(34, 211, 238, 0.28)', 'rgba(16, 185, 129, 0.24)', 'rgba(255, 255, 255, 0.04)']
            : ['rgba(8, 145, 178, 0.24)', 'rgba(16, 185, 129, 0.20)', 'rgba(255, 255, 255, 0.0)']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ height: 1.5, width: '100%' }}
      />
      <View style={innerStyle}>{children}</View>
    </View>
  );
}

export function FuturisticBeaconBadge({
  label,
  tone,
}: {
  label: string;
  tone: ToneStyle;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: tone.bg,
        borderWidth: 1,
        borderColor: tone.border,
      }}>
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: 999,
          backgroundColor: tone.accent,
        }}
      />
      <Text
        style={{
          fontSize: 10,
          fontWeight: '800',
          color: tone.text,
          letterSpacing: 0.3,
        }}>
        {label}
      </Text>
    </View>
  );
}

export function RadialTelemetryRing({
  percentage,
  size = 64,
  strokeWidth = 6,
  centerValue,
  centerSublabel,
  isDark,
  gradientId = 'telemetryRing',
  invertColors = false,
}: {
  percentage: number;
  size?: number;
  strokeWidth?: number;
  centerValue: string;
  centerSublabel?: string;
  isDark: boolean;
  gradientId?: string;
  invertColors?: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percentage) ? percentage : 0));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);
  const trackColor = invertColors
    ? 'rgba(255, 255, 255, 0.2)'
    : isDark
      ? 'rgba(148, 163, 184, 0.16)'
      : 'rgba(15, 23, 42, 0.08)';
  const valueColor = invertColors ? '#FFFFFF' : isDark ? '#F8FAFC' : '#0F172A';
  const subColor = invertColors ? 'rgba(255,255,255,0.82)' : isDark ? '#94A3B8' : '#64748B';

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size}>
        <Defs>
          <SvgGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0%" stopColor={invertColors ? '#67E8F9' : '#22D3EE'} />
            <Stop offset="100%" stopColor={invertColors ? '#6EE7B7' : '#10B981'} />
          </SvgGradient>
        </Defs>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={trackColor}
          strokeWidth={strokeWidth}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={`url(#${gradientId})`}
          strokeWidth={strokeWidth}
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          fill="none"
        />
      </Svg>
      <View
        style={{
          position: 'absolute',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Text
          style={{
            fontSize: size >= 62 ? 13.5 : 11.5,
            fontWeight: '900',
            color: valueColor,
            fontVariant: ['tabular-nums'],
          }}>
          {centerValue}
        </Text>
        {centerSublabel && (
          <Text
            style={{
              fontSize: 8.5,
              fontWeight: '800',
              color: subColor,
              letterSpacing: 0.4,
            }}>
            {centerSublabel}
          </Text>
        )}
      </View>
    </View>
  );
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
        height: 7,
        borderRadius: 999,
        backgroundColor: isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.07)',
        overflow: 'hidden',
      }}>
      <LinearGradient
        colors={
          availabilityStatus === 'available'
            ? ['#22D3EE', '#10B981']
            : [tone.accent, tone.accent]
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{
          height: '100%',
          width: `${Math.round(ratio * 100)}%`,
          borderRadius: 999,
        }}
      />
    </View>
  );
}

const PIPELINE_STEPS = [
  { key: 'requested', label: 'Received' },
  { key: 'review', label: 'Review' },
  { key: 'reserved', label: 'Reserved' },
  { key: 'issued', label: 'Issued' },
  { key: 'acknowledged', label: 'Acked' },
  { key: 'usage_return', label: 'Usage/Ret' },
  { key: 'completed', label: 'Done' },
] as const;

function resolvePipelineStage(req: any): number {
  const status = String(req?.status ?? '');
  if (status === 'completed') return 7;
  const items = Array.isArray(req?.items) ? req.items : [];
  const anyUsageOrReturn =
    status === 'in_use' ||
    items.some(
      (i: any) =>
        (i.consumedQuantity ?? 0) > 0 ||
        (i.returnedQuantity ?? 0) > 0 ||
        (i.pendingReturnQuantity ?? 0) > 0 ||
        (i.damagedQuantity ?? 0) > 0
    );
  if (anyUsageOrReturn) return 6;
  const anyAck =
    status === 'received' || items.some((i: any) => (i.receivedQuantity ?? 0) > 0);
  if (anyAck) return 5;
  const anyIssued =
    status === 'issued' ||
    status === 'partially_issued' ||
    items.some((i: any) => (i.issuedQuantity ?? 0) > 0);
  if (anyIssued) return 4;
  const anyReserved = items.some((i: any) => (i.reservedQuantity ?? 0) > 0);
  if (anyReserved) return 3;
  const anyApproved =
    status === 'approved' ||
    status === 'partially_approved' ||
    items.some((i: any) => (i.approvedQuantity ?? 0) > 0);
  if (anyApproved) return 2;
  return 1;
}

export function getEscalationStatusTone(status: string, isDark: boolean): ToneStyle {
  const s = String(status || '').toLowerCase();
  if (s === 'resolved') {
    return getRequestStatusTone('completed', isDark);
  }
  if (s === 'rejected' || s === 'cancelled' || s === 'dismissed') {
    return getRequestStatusTone('rejected', isDark);
  }
  if (s === 'partially_addressed' || s === 'alternative_proposed') {
    return getRequestStatusTone('approved', isDark);
  }
  if (s === 'under_review' || s === 'replenishment_pending' || s === 'in_review') {
    return getRequestStatusTone('issued', isDark);
  }
  return getRequestStatusTone('awaiting_availability', isDark);
}

export function ResourceFulfilmentProgressBar({
  requested,
  approved,
  issued,
  isDark,
}: {
  requested: number;
  approved: number;
  issued: number;
  isDark: boolean;
}) {
  const safeReq = Math.max(1, requested);
  const apprPct = Math.min(100, Math.round((Math.max(0, approved) / safeReq) * 100));
  const issPct = Math.min(100, Math.round((Math.max(0, issued) / safeReq) * 100));
  const trackBg = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';

  return (
    <View
      style={{
        height: 6,
        borderRadius: 999,
        backgroundColor: trackBg,
        overflow: 'hidden',
        position: 'relative',
      }}>
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: `${apprPct}%`,
          backgroundColor: isDark ? 'rgba(45, 212, 191, 0.35)' : 'rgba(13, 148, 136, 0.25)',
          borderRadius: 999,
        }}
      />
      <LinearGradient
        colors={['#0891B2', '#10B981']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{
          height: '100%',
          width: `${issPct}%`,
          borderRadius: 999,
        }}
      />
    </View>
  );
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
  const spatial = getSpatialTheme(isDark);

  if (status === 'rejected' || status === 'cancelled') {
    const tone = getRequestStatusTone(status, isDark);
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: compact ? 6 : 8,
          borderRadius: 12,
          backgroundColor: tone.bg,
          borderWidth: 1,
          borderColor: tone.border,
        }}>
        <XCircle size={13} color={tone.text} />
        <Text style={{ fontSize: 11, fontWeight: '700', color: tone.text, flex: 1 }} numberOfLines={1}>
          {status === 'rejected'
            ? request.rejectionReason || 'Request rejected by Unit Officer'
            : request.cancellationReason || 'Request cancelled'}
        </Text>
      </View>
    );
  }

  const hasPartialFulfilment = (request?.items ?? []).some(
    (i: any) => (i.approvedQuantity ?? 0) > 0 || (i.issuedQuantity ?? 0) > 0
  );
  if (status === 'awaiting_availability' && !hasPartialFulfilment) {
    const tone = getRequestStatusTone(status, isDark);
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: compact ? 6 : 8,
          borderRadius: 12,
          backgroundColor: tone.bg,
          borderWidth: 1,
          borderColor: tone.border,
        }}>
        <AlertTriangle size={13} color={tone.text} />
        <Text style={{ fontSize: 11, fontWeight: '700', color: tone.text, flex: 1 }} numberOfLines={1}>
          Awaiting depot stock replenishment or City Admin escalation
        </Text>
      </View>
    );
  }

  const stage = resolvePipelineStage(request);
  const trackBg = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.08)';
  const mutedText = spatial.textMuted;

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      {PIPELINE_STEPS.map((step, idx) => {
        const stepNum = idx + 1;
        const reached = stage >= stepNum;
        const isCurrent = stage === stepNum;
        return (
          <React.Fragment key={step.key}>
            <View style={{ alignItems: 'center', gap: 3 }}>
              {reached ? (
                <LinearGradient
                  colors={['#22D3EE', '#10B981']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={{
                    width: compact ? 17 : 22,
                    height: compact ? 17 : 22,
                    borderRadius: 999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: isCurrent ? 2 : 0,
                    borderColor: isDark ? '#A7F3D0' : '#CCFBF1',
                  }}>
                  <Check size={compact ? 9 : 11.5} color="#FFFFFF" strokeWidth={3} />
                </LinearGradient>
              ) : (
                <View
                  style={{
                    width: compact ? 17 : 22,
                    height: compact ? 17 : 22,
                    borderRadius: 999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: trackBg,
                  }}>
                  <Clock size={compact ? 8 : 10} color={mutedText} />
                </View>
              )}
              {!compact && (
                <Text
                  style={{
                    fontSize: 9.5,
                    fontWeight: reached ? '800' : '600',
                    color: reached ? (isDark ? '#67E8F9' : '#0E7490') : mutedText,
                  }}>
                  {step.label}
                </Text>
              )}
            </View>
            {idx < PIPELINE_STEPS.length - 1 && (
              <View
                style={{
                  flex: 1,
                  height: 2.5,
                  marginBottom: compact ? 0 : 14,
                  borderRadius: 999,
                  overflow: 'hidden',
                  backgroundColor: trackBg,
                }}>
                {stage > stepNum && (
                  <LinearGradient
                    colors={['#22D3EE', '#10B981']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={{ width: '100%', height: '100%' }}
                  />
                )}
              </View>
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

const SINGULAR_UNIT_MAP: Record<string, string> = {
  pieces: 'piece',
  pcs: 'pc',
  kilograms: 'kilogram',
  kg: 'kg',
  litres: 'litre',
  l: 'L',
  metres: 'metre',
  m: 'm',
  sets: 'set',
  bags: 'bag',
  workers: 'worker',
  vehicles: 'vehicle',
  hours: 'hour',
  hrs: 'hr',
  units: 'unit',
};

export function formatQuantityWithUnit(quantity: number, unitLabel: string): string {
  const num = Number.isFinite(quantity) ? quantity : 0;
  const trimmed = String(unitLabel || 'units').trim();
  if (Math.abs(num) === 1) {
    const singular = SINGULAR_UNIT_MAP[trimmed.toLowerCase()];
    if (singular) return `${num} ${singular}`;
    if (trimmed.endsWith('s') && trimmed.length > 2) {
      return `${num} ${trimmed.slice(0, -1)}`;
    }
  }
  return `${num} ${trimmed}`;
}
