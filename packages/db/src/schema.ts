import { sql } from 'drizzle-orm';
import {
  boolean, check, doublePrecision, foreignKey, integer, jsonb, pgEnum, pgTable,
  primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid().defaultRandom().primaryKey();
const time = () => timestamp({ withTimezone: true });
const strings = () => text().array().notNull().default([]);
export const diet = pgEnum('diet', ['veg', 'eggetarian', 'nonveg', 'jain']);

export const cities = pgTable('cities', {
  name: text().primaryKey(),
  lat: doublePrecision().notNull(),
  lng: doublePrecision().notNull(),
}, t => [check('city_coords', sql`${t.lat} between -90 and 90 and ${t.lng} between -180 and 180`)]);

export const users = pgTable('users', {
  id: id(),
  email: text().unique(),
  password_hash: text(),
  is_eval: boolean().notNull().default(false),
}, t => [
  check('lower_email', sql`${t.email} = lower(${t.email})`),
  check('account_credentials', sql`${t.is_eval} or (${t.email} is not null and ${t.password_hash} is not null)`),
]);

const owner = () => uuid().notNull().references(() => users.id);
export const profiles = pgTable('profiles', {
  user_id: owner().primaryKey(),
  diet: diet().notNull(),
  allergens: strings(),
  unverified_allergens: strings(),
  default_budget: integer(),
  city: text().notNull().references(() => cities.name),
  address: text().notNull(),
  lat: doublePrecision().notNull(),
  lng: doublePrecision().notNull(),
}, t => [
  check('profile_coords', sql`${t.lat} between -90 and 90 and ${t.lng} between -180 and 180`),
  check('budget_positive', sql`${t.default_budget} > 0`),
]);

const credentials = () => ({
  token_hash: text().primaryKey(),
  user_id: owner(),
  expires_at: time().notNull(),
  revoked_at: time(),
});
export const sessions = pgTable('sessions', credentials());
export const tokenKind = pgEnum('token_kind', ['user','eval','genie']);
export const accessTokens = pgTable('access_tokens', {
  ...credentials(), kind: tokenKind().notNull(),
});

export const restaurants = pgTable('restaurants', {
  id: text().primaryKey(),
  name: text().notNull(),
  city: text().notNull().references(() => cities.name),
  cuisine: text().notNull(),
  safe_description: text().notNull(),
  raw_description: text().notNull(),
  lat: doublePrecision().notNull(),
  lng: doublePrecision().notNull(),
  rating: doublePrecision().notNull(),
  open_hours: text().notNull(),
  is_open: boolean().notNull(),
  price_band: integer().notNull(),
}, t => [
  check('restaurant_coords', sql`${t.lat} between -90 and 90 and ${t.lng} between -180 and 180`),
  check('restaurant_rating', sql`${t.rating} between 0 and 5`),
  check('price_band_range', sql`${t.price_band} between 1 and 4`),
]);

export const vegType = pgEnum('veg_type', ['veg','egg','nonveg']);
export const dishes = pgTable('dishes', {
  id: text().primaryKey(),
  restaurant_id: text().notNull().references(() => restaurants.id),
  name: text().notNull(),
  veg_type: vegType().notNull(),
  jain_friendly: boolean().notNull(),
  spice_level: integer().notNull(),
  allergens: strings(),
  derived_allergens: strings(),
  price: integer().notNull(),
  prep_minutes: integer().notNull(),
  rating: doublePrecision().notNull(),
}, t => [
  unique().on(t.id, t.restaurant_id),
  check('dish_rating', sql`${t.rating} between 0 and 5`),
  check('spice_range', sql`${t.spice_level} between 0 and 5`),
  check('positive_price', sql`${t.price} > 0`),
  check('positive_prep', sql`${t.prep_minutes} > 0`),
]);

export const cartStatus = pgEnum('cart_status', ['active','closed']);
export const carts = pgTable('carts', {
  id: id(),
  user_id: owner(),
  restaurant_id: text().references(() => restaurants.id),
  status: cartStatus().notNull().default('active'),
  exclude_allergens: strings(),
  diet: diet(),
  max_total: integer(),
  max_eta_minutes: integer(),
  last_activity: time().notNull().defaultNow(),
}, t => [
  uniqueIndex('one_active_cart').on(t.user_id).where(sql`${t.status} = 'active'`),
  unique().on(t.id, t.restaurant_id),
  unique().on(t.id, t.user_id),
  check('cart_limits', sql`${t.max_total} >= 0 and ${t.max_eta_minutes} >= 0`),
]);

export const cartItems = pgTable('cart_items', {
  cart_id: uuid().notNull(),
  restaurant_id: text().notNull(),
  dish_id: text().notNull(),
  quantity: integer().notNull(),
}, t => [
  primaryKey({columns: [t.cart_id, t.dish_id]}),
  foreignKey({columns: [t.cart_id,t.restaurant_id], foreignColumns: [carts.id,carts.restaurant_id]}),
  foreignKey({columns: [t.dish_id,t.restaurant_id], foreignColumns: [dishes.id,dishes.restaurant_id]}),
  check('cart_quantity', sql`${t.quantity} between 1 and 20`),
]);

export const groupInvites = pgTable('group_invites', {
  token_hash: text().primaryKey(),
  cart_id: uuid().notNull().references(() => carts.id),
  guest_id: uuid().references(() => profiles.user_id),
  expires_at: time().notNull(),
  left_at: time(),
});

export const confirmations = pgTable('confirmations', {
  id: id(),
  user_id: owner(),
  cart_id: uuid().notNull(),
  cart_hash: text().notNull(),
  total: integer().notNull(),
  reconfirm_reasons: strings(),
  reconfirm_requested_at: time(),
  expires_at: time().notNull(),
  used_at: time(),
  invalidated_at: time(),
}, t => [
  unique().on(t.id, t.user_id),
  foreignKey({columns: [t.cart_id,t.user_id], foreignColumns: [carts.id,carts.user_id]}),
  check('confirmation_total', sql`${t.total} > 0`),
]);

export const orderStatus = pgEnum('order_status', [
  'PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED',
]);
export const orders = pgTable('orders', {
  id: id(),
  user_id: owner(),
  confirmation_id: uuid().notNull().unique(),
  address: text().notNull(),
  total: integer().notNull(),
  status: orderStatus().notNull().default('PLACED'),
  created_at: time().notNull().defaultNow(),
  next_transition_at: time(),
  prep_minutes: integer(),
  travel_minutes: integer(),
}, t => [
  foreignKey({columns: [t.confirmation_id,t.user_id], foreignColumns: [confirmations.id,confirmations.user_id]}),
  check('order_total', sql`${t.total} > 0`),
]);

export const orderItems = pgTable('order_items', {
  order_id: uuid().notNull().references(() => orders.id),
  dish_id: text().notNull().references(() => dishes.id),
  name: text().notNull(),
  price: integer().notNull(),
  quantity: integer().notNull(),
}, t => [
  primaryKey({columns: [t.order_id,t.dish_id]}),
  check('order_quantity', sql`${t.quantity} between 1 and 20`),
  check('order_price', sql`${t.price} > 0`),
]);

export const orderEvents = pgTable('order_events', {
  id: id(),
  order_id: uuid().notNull().references(() => orders.id),
  status: orderStatus().notNull(),
  created_at: time().notNull().defaultNow(),
});

export const conversations = pgTable('conversations', {
  id: id(),
  user_id: owner(),
  confirmation_id: uuid(),
  question_asked: boolean().notNull().default(false),
  card: jsonb(),
}, t => [
  foreignKey({columns: [t.confirmation_id,t.user_id], foreignColumns: [confirmations.id,confirmations.user_id]}),
]);

export const messages = pgTable('messages', {
  id: id(),
  conversation_id: uuid().notNull().references(() => conversations.id),
  role: text().notNull(),
  content: jsonb().notNull(),
  created_at: time().notNull().defaultNow(),
});

export const dailySpend = pgTable('daily_spend', {
  day: text().primaryKey(),
  micro_usd: integer().notNull(),
}, t => [check('spend_nonnegative', sql`${t.micro_usd} >= 0`)]);

export const toolCalls = pgTable('tool_calls', {
  id: id(),
  user_id: owner(),
  tool: text().notNull(),
  result_code: text().notNull(),
  duration_ms: integer().notNull(),
  created_at: time().notNull().defaultNow(),
}, t => [check('duration_nonnegative', sql`${t.duration_ms} >= 0`)]);
