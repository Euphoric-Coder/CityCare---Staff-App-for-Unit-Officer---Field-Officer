import React from 'react';
import { View, Text, TouchableOpacity, Image, Modal, ScrollView, StyleSheet } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Globe,
  MapPin,
  CircleCheck as CheckCircle2,
  CircleX as XCircle,
  Tag,
  ShieldCheck,
  ArrowLeft,
  Info,
  Clock,
  FileText,
  ImageIcon,
  Quote,
} from 'lucide-react-native';
import { PublicIssue } from '../../lib/types';
import { formatIssueCategoryLabel, getIssueStatusPresentation } from '../../lib/issueStatus';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface PublicPreviewModalProps {
  issue: PublicIssue;
  isDark: boolean;
  onClose: () => void;
}

const CATEGORY_COLORS: Record<
  string,
  {
    color: string;
    darkColor: string;
    bg: string;
    darkBg: string;
    border: string;
    darkBorder: string;
  }
> = {
  pothole: {
    color: '#B45309',
    darkColor: '#FBBF24',
    bg: '#FEF3C7',
    darkBg: '#2E1E08',
    border: '#FCD34D',
    darkBorder: '#78350F',
  },
  street_light: {
    color: '#A16207',
    darkColor: '#FDE047',
    bg: '#FEF9C3',
    darkBg: '#2B2107',
    border: '#FDE047',
    darkBorder: '#713F12',
  },
  electricity: {
    color: '#A16207',
    darkColor: '#FDE047',
    bg: '#FEF9C3',
    darkBg: '#2B2107',
    border: '#FDE047',
    darkBorder: '#713F12',
  },
  waste_management: {
    color: '#15803D',
    darkColor: '#4ADE80',
    bg: '#DCFCE7',
    darkBg: '#0E2E1C',
    border: '#86EFAC',
    darkBorder: '#166534',
  },
  solid_waste: {
    color: '#15803D',
    darkColor: '#4ADE80',
    bg: '#DCFCE7',
    darkBg: '#0E2E1C',
    border: '#86EFAC',
    darkBorder: '#166534',
  },
  sanitation: {
    color: '#15803D',
    darkColor: '#4ADE80',
    bg: '#DCFCE7',
    darkBg: '#0E2E1C',
    border: '#86EFAC',
    darkBorder: '#166534',
  },
  water_supply: {
    color: '#1D4ED8',
    darkColor: '#60A5FA',
    bg: '#DBEAFE',
    darkBg: '#122442',
    border: '#93C5FD',
    darkBorder: '#1E40AF',
  },
  water: {
    color: '#1D4ED8',
    darkColor: '#60A5FA',
    bg: '#DBEAFE',
    darkBg: '#122442',
    border: '#93C5FD',
    darkBorder: '#1E40AF',
  },
  drainage: {
    color: '#0369A1',
    darkColor: '#38BDF8',
    bg: '#E0F2FE',
    darkBg: '#0C263B',
    border: '#7DD3FC',
    darkBorder: '#075985',
  },
  road_repair: {
    color: '#BE185D',
    darkColor: '#F472B6',
    bg: '#FCE7F3',
    darkBg: '#361024',
    border: '#F9A8D4',
    darkBorder: '#9D174D',
  },
  road: {
    color: '#B45309',
    darkColor: '#FBBF24',
    bg: '#FEF3C7',
    darkBg: '#2E1E08',
    border: '#FCD34D',
    darkBorder: '#78350F',
  },
  park_maintenance: {
    color: '#047857',
    darkColor: '#34D399',
    bg: '#D1FAE5',
    darkBg: '#072C22',
    border: '#6EE7B7',
    darkBorder: '#065F46',
  },
  public_safety: {
    color: '#B91C1C',
    darkColor: '#F87171',
    bg: '#FEE2E2',
    darkBg: '#351013',
    border: '#FCA5A5',
    darkBorder: '#991B1B',
  },
  public_health: {
    color: '#047857',
    darkColor: '#34D399',
    bg: '#D1FAE5',
    darkBg: '#072C22',
    border: '#6EE7B7',
    darkBorder: '#065F46',
  },
};

function formatDate(dateStr?: string) {
  if (!dateStr) return 'N/A';
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function PublicPreviewModal({ issue, isDark, onClose }: PublicPreviewModalProps) {
  const insets = useSafeAreaInsets();
  const normalizedCatKey = (issue.category || 'other')
    .toString()
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const catMeta = CATEGORY_COLORS[normalizedCatKey] ?? CATEGORY_COLORS.pothole;
  const categoryLabel = formatIssueCategoryLabel(issue.category);

  const hasBeforeImg = issue.before_images?.length > 0;
  const hasAfterImg = issue.after_images?.length > 0;

  const statusMeta = getIssueStatusPresentation(issue.status);
  const isRejected = statusMeta.key === 'rejected';
  const isCompletedPositive = ['resolved', 'closed', 'verified'].includes(statusMeta.key);
  const StatusIcon = isRejected ? XCircle : isCompletedPositive ? CheckCircle2 : Clock;
  const statusColor = isDark ? statusMeta.textDark : statusMeta.textLight;
  const statusBg = isDark ? statusMeta.bgDark : statusMeta.bgLight;
  const statusBorder = isDark ? statusMeta.borderDark : statusMeta.borderLight;

  const modalSurfaceColor = isDark ? '#020617' : '#F8FAFC';
  const bgGradient: [string, string, ...string[]] = isDark
    ? ['#020617', '#0F172A', '#020617']
    : ['#F8FAFC', '#F1F5F9', '#F8FAFC'];
  const headerGradient: [string, string, ...string[]] = isDark
    ? ['#0F766E', '#064E3B']
    : ['#0F766E', '#047857'];

  return (
    <Modal
      visible
      animationType="slide"
      transparent={false}
      statusBarTranslucent
      presentationStyle="fullScreen"
      onRequestClose={onClose}>
      <StatusBar style="light" />
      <View style={{ flex: 1, backgroundColor: modalSurfaceColor }}>
        <LinearGradient colors={bgGradient} style={{ flex: 1 }}>
          {/* Public portal header */}
          <LinearGradient
            colors={headerGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.portalHeader, { paddingTop: Math.max(insets.top + 12, 24) }]}>
            {/* Decorative Circle Accents */}
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { overflow: 'hidden', opacity: 0.22 }]}>
              <View
                style={{
                  position: 'absolute',
                  left: -64,
                  top: -64,
                  width: 192,
                  height: 192,
                  borderRadius: 96,
                  backgroundColor: '#5EEAD4',
                }}
              />
              <View
                style={{
                  position: 'absolute',
                  right: -64,
                  bottom: -24,
                  width: 192,
                  height: 192,
                  borderRadius: 96,
                  backgroundColor: '#34D399',
                }}
              />
              <View
                style={{
                  position: 'absolute',
                  left: '45%',
                  top: -20,
                  width: 128,
                  height: 128,
                  borderRadius: 64,
                  backgroundColor: '#22D3EE',
                  opacity: 0.55,
                }}
              />
            </View>

            {/* Header Controls */}
            <View style={styles.headerTopRow}>
              <TouchableOpacity
                onPress={onClose}
                activeOpacity={0.75}
                style={styles.headerLeft}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                <View style={styles.backIconContainer}>
                  <ArrowLeft color="#FFFFFF" size={18} strokeWidth={2.5} />
                </View>
                <Text style={styles.exitText}>Exit Preview</Text>
              </TouchableOpacity>

              <View style={styles.portalBadge}>
                <Globe color="#A7F3D0" size={14} strokeWidth={2.5} />
                <Text style={styles.portalBadgeText}>Public Portal</Text>
              </View>
            </View>
          </LinearGradient>

          <ScrollView
            style={{ flex: 1, backgroundColor: 'transparent' }}
            showsVerticalScrollIndicator={false}
            bounces={true}
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 24, 48) }}>
            {/* Main Content Container */}
            <View className="px-5 pt-7">
              {/* Meta Tags Row */}
              <View style={styles.metaRow}>
                <View
                  style={[
                    styles.metaPill,
                    {
                      backgroundColor: statusBg,
                      borderColor: statusBorder,
                    },
                  ]}>
                  <StatusIcon color={statusColor} size={13} strokeWidth={2.5} />
                  <Text style={[styles.metaPillText, { color: statusColor }]}>
                    {statusMeta.label}
                  </Text>
                </View>

                <View
                  style={[
                    styles.metaPill,
                    {
                      backgroundColor: isDark ? catMeta.darkBg : catMeta.bg,
                      borderColor: isDark ? catMeta.darkBorder : catMeta.border,
                    },
                  ]}>
                  <Tag
                    color={isDark ? catMeta.darkColor : catMeta.color}
                    size={12}
                    strokeWidth={2.5}
                  />
                  <Text
                    style={[
                      styles.metaPillText,
                      { color: isDark ? catMeta.darkColor : catMeta.color },
                    ]}>
                    {categoryLabel}
                  </Text>
                </View>

                <View
                  style={[
                    styles.metaPill,
                    {
                      backgroundColor: isDark ? '#1E293B' : '#FFFFFF',
                      borderColor: isDark ? '#334155' : '#CBD5E1',
                    },
                  ]}>
                  <Text style={[styles.metaPillText, { color: isDark ? '#CBD5E1' : '#475569' }]}>
                    ID: {issue.original_issue_id}
                  </Text>
                </View>
              </View>

              {/* Title */}
              <Text
                style={{ backgroundColor: 'transparent' }}
                className="mb-5 text-[26px] font-black leading-[33px] tracking-tight text-slate-900 dark:text-white">
                {issue.title}
              </Text>

              {/* Location */}
              <View className="mb-8 flex-row items-center gap-3">
                <View
                  style={{
                    backgroundColor: isDark ? '#1E1B4B' : '#E0E7FF',
                    borderRadius: 9999,
                    padding: 10,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <MapPin color={isDark ? '#818CF8' : '#6366F1'} size={16} strokeWidth={2.5} />
                </View>
                <Text
                  style={{ backgroundColor: 'transparent' }}
                  className="flex-1 text-[15px] font-bold leading-[22px] text-slate-700 dark:text-slate-300">
                  {issue.ward} · {issue.location}
                </Text>
              </View>

              {/* Original Description */}
              {issue.description ? (
                <View className="relative mb-9">
                  <View className="mb-3 flex-row items-center gap-2">
                    <FileText color={isDark ? '#94A3B8' : '#64748B'} size={15} strokeWidth={2.5} />
                    <Text className="text-[12px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
                      Citizen Report
                    </Text>
                  </View>

                  <View
                    style={{
                      position: 'relative',
                      overflow: 'hidden',
                      borderRadius: 24,
                      borderWidth: 1,
                      borderColor: isDark ? '#1E293B' : '#E2E8F0',
                      backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                      padding: 22,
                    }}>
                    {/* Subtle watermark quote icon */}
                    <View
                      pointerEvents="none"
                      style={{
                        position: 'absolute',
                        right: -12,
                        top: -12,
                        opacity: isDark ? 0.08 : 0.05,
                      }}>
                      <Quote size={80} color={isDark ? '#FFFFFF' : '#000000'} />
                    </View>
                    <Text
                      style={{ backgroundColor: 'transparent' }}
                      className="relative z-10 text-[16px] font-medium italic leading-[27px] text-slate-700 dark:text-slate-200">
                      "{issue.description}"
                    </Text>
                  </View>
                </View>
              ) : null}

              {/* Timeline */}
              <View className="mb-9">
                <View className="mb-4 flex-row items-center gap-2">
                  <Clock color={isDark ? '#94A3B8' : '#64748B'} size={15} strokeWidth={2.5} />
                  <Text className="text-[12px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
                    Issue Timeline
                  </Text>
                </View>

                <View
                  style={{
                    borderRadius: 24,
                    borderWidth: 1,
                    borderColor: isDark ? '#1E293B' : '#E2E8F0',
                    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                    padding: 22,
                  }}>
                  {/* Created */}
                  <View style={styles.timelineRow}>
                    <View style={styles.timelineRail}>
                      <View
                        style={[
                          styles.timelineNode,
                          { backgroundColor: isDark ? '#1E293B' : '#F1F5F9' },
                        ]}>
                        <View
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: 5,
                            backgroundColor: isDark ? '#64748B' : '#94A3B8',
                          }}
                        />
                      </View>
                      <View
                        style={[
                          styles.timelineConnector,
                          { backgroundColor: isDark ? '#334155' : '#E2E8F0' },
                        ]}
                      />
                    </View>
                    <View style={styles.timelineBody}>
                      <Text className="text-[14px] font-black text-slate-800 dark:text-slate-100">
                        Reported by Citizen
                      </Text>
                      <Text className="mt-1 text-[13px] font-semibold text-slate-500 dark:text-slate-400">
                        {formatDate(issue.created_at)}
                      </Text>
                    </View>
                  </View>

                  {/* Reviewed/Moderated */}
                  <View style={styles.timelineRow}>
                    <View style={styles.timelineRail}>
                      <View
                        style={[
                          styles.timelineNode,
                          {
                            backgroundColor: isDark ? '#172554' : '#EFF6FF',
                            borderWidth: 1,
                            borderColor: isDark ? '#1E40AF' : '#DBEAFE',
                          },
                        ]}>
                        <View
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: 5,
                            backgroundColor: '#3B82F6',
                          }}
                        />
                      </View>
                      <View
                        style={[
                          styles.timelineConnector,
                          { backgroundColor: isDark ? '#334155' : '#E2E8F0' },
                        ]}
                      />
                    </View>
                    <View style={styles.timelineBody}>
                      <Text className="text-[14px] font-black text-slate-800 dark:text-slate-100">
                        Reviewed by {issue.moderated_by || 'Unit Officer'}
                      </Text>
                      <Text className="mt-1 text-[13px] font-semibold text-slate-500 dark:text-slate-400">
                        {formatDate(issue.reviewed_at || issue.moderated_at)}
                      </Text>
                    </View>
                  </View>

                  {/* Final / Current Resolution Step */}
                  <View style={[styles.timelineRow, { minHeight: 0 }]}>
                    <View style={styles.timelineRail}>
                      <View
                        style={[
                          styles.timelineNode,
                          {
                            backgroundColor: statusBg,
                            borderWidth: 1,
                            borderColor: statusBorder,
                          },
                        ]}>
                        <StatusIcon color={statusColor} size={14} strokeWidth={2.5} />
                      </View>
                    </View>
                    <View style={[styles.timelineBody, { paddingBottom: 0 }]}>
                      <Text
                        style={{ color: statusColor, backgroundColor: 'transparent' }}
                        className="text-[14px] font-black">
                        {statusMeta.label}
                        {isRejected || isCompletedPositive
                          ? ` by ${issue.resolved_by || 'Field Officer'}`
                          : ''}
                      </Text>
                      <Text className="mt-1 text-[13px] font-semibold text-slate-500 dark:text-slate-400">
                        {formatDate(issue.resolved_date)}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              {/* Evidence Gallery */}
              {(hasBeforeImg || hasAfterImg) && (
                <View className="mb-9">
                  <View className="mb-4 flex-row items-center gap-2">
                    <ImageIcon color={isDark ? '#94A3B8' : '#64748B'} size={15} strokeWidth={2.5} />
                    <Text className="text-[12px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
                      Evidence Gallery
                    </Text>
                  </View>

                  <View className="flex-row gap-4">
                    {hasBeforeImg && (
                      <View
                        style={{
                          flex: 1,
                          height: 180,
                          overflow: 'hidden',
                          borderRadius: 22,
                          borderWidth: 1,
                          borderColor: isDark ? '#1E293B' : '#E2E8F0',
                          backgroundColor: isDark ? '#0F172A' : '#F1F5F9',
                        }}>
                        <Image
                          source={{ uri: issue.before_images[0] }}
                          style={{ width: '100%', height: '100%' }}
                          resizeMode="cover"
                        />
                        <LinearGradient
                          colors={['transparent', 'rgba(0,0,0,0.8)']}
                          style={StyleSheet.absoluteFill}
                          locations={[0.4, 1]}
                        />
                        <View
                          style={{
                            position: 'absolute',
                            bottom: 12,
                            left: 12,
                            borderRadius: 9999,
                            borderWidth: 1,
                            borderColor: 'rgba(255,255,255,0.28)',
                            backgroundColor: 'rgba(15,23,42,0.72)',
                            paddingHorizontal: 12,
                            paddingVertical: 5,
                          }}>
                          <Text className="text-[10px] font-black tracking-widest text-white">
                            BEFORE
                          </Text>
                        </View>
                      </View>
                    )}
                    {hasAfterImg && (
                      <View
                        style={{
                          flex: 1,
                          height: 180,
                          overflow: 'hidden',
                          borderRadius: 22,
                          borderWidth: 1,
                          borderColor: isDark ? '#1E293B' : '#E2E8F0',
                          backgroundColor: isDark ? '#0F172A' : '#F1F5F9',
                        }}>
                        <Image
                          source={{ uri: issue.after_images[0] }}
                          style={{ width: '100%', height: '100%' }}
                          resizeMode="cover"
                        />
                        <LinearGradient
                          colors={['transparent', 'rgba(4,120,87,0.8)']}
                          style={StyleSheet.absoluteFill}
                          locations={[0.4, 1]}
                        />
                        <View
                          style={{
                            position: 'absolute',
                            bottom: 12,
                            right: 12,
                            borderRadius: 9999,
                            borderWidth: 1,
                            borderColor: 'rgba(167,243,208,0.4)',
                            backgroundColor: 'rgba(6,78,59,0.78)',
                            paddingHorizontal: 12,
                            paddingVertical: 5,
                          }}>
                          <Text className="text-[10px] font-black tracking-widest text-white">
                            AFTER
                          </Text>
                        </View>
                      </View>
                    )}
                  </View>
                </View>
              )}

              {/* Official Summary (Public Note) */}
              <View
                style={{
                  marginBottom: 32,
                  overflow: 'hidden',
                  borderRadius: 24,
                  borderWidth: 1,
                  borderColor: isDark ? '#1E293B' : '#E2E8F0',
                  backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                }}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    borderBottomWidth: 1,
                    paddingHorizontal: 22,
                    paddingVertical: 16,
                    borderColor: isDark ? '#1E293B' : '#E2E8F0',
                    backgroundColor: isDark ? '#131D31' : '#F8FAFC',
                  }}>
                  <View
                    style={{
                      borderRadius: 9999,
                      padding: 6,
                      backgroundColor: isDark ? '#072C22' : '#D1FAE5',
                    }}>
                    <Info color={isDark ? '#34D399' : '#059669'} size={16} strokeWidth={2.5} />
                  </View>
                  <Text className="text-[14px] font-black uppercase tracking-widest text-slate-800 dark:text-slate-100">
                    Public Summary
                  </Text>
                </View>

                <View style={{ padding: 22 }}>
                  {isRejected && issue.rejection_reason ? (
                    <View
                      style={{
                        marginBottom: 18,
                        borderRadius: 18,
                        borderWidth: 1,
                        borderColor: isDark ? '#7F1D1D' : '#FECACA',
                        backgroundColor: isDark ? '#2B1014' : '#FEF2F2',
                        padding: 18,
                      }}>
                      <Text className="mb-1.5 text-[11px] font-black uppercase tracking-widest text-red-600 dark:text-red-400">
                        Rejection Reason
                      </Text>
                      <Text className="text-[15px] font-bold leading-6 text-red-900 dark:text-red-200">
                        {issue.rejection_reason}
                      </Text>
                    </View>
                  ) : null}
                  <Text
                    style={{ backgroundColor: 'transparent' }}
                    className="text-[16px] font-medium leading-[27px] text-slate-700 dark:text-slate-200">
                    {issue.summary || 'No public summary note has been added yet.'}
                  </Text>
                </View>
              </View>

              {/* Privacy notice */}
              <View
                style={{
                  marginBottom: 32,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 14,
                  borderRadius: 20,
                  borderWidth: 1,
                  borderColor: isDark ? '#1E293B' : '#DBEAFE',
                  backgroundColor: isDark ? '#0F172A' : '#EFF6FF',
                  paddingHorizontal: 18,
                  paddingVertical: 15,
                }}>
                <View
                  style={{
                    borderRadius: 9999,
                    padding: 8,
                    backgroundColor: isDark ? '#1E293B' : '#DBEAFE',
                  }}>
                  <ShieldCheck color={isDark ? '#93C5FD' : '#2563EB'} size={16} strokeWidth={2.5} />
                </View>
                <Text
                  style={{ backgroundColor: 'transparent' }}
                  className="flex-1 text-[12px] font-semibold leading-[18px] text-slate-600 dark:text-slate-300">
                  Personal information has been removed from this public record to protect citizen
                  privacy.
                </Text>
              </View>

              {/* Footer */}
              <View className="mb-4 items-center">
                <Text className="text-[12px] font-bold text-slate-600 dark:text-slate-400">
                  Moderated by {issue.moderated_by || 'Unit Officer'}
                </Text>
                <Text className="mt-1.5 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-500">
                  CityCare Transparency Portal
                </Text>
              </View>
            </View>
          </ScrollView>
        </LinearGradient>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  portalHeader: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    position: 'relative',
    overflow: 'hidden',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.12)',
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    zIndex: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  backIconContainer: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  exitText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.3,
    backgroundColor: 'transparent',
  },
  portalBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: 'rgba(167,243,208,0.28)',
    backgroundColor: 'rgba(2,44,34,0.38)',
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  portalBadgeText: {
    fontSize: 10,
    fontWeight: '900',
    textTransform: 'uppercase',
    letterSpacing: 1.2,
    color: '#D1FAE5',
    backgroundColor: 'transparent',
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 20,
  },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 30,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9999,
    borderWidth: 1,
  },
  metaPillText: {
    fontSize: 11,
    fontWeight: '900',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    backgroundColor: 'transparent',
  },
  timelineRow: {
    flexDirection: 'row',
    gap: 16,
    minHeight: 64,
  },
  timelineRail: {
    alignItems: 'center',
  },
  timelineNode: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineConnector: {
    flex: 1,
    width: 2,
    minHeight: 24,
    marginVertical: 6,
    borderRadius: 1,
  },
  timelineBody: {
    flex: 1,
    paddingTop: 4,
    paddingBottom: 20,
  },
});
