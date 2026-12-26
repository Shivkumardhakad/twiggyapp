import {argon2,randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {z} from 'zod';
import {sql,fail,type Tx} from './sql.ts';
import {diets,allergens,normalize,known} from './commerce.ts';
import {notify} from './live.ts';

const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const random=()=>randomBytes(32).toString('hex');
const profileInput=z.strictObject({
  city:z.string().trim().min(1).max(80),diet:diets,allergens:allergens.default([]),
  budget:z.int32().positive().nullish(),address:z.string().trim().min(1).max(500).optional(),
  lat:z.number().min(-90).max(90).optional(),lng:z.number().min(-180).max(180).optional(),
});
const credentials=z.strictObject({email:z.email().max(254).toLowerCase(),password:z.string().min(8).max(256)});
const attempts=new Map<string,{count:number,until:number}>();
export function limit(key:string,max:number,ms:number){
  const now=Date.now();
  if(attempts.size>1000)for(const [k,v] of attempts)if(v.until<=now)attempts.delete(k);
  let entry=attempts.get(key);
  if(!entry||entry.until<=now){
    entry={count:0,until:now+ms};
    attempts.set(key,entry);
  }
  if(++entry.count>max)fail('RATE_LIMITED');
}
async function save(tx:Tx,id:string,p:z.infer<typeof profileInput>){
  const [city]=await tx`select * from cities where lower(name)=lower(${p.city})`;
  if(!city||(p.lat==null)!==(p.lng==null))fail('INVALID_PROFILE');
  const all=normalize(p.allergens);
  const fields={city:city.name,address:p.address??city.name,lat:p.lat??city.lat,lng:p.lng??city.lng,
    diet:p.diet,allergens:all.filter(a=>known.includes(a)),unverified_allergens:all.filter(a=>!known.includes(a)),default_budget:p.budget??null};
  await tx`insert into profiles (user_id,city,address,lat,lng,diet,allergens,unverified_allergens,default_budget)
    values (${id},${fields.city},${fields.address},${fields.lat},${fields.lng},${fields.diet},${fields.allergens},${fields.unverified_allergens},${fields.default_budget})
    on conflict(user_id) do update set city=excluded.city,address=excluded.address,lat=excluded.lat,lng=excluded.lng,
    diet=excluded.diet,allergens=excluded.allergens,unverified_allergens=excluded.unverified_allergens,default_budget=excluded.default_budget`;
  return fields;
}
export async function profile(user:string){
  const [row]=await sql`select city,address,lat,lng,diet,allergens,unverified_allergens,default_budget from profiles where user_id=${user}`;
  return row??null;
}
export async function setProfile(user:string,data:unknown){
  const p=profileInput.extend({address:profileInput.shape.address.unwrap()}).parse(data);
  const profile=await sql.begin(tx=>save(tx,user,p));
  const [host]=await sql`select c.user_id from group_invites i join carts c on c.id=i.cart_id
    where i.guest_id=${user} and i.left_at is null and c.status='active'`;
  if(host)notify(host.user_id,'cart');
  return profile;
}
async function issue(tx:Tx,user:string,kind:'user'|'eval'|'genie'){
  const token=random();
  await tx`insert into access_tokens(token_hash,user_id,kind,expires_at) values
    (${hash(token)},${user},${kind},now()+${kind==='genie'?'15 minutes':'90 days'}::interval)`;
  return {token};
}
export function createToken(user:string,kind:'user'|'genie'='user'){
  return sql.begin(tx=>issue(tx,user,kind));
}
export function evalToken(data:unknown){
  const p=profileInput.pick({city:true,diet:true,allergens:true,budget:true}).parse(data);
  return sql.begin(async tx=>{
    const [u]=await tx`insert into users(is_eval) values(true) returning id`;
    await save(tx,u.id,p);
    return issue(tx,u.id,'eval');
  });
}
export function tokens(user:string){
  return sql`select left(token_hash,20) as id,expires_at from access_tokens where user_id=${user}
    and kind='user' and revoked_at is null and expires_at>now()`;
}
export async function revoke(user:string,id:string){
  await sql`update access_tokens set revoked_at=now() where user_id=${user} and kind='user' and left(token_hash,20)=${id}`;
  return {ok:true};
}
export async function verify(token:string,web=false){
  if(!/^[0-9a-f]{64}$/.test(token))return;
  const [row]=await sql`select user_id,expires_at from ${sql(web?'sessions':'access_tokens')}
    where token_hash=${hash(token)} and expires_at>now() and revoked_at is null`;
  if(row)return {token,clientId:String(row.user_id),scopes:[],expiresAt:Math.floor(row.expires_at.getTime()/1000)};
}
export async function logout(token:string){
  await sql`update sessions set revoked_at=now() where token_hash=${hash(token)}`;
}
const derive=(message:string,nonce:string)=>promisify(argon2)('argon2id',{message,nonce,parallelism:2,memory:19456,passes:2,tagLength:32});
export async function login(data:unknown,signup:boolean,ip:string){
  const {email,password}=credentials.parse(data);
  limit('ip:'+ip,30,60000);
  limit('email:'+email,8,60000);
  const [existing]=await sql`select id,password_hash from users where email=${email} and not is_eval`;
  const salt=existing?.password_hash.split(':')[0]??random();
  const key=await derive(password,salt);
  let user=existing?.id;
  if(signup){
    const [row]=await sql`insert into users(email,password_hash) values(${email},${salt+':'+key.toString('hex')})
      on conflict do nothing returning id`;
    if(!row)fail('ACCOUNT_EXISTS');
    user=row.id;
  }else if(!existing||!timingSafeEqual(key,Buffer.from(existing.password_hash.split(':')[1],'hex')))fail('UNAUTHORIZED');
  const token=random();
  await sql`insert into sessions(token_hash,user_id,expires_at) values(${hash(token)},${user},now()+interval '30 days')`;
  return token;
}
