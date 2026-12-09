import type { Quotation } from '@prisma/client';
import type { ApprovedQuotationUnitFields } from '@dct-crm/shared';

type QuotationPricingFields = Pick<Quotation,
  | 'id'
  | 'quotationNumber'
  | 'area'
  | 'villaType'
  | 'facing'
  | 'villaLandArea'
  | 'commonLandArea'
  | 'totalVillaLandArea'
  | 'landRate'
  | 'landDiscountPerSqFt'
  | 'originalLandCost'
  | 'landDiscountAmount'
  | 'finalLandRate'
  | 'finalLandCost'
  | 'villaBuildupArea'
  | 'commonBuildupArea'
  | 'totalVillaSaleableArea'
  | 'buildupRate'
  | 'buildupDiscountPerSqFt'
  | 'plcPerSqFt'
  | 'originalBuildupCost'
  | 'buildupDiscountAmount'
  | 'totalPlcAmount'
  | 'finalBuildupRate'
  | 'finalBuildupCost'
  | 'carpetArea'
  | 'originalVillaCost'
  | 'totalDiscountAmount'
  | 'finalVillaAmount'
  | 'pricePerSqFt'
  | 'basePrice'
  | 'plcAmount'
  | 'discountAmount'
  | 'gstPercent'
  | 'gstAmount'
  | 'totalPrice'
  | 'corpusFundAmount'
>;

export function createApprovedQuotationUnitFields(
  quotation: QuotationPricingFields,
  approvedAt: Date,
): ApprovedQuotationUnitFields {
  return {
    approvedQuotationId: quotation.id,
    approvedQuotationNumber: quotation.quotationNumber,
    approvedQuotationApprovedAt: approvedAt,
    approvedQuotationArea: quotation.area,
    approvedQuotationVillaType: quotation.villaType,
    approvedQuotationFacing: quotation.facing,
    approvedQuotationVillaLandArea: quotation.villaLandArea,
    approvedQuotationCommonLandArea: quotation.commonLandArea,
    approvedQuotationTotalVillaLandArea: quotation.totalVillaLandArea,
    approvedQuotationLandRate: quotation.landRate,
    approvedQuotationLandDiscountPerSqFt: quotation.landDiscountPerSqFt,
    approvedQuotationOriginalLandCost: quotation.originalLandCost,
    approvedQuotationLandDiscountAmount: quotation.landDiscountAmount,
    approvedQuotationFinalLandRate: quotation.finalLandRate,
    approvedQuotationFinalLandCost: quotation.finalLandCost,
    approvedQuotationVillaBuildupArea: quotation.villaBuildupArea,
    approvedQuotationCommonBuildupArea: quotation.commonBuildupArea,
    approvedQuotationTotalVillaSaleableArea: quotation.totalVillaSaleableArea,
    approvedQuotationBuildupRate: quotation.buildupRate,
    approvedQuotationBuildupDiscountPerSqFt: quotation.buildupDiscountPerSqFt,
    approvedQuotationPlcPerSqFt: quotation.plcPerSqFt,
    approvedQuotationOriginalBuildupCost: quotation.originalBuildupCost,
    approvedQuotationBuildupDiscountAmount: quotation.buildupDiscountAmount,
    approvedQuotationTotalPlcAmount: quotation.totalPlcAmount,
    approvedQuotationFinalBuildupRate: quotation.finalBuildupRate,
    approvedQuotationFinalBuildupCost: quotation.finalBuildupCost,
    approvedQuotationCarpetArea: quotation.carpetArea,
    approvedQuotationOriginalVillaCost: quotation.originalVillaCost,
    approvedQuotationTotalDiscountAmount: quotation.totalDiscountAmount,
    approvedQuotationFinalVillaAmount: quotation.finalVillaAmount,
    approvedQuotationPricePerSqFt: quotation.pricePerSqFt,
    approvedQuotationBasePrice: quotation.basePrice,
    approvedQuotationPlcAmount: quotation.plcAmount,
    approvedQuotationDiscountAmount: quotation.discountAmount,
    approvedQuotationGstPercent: quotation.gstPercent,
    approvedQuotationGstAmount: quotation.gstAmount,
    approvedQuotationTotalPrice: quotation.totalPrice,
    approvedQuotationCorpusFundAmount: quotation.corpusFundAmount,
  };
}
