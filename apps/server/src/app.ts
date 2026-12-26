import express from 'express';
import {resolve} from 'node:path';
import {events,changes,webState} from '../../../packages/core/live.ts';
import {randomUUID} from 'node:crypto';
import {ready} from '../../../packages/core/sql.ts';

export const app = express();
app.disable('x-powered-by');
app.use((req,res,next)=>{
  const request_id=randomUUID();
  res.setHeader('x-request-id',request_id);
  res.on('finish',()=>console.log(JSON.stringify({request_id,status:res.statusCode})));
  if(req.path==='/api/eval/token')auth.limit('eval:'+req.ip,60,60000);
  if(req.path==='/mcp')auth.limit('mcp:'+req.ip,300,60000);
  next();
});
app.get('/readyz',async(_req,res)=>{
  try{res.json(await ready())}catch{res.status(503).json({status:'unavailable'})}
});

app.get('/healthz', (_request, response) => {
  response.json({ status: 'ok' });
});

import {z} from 'zod';
import type {ErrorRequestHandler,Request} from 'express';
import * as auth from '../../../packages/core/auth.ts';
import {call,problem,removeRule} from '../../../packages/core/tools.ts';
import {history} from '../../../packages/core/orders.ts';
import {fail} from '../../../packages/core/sql.ts';
import {mountMcp} from './mcp.ts';
import {turn} from './genie.ts';
import {invite,join,leave} from '../../../packages/core/group.ts';

const origin=new URL(z.url().parse(process.env.PUBLIC_URL||'http://localhost:3000'));
mountMcp(app,origin.hostname);
app.use(express.static(resolve(import.meta.dirname,'../../web/dist')));
app.use('/api',express.json({limit:'32kb'}));
app.post('/api/eval/token',async(req,res)=>{res.json(await auth.evalToken(req.body))});
const cookie={httpOnly:true,secure:true,sameSite:'lax' as const,path:'/'};
const session=(r:Request)=>r.headers.cookie?.match(/(?:^|;\s*)session=([^;]+)/)?.[1]??'';
app.use('/api',(req,_res,next)=>{
  if(!['GET','HEAD'].includes(req.method)&&req.headers.origin!==origin.origin)fail('FORBIDDEN');
  next();
});
for(const action of ['login','signup']){
  app.post('/api/auth/'+action,async(req,res)=>{
    const token=await auth.login(req.body,action==='signup',req.ip??'unknown');
    res.cookie('session',token,cookie).json({ok:true});
  });
}
app.post('/api/auth/logout',async(req,res)=>{
  await auth.logout(session(req));
  res.clearCookie('session',cookie).json({ok:true});
});
app.use('/api',async(req,res,next)=>{
  const verified=await auth.verify(session(req),true);
  if(!verified)fail('UNAUTHORIZED');
  res.locals.user=verified.clientId;
  next();
});
type Route=(user:string,req:Request)=>Promise<unknown>;
function route(method:'get'|'post'|'delete'|'put'|'patch',path:string,run:Route){
  app[method]('/api/'+path,async(req,res)=>{res.json(await run(res.locals.user,req))});
}
route('get','profile',u=>auth.profile(u));
route('post','group/invite',u=>invite(u));
route('post','group/join',(u,r)=>join(u,z.strictObject({token:z.string()}).parse(r.body).token));
route('post','group/leave',u=>leave(u));
route('get','state',u=>webState(u));
app.get('/api/events',async(req,res)=>{
  const user=res.locals.user;
  let last=z.uuid().optional().parse(req.get('last-event-id'));
  res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform'});
  res.flushHeaders();
  async function replay(){
    for(const row of await events(user,last)){
      last=row.id;
      res.write('id: '+last+'\ndata: '+JSON.stringify(row)+'\n\n');
    }
  }
  let queue=Promise.resolve();
  const off=changes(user,kind=>{
    if(kind==='order')queue=queue.then(replay).catch(()=>{res.end()});
    else res.write('data: {"cart":true}\n\n');
  });
  res.on('close',off);
  queue=queue.then(replay).catch(()=>{res.end()});
});
route('put','profile',(u,r)=>auth.setProfile(u,r.body));
route('get','tokens',u=>auth.tokens(u));
route('post','tokens',u=>auth.createToken(u));
route('delete','tokens',(u,r)=>auth.revoke(u,z.string().regex(/^[a-f0-9]{20}$/).parse(r.body?.id??r.query.id)));
route('get','restaurants',(u,r)=>{
  const data={...r.query};
  for(const k of ['min_spice','max_spice','min_rating','max_total','max_eta_minutes'])
    if(typeof data[k]==='string')Object.assign(data,{[k]:Number(data[k])});
  for(const k of ['previously_ordered','reset_order_rules'])
    if(data[k]!=null)Object.assign(data,{[k]:z.stringbool().parse(data[k])});
  if(typeof data.exclude_allergens==='string')data.exclude_allergens=data.exclude_allergens.split(',');
  return call(u,'search_restaurants',data);
});
route('get','restaurants/:id/menu',(u,r)=>call(u,'get_menu',{restaurant_id:r.params.id}));
route('get','cart',u=>call(u,'view_cart',{}));
route('post','cart/items',(u,r)=>call(u,'add_to_cart',r.body));
route('patch','cart/items',(u,r)=>call(u,'update_cart_item',r.body));
route('delete','cart/items',(u,r)=>call(u,'update_cart_item',{...r.body,quantity:0}));
route('delete','cart/rules/:rule',(u,r)=>removeRule(u,r.params.rule));
route('post','orders/preview',(u,r)=>call(u,'preview_order',r.body??{}));
route('post','orders',(u,r)=>call(u,'place_order',r.body));
route('get','orders',u=>history(u));
route('post','orders/:id/cancel',(u,r)=>call(u,'cancel_order',{order_id:r.params.id}));
app.post('/api/chat',async(req,res)=>{
  const {message}=z.strictObject({message:z.string().trim().min(1).max(3000)}).parse(req.body);
  const url='http://127.0.0.1:'+req.socket.localPort+'/mcp';
  res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform'});
  await turn(res.locals.user,message,url,event=>res.write('data: '+JSON.stringify(event)+'\n\n'));
  res.end();
});
const errors:ErrorRequestHandler=(e,_req,res,_next)=>{
  const p=problem(e);
  const status:Record<string,number>={NOT_FOUND:404,FORBIDDEN:403,UNAUTHORIZED:401,RATE_LIMITED:429,INTERNAL_ERROR:500};
  res.status(e instanceof SyntaxError?400:status[p.code]??400).json(p);
};
app.use(errors);
