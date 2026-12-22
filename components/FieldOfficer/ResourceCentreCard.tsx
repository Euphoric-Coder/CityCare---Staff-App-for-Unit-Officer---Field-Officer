import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View, useColorScheme } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import {
  ArrowUpRight,
  Box,
  Clock,
  Cpu,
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

interface ResourceCentreCardProps {
  userId?: string;
  onOpenResourceCentre: () => void;
}

export default function ResourceCentreCard({
  userId,
  onOpenResourceCentre,
}: ResourceCentreCardProps) {
  const isDark = useColorScheme() === 'dark';
  const spatial = getSpatialTheme(isDark);

  const reqData = useQuery(
    api.resources.getFieldOfficerResourceRequests,
    userId ? { userId: userId as Id<'users'> } : 'skip'
  );

  if (reqData === undefined) {
    return (
      <SpatialGlassCard
        isDark={isDark}
        style={{ marginHorizontal: 16, marginTop: 12 }}
        innerStyle={{ padding: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <ActivityIndicator size="small" color={spatial.accentCyan} />
        <Text style={{ fontSize: 13, fontWeight: '700', color: spatial.textSecondary }}>
          Syncing Field Resource HUD...
        </Text>
      </SpatialGlassCard>
    );
  }

  const summary = reqData.summary;
  const totalTracked = Math.max(
    1,
    summary.activeRequestsCount + (reqData.requests?.filter((r: any) => r.status === 'completed').length ?? 0)
  );
  const readyPct = Math.round(
    ((summary.approvedCount + summary.readyForCollectionCount) / Math.max(1, summary.activeRequestsCount)) *
      100
  );
  const ringPct = summary.activeRequestsCount === 0 ? 100 : Math.min(100, readyPct);

  const beaconTone =
    summary.readyForCollectionCount > 0
      ? getRequestStatusTone('completed', isDark)
      : getRequestStatusTone('issued', isDark);

  const openCentre = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onOpenResourceCentre();
  };

  return (
    <SpatialGlassCard
      isDark={isDark}
      highlighted
      style={{ marginHorizontal: 16, marginTop: 12 }}>
      <LinearGradient
        colors={
          isDark
            ? ['rgba(14, 165, 233, 0.14)', 'rgba(16, 185, 129, 0.08)', 'rgba(11, 17, 32, 0)']
            : ['rgba(2, 132, 199, 0.09)', 'rgba(16, 185, 129, 0.06)', 'rgba(255, 255, 255, 0)']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: 16, gap: 13 }}>
        {/* Spatial Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1 }}>
            <LinearGradient
              colors={['#0284C7', '#0891B2', '#10B981']}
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
                  FIELD ASSET LINK
                </Text>
              </View>
              <Text style={{ fontSize: 16, fontWeight: '900', color: spatial.textPrimary }}>
                Resource Centre
              </Text>
            </View>
          </View>

          <FuturisticBeaconBadge
            label={
              summary.readyForCollectionCount > 0
                ? `${summary.readyForCollectionCount} COLLECT`
                : `${summary.activeRequestsCount} ACTIVE`
            }
            tone={beaconTone}
          />
        </View>

        {/* HUD Progress Strip */}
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
            percentage={ringPct}
            size={62}
            strokeWidth={6}
            centerValue={`${ringPct}%`}
            centerSublabel="READY"
            isDark={isDark}
            gradientId="foSummaryReadyRing"
          />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontSize: 12.5, fontWeight: '800', color: spatial.textPrimary }}>
              Material &amp; Equipment Pipeline
            </Text>
            <Text style={{ fontSize: 11, color: spatial.textSecondary }} numberOfLines={2}>
              {summary.readyForCollectionCount > 0
                ? `${summary.readyForCollectionCount} dispatch ready for depot pickup acknowledgement.`
                : summary.activeRequestsCount > 0
                  ? `${summary.activeRequestsCount} active request(s) across ${totalTracked} tracked dispatch cycles.`
                  : 'Browse live municipal stock or request materials directly from any issue.'}
            </Text>
          </View>
        </View>

        {/* 4 Spatial Metric Nodes */}
        <View style={{ flexDirection: 'row', gap: 7 }}>
          {[
            {
              label: 'Active',
              value: summary.activeRequestsCount,
              color: spatial.textPrimary,
              barColor: '#22D3EE',
              Icon: Box,
            },
            {
              label: 'Pending',
              value: summary.pendingApprovalCount,
              color: spatial.warning,
              barColor: '#F59E0B',
              Icon: Clock,
            },
            {
              label: 'Approved',
              value: summary.approvedCount,
              color: spatial.accentBright,
              barColor: '#10B981',
              Icon: PackageCheck,
            },
            {
              label: 'Returns',
              value: summary.outstandingReturnsCount,
              color: summary.outstandingReturnsCount > 0 ? spatial.danger : spatial.textPrimary,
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

        {summary.outstandingReturnsCount > 0 && (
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
            <RotateCcw size={13} color={spatial.warning} />
            <Text style={{ fontSize: 11, fontWeight: '700', color: spatial.warning, flex: 1 }}>
              {summary.outstandingReturnsCount} item{summary.outstandingReturnsCount > 1 ? 's' : ''}{' '}
              awaiting field return or reconciliation.
            </Text>
          </View>
        )}

        <TouchableOpacity
          onPress={openCentre}
          activeOpacity={0.85}
          style={{
            borderRadius: 15,
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.22)',
          }}>
          <LinearGradient
            colors={['#0284C7', '#0891B2', '#10B981']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{
              paddingVertical: 11.5,
              paddingHorizontal: 16,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7,
            }}>
            <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#FFFFFF', letterSpacing: 0.2 }}>
              Open Resource Centre
            </Text>
            <ArrowUpRight size={16} color="#FFFFFF" strokeWidth={2.6} />
          </LinearGradient>
        </TouchableOpacity>
      </LinearGradient>
    </SpatialGlassCard>
  );
}
