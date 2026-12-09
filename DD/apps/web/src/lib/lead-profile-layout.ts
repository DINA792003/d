export interface LeadPageLayout {
  id?: string;
  name?: string;
  isDefault?: boolean;
  sections?: unknown;
}

export function selectLeadPageLayout(
  layouts: LeadPageLayout[],
  defaultLayout: LeadPageLayout | null | undefined,
  assignedLayoutId?: string | null,
): LeadPageLayout | null {
  if (assignedLayoutId) {
    const assigned = layouts.find((layout) => layout.id === assignedLayoutId);
    if (assigned) return assigned;
  }
  return layouts.find((layout) => layout.isDefault) || defaultLayout || layouts[0] || null;
}
