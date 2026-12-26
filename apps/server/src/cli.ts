import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {app} from './app.ts';
import {turn} from './genie.ts';
import {evalToken,verify} from '../../../packages/core/auth.ts';
import {sql} from '../../../packages/core/sql.ts';
import {simulator} from '../../../packages/core/orders.ts';

const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const address=server.address();
if(!address||typeof address==='string')throw Error('Cannot start local MCP');
const url='http://127.0.0.1:'+address.port+'/mcp';
const stop=await simulator();
try{
  const {token}=await evalToken({city:'Mumbai',diet:'nonveg'});
  const user=await verify(token);
  if(!user)throw Error('Local sign-in failed');
  const lines=createInterface({input:process.stdin,output:process.stdout,prompt:'You > '});
  console.log('Genie • Mumbai • nonveg • simulated orders. Type /exit to quit.');
  if(process.stdin.isTTY)lines.prompt();
  for await(const line of lines){
    if(line.trim()==='/exit')break;
    if(line.trim())await turn(user.clientId,line,url,e=>{
      if(e.type==='text')process.stdout.write(String(e.text));
      if(e.type==='question')console.log(e.question,e.choices);
      if(e.type==='confirm_card'){
        console.log(e.items,e.address,'INR',e.total,'ETA',e.eta_minutes,'minutes',e.warnings);
        console.log(e.second?'Please confirm the total again.':'Confirm this order?');
      }
      if(e.type==='order_status')console.log(e.status,e.order_id);
      if(e.type==='error')console.log(e.code,e.message??'');
    });
    console.log();
    if(process.stdin.isTTY)lines.prompt();
  }
}finally{
  stop();
  server.close();
  await sql.end();
}
