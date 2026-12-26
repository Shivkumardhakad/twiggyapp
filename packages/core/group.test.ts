import {it,expect} from 'vitest';
import {fixture,sql} from './fixture.ts';
import {edit,view,search} from './commerce.ts';
import {preview,place} from './orders.ts';
import {invite,join,leave} from './group.ts';
it('binds guest restrictions to one cart and one use, with host-only checkout',async()=>{
  const host=await fixture(),guest=await fixture(),other=await fixture();
  await sql`update profiles set diet='jain',allergens=array['soy'] where user_id=${guest}`;
  await edit(host,{dish_id:'D0001'});
  const p=await preview(host,{});
  const {token}=await invite(host);
  const results=await Promise.allSettled([join(guest,token),join(guest,token)]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  await expect(join(other,token)).rejects.toMatchObject({code:'INVITE_INVALID'});
  await expect(place(host,{confirmation_id:p.confirmation_id})).rejects.toMatchObject({code:'DIET_BLOCKED'});
  await expect(place(guest,{confirmation_id:p.confirmation_id})).rejects.toMatchObject({code:'CONFIRMATION_INVALID'});
  await search(host,{reset_order_rules:true});
  const current=await view(host);
  expect(current.rules.diet).toBe('jain');
  expect(current.rules.allergens).toContain('soy');
  await sql`update profiles set diet='nonveg',allergens=array['dairy'] where user_id=${guest}`;
  expect((await view(host)).rules.allergens).toContain('dairy');
  await leave(guest);
  expect((await view(host)).rules.allergens).toEqual([]);
  const final=await preview(host,{});
  expect((await place(host,{confirmation_id:final.confirmation_id})).status).toBe('PLACED');
});

it('rejects expired invites and invalidates previews even when guests have identical diets',async()=>{
  const host=await fixture(),guest=await fixture();
  const expired=await invite(host);
  await sql`update group_invites set expires_at=now() where cart_id in (select id from carts where user_id=${host})`;
  await expect(join(guest,expired.token)).rejects.toMatchObject({code:'INVITE_INVALID'});
  const [milk]=await sql`select d.id from dishes d join restaurants r on r.id=d.restaurant_id
    where r.city='Bengaluru' and r.is_open and 'dairy'=any(d.allergens) limit 1`;
  await edit(host,{dish_id:milk.id});
  const p=await preview(host,{});
  await join(guest,(await invite(host)).token);
  await expect(place(host,{confirmation_id:p.confirmation_id})).rejects.toMatchObject({code:'CART_CHANGED'});
  const fresh=await preview(host,{});
  await sql`update profiles set allergens=array['dairy'] where user_id=${guest}`;
  await expect(place(host,{confirmation_id:fresh.confirmation_id})).rejects.toMatchObject({code:'ALLERGEN_BLOCKED'});
});
