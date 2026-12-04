import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  Modal,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Image,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  useColorScheme,
  Alert,
  Linking,
  Keyboard,
  PanResponder,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import {
  X,
  Send,
  MessageCircle,
  User,
  Phone,
  CheckCheck,
  Clock,
  Sparkles,
  Info,
} from 'lucide-react-native';
import { CitizenMessage } from 'lib/types';
import { formatIssueCategoryLabel, getIssueStatusPresentation } from 'lib/issueStatus';
import { useUser } from 'context/UserContext';
import { useMutation, useQuery } from 'convex/react';
import { Id } from 'convex/_generated/dataModel';
import { api } from 'convex/_generated/api';

const FO_ID = 'fo-1';
const FO_NAME = 'Rajesh Kumar';
const FO_AVATAR = 'https://i.pravatar.cc/150?img=12';

function formatTime(createdAt: string | number): string {
  const date = new Date(createdAt);
  return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
}

function formatDateDivider(createdAt: string | number): string {
  const date = new Date(createdAt);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

function shouldShowDateDivider(messages: CitizenMessage[], index: number): boolean {
  if (index === 0) return true;
  const curr = new Date(messages[index].createdAt || messages[index].timestamp).toDateString();
  const prev = new Date(
    messages[index - 1].createdAt || messages[index - 1].timestamp
  ).toDateString();
  return curr !== prev;
}

interface MessageBubbleProps {
  message: CitizenMessage;
  isOwn: boolean;
  showAvatar: boolean;
  isDark: boolean;
}

function MessageBubble({ message, isOwn, showAvatar, isDark }: MessageBubbleProps) {
  return (
    <View className={`mb-3 flex-row items-end gap-2.5 ${isOwn ? 'flex-row-reverse' : 'flex-row'}`}>
      <View className={`max-w-[78%] ${isOwn ? 'items-end' : 'items-start'}`}>
        {showAvatar && !isOwn && (
          <View className="mb-1.5 ml-1 flex-row items-center gap-1.5">
            <Text className="text-[12px] font-extrabold text-slate-600 dark:text-slate-400">
              {message.fromName}
            </Text>
            <Text className="text-[10px] font-bold text-teal-600 dark:text-teal-400">
              • Citizen
            </Text>
          </View>
        )}

        {isOwn ? (
          <LinearGradient
            colors={['#0D9488', '#0F766E']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              styles.ownBubble,
              {
                borderWidth: 1,
                borderColor: 'rgba(45, 212, 191, 0.35)',
                overflow: 'hidden',
              },
            ]}>
            <Text
              style={{ backgroundColor: 'transparent' }}
              className="text-[15px] font-medium leading-[22px] text-white">
              {message.text}
            </Text>
            <View className="mt-1.5 flex-row items-center justify-end gap-1.5">
              <Text
                style={{ backgroundColor: 'transparent' }}
                className="text-[10px] font-bold text-teal-100/85">
                {formatTime(message.createdAt || message.timestamp)}
              </Text>
              {message.read ? (
                <CheckCheck size={14} color="#5EEAD4" strokeWidth={2.5} />
              ) : (
                <CheckCheck size={14} color="rgba(255,255,255,0.65)" strokeWidth={2.5} />
              )}
            </View>
          </LinearGradient>
        ) : (
          <View
            style={[
              styles.citizenBubble,
              {
                backgroundColor: isDark ? '#1E293B' : '#FFFFFF',
                borderColor: isDark ? '#334155' : '#E2E8F0',
                borderWidth: 1,
              },
            ]}>
            <Text
              style={{ backgroundColor: 'transparent', color: isDark ? '#F1F5F9' : '#1E293B' }}
              className="text-[15px] font-medium leading-[22px]">
              {message.text}
            </Text>
            <View className="mt-1.5 flex-row items-center justify-start gap-1.5">
              <Text
                style={{ backgroundColor: 'transparent', color: isDark ? '#94A3B8' : '#64748B' }}
                className="text-[10px] font-bold">
                {formatTime(message.createdAt || message.timestamp)}
              </Text>
            </View>
          </View>
        )}
      </View>

      {isOwn && (
        <View className="mb-1 h-9 w-9 flex-shrink-0 overflow-hidden rounded-full border border-teal-200 shadow-sm dark:border-teal-800">
          {showAvatar ? (
            <Image source={{ uri: FO_AVATAR }} style={{ width: 36, height: 36 }} />
          ) : (
            <View className="h-9 w-9" />
          )}
        </View>
      )}
    </View>
  );
}

interface CitizenMessagingInterfaceProps {
  visible: boolean;
  onClose: () => void;
  issue: any;
  initialMessages?: CitizenMessage[];
  officer?: 'UnitOfficer' | 'FieldOfficer';
}

export default function CitizenMessagingInterface({
  visible,
  onClose,
  issue,
}: CitizenMessagingInterfaceProps) {
  const [inputText, setInputText] = useState('');
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  const user = useUser();
  const currentUserId = user?.id as Id<'users'> | undefined;

  const chatPartnerId = issue.reportedBy as Id<'users'> | undefined;

  const rawMessages = useQuery(
    api.messages.getOfficerIssueMessages,
    currentUserId && chatPartnerId && issue.id
      ? {
          issueId: issue.id as Id<'issues'>,
          currentUserId: currentUserId,
          citizenId: chatPartnerId,
        }
      : 'skip'
  );

  const sendMessageMutation = useMutation(api.messages.sendMessage);
  const markAsReadMutation = useMutation(api.messages.markMessagesAsRead);

  const messages: CitizenMessage[] = React.useMemo(() => {
    if (!rawMessages) return [];
    return rawMessages.map((msg: any) => ({
      id: msg._id,
      issueId: msg.issueId,
      senderId: msg.senderId,
      fromName: msg.sender?.fullName || 'Unknown',
      fromRole: msg.sender?.role,
      text: msg.message,
      createdAt: new Date(msg.createdAt).toISOString(),
      read: msg.isRead,
    }));
  }, [rawMessages]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dy > 50) {
          onClose();
        }
      },
      onPanResponderTerminate: (_, gestureState) => {
        if (gestureState.dy > 50) {
          onClose();
        }
      },
    })
  ).current;
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  useEffect(() => {
    if (visible && currentUserId && chatPartnerId && issue.id) {
      const hasUnread = messages.some((m) => !m.read && m.senderId === chatPartnerId);
      if (hasUnread) {
        markAsReadMutation({
          issueId: issue.id as Id<'issues'>,
          currentUserId: currentUserId,
          senderId: chatPartnerId,
        }).catch(console.error);
      }
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 100);
    }
  }, [visible, currentUserId, chatPartnerId, issue.id, messages]);

  const citizenName =
    messages.find((m) => m.fromRole === 'citizen' || m.fromRole === 'Citizen')?.fromName ??
    issue.citizenName ??
    'Citizen';
  const citizenAvatar = null;

  const handleSend = async () => {
    const text = inputText.trim();
    if (!text || !currentUserId || !chatPartnerId || !issue.id) return;

    setInputText('');
    Keyboard.dismiss();

    try {
      await sendMessageMutation({
        issueId: issue.id as Id<'issues'>,
        senderId: currentUserId,
        recipientId: chatPartnerId,
        message: text,
      });
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (error) {
      console.error('Failed to send message:', error);
      Alert.alert('Error', 'Failed to send message. Please try again.');
    }
  };

  const statusMeta = getIssueStatusPresentation(issue?.status);
  const categoryLabel = formatIssueCategoryLabel(issue?.category);
  const statusPillBg = isDark ? statusMeta.bgDark : statusMeta.bgLight;
  const statusPillBorder = isDark ? statusMeta.borderDark : statusMeta.borderLight;
  const statusPillText = isDark ? statusMeta.textDark : statusMeta.textLight;
  const issueRefCode =
    issue?.issueCode || (issue?.id ? String(issue.id).slice(0, 8).toUpperCase() : 'ISSUE');
  const issueLocationText =
    issue?.location ||
    [issue?.address, issue?.city].filter(Boolean).join(', ') ||
    'Location unavailable';
  const canSend = Boolean(inputText.trim());

  return (
    <Modal
      visible={visible}
      transparent={true}
      statusBarTranslucent
      animationType="slide"
      onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />

        <View
          style={[
            styles.panelContainer,
            { marginTop: insets.top + (Platform.OS === 'ios' ? 20 : 48) },
            isDark ? styles.panelDark : styles.panelLight,
          ]}>
          {/* Subtle decorative surface accents strictly inside opaque modal sheet */}
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
            <View
              style={{
                position: 'absolute',
                left: -90,
                top: -60,
                width: 260,
                height: 260,
                borderRadius: 130,
                backgroundColor: isDark ? 'rgba(20, 184, 166, 0.08)' : 'rgba(20, 184, 166, 0.08)',
              }}
            />
            <View
              style={{
                position: 'absolute',
                right: -90,
                bottom: -110,
                width: 320,
                height: 320,
                borderRadius: 160,
                backgroundColor: isDark ? 'rgba(59, 130, 246, 0.07)' : 'rgba(56, 189, 248, 0.07)',
              }}
            />
          </View>

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ flex: 1 }}>
            <View style={{ flex: 1 }}>
              {/* ── Header ── */}
              <LinearGradient
                colors={isDark ? ['#0F766E', '#115E59'] : ['#0D9488', '#0F766E']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 34 }}>
                {/* Modal Drag Handle */}
                <View
                  {...panResponder.panHandlers}
                  style={{
                    width: '100%',
                    alignItems: 'center',
                    paddingVertical: 8,
                    marginBottom: 4,
                  }}>
                  <View
                    style={{
                      width: 48,
                      height: 5,
                      borderRadius: 9999,
                      backgroundColor: 'rgba(255,255,255,0.42)',
                    }}
                  />
                </View>

                <View
                  style={{
                    width: '100%',
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}>
                  <View
                    style={{
                      flex: 1,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      paddingRight: 8,
                    }}>
                    <TouchableOpacity
                      onPress={onClose}
                      activeOpacity={0.7}
                      style={styles.headerActionBtn}>
                      <X size={20} color="#FFFFFF" strokeWidth={2.5} />
                    </TouchableOpacity>

                    <View style={{ position: 'relative' }}>
                      {citizenAvatar ? (
                        <Image source={{ uri: citizenAvatar }} style={styles.headerAvatar} />
                      ) : (
                        <View
                          style={[
                            styles.headerAvatar,
                            {
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: 'rgba(255,255,255,0.2)',
                            },
                          ]}>
                          <User size={22} color="#FFFFFF" strokeWidth={2.5} />
                        </View>
                      )}
                      <View
                        style={{
                          position: 'absolute',
                          bottom: 0,
                          right: 0,
                          width: 13,
                          height: 13,
                          borderRadius: 7,
                          borderWidth: 2,
                          borderColor: '#0F766E',
                          backgroundColor: '#34D399',
                        }}
                      />
                    </View>

                    <View style={{ flex: 1, justifyContent: 'center' }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          flexWrap: 'wrap',
                        }}>
                        <Text
                          style={{
                            flexShrink: 1,
                            fontSize: 17,
                            fontWeight: '900',
                            color: '#FFFFFF',
                            backgroundColor: 'transparent',
                          }}
                          numberOfLines={1}>
                          {citizenName}
                        </Text>
                        <View
                          style={{
                            borderRadius: 9999,
                            borderWidth: 1,
                            borderColor: 'rgba(255,255,255,0.28)',
                            backgroundColor: 'rgba(255,255,255,0.18)',
                            paddingHorizontal: 8,
                            paddingVertical: 2,
                          }}>
                          <Text
                            style={{
                              fontSize: 9,
                              fontWeight: '800',
                              letterSpacing: 0.6,
                              textTransform: 'uppercase',
                              color: '#FFFFFF',
                              backgroundColor: 'transparent',
                            }}>
                            Citizen
                          </Text>
                        </View>
                      </View>

                      <View
                        style={{
                          marginTop: 2,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                        }}>
                        <View
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: '#6EE7B7',
                          }}
                        />
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '700',
                            color: '#CCFBF1',
                            backgroundColor: 'transparent',
                          }}>
                          Active Now
                        </Text>
                      </View>
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <TouchableOpacity
                      onPress={() => {
                        if (issue.citizenPhone) {
                          Linking.openURL(`tel:${issue.citizenPhone}`);
                        } else {
                          Alert.alert('Unavailable', 'Citizen phone number is not available.');
                        }
                      }}
                      activeOpacity={0.7}
                      style={styles.headerActionBtn}>
                      <Phone size={18} color="#FFFFFF" strokeWidth={2.5} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        Alert.alert(
                          'Issue Intelligence Details',
                          `Title: ${issue.title}\n\nCategory: ${categoryLabel}\nStatus: ${statusMeta.label}\nCitizen: ${issue.citizenName} (${issue.citizenPhone || 'N/A'})\nLocation: ${issueLocationText}\n\nDescription:\n${issue.description ?? 'No description provided.'}`
                        );
                      }}
                      activeOpacity={0.7}
                      style={styles.headerActionBtn}>
                      <Info size={18} color="#FFFFFF" strokeWidth={2.5} />
                    </TouchableOpacity>
                  </View>
                </View>
              </LinearGradient>

              {/* ── Issue Summary Card (Opaque Surface Overlapping Header Cleanly) ── */}
              <View style={{ marginTop: -20, marginBottom: 8, paddingHorizontal: 16 }}>
                <View
                  style={[
                    styles.issueSummaryCard,
                    {
                      backgroundColor: isDark ? '#151F32' : '#FFFFFF',
                      borderColor: isDark ? '#273549' : '#E2E8F0',
                    },
                  ]}>
                  {/* Top Row: Wrapping Status, Category & Message Count Pills */}
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: 6,
                        flexShrink: 1,
                      }}>
                      <View
                        style={[
                          styles.metaBadge,
                          {
                            backgroundColor: statusPillBg,
                            borderColor: statusPillBorder,
                          },
                        ]}>
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '800',
                            color: statusPillText,
                            backgroundColor: 'transparent',
                          }}>
                          {statusMeta.label}
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.metaBadge,
                          {
                            backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                            borderColor: isDark ? '#334155' : '#CBD5E1',
                          },
                        ]}>
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '700',
                            color: isDark ? '#E2E8F0' : '#334155',
                            backgroundColor: 'transparent',
                          }}>
                          {categoryLabel}
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        styles.metaBadge,
                        {
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                          backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                          borderColor: isDark ? '#334155' : '#CBD5E1',
                        },
                      ]}>
                      <MessageCircle
                        size={12}
                        color={isDark ? '#2DD4BF' : '#0D9488'}
                        strokeWidth={2.5}
                      />
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '800',
                          color: isDark ? '#E2E8F0' : '#334155',
                          backgroundColor: 'transparent',
                        }}>
                        {messages.length} {messages.length === 1 ? 'Msg' : 'Msgs'}
                      </Text>
                    </View>
                  </View>

                  {/* Issue Details Stack */}
                  <View style={{ gap: 4 }}>
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: '800',
                        lineHeight: 21,
                        color: isDark ? '#F8FAFC' : '#0F172A',
                        backgroundColor: 'transparent',
                      }}>
                      {issue?.title}
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '700',
                        color: isDark ? '#2DD4BF' : '#0F766E',
                        backgroundColor: 'transparent',
                      }}
                      numberOfLines={1}>
                      #{issueRefCode}
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '500',
                        lineHeight: 17,
                        color: isDark ? '#94A3B8' : '#475569',
                        backgroundColor: 'transparent',
                      }}>
                      {issueLocationText}
                    </Text>
                  </View>
                </View>
              </View>

              {/* ── Messages ── */}
              <ScrollView
                ref={scrollRef}
                style={{ flex: 1, backgroundColor: 'transparent' }}
                contentContainerStyle={[
                  styles.scrollContent,
                  messages.length === 0 && styles.emptyScrollContent,
                ]}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                onLayout={() => scrollRef.current?.scrollToEnd({ animated: false })}
                onContentSizeChange={() => {
                  if (messages.length > 0) {
                    scrollRef.current?.scrollToEnd({ animated: false });
                  }
                }}>
                {messages.length === 0 ? (
                  <View style={styles.emptyStateContainer}>
                    <View
                      style={[
                        styles.emptyIconCircle,
                        {
                          backgroundColor: isDark ? '#132A2E' : '#CCFBF1',
                          borderColor: isDark ? '#115E59' : '#99F6E4',
                        },
                      ]}>
                      <MessageCircle
                        size={24}
                        color={isDark ? '#5EEAD4' : '#0F766E'}
                        strokeWidth={2.2}
                      />
                    </View>
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: '800',
                        color: isDark ? '#E2E8F0' : '#1E293B',
                        marginBottom: 4,
                        textAlign: 'center',
                        backgroundColor: 'transparent',
                      }}>
                      No messages yet
                    </Text>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: '500',
                        lineHeight: 19,
                        color: isDark ? '#94A3B8' : '#64748B',
                        textAlign: 'center',
                        maxWidth: 260,
                        backgroundColor: 'transparent',
                      }}>
                      Start a conversation with the citizen regarding this issue.
                    </Text>
                  </View>
                ) : (
                  messages.map((msg, index) => {
                    const isOwn = msg.senderId === currentUserId;
                    const nextMsg = messages[index + 1];
                    const showAvatar = !nextMsg || nextMsg.senderId !== msg.senderId;
                    const showDivider = shouldShowDateDivider(messages, index);

                    return (
                      <View key={msg.id}>
                        {showDivider && (
                          <View style={{ marginVertical: 16, alignItems: 'center' }}>
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 6,
                                borderRadius: 9999,
                                borderWidth: 1,
                                borderColor: isDark ? '#273549' : '#E2E8F0',
                                backgroundColor: isDark ? '#151F32' : '#FFFFFF',
                                paddingHorizontal: 14,
                                paddingVertical: 6,
                              }}>
                              <Clock
                                size={12}
                                color={isDark ? '#2DD4BF' : '#0D9488'}
                                strokeWidth={2.5}
                              />
                              <Text
                                style={{
                                  fontSize: 11,
                                  fontWeight: '800',
                                  letterSpacing: 1.1,
                                  textTransform: 'uppercase',
                                  color: isDark ? '#94A3B8' : '#475569',
                                  backgroundColor: 'transparent',
                                }}>
                                {formatDateDivider(msg.createdAt || msg.timestamp)}
                              </Text>
                            </View>
                          </View>
                        )}
                        <MessageBubble
                          message={msg}
                          isOwn={isOwn}
                          showAvatar={showAvatar}
                          isDark={isDark}
                        />
                      </View>
                    );
                  })
                )}
              </ScrollView>

              {/* ── Suggested Replies & Composer Footer ── */}
              <View
                style={[
                  styles.composerFooter,
                  {
                    backgroundColor: isDark ? '#0F172A' : '#F1F5F9',
                    borderTopColor: isDark ? '#1E293B' : '#E2E8F0',
                    paddingBottom: Math.max(insets.bottom, 12),
                  },
                ]}>
                {/* Quick Replies */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{
                    gap: 8,
                    paddingLeft: 12,
                    paddingRight: 20,
                    paddingBottom: 10,
                  }}>
                  {[
                    'We will be there shortly to resolve this.',
                    'Work has officially started on location.',
                    'The issue has been successfully resolved.',
                    'Could you please share a recent photo?',
                    'Our team is inspecting the site right now.',
                  ].map((reply) => (
                    <TouchableOpacity
                      key={reply}
                      onPress={() => {
                        setInputText(reply);
                        if (messages.length > 0) {
                          setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
                        }
                      }}
                      activeOpacity={0.75}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        borderRadius: 9999,
                        borderWidth: 1,
                        borderColor: isDark ? '#115E59' : '#CBD5E1',
                        backgroundColor: isDark ? '#152236' : '#FFFFFF',
                        paddingHorizontal: 14,
                        paddingVertical: 8,
                      }}>
                      <Sparkles
                        size={12}
                        color={isDark ? '#2DD4BF' : '#0D9488'}
                        strokeWidth={2.5}
                      />
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '700',
                          color: isDark ? '#CCFBF1' : '#0F766E',
                          backgroundColor: 'transparent',
                        }}>
                        {reply}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                {/* Opaque Composer Bar */}
                <View style={{ paddingHorizontal: 12 }}>
                  <View
                    style={[
                      styles.inputBarWrapper,
                      {
                        borderColor: isDark ? '#334155' : '#CBD5E1',
                        backgroundColor: isDark ? '#1E293B' : '#FFFFFF',
                      },
                    ]}>
                    <View
                      style={[
                        styles.inputFieldWrap,
                        {
                          borderColor: isDark ? '#273549' : '#E2E8F0',
                          backgroundColor: isDark ? '#0F172A' : '#F8FAFC',
                        },
                      ]}>
                      <TextInput
                        value={inputText}
                        onChangeText={setInputText}
                        onFocus={() => {
                          if (messages.length > 0) {
                            setTimeout(
                              () => scrollRef.current?.scrollToEnd({ animated: true }),
                              150
                            );
                          }
                        }}
                        placeholder="Message citizen..."
                        placeholderTextColor={isDark ? '#64748B' : '#94A3B8'}
                        multiline
                        scrollEnabled={true}
                        maxLength={500}
                        style={[styles.textInput, { color: isDark ? '#F1F5F9' : '#0F172A' }]}
                      />
                    </View>

                    <TouchableOpacity
                      onPress={handleSend}
                      disabled={!canSend}
                      activeOpacity={0.8}
                      style={[styles.sendBtn, !canSend && { shadowOpacity: 0, elevation: 0 }]}>
                      <LinearGradient
                        colors={
                          canSend
                            ? ['#0D9488', '#0F766E']
                            : isDark
                              ? ['#334155', '#334155']
                              : ['#CBD5E1', '#CBD5E1']
                        }
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={styles.sendGrad}>
                        <Send
                          size={18}
                          color={canSend ? '#FFFFFF' : isDark ? '#94A3B8' : '#FFFFFF'}
                          strokeWidth={2.5}
                          style={{ marginLeft: 2 }}
                        />
                      </LinearGradient>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            </View>
          </KeyboardAvoidingView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.58)',
    justifyContent: 'flex-end',
  },
  panelContainer: {
    flex: 1,
    width: '100%',
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    overflow: 'hidden',
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
  },
  panelLight: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
  },
  panelDark: {
    backgroundColor: '#0B1220',
    borderColor: '#1E293B',
  },
  headerActionBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.45)',
  },
  issueSummaryCard: {
    gap: 10,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 2,
  },
  metaBadge: {
    borderRadius: 9999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignSelf: 'flex-start',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    gap: 4,
  },
  emptyScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  emptyStateContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  emptyIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  ownBubble: {
    backgroundColor: '#0D9488',
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 12,
    shadowColor: '#0D9488',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 3,
  },
  citizenBubble: {
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 12,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  composerFooter: {
    borderTopWidth: 1,
    paddingTop: 10,
  },
  inputBarWrapper: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    borderRadius: 30,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 6,
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 3,
  },
  inputFieldWrap: {
    flex: 1,
    minHeight: 46,
    justifyContent: 'center',
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 2,
  },
  textInput: {
    fontSize: 15,
    lineHeight: 22,
    maxHeight: 120,
    paddingTop: Platform.OS === 'ios' ? 10 : 8,
    paddingBottom: Platform.OS === 'ios' ? 10 : 8,
    backgroundColor: 'transparent',
  },
  sendBtn: {
    borderRadius: 24,
    overflow: 'hidden',
    width: 46,
    height: 46,
    flexShrink: 0,
    shadowColor: '#0D9488',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 3,
  },
  sendGrad: {
    width: 46,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
