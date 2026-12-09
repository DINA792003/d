import '../loadEnv';
import { prisma } from '@dct-crm/db';
import { startLeadImportWorker } from '../services/leadImportWorker';

async function main() {
  const indexSetting = process.env.LEAD_IMPORT_INDEXED_DUPLICATE_SEARCH;
  if (indexSetting !== undefined && indexSetting !== '0' && indexSetting !== '1') {
    throw new Error('LEAD_IMPORT_INDEXED_DUPLICATE_SEARCH must be 0 or 1.');
  }
  if (indexSetting !== '0') {
    const [capability] = await prisma.$queryRaw<Array<{ ready: boolean }>>`
      SELECT
        to_regprocedure('public.crm_import_phone_digits(text[])') IS NOT NULL
        AND to_regprocedure('public.crm_import_email_values(text[])') IS NOT NULL
        AND to_regprocedure('public.crm_import_custom_phone_digits(jsonb)') IS NOT NULL
        AND (
          SELECT count(*) = 5
          FROM pg_index i
          JOIN pg_class c ON c.oid = i.indexrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND i.indisvalid AND i.indisready
            AND c.relname IN (
              'Lead_import_phone_digits_gin', 'Lead_import_email_values_gin',
              'Lead_import_custom_phone_digits_gin', 'Enquiry_import_phone_digits_gin',
              'Enquiry_import_email_values_gin'
            )
        ) AS ready
    `;
    if (!capability?.ready && indexSetting === '1') {
      throw new Error('Indexed Lead duplicate search requires all contact-search functions and indexes.');
    }
    process.env.LEAD_IMPORT_INDEXED_DUPLICATE_SEARCH = capability?.ready ? '1' : '0';
    console.log(`Lead import indexed duplicate search ${capability?.ready ? 'enabled' : 'unavailable; using the existing search'}.`);
  }
  const concurrencyValue = process.env.LEAD_IMPORT_WORKER_CONCURRENCY || '4';
  const concurrency = Number(concurrencyValue);
  const stop = await startLeadImportWorker(concurrency);
  console.log(`Lead import worker started with concurrency ${concurrency}.`);

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`Lead import worker received ${signal}; stopping.`);
    await stop();
    await prisma.$disconnect();
  };
  process.once('SIGINT', () => { void shutdown('SIGINT'); });
  process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
}

void main().catch(async (error) => {
  console.error('Lead import worker failed to start:', error instanceof Error ? error.message : 'unknown error');
  await prisma.$disconnect();
  process.exitCode = 1;
});
