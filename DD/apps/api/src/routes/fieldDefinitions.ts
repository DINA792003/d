import { Router, Response } from 'express';
import { prisma } from '@dct-crm/db';
import { authenticate, AuthRequest } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { getAllFieldDefinitions, getUserFieldPermissions, invalidateCache } from '../services/metadata';
import { denyUnlessUserObjectAdmin, isUserObjectName } from '../services/userObjectAccess';
import { addFieldToAllLayouts } from '../services/layoutAccess';
import { isHiddenUserField } from '../services/userObject';
import { isSiteVisitImportField, withSiteVisitImportFields } from '../services/siteVisitImportFields';
import { withCallDetailImportFields } from '../services/callDetailImportFields';
import { canConfigureNativeField, canConfigureNativePicklist, isSiteVisitStatusPicklist, SITE_VISIT_STATUS_VALUES, siteVisitFieldSource, siteVisitSourceSupportsFieldType } from '@dct-crm/shared';

const router = Router();
router.use(authenticate);
router.put('/visibility/all', requirePermission('PROFILE_PERMISSION_MANAGE'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await prisma.$transaction(async (transaction) => {
      const hiddenFields = await transaction.fieldDefinition.findMany({
        where: { tenantId: req.tenantId!, visible: false },
        select: { id: true },
      });
      if (hiddenFields.length === 0) return { updatedCount: 0 };

      const update = await transaction.fieldDefinition.updateMany({
        where: { tenantId: req.tenantId!, visible: false },
        data: { visible: true, updatedBy: req.user!.id },
      });
      if (update.count !== hiddenFields.length) {
        throw new Error('Field visibility changed during the bulk update; no changes were saved.');
      }

      await transaction.auditLog.createMany({
        data: hiddenFields.map((field) => ({
          tenantId: req.tenantId!,
          userId: req.user!.id,
          action: 'FIELD_UPDATED',
          objectType: 'FieldDefinition',
          objectId: field.id,
          oldValues: { visible: false },
          newValues: { visible: true },
        })),
      });

      return { updatedCount: update.count };
    });

    invalidateCache(req.tenantId!);
    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Enable field visibility error:', error);
    res.status(500).json({ success: false, error: 'Unable to enable field visibility. Please try again.' });
  }
});
router.use('/:objectName', (req: AuthRequest, res: Response, next) => {
  if (denyUnlessUserObjectAdmin(req, res)) return;
  next();
});

const VALID_FIELD_TYPES = [
  'text', 'longText', 'richText', 'number', 'integer', 'decimal',
  'currency', 'percentage', 'date', 'dateTime', 'time',
  'boolean', 'email', 'phone', 'url',
  'picklist', 'multiPicklist', 'lookup', 'relationship',
];

const RESERVED_NAMES = [
  'id', 'record_number', 'created_by', 'created_at', 'updated_at',
  'is_active', 'owner', 'tenant', 'object',
];

function validateFieldName(name: string): { valid: boolean; error?: string } {
  if (!name) return { valid: false, error: 'Field name is required' };
  if (RESERVED_NAMES.includes(name.toLowerCase())) {
    return { valid: false, error: `"${name}" is a reserved system field name` };
  }
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
    return { valid: false, error: 'Field name must start with a letter and contain only letters, numbers, and underscores' };
  }
  if (name.length > 60) {
    return { valid: false, error: 'Field name must be 60 characters or less' };
  }
  return { valid: true };
}

function generateApiName(label: string): string {
  return label
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .map((word, i) => i === 0 ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join('');
}

function validSiteVisitMapping(objectName: string, fieldType: string, rules: unknown): boolean {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return true;
  const source = (rules as Record<string, unknown>).siteVisitSource;
  if (source === undefined || source === null || source === '') return true;
  return objectName.toLowerCase() === 'sitevisit'
    && Boolean(siteVisitFieldSource(rules) && typeof source === 'string' && siteVisitSourceSupportsFieldType(source, fieldType));
}

class SiteVisitStatusChoicesConflict extends Error {}

function parseStatusChoices(input: unknown, expected: boolean): { value: string; label: string; displayOrder?: number }[] | null {
  if (!Array.isArray(input) || input.length !== SITE_VISIT_STATUS_VALUES.length) return null;
  const choices: { value: string; label: string; displayOrder?: number }[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const option = item as Record<string, unknown>;
    if (Object.keys(option).some((key) => !['value', 'label', ...(expected ? ['displayOrder'] : [])].includes(key))
      || typeof option.value !== 'string' || !(SITE_VISIT_STATUS_VALUES as readonly string[]).includes(option.value)
      || typeof option.label !== 'string' || !option.label.trim() || option.label.trim().length > 255
      || (expected && !Number.isInteger(option.displayOrder))) return null;
    choices.push({ value: option.value, label: expected ? option.label : option.label.trim(),
      ...(expected ? { displayOrder: option.displayOrder as number } : {}) });
  }
  if (new Set(choices.map((option) => option.value)).size !== SITE_VISIT_STATUS_VALUES.length
    || (!expected && new Set(choices.map((option) => option.label.toLocaleLowerCase())).size !== choices.length)) return null;
  return choices;
}

router.get('/:objectName', async (req: AuthRequest, res: Response) => {
  try {
    const object = await prisma.objectDefinition.findFirst({
      where: { tenantId: req.tenantId!, name: { equals: req.params.objectName, mode: 'insensitive' } },
    });
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }

    const { includeSystem, includeInactive, importFields } = req.query;
    const allFields = await getAllFieldDefinitions(req.tenantId!, object.id, object.name);
    let fields: any[] = importFields === 'true' && object.name.toLowerCase() === 'sitevisit'
      ? withSiteVisitImportFields(allFields, object.id).map((field) => ({ ...field, siteVisitImportable: isSiteVisitImportField(field) }))
      : importFields === 'true' && object.name.toLowerCase() === 'calldetail'
        ? withCallDetailImportFields(allFields, object.id) : allFields;
    if (importFields === 'true') fields = fields.filter((field: any) => field.visible !== false);
    if (includeSystem !== 'true') fields = fields.filter((field: any) => !field.isSystemField);
    if (includeInactive !== 'true') fields = fields.filter((field: any) => field.isActive);
    if (includeInactive === 'true') {
      const storedFields = fields.filter((field) => !field.id.startsWith('standard-'));
      const picklistValues = await prisma.picklistValue.findMany({
        where: { fieldId: { in: storedFields.map((field) => field.id) } },
        orderBy: { displayOrder: 'asc' },
      });
      const valuesByFieldId = new Map<string, typeof picklistValues>();
      for (const value of picklistValues) {
        const values = valuesByFieldId.get(value.fieldId) || [];
        values.push(value);
        valuesByFieldId.set(value.fieldId, values);
      }
      fields = fields.map((field) => (
        field.fieldType === 'picklist' || field.fieldType === 'multiPicklist'
          ? { ...field, picklistValues: valuesByFieldId.get(field.id) || field.picklistValues }
          : field
      ));
    }

    const fieldPermissions = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);
    const permissionByName = new Map(fieldPermissions.map((permission) => [permission.fieldName, permission]));
    fields = fields.flatMap((field) => {
      const permission = permissionByName.get(field.name);
      if (permission && !permission.canRead) return [];
      return [{ ...field, editable: field.editable && permission?.canEdit !== false }];
    });

    res.json({ success: true, data: fields });
  } catch (error) {
    console.error('Get fields error:', error);
    res.status(500).json({ success: false, error: 'Unable to load fields. Please try again.' });
  }
});

router.post('/:objectName', requirePermission('PROFILE_PERMISSION_MANAGE'), async (req: AuthRequest, res: Response) => {
  try {
    const object = await prisma.objectDefinition.findFirst({
      where: { tenantId: req.tenantId!, name: { equals: req.params.objectName, mode: 'insensitive' } },
    });
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }

    const {
      name, label, fieldType, description, helpText,
      required, unique, defaultValue,
      searchable, sortable, filterable,
      visible, editable,
      lookupObject, lookupField,
      validationRules, displayOrder,
      minLength, maxLength, minValue, maxValue, precision, scale,
      picklistValues,
    } = req.body;

    if (!label || !fieldType) {
      return res.status(400).json({ success: false, error: 'Label and field type are required' });
    }

    const fieldName = name || generateApiName(label);
    const nameCheck = validateFieldName(fieldName);
    if (!nameCheck.valid) {
      return res.status(400).json({ success: false, error: nameCheck.error });
    }
    if (isUserObjectName(object.name) && isHiddenUserField(fieldName)) {
      return res.status(400).json({ success: false, error: 'This field cannot be added to the User object.' });
    }

    if (!VALID_FIELD_TYPES.includes(fieldType)) {
      return res.status(400).json({ success: false, error: `Invalid field type. Supported types: ${VALID_FIELD_TYPES.join(', ')}` });
    }
    if (!validSiteVisitMapping(object.name, fieldType, validationRules)) {
      return res.status(400).json({ success: false, error: 'Invalid Site Visit field source or incompatible field type' });
    }

    if ((fieldType === 'lookup' || fieldType === 'relationship') && !lookupObject) {
      return res.status(400).json({ success: false, error: 'Related object is required for lookup/relationship fields' });
    }

    const existingField = await prisma.fieldDefinition.findFirst({
      where: { tenantId: req.tenantId!, objectId: object.id, name: fieldName },
    });
    if (existingField) {
      return res.status(409).json({ success: false, error: `A field named "${fieldName}" already exists on this object` });
    }

    const maxOrder = await prisma.fieldDefinition.aggregate({
      where: { tenantId: req.tenantId!, objectId: object.id },
      _max: { displayOrder: true },
    });

    const field = await prisma.fieldDefinition.create({
      data: {
        tenantId: req.tenantId!,
        objectId: object.id,
        name: fieldName,
        label,
        fieldType,
        description: description || null,
        helpText: helpText || null,
        required: required || false,
        unique: unique || false,
        defaultValue: defaultValue || null,
        searchable: searchable || false,
        sortable: sortable || false,
        filterable: filterable || false,
        visible: visible !== false,
        editable: editable !== false,
        isActive: true,
        isSystemField: false,
        isCustomField: true,
        displayOrder: displayOrder ?? (maxOrder._max.displayOrder ?? 0) + 1,
        minLength: minLength ?? null,
        maxLength: maxLength ?? null,
        minValue: minValue ?? null,
        maxValue: maxValue ?? null,
        precision: precision ?? null,
        scale: scale ?? null,
        lookupObject: lookupObject || null,
        lookupField: lookupField || null,
        validationRules: validationRules || null,
        createdBy: req.user!.id,
      },
      include: {
        picklistValues: true,
      },
    });

    if ((fieldType === 'picklist' || fieldType === 'multiPicklist') && picklistValues && Array.isArray(picklistValues)) {
      for (let i = 0; i < picklistValues.length; i++) {
        const pv = picklistValues[i];
        const pvValue = pv.value || pv.label.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
        await prisma.picklistValue.create({
          data: {
            tenantId: req.tenantId!,
            fieldId: field.id,
            label: pv.label,
            value: pvValue,
            isActive: pv.isActive !== false,
            isDefault: pv.isDefault || false,
            displayOrder: pv.displayOrder ?? i,
          },
        });
      }
    }

    if (field.visible && field.isActive) {
      await addFieldToAllLayouts(
        req.tenantId!,
        req.user!.id,
        object.id,
        object.name,
        {
          name: field.name,
          label: field.label,
          required: field.required,
          isSystemField: field.isSystemField,
          editable: field.editable,
        },
      );
    }

    await prisma.auditLog.create({
      data: {
        tenantId: req.tenantId!,
        userId: req.user!.id,
        action: 'FIELD_CREATED',
        objectType: 'FieldDefinition',
        objectId: field.id,
        newValues: { name: fieldName, label, fieldType, objectName: object.name },
      },
    });

    invalidateCache(req.tenantId!, object.name);
    res.status(201).json({ success: true, data: field });
  } catch (error: any) {
    console.error('Create field error:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to create field' });
  }
});

router.get('/:objectName/:fieldId', async (req: AuthRequest, res: Response) => {
  try {
    const object = await prisma.objectDefinition.findFirst({
      where: { tenantId: req.tenantId!, name: { equals: req.params.objectName, mode: 'insensitive' } },
    });
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }

    const field = await prisma.fieldDefinition.findFirst({
      where: { id: req.params.fieldId, tenantId: req.tenantId!, objectId: object.id },
      include: {
        picklistValues: { orderBy: { displayOrder: 'asc' } },
      },
    });
    if (!field) {
      return res.status(404).json({ success: false, error: 'Field not found' });
    }

    res.json({ success: true, data: field });
  } catch (error) {
    console.error('Get field error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch field' });
  }
});

router.put('/:objectName/:fieldId', requirePermission('PROFILE_PERMISSION_MANAGE'), async (req: AuthRequest, res: Response) => {
  try {
    const object = await prisma.objectDefinition.findFirst({
      where: { tenantId: req.tenantId!, name: { equals: req.params.objectName, mode: 'insensitive' } },
    });
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }

    const existingField = await prisma.fieldDefinition.findFirst({
      where: { id: req.params.fieldId, tenantId: req.tenantId!, objectId: object.id },
    });
    if (!existingField) {
      return res.status(404).json({ success: false, error: 'Field not found' });
    }

    if (object.objectType === 'standard' && isSiteVisitStatusPicklist(object.name, existingField)) {
      if (Object.keys(req.body).some((key) => !['picklistValues', 'expectedPicklistValues', 'settings', 'expectedSettings'].includes(key))) {
        return res.status(400).json({ success: false, error: 'Unsupported Site Visit status settings.' });
      }
      const choices = parseStatusChoices(req.body.picklistValues, false);
      const expected = parseStatusChoices(req.body.expectedPicklistValues, true);
      if (!choices || !expected) {
        return res.status(400).json({ success: false, error: 'Provide unique labels for all five existing status values.' });
      }
      const settings = req.body.settings;
      const expectedSettings = req.body.expectedSettings;
      const validSettings = (value: unknown) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
        const record = value as Record<string, unknown>;
        return (Object.keys(record).length === 3 || Object.keys(record).length === 4)
          && Object.keys(record).every((key) => ['label', 'description', 'helpText', 'visible'].includes(key))
          && typeof record.label === 'string' && Boolean(record.label.trim()) && record.label.length <= 255
          && (record.description === null || typeof record.description === 'string')
          && (record.helpText === null || typeof record.helpText === 'string')
          && (record.visible === undefined || typeof record.visible === 'boolean');
      };
      if ((settings !== undefined || expectedSettings !== undefined)
        && (!validSettings(settings) || !validSettings(expectedSettings)
          || ('visible' in settings) !== ('visible' in expectedSettings))) {
        return res.status(400).json({ success: false, error: 'Enter valid status field settings.' });
      }
      try {
        await prisma.$transaction(async (transaction) => {
          const current = await transaction.picklistValue.findMany({
            where: { tenantId: req.tenantId!, fieldId: existingField.id },
            orderBy: { displayOrder: 'asc' },
          });
          if (current.length !== SITE_VISIT_STATUS_VALUES.length || current.some((option) => {
            const original = expected.find((entry) => entry.value === option.value);
            return !original || !option.isActive || original.label !== option.label || original.displayOrder !== option.displayOrder;
          })) throw new SiteVisitStatusChoicesConflict();
          for (const [displayOrder, option] of choices.entries()) {
            const previous = current.find((entry) => entry.value === option.value);
            if (!previous) throw new SiteVisitStatusChoicesConflict();
            const updated = await transaction.picklistValue.updateMany({
              where: { id: previous.id, tenantId: req.tenantId!, fieldId: existingField.id,
                label: previous.label, displayOrder: previous.displayOrder, isActive: true, isDefault: previous.isDefault },
              data: { label: option.label, displayOrder },
            });
            if (updated.count !== 1) throw new SiteVisitStatusChoicesConflict();
          }
          if (settings !== undefined) {
            const updated = await transaction.fieldDefinition.updateMany({
              where: { id: existingField.id, tenantId: req.tenantId!, objectId: object.id, ...expectedSettings },
              data: { label: settings.label.trim(), description: settings.description, helpText: settings.helpText,
                ...(settings.visible !== undefined ? { visible: settings.visible } : {}), updatedBy: req.user!.id },
            });
            if (updated.count !== 1) throw new SiteVisitStatusChoicesConflict();
          } else {
            await transaction.fieldDefinition.update({ where: { id: existingField.id }, data: { updatedBy: req.user!.id } });
          }
          await transaction.auditLog.create({ data: {
            tenantId: req.tenantId!, userId: req.user!.id, action: 'FIELD_UPDATED',
            objectType: 'FieldDefinition', objectId: existingField.id,
            oldValues: { picklistValues: current.map(({ value, label, displayOrder }) => ({ value, label, displayOrder })), ...(settings !== undefined ? { settings: expectedSettings } : {}) },
            newValues: { picklistValues: choices.map(({ value, label }, displayOrder) => ({ value, label, displayOrder })), ...(settings !== undefined ? { settings: { ...settings, label: settings.label.trim() } } : {}) },
          } });
        });
      } catch (error) {
        if (error instanceof SiteVisitStatusChoicesConflict) {
          return res.status(409).json({ success: false, error: 'Status settings or choices changed. Reload the page and try again.' });
        }
        throw error;
      }
      invalidateCache(req.tenantId!, object.name);
      return res.json({ success: true });
    }

    const configurableLeadInterest =
      object.name.toLowerCase() === 'lead' &&
      existingField.name === 'leadInterest' &&
      existingField.fieldType === 'picklist';
    const configurableNativePicklist = canConfigureNativePicklist(object.name, existingField);

    if (existingField.isSystemField) {
      return res.status(400).json({ success: false, error: 'System fields cannot be modified' });
    }

    if (
      object.objectType === 'standard'
      && (canConfigureNativeField(object.name, existingField) || configurableNativePicklist)
    ) {
      const allowed = new Set([
        'label', 'description', 'helpText', 'required', 'defaultValue',
        'searchable', 'sortable', 'filterable', 'visible', 'editable',
        ...(configurableNativePicklist ? ['picklistValues'] : []),
      ]);
      if (Object.keys(req.body).some((key) => !allowed.has(key))) {
        return res.status(400).json({
          success: false,
          error: 'Only supported field settings can be changed; field type and storage remain protected.',
        });
      }
      const {
        label, description, helpText, required, defaultValue,
        searchable, sortable, filterable, visible, editable,
      } = req.body;

      if ((label !== undefined && (typeof label !== 'string' || !label.trim()))
        || (description !== undefined && description !== null && typeof description !== 'string')
        || (helpText !== undefined && helpText !== null && typeof helpText !== 'string')
        || [required, searchable, sortable, filterable, visible, editable]
          .some((value) => value !== undefined && typeof value !== 'boolean')
        || (defaultValue !== undefined && defaultValue !== null && typeof defaultValue !== 'string')) {
        return res.status(400).json({ success: false, error: 'Enter valid field settings.' });
      }
      let normalizedPicklistValues:
        | { label: string; value: string; isActive: boolean; isDefault: boolean; displayOrder: number }[]
        | undefined;
      if (req.body.picklistValues !== undefined) {
        if (!configurableNativePicklist || !Array.isArray(req.body.picklistValues)) {
          return res.status(400).json({ success: false, error: 'Picklist values cannot be changed for this field.' });
        }
        const normalized: { label: string; value: string; isActive: boolean; isDefault: boolean; displayOrder: number }[] =
          req.body.picklistValues.map((option: any, index: number) => {
            const optionLabel = typeof option?.label === 'string' ? option.label.trim() : '';
            const value = typeof option?.value === 'string' && option.value.trim()
              ? option.value.trim()
              : optionLabel.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
            return {
              label: optionLabel,
              value,
              isActive: option?.isActive !== false,
              isDefault: option?.isDefault === true,
              displayOrder: Number.isInteger(option?.displayOrder) ? option.displayOrder : index,
            };
          });
        normalizedPicklistValues = normalized;
        if (
          normalized.some((option) => !option.label || !option.value) ||
          new Set(normalized.map((option) => option.value)).size !== normalized.length ||
          normalized.filter((option) => option.isDefault).length > 1 ||
          normalized.filter((option) => option.isActive).length === 0 ||
          normalized.some((option) => option.isDefault && !option.isActive)
        ) {
          return res.status(400).json({ success: false, error: 'Picklists need unique values, at least one active option, and at most one active default' });
        }
      }
      if (!normalizedPicklistValues && defaultValue !== undefined && defaultValue !== null
        && (existingField.fieldType === 'picklist' || existingField.fieldType === 'multiPicklist')) {
        const validValues = (await prisma.picklistValue.findMany({
            where: { fieldId: existingField.id, isActive: true },
            select: { value: true },
        })).map((option) => option.value);
        if (!validValues.includes(defaultValue)) {
          return res.status(400).json({ success: false, error: 'Default value must be an active picklist option.' });
        }
      }
      if (required === true && (existingField.fieldType === 'picklist' || existingField.fieldType === 'multiPicklist')
        && (normalizedPicklistValues
          ? normalizedPicklistValues.filter((option) => option.isActive).length === 0
          : await prisma.picklistValue.count({ where: { fieldId: existingField.id, isActive: true } }) === 0)) {
        return res.status(400).json({ success: false, error: 'A required picklist must retain at least one active value.' });
      }

      const field = await prisma.$transaction(async (transaction) => {
        const updated = await transaction.fieldDefinition.update({
          where: { id: existingField.id },
          data: {
            ...(label !== undefined && { label: label.trim() }),
            ...(description !== undefined && { description }),
            ...(helpText !== undefined && { helpText }),
            ...(required !== undefined && { required }),
            ...(normalizedPicklistValues
              ? { defaultValue: normalizedPicklistValues.find((option) => option.isDefault)?.value ?? null }
              : defaultValue !== undefined && { defaultValue }),
            ...(searchable !== undefined && { searchable }),
            ...(sortable !== undefined && { sortable }),
            ...(filterable !== undefined && { filterable }),
            ...(visible !== undefined && { visible }),
            ...(editable !== undefined && { editable }),
            updatedBy: req.user!.id,
          },
        });
        if (normalizedPicklistValues) {
          const retainedValues = normalizedPicklistValues.map((option) => option.value);
          await transaction.picklistValue.deleteMany({
            where: {
              fieldId: updated.id,
              ...(retainedValues.length ? { value: { notIn: retainedValues } } : {}),
            },
          });
          for (const option of normalizedPicklistValues) {
            await transaction.picklistValue.upsert({
              where: { fieldId_value: { fieldId: updated.id, value: option.value } },
              create: { tenantId: req.tenantId!, fieldId: updated.id, ...option },
              update: option,
            });
          }
        }
        await transaction.auditLog.create({
          data: {
            tenantId: req.tenantId!,
            userId: req.user!.id,
            action: 'FIELD_UPDATED',
            objectType: 'FieldDefinition',
            objectId: updated.id,
            oldValues: {
              label: existingField.label,
              description: existingField.description,
              helpText: existingField.helpText,
              required: existingField.required,
              defaultValue: existingField.defaultValue,
              searchable: existingField.searchable,
              sortable: existingField.sortable,
              filterable: existingField.filterable,
              visible: existingField.visible,
              editable: existingField.editable,
            },
            newValues: {
              label: updated.label,
              description: updated.description,
              helpText: updated.helpText,
              required: updated.required,
              defaultValue: updated.defaultValue,
              searchable: updated.searchable,
              sortable: updated.sortable,
              filterable: updated.filterable,
              visible: updated.visible,
              editable: updated.editable,
            },
          },
        });
        return transaction.fieldDefinition.findFirst({
          where: { id: updated.id, tenantId: req.tenantId!, objectId: object.id },
          include: { picklistValues: { orderBy: { displayOrder: 'asc' } } },
        });
      });
      if (!field) throw new Error('Failed to reload the updated field');
      if (field.visible && field.isActive) {
        await addFieldToAllLayouts(
          req.tenantId!,
          req.user!.id,
          object.id,
          object.name,
          {
            name: field.name,
            label: field.label,
            required: field.required,
            isSystemField: field.isSystemField,
            editable: field.editable,
          },
        );
      }
      invalidateCache(req.tenantId!, object.name);
      return res.json({ success: true, data: field });
    }

    if (
      (existingField.isStandardField || existingField.isNativeField)
      && !configurableLeadInterest
      && (object.objectType !== 'standard' || !canConfigureNativeField(object.name, existingField))
    ) {
      return res.status(400).json({ success: false, error: 'Standard fields cannot be modified' });
    }

    const {
      label, description, helpText,
      required, unique, defaultValue,
      searchable, sortable, filterable,
      visible, editable,
      lookupObject, lookupField,
      validationRules, displayOrder,
      minLength, maxLength, minValue, maxValue, precision, scale,
      picklistValues,
    } = req.body;

    if (validationRules !== undefined && !validSiteVisitMapping(object.name, existingField.fieldType, validationRules)) {
      return res.status(400).json({ success: false, error: 'Invalid Site Visit field source or incompatible field type' });
    }

    let normalizedPicklistValues:
      | { label: string; value: string; isActive: boolean; isDefault: boolean; displayOrder: number }[]
      | undefined;
    if (picklistValues !== undefined) {
      if (!Array.isArray(picklistValues) || (existingField.fieldType !== 'picklist' && existingField.fieldType !== 'multiPicklist')) {
        return res.status(400).json({ success: false, error: 'Picklist values require a picklist field and an array of values' });
      }
      normalizedPicklistValues = picklistValues.map((option, index) => {
        const labelValue = typeof option?.label === 'string' ? option.label.trim() : '';
        const value = typeof option?.value === 'string' && option.value.trim()
          ? option.value.trim()
          : labelValue.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
        return {
          label: labelValue,
          value,
          isActive: option?.isActive !== false,
          isDefault: option?.isDefault === true,
          displayOrder: Number.isInteger(option?.displayOrder) ? option.displayOrder : index,
        };
      });
      if (
        normalizedPicklistValues.some((option) => !option.label || !option.value) ||
        new Set(normalizedPicklistValues.map((option) => option.value)).size !== normalizedPicklistValues.length ||
        normalizedPicklistValues.filter((option) => option.isDefault).length > 1 ||
        normalizedPicklistValues.some((option) => option.isDefault && !option.isActive)
      ) {
        return res.status(400).json({ success: false, error: 'Picklist values must have unique values and at most one default' });
      }
    }

    if (
      (required ?? existingField.required) === true
      && (existingField.fieldType === 'picklist' || existingField.fieldType === 'multiPicklist')
    ) {
      const activePicklistValues = normalizedPicklistValues
        ? normalizedPicklistValues.filter((option) => option.isActive).length
        : await prisma.picklistValue.count({ where: { fieldId: existingField.id, isActive: true } });
      if (activePicklistValues === 0) {
        return res.status(400).json({ success: false, error: 'A required picklist must have at least one active value' });
      }
    }

    const field = await prisma.$transaction(async (transaction) => {
      const updatedField = await transaction.fieldDefinition.update({
        where: { id: req.params.fieldId },
        data: {
          ...(label !== undefined && { label }),
          ...(description !== undefined && { description }),
          ...(helpText !== undefined && { helpText }),
          ...(required !== undefined && { required }),
          ...(unique !== undefined && { unique }),
          ...(normalizedPicklistValues
            ? { defaultValue: normalizedPicklistValues.find((option) => option.isDefault)?.value ?? null }
            : defaultValue !== undefined && { defaultValue }),
          ...(searchable !== undefined && { searchable }),
          ...(sortable !== undefined && { sortable }),
          ...(filterable !== undefined && { filterable }),
          ...(visible !== undefined && { visible }),
          ...(editable !== undefined && { editable }),
          ...(lookupObject !== undefined && { lookupObject }),
          ...(lookupField !== undefined && { lookupField }),
          ...(validationRules !== undefined && { validationRules }),
          ...(displayOrder !== undefined && { displayOrder }),
          ...(minLength !== undefined && { minLength }),
          ...(maxLength !== undefined && { maxLength }),
          ...(minValue !== undefined && { minValue }),
          ...(maxValue !== undefined && { maxValue }),
          ...(precision !== undefined && { precision }),
          ...(scale !== undefined && { scale }),
          updatedBy: req.user!.id,
        },
      });

      if (normalizedPicklistValues) {
        const retainedValues = normalizedPicklistValues.map((option) => option.value);
        await transaction.picklistValue.deleteMany({
          where: {
            fieldId: updatedField.id,
            ...(retainedValues.length ? { value: { notIn: retainedValues } } : {}),
          },
        });
        for (const option of normalizedPicklistValues) {
          await transaction.picklistValue.upsert({
            where: { fieldId_value: { fieldId: updatedField.id, value: option.value } },
            create: {
              tenantId: req.tenantId!,
              fieldId: updatedField.id,
              ...option,
            },
            update: option,
          });
        }
      }

      return transaction.fieldDefinition.findFirst({
        where: { id: updatedField.id, tenantId: req.tenantId!, objectId: object.id },
        include: { picklistValues: { orderBy: { displayOrder: 'asc' } } },
      });
    });
    if (!field) {
      throw new Error('Failed to reload the updated field');
    }

    await prisma.auditLog.create({
      data: {
        tenantId: req.tenantId!,
        userId: req.user!.id,
        action: 'FIELD_UPDATED',
        objectType: 'FieldDefinition',
        objectId: field.id,
        oldValues: {
          label: existingField.label,
          fieldType: existingField.fieldType,
          required: existingField.required,
          lookupObject: existingField.lookupObject,
          lookupField: existingField.lookupField,
          validationRules: existingField.validationRules,
        },
        newValues: {
          label: field.label,
          fieldType: field.fieldType,
          required: field.required,
          lookupObject: field.lookupObject,
          lookupField: field.lookupField,
          validationRules: field.validationRules,
        },
      },
    });

    invalidateCache(req.tenantId!, object.name);
    res.json({ success: true, data: field });
  } catch (error: any) {
    console.error('Update field error:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to update field' });
  }
});

router.patch('/:objectName/:fieldId/toggle', requirePermission('PROFILE_PERMISSION_MANAGE'), async (req: AuthRequest, res: Response) => {
  try {
    const object = await prisma.objectDefinition.findFirst({
      where: { tenantId: req.tenantId!, name: { equals: req.params.objectName, mode: 'insensitive' } },
    });
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }

    const existingField = await prisma.fieldDefinition.findFirst({
      where: { id: req.params.fieldId, tenantId: req.tenantId!, objectId: object.id },
    });
    if (!existingField) {
      return res.status(404).json({ success: false, error: 'Field not found' });
    }

    if (existingField.isSystemField) {
      return res.status(400).json({ success: false, error: 'System fields cannot be deactivated' });
    }
    if (existingField.isNativeField) {
      return res.status(400).json({ success: false, error: 'Workflow fields cannot be deactivated' });
    }

    const newActiveState = !existingField.isActive;
    const field = await prisma.fieldDefinition.update({
      where: { id: req.params.fieldId },
      data: { isActive: newActiveState, updatedBy: req.user!.id },
    });

    await prisma.auditLog.create({
      data: {
        tenantId: req.tenantId!,
        userId: req.user!.id,
        action: newActiveState ? 'FIELD_ACTIVATED' : 'FIELD_DEACTIVATED',
        objectType: 'FieldDefinition',
        objectId: field.id,
        oldValues: { isActive: existingField.isActive },
        newValues: { isActive: newActiveState },
      },
    });

    invalidateCache(req.tenantId!, object.name);
    res.json({ success: true, data: field });
  } catch (error: any) {
    console.error('Toggle field error:', error);
    res.status(500).json({ success: false, error: 'Failed to update field status' });
  }
});

router.patch('/:objectName/reorder', requirePermission('PROFILE_PERMISSION_MANAGE'), async (req: AuthRequest, res: Response) => {
  try {
    const object = await prisma.objectDefinition.findFirst({
      where: { tenantId: req.tenantId!, name: { equals: req.params.objectName, mode: 'insensitive' } },
    });
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }

    const { fieldOrders } = req.body;
    if (!Array.isArray(fieldOrders)) {
      return res.status(400).json({ success: false, error: 'fieldOrders must be an array of { id, displayOrder }' });
    }

    const requestedFieldIds = fieldOrders.map((item: { id: string; displayOrder: number }) => item.id);
    if (new Set(requestedFieldIds).size !== requestedFieldIds.length) {
      return res.status(400).json({ success: false, error: 'fieldOrders cannot contain duplicate field IDs' });
    }
    const ownedFields = await prisma.fieldDefinition.findMany({
      where: { tenantId: req.tenantId!, objectId: object.id, id: { in: requestedFieldIds } },
      select: { id: true },
    });
    if (ownedFields.length !== requestedFieldIds.length) {
      return res.status(404).json({ success: false, error: 'One or more fields were not found on this object' });
    }

    const updates = fieldOrders.map((item: { id: string; displayOrder: number }) =>
      prisma.fieldDefinition.updateMany({
        where: { id: item.id, tenantId: req.tenantId!, objectId: object.id },
        data: { displayOrder: item.displayOrder, updatedBy: req.user!.id },
      })
    );

    await prisma.$transaction(updates);

    await prisma.auditLog.create({
      data: {
        tenantId: req.tenantId!,
        userId: req.user!.id,
        action: 'FIELD_REORDERED',
        objectType: 'FieldDefinition',
        objectId: object.id,
        newValues: { fieldOrders },
      },
    });

    invalidateCache(req.tenantId!, object.name);
    res.json({ success: true, message: 'Fields reordered successfully' });
  } catch (error: any) {
    console.error('Reorder fields error:', error);
    res.status(500).json({ success: false, error: 'Failed to reorder fields' });
  }
});

router.delete('/:objectName/:fieldId', requirePermission('PROFILE_PERMISSION_MANAGE'), async (req: AuthRequest, res: Response) => {
  try {
    const object = await prisma.objectDefinition.findFirst({
      where: { tenantId: req.tenantId!, name: { equals: req.params.objectName, mode: 'insensitive' } },
    });
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }

    const existingField = await prisma.fieldDefinition.findFirst({
      where: { id: req.params.fieldId, tenantId: req.tenantId!, objectId: object.id },
    });
    if (!existingField) {
      return res.status(404).json({ success: false, error: 'Field not found' });
    }

    if (existingField.isSystemField) {
      return res.status(400).json({ success: false, error: 'System fields cannot be deleted' });
    }

    if (existingField.isNativeField) {
      return res.status(400).json({ success: false, error: 'Workflow fields cannot be deleted' });
    }

    if (existingField.isStandardField) {
      return res.status(400).json({ success: false, error: 'Standard fields cannot be deleted' });
    }

    const recordCount = await prisma.customRecord.count({
      where: {
        objectId: object.id,
        data: { path: [existingField.name], not: { equals: undefined } },
      },
    });

    if (recordCount > 0) {
      return res.status(409).json({
        success: false,
        error: `Cannot delete "${existingField.label}" because ${recordCount} record(s) contain data in this field. Deactivate the field instead or clear the data first.`,
      });
    }

    await prisma.fieldDefinition.delete({ where: { id: req.params.fieldId } });

    await prisma.auditLog.create({
      data: {
        tenantId: req.tenantId!,
        userId: req.user!.id,
        action: 'FIELD_DELETED',
        objectType: 'FieldDefinition',
        objectId: req.params.fieldId,
        oldValues: { name: existingField.name, label: existingField.label, objectName: object.name },
      },
    });

    invalidateCache(req.tenantId!, object.name);
    res.json({ success: true, message: 'Field deleted successfully' });
  } catch (error: any) {
    console.error('Delete field error:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to delete field' });
  }
});

export { router as fieldDefinitionRoutes };