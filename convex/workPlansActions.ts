'use node';

import { v } from 'convex/values';
import { action } from './_generated/server';
import { internal } from './_generated/api';
import { GOOGLE_ROUTING_CONFIG } from '../lib/taskPriorityConfig';

function parseGoogleDurationSeconds(durationStr?: string | null): number {
  if (!durationStr || typeof durationStr !== 'string') return 0;
  const match = durationStr.match(/^([0-9.]+)s$/i);
  if (!match) return 0;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

/**
 * Bounded, cached server-side Google Routes API enrichment for a Field Officer's
 * active work plan. Never exposes server API credentials to mobile clients and falls
 * back gracefully to straight-line estimates when disabled or unavailable.
 */
export const enrichWorkPlanWithGoogleRoutes = action({
  args: {
    userId: v.id('users'),
    planId: v.id('fieldOfficerWorkPlans'),
    forceRefresh: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{
    updated: boolean;
    roadDataAvailable: boolean;
    reason?: string;
  }> => {
    const context = await ctx.runQuery(internal.workPlans.getGoogleRouteContextInternal, {
      userId: args.userId,
      planId: args.planId,
    });

    if (
      !args.forceRefresh &&
      typeof context.routeEnrichedAt === 'number' &&
      Date.now() - context.routeEnrichedAt < GOOGLE_ROUTING_CONFIG.CACHE_TTL_MS
    ) {
      return {
        updated: false,
        roadDataAvailable: true,
        reason: 'Using recent cached Google road route estimates.',
      };
    }

    const stops = context.stops.slice(0, GOOGLE_ROUTING_CONFIG.MAX_ROUTE_CANDIDATES);
    if (stops.length === 0) {
      return {
        updated: false,
        roadDataAvailable: false,
        reason: 'No geolocated stops available for road routing.',
      };
    }

    // Determine origin + destination + intermediates cleanly
    const origin = context.origin ?? {
      latitude: stops[0].latitude,
      longitude: stops[0].longitude,
    };

    if (!context.origin && stops.length < 2) {
      return {
        updated: false,
        roadDataAvailable: false,
        reason: 'At least two coordinates or an officer origin are required for road route.',
      };
    }

    const apiKey =
      process.env.GOOGLE_MAPS_ROUTES_API_KEY?.trim() ||
      process.env.GOOGLE_MAPS_SERVER_API_KEY?.trim() ||
      process.env.GOOGLE_MAPS_API_KEY?.trim();

    if (!apiKey) {
      return {
        updated: false,
        roadDataAvailable: false,
        reason:
          'Google Routes server key is not configured. Using approximate straight-line route estimates.',
      };
    }

    const routedStops = context.origin ? stops : stops.slice(1);
    const destination = routedStops[routedStops.length - 1];
    const intermediates = routedStops.slice(0, -1).map((s: any) => ({
      location: {
        latLng: {
          latitude: s.latitude,
          longitude: s.longitude,
        },
      },
    }));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), GOOGLE_ROUTING_CONFIG.REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask':
            'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.distanceMeters,routes.legs.duration',
        },
        body: JSON.stringify({
          origin: {
            location: {
              latLng: {
                latitude: origin.latitude,
                longitude: origin.longitude,
              },
            },
          },
          destination: {
            location: {
              latLng: {
                latitude: destination.latitude,
                longitude: destination.longitude,
              },
            },
          },
          intermediates: intermediates.length > 0 ? intermediates : undefined,
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_UNAWARE',
          optimizeWaypointOrder: false,
        }),
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        return {
          updated: false,
          roadDataAvailable: false,
          reason: `Google Routes API returned status ${response.status}; retaining straight-line approximation.`,
        };
      }

      const json: any = await response.json();
      const route = Array.isArray(json?.routes) ? json.routes[0] : null;
      if (!route || !Array.isArray(route.legs)) {
        return {
          updated: false,
          roadDataAvailable: false,
          reason: 'No road route returned for these stops; retaining straight-line approximation.',
        };
      }

      const legEstimates = routedStops.map((stop: any, idx: number) => {
        const leg = route.legs[idx];
        const dist = typeof leg?.distanceMeters === 'number' ? leg.distanceMeters : 0;
        const sec = parseGoogleDurationSeconds(leg?.duration);
        return {
          issueId: stop.issueId,
          distanceMeters: Math.max(0, Math.round(dist)),
          durationMinutes: Math.max(1, Math.round(sec / 60)),
        };
      });

      const totalDist =
        typeof route.distanceMeters === 'number'
          ? route.distanceMeters
          : legEstimates.reduce((acc: number, l: any) => acc + l.distanceMeters, 0);
      const totalSec = parseGoogleDurationSeconds(route.duration);
      const totalMins =
        totalSec > 0
          ? Math.max(1, Math.round(totalSec / 60))
          : legEstimates.reduce((acc: number, l: any) => acc + l.durationMinutes, 0);

      const saved = await ctx.runMutation(internal.workPlans.applyGoogleRouteEstimatesInternal, {
        planId: context.planId,
        expectedRevision: context.planRevision,
        legEstimates,
        totalRoadDistanceMeters: Math.round(totalDist),
        estimatedTravelMinutes: totalMins,
        routePolyline: route.polyline?.encodedPolyline ?? undefined,
      });

      return {
        updated: Boolean(saved?.updated),
        roadDataAvailable: true,
      };
    } catch {
      clearTimeout(timeoutId);
      return {
        updated: false,
        roadDataAvailable: false,
        reason: 'Google Routes request timed out or failed; using straight-line approximation.',
      };
    }
  },
});
