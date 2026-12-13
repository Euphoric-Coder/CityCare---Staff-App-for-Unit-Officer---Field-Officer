import React, { useEffect, useRef, useState } from 'react';
import { Animated, LayoutChangeEvent, StyleProp, View, ViewStyle } from 'react-native';
import { SectionNavigationController, ViewNode } from 'hooks/useSectionNavigation';

interface HighlightedSectionProps {
  sectionId: string;
  controller: SectionNavigationController;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  borderRadius?: number;
  highlightColor?: string;
}

/**
 * Registers section node & layout coordinates in the parent ScrollView coordinate
 * system and renders a transient non-intrusive highlight ring on Quick Nav jump.
 */
export default function HighlightedSection({
  sectionId,
  controller,
  children,
  style,
  borderRadius = 24,
  highlightColor = '#10B981',
}: HighlightedSectionProps) {
  const viewRef = useRef<ViewNode | null>(null);
  const [pulseOpacity] = useState(() => new Animated.Value(0));
  const isHighlighted = controller.highlightedSectionId === sectionId;

  useEffect(() => {
    controller.registerNode(sectionId, viewRef.current);
    return () => {
      controller.registerNode(sectionId, null);
    };
  }, [controller, sectionId]);

  useEffect(() => {
    if (!isHighlighted) {
      pulseOpacity.setValue(0);
      return;
    }

    if (controller.reduceMotion) {
      pulseOpacity.setValue(1);
      return;
    }

    pulseOpacity.setValue(0);
    const anim = Animated.sequence([
      Animated.timing(pulseOpacity, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.delay(950),
      Animated.timing(pulseOpacity, {
        toValue: 0,
        duration: 420,
        useNativeDriver: true,
      }),
    ]);
    anim.start();

    return () => {
      anim.stop();
    };
  }, [controller.reduceMotion, isHighlighted, pulseOpacity]);

  const handleLayout = (event: LayoutChangeEvent) => {
    controller.measureSectionNode(
      sectionId,
      viewRef.current,
      event.nativeEvent.layout.y,
      event.nativeEvent.layout.height
    );
  };

  return (
    <View
      ref={viewRef}
      collapsable={false}
      onLayout={handleLayout}
      style={[{ position: 'relative' }, style]}>
      {children}
      {isHighlighted && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -2,
            left: -2,
            right: -2,
            bottom: -2,
            borderRadius,
            borderWidth: 2,
            borderColor: highlightColor,
            backgroundColor: 'rgba(16, 185, 129, 0.06)',
            opacity: pulseOpacity,
            zIndex: 40,
          }}
        />
      )}
    </View>
  );
}
