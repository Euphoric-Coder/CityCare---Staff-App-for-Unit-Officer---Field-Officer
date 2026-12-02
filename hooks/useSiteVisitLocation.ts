import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking } from 'react-native';
import * as Location from 'expo-location';
import {
  calculateStraightLineDistanceMeters,
  Coordinates,
  isValidCoordinates,
  parseCoordinates,
} from 'lib/location';
import { roundDistanceMeters, SITE_VISIT_CONFIG, validateGpsReading } from 'lib/siteVisitConfig';

export interface SiteVisitGpsReading {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
  isMocked: boolean;
}

export type SiteVisitLocationErrorCode =
  | 'PERMISSION_DENIED'
  | 'SERVICES_DISABLED'
  | 'TIMEOUT'
  | 'WEAK_GPS_ACCURACY'
  | 'STALE_LOCATION'
  | 'INVALID_COORDINATES'
  | 'MISSING_ISSUE_COORDS'
  | 'UNAVAILABLE';

export interface SiteVisitLocationError {
  code: SiteVisitLocationErrorCode;
  message: string;
  canOpenSettings?: boolean;
}

export type AcquireSiteVisitLocationResult =
  | {
      ok: true;
      reading: SiteVisitGpsReading;
      distanceMeters: number | null;
      withinCheckInRadius: boolean;
    }
  | {
      ok: false;
      code: SiteVisitLocationErrorCode;
      message: string;
      canOpenSettings?: boolean;
      reading?: SiteVisitGpsReading | null;
      distanceMeters?: number | null;
    };

interface UseSiteVisitLocationParams {
  issueLatitude?: string | number | null;
  issueLongitude?: string | number | null;
}

export function useSiteVisitLocation({
  issueLatitude,
  issueLongitude,
}: UseSiteVisitLocationParams) {
  const [gpsReading, setGpsReading] = useState<SiteVisitGpsReading | null>(null);
  const [isAcquiring, setIsAcquiring] = useState(false);
  const [permissionState, setPermissionState] = useState<'unknown' | 'granted' | 'denied'>(
    'unknown'
  );
  const [errorState, setErrorState] = useState<SiteVisitLocationError | null>(null);

  const isMountedRef = useRef(true);
  const lastReadingRef = useRef<SiteVisitGpsReading | null>(null);
  const inFlightPromiseRef = useRef<Promise<AcquireSiteVisitLocationResult> | null>(null);
  const activeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (activeTimeoutRef.current !== null) {
        clearTimeout(activeTimeoutRef.current);
        activeTimeoutRef.current = null;
      }
    };
  }, []);

  const issueCoordinates: Coordinates | null = useMemo(
    () => parseCoordinates(issueLatitude, issueLongitude),
    [issueLatitude, issueLongitude]
  );

  const distanceMeters = useMemo(() => {
    if (!gpsReading || !issueCoordinates || !isValidCoordinates(issueCoordinates)) {
      return null;
    }
    const rawDistance = calculateStraightLineDistanceMeters(
      { latitude: gpsReading.latitude, longitude: gpsReading.longitude },
      issueCoordinates
    );
    if (rawDistance === null || !Number.isFinite(rawDistance)) {
      return null;
    }
    return roundDistanceMeters(rawDistance);
  }, [gpsReading, issueCoordinates]);

  const isWithinCheckInRadius = useMemo(() => {
    if (distanceMeters === null || distanceMeters < 0) return null;
    return distanceMeters <= SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES;
  }, [distanceMeters]);

  const accuracyStatus = useMemo<'good' | 'weak' | 'unknown'>(() => {
    if (!gpsReading) return 'unknown';
    return gpsReading.accuracy <= SITE_VISIT_CONFIG.MAX_GPS_ACCURACY_METRES ? 'good' : 'weak';
  }, [gpsReading]);

  const acquireLocation = useCallback(
    async (options?: {
      forceFresh?: boolean;
      purpose?: 'proximity' | 'check_in' | 'check_out';
    }): Promise<AcquireSiteVisitLocationResult> => {
      if (inFlightPromiseRef.current) {
        return inFlightPromiseRef.current;
      }

      const purpose = options?.purpose ?? 'proximity';
      const forceFresh = options?.forceFresh ?? purpose !== 'proximity';

      // Reuse a sufficiently fresh reading ONLY for non-forced proximity preview checks.
      const cached = lastReadingRef.current;
      if (
        !forceFresh &&
        cached &&
        Date.now() - cached.timestamp <= SITE_VISIT_CONFIG.MAX_LOCATION_AGE_MS &&
        cached.accuracy <= SITE_VISIT_CONFIG.MAX_GPS_ACCURACY_METRES
      ) {
        const cachedDist =
          issueCoordinates && isValidCoordinates(issueCoordinates)
            ? roundDistanceMeters(
                calculateStraightLineDistanceMeters(
                  { latitude: cached.latitude, longitude: cached.longitude },
                  issueCoordinates
                )
              )
            : null;
        return {
          ok: true,
          reading: cached,
          distanceMeters: cachedDist,
          withinCheckInRadius:
            cachedDist !== null && cachedDist >= 0
              ? cachedDist <= SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES
              : false,
        };
      }

      const run = async (): Promise<AcquireSiteVisitLocationResult> => {
        if (isMountedRef.current) {
          setIsAcquiring(true);
          setErrorState(null);
        }

        try {
          const servicesEnabled = await Location.hasServicesEnabledAsync();
          if (!servicesEnabled) {
            const err: SiteVisitLocationError = {
              code: 'SERVICES_DISABLED',
              message:
                'Device GPS / Location Services are turned off. Enable Location Services and retry.',
            };
            if (isMountedRef.current) setErrorState(err);
            return { ok: false, ...err };
          }

          let perm = await Location.getForegroundPermissionsAsync();
          if (perm.status !== Location.PermissionStatus.GRANTED) {
            perm = await Location.requestForegroundPermissionsAsync();
          }

          if (perm.status !== Location.PermissionStatus.GRANTED) {
            const err: SiteVisitLocationError = {
              code: 'PERMISSION_DENIED',
              message:
                'Location permission is required to verify your site presence. Enable foreground location in Settings.',
              canOpenSettings:
                !perm.canAskAgain || perm.status === Location.PermissionStatus.DENIED,
            };
            if (isMountedRef.current) {
              setPermissionState('denied');
              setErrorState(err);
            }
            return { ok: false, ...err };
          }

          if (isMountedRef.current) {
            setPermissionState('granted');
          }

          const position = await new Promise<Location.LocationObject>((resolve, reject) => {
            if (activeTimeoutRef.current !== null) {
              clearTimeout(activeTimeoutRef.current);
            }

            activeTimeoutRef.current = setTimeout(() => {
              activeTimeoutRef.current = null;
              reject(new Error('GPS_TIMEOUT'));
            }, SITE_VISIT_CONFIG.LOCATION_TIMEOUT_MS);

            Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.High,
            })
              .then((pos) => {
                if (activeTimeoutRef.current !== null) {
                  clearTimeout(activeTimeoutRef.current);
                  activeTimeoutRef.current = null;
                }
                resolve(pos);
              })
              .catch((err) => {
                if (activeTimeoutRef.current !== null) {
                  clearTimeout(activeTimeoutRef.current);
                  activeTimeoutRef.current = null;
                }
                reject(err);
              });
          });

          const rawAcc = position.coords.accuracy;
          const normalizedReading: SiteVisitGpsReading = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: typeof rawAcc === 'number' && Number.isFinite(rawAcc) ? rawAcc : 9999,
            timestamp:
              typeof position.timestamp === 'number' && Number.isFinite(position.timestamp)
                ? position.timestamp
                : Date.now(),
            isMocked: Boolean(position.mocked),
          };

          const computedDist =
            issueCoordinates && isValidCoordinates(issueCoordinates)
              ? roundDistanceMeters(
                  calculateStraightLineDistanceMeters(
                    {
                      latitude: normalizedReading.latitude,
                      longitude: normalizedReading.longitude,
                    },
                    issueCoordinates
                  )
                )
              : null;

          if (isMountedRef.current) {
            setGpsReading(normalizedReading);
            lastReadingRef.current = normalizedReading;
          }

          const validation = validateGpsReading(
            {
              latitude: normalizedReading.latitude,
              longitude: normalizedReading.longitude,
              accuracy: normalizedReading.accuracy,
              sampledAt: normalizedReading.timestamp,
              isMocked: normalizedReading.isMocked,
            },
            Date.now()
          );

          if (!validation.valid) {
            const mappedCode: SiteVisitLocationErrorCode =
              validation.code === 'WEAK_GPS_ACCURACY' || validation.code === 'INVALID_ACCURACY'
                ? 'WEAK_GPS_ACCURACY'
                : validation.code === 'STALE_LOCATION' || validation.code === 'INVALID_TIMESTAMP'
                  ? 'STALE_LOCATION'
                  : 'INVALID_COORDINATES';

            const err: SiteVisitLocationError = {
              code: mappedCode,
              message: validation.message,
            };
            if (isMountedRef.current) setErrorState(err);
            return {
              ok: false,
              ...err,
              reading: normalizedReading,
              distanceMeters: computedDist,
            };
          }

          if (!issueCoordinates || !isValidCoordinates(issueCoordinates)) {
            const err: SiteVisitLocationError = {
              code: 'MISSING_ISSUE_COORDS',
              message:
                'Reported issue coordinates are missing or invalid. You can request a Location Exception for Unit Officer review.',
            };
            if (isMountedRef.current) setErrorState(err);
            return {
              ok: false,
              ...err,
              reading: normalizedReading,
              distanceMeters: null,
            };
          }

          return {
            ok: true,
            reading: normalizedReading,
            distanceMeters: computedDist,
            withinCheckInRadius:
              computedDist !== null && computedDist >= 0
                ? computedDist <= SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES
                : false,
          };
        } catch (caught: any) {
          const isTimeout = caught?.message === 'GPS_TIMEOUT';
          const err: SiteVisitLocationError = {
            code: isTimeout ? 'TIMEOUT' : 'UNAVAILABLE',
            message: isTimeout
              ? `GPS signal timed out after ${Math.round(
                  SITE_VISIT_CONFIG.LOCATION_TIMEOUT_MS / 1000
                )}s. Move outdoors or retry.`
              : 'Unable to determine your current location right now. Please retry.',
          };
          if (isMountedRef.current) setErrorState(err);
          return { ok: false, ...err };
        } finally {
          inFlightPromiseRef.current = null;
          if (isMountedRef.current) {
            setIsAcquiring(false);
          }
        }
      };

      const promise = run();
      inFlightPromiseRef.current = promise;
      return promise;
    },
    [issueCoordinates]
  );

  const openLocationSettings = useCallback(() => {
    void Linking.openSettings();
  }, []);

  return {
    issueCoordinates,
    gpsReading,
    distanceMeters,
    isWithinCheckInRadius,
    accuracyStatus,
    permissionState,
    isAcquiring,
    errorState,
    acquireLocation,
    openLocationSettings,
  };
}
