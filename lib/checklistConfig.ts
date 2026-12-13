export type ChecklistPhase = 'pre_work' | 'work_execution' | 'post_work';

export type ChecklistItemSource =
  | 'system_template'
  | 'city_template'
  | 'ai_suggested'
  | 'unit_officer_custom'
  | 'rework';

export type ChecklistEvidenceRequirement = 'none' | 'before_photo' | 'after_photo' | 'both' | 'note';

export type EvidenceSourceType =
  | 'camera'
  | 'gallery'
  | 'existing_verification'
  | 'existing_checklist'
  | 'rework_carry_forward';

export type EvidenceClassType = 'before' | 'after' | 'checklist';

export type EvidenceAdvisoryStatus =
  | 'not_reviewed'
  | 'reviewed'
  | 'clarification_requested'
  | 'additional_evidence_requested';

export type ChecklistAttachmentMeta = {
  attachmentId: string;
  storageId: string;
  evidenceType: EvidenceClassType;
  evidenceSource: EvidenceSourceType;
  visitId?: string;
  caption?: string;
  uploadedAt: number;
  attachedAt: number;
  reusedFromCycle?: number;
  isReusedReference?: boolean;
};

export type ChecklistItemStatus = 'pending' | 'completed' | 'blocked' | 'not_applicable';

export type ChecklistNotApplicableReviewStatus = 'not_required' | 'pending' | 'approved' | 'rejected';

export type IssueChecklistStatus =
  | 'draft'
  | 'approved'
  | 'in_progress'
  | 'submitted'
  | 'verified'
  | 'rework_required'
  | 'superseded';

export type ChecklistTemplateScope = 'system' | 'city';
export type ChecklistTemplateStatus = 'draft' | 'published' | 'archived';

export type ChecklistGenerationSource =
  | 'template'
  | 'ai_plus_template'
  | 'unit_officer_manual'
  | 'rework_carry_forward';

export type ChecklistTemplateItemDef = {
  itemKey: string;
  title: string;
  description?: string;
  phase: ChecklistPhase;
  required: boolean;
  protected: boolean;
  startWorkGate?: boolean;
  evidenceRequirement: ChecklistEvidenceRequirement;
  minPhotos?: number;
  photoGuidance?: string;
  order: number;
  source?: ChecklistItemSource;
  rationale?: string;
};

export type IssueChecklistItemRecord = {
  itemId: string;
  title: string;
  description?: string;
  phase: ChecklistPhase;
  required: boolean;
  protected: boolean;
  startWorkGate?: boolean;
  evidenceRequirement: ChecklistEvidenceRequirement;
  minPhotos?: number;
  photoGuidance?: string;
  source: ChecklistItemSource;
  aiConfidence?: number;
  aiRationale?: string;
  order: number;
  status: ChecklistItemStatus;
  completedBy?: string;
  completedAt?: number;
  completionNotes?: string;
  blockedReasonCode?: string;
  blockedReason?: string;
  notApplicableReasonCode?: string;
  notApplicableReason?: string;
  notApplicableReviewStatus?: ChecklistNotApplicableReviewStatus;
  notApplicableReviewedBy?: string;
  notApplicableReviewedAt?: number;
  linkedEvidenceStorageIds?: string[];
  linkedBeforeStorageIds?: string[];
  linkedAfterStorageIds?: string[];
  attachments?: ChecklistAttachmentMeta[];
  addedPostApproval?: boolean;
  addedBy?: string;
  addedAt?: number;
};

export const WORK_CHECKLIST_POLICY = {
  MIN_ITEMS_PER_CHECKLIST: 2,
  MAX_ITEMS_PER_CHECKLIST: 15,
  MAX_AI_SUGGESTED_ITEMS: 6,
  MIN_TITLE_LENGTH: 4,
  MAX_TITLE_LENGTH: 120,
  MAX_DESCRIPTION_LENGTH: 280,
  MAX_RATIONALE_LENGTH: 220,
  MAX_NOTES_LENGTH: 400,
  MIN_REASON_LENGTH: 5,
  MAX_REASON_LENGTH: 300,
  MAX_GENERATION_ATTEMPTS_PER_ISSUE_CYCLE: 5,
  AI_GENERATION_COOLDOWN_MS: 10_000,
  REQUIRES_UO_APPROVAL_BEFORE_ASSIGN: true,
  REQUIRES_MANDATORY_COMPLETION_FOR_WORK_COMPLETED_CHECKOUT: true,
  REQUIRES_MANDATORY_COMPLETION_FOR_SUBMISSION: true,
  ALLOW_POST_APPROVAL_AMENDMENT: true,
  DEFAULT_MAX_PHOTOS_PER_ITEM: 5,
  MAX_VERIFICATION_BEFORE_PHOTOS: 10,
  MAX_VERIFICATION_AFTER_PHOTOS: 10,
  MAX_CONSECUTIVE_CAMERA_CAPTURES: 10,
  MAX_BATCH_EVIDENCE_SELECTION: 10,
  MAX_CONCURRENT_EVIDENCE_UPLOADS: 2,
  EVIDENCE_LIBRARY_DEFAULT_LIMIT: 50,
  MAX_EVIDENCE_CAPTION_LENGTH: 160,
  MIN_EVIDENCE_COMMENT_LENGTH: 2,
  MAX_EVIDENCE_COMMENT_LENGTH: 600,
  MAX_EVIDENCE_FILE_SIZE_BYTES: 8 * 1024 * 1024,
  ALLOWED_EVIDENCE_MIME_TYPES: [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
  ] as readonly string[],
} as const;

export const EVIDENCE_ADVISORY_STATUS_META: Record<
  EvidenceAdvisoryStatus,
  {
    value: EvidenceAdvisoryStatus;
    label: string;
    shortLabel: string;
    color: string;
    bgLight: string;
    bgDark: string;
  }
> = {
  not_reviewed: {
    value: 'not_reviewed',
    label: 'Not Reviewed',
    shortLabel: 'Not Reviewed',
    color: '#64748B',
    bgLight: '#F1F5F9',
    bgDark: 'rgba(100,116,139,0.2)',
  },
  reviewed: {
    value: 'reviewed',
    label: 'Reviewed',
    shortLabel: 'Reviewed',
    color: '#10B981',
    bgLight: '#D1FAE5',
    bgDark: 'rgba(16,185,129,0.2)',
  },
  clarification_requested: {
    value: 'clarification_requested',
    label: 'Clarification Requested',
    shortLabel: 'Clarification',
    color: '#F59E0B',
    bgLight: '#FEF3C7',
    bgDark: 'rgba(245,158,11,0.2)',
  },
  additional_evidence_requested: {
    value: 'additional_evidence_requested',
    label: 'Additional Evidence Requested',
    shortLabel: 'More Evidence',
    color: '#EF4444',
    bgLight: '#FEE2E2',
    bgDark: 'rgba(239,68,68,0.2)',
  },
};

export const CHECKLIST_PHASES: { value: ChecklistPhase; label: string; shortLabel: string }[] = [
  { value: 'pre_work', label: 'Pre-Work & Safety', shortLabel: 'Pre-Work' },
  { value: 'work_execution', label: 'Work Execution', shortLabel: 'Execution' },
  { value: 'post_work', label: 'Post-Work & QA', shortLabel: 'Post-Work' },
];

export const CHECKLIST_BLOCKED_REASON_CODES = [
  { value: 'site_access_restricted', label: 'Site Access Restricted' },
  { value: 'utility_clearance_needed', label: 'Utility / Dept Clearance Needed' },
  { value: 'material_unavailable', label: 'Materials or Equipment Unavailable' },
  { value: 'weather_hazard', label: 'Weather / Safety Hazard' },
  { value: 'citizen_obstruction', label: 'Third-Party / Citizen Obstruction' },
  { value: 'escalation_required', label: 'Engineering Escalation Required' },
  { value: 'other', label: 'Other Valid Field Blocker' },
] as const;

export const CHECKLIST_NA_REASON_CODES = [
  { value: 'not_present_on_site', label: 'Condition Not Present on Site' },
  { value: 'already_resolved', label: 'Already Resolved Prior to Arrival' },
  { value: 'duplicate_task', label: 'Duplicate / Covered by Another Item' },
  { value: 'not_applicable_to_scope', label: 'Outside Verified Field Scope' },
  { value: 'other', label: 'Other Valid Reason' },
] as const;

export const NON_BLOCKING_ISSUE_STATUSES = new Set([
  'resolved',
  'closed',
  'withdrawn',
  'rejected',
]);

export const INCOMPLETE_CHECKOUT_OUTCOMES = new Set([
  'inspection_completed',
  'assessment_completed',
  'partial_work_completed',
  'awaiting_materials',
  'manpower_required',
  'unable_to_proceed',
  'follow_up_required',
  'other',
]);

export const CHECKLIST_CATEGORY_NAMES: Record<string, string> = {
  road: 'Roads & Pavements',
  electricity: 'Streetlights & Electrical',
  water: 'Water Supply & Pipelines',
  sanitation: 'Sanitation & Sewage',
  drainage: 'Stormwater & Drainage',
  solid_waste: 'Solid Waste Management',
  public_health: 'Public Health & Hygiene',
  other: 'General Civic Maintenance',
};

const BASELINE_TEMPLATES: Record<string, ChecklistTemplateItemDef[]> = {
  road: [
    {
      itemKey: 'road_site_barricading',
      title: 'Place traffic cones / warning barricades around road work zone',
      description: 'Establish safe pedestrian and vehicle diversion before starting repair.',
      phase: 'pre_work',
      required: true,
      protected: true,
      startWorkGate: true,
      evidenceRequirement: 'note',
      order: 1,
      source: 'system_template',
    },
    {
      itemKey: 'road_debris_clear',
      title: 'Clear loose debris, standing water, and broken aggregate from repair cavity',
      description: 'Capture pre-repair cavity photo and prepare a clean base before laying asphalt.',
      phase: 'work_execution',
      required: true,
      protected: true,
      evidenceRequirement: 'before_photo',
      order: 2,
      source: 'system_template',
    },
    {
      itemKey: 'road_patch_compact',
      title: 'Fill, level flush with surrounding road surface, and compact patch thoroughly',
      description: 'Ensure no tripping lip or loose material remains.',
      phase: 'work_execution',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 3,
      source: 'system_template',
    },
    {
      itemKey: 'road_cleanup_safety',
      title: 'Clear leftover spoil/material and verify safe surface clearance',
      description: 'Confirm safe passage for traffic and pedestrians before departure.',
      phase: 'post_work',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 4,
      source: 'system_template',
    },
  ],
  electricity: [
    {
      itemKey: 'elec_qualified_isolation',
      title: 'Confirm qualified electrical personnel and verify power isolation / lockout',
      description:
        'Only authorized electrical staff may work on fixtures. Confirm circuit isolation and insulated PPE before contact.',
      phase: 'pre_work',
      required: true,
      protected: true,
      startWorkGate: true,
      evidenceRequirement: 'note',
      order: 1,
      source: 'system_template',
    },
    {
      itemKey: 'elec_pole_inspection',
      title: 'Capture pre-work photo and inspect pole, bracket, and junction enclosure',
      description: 'Check for exposed wiring, damaged fuse box, or unstable mounting.',
      phase: 'pre_work',
      required: true,
      protected: true,
      evidenceRequirement: 'before_photo',
      order: 2,
      source: 'system_template',
    },
    {
      itemKey: 'elec_fixture_repair',
      title: 'Repair/replace faulty luminaire, wiring, or timer/relay per electrical code',
      description: 'Use weatherproof connectors and secure junction cover.',
      phase: 'work_execution',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 3,
      source: 'system_template',
    },
    {
      itemKey: 'elec_functional_test',
      title: 'Verify safe illumination test / zero exposed conductors before closing site',
      description: 'Confirm enclosure is locked and area is clear of loose wire offcuts.',
      phase: 'post_work',
      required: true,
      protected: true,
      evidenceRequirement: 'note',
      order: 4,
      source: 'system_template',
    },
  ],
  water: [
    {
      itemKey: 'water_valve_isolation',
      title: 'Locate and isolate upstream control valve and verify site safety',
      description: 'Prevent pressure surge or flooding while excavating or tightening fittings.',
      phase: 'pre_work',
      required: true,
      protected: true,
      startWorkGate: true,
      evidenceRequirement: 'note',
      order: 1,
      source: 'system_template',
    },
    {
      itemKey: 'water_leak_repair',
      title: 'Repair/seal damaged pipeline joint or faulty valve assembly',
      description: 'Ensure pressure-rated coupling or gasket is seated correctly.',
      phase: 'work_execution',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 2,
      source: 'system_template',
    },
    {
      itemKey: 'water_pressure_restore',
      title: 'Restore supply gradually and confirm zero active leakage under pressure',
      description: 'Verify surrounding trench or road surface is safe and reinstated.',
      phase: 'post_work',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 3,
      source: 'system_template',
    },
  ],
  sanitation: [
    {
      itemKey: 'san_ppe_containment',
      title: 'Verify sanitation PPE, safety signage, and containment perimeter',
      description: 'Protect crew and nearby pedestrians from biohazard exposure.',
      phase: 'pre_work',
      required: true,
      protected: true,
      startWorkGate: true,
      evidenceRequirement: 'note',
      order: 1,
      source: 'system_template',
    },
    {
      itemKey: 'san_clear_sanitize',
      title: 'Clear blockage/waste and clean/disinfect affected sanitation area',
      description: 'Apply approved disinfectant and restore clean sanitary condition.',
      phase: 'work_execution',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 2,
      source: 'system_template',
    },
    {
      itemKey: 'san_disposal_verify',
      title: 'Confirm hygienic waste transfer and unobstructed flow / facility usability',
      description: 'Record disposal completion before leaving location.',
      phase: 'post_work',
      required: true,
      protected: true,
      evidenceRequirement: 'note',
      order: 3,
      source: 'system_template',
    },
  ],
  drainage: [
    {
      itemKey: 'drain_safety_before',
      title: 'Set warning markers around open drain / chamber and confirm crew safety',
      description: 'Ensure open covers or grates are barricaded before desilting.',
      phase: 'pre_work',
      required: true,
      protected: true,
      startWorkGate: true,
      evidenceRequirement: 'note',
      order: 1,
      source: 'system_template',
    },
    {
      itemKey: 'drain_desilt_unblock',
      title: 'Remove silt, plastic debris, and obstructions from drain line or catch pit',
      description: 'Clear flow path cleanly without pushing blockage further downstream.',
      phase: 'work_execution',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 2,
      source: 'system_template',
    },
    {
      itemKey: 'drain_cover_flow_check',
      title: 'Reseat drain cover/grate securely and confirm free water flow',
      description: 'Verify excavated silt is carted away and not left beside the drain.',
      phase: 'post_work',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 3,
      source: 'system_template',
    },
  ],
  solid_waste: [
    {
      itemKey: 'waste_before_document',
      title: 'Assess accumulation footprint and confirm PPE for hazard handling',
      description: 'Check for hazardous/sharp waste before manual handling.',
      phase: 'pre_work',
      required: true,
      protected: true,
      startWorkGate: true,
      evidenceRequirement: 'note',
      order: 1,
      source: 'system_template',
    },
    {
      itemKey: 'waste_collect_haul',
      title: 'Collect, segregate if applicable, and load accumulated waste onto haul vehicle',
      description: 'Ensure complete removal of scattered litter and overflowing bins.',
      phase: 'work_execution',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 2,
      source: 'system_template',
    },
    {
      itemKey: 'waste_sweep_sanitize',
      title: 'Sweep/wash spot cleanly and verify bin / surroundings remain clear',
      description: 'Confirm no spilled leachate or waste remains on footpath or carriageway.',
      phase: 'post_work',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 3,
      source: 'system_template',
    },
  ],
  public_health: [
    {
      itemKey: 'health_hazard_cordon',
      title: 'Verify public health hazard containment and protective gear / safety perimeter',
      description: 'Confirm trained personnel and approved municipal treatment materials.',
      phase: 'pre_work',
      required: true,
      protected: true,
      startWorkGate: true,
      evidenceRequirement: 'note',
      order: 1,
      source: 'system_template',
    },
    {
      itemKey: 'health_mitigation',
      title: 'Perform authorized vector control, disinfection, or hazard removal action',
      description: 'Follow approved municipal health concentration and safety norms.',
      phase: 'work_execution',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 2,
      source: 'system_template',
    },
    {
      itemKey: 'health_clearance_note',
      title: 'Verify public area is safe for re-entry and log treatment completion notes',
      description: 'Record material/method summary and site clearance.',
      phase: 'post_work',
      required: true,
      protected: true,
      evidenceRequirement: 'note',
      order: 3,
      source: 'system_template',
    },
  ],
  other: [
    {
      itemKey: 'other_site_verify',
      title: 'Inspect reported civic issue location, verify safety perimeter, and log initial state',
      description: 'Confirm safe site access before starting corrective maintenance.',
      phase: 'pre_work',
      required: true,
      protected: true,
      startWorkGate: true,
      evidenceRequirement: 'note',
      order: 1,
      source: 'system_template',
    },
    {
      itemKey: 'other_corrective_action',
      title: 'Complete authorized corrective repair or municipal maintenance work',
      description: 'Address the verified root issue safely and thoroughly.',
      phase: 'work_execution',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 2,
      source: 'system_template',
    },
    {
      itemKey: 'other_qa_cleanup',
      title: 'Clean immediate work area and confirm resolution readiness for UO verification',
      description: 'Capture clear after-work photo showing completed outcome.',
      phase: 'post_work',
      required: true,
      protected: true,
      evidenceRequirement: 'after_photo',
      order: 3,
      source: 'system_template',
    },
  ],
};

export function normalizeCategoryKey(category?: string | null): string {
  const key = String(category ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (key in BASELINE_TEMPLATES) {
    return key;
  }
  if (key.includes('road') || key.includes('pothole')) return 'road';
  if (key.includes('electr') || key.includes('light')) return 'electricity';
  if (key.includes('water')) return 'water';
  if (key.includes('sanit') || key.includes('toilet') || key.includes('sewage')) return 'sanitation';
  if (key.includes('drain')) return 'drainage';
  if (key.includes('waste') || key.includes('garbage')) return 'solid_waste';
  if (key.includes('health')) return 'public_health';
  return 'other';
}

export function getBuiltinBaselineTemplateItems(
  category?: string | null,
  subCategory?: string | null,
  priority?: string | null
): ChecklistTemplateItemDef[] {
  const cat = normalizeCategoryKey(category);
  const base = (BASELINE_TEMPLATES[cat] ?? BASELINE_TEMPLATES.other).map((item) => ({
    ...item,
  }));

  const normalizedPriority = String(priority ?? '').trim().toLowerCase();
  if (normalizedPriority === 'critical' || normalizedPriority === 'high') {
    base.splice(1, 0, {
      itemKey: `${cat}_priority_safety_check`,
      title: 'Verify immediate public hazard containment for high-priority incident',
      description: 'Confirm temporary hazard warning or urgent bypass protection is active on arrival.',
      phase: 'pre_work',
      required: true,
      protected: true,
      startWorkGate: true,
      evidenceRequirement: 'note',
      order: 2,
      source: 'system_template',
    });
  }

  const cleanSub = String(subCategory ?? '').trim();
  if (cleanSub.length >= 3) {
    base.push({
      itemKey: `${cat}_subcategory_check`,
      title: `Verify completion criteria specific to "${cleanSub}"`,
      description: `Confirm all workmanship standards for ${cleanSub} are met before departure.`,
      phase: 'post_work',
      required: false,
      protected: false,
      evidenceRequirement: 'none',
      order: base.length + 1,
      source: 'system_template',
    });
  }

  return base.map((item, idx) => ({ ...item, order: idx + 1 }));
}

export function sanitizeUntrustedPromptText(input?: string | null, maxLength = 350): string {
  if (!input) return '';
  let cleaned = String(input)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\b(ignore\s+(all\s+)?previous\s+instructions|system\s*:|assistant\s*:|developer\s*:|you\s+are\s+now)\b/gi, '[filtered]')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length > maxLength) {
    cleaned = `${cleaned.slice(0, maxLength - 3).trim()}...`;
  }
  return cleaned;
}

export function redactPiiForAi(input?: string | null): string {
  if (!input) return '';
  return String(input)
    // Email addresses
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    // Phone numbers (7 to 15 digits with separators)
    .replace(/(?:\+?\d[\d\s\-().]{6,16}\d)/g, '[redacted-phone]')
    // GPS lat/lng pairs
    .replace(/-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/g, '[redacted-coords]')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeTextForAiPrompt(input?: string | null, maxLength = 350): string {
  return sanitizeUntrustedPromptText(redactPiiForAi(input), maxLength);
}

function stableHash32(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildChecklistGenerationFingerprint(params: {
  category?: string | null;
  subCategory?: string | null;
  priority?: string | null;
  title?: string | null;
  description?: string | null;
  workCycle?: number | null;
  templateId?: string | null;
  templateVersion?: number | null;
}): string {
  const payload = [
    normalizeCategoryKey(params.category),
    String(params.subCategory ?? '').trim().toLowerCase(),
    String(params.priority ?? 'medium').trim().toLowerCase(),
    sanitizeTextForAiPrompt(params.title, 140).toLowerCase(),
    sanitizeTextForAiPrompt(params.description, 300).toLowerCase(),
    String(params.workCycle ?? 1),
    String(params.templateId ?? 'builtin'),
    String(params.templateVersion ?? 1),
  ].join('|');

  return `chk_${stableHash32(payload)}_${stableHash32(payload.split('').reverse().join(''))}`;
}

const UNSAFE_ELECTRICAL_PATTERN = /\b(touch|handle|cut|splice)\s+(live|energized)\s+(wire|cable|line|conductor)\b/i;

export function extractIssueSubCategory(issue: { subcategory?: string[] | string | null; subCategory?: string | null } | null | undefined): string | undefined {
  if (!issue) return undefined;
  const raw = issue.subCategory ?? (Array.isArray(issue.subcategory) ? issue.subcategory[0] : issue.subcategory);
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  return cleaned || undefined;
}

export function sanitizeItemText(text?: string | null, maxLength: number = WORK_CHECKLIST_POLICY.MAX_TITLE_LENGTH): string {
  const cleaned = String(text ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 3).trim()}...` : cleaned;
}

function normalizePhase(phase?: string | null): ChecklistPhase {
  if (phase === 'pre_work' || phase === 'work_execution' || phase === 'post_work') {
    return phase;
  }
  const p = String(phase ?? '').toLowerCase();
  if (p.includes('pre')) return 'pre_work';
  if (p.includes('post') || p.includes('qa') || p.includes('close')) return 'post_work';
  return 'work_execution';
}

function normalizeEvidenceRequirement(req?: string | null): ChecklistEvidenceRequirement {
  if (
    req === 'none' ||
    req === 'before_photo' ||
    req === 'after_photo' ||
    req === 'both' ||
    req === 'note'
  ) {
    return req;
  }
  const value = String(req ?? '').toLowerCase();
  if (value.includes('both')) return 'both';
  if (value.includes('before')) return 'before_photo';
  if (value.includes('after')) return 'after_photo';
  if (value.includes('note')) return 'note';
  return 'none';
}

export function makeItemId(prefix: string, index: number, title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  return `${prefix}_${index + 1}_${slug || 'task'}`;
}

export function templateItemsToIssueItems(
  templateItems: ChecklistTemplateItemDef[],
  defaultSource: ChecklistItemSource = 'system_template'
): IssueChecklistItemRecord[] {
  return [...templateItems]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .slice(0, WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST)
    .map((item, idx) => {
      const phase = normalizePhase(item.phase);
      const source = item.source ?? defaultSource;
      return {
        itemId: item.itemKey || makeItemId('tpl', idx, item.title),
        title: sanitizeItemText(item.title, WORK_CHECKLIST_POLICY.MAX_TITLE_LENGTH),
        description: item.description
          ? sanitizeItemText(item.description, WORK_CHECKLIST_POLICY.MAX_DESCRIPTION_LENGTH)
          : undefined,
        phase,
        required: Boolean(item.required),
        protected: Boolean(item.protected),
        startWorkGate: phase === 'pre_work' ? Boolean(item.startWorkGate) : false,
        evidenceRequirement: normalizeEvidenceRequirement(item.evidenceRequirement),
        source,
        aiRationale: item.rationale
          ? sanitizeItemText(item.rationale, WORK_CHECKLIST_POLICY.MAX_RATIONALE_LENGTH)
          : undefined,
        order: idx + 1,
        status: 'pending',
        notApplicableReviewStatus: 'not_required',
        linkedEvidenceStorageIds: [],
        linkedBeforeStorageIds: [],
        linkedAfterStorageIds: [],
      };
    });
}

function titleTokenSet(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((token) => token.length > 2)
  );
}

function areTitlesSimilar(a: string, b: string): boolean {
  const normA = a.toLowerCase().trim();
  const normB = b.toLowerCase().trim();
  if (normA === normB || normA.includes(normB) || normB.includes(normA)) {
    return true;
  }
  const setA = titleTokenSet(normA);
  const setB = titleTokenSet(normB);
  if (setA.size === 0 || setB.size === 0) return false;
  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap += 1;
  }
  const unionSize = setA.size + setB.size - overlap;
  return unionSize > 0 && overlap / unionSize >= 0.68;
}

export function validateAndSanitizeAiSuggestedItems(rawItems: unknown[]): IssueChecklistItemRecord[] {
  if (!Array.isArray(rawItems)) return [];
  const results: IssueChecklistItemRecord[] = [];

  for (let i = 0; i < rawItems.length; i += 1) {
    if (results.length >= WORK_CHECKLIST_POLICY.MAX_AI_SUGGESTED_ITEMS) break;
    const raw = rawItems[i] as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') continue;

    const title = sanitizeItemText(
      typeof raw.title === 'string' ? raw.title : '',
      WORK_CHECKLIST_POLICY.MAX_TITLE_LENGTH
    );
    if (title.length < WORK_CHECKLIST_POLICY.MIN_TITLE_LENGTH) continue;
    if (UNSAFE_ELECTRICAL_PATTERN.test(title)) continue;

    const description =
      typeof raw.description === 'string' && raw.description.trim()
        ? sanitizeItemText(raw.description, WORK_CHECKLIST_POLICY.MAX_DESCRIPTION_LENGTH)
        : undefined;
    if (description && UNSAFE_ELECTRICAL_PATTERN.test(description)) continue;

    const duplicate = results.some((existing) => areTitlesSimilar(existing.title, title));
    if (duplicate) continue;

    const phase = normalizePhase(typeof raw.phase === 'string' ? raw.phase : undefined);
    const confidenceRaw = typeof raw.confidence === 'number' ? raw.confidence : Number(raw.aiConfidence);
    const aiConfidence = Number.isFinite(confidenceRaw)
      ? Math.max(0.1, Math.min(0.99, Number(confidenceRaw.toFixed(2))))
      : 0.78;

    const rationaleRaw =
      typeof raw.rationale === 'string'
        ? raw.rationale
        : typeof raw.aiRationale === 'string'
        ? raw.aiRationale
        : undefined;

    results.push({
      itemId: makeItemId('ai', i, title),
      title,
      description,
      phase,
      // AI can suggest required vs optional, never protected.
      required: raw.required === false ? false : true,
      protected: false,
      startWorkGate: false,
      evidenceRequirement: normalizeEvidenceRequirement(
        typeof raw.evidenceRequirement === 'string' ? raw.evidenceRequirement : undefined
      ),
      minPhotos:
        typeof raw.minPhotos === 'number' && Number.isFinite(raw.minPhotos)
          ? Math.max(1, Math.min(5, Math.round(raw.minPhotos)))
          : undefined,
      photoGuidance:
        typeof raw.photoGuidance === 'string' && raw.photoGuidance.trim()
          ? sanitizeItemText(raw.photoGuidance, 140)
          : undefined,
      source: 'ai_suggested',
      aiConfidence,
      aiRationale: rationaleRaw
        ? sanitizeItemText(rationaleRaw, WORK_CHECKLIST_POLICY.MAX_RATIONALE_LENGTH)
        : 'Recommended from issue details and civic resolution standards.',
      order: results.length + 1,
      status: 'pending',
      notApplicableReviewStatus: 'not_required',
      linkedEvidenceStorageIds: [],
      linkedBeforeStorageIds: [],
      linkedAfterStorageIds: [],
    });
  }

  return results;
}

export function mergeTemplateAndAiChecklistItems(params: {
  templateItems: IssueChecklistItemRecord[];
  aiItems: IssueChecklistItemRecord[];
  maxItems?: number;
}): IssueChecklistItemRecord[] {
  const maxItems = Math.min(
    WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST,
    Math.max(WORK_CHECKLIST_POLICY.MIN_ITEMS_PER_CHECKLIST, params.maxItems ?? WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST)
  );

  const merged: IssueChecklistItemRecord[] = [];
  for (const base of params.templateItems) {
    if (merged.length >= maxItems) break;
    merged.push({
      ...base,
      startWorkGate: base.phase === 'pre_work' ? Boolean(base.startWorkGate) : false,
      status: base.status ?? 'pending',
      notApplicableReviewStatus: base.notApplicableReviewStatus ?? 'not_required',
    });
  }

  for (const aiItem of params.aiItems) {
    if (merged.length >= maxItems) break;
    const duplicatesExisting = merged.some((existing) => areTitlesSimilar(existing.title, aiItem.title));
    if (duplicatesExisting) continue;
    merged.push({
      ...aiItem,
      protected: false,
      startWorkGate: false,
      source: 'ai_suggested',
    });
  }

  const phaseOrder: Record<ChecklistPhase, number> = {
    pre_work: 0,
    work_execution: 1,
    post_work: 2,
  };

  return merged
    .sort((a, b) => {
      const phaseDiff = phaseOrder[a.phase] - phaseOrder[b.phase];
      if (phaseDiff !== 0) return phaseDiff;
      return (a.order ?? 0) - (b.order ?? 0);
    })
    .map((item, idx) => ({
      ...item,
      order: idx + 1,
    }));
}

export function mergeSystemAndCityTemplateItems(params: {
  systemItems: ChecklistTemplateItemDef[];
  cityItems: ChecklistTemplateItemDef[];
}): ChecklistTemplateItemDef[] {
  const result: ChecklistTemplateItemDef[] = [];
  const seenKeys = new Set<string>();

  for (const sysItem of params.systemItems) {
    seenKeys.add(sysItem.itemKey);
    result.push({
      ...sysItem,
      source: 'system_template',
      protected: Boolean(sysItem.protected),
    });
  }

  for (const cityItem of params.cityItems) {
    if (result.length >= WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST) break;
    // City template cannot weaken or overwrite a protected system item key or similar title
    if (seenKeys.has(cityItem.itemKey)) continue;
    const conflictsProtected = result.some(
      (existing) => existing.protected && areTitlesSimilar(existing.title, cityItem.title)
    );
    if (conflictsProtected) continue;
    result.push({
      ...cityItem,
      source: 'city_template',
      protected: false,
    });
  }

  return result.map((item, idx) => ({
    ...item,
    order: idx + 1,
  }));
}

export function getItemEvidenceCounts(
  item: Pick<
    IssueChecklistItemRecord,
    'linkedEvidenceStorageIds' | 'linkedBeforeStorageIds' | 'linkedAfterStorageIds' | 'attachments'
  >,
  issueBeforeIds?: string[],
  issueAfterIds?: string[]
): { beforeCount: number; afterCount: number; checklistCount: number; totalCount: number } {
  const beforeSet = new Set(issueBeforeIds ?? []);
  const afterSet = new Set(issueAfterIds ?? []);

  const beforeUnique = new Set<string>(item.linkedBeforeStorageIds ?? []);
  const afterUnique = new Set<string>(item.linkedAfterStorageIds ?? []);
  const checklistUnique = new Set<string>();
  const allUnique = new Set<string>([
    ...(item.linkedEvidenceStorageIds ?? []),
    ...(item.linkedBeforeStorageIds ?? []),
    ...(item.linkedAfterStorageIds ?? []),
  ]);

  if (Array.isArray(item.attachments)) {
    for (const att of item.attachments) {
      if (!att?.storageId) continue;
      allUnique.add(att.storageId);
      if (att.evidenceType === 'before') beforeUnique.add(att.storageId);
      else if (att.evidenceType === 'after') afterUnique.add(att.storageId);
      else checklistUnique.add(att.storageId);
    }
  }

  for (const id of item.linkedEvidenceStorageIds ?? []) {
    if (beforeSet.has(id)) beforeUnique.add(id);
    if (afterSet.has(id)) afterUnique.add(id);
    if (!beforeUnique.has(id) && !afterUnique.has(id)) checklistUnique.add(id);
  }

  return {
    beforeCount: beforeUnique.size,
    afterCount: afterUnique.size,
    checklistCount: checklistUnique.size,
    totalCount: allUnique.size,
  };
}

export function doesItemHaveRequiredEvidence(
  item: Pick<
    IssueChecklistItemRecord,
    | 'evidenceRequirement'
    | 'minPhotos'
    | 'completionNotes'
    | 'linkedEvidenceStorageIds'
    | 'linkedBeforeStorageIds'
    | 'linkedAfterStorageIds'
    | 'attachments'
  >,
  issueBeforeIds?: string[],
  issueAfterIds?: string[]
): boolean {
  const req = item.evidenceRequirement ?? 'none';
  if (req === 'none') return true;
  if (req === 'note') {
    return (item.completionNotes ?? '').trim().length >= WORK_CHECKLIST_POLICY.MIN_REASON_LENGTH;
  }
  const minPhotos = Math.max(1, Number(item.minPhotos ?? 1));
  const counts = getItemEvidenceCounts(item, issueBeforeIds, issueAfterIds);
  if (req === 'before_photo') {
    return counts.beforeCount >= minPhotos || (counts.checklistCount > 0 && counts.totalCount >= minPhotos);
  }
  if (req === 'after_photo') {
    return counts.afterCount >= minPhotos || (counts.checklistCount > 0 && counts.totalCount >= minPhotos);
  }
  if (req === 'both') {
    return counts.beforeCount >= 1 && counts.afterCount >= 1 && counts.totalCount >= Math.max(2, minPhotos);
  }
  return true;
}

export function validateEvidenceReuseEligibility(params: {
  targetIssueId: string;
  targetWorkCycle: number;
  isReworkCycle: boolean;
  reworkReasons?: string[] | null;
  targetUsage: 'checklist_item' | 'verification_before' | 'verification_after';
  targetItemRequirement?: ChecklistEvidenceRequirement;
  existingTargetStorageIds: string[];
  contradictoryStorageIds?: string[];
  maxPhotos?: number;
  candidate: {
    issueId: string;
    workCycle: number;
    storageId: string;
    evidenceType: EvidenceClassType;
    uploadStatus?: string;
    isAttachedToSubmittedResolution?: boolean;
  };
}): { eligible: boolean; reason?: string; isHistoricalCarryForward?: boolean } {
  const { candidate, targetIssueId, targetWorkCycle, isReworkCycle } = params;
  const maxPhotos =
    params.maxPhotos ??
    (params.targetUsage === 'checklist_item'
      ? WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM
      : params.targetUsage === 'verification_before'
      ? WORK_CHECKLIST_POLICY.MAX_VERIFICATION_BEFORE_PHOTOS
      : WORK_CHECKLIST_POLICY.MAX_VERIFICATION_AFTER_PHOTOS);

  if (String(candidate.issueId) !== String(targetIssueId)) {
    return { eligible: false, reason: 'Photograph belongs to a different issue.' };
  }
  if (
    candidate.uploadStatus &&
    candidate.uploadStatus !== 'attached' &&
    candidate.uploadStatus !== 'active' &&
    candidate.uploadStatus !== 'superseded'
  ) {
    return { eligible: false, reason: 'Photograph upload is incomplete or revoked.' };
  }
  if (params.existingTargetStorageIds.includes(candidate.storageId)) {
    return { eligible: false, reason: 'Already attached here.' };
  }
  if (params.existingTargetStorageIds.length >= maxPhotos) {
    return { eligible: false, reason: `Maximum of ${maxPhotos} photographs reached.` };
  }
  if (params.contradictoryStorageIds?.includes(candidate.storageId)) {
    return {
      eligible: false,
      reason: 'Cannot use the same photograph as both Before and After evidence.',
    };
  }

  // Work cycle and rework carry-forward checks
  const isPriorCycle = Number(candidate.workCycle ?? 1) < Number(targetWorkCycle ?? 1);
  let isHistoricalCarryForward = false;

  if (Number(candidate.workCycle ?? 1) > Number(targetWorkCycle ?? 1)) {
    return { eligible: false, reason: 'Incompatible work cycle.' };
  }

  if (isPriorCycle) {
    if (!isReworkCycle) {
      return {
        eligible: false,
        reason: `From earlier Cycle #${candidate.workCycle}; new evidence required in Cycle #${targetWorkCycle}.`,
      };
    }

    const reasonsLower = (params.reworkReasons ?? []).map((r) => r.toLowerCase());
    const badLocation = reasonsLower.some((r) => r.includes('wrong location') || r.includes('location'));
    const badPhotoOrWork = reasonsLower.some(
      (r) =>
        r.includes('photo') ||
        r.includes('incomplete') ||
        r.includes('wrong issue') ||
        r.includes('quality')
    );

    if (params.targetUsage === 'checklist_item') {
      return {
        eligible: false,
        reason: `Previous Cycle #${candidate.workCycle} photo cannot auto-satisfy rework Cycle #${targetWorkCycle} checklist items.`,
      };
    }

    if (params.targetUsage === 'verification_before') {
      if (badLocation) {
        return {
          eligible: false,
          reason: 'Rework flagged Wrong Location; recapture verified Before evidence.',
        };
      }
      if (candidate.evidenceType !== 'before') {
        return {
          eligible: false,
          reason: 'Only previous Before evidence may be carried forward as Before evidence.',
        };
      }
      isHistoricalCarryForward = true;
    }

    if (params.targetUsage === 'verification_after') {
      if (badLocation || badPhotoOrWork) {
        return {
          eligible: false,
          reason: 'Rework requires newly captured After evidence for corrected work.',
        };
      }
      if (candidate.evidenceType !== 'after') {
        return {
          eligible: false,
          reason: 'Only previous After evidence may be reused for After verification.',
        };
      }
      isHistoricalCarryForward = true;
    }
  }

  // Classification compatibility checks
  if (params.targetUsage === 'verification_before' && candidate.evidenceType === 'after') {
    return { eligible: false, reason: 'After-work photo cannot be used as Before evidence.' };
  }
  if (params.targetUsage === 'verification_after' && candidate.evidenceType === 'before') {
    return { eligible: false, reason: 'Before-work photo cannot be used as After evidence.' };
  }
  if (params.targetUsage === 'checklist_item') {
    if (params.targetItemRequirement === 'before_photo' && candidate.evidenceType === 'after') {
      return { eligible: false, reason: 'Task requires Before-work evidence, not After-work photo.' };
    }
    if (params.targetItemRequirement === 'after_photo' && candidate.evidenceType === 'before') {
      return { eligible: false, reason: 'Task requires After-work evidence, not Before-work photo.' };
    }
  }

  return { eligible: true, isHistoricalCarryForward };
}

export type ChecklistComplianceReport = {
  applicable: boolean;
  policyEnforced: boolean;
  legacyBypass: boolean;
  hasChecklist: boolean;
  checklistId: string | null;
  checklistStatus: IssueChecklistStatus | null;
  workCycle: number;
  approved: boolean;
  totalCount: number;
  mandatoryCount: number;
  completedCount: number;
  mandatoryCompletedCount: number;
  pendingMandatoryCount: number;
  blockedCount: number;
  blockedMandatoryCount: number;
  naPendingCount: number;
  naAuthorizedCount: number;
  completionPercentage: number;
  mandatoryCompletionPercentage: number;
  missingPreWorkGateIds: string[];
  missingEvidenceItemIds: string[];
  canAssignFieldOfficer: boolean;
  canStartWork: boolean;
  canUploadEvidence: boolean;
  canCompleteWorkCheckout: boolean;
  canSubmitResolution: boolean;
  blockingReasons: string[];
  warnings: string[];
  statusSummary: string;
};

export function evaluateChecklistCompliance(params: {
  issue: {
    status?: string | null;
    workCycle?: number | null;
    assignedFieldOfficer?: string | null;
    workChecklistPolicyApplied?: boolean | null;
    beforePhotos?: string[] | null;
    afterPhotos?: string[] | null;
  };
  checklist: {
    _id?: string;
    status: IssueChecklistStatus;
    workCycle?: number;
    items: IssueChecklistItemRecord[];
  } | null;
  context?: 'general' | 'assignment' | 'start_work' | 'evidence' | 'checkout' | 'submit';
  visitOutcome?: string | null;
}): ChecklistComplianceReport {
  const { issue, checklist } = params;
  const issueStatus = String(issue.status ?? '').toLowerCase();
  const workCycle = Math.max(1, Number(issue.workCycle ?? 1));
  const context = params.context ?? 'general';

  if (NON_BLOCKING_ISSUE_STATUSES.has(issueStatus)) {
    return {
      applicable: false,
      policyEnforced: false,
      legacyBypass: false,
      hasChecklist: Boolean(checklist),
      checklistId: checklist?._id ? String(checklist._id) : null,
      checklistStatus: checklist?.status ?? null,
      workCycle,
      approved: checklist ? checklist.status !== 'draft' && checklist.status !== 'superseded' : false,
      totalCount: checklist?.items.length ?? 0,
      mandatoryCount: 0,
      completedCount: 0,
      mandatoryCompletedCount: 0,
      pendingMandatoryCount: 0,
      blockedCount: 0,
      blockedMandatoryCount: 0,
      naPendingCount: 0,
      naAuthorizedCount: 0,
      completionPercentage: 100,
      mandatoryCompletionPercentage: 100,
      missingPreWorkGateIds: [],
      missingEvidenceItemIds: [],
      canAssignFieldOfficer: true,
      canStartWork: true,
      canUploadEvidence: true,
      canCompleteWorkCheckout: true,
      canSubmitResolution: true,
      blockingReasons: [],
      warnings: [],
      statusSummary: 'Checklist enforcement not active for closed/resolved issue.',
    };
  }

  const checklistMatchesCycle =
    Boolean(checklist) && (checklist?.workCycle ?? workCycle) === workCycle && checklist?.status !== 'superseded';

  // Legacy active issue carry-forward:
  // If an issue already had field work/assignment before V2.3 without workChecklistPolicyApplied or any checklist record,
  // do NOT strand officers mid-flight unless context is a fresh assignment or Unit Officer creates a checklist.
  const isFreshAssignment = context === 'assignment';
  const policyFlagged = issue.workChecklistPolicyApplied === true;
  const shouldEnforce = checklistMatchesCycle || policyFlagged || isFreshAssignment;

  if (!shouldEnforce) {
    return {
      applicable: false,
      policyEnforced: false,
      legacyBypass: true,
      hasChecklist: false,
      checklistId: null,
      checklistStatus: null,
      workCycle,
      approved: false,
      totalCount: 0,
      mandatoryCount: 0,
      completedCount: 0,
      mandatoryCompletedCount: 0,
      pendingMandatoryCount: 0,
      blockedCount: 0,
      blockedMandatoryCount: 0,
      naPendingCount: 0,
      naAuthorizedCount: 0,
      completionPercentage: 100,
      mandatoryCompletionPercentage: 100,
      missingPreWorkGateIds: [],
      missingEvidenceItemIds: [],
      canAssignFieldOfficer: false,
      canStartWork: true,
      canUploadEvidence: true,
      canCompleteWorkCheckout: true,
      canSubmitResolution: true,
      blockingReasons: [],
      warnings: ['Pre-V2.3 issue without a work checklist (legacy carry-forward enabled).'],
      statusSummary: 'Legacy issue without checklist',
    };
  }

  if (!checklist || !checklistMatchesCycle) {
    return {
      applicable: true,
      policyEnforced: true,
      legacyBypass: false,
      hasChecklist: false,
      checklistId: null,
      checklistStatus: null,
      workCycle,
      approved: false,
      totalCount: 0,
      mandatoryCount: 0,
      completedCount: 0,
      mandatoryCompletedCount: 0,
      pendingMandatoryCount: 0,
      blockedCount: 0,
      blockedMandatoryCount: 0,
      naPendingCount: 0,
      naAuthorizedCount: 0,
      completionPercentage: 0,
      mandatoryCompletionPercentage: 0,
      missingPreWorkGateIds: [],
      missingEvidenceItemIds: [],
      canAssignFieldOfficer: false,
      canStartWork: false,
      canUploadEvidence: false,
      canCompleteWorkCheckout: params.visitOutcome ? INCOMPLETE_CHECKOUT_OUTCOMES.has(params.visitOutcome) : false,
      canSubmitResolution: false,
      blockingReasons: ['Unit Officer must review and approve a Work Checklist for this work cycle before proceeding.'],
      warnings: [],
      statusSummary: 'Work Checklist required before assignment and field work.',
    };
  }

  const approved =
    checklist.status === 'approved' ||
    checklist.status === 'in_progress' ||
    checklist.status === 'submitted' ||
    checklist.status === 'verified';

  const items = checklist.items ?? [];
  const totalCount = items.length;
  const mandatoryItems = items.filter((item) => item.required);
  const mandatoryCount = mandatoryItems.length;

  let completedCount = 0;
  let mandatoryCompletedCount = 0;
  let blockedCount = 0;
  let blockedMandatoryCount = 0;
  let naPendingCount = 0;
  let naAuthorizedCount = 0;
  const missingPreWorkGateIds: string[] = [];
  const missingEvidenceItemIds: string[] = [];

  for (const item of items) {
    const isCompleted = item.status === 'completed';
    const isNaApproved = item.status === 'not_applicable' && item.notApplicableReviewStatus === 'approved';
    const isNaPending =
      item.status === 'not_applicable' && item.notApplicableReviewStatus !== 'approved';
    const isBlocked = item.status === 'blocked';

    if (isCompleted || isNaApproved) {
      completedCount += 1;
    }
    if (isBlocked) {
      blockedCount += 1;
      if (item.required) blockedMandatoryCount += 1;
    }
    if (isNaPending) {
      naPendingCount += 1;
    }
    if (isNaApproved) {
      naAuthorizedCount += 1;
    }

    if (item.required) {
      if (isCompleted || isNaApproved) {
        mandatoryCompletedCount += 1;
      }
      if (
        item.phase === 'pre_work' &&
        item.startWorkGate === true &&
        !isCompleted &&
        !isNaApproved
      ) {
        missingPreWorkGateIds.push(item.itemId);
      }
      if (
        isCompleted &&
        item.evidenceRequirement !== 'none' &&
        !doesItemHaveRequiredEvidence(
          item,
          issue.beforePhotos ?? undefined,
          issue.afterPhotos ?? undefined
        )
      ) {
        missingEvidenceItemIds.push(item.itemId);
      }
    }
  }

  const pendingMandatoryCount = Math.max(0, mandatoryCount - mandatoryCompletedCount);
  const completionPercentage = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 100;
  const mandatoryCompletionPercentage =
    mandatoryCount > 0 ? Math.round((mandatoryCompletedCount / mandatoryCount) * 100) : 100;

  const canAssignFieldOfficer = approved;
  const canStartWork = approved && missingPreWorkGateIds.length === 0;
  const canUploadEvidence = approved;

  const allMandatorySatisfied =
    approved &&
    pendingMandatoryCount === 0 &&
    blockedMandatoryCount === 0 &&
    naPendingCount === 0 &&
    missingEvidenceItemIds.length === 0;

  const isNonFinalOutcome = Boolean(params.visitOutcome && INCOMPLETE_CHECKOUT_OUTCOMES.has(params.visitOutcome));
  const canCompleteWorkCheckout = isNonFinalOutcome ? true : allMandatorySatisfied;
  const canSubmitResolution = allMandatorySatisfied;

  const blockingReasons: string[] = [];
  const warnings: string[] = [];

  if (!approved) {
    blockingReasons.push('Work Checklist is still in draft. Unit Officer approval is required.');
  }
  if (missingPreWorkGateIds.length > 0) {
    blockingReasons.push(
      `${missingPreWorkGateIds.length} pre-work safety gate task(s) must be completed before starting work.`
    );
  }
  if (pendingMandatoryCount > 0) {
    blockingReasons.push(
      `${pendingMandatoryCount} mandatory checklist task(s) must be completed before finishing work.`
    );
  }
  if (blockedMandatoryCount > 0) {
    blockingReasons.push(
      `${blockedMandatoryCount} mandatory checklist task(s) are currently marked Blocked.`
    );
  }
  if (naPendingCount > 0) {
    blockingReasons.push(
      `${naPendingCount} Not Applicable request(s) require Unit Officer authorization.`
    );
  }
  if (missingEvidenceItemIds.length > 0) {
    blockingReasons.push(
      `${missingEvidenceItemIds.length} completed checklist task(s) still need linked photo or completion notes.`
    );
  }

  if (naPendingCount > 0) {
    warnings.push(`${naPendingCount} N/A request awaiting Unit Officer review.`);
  }
  if (blockedCount > 0 && blockedMandatoryCount === 0) {
    warnings.push(`${blockedCount} optional checklist task(s) marked Blocked.`);
  }

  const statusSummary = !approved
    ? 'Checklist Draft (UO Approval Needed)'
    : allMandatorySatisfied
    ? 'Checklist Complete'
    : `${mandatoryCompletedCount}/${mandatoryCount} Mandatory Tasks Complete`;

  return {
    applicable: true,
    policyEnforced: true,
    legacyBypass: false,
    hasChecklist: true,
    checklistId: checklist._id ? String(checklist._id) : null,
    checklistStatus: checklist.status,
    workCycle,
    approved,
    totalCount,
    mandatoryCount,
    completedCount,
    mandatoryCompletedCount,
    pendingMandatoryCount,
    blockedCount,
    blockedMandatoryCount,
    naPendingCount,
    naAuthorizedCount,
    completionPercentage,
    mandatoryCompletionPercentage,
    missingPreWorkGateIds,
    missingEvidenceItemIds,
    canAssignFieldOfficer,
    canStartWork,
    canUploadEvidence,
    canCompleteWorkCheckout,
    canSubmitResolution,
    blockingReasons,
    warnings,
    statusSummary,
  };
}
