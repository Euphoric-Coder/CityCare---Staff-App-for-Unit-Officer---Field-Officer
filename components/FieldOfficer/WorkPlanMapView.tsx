import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import MapView, {
  Marker,
  PROVIDER_DEFAULT,
  PROVIDER_GOOGLE,
  Polyline,
} from 'react-native-maps';
import {
  AlertTriangle,
  ExternalLink,
  LocateFixed,
  MapPinOff,
  Navigation,
  X,
} from 'lucide-react-native';
import {
  Coordinates,
  formatDistance,
  getInitialMapRegion,
  parseCoordinates,
} from 'lib/location';
import { openExternalNavigation } from 'lib/navigation';
import {
  decodeEncodedPolyline,
  formatMinutesAsCompactDuration,
  formatSlaCountdownCompact,
} from 'lib/taskPlanningUtils';
import { normalizeIssuePriorityKey, normalizeIssueStatusKey } from 'lib/taskPriorityConfig';

export interface WorkPlanMapStop {
  issueId: string;
  issueCode: string;
  title: string;
  priority: string;
  status: string;
  bucket: string;
  sequenceOrder: number;
  latitude: number | null;
  longitude: number | null;
  hasValidCoordinates: boolean;
  slaDeadline?: number | null;
  slaBreached?: boolean;
  hasActiveVisit?: boolean;
  legDistanceMeters?: number | null;
  legDistanceSource?: string;
  legTravelMinutes?: number | null;
  estimatedWorkMinutes?: number;
}

interface WorkPlanMapViewProps {
  stops: WorkPlanMapStop[];
  officerOrigin: Coordinates | null;
  hasLocationPermission: boolean;
  routePolyline?: string | null;
  travelEstimateSource?: 'google_routes' | 'straight_line_approx';
  onOpenIssue: (issueId: string) => void;
}

class MapViewportErrorBoundary extends React.Component<
  { children: React.ReactNode; fallback: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function getMarkerColor(stop: WorkPlanMapStop): string {
  const st = normalizeIssueStatusKey(stop.status);
  const pri = normalizeIssuePriorityKey(stop.priority);
  if (stop.bucket === 'completed_today') return '#10B981';
  if (stop.hasActiveVisit) return '#0D9488';
  if (pri === 'critical') return '#DC2626';
  if (st === 'rework_required' || st === 'rework_requested') return '#EA580C';
  if (pri === 'high') return '#D97706';
  return '#2563EB';
}

export default function WorkPlanMapView({
  stops,
  officerOrigin,
  hasLocationPermission,
  routePolyline,
  travelEstimateSource,
  onOpenIssue,
}: WorkPlanMapViewProps) {
  const isDark = useColorScheme() === 'dark';
  const mapRef = useRef<MapView | null>(null);
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [isMapReady, setIsMapReady] = useState(false);

  const geoStops = useMemo(
    () =>
      stops
        .filter(
          (s) =>
            s.hasValidCoordinates &&
            typeof s.latitude === 'number' &&
            typeof s.longitude === 'number'
        )
        .sort((a, b) => {
          const ao = a.sequenceOrder > 0 ? a.sequenceOrder : 9999;
          const bo = b.sequenceOrder > 0 ? b.sequenceOrder : 9999;
          return ao - bo;
        }),
    [stops]
  );

  const missingCoordsCount = stops.length - geoStops.length;

  const polylineCoords = useMemo(() => {
    const decoded = decodeEncodedPolyline(routePolyline);
    if (decoded.length >= 2) return decoded;

    const fallback: Coordinates[] = [];
    if (officerOrigin) fallback.push(officerOrigin);
    for (const s of geoStops) {
      if (s.bucket === 'in_progress' || s.bucket === 'upcoming') {
        const c = parseCoordinates(s.latitude, s.longitude);
        if (c) fallback.push(c);
      }
    }
    return fallback;
  }, [geoStops, officerOrigin, routePolyline]);

  const initialRegion = useMemo(() => {
    const first = geoStops[0];
    const dest = first ? parseCoordinates(first.latitude, first.longitude) : null;
    return (
      getInitialMapRegion(dest ?? officerOrigin, officerOrigin) ?? {
        latitude: 25.3176,
        longitude: 82.9739,
        latitudeDelta: 0.05,
        longitudeDelta: 0.05,
      }
    );
  }, [geoStops, officerOrigin]);

  const fitAllStops = useCallback(() => {
    if (!mapRef.current || !isMapReady) return;
    const coords: Coordinates[] = [];
    if (officerOrigin) coords.push(officerOrigin);
    for (const s of geoStops) {
      const c = parseCoordinates(s.latitude, s.longitude);
      if (c) coords.push(c);
    }
    if (coords.length >= 2) {
      mapRef.current.fitToCoordinates(coords, {
        edgePadding: { top: 56, right: 44, bottom: 130, left: 44 },
        animated: true,
      });
    } else if (coords.length === 1) {
      mapRef.current.animateToRegion(
        {
          latitude: coords[0].latitude,
          longitude: coords[0].longitude,
          latitudeDelta: 0.01,
          longitudeDelta: 0.01,
        },
        400
      );
    }
  }, [geoStops, isMapReady, officerOrigin]);

  useEffect(() => {
    if (isMapReady) {
      const t = setTimeout(fitAllStops, 180);
      return () => clearTimeout(t);
    }
  }, [fitAllStops, isMapReady, geoStops.length]);

  const selectedStop = useMemo(
    () => stops.find((s) => String(s.issueId) === String(selectedStopId)) ?? geoStops[0] ?? null,
    [geoStops, selectedStopId, stops]
  );

  const cardBg = isDark ? '#0F172A' : '#FFFFFF';
  const borderCol = isDark ? '#334155' : '#E2E8F0';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  if (geoStops.length === 0) {
    return (
      <View
        style={{
          marginHorizontal: 16,
          marginTop: 12,
          padding: 24,
          borderRadius: 20,
          backgroundColor: cardBg,
          borderWidth: 1,
          borderColor: borderCol,
          alignItems: 'center',
          gap: 10,
        }}>
        <MapPinOff size={28} color={textMuted} />
        <Text style={{ fontSize: 15, fontWeight: '800', color: textPrimary }}>
          No Geolocated Route Stops
        </Text>
        <Text style={{ fontSize: 12.5, textAlign: 'center', color: textMuted }}>
          Assigned issues are missing valid latitude/longitude coordinates. Review them in List
          view.
        </Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, marginHorizontal: 16, marginTop: 10, marginBottom: 16 }}>
      <View
        style={{
          height: 410,
          borderRadius: 22,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: borderCol,
          backgroundColor: isDark ? '#020617' : '#E2E8F0',
        }}>
        <MapViewportErrorBoundary
          fallback={
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 }}>
              <AlertTriangle size={26} color="#F59E0B" />
              <Text style={{ marginTop: 8, fontSize: 13, fontWeight: '700', color: textPrimary }}>
                Map could not be initialized on this device.
              </Text>
            </View>
          }>
          <MapView
            ref={mapRef}
            provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : PROVIDER_DEFAULT}
            style={StyleSheet.absoluteFill}
            initialRegion={initialRegion}
            showsUserLocation={hasLocationPermission}
            showsMyLocationButton={false}
            onMapReady={() => setIsMapReady(true)}>
            {polylineCoords.length >= 2 && (
              <Polyline
                coordinates={polylineCoords}
                strokeColor="#0D9488"
                strokeWidth={3.5}
                lineDashPattern={
                  travelEstimateSource === 'google_routes' ? undefined : [8, 6]
                }
              />
            )}

            {geoStops.map((stop) => {
              const color = getMarkerColor(stop);
              const isSelected = selectedStop?.issueId === stop.issueId;
              const label =
                stop.sequenceOrder > 0
                  ? String(stop.sequenceOrder)
                  : stop.bucket === 'completed_today'
                    ? '✓'
                    : '•';
              return (
                <Marker
                  key={stop.issueId}
                  coordinate={{
                    latitude: stop.latitude as number,
                    longitude: stop.longitude as number,
                  }}
                  onPress={() => setSelectedStopId(stop.issueId)}>
                  <View
                    style={{
                      width: isSelected ? 34 : 28,
                      height: isSelected ? 34 : 28,
                      borderRadius: 17,
                      backgroundColor: color,
                      borderWidth: isSelected ? 3 : 2,
                      borderColor: '#FFFFFF',
                      alignItems: 'center',
                      justifyContent: 'center',
                      shadowColor: '#000',
                      shadowOpacity: 0.35,
                      shadowRadius: 4,
                      elevation: 5,
                    }}>
                    <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '900' }}>
                      {label}
                    </Text>
                  </View>
                </Marker>
              );
            })}
          </MapView>
        </MapViewportErrorBoundary>

        {/* Route Source Pill + Re-center */}
        <View
          style={{
            position: 'absolute',
            top: 10,
            left: 10,
            right: 10,
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}>
          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 999,
              backgroundColor: isDark ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.94)',
              borderWidth: 1,
              borderColor: borderCol,
            }}>
            <Text style={{ fontSize: 10.5, fontWeight: '800', color: textPrimary }}>
              {travelEstimateSource === 'google_routes'
                ? 'Road Route Preview'
                : 'Straight-Line Sequence Preview'}
            </Text>
          </View>

          <TouchableOpacity
            onPress={fitAllStops}
            activeOpacity={0.8}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: isDark ? 'rgba(15, 23, 42, 0.9)' : '#FFFFFF',
              borderWidth: 1,
              borderColor: borderCol,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <LocateFixed size={16} color={isDark ? '#5EEAD4' : '#0D9488'} />
          </TouchableOpacity>
        </View>

        {/* Missing coordinates badge */}
        {missingCoordsCount > 0 && (
          <View
            style={{
              position: 'absolute',
              top: 52,
              left: 10,
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 8,
              backgroundColor: 'rgba(245, 158, 11, 0.92)',
            }}>
            <Text style={{ fontSize: 10, fontWeight: '800', color: '#FFFFFF' }}>
              {missingCoordsCount} missing GPS coordinates
            </Text>
          </View>
        )}

        {/* Selected Stop Compact Preview */}
        {selectedStop && (
          <View
            style={{
              position: 'absolute',
              left: 10,
              right: 10,
              bottom: 10,
              borderRadius: 16,
              backgroundColor: isDark ? 'rgba(15, 23, 42, 0.95)' : 'rgba(255, 255, 255, 0.97)',
              borderWidth: 1,
              borderColor: borderCol,
              padding: 12,
              gap: 8,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  backgroundColor: getMarkerColor(selectedStop),
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}>
                  {selectedStop.sequenceOrder > 0 ? selectedStop.sequenceOrder : '✓'}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 10, fontWeight: '800', color: textMuted }}>
                  #{selectedStop.issueCode} · {selectedStop.priority.toUpperCase()}
                  {selectedStop.hasActiveVisit ? ' · ACTIVE VISIT' : ''}
                </Text>
                <Text
                  style={{ fontSize: 13.5, fontWeight: '800', color: textPrimary }}
                  numberOfLines={1}>
                  {selectedStop.title}
                </Text>
                <Text style={{ fontSize: 11, color: textMuted, marginTop: 2 }}>
                  {formatSlaCountdownCompact(selectedStop.slaDeadline, selectedStop.slaBreached).label}
                  {typeof selectedStop.legDistanceMeters === 'number'
                    ? ` · ${formatDistance(selectedStop.legDistanceMeters)} (${selectedStop.legDistanceSource === 'google_routes' ? 'road estimate' : 'straight-line'})`
                    : ''}
                  {typeof selectedStop.estimatedWorkMinutes === 'number'
                    ? ` · ~${formatMinutesAsCompactDuration(selectedStop.estimatedWorkMinutes)} work`
                    : ''}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setSelectedStopId(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <X size={16} color={textMuted} />
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => onOpenIssue(selectedStop.issueId)}
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  borderRadius: 10,
                  backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}>
                <ExternalLink size={14} color={textPrimary} />
                <Text style={{ fontSize: 12, fontWeight: '700', color: textPrimary }}>
                  View Issue
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() =>
                  void openExternalNavigation({
                    latitude: selectedStop.latitude as number,
                    longitude: selectedStop.longitude as number,
                  })
                }
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  borderRadius: 10,
                  backgroundColor: '#0D9488',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}>
                <Navigation size={14} color="#FFFFFF" />
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#FFFFFF' }}>Navigate</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>

      {/* Compact Legend */}
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 10,
          marginTop: 10,
          paddingHorizontal: 4,
        }}>
        {[
          { label: 'Active Visit', color: '#0D9488' },
          { label: 'Critical', color: '#DC2626' },
          { label: 'Rework', color: '#EA580C' },
          { label: 'High', color: '#D97706' },
          { label: 'Standard', color: '#2563EB' },
          { label: 'Done Today', color: '#10B981' },
        ].map((item) => (
          <View key={item.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: item.color }} />
            <Text style={{ fontSize: 11, fontWeight: '600', color: textMuted }}>{item.label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
