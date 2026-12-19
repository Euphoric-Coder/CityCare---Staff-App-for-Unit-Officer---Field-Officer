import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View, useColorScheme } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AlertTriangle, ArrowRight, Box, PackageCheck, RotateCcw } from 'lucide-react-native';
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
  const cardBorder = isDark ? 'rgba(45, 212, 191, 0.25)' : '#CCFBF1';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const subBorder = isDark ? '#334155' : '#E2E8F0';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  if (reqData === undefined || dashData === undefined) {
    return (
      <View
        style={{
          padding: 15,
          borderRadius: 22,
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
  const openEscCount = (dashData.openEscalations ?? []).length;

  return (
    <View
      style={{
        borderRadius: 24,
        backgroundColor: cardBg,
        borderWidth: 1,
        borderColor: cardBorder,
        overflow: 'hidden',
        shadowColor: isDark ? '#000' : '#0D9488',
        shadowOffset: { width: 0, height: 5 },
        shadowOpacity: isDark ? 0.35 : 0.09,
        shadowRadius: 12,
        elevation: 4,
      }}>
      <LinearGradient
        colors={
          isDark
            ? ['rgba(13, 148, 136, 0.22)', 'rgba(2, 132, 199, 0.06)', 'rgba(15, 23, 42, 0)']
            : ['rgba(20, 184, 166, 0.12)', 'rgba(14, 165, 233, 0.04)', 'rgba(255, 255, 255, 0)']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: 15 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            <LinearGradient
              colors={['#0D9488', '#0284C7']}
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Box size={19} color="#FFFFFF" strokeWidth={2.2} />
            </LinearGradient>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '800', color: textPrimary }}>
                Resource Management
              </Text>
              <Text style={{ fontSize: 11, color: textMuted }} numberOfLines={1}>
                Approvals, reservations, equipment, manpower &amp; returns
              </Text>
            </View>
          </View>

          {s.urgentCount > 0 ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: isDark ? 'rgba(239,68,68,0.2)' : '#FEE2E2',
              }}>
              <AlertTriangle size={11} color="#DC2626" />
              <Text style={{ fontSize: 10, fontWeight: '800', color: '#DC2626' }}>
                {s.urgentCount} Urgent
              </Text>
            </View>
          ) : (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: isDark ? 'rgba(13,148,136,0.18)' : '#ECFDF5',
              }}>
              <PackageCheck size={11} color="#059669" />
              <Text style={{ fontSize: 10, fontWeight: '800', color: isDark ? '#6EE7B7' : '#047857' }}>
                {s.completedCount} Done
              </Text>
            </View>
          )}
        </View>

        <View style={{ flexDirection: 'row', gap: 7, marginTop: 12 }}>
          <View
            style={{
              flex: 1,
              padding: 8,
              borderRadius: 11,
              backgroundColor: subSurface,
              borderWidth: 1,
              borderColor: subBorder,
            }}>
            <Text style={{ fontSize: 15, fontWeight: '900', color: s.pendingCount > 0 ? '#D97706' : textPrimary }}>
              {s.pendingCount}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              Pending
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              padding: 8,
              borderRadius: 11,
              backgroundColor: subSurface,
              borderWidth: 1,
              borderColor: subBorder,
            }}>
            <Text style={{ fontSize: 15, fontWeight: '900', color: '#0D9488' }}>
              {s.approvedCount}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              Approved
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              padding: 8,
              borderRadius: 11,
              backgroundColor: subSurface,
              borderWidth: 1,
              borderColor: subBorder,
            }}>
            <Text style={{ fontSize: 15, fontWeight: '900', color: '#0284C7' }}>
              {s.awaitingAckCount}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              Issued
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              padding: 8,
              borderRadius: 11,
              backgroundColor: subSurface,
              borderWidth: 1,
              borderColor: subBorder,
            }}>
            <Text
              style={{
                fontSize: 15,
                fontWeight: '900',
                color: s.outstandingReturnsCount > 0 ? '#DC2626' : textPrimary,
              }}>
              {s.outstandingReturnsCount}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '700', color: textMuted }} numberOfLines={1}>
              Returns
            </Text>
          </View>
        </View>

        {(s.awaitingAvailabilityCount > 0 || openEscCount > 0) && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 9 }}>
            <RotateCcw size={12} color="#D97706" />
            <Text style={{ fontSize: 11, fontWeight: '700', color: isDark ? '#FCD34D' : '#B45309' }}>
              {s.awaitingAvailabilityCount} awaiting stock · {openEscCount} active shortage escalation
              {openEscCount === 1 ? '' : 's'}
            </Text>
          </View>
        )}

        <TouchableOpacity
          onPress={onOpenResourceConsole}
          activeOpacity={0.85}
          style={{ marginTop: 11, borderRadius: 13, overflow: 'hidden' }}>
          <LinearGradient
            colors={['#0D9488', '#0284C7']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{
              paddingVertical: 10.5,
              paddingHorizontal: 14,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7,
            }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#FFFFFF' }}>
              Open Resource Management Console
            </Text>
            <ArrowRight size={15} color="#FFFFFF" strokeWidth={2.5} />
          </LinearGradient>
        </TouchableOpacity>
      </LinearGradient>
    </View>
  );
}
