const fields = [
  ['leadId', 'Lead ID', 'lookup', true],
  ['caseId', 'Case Lead ID', 'lookup', false],
  ['ownerId', 'Owner ID', 'lookup', false],
  ['callType', 'Call Type', 'text', true],
  ['callFrom', 'Call From', 'text', false],
  ['callTo', 'Call To', 'text', false],
  ['startAt', 'Start Time', 'dateTime', true],
  ['endAt', 'End Time', 'dateTime', true],
  ['executiveContactNo', 'Executive Contact No', 'text', false],
  ['landingNumber', 'Landing Number', 'text', false],
  ['parentId', 'Parent ID', 'text', false],
  ['parentUrl', 'Parent URL', 'url', false],
  ['recordingFile', 'Recording File', 'url', false],
  ['status', 'Status', 'text', false],
  ['notes', 'Notes', 'longText', false],
] as const;

export const callDetailImportFieldNames: readonly string[] = fields.map(([name]) => name);

export function withCallDetailImportFields<T extends { name: string }>(existing: T[], objectId: string) {
  const names = new Set(existing.map((field) => field.name));
  return [
    ...existing,
    ...fields.filter(([name]) => !names.has(name)).map(([name, label, fieldType, required]) => ({
      id: `standard-${objectId}-${name}`,
      name, label, fieldType, required,
      visible: true, editable: true, isActive: true, isSystemField: false,
      isCustomField: false, isStandardField: true,
    })),
  ];
}
