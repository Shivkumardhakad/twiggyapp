import {EventEmitter} from 'node:events';
import {conversation} from './conversation.ts';
import {sql} from './sql.ts';
import {view} from './commerce.ts';

const bus=new EventEmitter();
type Kind='cart'|'order';
export function changes(user:string,listener:(kind:Kind)=>void){
  bus.on(user,listener);
  return ()=>{bus.off(user,listener)};
}
export function notify(user:string,kind:Kind){bus.emit(user,kind)}
export async function events(user:string,last?:string){
  return sql`select e.id,e.status,e.order_id,e.created_at from order_events e join orders o on o.id=e.order_id
    where o.user_id=${user} and e.created_at>=coalesce((select created_at from order_events where id=${last??null}),'-infinity')
    and e.id is distinct from ${last??null}::uuid order by e.created_at`;
}
export async function webState(user:string){
  const state=await conversation(user);
  const cart=await view(user);
  const orders=await sql`select id as order_id,status,total,created_at from orders where user_id=${user} order by created_at desc limit 10`;
  const rules=await sql`select diet,exclude_allergens,max_total,max_eta_minutes from carts where user_id=${user} and status='active'`;
  const joined=await sql`select 1 from group_invites i join carts c on c.id=i.cart_id
    where i.guest_id=${user} and i.left_at is null and c.status='active'`;
  return {...state,cart,orders,overrides:rules[0],joined:joined.length>0,guests:cart.rules.guest_count};
}
