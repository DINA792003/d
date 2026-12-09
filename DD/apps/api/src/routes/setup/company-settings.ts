import { Router, Response, NextFunction } from 'express';
import multer from 'multer';
import { Prisma } from '@prisma/client';
import { prisma } from '@dct-crm/db';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permissions';
import { renderQuotationPdf } from '../../services/quotationPdf';
import {
  documentBannerFilename,
  documentBannerMimeType,
  MAX_DOCUMENT_BANNER_SIZE,
  readDocumentBanner,
  removeDocumentBanner,
  saveDocumentBanner,
  validateDocumentBanner,
} from '../../services/documentBanner';

const router = Router();
router.use(authenticate);
router.use(requirePermission('USER_UPDATE'));

const uploadDocumentBanner = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOCUMENT_BANNER_SIZE, files: 1, fields: 0 },
}).single('banner');

function requireAdministrator(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user?.isSuperAdmin && !req.user?.isAdmin) {
    return res.status(403).json({ success: false, error: 'Administrator access is required' });
  }
  next();
}

function settingsObject(value: Prisma.JsonValue | null): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...value }
    : {};
}

function parseBannerUpload(req: AuthRequest, res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    uploadDocumentBanner(req, res, (error) => error ? reject(error) : resolve());
  });
}

const settingsSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  accessUrl: z.string().url().optional().or(z.literal('')),
  fiscalYear: z.object({
    type: z.enum(['standard', 'custom']),
    startsIn: z.string().min(1),
  }).optional(),
  businessHours: z.object({
    weekStartsOn: z.string().min(1),
    timezone: z.string().min(1),
    days: z.array(z.string()),
    start: z.string().min(1),
    end: z.string().min(1),
  }).optional(),
  holidays: z.array(z.object({
    id: z.string(),
    name: z.string().min(1),
    date: z.string().min(1),
  })).optional(),
  currency: z.object({
    code: z.string().min(1),
    symbol: z.string().min(1),
    separator: z.enum(['en-IN', 'en-US', 'de-DE']),
    decimals: z.number().int().min(0).max(4),
  }).optional(),
});

router.get('/banner', requireAdministrator, async (req: AuthRequest, res: Response) => {
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: req.tenantId! },
      select: { settings: true },
    });
    if (!tenant) return res.status(404).json({ success: false, error: 'Company not found' });

    const filename = documentBannerFilename(tenant.settings);
    if (!filename) return res.status(404).json({ success: false, error: 'No document banner is configured' });

    const banner = readDocumentBanner(tenant.settings);
    if (!banner) return res.status(404).json({ success: false, error: 'No document banner is configured' });
    res.setHeader('Content-Type', documentBannerMimeType(filename));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', banner.length);
    return res.send(banner);
  } catch (error) {
    console.error('Get document banner error:', error);
    return res.status(500).json({ success: false, error: 'Failed to fetch document banner' });
  }
});

router.post('/banner/preview', requireAdministrator, async (req: AuthRequest, res: Response) => {
  try {
    await parseBannerUpload(req, res);
    if (req.file) {
      const validation = validateDocumentBanner(req.file.buffer, req.file.mimetype);
      if (!validation.valid) return res.status(400).json({ success: false, error: validation.error });
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: req.tenantId! },
      select: {
        name: true,
        address: true,
        city: true,
        state: true,
        postalCode: true,
        country: true,
        phone: true,
        email: true,
        website: true,
        timezone: true,
        settings: true,
      },
    });
    if (!tenant) return res.status(404).json({ success: false, error: 'Company not found' });

    const pdf = await renderQuotationPdf({
      companyName: tenant.name || 'Company',
      companyAddress: [tenant.address, tenant.city, tenant.state, tenant.postalCode, tenant.country]
        .filter(Boolean)
        .join(', '),
      companyPhone: tenant.phone,
      companyEmail: tenant.email,
      companyWebsite: tenant.website,
      banner: req.file?.buffer ?? readDocumentBanner(tenant.settings),
      quotationNumber: 'SAMPLE-PREVIEW',
      quotationDate: new Date(),
      timeZone: tenant.timezone,
      status: 'PREVIEW',
      customerName: 'Sample Customer',
      customerPhone: '00000 00000',
      customerEmail: 'customer@example.com',
      customerAddress: 'Sample address, City',
      projectName: 'Sample Project',
      projectAddress: 'Sample project location',
      unitType: 'Apartment',
      unitNumber: 'A-101',
      block: 'A',
      floor: 1,
      area: 1200,
      pricePerSqFt: 7500,
      basePrice: 9000000,
      plcAmount: 250000,
      discountAmount: 100000,
      gstPercent: 5,
      gstAmount: 457500,
      totalPrice: 9607500,
      paymentPlanName: 'Sample construction-linked plan',
      installments: [
        { milestone: 'Booking', percentage: 25, dueText: 'At the time of booking' },
        { milestone: 'Foundation completion', percentage: 25, dueMonths: 3 },
        { milestone: 'Structure completion', percentage: 25, dueMonths: 9 },
        { milestone: 'Handover', percentage: 25, dueMonths: 18 },
      ],
      terms: 'This is a sample quotation preview. Values shown are illustrative and are not a customer offer.\nPayment schedule and final pricing depend on the actual quotation.',
      preparedBy: 'Sample CRM User',
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="sample-quotation-preview.pdf"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', pdf.length);
    return res.send(pdf);
  } catch (error) {
    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({
        success: false,
        error: error.code === 'LIMIT_FILE_SIZE'
          ? `Banner image must be ${MAX_DOCUMENT_BANNER_SIZE / 1024 / 1024} MB or smaller`
          : 'Upload one PNG or JPEG image',
      });
    }
    console.error('Generate quotation banner preview error:', error);
    return res.status(500).json({ success: false, error: 'Failed to generate quotation preview' });
  }
});

router.post('/banner', requireAdministrator, async (req: AuthRequest, res: Response) => {
  let newFilename: string | null = null;
  try {
    await parseBannerUpload(req, res);
    if (!req.file) return res.status(400).json({ success: false, error: 'Choose a PNG or JPEG image to upload' });

    const validation = validateDocumentBanner(req.file.buffer, req.file.mimetype);
    if (!validation.valid) return res.status(400).json({ success: false, error: validation.error });

    const current = await prisma.tenant.findUnique({
      where: { id: req.tenantId! },
      select: { settings: true },
    });
    if (!current) return res.status(404).json({ success: false, error: 'Company not found' });

    const currentSettings = settingsObject(current.settings);
    const previousFilename = documentBannerFilename(currentSettings);
    newFilename = await saveDocumentBanner(req.file.buffer, validation.extension);
    const settings = { ...currentSettings, documentBanner: newFilename } as Prisma.InputJsonObject;
    try {
      await prisma.tenant.update({
        where: { id: req.tenantId! },
        data: { settings },
      });
    } catch (error) {
      try {
        await removeDocumentBanner(newFilename);
      } catch (cleanupError) {
        console.error('Could not remove an unreferenced document banner upload:', cleanupError);
      }
      throw error;
    }

    if (previousFilename) {
      try {
        await removeDocumentBanner(previousFilename);
      } catch (error) {
        console.error('Could not remove the replaced document banner:', error);
      }
    }
    return res.json({ success: true, data: { filename: newFilename } });
  } catch (error) {
    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({
        success: false,
        error: error.code === 'LIMIT_FILE_SIZE'
          ? `Banner image must be ${MAX_DOCUMENT_BANNER_SIZE / 1024 / 1024} MB or smaller`
          : 'Upload one PNG or JPEG image',
      });
    }
    console.error('Upload document banner error:', error);
    return res.status(500).json({ success: false, error: 'Failed to upload document banner' });
  }
});

router.delete('/banner', requireAdministrator, async (req: AuthRequest, res: Response) => {
  try {
    const current = await prisma.tenant.findUnique({
      where: { id: req.tenantId! },
      select: { settings: true },
    });
    if (!current) return res.status(404).json({ success: false, error: 'Company not found' });

    const settings = settingsObject(current.settings);
    const filename = documentBannerFilename(settings);
    if (!filename) return res.status(404).json({ success: false, error: 'No document banner is configured' });

    delete settings.documentBanner;
    await prisma.tenant.update({
      where: { id: req.tenantId! },
      data: { settings: settings as Prisma.InputJsonObject },
    });
    try {
      await removeDocumentBanner(filename);
    } catch (error) {
      console.error('Could not remove the deleted document banner file:', error);
    }
    return res.json({ success: true, data: { removed: true } });
  } catch (error) {
    console.error('Remove document banner error:', error);
    return res.status(500).json({ success: false, error: 'Failed to remove document banner' });
  }
});

router.get('/', async (req: AuthRequest, res: Response) => {
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: req.tenantId! },
      select: {
        id: true,
        name: true,
        companyCode: true,
        email: true,
        phone: true,
        website: true,
        address: true,
        city: true,
        state: true,
        country: true,
        timezone: true,
        currency: true,
        logo: true,
        settings: true,
      },
    });

    if (!tenant) return res.status(404).json({ success: false, error: 'Company not found' });
    res.json({ success: true, data: tenant });
  } catch (error) {
    console.error('Get company settings error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch company settings' });
  }
});

router.put('/', async (req: AuthRequest, res: Response) => {
  try {
    const data = settingsSchema.parse(req.body);
    const current = await prisma.tenant.findUnique({
      where: { id: req.tenantId! },
      select: { settings: true },
    });

    if (!current) return res.status(404).json({ success: false, error: 'Company not found' });

    const currentSettings = current.settings && typeof current.settings === 'object' && !Array.isArray(current.settings)
      ? current.settings as Record<string, unknown>
      : {};
    const settings = { ...currentSettings, ...data };

    const tenant = await prisma.tenant.update({
      where: { id: req.tenantId! },
      data: {
        name: data.name,
        settings,
        timezone: data.businessHours?.timezone,
        currency: data.currency?.code,
      },
      select: { id: true, name: true, companyCode: true, settings: true, timezone: true, currency: true },
    });

    res.json({ success: true, data: tenant });
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: error.issues[0]?.message || 'Invalid settings' });
    }
    console.error('Update company settings error:', error);
    res.status(500).json({ success: false, error: 'Failed to update company settings' });
  }
});

export default router;
