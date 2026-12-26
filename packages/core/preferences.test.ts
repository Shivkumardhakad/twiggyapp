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
