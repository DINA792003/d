export const VILLA_UNIT_FIELD_NAMES = {
  villaType: 'Villa_Type__c',
  facing: 'Main_Door_Facing__c',
  villaLandArea: 'Villa_Land_Area__c',
  commonLandArea: 'Common_Land_Area__c',
  villaBuildupArea: 'Buildup_Area__c',
  commonBuildupArea: 'Common_Buildup_Area__c',
  carpetArea: 'Carpet_Area__c',
  landRate: 'Land_Rate__c',
  buildupRate: 'Buildup_Rate__c',
  plcPerSqFt: 'PLC__c',
} as const;

export interface VillaUnitValues {
  villaType: string | null;
  facing: string | null;
  villaLandArea: number;
  commonLandArea: number;
  villaBuildupArea: number;
  commonBuildupArea: number;
  carpetArea: number;
  landRate: number;
  buildupRate: number;
  plcPerSqFt: number;
  totalVillaLandArea: number;
  totalLandCost: number;
  totalVillaSaleableArea: number;
  totalBuildupCost: number;
}

export interface VillaUnitSource {
  customFields: unknown;
  buildupArea?: number | null;
  plc?: string | number | null;
}

function numericValue(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function calculateVillaUnitValues(source: VillaUnitSource): VillaUnitValues {
  const fields = source.customFields && typeof source.customFields === 'object' && !Array.isArray(source.customFields)
    ? source.customFields as Record<string, unknown>
    : {};
  const readNumber = (fieldName: string) => numericValue(fields[fieldName]);
  const villaLandArea = readNumber(VILLA_UNIT_FIELD_NAMES.villaLandArea);
  const commonLandArea = readNumber(VILLA_UNIT_FIELD_NAMES.commonLandArea);
  const storedBuildupArea = fields[VILLA_UNIT_FIELD_NAMES.villaBuildupArea];
  const villaBuildupArea = storedBuildupArea == null
    ? numericValue(source.buildupArea)
    : numericValue(storedBuildupArea);
  const commonBuildupArea = readNumber(VILLA_UNIT_FIELD_NAMES.commonBuildupArea);
  const landRate = readNumber(VILLA_UNIT_FIELD_NAMES.landRate);
  const buildupRate = readNumber(VILLA_UNIT_FIELD_NAMES.buildupRate);
  const plcValue = fields[VILLA_UNIT_FIELD_NAMES.plcPerSqFt] ?? source.plc;
  const plcPerSqFt = numericValue(plcValue);
  const totalVillaLandArea = villaLandArea + commonLandArea;
  const totalVillaSaleableArea = villaBuildupArea + commonBuildupArea;

  return {
    villaType: textValue(fields[VILLA_UNIT_FIELD_NAMES.villaType]),
    facing: textValue(fields[VILLA_UNIT_FIELD_NAMES.facing]),
    villaLandArea,
    commonLandArea,
    villaBuildupArea,
    commonBuildupArea,
    carpetArea: readNumber(VILLA_UNIT_FIELD_NAMES.carpetArea),
    landRate,
    buildupRate,
    plcPerSqFt,
    totalVillaLandArea,
    totalLandCost: totalVillaLandArea * landRate,
    totalVillaSaleableArea,
    totalBuildupCost: totalVillaSaleableArea * (buildupRate + plcPerSqFt),
  };
}

export interface VillaQuotationPricingInput {
  totalVillaLandArea: number;
  landRate: number;
  landDiscountPerSqFt: number;
  totalVillaSaleableArea: number;
  buildupRate: number;
  buildupDiscountPerSqFt: number;
  plcPerSqFt: number;
  gstPercent?: number | null;
}

export function calculateVillaQuotationPricing(input: VillaQuotationPricingInput) {
  const originalLandCost = input.totalVillaLandArea * input.landRate;
  const landDiscountAmount = input.totalVillaLandArea * input.landDiscountPerSqFt;
  const finalLandRate = input.landRate - input.landDiscountPerSqFt;
  const finalLandCost = input.totalVillaLandArea * finalLandRate;

  const originalBuildupCost = input.totalVillaSaleableArea * input.buildupRate;
  const buildupDiscountAmount = input.totalVillaSaleableArea * input.buildupDiscountPerSqFt;
  const totalPlcAmount = input.totalVillaSaleableArea * input.plcPerSqFt;
  const finalBuildupRate = input.buildupRate - input.buildupDiscountPerSqFt + input.plcPerSqFt;
  const finalBuildupCost = input.totalVillaSaleableArea * finalBuildupRate;

  const originalVillaCost = originalLandCost + originalBuildupCost;
  const totalDiscountAmount = landDiscountAmount + buildupDiscountAmount;
  const finalVillaAmount = finalLandCost + finalBuildupCost;
  const gstPercent = input.gstPercent != null && Number.isFinite(input.gstPercent) && input.gstPercent > 0
    ? input.gstPercent
    : 0;
  const gstAmount = gstPercent > 0 ? Math.round((finalVillaAmount * gstPercent / 100 + Number.EPSILON) * 100) / 100 : 0;

  return {
    originalLandCost,
    landDiscountAmount,
    finalLandRate,
    finalLandCost,
    originalBuildupCost,
    buildupDiscountAmount,
    totalPlcAmount,
    finalBuildupRate,
    finalBuildupCost,
    originalVillaCost,
    totalDiscountAmount,
    finalVillaAmount,
    gstPercent,
    gstAmount,
    totalPrice: finalVillaAmount + gstAmount,
    basePrice: originalVillaCost,
    plcAmount: totalPlcAmount,
    discountAmount: totalDiscountAmount,
    rateAfterPlc: input.buildupRate + input.plcPerSqFt,
    originalTotalAmount: originalVillaCost + totalPlcAmount,
    finalRate: finalBuildupRate,
    amountBeforeGst: finalVillaAmount,
  };
}
