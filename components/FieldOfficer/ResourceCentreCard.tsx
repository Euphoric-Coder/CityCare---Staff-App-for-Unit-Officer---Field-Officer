import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View, useColorScheme } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowRight, Box, PackageCheck, RotateCcw } from 'lucide-react-native';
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
  const cardBorder = isDark ? 'rgba(56, 189, 248, 0.24)' : '#E0F2FE';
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
          padding: 15,
          borderRadius: 22,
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
        shadowOffset: { width: 0, height: 5 },
        shadowOpacity: isDark ? 0.3 : 0.08,
        shadowRadius: 12,
        elevation: 4,
      }}>
      <LinearGradient
        colors={
          isDark
            ? ['rgba(2, 132, 199, 0.2)', 'rgba(13, 148, 136, 0.05)', 'rgba(15, 23, 42, 0)']
            : ['rgba(14, 165, 233, 0.1)', 'rgba(20, 184, 166, 0.03)', 'rgba(255, 255, 255, 0)']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: 15 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            <LinearGradient
              colors={['#0284C7', '#0D9488']}
              style={{
                width: 36,
                height: 36,
                borderRadius: 11,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Box size={18} color="#FFFFFF" strokeWidth={2.2} />
            </LinearGradient>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '800', color: textPrimary }}>
                Resource Centre
              </Text>
              <Text style={{ fontSize: 11, color: textMuted }} numberOfLines={1}>
                Materials, tools, vehicles &amp; manpower requests
              </Text>
            </View>
          </View>

          {summary.readyForCollectionCount > 0 && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: isDark ? 'rgba(16,185,129,0.18)' : '#ECFDF5',
              }}>
              <PackageCheck size={11} color="#059669" />
              <Text style={{ fontSize: 10, fontWeight: '800', color: isDark ? '#6EE7B7' : '#047857' }}>
                {summary.readyForCollectionCount} Ready
              </Text>
            </View>
          )}
        </View>

        <View style={{ flexDirection: 'row', gap: 7, marginTop: 11 }}>
          <View
            style={{
              flex: 1,
              paddingVertical: 7,
              paddingHorizontal: 8,
              borderRadius: 11,
              backgroundColor: subSurface,
              borderWidth: 1,
              borderColor: subBorder,
            }}>
            <Text style={{ fontSize: 15, fontWeight: '900', color: textPrimary }}>
              {summary.activeRequestsCount}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              Active
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              paddingVertical: 7,
              paddingHorizontal: 8,
              borderRadius: 11,
              backgroundColor: subSurface,
              borderWidth: 1,
              borderColor: subBorder,
            }}>
            <Text style={{ fontSize: 15, fontWeight: '900', color: '#D97706' }}>
              {summary.pendingApprovalCount}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              Pending
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              paddingVertical: 7,
              paddingHorizontal: 8,
              borderRadius: 11,
              backgroundColor: subSurface,
              borderWidth: 1,
              borderColor: subBorder,
            }}>
            <Text style={{ fontSize: 15, fontWeight: '900', color: '#0D9488' }}>
              {summary.approvedCount}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              Approved
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              paddingVertical: 7,
              paddingHorizontal: 8,
              borderRadius: 11,
              backgroundColor: subSurface,
              borderWidth: 1,
              borderColor: subBorder,
            }}>
            <Text
              style={{
                fontSize: 15,
                fontWeight: '900',
                color: summary.outstandingReturnsCount > 0 ? '#DC2626' : textPrimary,
              }}>
              {summary.outstandingReturnsCount}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              Returns
            </Text>
          </View>
        </View>

        {summary.outstandingReturnsCount > 0 && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8 }}>
            <RotateCcw size={12} color="#D97706" />
            <Text style={{ fontSize: 11, fontWeight: '700', color: isDark ? '#FCD34D' : '#B45309' }}>
              {summary.outstandingReturnsCount} item{summary.outstandingReturnsCount > 1 ? 's' : ''}{' '}
              awaiting field return or reconciliation.
            </Text>
          </View>
        )}

        <TouchableOpacity
          onPress={onOpenResourceCentre}
          activeOpacity={0.85}
          style={{ marginTop: 11, borderRadius: 13, overflow: 'hidden' }}>
          <LinearGradient
            colors={['#0284C7', '#0D9488']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{
              paddingVertical: 10,
              paddingHorizontal: 14,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7,
            }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#FFFFFF' }}>
              Open Resource Centre
            </Text>
            <ArrowRight size={15} color="#FFFFFF" strokeWidth={2.5} />
          </LinearGradient>
        </TouchableOpacity>
      </LinearGradient>
    </View>
  );
}
