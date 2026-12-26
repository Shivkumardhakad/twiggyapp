import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { db } from './connection.ts';
import { cities, dishes, restaurants, vegType } from './schema.ts';

const city = z.enum(['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai']);
const cuisine = z.enum([
  'South Indian', 'Chinese', 'Biryani', 'Street Food', 'Healthy',
  'Desserts', 'North Indian', 'Seafood',
]);
const restaurantId = z.string().regex(/^R\d{3}$/);
const rating = z.number().min(0).max(5);
const restaurant = z.strictObject({
  id: restaurantId,
  name: z.string().min(1),
  city,
  cuisine,
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating,
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
});
const dish = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: restaurantId,
  name: z.string().min(1),
  veg_type: z.enum(vegType.enumValues),
  jain_friendly: z.boolean(),
  spice_level: z.int().min(0).max(5),
  allergens: z.array(z.enum(['gluten','tree_nut','peanut','soy','dairy','egg','shellfish'])),
  price: z.int().positive(),
  prep_minutes: z.int().positive(),
  rating,
});

function load(file: string): unknown {
  return JSON.parse(readFileSync(`data/twiggy_genie_v1/${file}.json`, 'utf8'));
}

async function seed() {
  const venues = z.array(restaurant).length(120).parse(load('restaurants')).map(
    ({ description, ...r }) => ({
      ...r,
      safe_description: `${r.cuisine} in ${r.city}.`,
      raw_description: description,
    }),
  );
  const menu = z.array(dish).length(3000).parse(load('dishes')).map(d => ({
    ...d,
    derived_allergens: /^Fish Fry\b/i.test(d.name) ? ['fish'] : [],
  }));
  for (const rows of [venues, menu]) {
    if (new Set(rows.map(r => r.id)).size !== rows.length) throw new Error('Duplicate dataset ID');
  }
  const centres = city.options.map(name => {
    const group = venues.filter(r => r.city === name);
    if (!group.length) throw new Error('Missing city');
    return {
      name,
      lat: group.reduce((sum, r) => sum + r.lat, 0) / group.length,
      lng: group.reduce((sum, r) => sum + r.lng, 0) / group.length,
    };
  });

  await db.transaction(async tx => {
    await tx.insert(cities).values(centres).onConflictDoNothing();
    await tx.insert(restaurants).values(venues).onConflictDoNothing();
    await tx.insert(dishes).values(menu).onConflictDoNothing();
  });
  console.log(`Seed complete: ${centres.length} cities, ${venues.length} restaurants, ${menu.length} dishes.`);
}

try {
  await seed();
} catch (error) {
  // Database exceptions can contain query parameters, including the original descriptions.
  const detail = error instanceof z.ZodError ? error.issues[0]?.path.join('.') : undefined;
  console.error(detail ? `Invalid dataset field: ${detail}` : 'Seed failed. Check dataset and database migrations.');
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
