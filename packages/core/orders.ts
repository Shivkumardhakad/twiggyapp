import { createHash } from 'node:crypto';
import { z } from 'zod';
import {notify} from './live.ts';
import {sql,fail,Refusal,type Tx} from './sql.ts';
import {lock,snapshot,checkCart,type Cart} from './commerce.ts';

export const previewInput=z.strictObject({max_total:z.int32().nonnegative().nullish()});
export const placeInput=z.strictObject({confirmation_id:z.string(),reconfirm_total:z.int32().optional()});
export const cancelInput=z.strictObject({order_id:z.uuid()});
export const trackInput=cancelInput.partial();
const speed=z.coerce.number().positive().parse(process.env.SIM_SPEED||1);

async function inspect(tx:Tx,c:Cart){
  const cart=await snapshot(tx,c);
  const {items,total,rules}=cart;
  if(!items.length)fail('CART_EMPTY');
  const reason=checkCart(rules,items);
  if(reason)fail(reason);
  if(rules.max_total!=null&&total>rules.max_total)fail('OVER_LIMIT','Reduce the cart total.');
  const reasons=[];
  if(total>2000)reasons.push('HIGH_TOTAL');
  if(rules.max_total==null&&rules.default_budget!=null&&total>rules.default_budget)reasons.push('ABOVE_BUDGET');
  if(rules.unverified_allergens.length)reasons.push('UNVERIFIED_ALLERGEN');
  const hash=createHash('sha256').update(JSON.stringify([c.address,c.lat,c.lng,c.guests,rules,
    items.map(i=>[i.id,i.name,i.quantity,i.price,i.restaurant_id])])).digest('hex');
  return {cart,reasons,hash};
}

export async function preview(user:string,data:unknown){
  const input=previewInput.parse(data);
  const result=await sql.begin(async tx=>{
    const c=await lock(tx,user,input);
    try {
      const {cart,reasons,hash}=await inspect(tx,c);
      await tx`update confirmations set invalidated_at=now() where cart_id=${c.id} and invalidated_at is null and used_at is null`;
      const [row]=await tx`insert into confirmations(user_id,cart_id,cart_hash,total,reconfirm_reasons,expires_at)
        values(${user},${c.id},${hash},${cart.total},${reasons},now()+interval '10 minutes') returning id,expires_at`;
      return {...cart,address:c.address,confirmation_id:String(row.id),expires_at:row.expires_at,
        needs_reconfirm:reasons.length>0,reconfirm_reasons:reasons};
    }catch(e){if(e instanceof Refusal)return e;throw e}
  });
  if(result instanceof Refusal)throw result;
  return result;
}

let wake:(()=>void)|undefined;
export async function place(user:string,data:unknown){
  const input=placeInput.parse(data);
  const id=input.confirmation_id;
  if(!z.uuid().safeParse(id).success)fail('CONFIRMATION_INVALID');
  const order=await sql.begin(async tx=>{
    const c=await lock(tx,user);
    const [p]=await tx`select *,expires_at<=clock_timestamp() as expired from confirmations
      where id=${id} and user_id=${user} for update`;
    if(!p||p.invalidated_at)fail('CONFIRMATION_INVALID');
    if(p.used_at)fail('CONFIRMATION_USED');
    if(p.expired)fail('CONFIRMATION_EXPIRED');
    if(p.cart_id!==c.id)fail('CART_CHANGED');
    const {cart,hash,reasons}=await inspect(tx,c);
    if(p.cart_hash!==hash||cart.total!==p.total)fail('CART_CHANGED');
    if(reasons.length&&(!p.reconfirm_requested_at||input.reconfirm_total!==cart.total)){
      await tx`update confirmations set reconfirm_requested_at=now() where id=${id}`;
      return null;
    }
    const used=await tx`update confirmations set used_at=clock_timestamp()
      where id=${id} and used_at is null and expires_at>clock_timestamp() returning id`;
    if(!used.length)fail('CONFIRMATION_EXPIRED');
    const [o]=await tx`insert into orders(user_id,confirmation_id,address,total,next_transition_at,prep_minutes,travel_minutes)
      values(${user},${id},${c.address},${cart.total},now()+interval '15 seconds',
        ${cart.eta_minutes-cart.travel_minutes},${cart.travel_minutes}) returning id,status,total`;
    for(const d of cart.items)await tx`insert into order_items(order_id,dish_id,name,price,quantity)
      values(${o.id},${d.id},${d.name},${d.price},${d.quantity})`;
    await tx`insert into order_events(order_id,status) values(${o.id},'PLACED')`;
    await tx`update carts set status='closed' where id=${c.id}`;
    return {guests:c.guests,receipt:{...o,id:String(o.id),order_id:String(o.id),total:cart.total,status:String(o.status)}};
  });
  if(!order)fail('RECONFIRM_REQUIRED','Ask again and send the exact reconfirm_total.');
  notify(user,'order');
  for(const guest of order.guests)notify(guest,'cart');
  wake?.();
  return order.receipt;
}
export async function history(user:string){
  return sql`select id as order_id,total,status,created_at from orders where user_id=${user} order by created_at desc`;
}
export async function track(user:string,id?:string){
  const [order]=await sql`select id as order_id,status,address,total,created_at from orders
    where user_id=${user} and ${id?sql`id=${id}`:sql`true`} order by created_at desc limit 1`;
  if(!order)fail('NOT_FOUND');
  const items=await sql`select dish_id,name,price,quantity from order_items where order_id=${order.order_id}`;
  const timeline=await sql`select status,created_at from order_events where order_id=${order.order_id} order by created_at`;
  return {...order,status:String(order.status),items,timeline};
}

async function transition(tx:Tx,id:string,status:string,delay:number|null){
  const [o]=await tx`update orders set status=${status},
    next_transition_at=next_transition_at+${delay}::double precision*interval '1 second'
    where id=${id} returning id as order_id,status,total,user_id`;
  await tx`insert into order_events(order_id,status) values(${id},${status})`;
  return o;
}
export async function cancel(user:string,id:string){
  const result=await sql.begin(async tx=>{
    const [o]=await tx`select status from orders where id=${id} and user_id=${user} for update`;
    if(!o)fail('NOT_FOUND');
    if(!['PLACED','ACCEPTED'].includes(o.status))fail('CANNOT_CANCEL');
    return transition(tx,id,'CANCELLED',null);
  });
  wake?.();
  notify(user,'order');
  return {order_id:result.order_id,status:result.status,total:result.total};
}
export async function advance(id:string){
  const row=await sql.begin(async tx=>{
    const [o]=await tx`select * from orders where id=${id} and next_transition_at<=now() for update`;
    if(!o)return;
    switch(o.status){
      case 'PLACED':return transition(tx,id,'ACCEPTED',45);
      case 'ACCEPTED':return transition(tx,id,'PREPARING',o.prep_minutes*60/speed);
      case 'PREPARING':return transition(tx,id,'OUT_FOR_DELIVERY',o.travel_minutes*60/speed);
      case 'OUT_FOR_DELIVERY':return transition(tx,id,'DELIVERED',null);
    }
  });
  if(row)notify(row.user_id,'order');
}

export async function simulator(){
  let timer:NodeJS.Timeout|undefined;
  let generation=0;
  async function schedule(){
    const current=++generation;
    clearTimeout(timer);
    timer=undefined;
    while(current===generation){
      const [o]=await sql`select id,extract(epoch from next_transition_at-clock_timestamp())*1000 as delay
        from orders where next_transition_at is not null order by next_transition_at limit 1`;
      if(!o||current!==generation)return;
      if(Number(o.delay)>0){
        timer=setTimeout(resume,Math.ceil(Number(o.delay)));
        return;
      }
      await advance(o.id);
    }
  }
  function resume(){void schedule().catch(()=>{console.error('Simulator scheduling failed');process.exitCode=1})}
  wake=resume;
  await schedule();
  return Object.assign(()=>{generation++;clearTimeout(timer);wake=undefined},{scheduled:!!timer});
}

// Form-capable clients ask the human directly. The first placement attempt
// still performs the normal locked checks and records the second-yes gate.
export async function approval(user:string,data:unknown){
  const input=placeInput.parse(data);
  const id=input.confirmation_id;
  if(!z.uuid().safeParse(id).success)return;
  const [row]=await sql`select total,reconfirm_requested_at from confirmations where id=${id} and user_id=${user}
    and total>2000 and used_at is null and invalidated_at is null and expires_at>now()`;
  if(!row)return;
  if(!row.reconfirm_requested_at){
    try{await place(user,{confirmation_id:id})}
    catch(e){if(!(e instanceof Refusal&&e.code==='RECONFIRM_REQUIRED'))throw e}
  }
  return {key:'approve_'+id,id,total:Number(row.total),message:'Approve this simulated order for ₹'+row.total+'?'};
}
export function approvedInput(prompt:NonNullable<Awaited<ReturnType<typeof approval>>>,accepted:unknown){
  if(accepted!==true)fail('RECONFIRM_REQUIRED','Approval declined. No order was placed.');
  return {confirmation_id:prompt.id,reconfirm_total:prompt.total};
}
