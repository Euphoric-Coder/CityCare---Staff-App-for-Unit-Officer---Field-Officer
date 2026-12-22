import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View, useColorScheme } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  ClipboardList,
  Cpu,
  Layers,
  PackageCheck,
  RotateCcw,
} from 'lucide-react-native';
import { useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import { getSpatialTheme } from 'lib/spatialTheme';
import {
  FuturisticBeaconBadge,
  RadialTelemetryRing,
  SpatialGlassCard,
  getRequestStatusTone,
} from 'components/shared/ResourceUiPrimitives';

interface UnitOfficerResourceSummaryCardProps {
  userId?: Id<'users'>;
  onOpenResourceConsole: () => void;
}

export default function UnitOfficerResourceSummaryCard({
  userId,
  onOpenResourceConsole,
}: UnitOfficerResourceSummaryCardProps) {
  const isDark = useColorScheme() === 'dark';
  const spatial = getSpatialTheme(isDark);

  const reqData = useQuery(
    api.resources.getUnitOfficerResourceRequests,
    userId ? { userId } : 'skip'
  );
  const dashData = useQuery(
    api.resources.getUnitOfficerResourceDashboard,
    userId ? { userId } : 'skip'
  );

  if (reqData === undefined || dashData === undefined) {
    return (
      <SpatialGlassCard isDark={isDark} innerStyle={{ padding: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <ActivityIndicator size="small" color={spatial.accentCyan} />
        <Text style={{ fontSize: 13, fontWeight: '700', color: spatial.textSecondary }}>
          Syncing Resource Command HUD...
        </Text>
      </SpatialGlassCard>
    );
  }

  const s = reqData.summary;
  const inv = dashData.inventorySummary;
  const openEscCount = (dashData.openEscalations ?? []).length;
  const healthyItems = Math.max(0, inv.totalItems - inv.lowStockItems - inv.outOfStockItems);
  const stockHealthPct =
    inv.totalItems > 0 ? Math.round((healthyItems / inv.totalItems) * 100) : 100;
  const activeAllocCount = (dashData.activeAllocations ?? []).length;

  const badgeTone =
    s.urgentCount > 0
      ? getRequestStatusTone('rejected', isDark)
      : getRequestStatusTone('completed', isDark);

  const openConsole = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onOpenResourceConsole();
  };

  return (
    <SpatialGlassCard isDark={isDark} highlighted>
      <LinearGradient
        colors={
          isDark
            ? ['rgba(34, 211, 238, 0.14)', 'rgba(16, 185, 129, 0.08)', 'rgba(11, 17, 32, 0)']
            : ['rgba(8, 145, 178, 0.10)', 'rgba(16, 185, 129, 0.06)', 'rgba(255, 255, 255, 0)']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: 16, gap: 13 }}>
        {/* Spatial Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1 }}>
            <LinearGradient
              colors={['#0891B2', '#10B981']}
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
              <Box size={20} color="#FFFFFF" strokeWidth={2.2} />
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
                  LOGISTICS COMMAND
                </Text>
              </View>
              <Text style={{ fontSize: 16, fontWeight: '900', color: spatial.textPrimary }}>
                Resource Management
              </Text>
            </View>
          </View>

          <FuturisticBeaconBadge
            label={s.urgentCount > 0 ? `${s.urgentCount} URGENT` : `${s.completedCount} DONE`}
            tone={badgeTone}
          />
        </View>

        {/* HUD Telemetry Split Panel */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 13,
            padding: 12,
            borderRadius: 18,
            backgroundColor: spatial.surfaceMuted,
            borderWidth: 1,
            borderColor: spatial.borderHairline,
          }}>
          <RadialTelemetryRing
            percentage={stockHealthPct}
            size={66}
            strokeWidth={6}
            centerValue={`${stockHealthPct}%`}
            centerSublabel="STOCK"
            isDark={isDark}
            gradientId="uoSummaryStockRing"
          />
          <View style={{ flex: 1, gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Layers size={13} color={spatial.accentBright} />
              <Text style={{ fontSize: 12.5, fontWeight: '800', color: spatial.textPrimary }}>
                City Depot Readiness
              </Text>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {[
                { label: `${inv.totalItems} SKUs`, color: spatial.textSecondary },
                { label: `${activeAllocCount} Custody`, color: spatial.accentCyan },
                {
                  label: `${inv.lowStockItems} Low`,
                  color: inv.lowStockItems > 0 ? spatial.warning : spatial.textMuted,
                },
              ].map((pill) => (
                <View
                  key={pill.label}
                  style={{
                    paddingHorizontal: 7,
                    paddingVertical: 3,
                    borderRadius: 8,
                    backgroundColor: isDark ? 'rgba(15, 23, 42, 0.7)' : '#FFFFFF',
                    borderWidth: 1,
                    borderColor: spatial.borderHairline,
                  }}>
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '800',
                      color: pill.color,
                      fontVariant: ['tabular-nums'],
                    }}>
                    {pill.label}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        </View>

        {/* 4 Spatial Metric Nodes */}
        <View style={{ flexDirection: 'row', gap: 7 }}>
          {[
            {
              label: 'Pending',
              value: s.pendingCount,
              color: s.pendingCount > 0 ? spatial.warning : spatial.textPrimary,
              barColor: '#F59E0B',
              Icon: ClipboardList,
            },
            {
              label: 'Approved',
              value: s.approvedCount,
              color: spatial.accentBright,
              barColor: '#10B981',
              Icon: PackageCheck,
            },
            {
              label: 'Issued',
              value: s.awaitingAckCount,
              color: spatial.accentCyan,
              barColor: '#22D3EE',
              Icon: Box,
            },
            {
              label: 'Returns',
              value: s.outstandingReturnsCount,
              color: s.outstandingReturnsCount > 0 ? spatial.danger : spatial.textPrimary,
              barColor: '#EF4444',
              Icon: RotateCcw,
            },
          ].map((tile) => (
            <View
              key={tile.label}
              style={{
                flex: 1,
                borderRadius: 14,
                backgroundColor: spatial.surfaceMuted,
                borderWidth: 1,
                borderColor: spatial.borderHairline,
                overflow: 'hidden',
              }}>
              <View style={{ height: 2.5, backgroundColor: tile.barColor, opacity: 0.85 }} />
              <View style={{ padding: 9, gap: 3 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text
                    style={{
                      fontSize: 16.5,
                      fontWeight: '900',
                      color: tile.color,
                      fontVariant: ['tabular-nums'],
                    }}>
                    {tile.value}
                  </Text>
                  <tile.Icon size={12} color={tile.color} />
                </View>
                <Text style={{ fontSize: 10, fontWeight: '700', color: spatial.textMuted }} numberOfLines={1}>
                  {tile.label}
                </Text>
              </View>
            </View>
          ))}
        </View>

        {(s.awaitingAvailabilityCount > 0 || openEscCount > 0 || inv.outOfStockItems > 0) && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
              paddingHorizontal: 11,
              paddingVertical: 8,
              borderRadius: 12,
              backgroundColor: spatial.warningSoftBg,
              borderWidth: 1,
              borderColor: isDark ? 'rgba(251, 191, 36, 0.34)' : 'rgba(217, 119, 6, 0.25)',
            }}>
            <AlertTriangle size={13} color={spatial.warning} />
            <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.warning, flex: 1 }}>
              {s.awaitingAvailabilityCount} awaiting stock · {openEscCount} escalation
              {openEscCount === 1 ? '' : 's'} · {inv.outOfStockItems} out-of-stock SKU
              {inv.outOfStockItems === 1 ? '' : 's'}
            </Text>
          </View>
        )}

        {/* Luminous Command Action */}
        <TouchableOpacity
          onPress={openConsole}
          activeOpacity={0.85}
          style={{
            borderRadius: 15,
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.22)',
          }}>
          <LinearGradient
            colors={['#0891B2', '#0D9488', '#10B981']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{
              paddingVertical: 12,
              paddingHorizontal: 16,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7,
            }}>
            <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#FFFFFF', letterSpacing: 0.2 }}>
              Launch Resource Console
            </Text>
            <ArrowUpRight size={16} color="#FFFFFF" strokeWidth={2.6} />
          </LinearGradient>
        </TouchableOpacity>
      </LinearGradient>
    </SpatialGlassCard>
  );
}
