import { z } from 'zod';
import {sql,fail,Refusal,type Tx} from './sql.ts';

const aliases:Record<string,string[]> = {
  peanuts:['peanut'],milk:['dairy'],nuts:['peanut','tree_nut'],nut:['peanut','tree_nut'],
  seafood:['shellfish','fish'],kaju:['tree_nut'],cashews:['tree_nut'],cashew:['tree_nut'],
  eggs:['egg'],moongfali:['peanut'],tree_nuts:['tree_nut'],soya:['soy'],
};
export const known=['peanut','dairy','tree_nut','shellfish','fish','soy','egg','gluten'];
export function normalize(values:string[]){
  return [...new Set(values.map(v=>v.trim().toLowerCase().replace(/[ -]+/g,'_'))
    .flatMap(v=>Object.hasOwn(aliases,v)?aliases[v]:[v]))];
}
export const diets=z.enum(['nonveg','eggetarian','veg','jain']);
export const allergens=z.array(z.string().trim().min(1).max(80)).max(50);
const limits={
  exclude_allergens:allergens.nullish(), diet:diets.nullish(),
  max_total:z.int32().nonnegative().nullish(), max_eta_minutes:z.int32().nonnegative().nullish(),
};
export const searchInput=z.strictObject({
  ...limits,query:z.string().max(200).optional(),restaurant_name:z.string().max(150).optional(),
  cuisine:z.enum(['South Indian','Chinese','Biryani','Street Food','Healthy','Desserts','North Indian','Seafood']).optional(),
  min_spice:z.int().min(0).max(5).optional(),max_spice:z.int().min(0).max(5).optional(),
  min_rating:z.number().min(0).max(5).optional(),sort_by:z.enum(['rating','eta','price','usual','meal']).optional(),
  previously_ordered:z.boolean().optional(),reset_order_rules:z.boolean().optional(),
});
const dish_id=z.string().regex(/^D\d{4}$/);
export const addInput=z.strictObject({...limits,dish_id,quantity:z.number().default(1),start_new_cart:z.boolean().optional()});
export const updateInput=z.strictObject({dish_id,quantity:z.number()});
export const menuInput=z.strictObject({restaurant_id:z.string().regex(/^R\d{3}$/)});
type Input=z.infer<typeof searchInput>;
type Profile={city:string,diet:string,allergens:string[]};
type Food={city:string,is_open:boolean,allergens:string[],derived_allergens:string[],veg_type:string,jain_friendly:boolean};
export function checkCart(p:Profile,items:Food[]){
  for(const d of items){
    if(!d.is_open)return 'RESTAURANT_CLOSED';
    if(d.city!==p.city)return 'OUT_OF_AREA';
    if(p.allergens.some(a=>d.allergens.includes(a)||d.derived_allergens.includes(a)))return 'ALLERGEN_BLOCKED';
    if((p.diet==='jain'&&(!d.jain_friendly||d.veg_type!=='veg'))||
      (p.diet==='veg'&&d.veg_type!=='veg')||(p.diet==='eggetarian'&&d.veg_type==='nonveg'))return 'DIET_BLOCKED';
  }
}
type Point={lat:number,lng:number};
export function travel(a:Point,b:Point){
  const rad=Math.PI/180;
  const h=Math.sin((a.lat-b.lat)*rad/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((a.lng-b.lng)*rad/2)**2;
  return Math.ceil(2*6371*Math.asin(Math.sqrt(Math.min(h,1)))*1.3*60/25);
}
function strictest(...values:string[]){
  return diets.options.filter(d=>values.includes(d)).at(-1)??'nonveg';
}
export async function lock(tx:Tx,user:string,input:Input={}){
  await tx`insert into carts(user_id) values(${user}) on conflict do nothing`;
  let [c]=await tx`select *,last_activity<=now()-interval '6 hours' as stale from carts where user_id=${user} and status='active' for update`;
  // A placement may close the row while this statement waits for its lock.
  if(!c){
    await tx`insert into carts(user_id) values(${user}) on conflict do nothing`;
    [c]=await tx`select *,false as stale from carts where user_id=${user} and status='active' for update`;
  }
  if(!c)return fail('CART_CHANGED');
  const [p]=await tx`select * from profiles where user_id=${user} for share`;
  if(!p)return fail('NOT_FOUND');
  const old=c.stale||input.reset_order_rules?{}:c;
  const exclude=normalize([...(old.exclude_allergens??[]),...(input.exclude_allergens??[])]);
  const diet=input.diet?strictest(old.diet,input.diet):old.diet??null;
  const max_total=input.max_total??old.max_total??null;
  const max_eta_minutes=input.max_eta_minutes??old.max_eta_minutes??null;
  await tx`update carts set exclude_allergens=${exclude},diet=${diet},max_total=${max_total},
    max_eta_minutes=${max_eta_minutes},last_activity=now() where id=${c.id}`;
  const guests=await tx`select p.user_id,p.diet,p.allergens,p.unverified_allergens from group_invites i
    join profiles p on p.user_id=i.guest_id where i.cart_id=${c.id} and i.left_at is null
    order by p.user_id for share of p`;
  const all=normalize([...p.allergens,...p.unverified_allergens,...exclude,
    ...guests.flatMap(g=>[...g.allergens,...g.unverified_allergens])]);
  const rules={city:String(p.city),allergens:all,unverified_allergens:all.filter(a=>!known.includes(a)),
    diet:strictest(p.diet,diet,...guests.map(g=>g.diet)),guest_count:guests.length,max_total,max_eta_minutes,default_budget:p.default_budget};
  return {id:String(c.id),user,rules,guests:guests.map(g=>g.user_id),address:String(p.address),lat:Number(p.lat),lng:Number(p.lng)};
}
export type Cart=Awaited<ReturnType<typeof lock>>;
type Item=Food & Point & {id:string,restaurant_id:string,price:number,quantity:number,prep_minutes:number,name:string};
export async function snapshot(tx:Tx,c:Cart){
  const items=await tx<Item[]>`select d.*,i.quantity,r.lat,r.lng,r.city,r.is_open from cart_items i
    join dishes d on d.id=i.dish_id join restaurants r on r.id=d.restaurant_id
    where i.cart_id=${c.id} order by d.id for share of d,r`;
  const total=items.reduce((sum,d)=>sum+d.price*d.quantity,0);
  const travel_minutes=items.length?travel(c,items[0]):0;
  const eta_minutes=travel_minutes+Math.max(0,...items.map(d=>d.prep_minutes));
  const rules=c.rules;
  const warnings=rules.unverified_allergens.map(a=>'Cannot check '+a);
  if(rules.max_eta_minutes!=null&&eta_minutes>rules.max_eta_minutes)warnings.push('ETA exceeds limit');
  if(total>(rules.max_total??rules.default_budget??Infinity))warnings.push('Over budget');
  const blocked=checkCart(rules,items);
  if(blocked)warnings.push(blocked);
  return {items:items.map(d=>({...d,dish_id:d.id})),total,eta_minutes,travel_minutes,city:rules.city,rules,warnings};
}
export function view(user:string){return sql.begin(async tx=>snapshot(tx,await lock(tx,user)))}

export async function edit(user:string,data:unknown,update=false){
  const input=update?updateInput.parse(data):addInput.parse(data);
  const q=input.quantity;
  if(!Number.isInteger(q)||q<(update?0:1)||q>20)fail('BAD_QUANTITY');
  const result=await sql.begin(async tx=>{
    const c=await lock(tx,user,update?{}:input as Input);
    const cart=await snapshot(tx,c);
    const prev=cart.items.find(d=>d.id===input.dish_id);
    if(update&&!prev)return 'NOT_IN_CART';
    const fresh='start_new_cart' in input&&input.start_new_cart;
    const remaining=fresh?[]:cart.items.filter(d=>d.id!==input.dish_id);
    const quantity=q+(update||fresh?0:prev?.quantity??0);
    if(quantity>20)return 'BAD_QUANTITY';
    const [dish]=await tx<Item[]>`select d.*,r.city,r.is_open from dishes d join restaurants r on d.restaurant_id=r.id where d.id=${input.dish_id} for share`;
    if(!dish)return 'NOT_FOUND';
    if(quantity){
      const reason=checkCart(c.rules,[dish,...remaining]);
      if(reason)return reason;
      if(remaining.some(d=>d.restaurant_id!==dish.restaurant_id))return 'DIFFERENT_RESTAURANT';
    }
    if(fresh)await tx`delete from cart_items where cart_id=${c.id}`;
    if(quantity){
      await tx`update carts set restaurant_id=${dish.restaurant_id} where id=${c.id}`;
      await tx`insert into cart_items(cart_id,restaurant_id,dish_id,quantity) values
        (${c.id},${dish.restaurant_id},${dish.id},${quantity}) on conflict(cart_id,dish_id) do update set quantity=excluded.quantity`;
    }else{
      await tx`delete from cart_items where cart_id=${c.id} and dish_id=${dish.id}`;
      if(!remaining.length)await tx`update carts set restaurant_id=null where id=${c.id}`;
    }
    return snapshot(tx,c);
  });
  if(typeof result==='string')throw new Refusal(result);
  return result;
}

type VenueItem=Item & {restaurant_name:string,cuisine:string,safe_description:string,restaurant_rating:number,open_hours:string,ordered:number,spice_level:number};
async function catalogue(tx:Tx,c:Cart,id?:string){
  const rows=await tx<VenueItem[]>`select d.*,r.name restaurant_name,r.city,r.lat,r.lng,r.cuisine,r.safe_description,
    r.rating restaurant_rating,r.open_hours,r.is_open,coalesce(h.ordered,0) ordered from restaurants r join dishes d on d.restaurant_id=r.id
    left join (select dish_id,count(*)::int ordered from order_items i join orders o on o.id=i.order_id
      where o.user_id=${c.user} and o.status!='CANCELLED' group by dish_id) h on h.dish_id=d.id
    where ${id?tx`r.id=${id}`:tx`r.city=${c.rules.city}`} order by d.id`;
  return rows.map(d=>({...d,dish_id:d.id,eta_minutes:d.prep_minutes+travel(c,d),reason:checkCart(c.rules,[d])}));
}
export function menu(user:string,data:unknown){
  const {restaurant_id}=menuInput.parse(data);
  return sql.begin(async tx=>{
    const c=await lock(tx,user);
    const rows=await catalogue(tx,c,restaurant_id);
    if(!rows.length)fail('NOT_FOUND');
    return {restaurant_id,dishes:rows.map(d=>({...d,can_order:!d.reason}))};
  });
}
const words=(s:string)=>s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(w=>w.replace(/s$/,''));
export function meal(now:Date){
  const hour=new Date(now.getTime()+330*60000).getUTCHours();
  if(hour>=5&&hour<11)return 'breakfast';
  if(hour>=11&&hour<16)return 'lunch';
  if(hour>=16&&hour<19)return 'snack';
  return 'dinner';
}
const choices={
  breakfast:/dosa|idli|upma|vada|paratha/i,
  lunch:/rice|thali|salad|khichdi|bowl/i,
  snack:/chaat|puri|pav|roll|vada/i,
  dinner:/biryani|curry|paneer|chicken|dal|thali/i,
};
export function search(user:string,data:unknown){
  const input=searchInput.parse(data);
  return sql.begin(async tx=>{
    const c=await lock(tx,user,input);
    const all=await catalogue(tx,c);
    const usual=input.sort_by==='usual'||/^(my |the |your )?usual$/i.test(input.query?.trim()??'');
    const period=input.sort_by==='meal'||input.query==='For now'?meal(new Date()):undefined;
    const query=words((usual&&input.sort_by!=='usual')||input.query==='For now'?'':input.query??'');
    const matches=(name:string)=>query.every(w=>words(name).includes(w));
    const restaurant=input.restaurant_name?.trim().toLowerCase();
    let rows=restaurant?all.filter(d=>d.restaurant_name.toLowerCase()===restaurant):all;
    if(restaurant&&!rows.length){
      const names=[...new Set(all.map(d=>d.restaurant_name))];
      const score=(name:string)=>words(name).filter(w=>words(restaurant).includes(w)).length;
      return {code:'RESTAURANT_NOT_FOUND',similar:names.sort((a,b)=>score(b)-score(a)).slice(0,3)};
    }
    const dishes=rows.filter(d=>matches(d.name));
    rows=(dishes.length?dishes:rows.filter(d=>matches(d.restaurant_name))).filter(d=>!input.cuisine||input.cuisine===d.cuisine);
    if(!rows.length)return {code:'NOT_SOLD_IN_CITY',cuisines:[...new Set(all.map(d=>d.cuisine))]};
    const safe=rows.filter(d=>!d.reason);
    if(!safe.length){
      const open=rows.filter(d=>d.is_open);
      return {code:!open.length?'RESTAURANT_CLOSED':open.every(d=>d.reason==='ALLERGEN_BLOCKED')?'ALL_CONTAIN_ALLERGEN':'ALL_BLOCKED_BY_DIET'};
    }
    if((usual||input.previously_ordered)&&!safe.some(d=>d.ordered))return {code:'NO_SAFE_HISTORY'};
    const price=(a:VenueItem,b:VenueItem)=>a.price-b.price;
    const eta=(a:typeof safe[number],b:typeof safe[number])=>a.eta_minutes-b.eta_minutes;
    const filtered=safe.filter(d=>d.price<=(c.rules.max_total??c.rules.default_budget??Infinity)
      && d.eta_minutes<=(c.rules.max_eta_minutes??Infinity)&&d.spice_level>=(input.min_spice??0)
      &&d.spice_level<=(input.max_spice??5)&&d.restaurant_rating>=(input.min_rating??0)&&(!(input.previously_ordered||usual)||d.ordered));
    if(!filtered.length)return {code:'NOTHING_WITHIN_LIMITS',cheapest:safe.toSorted(price)[0],fastest:safe.toSorted(eta)[0]};
    const dessert=(d:VenueItem)=>Number(!input.cuisine&&!query.length&&d.cuisine==='Desserts');
    const preferred=(d:VenueItem)=>Number(period&&choices[period].test(d.name)||false);
    filtered.sort((a,b)=>preferred(b)-preferred(a)||(usual?b.ordered-a.ordered:0)||dessert(a)-dessert(b)||(input.sort_by==='price'?price(a,b):input.sort_by==='eta'?eta(a,b):0)
      ||b.restaurant_rating-a.restaurant_rating||eta(a,b));
    const results=[...new Set(filtered.map(d=>d.restaurant_id))].slice(0,8).map(restaurant_id=>{
      const dishes=filtered.filter(d=>d.restaurant_id===restaurant_id).slice(0,3);
      const d=dishes[0];
      return {restaurant_id,name:d.restaurant_name,rating:d.restaurant_rating,cuisine:d.cuisine,safe_description:d.safe_description,dishes};
    });
    return {restaurants:results,rules:c.rules,meal:period};
  });
}
