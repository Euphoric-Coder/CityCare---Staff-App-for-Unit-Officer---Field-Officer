import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View, useColorScheme } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import {
  AlertTriangle,
  ArrowRight,
  Box,
  CheckCircle2,
  ClipboardList,
  Layers,
  PackageCheck,
  RotateCcw,
} from 'lucide-react-native';
import { useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';

interface UnitOfficerResourceSummaryCardProps {
  userId?: Id<'users'>;
  onOpenResourceConsole: () => void;
}

export default function UnitOfficerResourceSummaryCard({
  userId,
  onOpenResourceConsole,
}: UnitOfficerResourceSummaryCardProps) {
  const isDark = useColorScheme() === 'dark';

  const reqData = useQuery(
    api.resources.getUnitOfficerResourceRequests,
    userId ? { userId } : 'skip'
  );
  const dashData = useQuery(
    api.resources.getUnitOfficerResourceDashboard,
    userId ? { userId } : 'skip'
  );

  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(45, 212, 191, 0.28)' : '#CCFBF1';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const subBorder = isDark ? '#334155' : '#E2E8F0';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  if (reqData === undefined || dashData === undefined) {
    return (
      <View
        style={{
          padding: 16,
          borderRadius: 24,
          backgroundColor: cardBg,
          borderWidth: 1,
          borderColor: cardBorder,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
        }}>
        <ActivityIndicator size="small" color="#0D9488" />
        <Text style={{ fontSize: 13, fontWeight: '600', color: textMuted }}>
          Loading Resource Management overview...
        </Text>
      </View>
    );
  }

  const s = reqData.summary;
  const inv = dashData.inventorySummary;
  const openEscCount = (dashData.openEscalations ?? []).length;
  const healthyItems = Math.max(0, inv.totalItems - inv.lowStockItems - inv.outOfStockItems);
  const stockHealthPct =
    inv.totalItems > 0 ? Math.round((healthyItems / inv.totalItems) * 100) : 100;
  const activeAllocCount = (dashData.activeAllocations ?? []).length;

  const openConsole = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onOpenResourceConsole();
  };

  return (
    <View
      style={{
        borderRadius: 24,
        backgroundColor: cardBg,
        borderWidth: 1,
        borderColor: cardBorder,
        overflow: 'hidden',
        shadowColor: isDark ? '#000' : '#0D9488',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: isDark ? 0.38 : 0.1,
        shadowRadius: 14,
        elevation: 5,
      }}>
      <LinearGradient
        colors={
          isDark
            ? ['rgba(13, 148, 136, 0.26)', 'rgba(2, 132, 199, 0.08)', 'rgba(15, 23, 42, 0)']
            : ['rgba(20, 184, 166, 0.14)', 'rgba(14, 165, 233, 0.05)', 'rgba(255, 255, 255, 0)']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: 16 }}>
        {/* Header Row */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1 }}>
            <LinearGradient
              colors={['#0D9488', '#0284C7']}
              style={{
                width: 40,
                height: 40,
                borderRadius: 13,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Box size={20} color="#FFFFFF" strokeWidth={2.2} />
            </LinearGradient>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15.5, fontWeight: '900', color: textPrimary }}>
                Resource Management
              </Text>
              <Text style={{ fontSize: 11, color: textMuted }} numberOfLines={1}>
                Approvals, depot stock, equipment &amp; returns
              </Text>
            </View>
          </View>

          {s.urgentCount > 0 ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: 999,
                backgroundColor: isDark ? 'rgba(239,68,68,0.22)' : '#FEE2E2',
                borderWidth: 1,
                borderColor: isDark ? 'rgba(248,113,113,0.4)' : '#FECACA',
              }}>
              <AlertTriangle size={12} color={isDark ? '#FCA5A5' : '#DC2626'} />
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: isDark ? '#FCA5A5' : '#DC2626' }}>
                {s.urgentCount} Urgent
              </Text>
            </View>
          ) : (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: 999,
                backgroundColor: isDark ? 'rgba(16,185,129,0.2)' : '#ECFDF5',
                borderWidth: 1,
                borderColor: isDark ? 'rgba(52,211,153,0.35)' : '#A7F3D0',
              }}>
              <CheckCircle2 size={12} color={isDark ? '#6EE7B7' : '#059669'} />
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: isDark ? '#6EE7B7' : '#047857' }}>
                {s.completedCount} Done
              </Text>
            </View>
          )}
        </View>

        {/* Depot Stock Readiness Meter */}
        <View
          style={{
            marginTop: 12,
            padding: 11,
            borderRadius: 14,
            backgroundColor: subSurface,
            borderWidth: 1,
            borderColor: subBorder,
            gap: 6,
          }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Layers size={13} color="#0D9488" />
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: textPrimary }}>
                City Stock Readiness
              </Text>
            </View>
            <Text style={{ fontSize: 11.5, fontWeight: '900', color: stockHealthPct >= 75 ? '#0D9488' : '#D97706' }}>
              {stockHealthPct}% healthy ({inv.totalItems} SKUs · {activeAllocCount} active)
            </Text>
          </View>
          <View
            style={{
              height: 6,
              borderRadius: 999,
              backgroundColor: isDark ? '#0F172A' : '#E2E8F0',
              overflow: 'hidden',
            }}>
            <LinearGradient
              colors={stockHealthPct >= 75 ? ['#10B981', '#0284C7'] : ['#F59E0B', '#DC2626']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ height: '100%', width: `${stockHealthPct}%`, borderRadius: 999 }}
            />
          </View>
        </View>

        {/* 4-Tile KPI Grid */}
        <View style={{ flexDirection: 'row', gap: 7, marginTop: 10 }}>
          {[
            {
              label: 'Pending',
              value: s.pendingCount,
              color: s.pendingCount > 0 ? '#D97706' : textPrimary,
              Icon: ClipboardList,
            },
            {
              label: 'Approved',
              value: s.approvedCount,
              color: '#0D9488',
              Icon: PackageCheck,
            },
            {
              label: 'Issued',
              value: s.awaitingAckCount,
              color: '#0284C7',
              Icon: Box,
            },
            {
              label: 'Returns',
              value: s.outstandingReturnsCount,
              color: s.outstandingReturnsCount > 0 ? '#DC2626' : textPrimary,
              Icon: RotateCcw,
            },
          ].map((tile) => (
            <View
              key={tile.label}
              style={{
                flex: 1,
                padding: 9,
                borderRadius: 12,
                backgroundColor: subSurface,
                borderWidth: 1,
                borderColor: subBorder,
                gap: 2,
              }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: '900', color: tile.color }}>
                  {tile.value}
                </Text>
                <tile.Icon size={12} color={tile.color} />
              </View>
              <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
                {tile.label}
              </Text>
            </View>
          ))}
        </View>

        {(s.awaitingAvailabilityCount > 0 || openEscCount > 0 || inv.outOfStockItems > 0) && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              marginTop: 10,
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 11,
              backgroundColor: isDark ? 'rgba(245,158,11,0.14)' : '#FFFBEB',
              borderWidth: 1,
              borderColor: isDark ? 'rgba(251,191,36,0.3)' : '#FDE68A',
            }}>
            <AlertTriangle size={13} color={isDark ? '#FCD34D' : '#B45309'} />
            <Text style={{ fontSize: 11, fontWeight: '700', color: isDark ? '#FCD34D' : '#B45309', flex: 1 }}>
              {s.awaitingAvailabilityCount} awaiting stock · {openEscCount} escalation
              {openEscCount === 1 ? '' : 's'} · {inv.outOfStockItems} out-of-stock SKU
              {inv.outOfStockItems === 1 ? '' : 's'}
            </Text>
          </View>
        )}

        <TouchableOpacity
          onPress={openConsole}
          activeOpacity={0.86}
          style={{ marginTop: 12, borderRadius: 14, overflow: 'hidden' }}>
          <LinearGradient
            colors={['#0D9488', '#0284C7']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{
              paddingVertical: 11.5,
              paddingHorizontal: 14,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7,
            }}>
            <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' }}>
              Open Resource Management Console
            </Text>
            <ArrowRight size={15} color="#FFFFFF" strokeWidth={2.5} />
          </LinearGradient>
        </TouchableOpacity>
      </LinearGradient>
    </View>
  );
}
