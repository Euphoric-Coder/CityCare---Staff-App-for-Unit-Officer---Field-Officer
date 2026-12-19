import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation } from '@react-navigation/native';
import {
  ArrowLeft,
  ChevronRight,
  MapPin,
  PackageCheck,
  Search,
  X,
} from 'lucide-react-native';
import { useMutation, useQuery } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import { useUser } from 'context/UserContext';
import {
  getResourceRequestStatusLabel,
  getResourceTypeLabel,
  getUnitLabel,
} from 'lib/resourceConfig';

const EMPTY_LIST: any[] = [];

const STATUS_CHIPS = [
  { key: 'all', label: 'All' },
  { key: 'issued', label: 'Ready for Collection' },
  { key: 'pending_approval', label: 'Pending Approval' },
  { key: 'approved', label: 'Approved' },
  { key: 'in_use', label: 'In Use' },
  { key: 'completed', label: 'Completed' },
] as const;

export default function FieldResourceCentreScreen() {
  const navigation = useNavigation<any>();
  const user = useUser();
  const isDark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();
  const userId = user?.id;

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [groupByIssue, setGroupByIssue] = useState<boolean>(true);
  const [viewMode, setViewMode] = useState<'requests' | 'inventory'>('requests');
  const [ackReq, setAckReq] = useState<any | null>(null);
  const [ackQtyMap, setAckQtyMap] = useState<Record<string, string>>({});
  const [ackNotes, setAckNotes] = useState('');

  const reqData = useQuery(
    api.resources.getFieldOfficerResourceRequests,
    userId ? { userId: userId as Id<'users'> } : 'skip'
  );
  const inventoryItems = useQuery(
    api.resources.getAvailableResources,
    userId ? { userId: userId as Id<'users'>, search: searchQuery.trim() || undefined } : 'skip'
  );
  const acknowledgeReceipt = useMutation(api.resources.acknowledgeResourceReceipt);

  const bgMain = isDark ? '#020617' : '#F8FAFC';
  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const borderCol = isDark ? '#1E293B' : '#E2E8F0';
  const subSurface = isDark ? '#1E293B' : '#F1F5F9';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  const requestsList = reqData?.requests ?? EMPTY_LIST;

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requestsList
      .filter((r: any) => (statusFilter === 'all' ? true : r.status === statusFilter))
      .filter((r: any) => {
        if (!q) return true;
        return (
          String(r.requestCode || '')
            .toLowerCase()
            .includes(q) ||
          String(r.issueCode || '')
            .toLowerCase()
            .includes(q) ||
          String(r.issueTitle || '')
            .toLowerCase()
            .includes(q) ||
          (r.items ?? []).some((i: any) => String(i.resourceName || '').toLowerCase().includes(q))
        );
      });
  }, [requestsList, searchQuery, statusFilter]);

  const groupedByIssue = useMemo(() => {
    const map = new Map<string, { issueId: string; issueCode: string; issueTitle: string; requests: any[] }>();
    for (const req of filteredRequests) {
      const id = String(req.issueId);
      const group = map.get(id) ?? {
        issueId: id,
        issueCode: req.issueCode,
        issueTitle: req.issueTitle || `Issue #${req.issueCode}`,
        requests: [] as any[],
      };
      group.requests.push(req);
      map.set(id, group);
    }
    return Array.from(map.values());
  }, [filteredRequests]);

  const openAckModal = (req: any) => {
    const init: Record<string, string> = {};
    for (const item of req.items ?? []) {
      if ((item.issuedQuantity ?? 0) > (item.receivedQuantity ?? 0)) {
        init[item.itemId] = String(item.issuedQuantity);
      }
    }
    setAckQtyMap(init);
    setAckNotes('');
    setAckReq(req);
  };

  const renderRequestCard = (req: any) => {
    const canAck = (req.items ?? []).some(
      (i: any) => (i.issuedQuantity ?? 0) > (i.receivedQuantity ?? 0)
    );
    return (
      <View
        key={String(req._id)}
        style={{
          padding: 13,
          borderRadius: 16,
          backgroundColor: cardBg,
          borderWidth: 1,
          borderColor: req.urgency === 'urgent' ? '#F59E0B' : borderCol,
          gap: 8,
        }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
            <Text style={{ fontSize: 13, fontWeight: '900', color: textPrimary }}>
              #{req.requestCode}
            </Text>
            {req.urgency === 'urgent' && (
              <Text style={{ fontSize: 10, fontWeight: '800', color: '#DC2626' }}>URGENT</Text>
            )}
          </View>
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 999,
              backgroundColor: isDark ? 'rgba(13,148,136,0.2)' : '#CCFBF1',
            }}>
            <Text style={{ fontSize: 10, fontWeight: '800', color: isDark ? '#5EEAD4' : '#0F766E' }}>
              {getResourceRequestStatusLabel(req.status)}
            </Text>
          </View>
        </View>

        {!groupByIssue && (
          <Text style={{ fontSize: 12, fontWeight: '700', color: '#0284C7' }} numberOfLines={1}>
            #{req.issueCode} · {req.issueTitle}
          </Text>
        )}

        {(req.items ?? []).map((item: any) => (
          <Text key={item.itemId} style={{ fontSize: 12, color: textPrimary }}>
            • {item.resourceName}: Req {item.requestedQuantity} {getUnitLabel(item.unit)} (Appr{' '}
            {item.approvedQuantity}, Iss {item.issuedQuantity}, Rec {item.receivedQuantity})
          </Text>
        ))}

        {req.collectionLocation && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <MapPin size={12} color="#0284C7" />
            <Text style={{ fontSize: 11, fontWeight: '700', color: '#0284C7' }}>
              Collect at: {req.collectionLocation}
            </Text>
          </View>
        )}

        <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
          {canAck && (
            <TouchableOpacity
              onPress={() => openAckModal(req)}
              style={{
                flex: 1,
                paddingVertical: 8,
                borderRadius: 10,
                backgroundColor: '#0284C7',
                alignItems: 'center',
              }}>
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#FFFFFF' }}>
                Acknowledge Receipt
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={() => navigation.navigate('FieldIssueDetail', { issueId: String(req.issueId) })}
            style={{
              flex: 1,
              paddingVertical: 8,
              borderRadius: 10,
              backgroundColor: subSurface,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
            }}>
            <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0D9488' }}>
              Open Issue
            </Text>
            <ChevronRight size={14} color="#0D9488" />
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: bgMain }} edges={['top']}>
      <LinearGradient
        colors={isDark ? ['#0F172A', '#0C4A6E'] : ['#0284C7', '#0D9488']}
        style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              backgroundColor: 'rgba(255,255,255,0.16)',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <ArrowLeft size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 17, fontWeight: '900', color: '#FFFFFF' }}>
              Field Resource Centre
            </Text>
            <Text style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.85)' }}>
              Track requests, collections, returns &amp; city availability
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 6 }}>
          <TouchableOpacity
            onPress={() => setViewMode('requests')}
            style={{
              flex: 1,
              paddingVertical: 8,
              borderRadius: 10,
              backgroundColor: viewMode === 'requests' ? '#FFFFFF' : 'rgba(255,255,255,0.16)',
              alignItems: 'center',
            }}>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '800',
                color: viewMode === 'requests' ? '#0284C7' : '#FFFFFF',
              }}>
              My Requests ({requestsList.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setViewMode('inventory')}
            style={{
              flex: 1,
              paddingVertical: 8,
              borderRadius: 10,
              backgroundColor: viewMode === 'inventory' ? '#FFFFFF' : 'rgba(255,255,255,0.16)',
              alignItems: 'center',
            }}>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '800',
                color: viewMode === 'inventory' ? '#0D9488' : '#FFFFFF',
              }}>
              City Availability ({inventoryItems?.length ?? 0})
            </Text>
          </TouchableOpacity>
        </View>
      </LinearGradient>

      <ScrollView
        contentContainerStyle={{
          padding: 16,
          gap: 12,
          paddingBottom: Math.max(28, insets.bottom + 16),
        }}>
        {/* Search Input */}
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
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search request code, issue, or resource name..."
            placeholderTextColor={textMuted}
            style={{ flex: 1, paddingVertical: 10, color: textPrimary, fontSize: 13 }}
          />
        </View>

        {viewMode === 'requests' ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {STATUS_CHIPS.map((c) => {
                  const active = statusFilter === c.key;
                  return (
                    <TouchableOpacity
                      key={c.key}
                      onPress={() => setStatusFilter(c.key)}
                      style={{
                        paddingHorizontal: 11,
                        paddingVertical: 6,
                        borderRadius: 999,
                        backgroundColor: active ? '#0284C7' : cardBg,
                        borderWidth: 1,
                        borderColor: active ? '#0284C7' : borderCol,
                      }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: active ? '#FFFFFF' : textPrimary,
                        }}>
                        {c.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            <TouchableOpacity
              onPress={() => setGroupByIssue((g) => !g)}
              style={{
                alignSelf: 'flex-start',
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 9,
                backgroundColor: subSurface,
              }}>
              <Text style={{ fontSize: 11, fontWeight: '700', color: textPrimary }}>
                {groupByIssue ? 'Grouping: By Issue' : 'Grouping: Flat Timeline'} (tap to switch)
              </Text>
            </TouchableOpacity>

            {reqData === undefined ? (
              <ActivityIndicator size="large" color="#0284C7" style={{ marginTop: 24 }} />
            ) : filteredRequests.length === 0 ? (
              <View style={{ padding: 24, borderRadius: 18, backgroundColor: cardBg, alignItems: 'center', gap: 8 }}>
                <PackageCheck size={28} color={textMuted} />
                <Text style={{ fontSize: 14, fontWeight: '800', color: textPrimary }}>
                  No Matching Resource Requests
                </Text>
                <Text style={{ fontSize: 12, color: textMuted, textAlign: 'center' }}>
                  Open any assigned issue to request materials, equipment, vehicles, or manpower.
                </Text>
              </View>
            ) : groupByIssue ? (
              groupedByIssue.map((grp) => (
                <View key={grp.issueId} style={{ gap: 8 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0284C7' }}>
                    #{grp.issueCode} · {grp.issueTitle}
                  </Text>
                  {grp.requests.map(renderRequestCard)}
                </View>
              ))
            ) : (
              filteredRequests.map(renderRequestCard)
            )}
          </>
        ) : (
          <View style={{ gap: 8 }}>
            {(inventoryItems ?? []).map((inv: any) => (
              <View
                key={String(inv._id)}
                style={{
                  padding: 13,
                  borderRadius: 15,
                  backgroundColor: cardBg,
                  borderWidth: 1,
                  borderColor: borderCol,
                  gap: 4,
                }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '800', color: textPrimary }}>
                    {inv.resourceName}
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '900',
                      color: inv.availableQuantity > 0 ? '#0D9488' : '#DC2626',
                    }}>
                    {inv.availableQuantity} {getUnitLabel(inv.unit)} avail
                  </Text>
                </View>
                <Text style={{ fontSize: 11.5, color: textMuted }}>
                  {inv.resourceCode} · {getResourceTypeLabel(inv.resourceType)} · {inv.storageLocation}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Receipt Acknowledgement Modal */}
      <Modal
        visible={Boolean(ackReq)}
        transparent
        animationType="slide"
        onRequestClose={() => setAckReq(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.6)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: cardBg, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18, gap: 12 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 15.5, fontWeight: '900', color: textPrimary }}>
                Acknowledge Receipt (#{ackReq?.requestCode})
              </Text>
              <TouchableOpacity onPress={() => setAckReq(null)}>
                <X size={20} color={textPrimary} />
              </TouchableOpacity>
            </View>
            {(ackReq?.items ?? [])
              .filter((i: any) => (i.issuedQuantity ?? 0) > 0)
              .map((item: any) => (
                <View key={item.itemId} style={{ padding: 10, borderRadius: 11, backgroundColor: subSurface, gap: 5 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: textPrimary }}>
                    {item.resourceName} (Issued: {item.issuedQuantity} {getUnitLabel(item.unit)})
                  </Text>
                  <TextInput
                    value={ackQtyMap[item.itemId] ?? ''}
                    onChangeText={(v) => setAckQtyMap((p) => ({ ...p, [item.itemId]: v }))}
                    keyboardType="number-pad"
                    style={{ padding: 8, borderRadius: 8, backgroundColor: cardBg, color: textPrimary, fontWeight: '800' }}
                  />
                </View>
              ))}
            <TextInput
              value={ackNotes}
              onChangeText={setAckNotes}
              placeholder="Receipt notes..."
              placeholderTextColor={textMuted}
              style={{ padding: 10, borderRadius: 10, backgroundColor: subSurface, color: textPrimary }}
            />
            <TouchableOpacity
              onPress={() => {
                if (!userId || !ackReq) return;
                const receipts = (ackReq.items ?? [])
                  .filter((i: any) => ackQtyMap[i.itemId] !== undefined)
                  .map((i: any) => ({
                    itemId: i.itemId,
                    receivedQuantity: Math.max(0, Math.round(Number(ackQtyMap[i.itemId]))),
                  }));
                void acknowledgeReceipt({
                  userId: userId as Id<'users'>,
                  requestId: ackReq._id,
                  receipts,
                  notes: ackNotes.trim() || undefined,
                })
                  .then(() => setAckReq(null))
                  .catch((err) => Alert.alert('Receipt Error', err?.message || 'Unable to confirm receipt.'));
              }}
              style={{ paddingVertical: 12, borderRadius: 12, backgroundColor: '#0284C7', alignItems: 'center' }}>
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' }}>Confirm Receipt</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
