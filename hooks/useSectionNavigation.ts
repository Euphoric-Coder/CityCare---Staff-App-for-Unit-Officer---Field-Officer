import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  View,
} from 'react-native';
import {
  SectionMeasurement,
  SectionNavigationItem,
  resolveActiveSectionId,
} from 'lib/sectionNavigation';

export type ScrollViewNode = React.ElementRef<typeof ScrollView>;
export type ViewNode = React.ElementRef<typeof View>;

export interface UseSectionNavigationOptions {
  scrollViewRef?: React.RefObject<ScrollViewNode | null>;
  onScrollToOffset?: (y: number, animated: boolean) => void;
  items: SectionNavigationItem[];
  headerClearance?: number;
}

export interface SectionNavigationController {
  activeSectionId: string | null;
  highlightedSectionId: string | null;
  reduceMotion: boolean;
  setScrollContentNode: (node: ViewNode | null) => void;
  registerNode: (sectionId: string, node: ViewNode | null) => void;
  measureSectionNode: (
    sectionId: string,
    node: ViewNode | null,
    fallbackY: number,
    fallbackHeight: number
  ) => void;
  registerExpandCallback: (sectionId: string, cb: (() => void) | undefined) => void;
  remeasureSection: (sectionId: string) => Promise<number | null>;
  scrollToSection: (sectionId: string, parentId?: string) => Promise<void>;
  scrollToTop: () => void;
  handleScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

export function useSectionNavigation({
  scrollViewRef,
  onScrollToOffset,
  items,
  headerClearance = 16,
}: UseSectionNavigationOptions): SectionNavigationController {
  const scrollContentNodeRef = useRef<ViewNode | null>(null);
  const nodeRefs = useRef<Record<string, ViewNode | null>>({});
  const layoutsRef = useRef<Record<string, SectionMeasurement>>({});
  const expandCallbacksRef = useRef<Record<string, () => void>>({});
  const lastScrollYRef = useRef<number>(0);
  const lastThrottleTsRef = useRef<number>(0);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [activeSectionId, setActiveSectionId] = useState<string | null>('overview');
  const [highlightedSectionId, setHighlightedSectionId] = useState<string | null>(null);
  const [reduceMotion, setReduceMotion] = useState<boolean>(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});

    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (enabled) => {
      if (mounted) setReduceMotion(Boolean(enabled));
    });

    return () => {
      mounted = false;
      sub?.remove?.();
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    };
  }, []);

  const performScroll = useCallback(
    (y: number, animated: boolean) => {
      if (onScrollToOffset) {
        onScrollToOffset(y, animated);
      } else {
        scrollViewRef?.current?.scrollTo({ y, animated });
      }
    },
    [onScrollToOffset, scrollViewRef]
  );

  const setScrollContentNode = useCallback((node: ViewNode | null) => {
    scrollContentNodeRef.current = node;
  }, []);

  const registerNode = useCallback((sectionId: string, node: ViewNode | null) => {
    if (node) {
      nodeRefs.current[sectionId] = node;
    } else {
      delete nodeRefs.current[sectionId];
    }
  }, []);

  const measureSectionNode = useCallback(
    (sectionId: string, node: ViewNode | null, fallbackY: number, fallbackHeight: number) => {
      const contentNode = scrollContentNodeRef.current;
      if (node && contentNode && typeof node.measureLayout === 'function') {
        try {
          node.measureLayout(
            contentNode,
            (_x: number, y: number, _width: number, height: number) => {
              layoutsRef.current[sectionId] = { id: sectionId, y, height };
            },
            () => {
              layoutsRef.current[sectionId] = {
                id: sectionId,
                y: fallbackY,
                height: fallbackHeight,
              };
            }
          );
          return;
        } catch {
          // Fallback below
        }
      }
      layoutsRef.current[sectionId] = { id: sectionId, y: fallbackY, height: fallbackHeight };
    },
    []
  );

  const registerExpandCallback = useCallback(
    (sectionId: string, cb: (() => void) | undefined) => {
      if (cb) {
        expandCallbacksRef.current[sectionId] = cb;
      } else {
        delete expandCallbacksRef.current[sectionId];
      }
    },
    []
  );

  const remeasureSection = useCallback(async (sectionId: string): Promise<number | null> => {
    const node = nodeRefs.current[sectionId];
    const contentNode = scrollContentNodeRef.current;
    if (node && contentNode && typeof node.measureLayout === 'function') {
      return new Promise((resolve) => {
        try {
          node.measureLayout(
            contentNode,
            (_x: number, y: number, _width: number, height: number) => {
              layoutsRef.current[sectionId] = { id: sectionId, y, height };
              resolve(y);
            },
            () => {
              resolve(layoutsRef.current[sectionId]?.y ?? null);
            }
          );
        } catch {
          resolve(layoutsRef.current[sectionId]?.y ?? null);
        }
      });
    }
    return layoutsRef.current[sectionId]?.y ?? null;
  }, []);

  const remeasureVisibleSections = useCallback(async () => {
    const visibleScrollIds = items
      .filter((i) => i.visible && i.actionType === 'scroll')
      .map((i) => i.id);
    await Promise.all(visibleScrollIds.map((id) => remeasureSection(id)));
  }, [items, remeasureSection]);

  const triggerHighlight = useCallback((sectionId: string) => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    setHighlightedSectionId(sectionId);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedSectionId(null);
    }, 1650);
  }, []);

  const scrollToTop = useCallback(() => {
    performScroll(0, !reduceMotion);
    lastScrollYRef.current = 0;
    setActiveSectionId('overview');
    triggerHighlight('overview');
  }, [performScroll, reduceMotion, triggerHighlight]);

  const scrollToSection = useCallback(
    async (sectionId: string, parentId?: string) => {
      if (sectionId === 'back_to_top') {
        scrollToTop();
        return;
      }

      const parentExpand = parentId ? expandCallbacksRef.current[parentId] : undefined;
      const selfExpand = expandCallbacksRef.current[sectionId];
      const didExpand = Boolean(parentExpand || selfExpand);

      if (parentExpand) parentExpand();
      if (selfExpand) selfExpand();

      if (didExpand) {
        await new Promise<void>((resolve) => {
          if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
          settleTimerRef.current = setTimeout(() => resolve(), reduceMotion ? 40 : 210);
        });
      } else {
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve());
        });
      }

      await remeasureVisibleSections();
      let targetY = await remeasureSection(sectionId);
      if (targetY === null && parentId) {
        targetY = await remeasureSection(parentId);
      }

      if (targetY !== null) {
        const destY = Math.max(0, targetY - headerClearance);
        performScroll(destY, !reduceMotion);
        lastScrollYRef.current = destY;
      } else if (sectionId === 'overview') {
        performScroll(0, !reduceMotion);
      }

      setActiveSectionId(sectionId);
      triggerHighlight(sectionId);
    },
    [
      headerClearance,
      performScroll,
      reduceMotion,
      remeasureSection,
      remeasureVisibleSections,
      scrollToTop,
      triggerHighlight,
    ]
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const scrollY = event.nativeEvent.contentOffset.y;
      lastScrollYRef.current = scrollY;

      const now = Date.now();
      if (now - lastThrottleTsRef.current < 120) return;
      lastThrottleTsRef.current = now;

      const visibleMeasurements: SectionMeasurement[] = [];
      for (const item of items) {
        if (!item.visible || item.actionType !== 'scroll') continue;
        const m = layoutsRef.current[item.id];
        if (m) visibleMeasurements.push(m);
      }

      const nextActive = resolveActiveSectionId(scrollY, headerClearance, visibleMeasurements);
      if (nextActive && nextActive !== activeSectionId) {
        setActiveSectionId(nextActive);
      }
    },
    [activeSectionId, headerClearance, items]
  );

  return useMemo(
    () => ({
      activeSectionId,
      highlightedSectionId,
      reduceMotion,
      setScrollContentNode,
      registerNode,
      measureSectionNode,
      registerExpandCallback,
      remeasureSection,
      scrollToSection,
      scrollToTop,
      handleScroll,
    }),
    [
      activeSectionId,
      handleScroll,
      highlightedSectionId,
      measureSectionNode,
      reduceMotion,
      registerExpandCallback,
      registerNode,
      remeasureSection,
      scrollToSection,
      scrollToTop,
      setScrollContentNode,
    ]
  );
}
