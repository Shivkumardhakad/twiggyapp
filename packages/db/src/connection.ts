import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { z } from 'zod';

const url = z.url({ protocol: /^postgres(ql)?$/ }).parse(
  process.env.DATABASE_URL || 'postgres://twiggy:twiggy@127.0.0.1:5433/twiggy',
);
export const db = drizzle(postgres(url, { max: 1, onnotice: () => {} }));
