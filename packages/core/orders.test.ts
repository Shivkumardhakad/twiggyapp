import {expect,it} from 'vitest';
import {sql,fixture} from './fixture.ts';
import {edit,view} from './commerce.ts';
import {preview,place,cancel,track,simulator,advance} from './orders.ts';
async function setup(){
  const u=await fixture();
  await edit(u,{dish_id:'D0001'});
  const {confirmation_id}=await preview(u,{});
  return {u,confirmation_id};
}
it('rejects fabricated, foreign, replaced, expired and reused confirmations',async()=>{
  const {u,confirmation_id}=await setup();
  const other=await fixture();
  for(const [user,id] of [[u,crypto.randomUUID()],[other,confirmation_id]]){
    await expect(place(user,{confirmation_id:id})).rejects.toMatchObject({code:'CONFIRMATION_INVALID'});
  }
  const p=await preview(u,{});
  await expect(place(u,{confirmation_id})).rejects.toMatchObject({code:'CONFIRMATION_INVALID'});
  await sql`update confirmations set expires_at=now() where id=${p.confirmation_id}`;
  await expect(place(u,{confirmation_id:p.confirmation_id})).rejects.toMatchObject({code:'CONFIRMATION_EXPIRED'});
  const id=(await preview(u,{})).confirmation_id;
  const order=await place(u,{confirmation_id:id});
  await expect(place(u,{confirmation_id:id})).rejects.toMatchObject({code:'CONFIRMATION_USED'});
  await expect(track(other,order.id)).rejects.toMatchObject({code:'NOT_FOUND'});
  await expect(cancel(other,order.id)).rejects.toMatchObject({code:'NOT_FOUND'});
});
it('rechecks prices, address, profile, restaurant and edits',async()=>{
  const {u,confirmation_id}=await setup();
  const attempt=()=>place(u,{confirmation_id});
  await sql`update dishes set price=344 where id='D0001'`;
  await expect(attempt()).rejects.toMatchObject({code:'CART_CHANGED'});
  await sql`update dishes set price=343 where id='D0001'`;
  await sql`update profiles set address='changed' where user_id=${u}`;
  await expect(attempt()).rejects.toMatchObject({code:'CART_CHANGED'});
  await sql`update profiles set address='test',allergens=array['milk'] where user_id=${u}`;
  await sql`update dishes set allergens=array['dairy'] where id='D0001'`;
  await expect(attempt()).rejects.toMatchObject({code:'ALLERGEN_BLOCKED'});
  await sql`update dishes set allergens='{}' where id='D0001'`;
  await sql`update restaurants set is_open=false where id='R001'`;
  await expect(attempt()).rejects.toMatchObject({code:'RESTAURANT_CLOSED'});
  await sql`update restaurants set is_open=true where id='R001'`;
  await edit(u,{dish_id:'D0001'});
  await expect(attempt()).rejects.toMatchObject({code:'CART_CHANGED'});
  await expect(preview(u,{max_total:300})).rejects.toMatchObject({code:'OVER_LIMIT'});
  expect((await view(u)).rules.max_total).toBe(300);
});
it('requires two attempts with exact reconfirmation above 2000',async()=>{
  for(const price of [2000,2001]){
    await sql`update dishes set price=${price} where id='D0001'`;
    const {u,confirmation_id}=await setup();
    if(price>2000){
      for(const reconfirm_total of [2001,1999])
        await expect(place(u,{confirmation_id,reconfirm_total})).rejects.toMatchObject({code:'RECONFIRM_REQUIRED'});
    }
    expect((await place(u,{confirmation_id,...(price>2000?{reconfirm_total:price}:{})})).total).toBe(price);
  }
  await sql`update dishes set price=343 where id='D0001'`;
});
it('serializes twenty placements and prevents a concurrent unseen edit',async()=>{
  const {u,confirmation_id}=await setup();
  // Hold an edit open to see where the placements actually wait. A unique index
  // alone could mask a missing cart lock in a final row-count assertion.
  let waiting='';
  let attempts!:Promise<PromiseSettledResult<Awaited<ReturnType<typeof place>>>[]>;
  await sql.begin(async tx=>{
    await tx`select id from carts where user_id=${u} for update`;
    attempts=Promise.allSettled(Array.from({length:20},()=>place(u,{confirmation_id})));
    await tx`select pg_sleep(0.6)`;
    const rows=await tx`select query from pg_stat_activity where datname=current_database()
      and wait_event_type='Lock' and pid<>pg_backend_pid()`;
    waiting=rows.map(r=>r.query).join(' ');
  });
  const results=await attempts;
  expect(waiting).toMatch(/select .*from carts .*for update/i);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  for(const r of results)if(r.status==='rejected')expect(['CONFIRMATION_USED','CART_CHANGED']).toContain(r.reason.code);
  expect(await sql`select id from orders where user_id=${u}`).toHaveLength(1);
  const next=await setup();
  await Promise.allSettled([place(next.u,{confirmation_id:next.confirmation_id}),edit(next.u,{dish_id:'D0001'})]);
  const rows=await sql`select total from orders where user_id=${next.u}`;
  expect(rows.every(r=>r.total===343)).toBe(true);
  const cart=await view(next.u);
  expect(cart.total+rows.reduce((sum,r)=>sum+r.total,0)).toBe(686);
},30000);
it('recovers due transitions, sleeps when idle and locks cancellation',async()=>{
  const {u,confirmation_id}=await setup();
  const order=await place(u,{confirmation_id});
  await sql`update orders set next_transition_at=null where id!=${order.id}`;
  await sql`update orders set next_transition_at=now() where id=${order.id}`;
  const stop=await simulator();
  stop();
  expect((await track(u,order.id)).status).toBe('ACCEPTED');
  await sql`update orders set next_transition_at=now() where id=${order.id}`;
  await Promise.allSettled([advance(order.id),cancel(u,order.id)]);
  const result=await track(u,order.id);
  expect(['CANCELLED','PREPARING']).toContain(result.status);
  expect(result.timeline).toHaveLength(3);
  await sql`update orders set next_transition_at=null`;
  const idle=await simulator();
  expect(idle.scheduled).toBe(false);
  idle();
});
