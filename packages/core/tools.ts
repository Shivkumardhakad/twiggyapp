import {z} from 'zod';
import {notify} from './live.ts';
import {sql,Refusal} from './sql.ts';
import {edit,menu,search,view,menuInput,searchInput,addInput,updateInput,lock,snapshot} from './commerce.ts';
import {cancel,track,preview,place,cancelInput,trackInput,placeInput,previewInput} from './orders.ts';

const cart=z.looseObject({items:z.array(z.looseObject({dish_id:z.string(),quantity:z.number(),price:z.number(),name:z.string()})),total:z.number(),rules:z.looseObject({})});
const order=z.looseObject({order_id:z.string(),status:z.string()});
export const tools={
  search_restaurants:{input:searchInput,output:z.looseObject({restaurants:z.array(z.looseObject({})).optional(),code:z.string().optional()}),run:search,description:'Search dishes in your city. Use sort_by usual for personal favourites. Supplied rules persist for this order.'},
  get_menu:{input:menuInput,output:z.looseObject({dishes:z.array(z.looseObject({can_order:z.boolean()}))}),run:menu,description:'Read a menu. Check can_order and reason.'},
  add_to_cart:{input:addInput,output:cart,run:edit,description:'Add a dish by ID. Use start_new_cart only with permission.'},
  update_cart_item:{input:updateInput,output:cart,run:(u:string,d:unknown)=>edit(u,d,true),description:'Set quantity. Zero removes the dish.'},
  view_cart:{input:z.strictObject({}),output:cart,run:view,description:'Read items, delivery ETA, active rules and warnings.'},
  preview_order:{input:previewInput,output:cart.extend({confirmation_id:z.string(),needs_reconfirm:z.boolean()}),run:preview,description:'Create preview. Show total, address, warnings and expiry to the user.'},
  place_order:{input:placeInput,output:order,run:place,description:'Only after a clear yes. Ask again on RECONFIRM_REQUIRED and pass exact total.'},
  track_order:{input:trackInput,output:order,run:(u:string,d:unknown)=>track(u,trackInput.parse(d).order_id),description:'Track your order or most recent order.'},
  cancel_order:{input:cancelInput,output:order,run:(u:string,d:unknown)=>cancel(u,cancelInput.parse(d).order_id),description:'Cancel your order before preparation.'},
};
export type Tool=keyof typeof tools;
export function problem(e:unknown){
  const err=e instanceof Refusal?e:new Refusal(e instanceof z.ZodError?'INVALID_INPUT':'INTERNAL_ERROR');
  return {code:err.code,message:err.message,next_step:err.next_step};
}
export async function call(user:string,name:Tool,data:unknown){
  const start=Date.now();
  let code='OK';
  try{
    const t=tools[name];
    return await t.run(user,t.input.parse(data));
  }catch(e){
    code=problem(e).code;
    throw e;
  }finally{
    if(['search_restaurants','add_to_cart','update_cart_item','preview_order','place_order'].includes(name))notify(user,'cart');
    await sql`insert into tool_calls(user_id,tool,result_code,duration_ms) values
      (${user},${name},${code},${Math.max(0,Date.now()-start)})`.catch(()=>console.error('Audit write failed'));
  }
}
export function removeRule(user:string,raw:unknown){
  const rule=z.enum(['diet','exclude_allergens','max_total','max_eta_minutes']).parse(raw);
  return sql.begin(async tx=>{
    const c=await lock(tx,user);
    await tx`update carts set ${sql(rule)}=default where id=${c.id}`;
    return snapshot(tx,await lock(tx,user));
  });
}
