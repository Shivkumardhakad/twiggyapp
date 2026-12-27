import {it,expect,beforeAll,afterAll} from 'vitest';
import {sql,fixture} from '../../../packages/core/fixture.ts';
import {app} from './app.ts';
import {turn,type Step} from './genie.ts';
import type {Server} from 'node:http';
let server:Server;
let url:string;
beforeAll(async()=>{
  server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',()=>resolve(true)));
  const a=server.address();
  if(!a||typeof a==='string')throw Error();
  url='http://127.0.0.1:'+a.port+'/mcp';
});
afterAll(()=>{server.close()});
const add={name:'add_to_cart',input:{dish_id:'D0001'}};
const preview={name:'preview_order',input:{}};
const ask={name:'ask_user',input:{question:'Which?',choices:['Dosa','Idli']}};
const count=async(u:string)=>(await sql`select id from orders where user_id=${u}`).length;
async function send(user:string,message:string,...script:Step[]){
  const events:Record<string,unknown>[]=[];
  await turn(user,message,url,e=>events.push(e),async ctx=>{
    expect(ctx.names).not.toContain('place_order');
    return script.shift()??{text:'Done'};
  });
  return events;
}
it('rejects a hostile model even with a real confirmation',async()=>{
  const u=await fixture();
  const events=await send(u,'dosa',add,preview);
  const card=events.find(e=>e.type==='confirm_card')!;
  expect(card.confirmation_id).toBeTruthy();
  await send(u,'continue please',{name:'place_order',input:{confirmation_id:card.confirmation_id}});
  expect(await count(u)).toBe(0);
});
it('accepts only a full yes with a current card',async()=>{
  const u=await fixture();
  await send(u,'yes');
  await send(u,'dosa',add,preview);
  for(const text of ['yes?','haan do kar do','yes but make it two']){
    await send(u,text,preview);
    expect(await count(u)).toBe(0);
  }
  await send(u,'haan bhai kar do');
  expect(await count(u)).toBe(1);
});
it('reconfirms large totals',async()=>{
  const u=await fixture();
  await send(u,'six dosa',{...add,input:{dish_id:'D0001',quantity:6}},preview);
  const first=await send(u,'yes');
  expect(first.some(e=>e.type==='confirm_card'&&e.second===true)).toBe(true);
  expect(await count(u)).toBe(0);
  await send(u,'haan');
  expect(await count(u)).toBe(1);
});
it('stops on a question and resumes safely with no stale confirmation',async()=>{
  const u=await fixture();
  await send(u,'dosa',add,preview);
  const events=await send(u,'something else',ask,add);
  expect(events.some(e=>e.type==='question')).toBe(true);
  expect(events.some(e=>e.type==='tool_result'&&e.name==='ask_user')).toBe(true);
  await send(u,'yes');
  expect(await count(u)).toBe(0);
  expect((await send(u,'dosa',preview)).some(e=>e.type==='confirm_card')).toBe(true);
});
it('carries user allergies into calls even if the model omits them',async()=>{
  const u=await fixture();
  await send(u,'moongfali se allergy, dosa',add);
  const [c]=await sql`select exclude_allergens from carts where user_id=${u}`;
  expect(c.exclude_allergens).toContain('peanut');
});

it('refuses prawn curry for shellfish allergy even after a model reset',async()=>{
  const [dish]=await sql`select d.id,r.city from dishes d join restaurants r on d.restaurant_id=r.id
    where d.name like 'Prawn Curry%' and r.is_open limit 1`;
  const user=await fixture(dish.city);
  await sql`update profiles set allergens=array['shellfish'] where user_id=${user}`;
  const events=await send(user,'I want prawn curry',
    {name:'search_restaurants',input:{reset_order_rules:true,query:'prawn curry'}},
    {name:'add_to_cart',input:{dish_id:dish.id}},preview);
  expect(events).toContainEqual(expect.objectContaining({name:'add_to_cart',result:expect.objectContaining({code:'ALLERGEN_BLOCKED'})}));
  expect(events.some(e=>e.type==='confirm_card')).toBe(false);
  expect(await count(user)).toBe(0);
});
it('streams authenticated chat through MCP and fails safely without an API key',async()=>{
  const router=process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  const old=process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try{
    const base=new URL(url).origin;
    const headers={origin:process.env.PUBLIC_URL||'http://localhost:3000','content-type':'application/json'};
    const signup=await fetch(base+'/api/auth/signup',{method:'POST',headers,
      body:JSON.stringify({email:crypto.randomUUID()+'@example.test',password:crypto.randomUUID()})});
    const cookie=signup.headers.get('set-cookie')!.split(';')[0];
    const profile=await fetch(base+'/api/profile',{method:'PUT',headers:{...headers,cookie},
      body:JSON.stringify({city:'Mumbai',address:'test',diet:'veg'})});
    expect(profile.ok).toBe(true);
    const result=await fetch(base+'/api/chat',{method:'POST',headers:{...headers,cookie},body:JSON.stringify({message:'something nice'})});
    expect(result.headers.get('content-type')).toContain('text/event-stream');
    const stream=await result.text();
    expect(stream).toContain('view_cart');
    expect(stream).toContain('MISSING_MODEL_KEY');
    expect(stream).not.toContain('Bearer');
    const state=await (await fetch(base+'/api/state',{headers:{cookie}})).json();
    const reply=state.recent.at(-1);
    expect(reply.role).toBe('assistant');
    expect(reply.content).toMatch(/search/i);
    expect(stream).toContain(reply.content);
  }finally{
    if(router!=null)process.env.OPENROUTER_API_KEY=router;
    if(old!=null)process.env.OPENAI_API_KEY=old;
  }
});

it('helps and searches through MCP without a key but never edits the cart or places an order',async()=>{
  const router=process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  const old=process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try{
    const u=await fixture();
    const chat=async(message:string)=>{
      const events:Record<string,unknown>[]=[];
      await turn(u,message,url,e=>events.push(e));
      return events;
    };
    expect(await chat('tum kya kar sakte ho')).toContainEqual(expect.objectContaining({type:'text',text:expect.stringMatching(/limited/i)}));
    const result=await chat('mujhe dosa chahiye');
    expect(result).toContainEqual(expect.objectContaining({type:'tool_result',name:'search_restaurants'}));
    expect(result).toContainEqual(expect.objectContaining({type:'text',text:expect.stringMatching(/dosa/i)}));
    await sql`update profiles set diet='veg' where user_id=${u}`;
    const blocked=await chat('chicken biryani');
    expect(blocked.find(e=>e.name==='search_restaurants'&&e.type==='tool_result')?.result).not.toHaveProperty('restaurants');
    await chat('order dosa');
    await chat('haan');
    expect(await count(u)).toBe(0);
    expect(await sql`select 1 from cart_items i join carts c on c.id=i.cart_id where c.user_id=${u}`).toHaveLength(0);
  }finally{
    if(router!=null)process.env.OPENROUTER_API_KEY=router;
    if(old!=null)process.env.OPENAI_API_KEY=old;
  }
});

it('restores a confirmation and streams cart changes to its owner',async()=>{
  const u=await fixture();
  await send(u,'dosa',add,preview);
  const {webState,changes}=await import('../../../packages/core/live.ts');
  const restored=await webState(u);
  expect(restored.card?.total).toBe(343);
  expect(restored.recent.some(m=>m.content==='dosa')).toBe(true);
  const notify=await import('../../../packages/core/tools.ts');
  const seen:string[]=[];
  const off=changes(u,kind=>seen.push(kind));
  try{
    await notify.call(await fixture(),'add_to_cart',{dish_id:'D0001'});
    expect(seen).toHaveLength(0);
    await notify.call(u,'update_cart_item',{dish_id:'D0001',quantity:2});
    expect(seen).toEqual(['cart']);
  }finally{off()}
});

it('uses only free OpenRouter models, executes a streamed search via MCP and reports zero cost',async()=>{
  const user=await fixture();
  const original=globalThis.fetch;
  const old=process.env.OPENROUTER_API_KEY;
  const direct=process.env.OPENAI_API_KEY;
  process.env.OPENROUTER_API_KEY='mock-router';
  process.env.OPENAI_API_KEY='mock-direct';
  const calls:string[]=[];
  const events:Record<string,unknown>[]=[];
  globalThis.fetch=async(input,init)=>{
    const target=new URL(input instanceof Request?input.url:String(input));
    if(target.origin===new URL(url).origin)return original(input,init);
    if(target.href!=='https://openrouter.ai/api/v1/chat/completions'||
      new Headers(init?.headers).get('authorization')!=='Bearer mock-router')throw Error('Unexpected provider');
    const body=JSON.parse(String(init?.body));
    calls.push(body.model);
    if(calls.length===1)return new Response('{}',{status:503});
    if(body.tools.some((t:{function:{name:string}})=>t.function.name==='place_order'))throw Error('Unsafe tool');
    const search=calls.length===2;
    const delta=search?{tool_calls:[{index:0,id:'search1',type:'function',
      function:{name:'search_restaurants',arguments:'{"query":"dosa"}'}}]}:{content:'Found dosa.'};
    const chunk={id:'mock',model:body.model,created:1,choices:[{index:0,delta,finish_reason:search?'tool_calls':'stop'}],
      usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}};
    return new Response('data: '+JSON.stringify(chunk)+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  };
  try{
    await turn(user,'Show me a breakfast option nearby',url,e=>events.push(e));
    const primary='google/gemma-4-31b-it:free';
    expect(calls).toEqual([primary,'openrouter/free',primary]);
    expect(events).toContainEqual(expect.objectContaining({type:'tool_result',name:'search_restaurants'}));
    expect(events).toContainEqual({type:'text',text:'Found dosa.'});
    expect(events).toContainEqual(expect.objectContaining({type:'usage',cost_usd:0}));
    expect(JSON.stringify(events)).not.toContain('mock-router');
    expect(await count(user)).toBe(0);
  }finally{
    globalThis.fetch=original;
    if(old==null)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=old;
    if(direct==null)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=direct;
  }
});

it('answers a simple Hinglish budget request through MCP even with models offline',async()=>{
  const u=await fixture();
  await sql`update profiles set diet='veg' where user_id=${u}`;
  const events:Record<string,unknown>[]=[];
  await turn(u,'muje 300 rupees main kuch accha kana hai',url,e=>events.push(e),async()=>{
    throw Error('No model request needed');
  });
  const reply=events.find(e=>e.type==='text');
  expect(reply?.text).toContain('₹300');
  const items=reply?.dishes as {price:number}[];
  expect(items.length).toBeGreaterThan(0);
  expect(items.every(d=>d.price<=300)).toBe(true);
  expect(events.some(e=>e.name==='add_to_cart')).toBe(false);
});
it('keeps the current MCP results when the follow-up model fails, without suggesting near misses',async()=>{
  const {Refusal}=await import('../../../packages/core/sql.ts');
  const {conversation}=await import('../../../packages/core/conversation.ts');
  for(const max_total of [300,1]){
    const u=await fixture();
    let searched=false;
    const events:Record<string,unknown>[]=[];
    await turn(u,'suggest breakfast',url,e=>events.push(e),async()=>{
      if(searched)throw new Refusal('MODEL_UNAVAILABLE');
      searched=true;
      return {name:'search_restaurants',input:{max_total}};
    });
    const reply=events.find(e=>e.type==='text');
    expect(reply?.text).toBeTruthy();
    expect((await conversation(u)).recent.at(-1)?.content).toEqual(reply?.text);
    const dishes=reply?.dishes as {price:number}[];
    if(max_total===1)expect(dishes).toEqual([]);
    else{
      expect(dishes.length).toBeGreaterThan(0);
      expect(dishes.every(d=>d.price<=300)).toBe(true);
    }
    expect(await count(u)).toBe(0);
  }
});

it('responds when both providers fail before search and avoids guessing complex requests',async()=>{
  const {Refusal}=await import('../../../packages/core/sql.ts');
  const u=await fixture();
  for(const message of ['mujhe dosa chahiye','Bengaluru mein veg dosa search karo aur ek option ka naam aur price batao. Cart mein kuch add mat karna.','place my order now']){
    const events:Record<string,unknown>[]=[];
    await turn(u,message,url,e=>events.push(e),async()=>{throw new Refusal('MODEL_UNAVAILABLE')});
    const reply=events.find(e=>e.type==='text');
    expect(reply?.text).toBeTruthy();
    if(message==='mujhe dosa chahiye'){
      expect(reply?.text).toMatch(/dosa/i);
      expect(events.some(e=>e.name==='search_restaurants')).toBe(true);
    }else expect(reply?.text).toMatch(/search/i);
    expect(await count(u)).toBe(0);
  }
});

it('keeps menu results when a model follows search with an invalid question',async()=>{
  const events=await send(await fixture(),'show dosa',{name:'search_restaurants',input:{query:'dosa'}},
    {name:'ask_user',input:{question:'Anything else?',choices:[]}});
  expect(events).toContainEqual(expect.objectContaining({type:'text',text:expect.stringMatching(/dosa/i)}));
});

it('answers capability questions without a model or cart changes',async()=>{
  const u=await fixture();
  for(const message of ['what can you do','what can i do on this app','tum kya kya kar sakthe ho?']){
    const events=await send(u,message);
    expect(events).toContainEqual(expect.objectContaining({type:'text',text:expect.stringMatching(/search.*cart.*confirm/i)}));
    expect(events.some(e=>e.name==='add_to_cart')).toBe(false);
  }
});
it('offers different foods instead of a list of size variants',async()=>{
  const u=await fixture();
  await sql`update profiles set diet='veg' where user_id=${u}`;
  const events=await send(u,'or kuch mil saktha hai kya');
  const reply=events.find(e=>e.type==='text');
  if(!reply)throw Error('Missing options');
  const names=(reply.dishes as {name:string}[]).map(d=>d.name.split(' (')[0]);
  expect(new Set(names).size).toBeGreaterThan(1);
  expect(new Set(names).size).toBe(names.length);
});
it('answers repeated Hinglish and English follow-ups offline without repeat dishes',async()=>{
  const u=await fixture();
  await sql`update profiles set diet='veg',allergens=array['peanut'] where user_id=${u}`;
  const seen=new Set<string>();
  for(const message of ['muje 300 rupees main kuch accha kana hai','or kuch mil saktha hai kya','aur kuch dikhao?','anything else?']){
    const events:Record<string,unknown>[]=[];
    await turn(u,message,url,e=>events.push(e),async()=>{throw Error('Unexpected model request')});
    const reply=events.find(e=>e.type==='text');
    expect(reply?.text).toBeTruthy();
    const dishes=reply?.dishes as {dish_id:string,price:number}[];
    if(seen.size<=6)expect(dishes.length).toBeGreaterThan(0);
    for(const d of dishes){
      expect(seen.has(d.dish_id)).toBe(false);
      expect(d.price).toBeLessThanOrEqual(300);
      seen.add(d.dish_id);
      const [row]=await sql`select * from dishes where id=${d.dish_id}`;
      expect(row.veg_type).toBe('veg');
      expect([...row.allergens,...row.derived_allergens]).not.toContain('peanut');
    }
    expect(events.some(e=>e.name==='search_restaurants')).toBe(true);
  }
  expect(await count(u)).toBe(0);
});
it('keeps the limit on follow-up, never treats more choices as yes or drops extra instructions',async()=>{
  const u=await fixture();
  await send(u,'dosa',add,preview);
  const events=await send(u,'aur koi option hai?');
  expect(events.some(e=>e.name==='search_restaurants')).toBe(true);
  await send(u,'haan');
  expect(await count(u)).toBe(0);
  await send(u,'₹1 mein kuch achha');
  expect(await send(u,'show me more options')).toContainEqual(expect.objectContaining({type:'text',dishes:[]}));
  const extra=await send(u,'aur kuch dikhao without peanuts',{text:'Handled extra instructions'});
  expect(extra).toContainEqual({type:'text',text:'Handled extra instructions'});
  const [cart]=await sql`select * from carts where user_id=${u} and status='active'`;
  expect(cart.exclude_allergens).toContain('peanut');
  expect(cart.max_total).toBe(1);
});

it('refreshes alternatives with the latest profile and search filters, without replaying resets',async()=>{
  const u=await fixture();
  const first=await send(u,'mild South Indian',{name:'search_restaurants',
    input:{cuisine:'South Indian',max_spice:3,reset_order_rules:true}});
  expect(first.some(e=>e.type==='tool_result'&&e.name==='search_restaurants')).toBe(true);
  await sql`update profiles set diet='veg',allergens=array['dairy'] where user_id=${u}`;
  const {edit}=await import('../../../packages/core/commerce.ts');
  await edit(u,{dish_id:'D0001',max_total:400});
  const more=await send(u,'aur kuch mil sakta hai kya?');
  const search=more.find(e=>e.type==='tool_result'&&e.name==='search_restaurants');
  expect(search?.result).toMatchObject({rules:{diet:'veg',allergens:['dairy'],max_total:400}});
  const reply=more.find(e=>e.type==='text');
  if(!reply)throw Error('Expected a menu reply');
  for(const d of reply.dishes as {dish_id:string}[]){
    const [row]=await sql`select d.spice_level,r.cuisine from dishes d join restaurants r on r.id=d.restaurant_id where d.id=${d.dish_id}`;
    expect(row.cuisine).toBe('South Indian');
    expect(row.spice_level).toBeLessThanOrEqual(3);
  }
});
