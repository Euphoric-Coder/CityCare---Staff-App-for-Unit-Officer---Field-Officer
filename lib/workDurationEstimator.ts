import {
  CATEGORY_DURATION_DEFAULTS,
  normalizeCategoryBaselineKey,
  normalizeIssuePriorityKey,
  normalizeIssueStatusKey,
  PRIORITY_DURATION_MULTIPLIERS,
} from './taskPriorityConfig';

export type DurationConfidence = 'historical' | 'template_adjusted' | 'category_default';

export interface WorkDurationInput {
  category?: string | null;
  priority?: string | null;
  status?: string | null;
  checklistTotalCount?: number | null;
  checklistCompletedCount?: number | null;
  hasActiveVisit?: boolean;
  priorWorkVisitsCount?: number | null;
  comparableHistoricalWorkDurationsMinutes?: number[] | null;
  manualEstimatedWorkMinutes?: number | null;
  unitOfficerEstimatedMinutes?: number | null;
}

export interface EstimatedWorkDurationResult {
  estimatedInspectionMinutes: number;
  estimatedRepairMinutes: number;
  estimatedWorkMinutes: number;
  confidence: DurationConfidence;
  basisLabel: string;
}

const MIN_REPAIR_MINUTES = 15;
const MAX_REPAIR_MINUTES = 240;
const MIN_INSPECTION_MINUTES = 8;
const MAX_INSPECTION_MINUTES = 60;

function computeMedian(values: number[]): number | null {
  const valid = values
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 5 && v <= 480)
    .sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 1) return Math.round(valid[mid]);
  return Math.round((valid[mid - 1] + valid[mid]) / 2);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

/**
 * Estimates approximate on-site inspection and repair durations separately from
 * travel time. Uses historical completed work-purpose visit durations only when
 * sufficient comparable samples exist (>= 2), adjusted by checklist complexity and
 * current work progress. Never alters official SLA deadlines.
 */
export function estimateIssueWorkDuration(input: WorkDurationInput): EstimatedWorkDurationResult {
  const categoryKey = normalizeCategoryBaselineKey(input.category);
  const baseline = CATEGORY_DURATION_DEFAULTS[categoryKey] ?? CATEGORY_DURATION_DEFAULTS.other;
  const priorityKey = normalizeIssuePriorityKey(input.priority);
  const priorityMult = PRIORITY_DURATION_MULTIPLIERS[priorityKey] ?? 1.0;
  const statusKey = normalizeIssueStatusKey(input.status);

  // Respect explicit authorized Unit Officer or officer manual adjustment
  const overrideMinutes =
    typeof input.manualEstimatedWorkMinutes === 'number' &&
    Number.isFinite(input.manualEstimatedWorkMinutes) &&
    input.manualEstimatedWorkMinutes >= 10
      ? clamp(input.manualEstimatedWorkMinutes, 10, MAX_REPAIR_MINUTES + MAX_INSPECTION_MINUTES)
      : typeof input.unitOfficerEstimatedMinutes === 'number' &&
          Number.isFinite(input.unitOfficerEstimatedMinutes) &&
          input.unitOfficerEstimatedMinutes >= 10
        ? clamp(
            input.unitOfficerEstimatedMinutes,
            10,
            MAX_REPAIR_MINUTES + MAX_INSPECTION_MINUTES
          )
        : null;

  if (overrideMinutes !== null) {
    const inspection = clamp(baseline.inspectionMinutes, MIN_INSPECTION_MINUTES, Math.round(overrideMinutes * 0.35));
    const repair = Math.max(5, overrideMinutes - inspection);
    return {
      estimatedInspectionMinutes: inspection,
      estimatedRepairMinutes: repair,
      estimatedWorkMinutes: inspection + repair,
      confidence: 'template_adjusted',
      basisLabel:
        typeof input.unitOfficerEstimatedMinutes === 'number'
          ? 'Unit Officer custom estimate (approx.)'
          : 'Officer adjusted work estimate (approx.)',
    };
  }

  const samples = Array.isArray(input.comparableHistoricalWorkDurationsMinutes)
    ? input.comparableHistoricalWorkDurationsMinutes
    : [];
  const historicalMedian = samples.length >= 2 ? computeMedian(samples) : null;

  let inspectionMinutes = clamp(
    baseline.inspectionMinutes * (priorityKey === 'critical' ? 1.15 : 1),
    MIN_INSPECTION_MINUTES,
    MAX_INSPECTION_MINUTES
  );

  let baseRepair = baseline.repairMinutes * priorityMult;
  let confidence: DurationConfidence = 'category_default';
  let basisParts: string[] = [`${baseline.label} baseline`];

  if (historicalMedian !== null) {
    // Historical work-purpose visits include repair execution; blend cautiously with baseline
    const blendedRepair = historicalMedian * 0.65 + baseRepair * 0.35;
    baseRepair = blendedRepair;
    confidence = 'historical';
    basisParts = [`${samples.length} comparable ${baseline.label.toLowerCase()} work visits`];
  }

  const totalChecklist =
    typeof input.checklistTotalCount === 'number' && input.checklistTotalCount > 0
      ? Math.floor(input.checklistTotalCount)
      : 0;
  const completedChecklist =
    typeof input.checklistCompletedCount === 'number' && input.checklistCompletedCount > 0
      ? Math.min(totalChecklist, Math.floor(input.checklistCompletedCount))
      : 0;

  if (totalChecklist > 0) {
    // Slightly scale complexity around a typical 5-task checklist
    const complexityFactor = Math.max(0.8, Math.min(1.4, 0.8 + totalChecklist * 0.05));
    const remainingRatio =
      statusKey === 'rework_required' || statusKey === 'rework_requested'
        ? Math.max(0.5, (totalChecklist - completedChecklist) / totalChecklist)
        : Math.max(0.3, (totalChecklist - completedChecklist) / totalChecklist);
    baseRepair = baseRepair * complexityFactor * remainingRatio;
    if (confidence === 'category_default') {
      confidence = 'template_adjusted';
    }
    basisParts.push(`${totalChecklist - completedChecklist}/${totalChecklist} checklist remaining`);
  }

  // If officer already started work or recorded prior work visits in current cycle, trim inspection overhead
  const priorWorkCount =
    typeof input.priorWorkVisitsCount === 'number' && input.priorWorkVisitsCount > 0
      ? input.priorWorkVisitsCount
      : 0;

  if (statusKey === 'in_progress' || priorWorkCount > 0 || input.hasActiveVisit) {
    inspectionMinutes = Math.max(5, Math.round(inspectionMinutes * 0.45));
    if (totalChecklist === 0 && (statusKey === 'in_progress' || priorWorkCount > 0)) {
      baseRepair = baseRepair * 0.72;
    }
    basisParts.push('in-progress credit');
  } else if (statusKey === 'rework_required' || statusKey === 'rework_requested') {
    inspectionMinutes = clamp(Math.round(inspectionMinutes * 0.8), 8, 25);
    basisParts.push('rework scope');
  }

  const estimatedRepairMinutes = clamp(baseRepair, MIN_REPAIR_MINUTES, MAX_REPAIR_MINUTES);
  const estimatedWorkMinutes = inspectionMinutes + estimatedRepairMinutes;

  return {
    estimatedInspectionMinutes: inspectionMinutes,
    estimatedRepairMinutes,
    estimatedWorkMinutes,
    confidence,
    basisLabel: `Approx. (${basisParts.join(' · ')})`,
  };
}
