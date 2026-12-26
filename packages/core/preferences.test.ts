import {expect,it} from 'vitest';
import {fixture,sql} from './fixture.ts';
import {edit,search} from './commerce.ts';
import {place,preview} from './orders.ts';
it('ranks a personal usual and reapplies the current profile',async()=>{
  const u=await fixture();
  await edit(u,{dish_id:'D0001'});
  const {confirmation_id}=await preview(u,{});
  await place(u,{confirmation_id});
  const query={sort_by:'usual',previously_ordered:true};
  const found=await search(u,query);
  expect(found.restaurants?.[0].dishes[0]).toMatchObject({id:'D0001',ordered:1});
  expect((await search(await fixture(),query)).restaurants).toBeUndefined();
  await sql`update profiles set diet='jain' where user_id=${u}`;
  expect((await search(u,query)).restaurants).toBeUndefined();
});
it('uses the meal window in India without treating open hours as authority',async()=>{
  const {meal}=await import('./commerce.ts');
  expect(meal(new Date('2026-01-01T02:00:00Z'))).toBe('breakfast');
  expect(meal(new Date('2026-01-01T07:00:00Z'))).toBe('lunch');
  expect(meal(new Date('2026-01-01T11:00:00Z'))).toBe('snack');
  expect(meal(new Date('2026-01-01T16:00:00Z'))).toBe('dinner');
  const result=await search(await fixture(),{sort_by:'meal'});
  expect(result.restaurants?.length).toBeGreaterThan(0);
  expect(result.restaurants?.every(r=>r.dishes.every(d=>d.is_open))).toBe(true);
});
