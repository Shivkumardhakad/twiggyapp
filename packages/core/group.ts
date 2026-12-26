import {createHash,randomBytes} from 'node:crypto';
import {z} from 'zod';
import {sql,fail} from './sql.ts';
import {lock} from './commerce.ts';
import {notify} from './live.ts';

const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
export async function invite(user:string){
  const token=randomBytes(32).toString('hex');
  await sql.begin(async tx=>{
    const c=await lock(tx,user);
    await tx`insert into group_invites(cart_id,token_hash,expires_at)
      values(${c.id},${digest(token)},now()+interval '15 minutes')`;
  });
  return {token};
}
export async function join(user:string,raw:unknown){
  const hash=digest(z.string().regex(/^[a-f0-9]{64}$/).parse(raw));
  const owner=await sql.begin(async tx=>{
    const [cart]=await tx`select c.id,c.user_id from carts c join group_invites i on i.cart_id=c.id
      where i.token_hash=${hash} and c.status='active' and c.user_id<>${user} for update of c`;
    if(!cart)fail('INVITE_INVALID');
    const [guest]=await tx`select user_id from profiles where user_id=${user} for update`;
    if(!guest)fail('INVALID_PROFILE');
    const occupied=await tx`select 1 from group_invites g join carts c on c.id=g.cart_id
      where g.guest_id=${user} and c.status='active' and g.left_at is null`;
    if(occupied.length)fail('INVITE_INVALID');
    const used=await tx`update group_invites set guest_id=${user} where token_hash=${hash}
      and guest_id is null and expires_at>clock_timestamp() returning cart_id`;
    if(!used.length)fail('INVITE_INVALID');
    return String(cart.user_id);
  });
  notify(owner,'cart');
  return {joined:true};
}
export async function leave(user:string){
  const owner=await sql.begin(async tx=>{
    const [cart]=await tx`select c.id,c.user_id from carts c join group_invites i on i.cart_id=c.id
      where i.guest_id=${user} and i.left_at is null and c.status='active' for update of c`;
    if(!cart)fail('NOT_FOUND');
    await tx`update group_invites set left_at=now() where cart_id=${cart.id} and guest_id=${user} and left_at is null`;
    return String(cart.user_id);
  });
  notify(owner,'cart');
  return {joined:false};
}
