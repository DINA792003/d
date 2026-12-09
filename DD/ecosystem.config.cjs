const path = require('node:path');

module.exports = {
  apps: [
    {
      name: 'dct-crm-api',
      script: '../../node_modules/.bin/tsx',
      args: 'src/index.ts',
      cwd: path.join(__dirname, 'apps/api'),
      autorestart: true,
      restart_delay: 2000,
      max_memory_restart: '1G',
      env: { NODE_ENV: 'production' },
    },
    {
      name: 'dct-crm-lead-import-worker',
      script: '../../node_modules/.bin/tsx',
      args: 'src/workers/leadImportWorker.ts',
      cwd: path.join(__dirname, 'apps/api'),
      autorestart: true,
      restart_delay: 2000,
      max_memory_restart: '1G',
      env: { NODE_ENV: 'production', LEAD_IMPORT_WORKER_CONCURRENCY: '4' },
    },
  ],
};
