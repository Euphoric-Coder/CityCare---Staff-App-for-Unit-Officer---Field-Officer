import React from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, useColorScheme, View } from 'react-native';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  ShieldAlert,
  X,
} from 'lucide-react-native';
import { ComplianceReasonCode, SITE_VISIT_CONFIG, VisitPurpose } from 'lib/siteVisitConfig';

export type EnforcementProtectedAction =
  'start_work' | 'upload_evidence' | 'reupload_evidence' | 'submit_resolution';

export interface EnforcementModalDecision {
  reasonCode: ComplianceReasonCode;
  message: string;
  requiresCheckIn: boolean;
  requiresCheckOut: boolean;
  requiresPurposeChange: boolean;
  requiresExceptionApproval: boolean;
  hasConflictingActiveVisit: boolean;
  recommendedPurpose?: VisitPurpose | null;
}

interface SiteVisitEnforcementModalProps {
  visible: boolean;
  action: EnforcementProtectedAction;
  decision: EnforcementModalDecision | null;
  issueCode?: string;
  activeVisitPurposeLabel?: string | null;
  conflictingIssueCode?: string | null;
  isRework?: boolean;
  hasActiveSiteVisit?: boolean;
  canStartWorkNow?: boolean;
  onStartWorkNow?: () => void;
  onCheckInNow: (recommendedPurpose: VisitPurpose) => void;
  onChangePurpose: (recommendedPurpose: VisitPurpose) => void;
  onCheckOutNow: () => void;
  onViewActiveVisit: () => void;
  onViewExceptionStatus: () => void;
  onClose: () => void;
}

export default function SiteVisitEnforcementModal({
  visible,
  action,
  decision,
  issueCode,
  activeVisitPurposeLabel,
  conflictingIssueCode,
  isRework = false,
  hasActiveSiteVisit = false,
  canStartWorkNow = false,
  onStartWorkNow,
  onCheckInNow,
  onChangePurpose,
  onCheckOutNow,
  onViewActiveVisit,
  onViewExceptionStatus,
  onClose,
}: SiteVisitEnforcementModalProps) {
  const isDark = useColorScheme() === 'dark';

  if (!visible || !decision) return null;

  const radiusMetres = SITE_VISIT_CONFIG.CHECK_IN_RADIUS_METRES;
  const fallbackRecommended: VisitPurpose =
    decision.recommendedPurpose ??
    (isRework || action === 'reupload_evidence'
      ? 'rework'
      : action === 'start_work'
        ? 'start_work'
        : 'continue_work');

  let title = 'Site Visit Required';
  let body = decision.message;
  let primaryLabel = 'Check In Now';
  let accentColor = '#0EA5A4';
  let IconComponent = Crosshair;
  let onPrimaryPress = () => onCheckInNow(fallbackRecommended);

  if (decision.hasConflictingActiveVisit || decision.reasonCode === 'ACTIVE_VISIT_CONFLICT') {
    title = 'Another Site Visit Is Active';
    body = `You are currently checked in to ${
      conflictingIssueCode ? `Issue #${conflictingIssueCode}` : 'another issue'
    }. Complete or cancel that visit before checking in to this issue.`;
    primaryLabel = 'View Active Visit';
    accentColor = '#D97706';
    IconComponent = ExternalLink;
    onPrimaryPress = onViewActiveVisit;
  } else if (decision.requiresPurposeChange || decision.reasonCode === 'WORK_PURPOSE_REQUIRED') {
    title = 'Work Visit Required';
    body = `Your current site visit is for ${
      activeVisitPurposeLabel ?? 'a non-work purpose'
    }. Change your visit purpose to an eligible work purpose before continuing.`;
    primaryLabel = 'Change Visit Purpose';
    accentColor = '#0EA5A4';
    IconComponent = ArrowRightLeft;
    onPrimaryPress = () => onChangePurpose(fallbackRecommended);
  } else if (decision.requiresCheckOut || decision.reasonCode === 'CHECK_OUT_REQUIRED') {
    title = 'Site Check-Out Required';
    body =
      'Complete your current site visit before submitting field verification details. Select the visit outcome (Work Completed) and provide a brief summary of the completed work.';
    primaryLabel = 'Check Out Now';
    accentColor = '#0EA5A4';
    IconComponent = CheckCircle2;
    onPrimaryPress = onCheckOutNow;
  } else if (
    decision.requiresExceptionApproval ||
    decision.reasonCode === 'EXCEPTION_APPROVAL_REQUIRED' ||
    decision.reasonCode === 'EXCEPTION_REJECTED'
  ) {
    title =
      decision.reasonCode === 'EXCEPTION_REJECTED'
        ? 'Location Exception Rejected'
        : 'Exception Approval Pending';
    body = decision.message;
    primaryLabel = 'View Exception Status';
    accentColor = decision.reasonCode === 'EXCEPTION_REJECTED' ? '#DC2626' : '#D97706';
    IconComponent = ShieldAlert;
    onPrimaryPress = onViewExceptionStatus;
  } else if (decision.reasonCode === 'INVALID_ISSUE_STATUS') {
    title = 'Start Work Required';
    if (hasActiveSiteVisit) {
      body = canStartWorkNow
        ? 'You are already checked in at the issue site. Tap Start Work first before opening General Field Verification Upload.'
        : 'You are already checked in at the issue site. Complete any required Pre-Work checklist gate items and tap Start Work before uploading general field verification evidence.';
    } else {
      body = decision.message;
    }
    primaryLabel = canStartWorkNow && onStartWorkNow ? 'Start Work Now' : 'Got It';
    accentColor = '#0EA5A4';
    IconComponent = canStartWorkNow && onStartWorkNow ? CheckCircle2 : AlertTriangle;
    onPrimaryPress = canStartWorkNow && onStartWorkNow ? onStartWorkNow : onClose;
  } else if (decision.reasonCode === 'REWORK_VISIT_REQUIRED' || action === 'reupload_evidence') {
    title = 'Rework Check-In Required';
    body = `This issue has been returned for rework. You must check in for the current rework cycle before uploading updated verification details. Please ensure you are within ${radiusMetres} metres of the issue location.`;
    primaryLabel = 'Check In for Rework';
    accentColor = '#D97706';
    IconComponent = Crosshair;
    onPrimaryPress = () => onCheckInNow('rework');
  } else if (decision.reasonCode === 'WORK_NOT_COMPLETED') {
    title = 'Work Completion Required';
    body = `Your previous visit in this cycle did not check out with "Work Completed". Check in within ${radiusMetres} metres for an eligible work visit and check out with "Work Completed" before submitting.`;
    primaryLabel = 'Check In Now';
    accentColor = '#0EA5A4';
    IconComponent = Crosshair;
    onPrimaryPress = () => onCheckInNow(fallbackRecommended);
  } else if (action === 'start_work') {
    title = 'Site Check-In Required';
    body = `You must check in at the issue location before starting work on this issue. Please ensure you are within ${radiusMetres} metres of the reported location.`;
    primaryLabel = 'Check In Now';
    accentColor = '#0EA5A4';
    IconComponent = Crosshair;
    onPrimaryPress = () => onCheckInNow(fallbackRecommended);
  } else if (action === 'upload_evidence') {
    title = 'Site Check-In Required';
    body = `You must have an active work-related site visit before uploading field verification details. Check in within ${radiusMetres} metres of the issue location to continue.`;
    primaryLabel = 'Check In Now';
    accentColor = '#0EA5A4';
    IconComponent = Crosshair;
    onPrimaryPress = () => onCheckInNow(fallbackRecommended);
  } else {
    title = 'Site Verification Required';
    body = decision.message;
    primaryLabel = 'Check In Now';
    accentColor = '#0EA5A4';
    IconComponent = AlertTriangle;
    onPrimaryPress = () => onCheckInNow(fallbackRecommended);
  }

  const cardSurface = isDark ? '#0F172A' : '#FFFFFF';
  const cardBorder = isDark ? '#1E293B' : '#E2E8F0';
  const subSurface = isDark ? '#1E293B' : '#F8FAFC';
  const primaryText = isDark ? '#F8FAFC' : '#0F172A';
  const secondaryText = isDark ? '#94A3B8' : '#475569';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: cardSurface, borderColor: cardBorder }]}>
          <View style={styles.headerRow}>
            <View
              style={[
                styles.iconBadge,
                {
                  backgroundColor: isDark ? '#1E293B' : '#F0FDFA',
                  borderColor: cardBorder,
                },
              ]}>
              <IconComponent size={20} color={accentColor} strokeWidth={2.3} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: primaryText }]}>{title}</Text>
              {issueCode ? (
                <Text style={[styles.issueCode, { color: secondaryText }]}>Issue #{issueCode}</Text>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close prompt"
              style={styles.closeBtn}>
              <X size={20} color={secondaryText} />
            </TouchableOpacity>
          </View>

          <View style={[styles.bodyBox, { backgroundColor: subSurface, borderColor: cardBorder }]}>
            <Text style={[styles.bodyText, { color: primaryText }]}>{body}</Text>
          </View>

          <View style={styles.actionsRow}>
            <TouchableOpacity
              onPress={onClose}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              style={[styles.cancelBtn, { backgroundColor: subSurface, borderColor: cardBorder }]}>
              <Text style={[styles.cancelText, { color: secondaryText }]}>Cancel</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={onPrimaryPress}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={primaryLabel}
              style={[styles.primaryBtn, { backgroundColor: accentColor }]}>
              <IconComponent size={16} color="#FFFFFF" strokeWidth={2.4} />
              <Text style={styles.primaryText}>{primaryLabel}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.65)',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBadge: {
    width: 42,
    height: 42,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  issueCode: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 1,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  bodyText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 20,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cancelBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  cancelText: {
    fontSize: 13,
    fontWeight: '700',
  },
  primaryBtn: {
    flex: 1.6,
    minHeight: 46,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  primaryText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
