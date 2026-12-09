import { describe, expect, it } from 'vitest';
import {
  ensureAllFields,
  ensureRequiredFields,
  parseLayoutDocument,
  placeLayoutItem,
  placedFieldNames,
  splitLargeSections,
  validateLayoutDocument,
  type LayoutItem,
} from '@dct-crm/shared';

const fields = [
  { name: 'lastName', label: 'Last Name', required: true, isSystemField: true },
  { name: 'company', label: 'Company', required: true, isSystemField: true },
  { name: 'email', label: 'Email', required: false, isSystemField: false },
  { name: 'phone', label: 'Phone', required: false, isSystemField: false },
];

describe('page layout documents', () => {
  it('turns a legacy field list into a two-column document', () => {
    const doc = parseLayoutDocument([{ name: 'Information', fields: ['email', 'phone', 'lastName'] }], 'Lead Layout');
    expect(doc.version).toBe(2);
    expect(doc.sections[0].title).toBe('Information');
    expect(doc.sections[0].items.find((item) => item.fieldApiName === 'phone')?.column).toBe(2);
    expect(validateLayoutDocument(doc, fields, 'Lead')).toBe('Company is required and cannot be removed from the layout');
  });

  it('preserves configured item rows and columns when parsing a saved layout', () => {
    const doc = parseLayoutDocument({
      version: 2,
      apiName: 'lead-layout',
      description: '',
      isActive: true,
      sections: [{
        id: 'details',
        title: 'Details',
        columns: 2,
        order: 0,
        showOnEdit: true,
        showOnDetail: true,
        collapsed: false,
        tabOrder: 'left-right',
        items: [{
          id: 'record-number',
          type: 'field',
          fieldApiName: 'record_number',
          column: 2,
          row: 2,
          readOnly: true,
          required: false,
        }],
      }],
      buttons: { standard: [], custom: [] },
      quickActions: [],
      relatedLists: [],
    });

    expect(doc.sections[0].items[0]).toMatchObject({ column: 2, row: 2 });
  });

  it('keeps required system fields and rejects duplicates', () => {
    const doc = ensureRequiredFields(parseLayoutDocument([{ name: 'Information', fields: ['email'] }], 'Lead Layout'), fields, 'Lead');
    expect(placedFieldNames(doc).has('lastName')).toBe(true);
    expect(placedFieldNames(doc).has('company')).toBe(true);
    expect(validateLayoutDocument(doc, fields, 'Lead')).toBeNull();

    const duplicate = parseLayoutDocument(doc, 'Lead Layout');
    duplicate.sections[0].items.push({
      ...duplicate.sections[0].items[0],
      id: 'dup',
    } as LayoutItem);
    expect(validateLayoutDocument(duplicate, fields, 'Lead')).toMatch(/more than once/);
  });

  it('adds every missing field, including system and read-only fields, without duplicating configured ones', () => {
    const source = parseLayoutDocument([{ name: 'Information', fields: ['email'] }], 'Lead Layout');
    const fields = [
      { name: 'lastName', label: 'Last Name', required: true, isSystemField: true },
      { name: 'company', label: 'Company', required: true, isSystemField: true },
      { name: 'email', label: 'Email' },
      { name: 'created_at', label: 'Created Date', isSystemField: true, editable: true },
    ];

    const completed = ensureAllFields(source, fields, 'Lead');
    const additional = completed.sections.find((section) => section.title === 'Additional Fields');

    expect(placedFieldNames(completed)).toEqual(new Set(['email', 'lastName', 'company', 'created_at']));
    expect(additional?.items.find((item) => item.fieldApiName === 'created_at')).toMatchObject({
      readOnly: true,
    });
    expect(ensureAllFields(completed, fields, 'Lead')).toEqual(completed);
    expect(source.sections).toHaveLength(1);
  });

  it('moves a field into another column without leaving a copy', () => {
    const doc = ensureRequiredFields(parseLayoutDocument([{ name: 'Information', fields: ['email', 'phone'] }], 'Lead'), fields, 'Lead');
    const email = doc.sections[0].items.find((item) => item.fieldApiName === 'email');
    expect(email).toBeTruthy();
    const moved = placeLayoutItem(doc, doc.sections[0].id, 2, 0, email as LayoutItem);
    const copies = moved.sections[0].items.filter((item) => item.fieldApiName === 'email');
    expect(copies).toHaveLength(1);
    expect(copies[0].column).toBe(2);
  });

  it('splits a huge section into manageable sections', () => {
    const names = Array.from({ length: 40 }, (_, index) => `field_${index}`);
    const doc = splitLargeSections(parseLayoutDocument([{ name: 'Information', fields: names }], 'Lead'));
    expect(doc.sections.length).toBeGreaterThan(1);
    expect(doc.sections.every((section) => section.items.length <= 16)).toBe(true);
  });
});
