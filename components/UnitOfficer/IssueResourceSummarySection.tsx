import React from 'react';
import { Text, TouchableOpacity, View, useColorScheme } from 'react-native';
import { ArrowRight, Box } from 'lucide-react-native';
import { useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import { getResourceRequestStatusLabel, getUnitLabel } from 'lib/resourceConfig';

interface IssueResourceSummarySectionProps {
  issueId: Id<'issues'>;
  userId?: Id<'users'>;
  onOpenResourceConsole?: () => void;
}

export default function IssueResourceSummarySection({
  issueId,
  userId,
  onOpenResourceConsole,
}: IssueResourceSummarySectionProps) {
  const isDark = useColorScheme() === 'dark';

  const data = useQuery(
    api.resources.getIssueResourceRequests,
    userId ? { userId, issueId } : 'skip'
  );

  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const borderCol = isDark ? '#1E293B' : '#E2E8F0';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  const requests = data?.requests ?? [];
  const readiness = data?.readiness;

  return (
    <View
      style={{
        borderRadius: 20,
        backgroundColor: cardBg,
        borderWidth: 1,
        borderColor: borderCol,
        padding: 15,
        gap: 10,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 10,
              backgroundColor: isDark ? 'rgba(13,148,136,0.2)' : '#CCFBF1',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Box size={16} color="#0D9488" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14.5, fontWeight: '800', color: textPrimary }}>
              Resource Approval &amp; Utilization
            </Text>
            <Text style={{ fontSize: 11, color: textMuted }}>
              {readiness?.label ?? 'No Resources Requested'} · {requests.length} request
              {requests.length === 1 ? '' : 's'}
            </Text>
          </View>
        </View>

        {onOpenResourceConsole && (
          <TouchableOpacity
            onPress={onOpenResourceConsole}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 9,
              backgroundColor: subSurface,
            }}>
            <Text style={{ fontSize: 11, fontWeight: '800', color: '#0284C7' }}>Manage</Text>
            <ArrowRight size={13} color="#0284C7" />
          </TouchableOpacity>
        )}
      </View>

      {requests.length === 0 ? (
        <Text style={{ fontSize: 12, color: textMuted }}>
          No municipal material, equipment, or manpower requests recorded for this issue.
        </Text>
      ) : (
        requests.map((req: any) => (
          <View
            key={String(req._id)}
            style={{
              padding: 11,
              borderRadius: 13,
              backgroundColor: subSurface,
              borderWidth: 1,
              borderColor: borderCol,
              gap: 4,
            }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 12, fontWeight: '800', color: textPrimary }}>
                #{req.requestCode} (Cycle #{req.workCycle})
              </Text>
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#0D9488' }}>
                {getResourceRequestStatusLabel(req.status)}
              </Text>
            </View>
            {(req.items ?? []).map((item: any) => {
              const awaiting = Math.max(0, (item.requestedQuantity ?? 0) - (item.approvedQuantity ?? 0));
              return (
                <Text key={item.itemId} style={{ fontSize: 11.5, color: textMuted }}>
                  • {item.resourceName}: Req {item.requestedQuantity} {getUnitLabel(item.unit)} · Appr{' '}
                  {item.approvedQuantity} · Res {item.reservedQuantity ?? 0} · Iss {item.issuedQuantity} · Cons{' '}
                  {item.consumedQuantity}
                  {awaiting > 0 ? ` · Outstanding ${awaiting}` : ''}
                </Text>
              );
            })}
            {Array.isArray(req.escalations) && req.escalations.length > 0 && (
              <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#D97706', marginTop: 2 }}>
                Shortage #{req.escalations[0].escalationCode}: {req.escalations[0].statusLabel} (
                {req.escalations[0].addressedQuantity ?? 0}/{req.escalations[0].shortfallQuantity}{' '}
                addressed)
              </Text>
            )}
          </View>
        ))
      )}
    </View>
  );
}
