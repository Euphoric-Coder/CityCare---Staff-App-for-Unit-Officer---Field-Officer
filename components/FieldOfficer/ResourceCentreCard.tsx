import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View, useColorScheme } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import {
  ArrowRight,
  Box,
  CheckCircle2,
  Clock,
  PackageCheck,
  RotateCcw,
} from 'lucide-react-native';
import { useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';

interface ResourceCentreCardProps {
  userId?: string;
  onOpenResourceCentre: () => void;
}

export default function ResourceCentreCard({
  userId,
  onOpenResourceCentre,
}: ResourceCentreCardProps) {
  const isDark = useColorScheme() === 'dark';

  const reqData = useQuery(
    api.resources.getFieldOfficerResourceRequests,
    userId ? { userId: userId as Id<'users'> } : 'skip'
  );

  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(56, 189, 248, 0.28)' : '#BAE6FD';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const subBorder = isDark ? '#334155' : '#E2E8F0';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  if (reqData === undefined) {
    return (
      <View
        style={{
          marginHorizontal: 16,
          marginTop: 12,
          padding: 16,
          borderRadius: 24,
          backgroundColor: cardBg,
          borderWidth: 1,
          borderColor: cardBorder,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
        }}>
        <ActivityIndicator size="small" color="#0284C7" />
        <Text style={{ fontSize: 13, fontWeight: '600', color: textMuted }}>
          Loading Field Resource Centre...
        </Text>
      </View>
    );
  }

  const summary = reqData.summary;

  const openCentre = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onOpenResourceCentre();
  };

  return (
    <View
      style={{
        marginHorizontal: 16,
        marginTop: 12,
        borderRadius: 24,
        backgroundColor: cardBg,
        borderWidth: 1,
        borderColor: cardBorder,
        overflow: 'hidden',
        shadowColor: isDark ? '#000' : '#0284C7',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: isDark ? 0.34 : 0.1,
        shadowRadius: 14,
        elevation: 5,
      }}>
      <LinearGradient
        colors={
          isDark
            ? ['rgba(2, 132, 199, 0.24)', 'rgba(13, 148, 136, 0.08)', 'rgba(15, 23, 42, 0)']
            : ['rgba(14, 165, 233, 0.12)', 'rgba(20, 184, 166, 0.05)', 'rgba(255, 255, 255, 0)']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: 16 }}>
        {/* Header Row */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1 }}>
            <LinearGradient
              colors={['#0284C7', '#0D9488']}
              style={{
                width: 40,
                height: 40,
                borderRadius: 13,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Box size={19} color="#FFFFFF" strokeWidth={2.2} />
            </LinearGradient>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15.5, fontWeight: '900', color: textPrimary }}>
                Resource Centre
              </Text>
              <Text style={{ fontSize: 11, color: textMuted }} numberOfLines={1}>
                Materials, tools, vehicles &amp; manpower requests
              </Text>
            </View>
          </View>

          {summary.readyForCollectionCount > 0 ? (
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
              <PackageCheck size={12} color={isDark ? '#6EE7B7' : '#059669'} />
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: isDark ? '#6EE7B7' : '#047857' }}>
                {summary.readyForCollectionCount} Collect Ready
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
                backgroundColor: subSurface,
                borderWidth: 1,
                borderColor: subBorder,
              }}>
              <CheckCircle2 size={12} color="#0284C7" />
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: textMuted }}>
                {summary.activeRequestsCount} Active
              </Text>
            </View>
          )}
        </View>

        {/* 4-Tile KPI Grid */}
        <View style={{ flexDirection: 'row', gap: 7, marginTop: 12 }}>
          {[
            { label: 'Active', value: summary.activeRequestsCount, color: textPrimary, Icon: Box },
            { label: 'Pending', value: summary.pendingApprovalCount, color: '#D97706', Icon: Clock },
            { label: 'Approved', value: summary.approvedCount, color: '#0D9488', Icon: PackageCheck },
            {
              label: 'Returns',
              value: summary.outstandingReturnsCount,
              color: summary.outstandingReturnsCount > 0 ? '#DC2626' : textPrimary,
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

        {summary.outstandingReturnsCount > 0 && (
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
            <RotateCcw size={13} color={isDark ? '#FCD34D' : '#B45309'} />
            <Text style={{ fontSize: 11, fontWeight: '700', color: isDark ? '#FCD34D' : '#B45309', flex: 1 }}>
              {summary.outstandingReturnsCount} item{summary.outstandingReturnsCount > 1 ? 's' : ''}{' '}
              awaiting field return or reconciliation.
            </Text>
          </View>
        )}

        <TouchableOpacity
          onPress={openCentre}
          activeOpacity={0.86}
          style={{ marginTop: 12, borderRadius: 14, overflow: 'hidden' }}>
          <LinearGradient
            colors={['#0284C7', '#0D9488']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{
              paddingVertical: 11,
              paddingHorizontal: 14,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7,
            }}>
            <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' }}>
              Open Resource Centre
            </Text>
            <ArrowRight size={15} color="#FFFFFF" strokeWidth={2.5} />
          </LinearGradient>
        </TouchableOpacity>
      </LinearGradient>
    </View>
  );
}
