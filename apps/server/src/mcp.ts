import {createMcpHandler,McpServer,OAuthError,inputRequired,acceptedContent,CLIENT_CAPABILITIES_META_KEY,type ServerContext} from '@modelcontextprotocol/server';
import {approval,approvedInput} from '../../../packages/core/orders.ts';
import {toNodeHandler} from '@modelcontextprotocol/node';
import {hostHeaderValidation,requireBearerAuth} from '@modelcontextprotocol/express';
import type {Express} from 'express';
import {z} from 'zod';
import {AsyncLocalStorage} from 'node:async_hooks';
const requests=new AsyncLocalStorage<string>();
import {verify} from '../../../packages/core/auth.ts';
import {tools,call,problem,type Tool} from '../../../packages/core/tools.ts';

const handler=toNodeHandler(createMcpHandler(({authInfo})=>{
  if(!authInfo)throw new OAuthError('invalid_token','Missing authentication');
  const server=new McpServer({name:'twiggy',version:'1.0.0'},{
    instructions:'Search, add, preview, show the full summary and warnings, wait for a clear yes, then place. Never assume approval.',
  });
  for(const name of Object.keys(tools) as Tool[]){
    const t=tools[name];
    server.registerTool(name,{
      description:t.description,inputSchema:t.input,
      outputSchema:z.union([t.output,z.object({code:z.string(),message:z.string(),next_step:z.string()})]),
      annotations:{destructiveHint:['place_order','cancel_order','update_cart_item'].includes(name),
        readOnlyHint:['get_menu','view_cart','track_order'].includes(name),openWorldHint:false},
    },async (data:unknown,ctx:ServerContext)=>{
      try{
        const envelope=z.looseObject({[CLIENT_CAPABILITIES_META_KEY]:z.looseObject({
          elicitation:z.looseObject({form:z.looseObject({}).optional()}).optional(),
        }).optional()}).parse(ctx.mcpReq.envelope??{});
        const elicit=envelope[CLIENT_CAPABILITIES_META_KEY]?.elicitation;
        if(name==='place_order'&&elicit&&(elicit.form||!Object.keys(elicit).length)){
          const prompt=await approval(authInfo.clientId,data);
          if(prompt){
            const schema=z.object({confirm:z.boolean()});
            const responses=ctx.mcpReq.inputResponses;
            if(!responses)return inputRequired({inputRequests:{[prompt.key]:inputRequired.elicit({
              message:prompt.message,requestedSchema:schema,
            })}});
            data=approvedInput(prompt,acceptedContent(responses,prompt.key,schema)?.confirm);
          }
        }
        const text=JSON.stringify(await call(authInfo.clientId,name,data));
        console.log(JSON.stringify({request_id:requests.getStore(),tool:name,code:'OK'}));
        return {content:[{type:'text' as const,text}],structuredContent:JSON.parse(text)};
      }catch(e){
        const result=problem(e);
        console.log(JSON.stringify({request_id:requests.getStore(),tool:name,code:result.code}));
        return {isError:true,content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:result};
      }
    });
  }
  return server;
}));
export function mountMcp(app:Express,hostname:string){
  app.use('/mcp',hostHeaderValidation([hostname,'localhost','127.0.0.1']));
  app.post('/mcp',requireBearerAuth({verifier:{
    async verifyAccessToken(token){
      const auth=await verify(token);
      if(!auth)throw new OAuthError('invalid_token','Invalid bearer token');
      return auth;
    },
  }}),(req,res)=>requests.run(String(res.getHeader('x-request-id')),()=>handler(req,res)));
}
