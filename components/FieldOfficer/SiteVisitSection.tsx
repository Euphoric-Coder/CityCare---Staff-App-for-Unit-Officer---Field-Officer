import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native';
import {
  ArrowRightLeft,
  TriangleAlert as AlertTriangle,
  CircleCheck as CheckCircle2,
  Clock,
  Crosshair,
  FileWarning,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react-native';
import { useMutation } from 'convex/react';
import { api } from 'convex/_generated/api';
import { Id } from 'convex/_generated/dataModel';
import { useSiteVisitLocation } from 'hooks/useSiteVisitLocation';
import SiteVisitExceptionBreakdown, {
  VerificationStatusPill,
} from 'components/SiteVisitExceptionBreakdown';
import {
  ExceptionPhaseReviewRecord,
  formatAccuracyLabel,
  formatElapsedTimer,
  formatVisitDate,
  formatVisitDistanceLabel,
  formatVisitDuration,
  formatVisitNumber,
  formatVisitTime,
  getEligibleTransitionPurposes,
  getEligibleVisitOutcomes,
  getEligibleVisitPurposes,
  getVisitOutcomeLabel,
  getVisitPurposeLabel,
  isIssueEligibleForSiteVisit,
  isLegacySiteVisit,
  resolveEffectiveVisitVerification,
  SITE_VISIT_CONFIG,
  SITE_VISIT_EXCEPTION_REASONS,
  SITE_VISIT_POLICY,
  VISIT_OUTCOMES,
  VISIT_PURPOSES,
  VisitOutcome,
  VisitPurpose,
} from 'lib/siteVisitConfig';

export interface VisitPurposeHistoryEntry {
  previousPurpose: VisitPurpose;
  newPurpose: VisitPurpose;
  reason: string;
  changedAt: number;
  previousCustomPurpose?: string;
  newCustomPurpose?: string;
}

export interface SiteVisitRecord {
  _id: Id<'fieldVisits'>;
  issueId: Id<'issues'>;
  visitNumber?: number;
  checkInTime: number;
  checkInAccuracy: number;
  checkInDistance: number;
  checkOutTime?: number | null;
  checkOutAccuracy?: number | null;
  checkOutDistance?: number | null;
  duration?: number | null;
  initialVisitPurpose?: VisitPurpose | null;
  visitPurpose?: VisitPurpose | null;
  customPurpose?: string | null;
  checkInNotes?: string | null;
  visitOutcome?: VisitOutcome | null;
  checkOutNotes?: string | null;
  purposeHistory?: VisitPurposeHistoryEntry[];
  isLegacyVisit?: boolean;
  workCycle?: number | null;
  status: 'active' | 'completed' | 'cancelled';
  verificationStatus: 'verified' | 'requires_review';
  locationVerificationLabel?: string;
  requiresExceptionReview?: boolean;
  exceptionReviewStatus?: 'pending' | 'approved' | 'rejected' | null;
  exceptionReviewerName?: string | null;
  exceptionReviewedAt?: number | null;
  exceptionReviewNotes?: string | null;
  checkInExceptionReview?: ExceptionPhaseReviewRecord | null;
  checkOutExceptionReview?: ExceptionPhaseReviewRecord | null;
  exceptionReason?: string | null;
  cancellationReason?: string | null;
  isExceptionVisit?: boolean;
  isMockedCheckIn?: boolean;
  isMockedCheckOut?: boolean;
}

export interface SiteVisitSectionHandle {
  openCheckInModal: (options?: {
    recommendedPurpose?: VisitPurpose;
    contextMessage?: string;
    onSuccess?: () => void;
  }) => void;
  openChangePurposeModal: (options?: {
    recommendedPurpose?: VisitPurpose;
    contextMessage?: string;
    onSuccess?: () => void;
  }) => void;
  openCheckOutModal: (options?: {
    contextMessage?: string;
    onSuccess?: (result: { outcome?: VisitOutcome }) => void;
  }) => void;
}

interface ActiveVisitWithIssue extends SiteVisitRecord {
  issueSummary?: {
    _id: Id<'issues'>;
    issueCode?: string;
    title?: string;
    status?: string;
  } | null;
}

interface SiteVisitSectionProps {
  userId?: Id<'users'>;
  issueId: Id<'issues'>;
  issueCode?: string;
  issueTitle?: string;
  issueStatus: string;
  issuePriority?: string | null;
  issueSlaBreached?: boolean | null;
  issueEscalation?: {
    category?: string | null;
    priority?: string | null;
  } | null;
  isAssignedToCurrentOfficer: boolean;
  issueLatitude?: string | number | null;
  issueLongitude?: string | number | null;
  activeVisitForOfficer: ActiveVisitWithIssue | null | undefined;
  visitHistory: SiteVisitRecord[] | undefined;
}

function getFriendlyMutationError(error: any): { message: string; isNetwork: boolean } {
  const raw = String(error?.data ?? error?.message ?? 'Unexpected error');
  const lower = raw.toLowerCase();
  const isNetwork =
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('offline') ||
    lower.includes('timeout') ||
    lower.includes('connection');

  const cleaned = raw
    .replace(/^ConvexError:\s*/i, '')
    .replace(/^Uncaught Error:\s*/i, '')
    .trim();

  return {
    message: isNetwork
      ? 'Network unavailable. Check your internet connection and retry.'
      : cleaned || 'Unable to complete request. Please try again.',
    isNetwork,
  };
}

const SiteVisitSection = forwardRef<SiteVisitSectionHandle, SiteVisitSectionProps>(
  function SiteVisitSection(
    {
      userId,
      issueId,
      issueCode,
      issueTitle,
      issueStatus,
      issuePriority,
      issueSlaBreached,
      issueEscalation,
      isAssignedToCurrentOfficer,
      issueLatitude,
      issueLongitude,
      activeVisitForOfficer,
      visitHistory,
    },
    ref
  ) {
    const isDark = useColorScheme() === 'dark';

    const checkInMutation = useMutation(api.fieldVisits.checkInToIssue);
    const checkOutMutation = useMutation(api.fieldVisits.checkOutFromIssue);
    const changePurposeMutation = useMutation(api.fieldVisits.changeVisitPurpose);
    const requestExceptionMutation = useMutation(api.fieldVisits.requestLocationException);
    const cancelVisitMutation = useMutation(api.fieldVisits.cancelActiveVisit);

    const {
      issueCoordinates,
      gpsReading,
      distanceMeters,
      isWithinCheckInRadius,
      accuracyStatus,
      isAcquiring,
      errorState,
      acquireLocation,
      openLocationSettings,
    } = useSiteVisitLocation({
      issueLatitude,
      issueLongitude,
    });

    const [isMutating, setIsMutating] = useState(false);
    const submitLockRef = useRef(false);
    const isMountedRef = useRef(true);

    const [nowMs, setNowMs] = useState(() => Date.now());
    const [showLastVisitDetails, setShowLastVisitDetails] = useState(false);

    // Check-In Purpose Modal state (never preselected)
    const [showCheckInModal, setShowCheckInModal] = useState(false);
    const [selectedCheckInPurpose, setSelectedCheckInPurpose] = useState<VisitPurpose | null>(null);
    const [checkInCustomPurpose, setCheckInCustomPurpose] = useState('');
    const [checkInNotes, setCheckInNotes] = useState('');
    const [recommendedCheckInPurpose, setRecommendedCheckInPurpose] = useState<VisitPurpose | null>(
      null
    );
    const [checkInContextMessage, setCheckInContextMessage] = useState<string | null>(null);
    const pendingCheckInSuccessRef = useRef<(() => void) | null>(null);

    // Check-Out Outcome Modal state (never preselected)
    const [showCheckOutModal, setShowCheckOutModal] = useState(false);
    const [selectedOutcome, setSelectedOutcome] = useState<VisitOutcome | null>(null);
    const [checkOutNotes, setCheckOutNotes] = useState('');
    const [checkOutContextMessage, setCheckOutContextMessage] = useState<string | null>(null);
    const pendingCheckOutSuccessRef = useRef<((result: { outcome?: VisitOutcome }) => void) | null>(
      null
    );

    // Mid-Visit Purpose Change Modal state
    const [showChangePurposeModal, setShowChangePurposeModal] = useState(false);
    const [selectedNewPurpose, setSelectedNewPurpose] = useState<VisitPurpose | null>(null);
    const [newCustomPurpose, setNewCustomPurpose] = useState('');
    const [purposeChangeReason, setPurposeChangeReason] = useState('');
    const [recommendedTransitionPurpose, setRecommendedTransitionPurpose] =
      useState<VisitPurpose | null>(null);
    const [changePurposeContextMessage, setChangePurposeContextMessage] = useState<string | null>(
      null
    );
    const pendingPurposeSuccessRef = useRef<(() => void) | null>(null);

    // Exception Modal state (operational purpose kept separate from GPS exception reason)
    const [showExceptionModal, setShowExceptionModal] = useState(false);
    const [selectedExceptionReason, setSelectedExceptionReason] = useState<string>(
      SITE_VISIT_EXCEPTION_REASONS[0]
    );
    const [exceptionDetails, setExceptionDetails] = useState('');
    const [selectedExceptionPurpose, setSelectedExceptionPurpose] = useState<VisitPurpose | null>(
      null
    );
    const [exceptionCustomPurpose, setExceptionCustomPurpose] = useState('');
    const [exceptionCheckInNotes, setExceptionCheckInNotes] = useState('');

    // Cancel & No-GPS Checkout Modal state
    const [showCancelModal, setShowCancelModal] = useState(false);
    const [cancelReason, setCancelReason] = useState('');

    const [showNoGpsCheckoutModal, setShowNoGpsCheckoutModal] = useState(false);
    const [noGpsCheckoutReason, setNoGpsCheckoutReason] = useState('');

    useEffect(() => {
      isMountedRef.current = true;
      return () => {
        isMountedRef.current = false;
      };
    }, []);

    const activeVisitForThisIssue = useMemo(() => {
      if (activeVisitForOfficer && activeVisitForOfficer.issueId === issueId) {
        return activeVisitForOfficer;
      }
      return visitHistory?.find((visit) => visit.status === 'active') ?? null;
    }, [activeVisitForOfficer, issueId, visitHistory]);

    const conflictingActiveVisit = useMemo(() => {
      if (activeVisitForOfficer && activeVisitForOfficer.issueId !== issueId) {
        return activeVisitForOfficer;
      }
      return null;
    }, [activeVisitForOfficer, issueId]);

    const latestCompletedVisit = useMemo(() => {
      if (!visitHistory || visitHistory.length === 0) return null;
      const completed = visitHistory.filter((visit) => visit.status === 'completed');
      return completed.length > 0 ? completed[completed.length - 1] : null;
    }, [visitHistory]);

    const issueEligibilityInput = useMemo(
      () => ({
        status: issueStatus,
        priority: issuePriority,
        slaBreached: issueSlaBreached,
        escalation: issueEscalation,
      }),
      [issueStatus, issuePriority, issueSlaBreached, issueEscalation]
    );

    const eligiblePurposes = useMemo(
      () => getEligibleVisitPurposes(issueEligibilityInput),
      [issueEligibilityInput]
    );

    const eligibleTransitionPurposes = useMemo(
      () =>
        getEligibleTransitionPurposes({
          currentPurpose: activeVisitForThisIssue?.visitPurpose ?? null,
          issue: issueEligibilityInput,
        }),
      [activeVisitForThisIssue?.visitPurpose, issueEligibilityInput]
    );

    const eligibleOutcomes = useMemo(
      () => getEligibleVisitOutcomes(activeVisitForThisIssue?.visitPurpose ?? null),
      [activeVisitForThisIssue?.visitPurpose]
    );

    const activeIsLegacyVisit = activeVisitForThisIssue
      ? isLegacySiteVisit(activeVisitForThisIssue)
      : false;

    // Local 1-second timer only while this issue has an active visit (zero Convex polling).
    useEffect(() => {
      if (!activeVisitForThisIssue) return;
      const immediate = setTimeout(() => {
        setNowMs(Date.now());
      }, 0);
      const timer = setInterval(() => {
        setNowMs(Date.now());
      }, 1000);
      return () => {
        clearTimeout(immediate);
        clearInterval(timer);
      };
    }, [activeVisitForThisIssue]);

    const isEligibleStatus = isIssueEligibleForSiteVisit(issueStatus);
    const isVerifying = isAcquiring || isMutating;

    const isCheckInDisabled =
      !userId ||
      !isAssignedToCurrentOfficer ||
      !isEligibleStatus ||
      Boolean(conflictingActiveVisit) ||
      isVerifying;

    const handleRefreshLocation = async () => {
      if (isVerifying) return;
      await acquireLocation({ forceFresh: true, purpose: 'proximity' });
    };

    const openCheckInModal = (options?: {
      recommendedPurpose?: VisitPurpose;
      contextMessage?: string;
      onSuccess?: () => void;
    }) => {
      if (isCheckInDisabled) return;
      setSelectedCheckInPurpose(null);
      setCheckInCustomPurpose('');
      setCheckInNotes('');
      setRecommendedCheckInPurpose(options?.recommendedPurpose ?? null);
      setCheckInContextMessage(options?.contextMessage ?? null);
      pendingCheckInSuccessRef.current = options?.onSuccess ?? null;
      setShowCheckInModal(true);
    };

    const closeCheckInModal = () => {
      setShowCheckInModal(false);
      setRecommendedCheckInPurpose(null);
      setCheckInContextMessage(null);
      pendingCheckInSuccessRef.current = null;
    };

    const handoffToExceptionModal = (defaultGpsReason?: string) => {
      if (defaultGpsReason) {
        setSelectedExceptionReason(defaultGpsReason);
      }
      if (selectedCheckInPurpose) {
        setSelectedExceptionPurpose(selectedCheckInPurpose);
        setExceptionCustomPurpose(checkInCustomPurpose);
      }
      if (checkInNotes.trim()) {
        setExceptionCheckInNotes(checkInNotes);
      }
      setShowCheckInModal(false);
      setShowExceptionModal(true);
    };

    const openExceptionModalDirectly = () => {
      setShowExceptionModal(true);
    };

    const executeCheckIn = async () => {
      if (!userId || submitLockRef.current || isCheckInDisabled) return;

      if (!selectedCheckInPurpose) {
        Alert.alert(
          'Purpose Required',
          'Please explicitly select the purpose of this site visit before checking in.'
        );
        return;
      }

      const cleanCustomPurpose = checkInCustomPurpose.trim();
      if (
        selectedCheckInPurpose === 'other' &&
        cleanCustomPurpose.length < SITE_VISIT_POLICY.MIN_CUSTOM_PURPOSE_LENGTH
      ) {
        Alert.alert(
          'Description Required',
          `Describe the custom visit purpose (at least ${SITE_VISIT_POLICY.MIN_CUSTOM_PURPOSE_LENGTH} characters).`
        );
        return;
      }

      submitLockRef.current = true;
      if (isMountedRef.current) setIsMutating(true);

      try {
        // Acquire fresh GPS right at confirmation to prevent stale readings
        const gpsResult = await acquireLocation({ forceFresh: true, purpose: 'check_in' });

        if (!gpsResult.ok) {
          if (gpsResult.code === 'PERMISSION_DENIED') {
            Alert.alert('Location Permission Needed', gpsResult.message, [
              { text: 'Cancel', style: 'cancel' },
              ...(gpsResult.canOpenSettings
                ? [{ text: 'Open Settings', onPress: openLocationSettings }]
                : []),
              {
                text: 'Log Exception',
                onPress: () => handoffToExceptionModal('GPS signal unavailable'),
              },
            ]);
          } else if (gpsResult.code === 'MISSING_ISSUE_COORDS') {
            Alert.alert('Missing Issue Location', gpsResult.message, [
              { text: 'Dismiss', style: 'cancel' },
              {
                text: 'Log Exception',
                onPress: () => handoffToExceptionModal('Incorrect reported issue location'),
              },
            ]);
          } else {
            Alert.alert('GPS Verification Incomplete', gpsResult.message, [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Log Exception',
                onPress: () => handoffToExceptionModal('GPS signal unavailable'),
              },
              { text: 'Retry GPS', onPress: () => void executeCheckIn() },
            ]);
          }
          return;
        }

        if (
          gpsResult.distanceMeters !== null &&
          gpsResult.distanceMeters > SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES
        ) {
          Alert.alert(
            'Outside Permitted Radius',
            `You are ${formatVisitDistanceLabel(gpsResult.distanceMeters)} from Issue #${
              issueCode ?? ''
            } (permitted radius: ${
              SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES
            } m). Move closer to the site or submit a Location Exception for Unit Officer review.`,
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Log Exception',
                onPress: () => handoffToExceptionModal('Working at nearby authorized location'),
              },
            ]
          );
          return;
        }

        const res = await checkInMutation({
          userId,
          issueId,
          latitude: gpsResult.reading.latitude,
          longitude: gpsResult.reading.longitude,
          accuracy: gpsResult.reading.accuracy,
          sampledAt: gpsResult.reading.timestamp,
          isMocked: gpsResult.reading.isMocked,
          visitPurpose: selectedCheckInPurpose,
          customPurpose: selectedCheckInPurpose === 'other' ? cleanCustomPurpose : undefined,
          checkInNotes: checkInNotes.trim() || undefined,
        });

        setShowCheckInModal(false);
        setSelectedCheckInPurpose(null);
        setCheckInCustomPurpose('');
        setCheckInNotes('');
        setRecommendedCheckInPurpose(null);
        setCheckInContextMessage(null);
        const onCheckInSuccess = pendingCheckInSuccessRef.current;
        pendingCheckInSuccessRef.current = null;

        if (res.verificationStatus === 'requires_review') {
          Alert.alert(
            'Checked In (Requires Review)',
            'Your site visit has started, but simulated/mock GPS flags require Unit Officer review before starting work or submitting completion.'
          );
        } else if (onCheckInSuccess) {
          onCheckInSuccess();
        } else {
          Alert.alert(
            'Checked In Successfully',
            `Visit started (${getVisitPurposeLabel(
              selectedCheckInPurpose,
              cleanCustomPurpose
            )} · ${formatVisitDistanceLabel(res.distanceMeters)} from site pin).`
          );
        }
      } catch (error) {
        const parsed = getFriendlyMutationError(error);
        Alert.alert(
          parsed.isNetwork ? 'Connection Unavailable' : 'Check-In Failed',
          parsed.message,
          parsed.isNetwork
            ? [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Retry', onPress: () => void executeCheckIn() },
              ]
            : [{ text: 'OK' }]
        );
      } finally {
        submitLockRef.current = false;
        if (isMountedRef.current) setIsMutating(false);
      }
    };

    const openCheckOutModal = (options?: {
      contextMessage?: string;
      onSuccess?: (result: { outcome?: VisitOutcome }) => void;
    }) => {
      if (!activeVisitForThisIssue || isVerifying) return;
      setSelectedOutcome(null);
      setCheckOutNotes('');
      setCheckOutContextMessage(options?.contextMessage ?? null);
      pendingCheckOutSuccessRef.current = options?.onSuccess ?? null;
      setShowCheckOutModal(true);
    };

    const closeCheckOutModal = () => {
      setShowCheckOutModal(false);
      setCheckOutContextMessage(null);
      pendingCheckOutSuccessRef.current = null;
    };

    const validateCheckOutModalInputs = (): {
      valid: boolean;
      outcome?: VisitOutcome;
      notes?: string;
    } => {
      if (!selectedOutcome) {
        Alert.alert('Outcome Required', 'Please select the outcome of this site visit.');
        return { valid: false };
      }
      const cleanSummary = checkOutNotes.trim();
      if (cleanSummary.length < SITE_VISIT_POLICY.MIN_CHECK_OUT_NOTES_LENGTH) {
        Alert.alert(
          'Summary Required',
          `Please enter a brief work or visit summary (at least ${SITE_VISIT_POLICY.MIN_CHECK_OUT_NOTES_LENGTH} characters).`
        );
        return { valid: false };
      }
      return { valid: true, outcome: selectedOutcome, notes: cleanSummary };
    };

    const executeCheckOut = async () => {
      if (!userId || !activeVisitForThisIssue || submitLockRef.current || isVerifying) return;
      const validated = validateCheckOutModalInputs();
      if (!validated.valid || !validated.outcome || !validated.notes) return;

      submitLockRef.current = true;
      if (isMountedRef.current) setIsMutating(true);

      try {
        const gpsResult = await acquireLocation({ forceFresh: true, purpose: 'check_out' });

        if (!gpsResult.ok && gpsResult.code !== 'MISSING_ISSUE_COORDS') {
          Alert.alert(
            'GPS Check-Out Issue',
            `${gpsResult.message}\n\nYou can retry GPS verification or complete check-out without GPS (flagged Requires Review).`,
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Check Out Without GPS',
                onPress: () => {
                  setShowCheckOutModal(false);
                  setShowNoGpsCheckoutModal(true);
                },
              },
              { text: 'Retry GPS', onPress: () => void executeCheckOut() },
            ]
          );
          return;
        }

        const reading = gpsResult.reading;
        const result = await checkOutMutation({
          userId,
          visitId: activeVisitForThisIssue._id,
          latitude: reading?.latitude,
          longitude: reading?.longitude,
          accuracy: reading?.accuracy,
          sampledAt: reading?.timestamp,
          isMocked: reading?.isMocked,
          bypassGpsReason:
            gpsResult.ok === false && gpsResult.code === 'MISSING_ISSUE_COORDS'
              ? 'Issue coordinates unavailable during check-out.'
              : undefined,
          visitOutcome: validated.outcome,
          checkOutNotes: validated.notes,
        });

        setShowCheckOutModal(false);
        setSelectedOutcome(null);
        setCheckOutNotes('');
        setCheckOutContextMessage(null);
        const onCheckOutSuccess = pendingCheckOutSuccessRef.current;
        pendingCheckOutSuccessRef.current = null;

        const durText = formatVisitDuration(result.duration);
        if (
          result.verificationStatus === 'requires_review' &&
          result.exceptionReviewStatus !== 'approved'
        ) {
          Alert.alert(
            'Check-Out Exception Pending',
            `Your visit has been completed (${getVisitOutcomeLabel(validated.outcome)} · Duration: ${durText}), but departure verification is awaiting review.`
          );
        } else if (onCheckOutSuccess) {
          onCheckOutSuccess({ outcome: validated.outcome });
        } else {
          Alert.alert(
            'Checked Out',
            `Site visit completed (${getVisitOutcomeLabel(validated.outcome)} · Duration: ${durText}).`
          );
        }
      } catch (error) {
        const parsed = getFriendlyMutationError(error);
        Alert.alert(
          parsed.isNetwork ? 'Connection Unavailable' : 'Check-Out Failed',
          parsed.message,
          parsed.isNetwork
            ? [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Retry', onPress: () => void executeCheckOut() },
              ]
            : [{ text: 'OK' }]
        );
      } finally {
        submitLockRef.current = false;
        if (isMountedRef.current) setIsMutating(false);
      }
    };

    const handleSubmitNoGpsCheckOut = async () => {
      if (!userId || !activeVisitForThisIssue || submitLockRef.current) return;
      const trimmedBypass = noGpsCheckoutReason.trim();
      if (trimmedBypass.length < SITE_VISIT_POLICY.MIN_EXCEPTION_REASON_LENGTH) {
        Alert.alert('Reason Required', 'Enter a brief explanation to check out without GPS.');
        return;
      }

      const validated = validateCheckOutModalInputs();
      if (!validated.valid || !validated.outcome || !validated.notes) return;

      submitLockRef.current = true;
      if (isMountedRef.current) setIsMutating(true);

      try {
        const result = await checkOutMutation({
          userId,
          visitId: activeVisitForThisIssue._id,
          bypassGpsReason: trimmedBypass,
          visitOutcome: validated.outcome,
          checkOutNotes: validated.notes,
        });
        setShowNoGpsCheckoutModal(false);
        setNoGpsCheckoutReason('');
        setSelectedOutcome(null);
        setCheckOutNotes('');
        setCheckOutContextMessage(null);
        pendingCheckOutSuccessRef.current = null;
        Alert.alert(
          'Check-Out Exception Pending',
          `Your visit has been completed (${getVisitOutcomeLabel(validated.outcome)} · Duration: ${formatVisitDuration(
            result.duration
          )}), but departure verification is awaiting review.`
        );
      } catch (error) {
        const parsed = getFriendlyMutationError(error);
        Alert.alert(
          parsed.isNetwork ? 'Connection Unavailable' : 'Check-Out Failed',
          parsed.message
        );
      } finally {
        submitLockRef.current = false;
        if (isMountedRef.current) setIsMutating(false);
      }
    };

    const openChangePurposeModal = (options?: {
      recommendedPurpose?: VisitPurpose;
      contextMessage?: string;
      onSuccess?: () => void;
    }) => {
      if (!activeVisitForThisIssue || activeIsLegacyVisit) return;
      setSelectedNewPurpose(null);
      setNewCustomPurpose('');
      setPurposeChangeReason('');
      setRecommendedTransitionPurpose(options?.recommendedPurpose ?? null);
      setChangePurposeContextMessage(options?.contextMessage ?? null);
      pendingPurposeSuccessRef.current = options?.onSuccess ?? null;
      setShowChangePurposeModal(true);
    };

    const closeChangePurposeModal = () => {
      setShowChangePurposeModal(false);
      setRecommendedTransitionPurpose(null);
      setChangePurposeContextMessage(null);
      pendingPurposeSuccessRef.current = null;
    };

    const handleSubmitPurposeChange = async () => {
      if (!userId || !activeVisitForThisIssue || submitLockRef.current) return;

      if (!selectedNewPurpose) {
        Alert.alert('Purpose Required', 'Select the new visit purpose.');
        return;
      }

      const cleanCustom = newCustomPurpose.trim();
      if (
        selectedNewPurpose === 'other' &&
        cleanCustom.length < SITE_VISIT_POLICY.MIN_CUSTOM_PURPOSE_LENGTH
      ) {
        Alert.alert(
          'Description Required',
          `Enter a custom description for "Other" (at least ${SITE_VISIT_POLICY.MIN_CUSTOM_PURPOSE_LENGTH} characters).`
        );
        return;
      }

      const cleanReason = purposeChangeReason.trim();
      if (cleanReason.length < SITE_VISIT_POLICY.MIN_PURPOSE_CHANGE_REASON_LENGTH) {
        Alert.alert(
          'Reason Required',
          `Explain why the visit purpose is changing (at least ${SITE_VISIT_POLICY.MIN_PURPOSE_CHANGE_REASON_LENGTH} characters).`
        );
        return;
      }

      submitLockRef.current = true;
      if (isMountedRef.current) setIsMutating(true);

      try {
        await changePurposeMutation({
          userId,
          visitId: activeVisitForThisIssue._id,
          newPurpose: selectedNewPurpose,
          reason: cleanReason,
          newCustomPurpose: selectedNewPurpose === 'other' ? cleanCustom : undefined,
        });
        setShowChangePurposeModal(false);
        setSelectedNewPurpose(null);
        setNewCustomPurpose('');
        setPurposeChangeReason('');
        setRecommendedTransitionPurpose(null);
        setChangePurposeContextMessage(null);
        const onPurposeSuccess = pendingPurposeSuccessRef.current;
        pendingPurposeSuccessRef.current = null;
        if (onPurposeSuccess) {
          onPurposeSuccess();
        } else {
          Alert.alert(
            'Visit Purpose Updated',
            `Visit purpose changed to ${getVisitPurposeLabel(selectedNewPurpose, cleanCustom)}. Check-in time remains unchanged.`
          );
        }
      } catch (error) {
        const parsed = getFriendlyMutationError(error);
        Alert.alert(
          parsed.isNetwork ? 'Connection Unavailable' : 'Purpose Change Failed',
          parsed.message
        );
      } finally {
        submitLockRef.current = false;
        if (isMountedRef.current) setIsMutating(false);
      }
    };

    const handleSubmitException = async () => {
      if (!userId || submitLockRef.current) return;

      if (!selectedExceptionPurpose) {
        Alert.alert('Purpose Required', 'Select the operational purpose of this visit.');
        return;
      }

      const cleanCustom = exceptionCustomPurpose.trim();
      if (
        selectedExceptionPurpose === 'other' &&
        cleanCustom.length < SITE_VISIT_POLICY.MIN_CUSTOM_PURPOSE_LENGTH
      ) {
        Alert.alert(
          'Description Required',
          `Describe the custom visit purpose (at least ${SITE_VISIT_POLICY.MIN_CUSTOM_PURPOSE_LENGTH} characters).`
        );
        return;
      }

      if (selectedExceptionReason.trim().length < SITE_VISIT_POLICY.MIN_EXCEPTION_REASON_LENGTH) {
        Alert.alert('Reason Required', 'Select a location exception reason.');
        return;
      }

      submitLockRef.current = true;
      if (isMountedRef.current) setIsMutating(true);

      try {
        await requestExceptionMutation({
          userId,
          issueId,
          reason: selectedExceptionReason,
          details: exceptionDetails.trim() || undefined,
          latitude: gpsReading?.latitude,
          longitude: gpsReading?.longitude,
          accuracy: gpsReading?.accuracy,
          sampledAt: gpsReading?.timestamp,
          isMocked: gpsReading?.isMocked,
          visitPurpose: selectedExceptionPurpose,
          customPurpose: selectedExceptionPurpose === 'other' ? cleanCustom : undefined,
          checkInNotes: exceptionCheckInNotes.trim() || undefined,
        });
        setShowExceptionModal(false);
        setExceptionDetails('');
        setSelectedExceptionPurpose(null);
        setExceptionCustomPurpose('');
        setExceptionCheckInNotes('');
        setSelectedCheckInPurpose(null);
        setCheckInCustomPurpose('');
        setCheckInNotes('');
        setRecommendedCheckInPurpose(null);
        setCheckInContextMessage(null);
        pendingCheckInSuccessRef.current = null;
        Alert.alert(
          'Check-In Exception Pending',
          'Your location exception is awaiting Unit Officer approval. Remember to check out with your visit outcome when finishing.'
        );
      } catch (error) {
        const parsed = getFriendlyMutationError(error);
        Alert.alert(
          parsed.isNetwork ? 'Connection Unavailable' : 'Exception Request Failed',
          parsed.message
        );
      } finally {
        submitLockRef.current = false;
        if (isMountedRef.current) setIsMutating(false);
      }
    };

    const handleConfirmCancelVisit = async () => {
      if (!userId || !activeVisitForThisIssue || submitLockRef.current) return;
      const trimmed = cancelReason.trim();
      if (trimmed.length < SITE_VISIT_POLICY.MIN_CANCELLATION_REASON_LENGTH) {
        Alert.alert(
          'Cancellation Reason Required',
          'Please enter at least 5 characters explaining why this site visit is being cancelled.'
        );
        return;
      }

      submitLockRef.current = true;
      if (isMountedRef.current) setIsMutating(true);

      try {
        await cancelVisitMutation({
          userId,
          visitId: activeVisitForThisIssue._id,
          reason: trimmed,
        });
        setShowCancelModal(false);
        setCancelReason('');
        Alert.alert(
          'Visit Cancelled',
          'The active site visit has been cancelled and preserved in history.'
        );
      } catch (error) {
        const parsed = getFriendlyMutationError(error);
        Alert.alert('Cancel Failed', parsed.message);
      } finally {
        submitLockRef.current = false;
        if (isMountedRef.current) setIsMutating(false);
      }
    };

    useImperativeHandle(ref, () => ({
      openCheckInModal,
      openChangePurposeModal,
      openCheckOutModal,
    }));

    const cardSurface = isDark ? '#0F172A' : '#FFFFFF';
    const cardBorder = isDark ? '#1E293B' : '#E2E8F0';
    const subSurface = isDark ? '#1E293B' : '#F8FAFC';
    const primaryText = isDark ? '#F8FAFC' : '#0F172A';
    const secondaryText = isDark ? '#94A3B8' : '#475569';
    const mutedText = '#64748B';

    const activeVerification = activeVisitForThisIssue
      ? resolveEffectiveVisitVerification(activeVisitForThisIssue)
      : null;

    const activeIsException = Boolean(activeVerification?.requiresExceptionReview);
    const activeIsApprovedException = Boolean(
      activeIsException && activeVerification?.isCompliantForVisit
    );
    const activeIsRejectedException = Boolean(activeVerification?.hasRejectedReview);
    const activeVerificationBadgeLabel = activeVerification
      ? activeVerification.badgeLabel
      : 'Not Checked In';

    const lastVerification = latestCompletedVisit
      ? resolveEffectiveVisitVerification(latestCompletedVisit)
      : null;

    const elapsedMs = activeVisitForThisIssue
      ? Math.max(0, nowMs - activeVisitForThisIssue.checkInTime)
      : 0;

    const activePurposeLabel = activeVisitForThisIssue
      ? getVisitPurposeLabel(
          activeVisitForThisIssue.visitPurpose,
          activeVisitForThisIssue.customPurpose
        )
      : '';

    const activePurposeWasChanged =
      Boolean(activeVisitForThisIssue?.initialVisitPurpose) &&
      Boolean(activeVisitForThisIssue?.visitPurpose) &&
      activeVisitForThisIssue?.initialVisitPurpose !== activeVisitForThisIssue?.visitPurpose;

    return (
      <View
        style={[
          styles.card,
          {
            backgroundColor: cardSurface,
            borderColor: cardBorder,
          },
        ]}>
        {/* ── Header Row ── */}
        <View style={styles.headerRow}>
          <View style={styles.headerLeft}>
            <View
              style={[
                styles.iconBox,
                {
                  backgroundColor: isDark ? '#134E4A' : '#F0FDFA',
                  borderColor: isDark ? '#0F766E' : '#CCFBF1',
                },
              ]}>
              <MapPin size={18} color={isDark ? '#2DD4BF' : '#0EA5A4'} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: primaryText }]}>Site Visit</Text>
              <Text style={[styles.subtitle, { color: secondaryText }]}>
                GPS Presence & Purpose Tracking
              </Text>
            </View>
          </View>

          {activeVisitForThisIssue ? (
            <VerificationStatusPill
              label={activeIsException ? activeVerificationBadgeLabel : 'Checked In'}
              isDark={isDark}
            />
          ) : (
            <View
              style={[
                styles.statusBadge,
                {
                  backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                  borderColor: isDark ? '#334155' : '#CBD5E1',
                },
              ]}>
              <View style={[styles.statusDot, { backgroundColor: '#94A3B8' }]} />
              <Text style={[styles.statusBadgeText, { color: secondaryText }]}>Not Checked In</Text>
            </View>
          )}
        </View>

        {/* ── State B: Verifying Indicator ── */}
        {isVerifying && (
          <View
            style={[
              styles.verifyingRow,
              {
                backgroundColor: isDark ? '#134E4A' : '#F0FDFA',
                borderColor: isDark ? '#0F766E' : '#99F6E4',
              },
            ]}>
            <ActivityIndicator size="small" color="#0EA5A4" />
            <Text style={[styles.verifyingText, { color: isDark ? '#99F6E4' : '#0F766E' }]}>
              {isAcquiring ? 'Verifying your GPS location...' : 'Saving visit update...'}
            </Text>
          </View>
        )}

        {/* ── Conflicting Active Visit on Another Issue ── */}
        {!activeVisitForThisIssue && conflictingActiveVisit && (
          <View
            style={[
              styles.bannerBox,
              {
                backgroundColor: isDark ? '#451A03' : '#FFFBEB',
                borderColor: isDark ? '#B45309' : '#FDE68A',
              },
            ]}>
            <AlertTriangle size={16} color={isDark ? '#FBBF24' : '#D97706'} strokeWidth={2.2} />
            <Text style={[styles.bannerText, { color: isDark ? '#FDE68A' : '#92400E' }]}>
              Active visit open on{' '}
              {conflictingActiveVisit.issueSummary?.issueCode
                ? `Issue #${conflictingActiveVisit.issueSummary.issueCode}`
                : 'another issue'}
              . Check out from that issue before checking in here.
            </Text>
          </View>
        )}

        {/* ── STATE C / STATE E: Currently Checked In ── */}
        {activeVisitForThisIssue ? (
          <View style={{ gap: 12 }}>
            {activeIsException && (
              <View style={{ gap: 8 }}>
                <View
                  style={[
                    styles.bannerBox,
                    activeIsRejectedException
                      ? {
                          backgroundColor: isDark ? '#450A0A' : '#FEF2F2',
                          borderColor: isDark ? '#B91C1C' : '#FECACA',
                        }
                      : activeIsApprovedException
                        ? {
                            backgroundColor: isDark ? '#082F49' : '#F0F9FF',
                            borderColor: isDark ? '#0369A1' : '#BAE6FD',
                          }
                        : {
                            backgroundColor: isDark ? '#451A03' : '#FFFBEB',
                            borderColor: isDark ? '#B45309' : '#FDE68A',
                          },
                  ]}>
                  {activeIsApprovedException ? (
                    <ShieldCheck
                      size={16}
                      color={isDark ? '#67E8F9' : '#0369A1'}
                      strokeWidth={2.2}
                    />
                  ) : (
                    <ShieldAlert
                      size={16}
                      color={
                        activeIsRejectedException
                          ? isDark
                            ? '#F87171'
                            : '#DC2626'
                          : isDark
                            ? '#FBBF24'
                            : '#D97706'
                      }
                      strokeWidth={2.2}
                    />
                  )}
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text
                      style={[
                        styles.bannerTitle,
                        {
                          color: activeIsRejectedException
                            ? isDark
                              ? '#FCA5A5'
                              : '#991B1B'
                            : activeIsApprovedException
                              ? isDark
                                ? '#67E8F9'
                                : '#0369A1'
                              : isDark
                                ? '#FDE68A'
                                : '#92400E',
                        },
                      ]}>
                      {activeIsRejectedException
                        ? 'Check-In Exception Rejected'
                        : activeIsApprovedException
                          ? 'Check-In Exception Approved'
                          : 'Check-In Exception Pending'}
                    </Text>
                    <Text
                      style={[
                        styles.bannerText,
                        {
                          color: activeIsRejectedException
                            ? isDark
                              ? '#FECACA'
                              : '#991B1B'
                            : activeIsApprovedException
                              ? isDark
                                ? '#BAE6FD'
                                : '#075985'
                              : isDark
                                ? '#FDE68A'
                                : '#92400E',
                        },
                      ]}>
                      {activeIsRejectedException
                        ? 'Review the reason below and retry location verification or cancel the visit.'
                        : activeIsApprovedException
                          ? 'You may continue the eligible activities for this visit.'
                          : 'Your location exception is awaiting Unit Officer approval.'}
                    </Text>
                  </View>
                </View>

                <SiteVisitExceptionBreakdown visit={activeVisitForThisIssue} />
              </View>
            )}

            <View
              style={[
                styles.metricsGrid,
                {
                  backgroundColor: subSurface,
                  borderColor: cardBorder,
                },
              ]}>
              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, { color: mutedText }]}>Verification Status</Text>
                <View style={styles.inlineBadgeRow}>
                  {activeIsApprovedException ? (
                    <ShieldCheck size={14} color="#0EA5A4" strokeWidth={2.2} />
                  ) : activeIsException ? (
                    <ShieldAlert
                      size={14}
                      color={activeIsRejectedException ? '#EF4444' : '#F59E0B'}
                      strokeWidth={2.2}
                    />
                  ) : (
                    <ShieldCheck size={14} color="#10B981" strokeWidth={2.2} />
                  )}
                  <Text
                    style={[
                      styles.metricValue,
                      {
                        color: activeIsRejectedException
                          ? isDark
                            ? '#F87171'
                            : '#DC2626'
                          : activeIsApprovedException
                            ? isDark
                              ? '#2DD4BF'
                              : '#0F766E'
                            : activeIsException
                              ? isDark
                                ? '#FBBF24'
                                : '#D97706'
                              : isDark
                                ? '#34D399'
                                : '#059669',
                      },
                    ]}>
                    {activeVerificationBadgeLabel}
                  </Text>
                </View>
              </View>

              <View style={[styles.metricDivider, { backgroundColor: cardBorder }]} />

              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, { color: mutedText }]}>Visit Purpose</Text>
                <View style={{ alignItems: 'flex-end', flexShrink: 1 }}>
                  <Text style={[styles.metricValue, { color: primaryText }]}>
                    {activePurposeLabel}
                  </Text>
                  {activePurposeWasChanged && (
                    <Text style={[styles.metricSubText, { color: secondaryText }]}>
                      Initially: {getVisitPurposeLabel(activeVisitForThisIssue.initialVisitPurpose)}
                    </Text>
                  )}
                </View>
              </View>

              <View style={[styles.metricDivider, { backgroundColor: cardBorder }]} />

              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, { color: mutedText }]}>Checked In At</Text>
                <Text style={[styles.metricValue, { color: primaryText }]}>
                  {formatVisitTime(activeVisitForThisIssue.checkInTime)} ·{' '}
                  {formatVisitDate(activeVisitForThisIssue.checkInTime)}
                </Text>
              </View>

              <View style={[styles.metricDivider, { backgroundColor: cardBorder }]} />

              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, { color: mutedText }]}>Elapsed Duration</Text>
                <View style={styles.inlineBadgeRow}>
                  <Clock size={14} color="#0EA5A4" strokeWidth={2.2} />
                  <Text style={[styles.timerValue, { color: isDark ? '#2DD4BF' : '#0F766E' }]}>
                    {formatElapsedTimer(elapsedMs)}
                  </Text>
                </View>
              </View>

              <View style={[styles.metricDivider, { backgroundColor: cardBorder }]} />

              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, { color: mutedText }]}>Check-In Distance</Text>
                <Text style={[styles.metricValue, { color: primaryText }]}>
                  {formatVisitDistanceLabel(activeVisitForThisIssue.checkInDistance)}
                  {activeVisitForThisIssue.checkInAccuracy >= 0
                    ? ` (${formatAccuracyLabel(activeVisitForThisIssue.checkInAccuracy)})`
                    : ''}
                </Text>
              </View>
            </View>

            {issueStatus === 'assigned' && (
              <Text style={[styles.helperHint, { color: secondaryText }]}>
                Checked in on site. Tap Start Work in the bottom action bar when ready to mark the
                issue In Progress.
              </Text>
            )}

            {/* Check Out Primary Button */}
            <TouchableOpacity
              onPress={() => openCheckOutModal()}
              disabled={isVerifying}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Check out from site visit"
              accessibilityState={{ disabled: isVerifying }}
              style={[
                styles.primaryButton,
                {
                  backgroundColor: isVerifying ? '#94A3B8' : '#0EA5A4',
                },
              ]}>
              <CheckCircle2 size={17} color="#FFFFFF" strokeWidth={2.3} />
              <Text style={styles.primaryButtonText}>Check Out</Text>
            </TouchableOpacity>

            {/* Secondary Actions: Change Visit Purpose + Cancel */}
            <View style={styles.actionsRow}>
              {!activeIsLegacyVisit && eligibleTransitionPurposes.length > 0 && (
                <TouchableOpacity
                  onPress={() => openChangePurposeModal()}
                  disabled={isVerifying}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel="Change visit purpose"
                  accessibilityState={{ disabled: isVerifying }}
                  style={[
                    styles.secondaryButton,
                    {
                      flex: 1.3,
                      borderColor: isDark ? '#0F766E' : '#99F6E4',
                      backgroundColor: isDark ? '#134E4A' : '#F0FDFA',
                    },
                  ]}>
                  <ArrowRightLeft
                    size={15}
                    color={isDark ? '#2DD4BF' : '#0F766E'}
                    strokeWidth={2.2}
                  />
                  <Text
                    style={[styles.secondaryButtonText, { color: isDark ? '#99F6E4' : '#0F766E' }]}>
                    Change Visit Purpose
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                onPress={() => setShowCancelModal(true)}
                disabled={isVerifying}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="Cancel active site visit"
                accessibilityState={{ disabled: isVerifying }}
                style={[
                  styles.secondaryButton,
                  {
                    flex: 1,
                    borderColor: isDark ? '#334155' : '#CBD5E1',
                    backgroundColor: subSurface,
                  },
                ]}>
                <XCircle size={16} color={secondaryText} strokeWidth={2.1} />
                <Text style={[styles.secondaryButtonText, { color: secondaryText }]}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          /* ── STATE A (+ optional STATE D last completed summary): Not Currently Checked In ── */
          <View style={{ gap: 12 }}>
            {/* Compact Last Completed Visit Summary (State D) */}
            {latestCompletedVisit && lastVerification && (
              <View
                style={[
                  styles.completedBox,
                  {
                    backgroundColor: subSurface,
                    borderColor: lastVerification.hasRejectedReview
                      ? isDark
                        ? '#9F1239'
                        : '#FECDD3'
                      : lastVerification.hasPendingReview
                        ? isDark
                          ? '#92400E'
                          : '#FDE68A'
                        : lastVerification.requiresExceptionReview
                          ? isDark
                            ? '#0369A1'
                            : '#BAE6FD'
                          : isDark
                            ? '#065F46'
                            : '#A7F3D0',
                  },
                ]}>
                <View style={styles.completedHeader}>
                  <Text style={[styles.completedTitle, { color: primaryText }]}>
                    Last Visit
                    {latestCompletedVisit.visitNumber
                      ? ` · ${formatVisitNumber(latestCompletedVisit.visitNumber)}`
                      : ''}
                  </Text>
                  <VerificationStatusPill label={lastVerification.badgeLabel} isDark={isDark} />
                </View>

                <Text style={[styles.completedPurposeText, { color: primaryText }]}>
                  {getVisitPurposeLabel(
                    latestCompletedVisit.visitPurpose,
                    latestCompletedVisit.customPurpose
                  )}
                </Text>

                <View style={styles.completedFooterRow}>
                  <Text style={[styles.completedDetailText, { color: secondaryText, flex: 1 }]}>
                    {getVisitOutcomeLabel(latestCompletedVisit.visitOutcome)} ·{' '}
                    {formatVisitDuration(latestCompletedVisit.duration)}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setShowLastVisitDetails((prev) => !prev)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={
                      showLastVisitDetails ? 'Hide last visit details' : 'View last visit details'
                    }
                    style={styles.viewDetailsBtn}>
                    <Text
                      style={[styles.viewDetailsText, { color: isDark ? '#2DD4BF' : '#0EA5A4' }]}>
                      {showLastVisitDetails ? 'Hide Details' : 'View Details'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {lastVerification.hasPendingCheckOutReview && (
                  <View
                    style={[
                      styles.compactAlertStrip,
                      {
                        backgroundColor: isDark ? '#451A03' : '#FFFBEB',
                        borderColor: isDark ? '#92400E' : '#FDE68A',
                      },
                    ]}>
                    <Text
                      style={[styles.compactAlertTitle, { color: isDark ? '#FDE68A' : '#92400E' }]}>
                      Check-Out Exception Pending
                    </Text>
                    <Text
                      style={[styles.compactAlertBody, { color: isDark ? '#FCD34D' : '#B45309' }]}>
                      Your visit has been completed, but departure verification is awaiting review.
                    </Text>
                  </View>
                )}

                {!lastVerification.hasPendingCheckOutReview &&
                  lastVerification.hasPendingCheckInReview && (
                    <View
                      style={[
                        styles.compactAlertStrip,
                        {
                          backgroundColor: isDark ? '#451A03' : '#FFFBEB',
                          borderColor: isDark ? '#92400E' : '#FDE68A',
                        },
                      ]}>
                      <Text
                        style={[
                          styles.compactAlertTitle,
                          { color: isDark ? '#FDE68A' : '#92400E' },
                        ]}>
                        Check-In Exception Pending
                      </Text>
                      <Text
                        style={[
                          styles.compactAlertBody,
                          { color: isDark ? '#FCD34D' : '#B45309' },
                        ]}>
                        Your location exception is awaiting Unit Officer approval.
                      </Text>
                    </View>
                  )}

                {lastVerification.hasRejectedReview && (
                  <View
                    style={[
                      styles.compactAlertStrip,
                      {
                        backgroundColor: isDark ? '#4C0519' : '#FFF1F2',
                        borderColor: isDark ? '#9F1239' : '#FECDD3',
                      },
                    ]}>
                    <Text
                      style={[styles.compactAlertTitle, { color: isDark ? '#FDA4AF' : '#BE123C' }]}>
                      Location Exception Rejected
                    </Text>
                    <Text
                      style={[styles.compactAlertBody, { color: isDark ? '#FECDD3' : '#9F1239' }]}>
                      Review the reason and perform a verified site visit before continuing.
                    </Text>
                  </View>
                )}

                {showLastVisitDetails && (
                  <View style={[styles.completedExpandedBox, { borderTopColor: cardBorder }]}>
                    <Text style={[styles.completedDetailText, { color: secondaryText }]}>
                      Check-in: {formatVisitTime(latestCompletedVisit.checkInTime)} (
                      {formatVisitDistanceLabel(latestCompletedVisit.checkInDistance)}) · Check-out:{' '}
                      {latestCompletedVisit.checkOutTime
                        ? `${formatVisitTime(latestCompletedVisit.checkOutTime)} (${formatVisitDistanceLabel(
                            latestCompletedVisit.checkOutDistance
                          )})`
                        : '--:--'}
                    </Text>
                    {latestCompletedVisit.checkOutNotes ? (
                      <Text style={[styles.completedDetailText, { color: primaryText }]}>
                        Summary: {latestCompletedVisit.checkOutNotes}
                      </Text>
                    ) : null}
                    <SiteVisitExceptionBreakdown visit={latestCompletedVisit} />
                  </View>
                )}
              </View>
            )}

            {/* Proximity Metrics Panel (State A) */}
            <View
              style={[
                styles.metricsGrid,
                {
                  backgroundColor: subSurface,
                  borderColor: cardBorder,
                },
              ]}>
              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, { color: mutedText }]}>Site Visit Status</Text>
                <Text style={[styles.metricValue, { color: primaryText }]}>Not checked in</Text>
              </View>

              <View style={[styles.metricDivider, { backgroundColor: cardBorder }]} />

              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, { color: mutedText }]}>Distance from Issue</Text>
                <Text style={[styles.metricValue, { color: primaryText }]}>
                  {!issueCoordinates
                    ? 'Issue pin missing'
                    : distanceMeters !== null
                      ? formatVisitDistanceLabel(distanceMeters)
                      : 'Tap Refresh Location'}
                </Text>
              </View>

              <View style={[styles.metricDivider, { backgroundColor: cardBorder }]} />

              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, { color: mutedText }]}>GPS Accuracy</Text>
                <Text
                  style={[
                    styles.metricValue,
                    {
                      color:
                        accuracyStatus === 'good'
                          ? isDark
                            ? '#34D399'
                            : '#059669'
                          : accuracyStatus === 'weak'
                            ? isDark
                              ? '#FBBF24'
                              : '#D97706'
                            : mutedText,
                    },
                  ]}>
                  {gpsReading
                    ? `${formatAccuracyLabel(gpsReading.accuracy)} (${
                        accuracyStatus === 'good'
                          ? 'Good'
                          : `Max ${SITE_VISIT_CONFIG.MAX_GPS_ACCURACY_METRES} m`
                      })`
                    : 'Not sampled yet'}
                </Text>
              </View>

              <View style={[styles.metricDivider, { backgroundColor: cardBorder }]} />

              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, { color: mutedText }]}>Check-In Radius</Text>
                <Text
                  style={[
                    styles.metricValue,
                    {
                      color:
                        isWithinCheckInRadius === true
                          ? isDark
                            ? '#34D399'
                            : '#059669'
                          : isWithinCheckInRadius === false
                            ? isDark
                              ? '#F87171'
                              : '#DC2626'
                            : secondaryText,
                    },
                  ]}>
                  {isWithinCheckInRadius === true
                    ? `Within ${SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES} m`
                    : isWithinCheckInRadius === false
                      ? `Outside ${SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES} m`
                      : `${SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES} m required`}
                </Text>
              </View>
            </View>

            {errorState && (
              <View
                style={[
                  styles.bannerBox,
                  {
                    backgroundColor: isDark ? '#3F1D2B' : '#FEF2F2',
                    borderColor: isDark ? '#7F1D1D' : '#FECACA',
                  },
                ]}>
                <AlertTriangle size={16} color={isDark ? '#FCA5A5' : '#DC2626'} strokeWidth={2.2} />
                <View style={{ flex: 1, gap: 6 }}>
                  <Text style={[styles.bannerText, { color: isDark ? '#FECACA' : '#991B1B' }]}>
                    {errorState.message}
                  </Text>
                  {errorState.canOpenSettings && (
                    <TouchableOpacity
                      onPress={openLocationSettings}
                      accessibilityRole="button"
                      accessibilityLabel="Open device settings"
                      style={styles.inlineLinkBtn}>
                      <Text
                        style={[styles.inlineLinkText, { color: isDark ? '#2DD4BF' : '#0EA5A4' }]}>
                        Open Device Settings
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}

            {gpsReading?.isMocked && (
              <View
                style={[
                  styles.bannerBox,
                  {
                    backgroundColor: isDark ? '#451A03' : '#FFFBEB',
                    borderColor: isDark ? '#B45309' : '#FDE68A',
                  },
                ]}>
                <ShieldAlert size={16} color={isDark ? '#FBBF24' : '#D97706'} strokeWidth={2.2} />
                <Text style={[styles.bannerText, { color: isDark ? '#FDE68A' : '#92400E' }]}>
                  Mock/simulated GPS provider detected. Check-ins recorded under simulated locations
                  are automatically flagged for Unit Officer review.
                </Text>
              </View>
            )}

            {isWithinCheckInRadius === false && !errorState && (
              <View
                style={[
                  styles.bannerBox,
                  {
                    backgroundColor: isDark ? '#451A03' : '#FFFBEB',
                    borderColor: isDark ? '#B45309' : '#FDE68A',
                  },
                ]}>
                <AlertTriangle size={16} color={isDark ? '#FBBF24' : '#D97706'} strokeWidth={2.2} />
                <Text style={[styles.bannerText, { color: isDark ? '#FDE68A' : '#92400E' }]}>
                  You are outside the {SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES} m site radius (
                  {formatVisitDistanceLabel(distanceMeters)} away). Move closer to check in or
                  request an exception if work is authorized nearby or the pin is inaccurate.
                </Text>
              </View>
            )}

            {(!isAssignedToCurrentOfficer || !isEligibleStatus) && (
              <Text style={[styles.helperHint, { color: mutedText }]}>
                {!isAssignedToCurrentOfficer
                  ? 'Site check-in is only enabled for the Field Officer currently assigned to this issue.'
                  : `Site check-in is unavailable while issue status is "${issueStatus.replace(/_/g, ' ')}".`}
              </Text>
            )}

            {/* Action Buttons: Refresh Location + Check In */}
            <View style={styles.actionsRow}>
              <TouchableOpacity
                onPress={() => void handleRefreshLocation()}
                disabled={isVerifying}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="Refresh GPS location"
                accessibilityState={{ disabled: isVerifying }}
                style={[
                  styles.secondaryButton,
                  {
                    borderColor: isDark ? '#334155' : '#CBD5E1',
                    backgroundColor: subSurface,
                  },
                ]}>
                <RefreshCw size={15} color={isDark ? '#2DD4BF' : '#0EA5A4'} strokeWidth={2.2} />
                <Text style={[styles.secondaryButtonText, { color: primaryText }]}>Refresh</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => openCheckInModal()}
                disabled={isCheckInDisabled}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel="Check in at issue site"
                accessibilityState={{ disabled: isCheckInDisabled }}
                style={[
                  styles.primaryButton,
                  {
                    flex: 1,
                    backgroundColor: isCheckInDisabled
                      ? isDark
                        ? '#1E293B'
                        : '#CBD5E1'
                      : '#0EA5A4',
                  },
                ]}>
                <Crosshair
                  size={16}
                  color={isCheckInDisabled ? '#64748B' : '#FFFFFF'}
                  strokeWidth={2.3}
                />
                <Text
                  style={[
                    styles.primaryButtonText,
                    { color: isCheckInDisabled ? '#64748B' : '#FFFFFF' },
                  ]}>
                  {latestCompletedVisit ? 'Start Another Visit' : 'Check In'}
                </Text>
              </TouchableOpacity>
            </View>

            {isAssignedToCurrentOfficer && isEligibleStatus && !conflictingActiveVisit && (
              <TouchableOpacity
                onPress={openExceptionModalDirectly}
                disabled={isVerifying}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="Request location exception"
                accessibilityState={{ disabled: isVerifying }}
                style={[
                  styles.exceptionTrigger,
                  {
                    borderColor: isDark ? '#334155' : '#E2E8F0',
                    backgroundColor: subSurface,
                  },
                ]}>
                <FileWarning size={15} color="#F59E0B" strokeWidth={2.2} />
                <Text style={[styles.exceptionTriggerText, { color: secondaryText }]}>
                  Cannot verify GPS? Request Location Exception (Requires Review)
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* ── Check-In Purpose Modal ── */}
        <Modal
          visible={showCheckInModal}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!isMutating) closeCheckInModal();
          }}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.modalBackdrop}>
            <View
              style={[styles.modalCard, { backgroundColor: cardSurface, borderColor: cardBorder }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalTitle, { color: primaryText }]}>
                    Select Site Visit Purpose
                  </Text>
                  <Text style={[styles.modalSubtitle, { color: secondaryText }]} numberOfLines={1}>
                    {issueCode ? `#${issueCode}` : 'Issue'}
                    {issueTitle ? ` · ${issueTitle}` : ''}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={closeCheckInModal}
                  disabled={isMutating}
                  accessibilityRole="button"
                  accessibilityLabel="Close check-in dialog"
                  style={styles.closeIconBtn}>
                  <X size={20} color={secondaryText} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={{ maxHeight: 420 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled">
                {checkInContextMessage ? (
                  <View
                    style={[
                      styles.contextBanner,
                      {
                        backgroundColor: isDark ? '#134E4A' : '#F0FDFA',
                        borderColor: isDark ? '#0F766E' : '#99F6E4',
                      },
                    ]}>
                    <Text
                      style={[styles.contextBannerText, { color: isDark ? '#99F6E4' : '#0F766E' }]}>
                      {checkInContextMessage}
                    </Text>
                  </View>
                ) : null}

                {/* Verification Preview Strip */}
                <View
                  style={[
                    styles.previewBox,
                    { backgroundColor: subSurface, borderColor: cardBorder },
                  ]}>
                  <View style={styles.previewRow}>
                    <Text style={[styles.previewLabel, { color: mutedText }]}>Distance</Text>
                    <Text style={[styles.previewValue, { color: primaryText }]}>
                      {distanceMeters !== null
                        ? formatVisitDistanceLabel(distanceMeters)
                        : 'Verified on Confirm'}
                    </Text>
                  </View>
                  <View style={styles.previewRow}>
                    <Text style={[styles.previewLabel, { color: mutedText }]}>Accuracy</Text>
                    <Text style={[styles.previewValue, { color: primaryText }]}>
                      {gpsReading
                        ? formatAccuracyLabel(gpsReading.accuracy)
                        : 'Sampling on Confirm'}
                    </Text>
                  </View>
                  <View style={styles.previewRow}>
                    <Text style={[styles.previewLabel, { color: mutedText }]}>Verification</Text>
                    <Text
                      style={[
                        styles.previewValue,
                        {
                          color: gpsReading?.isMocked
                            ? isDark
                              ? '#FBBF24'
                              : '#D97706'
                            : isDark
                              ? '#34D399'
                              : '#059669',
                        },
                      ]}>
                      {gpsReading?.isMocked ? 'Requires Review' : 'GPS Verified'}
                    </Text>
                  </View>
                </View>

                <Text style={[styles.fieldLabel, { color: primaryText }]}>
                  Why are you visiting the site? *
                </Text>
                <View style={{ gap: 8, marginBottom: 14 }}>
                  {eligiblePurposes.map((purposeKey) => {
                    const def = VISIT_PURPOSES[purposeKey];
                    const selected = selectedCheckInPurpose === purposeKey;
                    const isRecommended = recommendedCheckInPurpose === purposeKey;
                    return (
                      <TouchableOpacity
                        key={purposeKey}
                        onPress={() => setSelectedCheckInPurpose(purposeKey)}
                        activeOpacity={0.75}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        style={[
                          styles.purposeOption,
                          {
                            backgroundColor: selected
                              ? isDark
                                ? '#134E4A'
                                : '#F0FDFA'
                              : subSurface,
                            borderColor: selected ? '#0EA5A4' : cardBorder,
                          },
                        ]}>
                        <View
                          style={[
                            styles.radioOuter,
                            { borderColor: selected ? '#0EA5A4' : mutedText },
                          ]}>
                          {selected && <View style={styles.radioInner} />}
                        </View>
                        <View style={{ flex: 1 }}>
                          <View style={styles.purposeTitleRow}>
                            <Text
                              style={[
                                styles.reasonOptionText,
                                {
                                  color: selected ? (isDark ? '#99F6E4' : '#0F766E') : primaryText,
                                },
                              ]}>
                              {def.label}
                            </Text>
                            {isRecommended && (
                              <View
                                style={[
                                  styles.recommendedPill,
                                  {
                                    backgroundColor: isDark ? '#0F766E' : '#CCFBF1',
                                  },
                                ]}>
                                <Text
                                  style={[
                                    styles.recommendedPillText,
                                    { color: isDark ? '#CCFBF1' : '#0F766E' },
                                  ]}>
                                  Recommended
                                </Text>
                              </View>
                            )}
                          </View>
                          <Text style={[styles.optionDescText, { color: secondaryText }]}>
                            {def.description}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {selectedCheckInPurpose === 'other' && (
                  <View style={{ marginBottom: 14 }}>
                    <Text style={[styles.fieldLabel, { color: primaryText }]}>
                      Custom Purpose Description *
                    </Text>
                    <TextInput
                      value={checkInCustomPurpose}
                      onChangeText={setCheckInCustomPurpose}
                      placeholder="Specify visit purpose (min 3 characters)..."
                      placeholderTextColor={mutedText}
                      maxLength={SITE_VISIT_POLICY.MAX_CUSTOM_PURPOSE_LENGTH}
                      style={[
                        styles.singleLineInput,
                        {
                          backgroundColor: subSurface,
                          borderColor: cardBorder,
                          color: primaryText,
                        },
                      ]}
                    />
                  </View>
                )}

                <Text style={[styles.fieldLabel, { color: primaryText }]}>
                  Check-In Notes (Optional)
                </Text>
                <TextInput
                  value={checkInNotes}
                  onChangeText={setCheckInNotes}
                  placeholder="Optional site arrival notes..."
                  placeholderTextColor={mutedText}
                  multiline
                  maxLength={SITE_VISIT_POLICY.MAX_CHECK_IN_NOTES_LENGTH}
                  style={[
                    styles.textArea,
                    {
                      backgroundColor: subSurface,
                      borderColor: cardBorder,
                      color: primaryText,
                    },
                  ]}
                />
              </ScrollView>

              <View style={[styles.actionsRow, { marginTop: 14 }]}>
                <TouchableOpacity
                  onPress={closeCheckInModal}
                  disabled={isMutating}
                  style={[
                    styles.secondaryButton,
                    { flex: 1, borderColor: cardBorder, backgroundColor: subSurface },
                  ]}>
                  <Text style={[styles.secondaryButtonText, { color: secondaryText }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => void executeCheckIn()}
                  disabled={isMutating || !selectedCheckInPurpose}
                  style={[
                    styles.primaryButton,
                    {
                      flex: 1.5,
                      backgroundColor:
                        isMutating || !selectedCheckInPurpose
                          ? isDark
                            ? '#1E293B'
                            : '#94A3B8'
                          : '#0EA5A4',
                    },
                  ]}>
                  <Text style={styles.primaryButtonText}>
                    {isAcquiring
                      ? 'Verifying GPS...'
                      : isMutating
                        ? 'Checking In...'
                        : 'Confirm Check-In'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* ── Change Visit Purpose Modal ── */}
        <Modal
          visible={showChangePurposeModal}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!isMutating) closeChangePurposeModal();
          }}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.modalBackdrop}>
            <View
              style={[styles.modalCard, { backgroundColor: cardSurface, borderColor: cardBorder }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalTitle, { color: primaryText }]}>
                    Change Visit Purpose
                  </Text>
                  <Text style={[styles.modalSubtitle, { color: secondaryText }]}>
                    Current: {activePurposeLabel} (check-in time stays intact)
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={closeChangePurposeModal}
                  disabled={isMutating}
                  accessibilityRole="button"
                  accessibilityLabel="Close change visit purpose dialog"
                  style={styles.closeIconBtn}>
                  <X size={20} color={secondaryText} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={{ maxHeight: 400 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled">
                {changePurposeContextMessage ? (
                  <View
                    style={[
                      styles.contextBanner,
                      {
                        backgroundColor: isDark ? '#134E4A' : '#F0FDFA',
                        borderColor: isDark ? '#0F766E' : '#99F6E4',
                      },
                    ]}>
                    <Text
                      style={[styles.contextBannerText, { color: isDark ? '#99F6E4' : '#0F766E' }]}>
                      {changePurposeContextMessage}
                    </Text>
                  </View>
                ) : null}

                <Text style={[styles.fieldLabel, { color: primaryText }]}>
                  Select New Visit Purpose *
                </Text>
                <View style={{ gap: 8, marginBottom: 14 }}>
                  {eligibleTransitionPurposes.map((purposeKey) => {
                    const def = VISIT_PURPOSES[purposeKey];
                    const selected = selectedNewPurpose === purposeKey;
                    const isRecommended = recommendedTransitionPurpose === purposeKey;
                    return (
                      <TouchableOpacity
                        key={purposeKey}
                        onPress={() => setSelectedNewPurpose(purposeKey)}
                        activeOpacity={0.75}
                        style={[
                          styles.purposeOption,
                          {
                            backgroundColor: selected
                              ? isDark
                                ? '#134E4A'
                                : '#F0FDFA'
                              : subSurface,
                            borderColor: selected ? '#0EA5A4' : cardBorder,
                          },
                        ]}>
                        <View
                          style={[
                            styles.radioOuter,
                            { borderColor: selected ? '#0EA5A4' : mutedText },
                          ]}>
                          {selected && <View style={styles.radioInner} />}
                        </View>
                        <View style={{ flex: 1 }}>
                          <View style={styles.purposeTitleRow}>
                            <Text
                              style={[
                                styles.reasonOptionText,
                                {
                                  color: selected ? (isDark ? '#99F6E4' : '#0F766E') : primaryText,
                                },
                              ]}>
                              {def.label}
                            </Text>
                            {isRecommended && (
                              <View
                                style={[
                                  styles.recommendedPill,
                                  {
                                    backgroundColor: isDark ? '#0F766E' : '#CCFBF1',
                                  },
                                ]}>
                                <Text
                                  style={[
                                    styles.recommendedPillText,
                                    { color: isDark ? '#CCFBF1' : '#0F766E' },
                                  ]}>
                                  Recommended
                                </Text>
                              </View>
                            )}
                          </View>
                          <Text style={[styles.optionDescText, { color: secondaryText }]}>
                            {def.description}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {selectedNewPurpose === 'other' && (
                  <View style={{ marginBottom: 14 }}>
                    <Text style={[styles.fieldLabel, { color: primaryText }]}>
                      New Custom Purpose Description *
                    </Text>
                    <TextInput
                      value={newCustomPurpose}
                      onChangeText={setNewCustomPurpose}
                      placeholder="Specify custom purpose (min 3 characters)..."
                      placeholderTextColor={mutedText}
                      maxLength={SITE_VISIT_POLICY.MAX_CUSTOM_PURPOSE_LENGTH}
                      style={[
                        styles.singleLineInput,
                        {
                          backgroundColor: subSurface,
                          borderColor: cardBorder,
                          color: primaryText,
                        },
                      ]}
                    />
                  </View>
                )}

                <Text style={[styles.fieldLabel, { color: primaryText }]}>Reason for Change *</Text>
                <TextInput
                  value={purposeChangeReason}
                  onChangeText={setPurposeChangeReason}
                  placeholder="e.g., Inspection completed and crew cleared to start immediate repair..."
                  placeholderTextColor={mutedText}
                  multiline
                  maxLength={SITE_VISIT_POLICY.MAX_PURPOSE_CHANGE_REASON_LENGTH}
                  style={[
                    styles.textArea,
                    {
                      backgroundColor: subSurface,
                      borderColor: cardBorder,
                      color: primaryText,
                    },
                  ]}
                />
              </ScrollView>

              <View style={[styles.actionsRow, { marginTop: 14 }]}>
                <TouchableOpacity
                  onPress={closeChangePurposeModal}
                  disabled={isMutating}
                  style={[
                    styles.secondaryButton,
                    { flex: 1, borderColor: cardBorder, backgroundColor: subSurface },
                  ]}>
                  <Text style={[styles.secondaryButtonText, { color: secondaryText }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => void handleSubmitPurposeChange()}
                  disabled={isMutating || !selectedNewPurpose}
                  style={[
                    styles.primaryButton,
                    {
                      flex: 1.5,
                      backgroundColor:
                        isMutating || !selectedNewPurpose
                          ? isDark
                            ? '#1E293B'
                            : '#94A3B8'
                          : '#0EA5A4',
                    },
                  ]}>
                  <Text style={styles.primaryButtonText}>
                    {isMutating ? 'Updating...' : 'Update Purpose'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* ── Check-Out Outcome Modal ── */}
        <Modal
          visible={showCheckOutModal}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!isMutating) closeCheckOutModal();
          }}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.modalBackdrop}>
            <View
              style={[styles.modalCard, { backgroundColor: cardSurface, borderColor: cardBorder }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalTitle, { color: primaryText }]}>
                    Complete Site Visit Check-Out
                  </Text>
                  <Text style={[styles.modalSubtitle, { color: secondaryText }]}>
                    Select outcome and record brief work summary
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={closeCheckOutModal}
                  disabled={isMutating}
                  accessibilityRole="button"
                  accessibilityLabel="Close check-out dialog"
                  style={styles.closeIconBtn}>
                  <X size={20} color={secondaryText} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={{ maxHeight: 420 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled">
                {checkOutContextMessage ? (
                  <View
                    style={[
                      styles.contextBanner,
                      {
                        backgroundColor: isDark ? '#134E4A' : '#F0FDFA',
                        borderColor: isDark ? '#0F766E' : '#99F6E4',
                      },
                    ]}>
                    <Text
                      style={[styles.contextBannerText, { color: isDark ? '#99F6E4' : '#0F766E' }]}>
                      {checkOutContextMessage}
                    </Text>
                  </View>
                ) : null}

                {activeVisitForThisIssue && (
                  <View
                    style={[
                      styles.previewBox,
                      { backgroundColor: subSurface, borderColor: cardBorder },
                    ]}>
                    {activePurposeWasChanged && (
                      <View style={styles.previewRow}>
                        <Text style={[styles.previewLabel, { color: mutedText }]}>
                          Initial Purpose
                        </Text>
                        <Text style={[styles.previewValue, { color: secondaryText }]}>
                          {getVisitPurposeLabel(activeVisitForThisIssue.initialVisitPurpose)}
                        </Text>
                      </View>
                    )}
                    <View style={styles.previewRow}>
                      <Text style={[styles.previewLabel, { color: mutedText }]}>
                        Current Purpose
                      </Text>
                      <Text style={[styles.previewValue, { color: primaryText }]}>
                        {activePurposeLabel}
                      </Text>
                    </View>
                    <View style={styles.previewRow}>
                      <Text style={[styles.previewLabel, { color: mutedText }]}>Checked In</Text>
                      <Text style={[styles.previewValue, { color: primaryText }]}>
                        {formatVisitTime(activeVisitForThisIssue.checkInTime)}
                      </Text>
                    </View>
                    <View style={styles.previewRow}>
                      <Text style={[styles.previewLabel, { color: mutedText }]}>Elapsed</Text>
                      <Text
                        style={[styles.previewValue, { color: isDark ? '#2DD4BF' : '#0F766E' }]}>
                        {formatElapsedTimer(elapsedMs)}
                      </Text>
                    </View>
                  </View>
                )}

                <Text style={[styles.fieldLabel, { color: primaryText }]}>Visit Outcome *</Text>
                <View style={{ gap: 8, marginBottom: 14 }}>
                  {eligibleOutcomes.map((outcomeKey) => {
                    const def = VISIT_OUTCOMES[outcomeKey];
                    const selected = selectedOutcome === outcomeKey;
                    return (
                      <TouchableOpacity
                        key={outcomeKey}
                        onPress={() => setSelectedOutcome(outcomeKey)}
                        activeOpacity={0.75}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        style={[
                          styles.reasonOption,
                          {
                            backgroundColor: selected
                              ? isDark
                                ? '#134E4A'
                                : '#F0FDFA'
                              : subSurface,
                            borderColor: selected ? '#0EA5A4' : cardBorder,
                          },
                        ]}>
                        <View
                          style={[
                            styles.radioOuter,
                            { borderColor: selected ? '#0EA5A4' : mutedText },
                          ]}>
                          {selected && <View style={styles.radioInner} />}
                        </View>
                        <Text
                          style={[
                            styles.reasonOptionText,
                            { color: selected ? (isDark ? '#99F6E4' : '#0F766E') : primaryText },
                          ]}>
                          {def.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={[styles.fieldLabel, { color: primaryText }]}>
                  Work / Visit Summary * (min {SITE_VISIT_POLICY.MIN_CHECK_OUT_NOTES_LENGTH} chars)
                </Text>
                <TextInput
                  value={checkOutNotes}
                  onChangeText={setCheckOutNotes}
                  placeholder="Summarize work performed, findings, or blockers before departing..."
                  placeholderTextColor={mutedText}
                  multiline
                  maxLength={SITE_VISIT_POLICY.MAX_CHECK_OUT_NOTES_LENGTH}
                  style={[
                    styles.textArea,
                    {
                      backgroundColor: subSurface,
                      borderColor: cardBorder,
                      color: primaryText,
                    },
                  ]}
                />
              </ScrollView>

              <View style={[styles.actionsRow, { marginTop: 14 }]}>
                <TouchableOpacity
                  onPress={closeCheckOutModal}
                  disabled={isMutating}
                  style={[
                    styles.secondaryButton,
                    { flex: 1, borderColor: cardBorder, backgroundColor: subSurface },
                  ]}>
                  <Text style={[styles.secondaryButtonText, { color: secondaryText }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => void executeCheckOut()}
                  disabled={
                    isMutating ||
                    !selectedOutcome ||
                    checkOutNotes.trim().length < SITE_VISIT_POLICY.MIN_CHECK_OUT_NOTES_LENGTH
                  }
                  style={[
                    styles.primaryButton,
                    {
                      flex: 1.5,
                      backgroundColor:
                        isMutating ||
                        !selectedOutcome ||
                        checkOutNotes.trim().length < SITE_VISIT_POLICY.MIN_CHECK_OUT_NOTES_LENGTH
                          ? isDark
                            ? '#1E293B'
                            : '#94A3B8'
                          : '#0EA5A4',
                    },
                  ]}>
                  <Text style={styles.primaryButtonText}>
                    {isAcquiring
                      ? 'Verifying GPS...'
                      : isMutating
                        ? 'Saving...'
                        : 'Confirm Check-Out'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* ── Location Exception Modal ── */}
        <Modal
          visible={showExceptionModal}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!isMutating) setShowExceptionModal(false);
          }}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.modalBackdrop}>
            <View
              style={[styles.modalCard, { backgroundColor: cardSurface, borderColor: cardBorder }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalTitle, { color: primaryText }]}>
                    Request Location Exception
                  </Text>
                  <Text style={[styles.modalSubtitle, { color: secondaryText }]}>
                    Marked as Requires Review for Unit Officer audit
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setShowExceptionModal(false)}
                  disabled={isMutating}
                  accessibilityRole="button"
                  accessibilityLabel="Close location exception dialog"
                  style={styles.closeIconBtn}>
                  <X size={20} color={secondaryText} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={{ maxHeight: 420 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled">
                <Text style={[styles.fieldLabel, { color: primaryText }]}>Visit Purpose *</Text>
                <View style={{ gap: 8, marginBottom: 14 }}>
                  {eligiblePurposes.map((purposeKey) => {
                    const def = VISIT_PURPOSES[purposeKey];
                    const selected = selectedExceptionPurpose === purposeKey;
                    return (
                      <TouchableOpacity
                        key={purposeKey}
                        onPress={() => setSelectedExceptionPurpose(purposeKey)}
                        activeOpacity={0.75}
                        style={[
                          styles.reasonOption,
                          {
                            backgroundColor: selected
                              ? isDark
                                ? '#134E4A'
                                : '#F0FDFA'
                              : subSurface,
                            borderColor: selected ? '#0EA5A4' : cardBorder,
                          },
                        ]}>
                        <View
                          style={[
                            styles.radioOuter,
                            { borderColor: selected ? '#0EA5A4' : mutedText },
                          ]}>
                          {selected && <View style={styles.radioInner} />}
                        </View>
                        <Text
                          style={[
                            styles.reasonOptionText,
                            { color: selected ? (isDark ? '#99F6E4' : '#0F766E') : primaryText },
                          ]}>
                          {def.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {selectedExceptionPurpose === 'other' && (
                  <View style={{ marginBottom: 14 }}>
                    <Text style={[styles.fieldLabel, { color: primaryText }]}>
                      Custom Purpose Description *
                    </Text>
                    <TextInput
                      value={exceptionCustomPurpose}
                      onChangeText={setExceptionCustomPurpose}
                      placeholder="Specify visit purpose (min 3 characters)..."
                      placeholderTextColor={mutedText}
                      maxLength={SITE_VISIT_POLICY.MAX_CUSTOM_PURPOSE_LENGTH}
                      style={[
                        styles.singleLineInput,
                        {
                          backgroundColor: subSurface,
                          borderColor: cardBorder,
                          color: primaryText,
                        },
                      ]}
                    />
                  </View>
                )}

                <Text style={[styles.fieldLabel, { color: primaryText }]}>
                  GPS Verification Exception Reason *
                </Text>
                <View style={{ gap: 8, marginBottom: 14 }}>
                  {SITE_VISIT_EXCEPTION_REASONS.map((reason) => {
                    const selected = selectedExceptionReason === reason;
                    return (
                      <TouchableOpacity
                        key={reason}
                        onPress={() => setSelectedExceptionReason(reason)}
                        activeOpacity={0.75}
                        style={[
                          styles.reasonOption,
                          {
                            backgroundColor: selected
                              ? isDark
                                ? '#451A03'
                                : '#FFFBEB'
                              : subSurface,
                            borderColor: selected ? '#D97706' : cardBorder,
                          },
                        ]}>
                        <View
                          style={[
                            styles.radioOuter,
                            { borderColor: selected ? '#D97706' : mutedText },
                          ]}>
                          {selected && (
                            <View style={[styles.radioInner, { backgroundColor: '#D97706' }]} />
                          )}
                        </View>
                        <Text
                          style={[
                            styles.reasonOptionText,
                            { color: selected ? (isDark ? '#FDE68A' : '#92400E') : primaryText },
                          ]}>
                          {reason}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={[styles.fieldLabel, { color: primaryText }]}>
                  Additional Exception Context (Optional)
                </Text>
                <TextInput
                  value={exceptionDetails}
                  onChangeText={setExceptionDetails}
                  placeholder="Briefly describe site access or GPS constraints..."
                  placeholderTextColor={mutedText}
                  multiline
                  maxLength={300}
                  style={[
                    styles.textArea,
                    {
                      backgroundColor: subSurface,
                      borderColor: cardBorder,
                      color: primaryText,
                      marginBottom: 12,
                    },
                  ]}
                />

                <Text style={[styles.fieldLabel, { color: primaryText }]}>
                  Check-In Notes (Optional)
                </Text>
                <TextInput
                  value={exceptionCheckInNotes}
                  onChangeText={setExceptionCheckInNotes}
                  placeholder="Optional arrival notes for this visit..."
                  placeholderTextColor={mutedText}
                  multiline
                  maxLength={SITE_VISIT_POLICY.MAX_CHECK_IN_NOTES_LENGTH}
                  style={[
                    styles.textArea,
                    {
                      backgroundColor: subSurface,
                      borderColor: cardBorder,
                      color: primaryText,
                    },
                  ]}
                />
              </ScrollView>

              <View style={[styles.actionsRow, { marginTop: 14 }]}>
                <TouchableOpacity
                  onPress={() => setShowExceptionModal(false)}
                  disabled={isMutating}
                  style={[
                    styles.secondaryButton,
                    { flex: 1, borderColor: cardBorder, backgroundColor: subSurface },
                  ]}>
                  <Text style={[styles.secondaryButtonText, { color: secondaryText }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => void handleSubmitException()}
                  disabled={isMutating || !selectedExceptionPurpose}
                  style={[
                    styles.primaryButton,
                    {
                      flex: 1.5,
                      backgroundColor:
                        isMutating || !selectedExceptionPurpose ? '#94A3B8' : '#D97706',
                    },
                  ]}>
                  <Text style={styles.primaryButtonText}>
                    {isMutating ? 'Submitting...' : 'Submit Exception Check-In'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* ── Cancel Active Visit Modal ── */}
        <Modal
          visible={showCancelModal}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!isMutating) setShowCancelModal(false);
          }}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.modalBackdrop}>
            <View
              style={[styles.modalCard, { backgroundColor: cardSurface, borderColor: cardBorder }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalTitle, { color: primaryText }]}>
                    Cancel Active Site Visit
                  </Text>
                  <Text style={[styles.modalSubtitle, { color: secondaryText }]}>
                    The visit record and purpose history will be preserved cleanly.
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setShowCancelModal(false)}
                  disabled={isMutating}
                  accessibilityRole="button"
                  accessibilityLabel="Close cancel dialog"
                  style={styles.closeIconBtn}>
                  <X size={20} color={secondaryText} />
                </TouchableOpacity>
              </View>

              <Text style={[styles.fieldLabel, { color: primaryText }]}>Cancellation Reason *</Text>
              <TextInput
                value={cancelReason}
                onChangeText={setCancelReason}
                placeholder="e.g., Called to emergency dispatch / accidental check-in..."
                placeholderTextColor={mutedText}
                multiline
                maxLength={300}
                style={[
                  styles.textArea,
                  {
                    backgroundColor: subSurface,
                    borderColor: cardBorder,
                    color: primaryText,
                  },
                ]}
              />

              <View style={[styles.actionsRow, { marginTop: 14 }]}>
                <TouchableOpacity
                  onPress={() => setShowCancelModal(false)}
                  disabled={isMutating}
                  style={[
                    styles.secondaryButton,
                    { flex: 1, borderColor: cardBorder, backgroundColor: subSurface },
                  ]}>
                  <Text style={[styles.secondaryButtonText, { color: secondaryText }]}>
                    Keep Active
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => void handleConfirmCancelVisit()}
                  disabled={isMutating}
                  style={[
                    styles.primaryButton,
                    { flex: 1.2, backgroundColor: isMutating ? '#94A3B8' : '#DC2626' },
                  ]}>
                  <Text style={styles.primaryButtonText}>
                    {isMutating ? 'Cancelling...' : 'Cancel Visit'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* ── Fallback Check-Out Without GPS Modal ── */}
        <Modal
          visible={showNoGpsCheckoutModal}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!isMutating) setShowNoGpsCheckoutModal(false);
          }}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.modalBackdrop}>
            <View
              style={[styles.modalCard, { backgroundColor: cardSurface, borderColor: cardBorder }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalTitle, { color: primaryText }]}>
                    Check Out Without GPS
                  </Text>
                  <Text style={[styles.modalSubtitle, { color: secondaryText }]}>
                    Outcome and duration will be recorded and flagged Requires Review.
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setShowNoGpsCheckoutModal(false)}
                  disabled={isMutating}
                  accessibilityRole="button"
                  accessibilityLabel="Close GPS fallback check-out dialog"
                  style={styles.closeIconBtn}>
                  <X size={20} color={secondaryText} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={{ maxHeight: 360 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled">
                {selectedOutcome && (
                  <View
                    style={[
                      styles.previewBox,
                      { backgroundColor: subSurface, borderColor: cardBorder },
                    ]}>
                    <View style={styles.previewRow}>
                      <Text style={[styles.previewLabel, { color: mutedText }]}>Outcome</Text>
                      <Text style={[styles.previewValue, { color: primaryText }]}>
                        {getVisitOutcomeLabel(selectedOutcome)}
                      </Text>
                    </View>
                  </View>
                )}

                <Text style={[styles.fieldLabel, { color: primaryText }]}>
                  Reason GPS Unavailable *
                </Text>
                <TextInput
                  value={noGpsCheckoutReason}
                  onChangeText={setNoGpsCheckoutReason}
                  placeholder="e.g., Underground utility shaft / zero GPS signal at departure..."
                  placeholderTextColor={mutedText}
                  multiline
                  maxLength={300}
                  style={[
                    styles.textArea,
                    {
                      backgroundColor: subSurface,
                      borderColor: cardBorder,
                      color: primaryText,
                    },
                  ]}
                />
              </ScrollView>

              <View style={[styles.actionsRow, { marginTop: 14 }]}>
                <TouchableOpacity
                  onPress={() => setShowNoGpsCheckoutModal(false)}
                  disabled={isMutating}
                  style={[
                    styles.secondaryButton,
                    { flex: 1, borderColor: cardBorder, backgroundColor: subSurface },
                  ]}>
                  <Text style={[styles.secondaryButtonText, { color: secondaryText }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => void handleSubmitNoGpsCheckOut()}
                  disabled={isMutating}
                  style={[
                    styles.primaryButton,
                    { flex: 1.3, backgroundColor: isMutating ? '#94A3B8' : '#D97706' },
                  ]}>
                  <Text style={styles.primaryButtonText}>
                    {isMutating ? 'Saving...' : 'Complete Check-Out'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      </View>
    );
  }
);

export default SiteVisitSection;

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    rowGap: 8,
    columnGap: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 165,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 1,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  verifyingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  verifyingText: {
    fontSize: 13,
    fontWeight: '600',
  },
  bannerBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  bannerTitle: {
    fontSize: 12,
    fontWeight: '800',
  },
  bannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  inlineLinkBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  inlineLinkText: {
    fontSize: 12,
    fontWeight: '800',
  },
  metricsGrid: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 9,
  },
  metricDivider: {
    height: 1,
  },
  metricLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  metricValue: {
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'right',
    flexShrink: 1,
  },
  metricSubText: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 2,
    textAlign: 'right',
  },
  timerValue: {
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  inlineBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  helperHint: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  primaryButton: {
    minHeight: 46,
    borderRadius: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  secondaryButton: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryButtonText: {
    fontSize: 13,
    fontWeight: '700',
  },
  exceptionTrigger: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  exceptionTriggerText: {
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  completedBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  completedHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    rowGap: 6,
    columnGap: 8,
  },
  completedTitle: {
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 1,
  },
  completedPurposeText: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  completedFooterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  viewDetailsBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
    flexShrink: 0,
  },
  viewDetailsText: {
    fontSize: 12,
    fontWeight: '800',
  },
  compactAlertStrip: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 2,
    marginTop: 2,
  },
  compactAlertTitle: {
    fontSize: 11,
    fontWeight: '800',
  },
  compactAlertBody: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 15,
  },
  completedExpandedBox: {
    borderTopWidth: 1,
    paddingTop: 8,
    marginTop: 4,
    gap: 6,
  },
  completedDetailText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  completedExceptionText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  miniBadge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  miniBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.65)',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  modalCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  modalSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
  },
  closeIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewBox: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
    marginBottom: 14,
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  previewLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  previewValue: {
    fontSize: 12,
    fontWeight: '700',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 8,
  },
  purposeOption: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 48,
  },
  optionDescText: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 2,
    lineHeight: 15,
  },
  reasonOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    minHeight: 44,
  },
  radioOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  radioInner: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#0EA5A4',
  },
  reasonOptionText: {
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  singleLineInput: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  textArea: {
    minHeight: 88,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  contextBanner: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 12,
  },
  contextBannerText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  purposeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  recommendedPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  recommendedPillText: {
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
});
