import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import {
  Activity,
  AlertTriangle,
  ArrowUp,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Compass,
  Copy,
  FileText,
  History,
  Images,
  Info,
  Layers,
  MapPin,
  Package,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  TrendingUp,
  User,
  UserCheck,
  Video,
  X,
} from 'lucide-react-native';
import {
  SectionNavigationIconKey,
  SectionNavigationItem,
  filterSectionNavigationItems,
  getVisibleNavigationItems,
} from 'lib/sectionNavigation';
import { ScrollViewNode, SectionNavigationController } from 'hooks/useSectionNavigation';
import { getSpatialTheme } from 'lib/spatialTheme';

interface QuickSectionNavigatorProps {
  items: SectionNavigationItem[];
  controller: SectionNavigationController;
  issueCode?: string;
  bottomOffset?: number;
  hidden?: boolean;
  onOpenGallery: () => void;
  onOpenChecklistReview?: () => void;
}

function renderSectionIcon(
  key: SectionNavigationIconKey,
  color: string,
  size: number = 15
): React.ReactNode {
  switch (key) {
    case 'arrow_up':
      return <ArrowUp size={size} color={color} strokeWidth={2.2} />;
    case 'images':
      return <Images size={size} color={color} strokeWidth={2.1} />;
    case 'clipboard_check':
      return <ClipboardCheck size={size} color={color} strokeWidth={2.1} />;
    case 'clock':
      return <Clock size={size} color={color} strokeWidth={2.1} />;
    case 'user_check':
      return <UserCheck size={size} color={color} strokeWidth={2.1} />;
    case 'sparkles':
      return <Sparkles size={size} color={color} strokeWidth={2.1} />;
    case 'copy':
      return <Copy size={size} color={color} strokeWidth={2.1} />;
    case 'trending':
      return <TrendingUp size={size} color={color} strokeWidth={2.1} />;
    case 'layers':
      return <Layers size={size} color={color} strokeWidth={2.1} />;
    case 'user':
      return <User size={size} color={color} strokeWidth={2.1} />;
    case 'map_pin':
      return <MapPin size={size} color={color} strokeWidth={2.1} />;
    case 'shield_check':
      return <ShieldCheck size={size} color={color} strokeWidth={2.1} />;
    case 'history':
      return <History size={size} color={color} strokeWidth={2.1} />;
    case 'star':
      return <Star size={size} color={color} strokeWidth={2.1} />;
    case 'file_text':
      return <FileText size={size} color={color} strokeWidth={2.1} />;
    case 'camera':
      return <Camera size={size} color={color} strokeWidth={2.1} />;
    case 'video':
      return <Video size={size} color={color} strokeWidth={2.1} />;
    case 'activity':
      return <Activity size={size} color={color} strokeWidth={2.1} />;
    case 'send':
      return <Send size={size} color={color} strokeWidth={2.1} />;
    case 'sliders':
      return <SlidersHorizontal size={size} color={color} strokeWidth={2.1} />;
    case 'alert_triangle':
      return <AlertTriangle size={size} color={color} strokeWidth={2.1} />;
    case 'check_circle':
      return <CheckCircle2 size={size} color={color} strokeWidth={2.1} />;
    case 'rotate_ccw':
      return <RotateCcw size={size} color={color} strokeWidth={2.1} />;
    case 'package':
      return <Package size={size} color={color} strokeWidth={2.1} />;
    case 'info':
    default:
      return <Info size={size} color={color} strokeWidth={2.1} />;
  }
}

export default function QuickSectionNavigator({
  items,
  controller,
  issueCode,
  bottomOffset = 0,
  hidden = false,
  onOpenGallery,
  onOpenChecklistReview,
}: QuickSectionNavigatorProps) {
  const isDark = useColorScheme() === 'dark';
  const theme = useMemo(() => getSpatialTheme(isDark), [isDark]);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const [isOpen, setIsOpen] = useState(false);
  const [isDocked, setIsDocked] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const navListRef = useRef<ScrollViewNode | null>(null);
  const itemOffsetsRef = useRef<Record<string, number>>({});

  // Coordinated native animations (spring expansion, icon rotation, side dock)
  const [openAnim] = useState(() => new Animated.Value(0));
  const [fabRotate] = useState(() => new Animated.Value(0));
  const [fabScale] = useState(() => new Animated.Value(1));
  const [dockAnim] = useState(() => new Animated.Value(0));
  const [pillDragX] = useState(() => new Animated.Value(0));
  const [tabDragX] = useState(() => new Animated.Value(0));

  const visibleItems = useMemo(() => getVisibleNavigationItems(items), [items]);
  const isSearching = searchQuery.trim().length > 0;

  // Separate pinned featured tools from compact scrollable section list when not searching
  const pinnedTools = useMemo(
    () =>
      visibleItems.filter(
        (i) => i.actionType === 'open_gallery' || i.actionType === 'open_checklist_review'
      ),
    [visibleItems]
  );

  const listItems = useMemo(() => {
    if (isSearching) {
      return filterSectionNavigationItems(visibleItems, searchQuery);
    }
    return visibleItems.filter(
      (i) =>
        i.actionType !== 'open_gallery' &&
        i.actionType !== 'open_checklist_review' &&
        i.actionType !== 'back_to_top'
    );
  }, [isSearching, searchQuery, visibleItems]);

  const activeItemLabel = useMemo(() => {
    const match = visibleItems.find((i) => i.id === controller.activeSectionId);
    return match?.label ?? 'Issue Overview';
  }, [controller.activeSectionId, visibleItems]);

  const triggerHaptic = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, []);

  const dockToSide = useCallback(() => {
    triggerHaptic();
    setIsDocked(true);
    if (controller.reduceMotion) {
      dockAnim.setValue(1);
      pillDragX.setValue(0);
      tabDragX.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.spring(dockAnim, {
        toValue: 1,
        damping: 20,
        stiffness: 260,
        mass: 0.85,
        useNativeDriver: true,
      }),
      Animated.timing(pillDragX, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }),
      Animated.timing(tabDragX, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start();
  }, [controller.reduceMotion, dockAnim, pillDragX, tabDragX, triggerHaptic]);

  const undockFromSide = useCallback(() => {
    triggerHaptic();
    setIsDocked(false);
    if (controller.reduceMotion) {
      dockAnim.setValue(0);
      pillDragX.setValue(0);
      tabDragX.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.spring(dockAnim, {
        toValue: 0,
        damping: 20,
        stiffness: 260,
        mass: 0.85,
        useNativeDriver: true,
      }),
      Animated.timing(pillDragX, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }),
      Animated.timing(tabDragX, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start();
  }, [controller.reduceMotion, dockAnim, pillDragX, tabDragX, triggerHaptic]);

  const pillPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gs) =>
          Math.abs(gs.dx) > 8 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.2 && gs.dx > 0,
        onPanResponderMove: (_, gs) => {
          const clamped = Math.max(0, Math.min(130, gs.dx));
          pillDragX.setValue(clamped);
        },
        onPanResponderRelease: (_, gs) => {
          if (gs.dx > 28 || gs.vx > 0.35) {
            dockToSide();
          } else if (controller.reduceMotion) {
            pillDragX.setValue(0);
          } else {
            Animated.spring(pillDragX, {
              toValue: 0,
              damping: 18,
              stiffness: 260,
              useNativeDriver: true,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(pillDragX, {
            toValue: 0,
            damping: 18,
            stiffness: 260,
            useNativeDriver: true,
          }).start();
        },
      }),
    [controller.reduceMotion, dockToSide, pillDragX]
  );

  const tabPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gs) =>
          Math.abs(gs.dx) > 8 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.2 && gs.dx < 0,
        onPanResponderMove: (_, gs) => {
          const clamped = Math.max(-48, Math.min(0, gs.dx));
          tabDragX.setValue(clamped);
        },
        onPanResponderRelease: (_, gs) => {
          if (gs.dx < -16 || gs.vx < -0.25) {
            undockFromSide();
          } else if (controller.reduceMotion) {
            tabDragX.setValue(0);
          } else {
            Animated.spring(tabDragX, {
              toValue: 0,
              damping: 18,
              stiffness: 260,
              useNativeDriver: true,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(tabDragX, {
            toValue: 0,
            damping: 18,
            stiffness: 260,
            useNativeDriver: true,
          }).start();
        },
      }),
    [controller.reduceMotion, tabDragX, undockFromSide]
  );

  const runOpenAnimation = useCallback(() => {
    if (controller.reduceMotion) {
      openAnim.setValue(1);
      fabRotate.setValue(1);
      return;
    }

    openAnim.stopAnimation();
    fabRotate.stopAnimation();
    Animated.parallel([
      Animated.spring(openAnim, {
        toValue: 1,
        damping: 22,
        stiffness: 270,
        mass: 0.9,
        useNativeDriver: true,
      }),
      Animated.timing(fabRotate, {
        toValue: 1,
        duration: 240,
        useNativeDriver: true,
      }),
    ]).start();
  }, [controller.reduceMotion, fabRotate, openAnim]);

  const openMenu = () => {
    triggerHaptic();
    setSearchQuery('');
    setSearchFocused(false);
    openAnim.setValue(controller.reduceMotion ? 1 : 0);
    fabRotate.setValue(controller.reduceMotion ? 1 : 0);
    setIsOpen(true);
  };

  useEffect(() => {
    if (!isOpen) return;
    const frameId = requestAnimationFrame(() => {
      runOpenAnimation();
    });
    return () => cancelAnimationFrame(frameId);
  }, [isOpen, runOpenAnimation]);

  const closeMenu = useCallback(
    (afterClose?: () => void) => {
      if (controller.reduceMotion) {
        openAnim.setValue(0);
        fabRotate.setValue(0);
        setIsOpen(false);
        afterClose?.();
        return;
      }

      Animated.parallel([
        Animated.timing(openAnim, {
          toValue: 0,
          duration: 190,
          useNativeDriver: true,
        }),
        Animated.timing(fabRotate, {
          toValue: 0,
          duration: 200,
          useNativeDriver: true,
        }),
      ]).start(() => {
        setIsOpen(false);
        afterClose?.();
      });
    },
    [controller.reduceMotion, fabRotate, openAnim]
  );

  // Android hardware back closes Quick Nav before leaving issue detail
  useEffect(() => {
    if (!isOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeMenu();
      return true;
    });
    return () => sub.remove();
  }, [closeMenu, isOpen]);

  // Auto-scroll nav list to active entry on open
  useEffect(() => {
    if (!isOpen || !controller.activeSectionId || isSearching) return;
    const timer = setTimeout(() => {
      const y = itemOffsetsRef.current[controller.activeSectionId!];
      if (typeof y === 'number' && y > 110) {
        navListRef.current?.scrollTo({
          y: Math.max(0, y - 80),
          animated: !controller.reduceMotion,
        });
      }
    }, 140);
    return () => clearTimeout(timer);
  }, [controller.activeSectionId, controller.reduceMotion, isOpen, isSearching]);

  const handleSelectItem = (item: SectionNavigationItem) => {
    triggerHaptic();
    closeMenu(() => {
      if (item.actionType === 'open_gallery') {
        onOpenGallery();
      } else if (item.actionType === 'open_checklist_review') {
        onOpenChecklistReview?.();
      } else if (item.actionType === 'back_to_top') {
        controller.scrollToTop();
      } else {
        controller.scrollToSection(item.id, item.parentId);
      }
    });
  };

  if (hidden && !isOpen) return null;

  const fabBottom = Math.max(insets.bottom, 12) + 14 + bottomOffset;
  const panelWidth = Math.min(width - 28, 396);
  const panelMaxHeight = Math.min(height * 0.68, 540);

  const rotateInterpolate = fabRotate.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '90deg'],
  });
  const panelTranslateY = openAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [34, 0],
  });
  const panelTranslateX = openAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [24, 0],
  });
  const panelScale = openAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.88, 1],
  });
  const pillOpacity = dockAnim.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [1, 0.15, 0],
  });
  const pillTranslateX = Animated.add(
    dockAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 150],
    }),
    pillDragX
  );
  const tabOpacity = dockAnim.interpolate({
    inputRange: [0, 0.3, 1],
    outputRange: [0, 0.35, 1],
  });
  const tabTranslateX = Animated.add(
    dockAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [44, 0],
    }),
    tabDragX
  );

  const getBadgeTone = (tone?: SectionNavigationItem['badgeTone']) => {
    switch (tone) {
      case 'emerald':
        return { bg: theme.accentSoftBg, text: theme.accentBright };
      case 'amber':
        return { bg: theme.warningSoftBg, text: theme.warning };
      case 'red':
        return { bg: theme.dangerSoftBg, text: theme.danger };
      case 'blue':
        return { bg: theme.blueSoftBg, text: theme.blue };
      default:
        return { bg: theme.surfaceMuted, text: theme.textSecondary };
    }
  };

  let lastGroup: string | null = null;

  return (
    <>
      {/* Resting Compact Floating Navigation Capsule */}
      {!hidden && !isOpen && (
        <>
          <Animated.View
            {...pillPanResponder.panHandlers}
            pointerEvents={!isDocked ? 'box-none' : 'none'}
            style={{
              position: 'absolute',
              right: 16,
              bottom: fabBottom,
              zIndex: 60,
              opacity: pillOpacity,
              transform: [{ translateX: pillTranslateX }, { scale: fabScale }],
            }}>
            <View
              style={{
                height: 46,
                borderRadius: 23,
                overflow: 'hidden',
                borderWidth: 1,
                borderColor: isDark ? 'rgba(52, 211, 153, 0.42)' : 'rgba(255, 255, 255, 0.55)',
                shadowColor: theme.shadowColor,
                shadowOffset: { width: 0, height: 8 },
                shadowOpacity: isDark ? 0.42 : 0.18,
                shadowRadius: 16,
                elevation: 9,
              }}>
              <LinearGradient
                colors={isDark ? ['#065F46', '#0F766E'] : ['#059669', '#0D9488']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                }}>
                <TouchableOpacity
                  onPress={openMenu}
                  onPressIn={() => {
                    if (!controller.reduceMotion) {
                      Animated.spring(fabScale, { toValue: 0.94, useNativeDriver: true }).start();
                    }
                  }}
                  onPressOut={() => {
                    if (!controller.reduceMotion) {
                      Animated.spring(fabScale, { toValue: 1, useNativeDriver: true }).start();
                    }
                  }}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel="Open quick section navigation"
                  accessibilityHint="Tap to open section list, or swipe right to hide to the side"
                  accessibilityState={{ expanded: false }}
                  style={{
                    height: '100%',
                    paddingLeft: 14,
                    paddingRight: 10,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 7,
                  }}>
                  <Animated.View style={{ transform: [{ rotate: rotateInterpolate }] }}>
                    <Compass size={17} color="#FFFFFF" strokeWidth={2.2} />
                  </Animated.View>
                  <Text
                    style={{
                      color: '#FFFFFF',
                      fontSize: 13,
                      fontWeight: '700',
                      letterSpacing: 0.2,
                    }}>
                    Navigate
                  </Text>
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: '#6EE7B7',
                    }}
                  />
                </TouchableOpacity>

                <View
                  style={{
                    width: 1,
                    height: 20,
                    backgroundColor: 'rgba(255, 255, 255, 0.22)',
                  }}
                />

                <TouchableOpacity
                  onPress={dockToSide}
                  activeOpacity={0.72}
                  hitSlop={{ top: 6, bottom: 6, right: 6, left: 2 }}
                  accessibilityRole="button"
                  accessibilityLabel="Hide navigate button to side"
                  style={{
                    height: '100%',
                    paddingLeft: 7,
                    paddingRight: 10,
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}>
                  <ChevronRight size={15} color="rgba(255, 255, 255, 0.92)" strokeWidth={2.4} />
                </TouchableOpacity>
              </LinearGradient>
            </View>
          </Animated.View>

          {/* Docked Right-Edge Pull Tab to Recall Navigate Button */}
          <Animated.View
            {...tabPanResponder.panHandlers}
            pointerEvents={isDocked ? 'box-none' : 'none'}
            style={{
              position: 'absolute',
              right: 0,
              bottom: fabBottom,
              zIndex: 60,
              opacity: tabOpacity,
              transform: [{ translateX: tabTranslateX }],
            }}>
            <TouchableOpacity
              onPress={undockFromSide}
              activeOpacity={0.85}
              hitSlop={{ top: 10, bottom: 10, left: 16, right: 0 }}
              accessibilityRole="button"
              accessibilityLabel="Show navigate button"
              accessibilityHint="Tap or swipe left to restore quick navigation button"
              style={{
                height: 46,
                width: 30,
                borderTopLeftRadius: 16,
                borderBottomLeftRadius: 16,
                overflow: 'hidden',
                borderWidth: 1,
                borderRightWidth: 0,
                borderColor: isDark ? 'rgba(52, 211, 153, 0.45)' : 'rgba(255, 255, 255, 0.6)',
                shadowColor: theme.shadowColor,
                shadowOffset: { width: -4, height: 6 },
                shadowOpacity: isDark ? 0.42 : 0.18,
                shadowRadius: 12,
                elevation: 8,
              }}>
              <LinearGradient
                colors={isDark ? ['#065F46', '#0F766E'] : ['#059669', '#0D9488']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingLeft: 4,
                  paddingRight: 3,
                  gap: 2,
                }}>
                <ChevronLeft size={15} color="#FFFFFF" strokeWidth={2.5} />
                <View
                  style={{
                    width: 2.5,
                    height: 16,
                    borderRadius: 2,
                    backgroundColor: '#6EE7B7',
                  }}
                />
              </LinearGradient>
            </TouchableOpacity>
          </Animated.View>
        </>
      )}

      {/* Expanded Floating Spatial Command Centre */}
      <Modal
        visible={isOpen}
        transparent
        statusBarTranslucent
        animationType="none"
        onShow={runOpenAnimation}
        onRequestClose={() => closeMenu()}>
        <View
          style={{
            flex: 1,
            justifyContent: 'flex-end',
            alignItems: 'center',
            paddingHorizontal: 14,
            paddingBottom: Math.max(insets.bottom, 12) + 12 + bottomOffset,
            paddingTop: Math.max(insets.top + 12, 24),
          }}>
          {/* Animated Frosted Scrim Backdrop */}
          <Animated.View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              opacity: openAnim,
            }}>
            <BlurView
              intensity={Platform.OS === 'ios' ? 22 : 12}
              tint={isDark ? 'dark' : 'default'}
              style={StyleSheet.absoluteFill}
            />
            <View
              style={{
                position: 'absolute',
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundColor: theme.backdropScrim,
              }}
            />
            <TouchableOpacity
              style={{ flex: 1 }}
              activeOpacity={1}
              onPress={() => closeMenu()}
              accessibilityLabel="Dismiss quick navigation"
            />
          </Animated.View>

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={{ width: '100%', alignItems: 'center' }}>
            {/* Translucent Floating Spatial Panel */}
            <Animated.View
              style={{
                width: panelWidth,
                maxHeight: panelMaxHeight,
                borderRadius: 28,
                overflow: 'hidden',
                borderWidth: 1,
                borderColor: theme.borderHairline,
                backgroundColor:
                  Platform.OS === 'ios' ? theme.surfaceTranslucent : theme.surfaceOpaque,
                shadowColor: theme.shadowColor,
                shadowOffset: { width: 0, height: 18 },
                shadowOpacity: isDark ? 0.55 : 0.2,
                shadowRadius: 32,
                elevation: 20,
                opacity: openAnim,
                transform: [
                  { translateY: panelTranslateY },
                  { translateX: panelTranslateX },
                  { scale: panelScale },
                ],
              }}>
              {Platform.OS === 'ios' && (
                <BlurView
                  intensity={55}
                  tint={isDark ? 'dark' : 'light'}
                  style={StyleSheet.absoluteFill}
                />
              )}

              {/* Delicate ambient inner surface tint */}
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  backgroundColor: theme.surfaceTranslucent,
                }}
              />

              {/* Intelligent Integrated Header */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingHorizontal: 18,
                  paddingTop: 15,
                  paddingBottom: 11,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                  <Compass size={19} color={theme.accent} strokeWidth={2.2} />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 16,
                        fontWeight: '800',
                        letterSpacing: -0.3,
                        color: theme.textPrimary,
                      }}
                      numberOfLines={1}>
                      Quick Navigation
                    </Text>
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: '500',
                        color: theme.textMuted,
                        marginTop: 1,
                      }}
                      numberOfLines={1}>
                      {issueCode ? `#${issueCode} · ` : ''}
                      {visibleItems.length} sections
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <TouchableOpacity
                    onPress={() => {
                      triggerHaptic();
                      closeMenu(() => controller.scrollToTop());
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Back to top"
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 4,
                      paddingHorizontal: 10,
                      height: 30,
                      borderRadius: 15,
                      backgroundColor: theme.surfaceMuted,
                      borderWidth: 1,
                      borderColor: theme.borderHairline,
                    }}>
                    <ArrowUp size={13} color={theme.accent} strokeWidth={2.3} />
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: '700',
                        color: theme.textSecondary,
                      }}>
                      Top
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => closeMenu()}
                    accessibilityRole="button"
                    accessibilityLabel="Close Quick Navigation"
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 15,
                      backgroundColor: theme.surfaceMuted,
                      borderWidth: 1,
                      borderColor: theme.borderHairline,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                    <X size={15} color={theme.textSecondary} strokeWidth={2.3} />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Command Palette Search Input */}
              <View style={{ paddingHorizontal: 16, paddingBottom: 10 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 12,
                    height: 38,
                    borderRadius: 13,
                    borderWidth: 1,
                    borderColor: searchFocused ? theme.accent : theme.borderHairline,
                    backgroundColor: theme.surfaceMuted,
                  }}>
                  <Search
                    size={15}
                    color={searchFocused ? theme.accent : theme.textMuted}
                    strokeWidth={2}
                  />
                  <TextInput
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    onFocus={() => setSearchFocused(true)}
                    onBlur={() => setSearchFocused(false)}
                    placeholder="Jump to a section..."
                    placeholderTextColor={theme.textMuted}
                    accessibilityLabel="Jump to a section"
                    style={{
                      flex: 1,
                      fontSize: 13.5,
                      fontWeight: '500',
                      color: theme.textPrimary,
                      paddingVertical: Platform.OS === 'ios' ? 6 : 2,
                    }}
                  />
                  {isSearching && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: theme.accent,
                        }}>
                        {listItems.length}
                      </Text>
                      <TouchableOpacity
                        onPress={() => setSearchQuery('')}
                        accessibilityLabel="Clear section search"
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: 10,
                          backgroundColor: theme.borderHairline,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        <X size={11} color={theme.textSecondary} strokeWidth={2.5} />
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              </View>

              {/* Featured Compact Quick Tools Grid (when not searching) */}
              {!isSearching && pinnedTools.length > 0 && (
                <View
                  style={{
                    paddingHorizontal: 16,
                    paddingBottom: 10,
                    flexDirection: 'row',
                    gap: 8,
                  }}>
                  {pinnedTools.map((tool) => {
                    const isGallery = tool.actionType === 'open_gallery';
                    const tone = getBadgeTone(tool.badgeTone);
                    return (
                      <TouchableOpacity
                        key={tool.id}
                        activeOpacity={0.8}
                        onPress={() => handleSelectItem(tool)}
                        accessibilityRole="menuitem"
                        accessibilityLabel={tool.label}
                        style={{
                          flex: 1,
                          borderRadius: 16,
                          paddingHorizontal: 12,
                          paddingVertical: 10,
                          borderWidth: 1,
                          borderColor: isGallery
                            ? theme.borderAccent
                            : isDark
                            ? 'rgba(34, 211, 238, 0.25)'
                            : 'rgba(8, 145, 178, 0.18)',
                          backgroundColor: isGallery
                            ? theme.accentSoftBg
                            : theme.accentCyanSoftBg,
                          gap: 6,
                        }}>
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                          }}>
                          {renderSectionIcon(
                            tool.iconKey,
                            isGallery ? theme.accentBright : theme.accentCyan,
                            16
                          )}
                          {tool.badgeText ? (
                            <View
                              style={{
                                paddingHorizontal: 7,
                                paddingVertical: 2,
                                borderRadius: 999,
                                backgroundColor: tone.bg,
                              }}>
                              <Text
                                style={{
                                  fontSize: 10,
                                  fontWeight: '700',
                                  color: tone.text,
                                }}>
                                {tool.badgeText}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Text
                          style={{
                            fontSize: 12.5,
                            fontWeight: '700',
                            color: theme.textPrimary,
                          }}
                          numberOfLines={1}>
                          {tool.id === 'issue_photo_gallery'
                            ? 'Photo Gallery'
                            : tool.id === 'checklist_evidence_review'
                            ? 'Evidence Review'
                            : tool.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}

                  {/* Keep 2-column symmetry on Field Officer screen */}
                  {pinnedTools.length === 1 && (
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={() => {
                        triggerHaptic();
                        closeMenu(() => controller.scrollToSection('site_visit_section'));
                      }}
                      accessibilityRole="menuitem"
                      accessibilityLabel="Site Check-In and Active Visit"
                      style={{
                        flex: 1,
                        borderRadius: 16,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderWidth: 1,
                        borderColor: theme.borderHairline,
                        backgroundColor: theme.surfaceMuted,
                        gap: 6,
                      }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}>
                        <ShieldCheck size={16} color={theme.accentCyan} strokeWidth={2.1} />
                        <ChevronRight size={13} color={theme.textMuted} />
                      </View>
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: '700',
                          color: theme.textPrimary,
                        }}
                        numberOfLines={1}>
                        Site Check-In
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}

              {/* Subtle Hairline Divider */}
              <View style={{ height: 1, backgroundColor: theme.borderHairline }} />

              {/* Compact Section List */}
              <ScrollView
                ref={navListRef}
                style={{ maxHeight: Math.max(200, panelMaxHeight - 210) }}
                showsVerticalScrollIndicator={true}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8, gap: 2 }}>
                  {listItems.length === 0 ? (
                    <View style={{ paddingVertical: 28, alignItems: 'center', gap: 6 }}>
                      <Search size={20} color={theme.textMuted} />
                      <Text
                        style={{
                          fontSize: 13.5,
                          fontWeight: '700',
                          color: theme.textPrimary,
                        }}>
                        No matching sections
                      </Text>
                      <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                        Try &quot;photo&quot;, &quot;checklist&quot;, &quot;visit&quot;, or
                        &quot;timeline&quot;.
                      </Text>
                    </View>
                  ) : (
                    listItems.map((item, idx) => {
                      const showGroupHeader = item.groupLabel !== lastGroup;
                      lastGroup = item.groupLabel;
                      const isActive =
                        controller.activeSectionId === item.id &&
                        (item.actionType === 'scroll' || !item.actionType);
                      const badgeTone = getBadgeTone(item.badgeTone);

                      return (
                        <View
                          key={item.id}
                          onLayout={(e) => {
                            itemOffsetsRef.current[item.id] = e.nativeEvent.layout.y;
                          }}>
                          {showGroupHeader && (
                            <View
                              style={{
                                paddingHorizontal: 8,
                                paddingTop: idx === 0 ? 4 : 10,
                                paddingBottom: 3,
                              }}>
                              <Text
                                style={{
                                  fontSize: 11,
                                  fontWeight: '700',
                                  color: theme.textMuted,
                                  letterSpacing: 0.2,
                                }}>
                                {item.groupLabel}
                              </Text>
                            </View>
                          )}

                          <TouchableOpacity
                            onPress={() => handleSelectItem(item)}
                            activeOpacity={0.72}
                            accessibilityRole="menuitem"
                            accessibilityLabel={item.label}
                            accessibilityState={{ selected: isActive }}
                            style={{
                              position: 'relative',
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 10,
                              minHeight: 38,
                              paddingVertical: 7,
                              paddingHorizontal: 10,
                              paddingLeft: item.indented ? 26 : 12,
                              borderRadius: 11,
                              backgroundColor: isActive ? theme.accentSoftBg : 'transparent',
                            }}>
                            {/* Thin left vertical emerald indicator for active row */}
                            {isActive && (
                              <View
                                style={{
                                  position: 'absolute',
                                  left: item.indented ? 14 : 2,
                                  top: 8,
                                  bottom: 8,
                                  width: 3,
                                  borderRadius: 2,
                                  backgroundColor: theme.accentBright,
                                }}
                              />
                            )}

                            {/* Subtle vertical hierarchy stem for indented sub-sections */}
                            {item.indented && !isActive && (
                              <View
                                style={{
                                  position: 'absolute',
                                  left: 14,
                                  top: 9,
                                  bottom: 9,
                                  width: 1.5,
                                  borderRadius: 1,
                                  backgroundColor: theme.borderHairline,
                                }}
                              />
                            )}

                            {renderSectionIcon(
                              item.iconKey,
                              isActive ? theme.accentBright : theme.textMuted,
                              15
                            )}

                            <Text
                              style={{
                                flex: 1,
                                fontSize: item.indented ? 12.5 : 13.5,
                                fontWeight: isActive ? '700' : '500',
                                color: isActive
                                  ? isDark
                                    ? theme.accentBright
                                    : theme.accent
                                  : theme.textPrimary,
                              }}
                              numberOfLines={2}>
                              {item.label}
                            </Text>

                            {item.badgeText ? (
                              <View
                                style={{
                                  paddingHorizontal: 7,
                                  paddingVertical: 2,
                                  borderRadius: 999,
                                  backgroundColor: badgeTone.bg,
                                }}>
                                <Text
                                  style={{
                                    fontSize: 10,
                                    fontWeight: '700',
                                    color: badgeTone.text,
                                  }}>
                                  {item.badgeText}
                                </Text>
                              </View>
                            ) : isActive ? (
                              <View
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: 3,
                                  backgroundColor: theme.accentBright,
                                }}
                              />
                            ) : (
                              <ChevronRight size={13} color={theme.textMuted} strokeWidth={1.8} />
                            )}
                          </TouchableOpacity>
                        </View>
                      );
                    })
                  )}
                </ScrollView>

              {/* Restrained Active Context Footer */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingHorizontal: 16,
                  paddingVertical: 9,
                  borderTopWidth: 1,
                  borderTopColor: theme.borderHairline,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: theme.accentBright,
                    }}
                  />
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '600',
                      color: theme.textMuted,
                    }}
                    numberOfLines={1}>
                    {activeItemLabel}
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 10.5,
                    fontWeight: '600',
                    color: theme.textMuted,
                  }}>
                  Tap to jump
                </Text>
              </View>
            </Animated.View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </>
  );
}
