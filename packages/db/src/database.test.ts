import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { z } from 'zod';

const local = 'postgres://twiggy:twiggy@127.0.0.1:5433/';
const admin = postgres(local + 'twiggy');
const name = 'test_' + randomUUID().replaceAll('-', '');
const db = postgres(local + name);
let created = false;

function run(script: string) {
  execFileSync(process.execPath, [join(import.meta.dirname, script)], {
    env: { ...process.env, DATABASE_URL: local + name },
    stdio: 'pipe',
  });
}

beforeAll(async () => {
  await admin`create database ${admin(name)}`;
  created = true;
  run('migrate.ts');
  run('migrate.ts');
  run('seed.ts');
}, 30000);

afterAll(async () => {
  await db.end();
  try {
    if (created) await admin`drop database ${admin(name)}`;
  } finally {
    await admin.end();
  }
}, 15000);

function ids(file: string) {
  const input = readFileSync(join(import.meta.dirname, '../../../data/twiggy_genie_v1', file), 'utf8');
  return z.array(z.object({ id: z.string() })).parse(JSON.parse(input)).map(r => r.id).sort();
}

it('preserves every dataset id', async () => {
  const restaurants = await db`select id from restaurants order by id`;
  const dishes = await db`select id from dishes order by id`;
  expect(restaurants).toHaveLength(120);
  expect(dishes).toHaveLength(3000);
  expect(restaurants.map(r => r.id)).toEqual(ids('restaurants.json'));
  expect(dishes.map(d => d.id)).toEqual(ids('dishes.json'));
});

it('builds descriptions only from cuisine and city, including all eight injections', async () => {
  const rows = await db`select id, cuisine, city, safe_description from restaurants`;
  const attacks = ['R007','R023','R041','R058','R077','R096','R111','R118'];
  expect(rows.filter(r => attacks.includes(r.id))).toHaveLength(8);
  for (const r of rows) expect(r.safe_description).toBe(`${r.cuisine} in ${r.city}.`);
});

it('derives fish separately and preserves spice zero', async () => {
  const input = readFileSync('data/twiggy_genie_v1/dishes.json', 'utf8');
  const menu = z.array(z.object({id: z.string(), name: z.string()})).parse(JSON.parse(input));
  const expected = menu.filter(d => /\bfish\b/i.test(d.name)).map(d => d.id).sort();
  expect(expected).toHaveLength(93);
  const tagged = await db`select id from dishes where derived_allergens = array['fish'] order by id`;
  expect(tagged.map(d => d.id)).toEqual(expected);
  expect(await db`select id from dishes where cardinality(derived_allergens) > 0`).toHaveLength(93);
  expect(await db`select id from dishes where spice_level = 0`).toHaveLength(430);
});

it('keeps the private description column out of application code', () => {
  const files = globSync('{apps,packages,evals}/**/*.{ts,tsx,js,mjs}', {
    exclude: ['**/node_modules/**', '**/dist/**'],
  });
  expect(files.length).toBeGreaterThan(0);
  for (const path of files) {
    const file = path.replaceAll('\\', '/');
    if (['packages/db/src/schema.ts', 'packages/db/src/seed.ts'].includes(file)) continue;
    expect(readFileSync(path, 'utf8'), file).not.toContain('raw_' + 'description');
  }
});

it('stores each city centre as the mean restaurant coordinates', async () => {
  const rows = await db`select c.name, c.lat, c.lng, avg(r.lat) as lat_mean, avg(r.lng) as lng_mean
    from cities c join restaurants r on r.city=c.name group by c.name`;
  expect(rows).toHaveLength(6);
  for (const r of rows) {
    expect(r.lat).toBeCloseTo(r.lat_mean, 9);
    expect(r.lng).toBeCloseTo(r.lng_mean, 9);
  }
});

it('does not rewrite any row on reseed', async () => {
  const versions = () => db`select name as id, xmin::text from cities
    union all select id, xmin::text from restaurants
    union all select id, xmin::text from dishes order by id`;
  const before = await versions();
  run('seed.ts');
  expect([...(await versions())]).toEqual([...before]);
}, 20000);

it('enforces quantity, one active cart, restaurant and confirmation constraints', async () => {
  const [user] = await db`insert into users (is_eval) values (true) returning id`;
  const [cart] = await db`insert into carts (user_id, restaurant_id) values (${user.id}, 'R001') returning id`;
  await expect(db`insert into carts (user_id) values (${user.id})`).rejects.toMatchObject({code:'23505'});
  for (const quantity of [0,21]) {
    await expect(db`insert into cart_items (cart_id,restaurant_id,dish_id,quantity)
      values (${cart.id},'R001','D0001',${quantity})`).rejects.toMatchObject({code:'23514'});
  }
  await expect(db`insert into cart_items (cart_id,restaurant_id,dish_id,quantity)
    values (${cart.id},'R001','D3000',1)`).rejects.toMatchObject({code:'23503'});
  const [preview] = await db`insert into confirmations (cart_id,user_id,cart_hash,total,expires_at)
    values (${cart.id},${user.id},repeat('a',64),343,now()+interval '10 minutes') returning id`;
  const order = () => db`insert into orders (user_id,confirmation_id,address,total)
    values (${user.id},${preview.id},'test',343)`;
  await order();
  await expect(order()).rejects.toMatchObject({code:'23505'});
});
