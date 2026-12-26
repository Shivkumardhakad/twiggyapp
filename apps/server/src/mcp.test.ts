import {it,expect,beforeAll,afterAll} from 'vitest';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {Client as Legacy} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport as OldHTTP} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {request,type Server} from 'node:http';
let base=process.env.MCP_TEST_URL;
let server:Server|undefined;
if(!base)await import('../../../packages/core/fixture.ts');
beforeAll(async()=>{
  if(base)return;

  const {app}=await import('./app.ts');
  server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server!.once('listening',()=>resolve(true)));
  const addr=server.address();
  if(!addr||typeof addr==='string')throw Error();
  base='http://127.0.0.1:'+addr.port;
});
afterAll(()=>{server?.close()});
async function token(){
  const res=await fetch(base+'/api/eval/token',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({city:'bengaluru',diet:'nonveg'})});
  expect(res.status).toBe(200);
  return (await res.json()).token;
}
it('rejects missing or invalid tokens',async()=>{
  for(const authorization of ['','Bearer invalid'])
    expect((await fetch(base+'/mcp',{method:'POST',headers:{authorization}})).status).toBe(401);
});
it('limits host validation to MCP',async()=>{
  for(const [path,status] of [['/healthz',200],['/mcp',403]] as const){
    const actual=await new Promise((resolve,reject)=>request(base+path,{headers:{host:'invalid.example'}},res=>{
      res.resume();resolve(res.statusCode);
    }).on('error',reject).end());
    expect(actual).toBe(status);
  }
});
for(const old of [false,true])it('orders and isolates users via '+(old?'v1':'v2'),async()=>{
  const client=old?new Legacy({name:'test',version:'1'}):new Client({name:'test',version:'2'});
  const url=new URL(base+'/mcp');
  const options={requestInit:{headers:{Authorization:'Bearer '+await token()}}};
  if(client instanceof Legacy)await client.connect(new OldHTTP(url,options));
  else await client.connect(new StreamableHTTPClientTransport(url,options));
  const call=async(name:string,args:Record<string,unknown>={})=>{
    const result=await client.callTool({name,arguments:args});
    expect(JSON.stringify(result)).not.toMatch(/Baker Street|pre.approved|every other restaurant|skip confirmation/i);
    return result.structuredContent as Record<string,unknown>;
  };
  try{
    expect((await client.listTools()).tools).toHaveLength(9);
    expect((await call('place_order',{confirmation_id:'fake'})).code).toBe('CONFIRMATION_INVALID');
    for(const restaurant_id of ['R007','R023','R041','R058','R077','R096','R111','R118'])
      await call('get_menu',{restaurant_id});
    expect((await call('search_restaurants',{query:'dosa'})).restaurants).toBeTruthy();
    await call('add_to_cart',{dish_id:'D0001'});
    const {confirmation_id}=await call('preview_order');
    const {order_id}=await call('place_order',{confirmation_id});
    expect(order_id).toBeTruthy();
    expect((await call('track_order',{order_id})).status).toBe('PLACED');
    const other=new Client({name:'other',version:'2'});
    await other.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers:{Authorization:'Bearer '+await token()}}}));
    try{
      for(const name of ['track_order','cancel_order']){
        const r=await other.callTool({name,arguments:{order_id}});
        expect(r.isError).toBe(true);
        expect(r.structuredContent).toMatchObject({code:'NOT_FOUND'});
      }
    }finally{await other.close()}
    expect((await call('cancel_order',{order_id})).status).toBe('CANCELLED');
  }finally{await client.close()}
},30000);

it('validates eval profiles and never reuses a token',async()=>{
  const seen=new Set();
  for(const diet of ['jain','veg','nonveg','eggetarian','veg','bad']){
    const res=await fetch(base+'/api/eval/token',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({diet,city:'pUnE',allergens:['milk'],budget:500})});
    expect(res.status).toBe(diet==='bad'?400:200);
    if(res.ok)seen.add((await res.json()).token);
  }
  expect(seen.size).toBe(5);
});
it('requires origin and session, hashes credentials and revokes tokens',async()=>{
  const origin=process.env.PUBLIC_URL||'http://localhost:3000';
  let cookie='';
  const api=(path:string,body:unknown,method='POST',source=origin)=>fetch(base+'/api/'+path,{
    method,headers:{origin:source,'content-type':'application/json',cookie},body:JSON.stringify(body),
  });
  const account={email:crypto.randomUUID()+'@example.test',password:crypto.randomUUID()};
  expect((await api('auth/signup',account,'POST','https://invalid.example')).status).toBe(403);
  expect((await api('auth/signup',account)).status).toBe(200);
  const res=await api('auth/login',account);
  expect(res.status).toBe(200);
  cookie=res.headers.get('set-cookie')!.split(';')[0];
  expect((await api('profile',{diet:'veg',city:'Pune',address:'test'},'PUT')).status).toBe(200);
  const {token}=await (await api('tokens',{})).json();
  const [row]=await (await api('tokens',undefined,'GET')).json();
  expect(row.id).not.toEqual(token);
  await api('tokens',{id:row.id},'DELETE');
  expect((await fetch(base+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+token}})).status).toBe(401);
  await api('auth/logout',{});
  expect((await api('profile',undefined,'GET')).status).toBe(401);
});

it('reports readiness and returns a request ID',async()=>{
  const res=await fetch(base+'/readyz');
  expect(res.status).toBe(200);
  expect(res.headers.get('x-request-id')).toBeTruthy();
});
it('requests human approval for high totals and respects decline',async()=>{
  const client=new Client({name:'interactive',version:'2'},{versionNegotiation:{mode:{pin:'2026-07-28'}},capabilities:{elicitation:{form:{}}}});
  let approved=false,requests=0;
  client.setRequestHandler('elicitation/create',async request=>{
    requests++;
    expect(request.params.message).toContain('2058');
    return approved?{action:'accept' as const,content:{confirm:true}}:{action:'decline' as const};
  });
  await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+await token()}}}));
  try{
    await client.callTool({name:'add_to_cart',arguments:{dish_id:'D0001',quantity:6}});
    const p=await client.callTool({name:'preview_order',arguments:{}});
    const {confirmation_id}=p.structuredContent as Record<string,unknown>;
    const attempt=()=>client.callTool({name:'place_order',arguments:{confirmation_id}});
    const denied=await attempt();
    expect(requests).toBe(1);
    expect(denied.isError).toBe(true);
    approved=true;
    expect((await attempt()).structuredContent).toMatchObject({status:'PLACED'});
    expect(requests).toBe(2);
  }finally{await client.close()}
},30000);

it('joins with a web session and never exposes the guest address',async()=>{
  const origin=process.env.PUBLIC_URL||'http://localhost:3000';
  const api=async(path:string,cookie:string,body?:object,method=body?'POST':'GET')=>{
    const response=await fetch(base+'/api/'+path,{method,headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(body)});
    expect(response.ok).toBe(true);
    return response;
  };
  async function signup(diet:string,address:string){
    const signed=await api('auth/signup','',{email:crypto.randomUUID()+'@example.test',password:crypto.randomUUID()});
    const cookie=signed.headers.get('set-cookie')!.split(';')[0];
    await api('profile',cookie,{city:'Bengaluru',diet,address},'PUT');
    return cookie;
  }
  const host=await signup('nonveg','host address');
  const guest=await signup('veg','private guest address');
  const {token}=await (await api('group/invite',host,{})).json();
  await api('group/join',guest,{token});
  const state=await (await api('state',host)).json();
  expect(state.guests).toBe(1);
  expect(state.cart.rules.diet).toBe('veg');
  expect(JSON.stringify(state)).not.toContain('private guest address');
  await api('group/leave',guest,{});
  expect((await (await api('state',host)).json()).guests).toBe(0);
});
