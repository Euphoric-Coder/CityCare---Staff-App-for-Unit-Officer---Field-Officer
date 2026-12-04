export interface IssueStatusPresentation {
  key: string;
  label: string;
  bgLight: string;
  bgDark: string;
  borderLight: string;
  borderDark: string;
  textLight: string;
  textDark: string;
  accent: string;
}

const STATUS_PRESENTATION_MAP: Record<string, Omit<IssueStatusPresentation, 'key'>> = {
  reported: {
    label: 'Reported',
    bgLight: '#FEF3C7',
    bgDark: '#2E1E08',
    borderLight: '#FCD34D',
    borderDark: '#78350F',
    textLight: '#92400E',
    textDark: '#FCD34D',
    accent: '#D97706',
  },
  pending: {
    label: 'Pending',
    bgLight: '#FEF3C7',
    bgDark: '#2E1E08',
    borderLight: '#FCD34D',
    borderDark: '#78350F',
    textLight: '#92400E',
    textDark: '#FCD34D',
    accent: '#D97706',
  },
  verified: {
    label: 'Verified',
    bgLight: '#DBEAFE',
    bgDark: '#132544',
    borderLight: '#93C5FD',
    borderDark: '#1E40AF',
    textLight: '#1E40AF',
    textDark: '#93C5FD',
    accent: '#2563EB',
  },
  assigned: {
    label: 'Assigned',
    bgLight: '#E0E7FF',
    bgDark: '#1D1E42',
    borderLight: '#A5B4FC',
    borderDark: '#3730A3',
    textLight: '#3730A3',
    textDark: '#A5B4FC',
    accent: '#4F46E5',
  },
  in_progress: {
    label: 'In Progress',
    bgLight: '#E0F2FE',
    bgDark: '#0C2B3D',
    borderLight: '#7DD3FC',
    borderDark: '#0369A1',
    textLight: '#075985',
    textDark: '#7DD3FC',
    accent: '#0284C7',
  },
  pending_uo_verification: {
    label: 'Pending Verification',
    bgLight: '#F3E8FF',
    bgDark: '#2A1442',
    borderLight: '#D8B4FE',
    borderDark: '#6B21A8',
    textLight: '#6B21A8',
    textDark: '#D8B4FE',
    accent: '#7C3AED',
  },
  rework_required: {
    label: 'Rework Required',
    bgLight: '#FFEDD5',
    bgDark: '#381A0B',
    borderLight: '#FDBA74',
    borderDark: '#9A3412',
    textLight: '#C2410C',
    textDark: '#FDBA74',
    accent: '#EA580C',
  },
  reopened: {
    label: 'Reopened',
    bgLight: '#FCE7F3',
    bgDark: '#3A1127',
    borderLight: '#F9A8D4',
    borderDark: '#9D174D',
    textLight: '#9F1239',
    textDark: '#F9A8D4',
    accent: '#DB2777',
  },
  escalated: {
    label: 'Escalated',
    bgLight: '#FAE8FF',
    bgDark: '#33123E',
    borderLight: '#F0ABFC',
    borderDark: '#86198F',
    textLight: '#86198F',
    textDark: '#F0ABFC',
    accent: '#A21CAF',
  },
  resolved: {
    label: 'Resolved',
    bgLight: '#D1FAE5',
    bgDark: '#072C22',
    borderLight: '#6EE7B7',
    borderDark: '#065F46',
    textLight: '#047857',
    textDark: '#6EE7B7',
    accent: '#059669',
  },
  closed: {
    label: 'Closed',
    bgLight: '#D1FAE5',
    bgDark: '#072C22',
    borderLight: '#6EE7B7',
    borderDark: '#065F46',
    textLight: '#047857',
    textDark: '#6EE7B7',
    accent: '#059669',
  },
  rejected: {
    label: 'Rejected',
    bgLight: '#FEE2E2',
    bgDark: '#351013',
    borderLight: '#FCA5A5',
    borderDark: '#991B1B',
    textLight: '#991B1B',
    textDark: '#FCA5A5',
    accent: '#DC2626',
  },
  withdrawn: {
    label: 'Withdrawn',
    bgLight: '#F1F5F9',
    bgDark: '#1E293B',
    borderLight: '#CBD5E1',
    borderDark: '#475569',
    textLight: '#475569',
    textDark: '#CBD5E1',
    accent: '#64748B',
  },
};

const CATEGORY_LABELS: Record<string, string> = {
  road: 'Road',
  electricity: 'Electricity',
  water: 'Water Supply',
  sanitation: 'Sanitation',
  drainage: 'Drainage',
  solid_waste: 'Solid Waste',
  public_health: 'Public Health',
  other: 'Other',
};

export function normalizeIssueStatusKey(rawStatus?: string | null): string {
  const normalized = (rawStatus || 'pending')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  if (normalized === 'pending_verification' || normalized === 'submitted_for_review') {
    return 'pending_uo_verification';
  }
  return normalized;
}

export function getIssueStatusPresentation(rawStatus?: string | null) {
  const key = normalizeIssueStatusKey(rawStatus);
  const found = STATUS_PRESENTATION_MAP[key];

  if (found) {
    return { key, ...found };
  }

  const fallbackLabel = (rawStatus || 'Pending')
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());

  return {
    key,
    label: fallbackLabel,
    bgLight: '#F1F5F9',
    bgDark: '#1E293B',
    borderLight: '#CBD5E1',
    borderDark: '#475569',
    textLight: '#334155',
    textDark: '#E2E8F0',
    accent: '#64748B',
  };
}

export function formatIssueCategoryLabel(rawCategory?: string | null): string {
  if (!rawCategory) return 'General';
  const trimmed = rawCategory.trim();
  const normalized = trimmed.toLowerCase().replace(/[\s-]+/g, '_');
  if (CATEGORY_LABELS[normalized]) {
    return CATEGORY_LABELS[normalized];
  }
  if (/^[a-z0-9_]+$/.test(trimmed)) {
    return trimmed.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return trimmed;
}
