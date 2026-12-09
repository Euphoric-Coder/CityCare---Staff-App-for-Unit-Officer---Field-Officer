import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { Id } from './_generated/dataModel';
import {
  CHECKLIST_CATEGORY_NAMES,
  ChecklistEvidenceRequirement,
  ChecklistPhase,
  ChecklistTemplateItemDef,
  WORK_CHECKLIST_POLICY,
  extractIssueSubCategory,
  getBuiltinBaselineTemplateItems,
  mergeSystemAndCityTemplateItems,
  normalizeCategoryKey,
  sanitizeItemText,
} from '../lib/checklistConfig';
import { resolveAuthenticatedUser } from './fieldVisits';
import { createAuditLog } from './mobileAuditLogger';

const templateItemArgValidator = v.object({
  itemKey: v.optional(v.string()),
  title: v.string(),
  description: v.optional(v.string()),
  phase: v.union(v.literal('pre_work'), v.literal('work_execution'), v.literal('post_work')),
  required: v.boolean(),
  protected: v.boolean(),
  startWorkGate: v.optional(v.boolean()),
  evidenceRequirement: v.union(
    v.literal('none'),
    v.literal('before_photo'),
    v.literal('after_photo'),
    v.literal('both'),
    v.literal('note')
  ),
  minPhotos: v.optional(v.number()),
  photoGuidance: v.optional(v.string()),
  order: v.optional(v.number()),
  source: v.optional(
    v.union(
      v.literal('system_template'),
      v.literal('city_template'),
      v.literal('ai_suggested'),
      v.literal('unit_officer_custom'),
      v.literal('rework')
    )
  ),
  rationale: v.optional(v.string()),
});

async function resolveAdminOrCityAdmin(ctx: any, userId: Id<'users'>) {
  const user = await resolveAuthenticatedUser(ctx, userId);

  if (user.role === 'admin') {
    return {
      user,
      role: 'admin' as const,
      city: null as string | null,
    };
  }

  if (user.role === 'city_admin') {
    const cityAdmin = await ctx.db
      .query('cityAdmins')
      .withIndex('by_user', (q: any) => q.eq('userId', user._id))
      .unique();
    if (!cityAdmin) {
      throw new ConvexError('City Admin profile not found.');
    }
    return {
      user,
      role: 'city_admin' as const,
      city: cityAdmin.city as string,
    };
  }

  throw new ConvexError('Unauthorized: System Admin or City Admin privileges required.');
}

function buildTemplateKey(scope: 'system' | 'city', category: string, subCategory?: string, city?: string) {
  const cat = normalizeCategoryKey(category);
  const subSlug = subCategory
    ? subCategory.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    : 'default';
  if (scope === 'city') {
    const citySlug = String(city ?? 'city')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return `city_${citySlug}_${cat}_${subSlug}`;
  }
  return `system_${cat}_${subSlug}`;
}

function normalizeAndValidateTemplateItems(
  rawItems: Array<{
    itemKey?: string;
    title: string;
    description?: string;
    phase: ChecklistPhase;
    required: boolean;
    protected: boolean;
    startWorkGate?: boolean;
    evidenceRequirement: ChecklistEvidenceRequirement;
    minPhotos?: number;
    photoGuidance?: string;
    order?: number;
    source?: 'system_template' | 'city_template' | 'ai_suggested' | 'unit_officer_custom' | 'rework';
    rationale?: string;
  }>,
  scope: 'system' | 'city'
): ChecklistTemplateItemDef[] {
  if (!Array.isArray(rawItems) || rawItems.length < WORK_CHECKLIST_POLICY.MIN_ITEMS_PER_CHECKLIST) {
    throw new ConvexError(
      `Template must include at least ${WORK_CHECKLIST_POLICY.MIN_ITEMS_PER_CHECKLIST} checklist items.`
    );
  }
  if (rawItems.length > WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST) {
    throw new ConvexError(
      `Template cannot exceed ${WORK_CHECKLIST_POLICY.MAX_ITEMS_PER_CHECKLIST} checklist items.`
    );
  }

  const seenKeys = new Set<string>();

  return rawItems.map((item, idx) => {
    const title = sanitizeItemText(item.title, WORK_CHECKLIST_POLICY.MAX_TITLE_LENGTH);
    if (title.length < WORK_CHECKLIST_POLICY.MIN_TITLE_LENGTH) {
      throw new ConvexError(
        `Checklist item ${idx + 1} title must be at least ${WORK_CHECKLIST_POLICY.MIN_TITLE_LENGTH} characters.`
      );
    }

    const baseKey = (item.itemKey || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_');
    let itemKey = baseKey || `tpl_item_${idx + 1}`;
    while (seenKeys.has(itemKey)) {
      itemKey = `${itemKey}_${idx + 1}`;
    }
    seenKeys.add(itemKey);

    return {
      itemKey,
      title,
      description: item.description
        ? sanitizeItemText(item.description, WORK_CHECKLIST_POLICY.MAX_DESCRIPTION_LENGTH)
        : undefined,
      phase: item.phase,
      required: scope === 'system' && item.protected ? true : Boolean(item.required),
      protected: scope === 'system' ? Boolean(item.protected) : false,
      startWorkGate: item.phase === 'pre_work' ? Boolean(item.startWorkGate) : false,
      evidenceRequirement:
        item.phase === 'pre_work' && item.startWorkGate && item.evidenceRequirement !== 'none'
          ? 'note'
          : item.evidenceRequirement,
      minPhotos:
        typeof item.minPhotos === 'number' && Number.isFinite(item.minPhotos)
          ? Math.max(1, Math.min(WORK_CHECKLIST_POLICY.DEFAULT_MAX_PHOTOS_PER_ITEM, Math.round(item.minPhotos)))
          : undefined,
      photoGuidance: item.photoGuidance
        ? sanitizeItemText(item.photoGuidance, 140)
        : undefined,
      order: idx + 1,
      source: scope === 'system' ? 'system_template' : 'city_template',
      rationale: item.rationale
        ? sanitizeItemText(item.rationale, WORK_CHECKLIST_POLICY.MAX_RATIONALE_LENGTH)
        : undefined,
    };
  });
}

export async function resolveEffectiveTemplateForIssue(
  ctx: any,
  params: {
    category?: string | null;
    subCategory?: string | null;
    priority?: string | null;
    city?: string | null;
  }
): Promise<{
  templateId: Id<'checklistTemplates'> | null;
  templateVersion: number;
  templateName: string;
  sourceScope: 'system' | 'city' | 'merged' | 'builtin';
  items: ChecklistTemplateItemDef[];
}> {
  const category = normalizeCategoryKey(params.category);
  const subCategory = String(params.subCategory ?? '').trim();
  const city = String(params.city ?? '').trim().toLowerCase();

  const categoryTemplates = await ctx.db
    .query('checklistTemplates')
    .withIndex('by_category', (q: any) => q.eq('category', category))
    .collect();

  const published = categoryTemplates.filter((t: any) => t.status === 'published');

  const pickBest = (list: any[]) => {
    if (list.length === 0) return null;
    const exactSub = subCategory
      ? list.find(
          (t: any) =>
            typeof t.subCategory === 'string' &&
            t.subCategory.trim().toLowerCase() === subCategory.toLowerCase()
        )
      : null;
    const catDefault = list.find((t: any) => !t.subCategory || !String(t.subCategory).trim());
    const chosen = exactSub ?? catDefault ?? list[0];
    return chosen;
  };

  const systemMatches = published
    .filter((t: any) => t.scope === 'system')
    .sort((a: any, b: any) => (b.version ?? 1) - (a.version ?? 1));
  const systemTpl = pickBest(systemMatches);

  const cityMatches = city
    ? published
        .filter(
          (t: any) =>
            t.scope === 'city' &&
            typeof t.city === 'string' &&
            t.city.trim().toLowerCase() === city
        )
        .sort((a: any, b: any) => (b.version ?? 1) - (a.version ?? 1))
    : [];
  const cityTpl = pickBest(cityMatches);

  const systemItems: ChecklistTemplateItemDef[] = systemTpl
    ? systemTpl.items.map((item: any, idx: number) => ({
        ...item,
        order: item.order ?? idx + 1,
        source: 'system_template',
      }))
    : getBuiltinBaselineTemplateItems(category, subCategory, params.priority);

  if (cityTpl) {
    const merged = mergeSystemAndCityTemplateItems({
      systemItems,
      cityItems: cityTpl.items.map((item: any, idx: number) => ({
        ...item,
        order: item.order ?? idx + 1,
        source: 'city_template',
      })),
    });

    return {
      templateId: cityTpl._id,
      templateVersion: cityTpl.version ?? 1,
      templateName: cityTpl.name,
      sourceScope: systemTpl ? 'merged' : 'city',
      items: merged,
    };
  }

  if (systemTpl) {
    return {
      templateId: systemTpl._id,
      templateVersion: systemTpl.version ?? 1,
      templateName: systemTpl.name,
      sourceScope: 'system',
      items: systemItems,
    };
  }

  return {
    templateId: null,
    templateVersion: 1,
    templateName: `${CHECKLIST_CATEGORY_NAMES[category] ?? 'Civic'} Standard Baseline`,
    sourceScope: 'builtin',
    items: systemItems,
  };
}

export const getChecklistTemplates = query({
  args: {
    userId: v.id('users'),
    category: v.optional(v.string()),
    scope: v.optional(v.union(v.literal('system'), v.literal('city'), v.literal('all'))),
    status: v.optional(v.union(v.literal('draft'), v.literal('published'), v.literal('archived'), v.literal('all'))),
    city: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await resolveAuthenticatedUser(ctx, args.userId);
    if (!['admin', 'city_admin', 'unit_officer'].includes(user.role)) {
      throw new ConvexError('Unauthorized to view checklist templates.');
    }

    let viewerCity: string | null = null;
    if (user.role === 'city_admin') {
      const ca = await ctx.db
        .query('cityAdmins')
        .withIndex('by_user', (q: any) => q.eq('userId', user._id))
        .unique();
      viewerCity = ca?.city ?? null;
    } else if (user.role === 'unit_officer') {
      const uo = await ctx.db
        .query('unitOfficers')
        .withIndex('by_user', (q: any) => q.eq('userId', user._id))
        .unique();
      viewerCity = uo?.city ?? null;
    }

    const allTemplates = args.category
      ? await ctx.db
          .query('checklistTemplates')
          .withIndex('by_category', (q: any) => q.eq('category', normalizeCategoryKey(args.category)))
          .collect()
      : await ctx.db.query('checklistTemplates').collect();

    const filtered = allTemplates
      .filter((t: any) => {
        if (args.scope && args.scope !== 'all' && t.scope !== args.scope) return false;
        if (args.status && args.status !== 'all' && t.status !== args.status) return false;
        if (user.role === 'city_admin' || user.role === 'unit_officer') {
          if (t.scope === 'city') {
            return (
              Boolean(viewerCity) &&
              String(t.city ?? '').trim().toLowerCase() === String(viewerCity).trim().toLowerCase()
            );
          }
          return true;
        }
        if (args.city && t.scope === 'city') {
          return String(t.city ?? '').trim().toLowerCase() === args.city.trim().toLowerCase();
        }
        return true;
      })
      .sort((a: any, b: any) => {
        if (a.category !== b.category) return a.category.localeCompare(b.category);
        if (a.scope !== b.scope) return a.scope === 'system' ? -1 : 1;
        return (b.version ?? 1) - (a.version ?? 1);
      });

    return {
      templates: filtered,
      viewerCity,
      viewerRole: user.role,
      builtinCategories: Object.keys(CHECKLIST_CATEGORY_NAMES).map((catKey) => ({
        category: catKey,
        label: CHECKLIST_CATEGORY_NAMES[catKey],
        defaultItemCount: getBuiltinBaselineTemplateItems(catKey).length,
      })),
    };
  },
});

export const getChecklistTemplateVersions = query({
  args: {
    userId: v.id('users'),
    templateKey: v.string(),
  },
  handler: async (ctx, args) => {
    const { role, city } = await resolveAdminOrCityAdmin(ctx, args.userId);
    const all = await ctx.db.query('checklistTemplates').collect();
    return all
      .filter((t: any) => {
        if (t.templateKey !== args.templateKey) return false;
        if (role === 'city_admin' && t.scope === 'city') {
          return String(t.city ?? '').trim().toLowerCase() === String(city ?? '').trim().toLowerCase();
        }
        return true;
      })
      .sort((a: any, b: any) => (b.version ?? 1) - (a.version ?? 1));
  },
});

export const getApplicableTemplatesForIssue = query({
  args: {
    userId: v.id('users'),
    issueId: v.id('issues'),
  },
  handler: async (ctx, args) => {
    const user = await resolveAuthenticatedUser(ctx, args.userId);
    if (!['unit_officer', 'admin', 'city_admin'].includes(user.role)) {
      throw new ConvexError('Unauthorized to view applicable templates.');
    }

    const issue = await ctx.db.get(args.issueId);
    if (!issue) {
      throw new ConvexError('Issue not found.');
    }

    const resolved = await resolveEffectiveTemplateForIssue(ctx, {
      category: issue.category,
      subCategory: extractIssueSubCategory(issue),
      priority: issue.priority,
      city: issue.city,
    });

    return resolved;
  },
});

export const seedDefaultSystemTemplates = mutation({
  args: {
    userId: v.id('users'),
  },
  handler: async (ctx, args) => {
    const { user, role } = await resolveAdminOrCityAdmin(ctx, args.userId);
    if (role !== 'admin') {
      throw new ConvexError('Only System Admins can seed baseline system checklist templates.');
    }

    const now = Date.now();
    const existing = await ctx.db
      .query('checklistTemplates')
      .withIndex('by_scope_status', (q: any) => q.eq('scope', 'system').eq('status', 'published'))
      .collect();
    const existingCats = new Set(existing.filter((t: any) => !t.subCategory).map((t: any) => t.category));

    let createdCount = 0;
    for (const category of Object.keys(CHECKLIST_CATEGORY_NAMES)) {
      if (existingCats.has(category)) continue;
      const items = getBuiltinBaselineTemplateItems(category);
      await ctx.db.insert('checklistTemplates', {
        templateKey: buildTemplateKey('system', category),
        name: `${CHECKLIST_CATEGORY_NAMES[category]} Standard Baseline`,
        description: `Default protected municipal baseline work checklist for ${category} issues.`,
        scope: 'system',
        category,
        version: 1,
        status: 'published',
        items,
        createdBy: user._id,
        createdByRole: 'admin',
        updatedBy: user._id,
        publishedBy: user._id,
        publishedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      createdCount += 1;
    }

    if (createdCount > 0) {
      await createAuditLog(ctx, {
        performedByUserId: user._id,
        performerRole: 'admin',
        action: 'checklist_system_templates_seeded',
        actionCategory: 'other',
        affectedEntityType: 'checklistTemplates',
        newValue: { createdCount },
        description: `Seeded ${createdCount} published system baseline checklist template(s).`,
        source: 'web',
      });
    }

    return { createdCount };
  },
});

export const createChecklistTemplate = mutation({
  args: {
    userId: v.id('users'),
    name: v.string(),
    description: v.optional(v.string()),
    scope: v.union(v.literal('system'), v.literal('city')),
    city: v.optional(v.string()),
    category: v.string(),
    subCategory: v.optional(v.string()),
    department: v.optional(v.string()),
    baseSystemTemplateId: v.optional(v.id('checklistTemplates')),
    items: v.array(templateItemArgValidator),
    publishImmediately: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { user, role, city: adminCity } = await resolveAdminOrCityAdmin(ctx, args.userId);

    if (args.scope === 'system' && role !== 'admin') {
      throw new ConvexError('Only System Admins can create system baseline checklist templates.');
    }

    const targetCity =
      args.scope === 'city'
        ? role === 'city_admin'
          ? adminCity
          : args.city?.trim() || null
        : undefined;

    if (args.scope === 'city' && !targetCity) {
      throw new ConvexError('City is required for a city-scoped checklist template.');
    }

    if (
      args.scope === 'city' &&
      role === 'city_admin' &&
      args.city &&
      adminCity &&
      args.city.trim().toLowerCase() !== adminCity.trim().toLowerCase()
    ) {
      throw new ConvexError('City Admin can only manage templates for their assigned city.');
    }

    const category = normalizeCategoryKey(args.category);
    const subCategory = args.subCategory?.trim() || undefined;
    const name = sanitizeItemText(args.name, 100);
    if (name.length < 3) {
      throw new ConvexError('Template name must be at least 3 characters.');
    }

    const cleanItems = normalizeAndValidateTemplateItems(args.items, args.scope);
    const templateKey = buildTemplateKey(args.scope, category, subCategory, targetCity ?? undefined);

    const existingSameKey = await ctx.db
      .query('checklistTemplates')
      .withIndex('by_category', (q: any) => q.eq('category', category))
      .collect();

    const maxVersion = existingSameKey
      .filter((t: any) => t.templateKey === templateKey)
      .reduce((max: number, t: any) => Math.max(max, t.version ?? 0), 0);

    const nextVersion = maxVersion + 1;
    const now = Date.now();
    const shouldPublish = Boolean(args.publishImmediately);

    if (shouldPublish) {
      for (const prev of existingSameKey) {
        if (prev.templateKey === templateKey && prev.status === 'published') {
          await ctx.db.patch(prev._id, {
            status: 'archived',
            archivedAt: now,
            updatedAt: now,
            updatedBy: user._id,
          });
        }
      }
    }

    const templateId = await ctx.db.insert('checklistTemplates', {
      templateKey,
      name,
      description: args.description ? sanitizeItemText(args.description, 260) : undefined,
      scope: args.scope,
      city: targetCity ?? undefined,
      category,
      subCategory,
      department: args.department?.trim() || category,
      version: nextVersion,
      status: shouldPublish ? 'published' : 'draft',
      baseSystemTemplateId: args.baseSystemTemplateId,
      items: cleanItems,
      createdBy: user._id,
      createdByRole: role,
      updatedBy: user._id,
      publishedBy: shouldPublish ? user._id : undefined,
      publishedAt: shouldPublish ? now : undefined,
      createdAt: now,
      updatedAt: now,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: role,
      action: shouldPublish ? 'checklist_template_created_and_published' : 'checklist_template_created',
      actionCategory: 'other',
      affectedEntityType: 'checklistTemplates',
      affectedEntityId: templateId,
      city: targetCity ?? undefined,
      newValue: {
        templateKey,
        version: nextVersion,
        scope: args.scope,
        status: shouldPublish ? 'published' : 'draft',
        itemCount: cleanItems.length,
      },
      description: `${role === 'admin' ? 'System Admin' : 'City Admin'} created ${args.scope} template "${name}" (v${nextVersion}).`,
      source: 'web',
    });

    return await ctx.db.get(templateId);
  },
});

export const updateChecklistTemplateDraft = mutation({
  args: {
    userId: v.id('users'),
    templateId: v.id('checklistTemplates'),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    subCategory: v.optional(v.string()),
    items: v.optional(v.array(templateItemArgValidator)),
  },
  handler: async (ctx, args) => {
    const { user, role, city } = await resolveAdminOrCityAdmin(ctx, args.userId);
    const tpl = await ctx.db.get(args.templateId);
    if (!tpl) {
      throw new ConvexError('Checklist template not found.');
    }

    if (tpl.status !== 'draft') {
      throw new ConvexError(
        'Published or archived templates are immutable. Create a new version to make changes.'
      );
    }

    if (tpl.scope === 'system' && role !== 'admin') {
      throw new ConvexError('Only System Admins can edit system checklist templates.');
    }
    if (
      tpl.scope === 'city' &&
      role === 'city_admin' &&
      String(tpl.city ?? '').trim().toLowerCase() !== String(city ?? '').trim().toLowerCase()
    ) {
      throw new ConvexError('Unauthorized: cannot edit templates from another city.');
    }

    const patch: Record<string, any> = {
      updatedBy: user._id,
      updatedAt: Date.now(),
    };

    if (args.name !== undefined) {
      const name = sanitizeItemText(args.name, 100);
      if (name.length < 3) {
        throw new ConvexError('Template name must be at least 3 characters.');
      }
      patch.name = name;
    }
    if (args.description !== undefined) {
      patch.description = args.description ? sanitizeItemText(args.description, 260) : undefined;
    }
    if (args.subCategory !== undefined) {
      patch.subCategory = args.subCategory.trim() || undefined;
    }
    if (args.items !== undefined) {
      patch.items = normalizeAndValidateTemplateItems(args.items, tpl.scope);
    }

    await ctx.db.patch(tpl._id, patch);

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: role,
      action: 'checklist_template_draft_updated',
      actionCategory: 'other',
      affectedEntityType: 'checklistTemplates',
      affectedEntityId: tpl._id,
      city: tpl.city ?? undefined,
      newValue: { templateKey: tpl.templateKey, version: tpl.version },
      description: `Updated draft checklist template "${patch.name ?? tpl.name}" (v${tpl.version}).`,
      source: 'web',
    });

    return await ctx.db.get(tpl._id);
  },
});

export const createChecklistTemplateVersion = mutation({
  args: {
    userId: v.id('users'),
    sourceTemplateId: v.id('checklistTemplates'),
  },
  handler: async (ctx, args) => {
    const { user, role, city } = await resolveAdminOrCityAdmin(ctx, args.userId);
    const source = await ctx.db.get(args.sourceTemplateId);
    if (!source) {
      throw new ConvexError('Source template not found.');
    }
    if (source.scope === 'system' && role !== 'admin') {
      throw new ConvexError('Only System Admins can version system templates.');
    }
    if (
      source.scope === 'city' &&
      role === 'city_admin' &&
      String(source.city ?? '').trim().toLowerCase() !== String(city ?? '').trim().toLowerCase()
    ) {
      throw new ConvexError('Unauthorized: cannot version templates for another city.');
    }

    const sameCategory = await ctx.db
      .query('checklistTemplates')
      .withIndex('by_category', (q: any) => q.eq('category', source.category))
      .collect();
    const maxVersion = sameCategory
      .filter((t: any) => t.templateKey === source.templateKey)
      .reduce((max: number, t: any) => Math.max(max, t.version ?? 0), 0);

    const now = Date.now();
    const nextId = await ctx.db.insert('checklistTemplates', {
      templateKey: source.templateKey,
      name: source.name,
      description: source.description,
      scope: source.scope,
      city: source.city,
      category: source.category,
      subCategory: source.subCategory,
      department: source.department,
      version: maxVersion + 1,
      status: 'draft',
      parentTemplateId: source._id,
      baseSystemTemplateId: source.baseSystemTemplateId,
      items: source.items,
      createdBy: user._id,
      createdByRole: role,
      updatedBy: user._id,
      createdAt: now,
      updatedAt: now,
    });

    return await ctx.db.get(nextId);
  },
});

export const publishChecklistTemplate = mutation({
  args: {
    userId: v.id('users'),
    templateId: v.id('checklistTemplates'),
  },
  handler: async (ctx, args) => {
    const { user, role, city } = await resolveAdminOrCityAdmin(ctx, args.userId);
    const tpl = await ctx.db.get(args.templateId);
    if (!tpl) {
      throw new ConvexError('Template not found.');
    }
    if (tpl.scope === 'system' && role !== 'admin') {
      throw new ConvexError('Only System Admins can publish system templates.');
    }
    if (
      tpl.scope === 'city' &&
      role === 'city_admin' &&
      String(tpl.city ?? '').trim().toLowerCase() !== String(city ?? '').trim().toLowerCase()
    ) {
      throw new ConvexError('Unauthorized: cannot publish templates for another city.');
    }
    if (tpl.status === 'published') {
      return tpl;
    }

    const now = Date.now();
    const sameCategory = await ctx.db
      .query('checklistTemplates')
      .withIndex('by_category', (q: any) => q.eq('category', tpl.category))
      .collect();

    for (const prev of sameCategory) {
      if (prev._id !== tpl._id && prev.templateKey === tpl.templateKey && prev.status === 'published') {
        await ctx.db.patch(prev._id, {
          status: 'archived',
          archivedAt: now,
          updatedBy: user._id,
          updatedAt: now,
        });
      }
    }

    await ctx.db.patch(tpl._id, {
      status: 'published',
      publishedBy: user._id,
      publishedAt: now,
      updatedBy: user._id,
      updatedAt: now,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: role,
      action: 'checklist_template_published',
      actionCategory: 'other',
      affectedEntityType: 'checklistTemplates',
      affectedEntityId: tpl._id,
      city: tpl.city ?? undefined,
      newValue: { templateKey: tpl.templateKey, version: tpl.version, status: 'published' },
      description: `Published checklist template "${tpl.name}" (v${tpl.version}).`,
      source: 'web',
    });

    return await ctx.db.get(tpl._id);
  },
});

export const archiveChecklistTemplate = mutation({
  args: {
    userId: v.id('users'),
    templateId: v.id('checklistTemplates'),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user, role, city } = await resolveAdminOrCityAdmin(ctx, args.userId);
    const tpl = await ctx.db.get(args.templateId);
    if (!tpl) {
      throw new ConvexError('Template not found.');
    }
    if (tpl.scope === 'system' && role !== 'admin') {
      throw new ConvexError('Only System Admins can archive system templates.');
    }
    if (
      tpl.scope === 'city' &&
      role === 'city_admin' &&
      String(tpl.city ?? '').trim().toLowerCase() !== String(city ?? '').trim().toLowerCase()
    ) {
      throw new ConvexError('Unauthorized: cannot archive templates for another city.');
    }

    const now = Date.now();
    await ctx.db.patch(tpl._id, {
      status: 'archived',
      archivedAt: now,
      updatedBy: user._id,
      updatedAt: now,
    });

    await createAuditLog(ctx, {
      performedByUserId: user._id,
      performerRole: role,
      action: 'checklist_template_archived',
      actionCategory: 'other',
      affectedEntityType: 'checklistTemplates',
      affectedEntityId: tpl._id,
      city: tpl.city ?? undefined,
      reason: args.reason?.trim() || undefined,
      description: `Archived checklist template "${tpl.name}" (v${tpl.version}).`,
      source: 'web',
    });

    return await ctx.db.get(tpl._id);
  },
});

export const getTemplateAnalyticsSummary = query({
  args: {
    userId: v.id('users'),
    city: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { role, city: adminCity } = await resolveAdminOrCityAdmin(ctx, args.userId);
    const scopedCity = role === 'city_admin' ? adminCity : args.city?.trim() || null;

    const templates = await ctx.db.query('checklistTemplates').collect();
    const checklists = await ctx.db.query('issueChecklists').collect();

    const usageByTemplateId = new Map<string, number>();
    for (const c of checklists) {
      if (c.templateId) {
        const key = String(c.templateId);
        usageByTemplateId.set(key, (usageByTemplateId.get(key) ?? 0) + 1);
      }
    }

    const scopedTemplates = templates.filter((t: any) => {
      if (!scopedCity) return true;
      if (t.scope === 'system') return true;
      return String(t.city ?? '').trim().toLowerCase() === scopedCity.trim().toLowerCase();
    });

    return {
      totalTemplates: scopedTemplates.length,
      publishedCount: scopedTemplates.filter((t: any) => t.status === 'published').length,
      draftCount: scopedTemplates.filter((t: any) => t.status === 'draft').length,
      archivedCount: scopedTemplates.filter((t: any) => t.status === 'archived').length,
      systemTemplatesCount: scopedTemplates.filter((t: any) => t.scope === 'system').length,
      cityTemplatesCount: scopedTemplates.filter((t: any) => t.scope === 'city').length,
      templateUsage: scopedTemplates.map((t: any) => ({
        templateId: String(t._id),
        name: t.name,
        scope: t.scope,
        city: t.city ?? null,
        category: t.category,
        version: t.version,
        status: t.status,
        usageCount: usageByTemplateId.get(String(t._id)) ?? 0,
      })),
    };
  },
});
