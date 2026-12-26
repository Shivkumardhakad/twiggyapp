import { join } from 'node:path';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { db } from './connection.ts';

try {
  await migrate(db, { migrationsFolder: join(import.meta.dirname, '../migrations') });
  console.log('Database migrations applied.');
} finally {
  await db.$client.end();
}
