import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthRequest } from '../middleware/auth';
import { getSiteVisitMappedFields, translateSiteVisitMappedWrites } from './siteVisitFieldMapping';

const mocks = vi.hoisted(() => ({ object: vi.fn(), fields: vi.fn(), permissions: vi.fn(), objectPermissions: vi.fn(), access: vi.fn() }));
vi.mock('@dct-crm/db', () => ({ prisma: { objectDefinition: { findFirst: mocks.object } } }));
vi.mock('./metadata', () => ({
  getAllFieldDefinitions: mocks.fields, getUserFieldPermissions: mocks.permissions, getUserObjectPermissions: mocks.objectPermissions,
}));
vi.mock('./recordAccess', () => ({ canAccessLeadId: mocks.access }));

const req = { tenantId: 'tenant', user: { id: 'user' } } as AuthRequest;
const visit = {
  leadId: 'lead', notes: 'Visit note', cancellationReason: null, cancelledAt: null, visitType: 'Site Visit', customFields: {},
  lead: { leadNumber: 'L1', firstName: 'Alex', lastName: 'Example', phone: '123', company: 'Company', email: 'lead@example.test', source: 'Website' }, creator: { profile: { name: 'Sales' } },
};
const field = (name: string, source: string) => ({
  name, label: name, isActive: true, visible: true, editable: true, validationRules: { siteVisitSource: source },
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.object.mockImplementation(async ({ where }) => ({ id: where.name.equals }));
  mocks.fields.mockImplementation(async (_tenant, object) => object === 'Lead'
    ? ['email', 'source', 'leadNumber', 'firstName', 'lastName', 'phone', 'company']
      .map((name) => ({ name, visible: true, isActive: true }))
    : [field('comments', 'visit.notes'), field('reason', 'visit.cancellationReason'),
      field('email', 'lead.email'), field('source', 'lead.source'), field('profile', 'creator.profile')]);
  mocks.permissions.mockResolvedValue([]);
  mocks.objectPermissions.mockResolvedValue({ canRead: true });
  mocks.access.mockResolvedValue(true);
});

describe('Site Visit mapped fields', () => {
  it('resolves configured values, including missing sources, and marks protected sources read-only', async () => {
    const result = await getSiteVisitMappedFields(req, visit);
    expect(result.values).toEqual({ comments: 'Visit note', reason: null, email: 'lead@example.test', source: 'Website', profile: 'Sales' });
    expect(result.readOnly).toEqual(['reason', 'email', 'source', 'profile']);
    const missing = await getSiteVisitMappedFields(req, { ...visit, lead: null, creator: null, notes: null });
    expect(missing.values).toMatchObject({ comments: null, email: null, source: null, profile: null });
  });

  it('does not require metadata to read visits when no Site Visit object is configured', async () => {
    mocks.object.mockResolvedValue(null);
    await expect(getSiteVisitMappedFields(req, visit)).resolves.toEqual({ values: {}, readOnly: [] });
  });

  it('denies mapped values when target, Lead object, record, or source field access is denied', async () => {
    mocks.permissions.mockImplementation(async (_tenant, _user, object) => object === 'Lead'
      ? [{ fieldName: 'email', canRead: false, canEdit: false }]
      : [{ fieldName: 'comments', canRead: false, canEdit: false }]);
    let result = await getSiteVisitMappedFields(req, visit);
    expect(result.values).toMatchObject({ comments: null, email: null, source: 'Website' });
    mocks.access.mockResolvedValue(false);
    result = await getSiteVisitMappedFields(req, visit);
    expect(result.values).toMatchObject({ email: null, source: null });
    mocks.access.mockResolvedValue(true);
    mocks.objectPermissions.mockResolvedValue({ canRead: false });
    result = await getSiteVisitMappedFields(req, visit);
    expect(result.values).toMatchObject({ email: null, source: null });
  });

  it('preserves independent values and prevents changes through their mapping', async () => {
    const result = await getSiteVisitMappedFields(req, { ...visit, customFields: { comments: 'Old independent note' } });
    expect(result.values.comments).toBe('Old independent note');
    expect(result.readOnly).toContain('comments');
    await expect(translateSiteVisitMappedWrites(req, { customFields: { comments: 'New' } }, { comments: 'Old independent note' }))
      .resolves.toHaveProperty('error');
  });

  it('writes comments to notes and rejects protected fields and denied source edits', async () => {
    await expect(translateSiteVisitMappedWrites(req, { customFields: { comments: 'New' } }, {}))
      .resolves.toEqual({ input: { notes: 'New', customFields: {} } });
    await expect(translateSiteVisitMappedWrites(req, { customFields: { email: 'other@example.test' } }, {}))
      .resolves.toHaveProperty('error');
    mocks.permissions.mockResolvedValue([{ fieldName: 'notes', canRead: true, canEdit: false }]);
    await expect(translateSiteVisitMappedWrites(req, { customFields: { comments: 'New' } }, {}))
      .resolves.toHaveProperty('error');
  });

  it('resolves linked schedule details only when each source field is readable', async () => {
    mocks.fields.mockImplementation(async (_tenant, object) => object === 'Lead'
      ? ['leadNumber', 'firstName', 'lastName', 'phone', 'company'].map((name) => ({ name, visible: true, isActive: true }))
      : [field('visitTypeAlias', 'visit.visitType'), field('number', 'lead.leadNumber'),
        field('name', 'lead.name'), field('phone', 'lead.phone'), field('company', 'lead.company')]);
    let result = await getSiteVisitMappedFields(req, visit);
    expect(result.values).toEqual({ visitTypeAlias: 'Site Visit', number: 'L1', name: 'Alex Example', phone: '123', company: 'Company' });
    expect(result.readOnly).toEqual(['visitTypeAlias', 'number', 'name', 'phone', 'company']);
    mocks.permissions.mockImplementation(async (_tenant, _user, object) => object === 'Lead'
      ? [{ fieldName: 'lastName', canRead: false }, { fieldName: 'phone', canRead: false }]
      : [{ fieldName: 'visitType', canRead: false }]);
    result = await getSiteVisitMappedFields(req, visit);
    expect(result.values).toMatchObject({ visitTypeAlias: null, name: null, phone: null, company: 'Company' });
    await expect(translateSiteVisitMappedWrites(req, { customFields: { name: 'Other' } }, {}))
      .resolves.toHaveProperty('error');
  });
});
