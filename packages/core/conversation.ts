import {z} from 'zod';
import {sql,fail} from './sql.ts';
import {normalize} from './commerce.ts';

const yes=new Set(['yes','ok','ok go ahead','haan','haan kar do','haan bhai kar do','theek hai','confirm']);
export const clearYes=(message:string)=>yes.has(message.trim().toLowerCase().replace(/\s+/g,' '));
// Match the entire request so a new allergy, price or quantity isn't silently skipped.
export function wantsAlternatives(message:string,hasPreview:boolean){
  const text=message.toLowerCase().replace(/[?,!.]+/g,' ').replace(/\s+/g,' ').trim()
    .replace(/^(?:bhai|please|kya) /,'').replace(/ (?:please|bhai)$/,'');
  if(hasPreview&&/^(?:something else|something different|kuchh? (?:aur|or|alag))$/.test(text))return false;
  return /^(?:aur|or) (?:kuchh?|koi(?: options?| dish)?|options?)(?: (?:mil sakth?[ai](?: hai| hain)?|hai|hain|dikhao|batao|suggest karo))?(?: kya)?$/.test(text)
    || /^kuchh? (?:aur|or|alag)(?: dikhao| batao| hai)?$/.test(text)
    || /^(?:(?:show|give)(?: me)? )?(?:more(?: options| choices| dishes)?|anything else|something else|other options|any other options|something different)$/.test(text);
}
// Only shortcut complete, generic suggestion requests. Extra conditions need the agent.
export function suggestionBudget(message:string){
  const text=message.toLowerCase().replace(/\s+/g,' ').replace(/[?.!]+$/,'').trim();
  const amount=/^(?:muj?h?e )?(?:₹|rs\.? ?)?(\d{1,7}) ?(?:rupees|rs|rupaye)? ?(?:mein|me|main|ke andar) kuch(?: (?:ac+ha|achha|badhiya))?(?: kh?ana)?(?: hai| batao| dikhao| chahiye| suggest karo)?$/.exec(text)
    ?? /^(?:suggest|show me|find) (?:something|food|a meal)(?: good)? (?:under|within) (?:₹|rs\.? ?)?(\d{1,7})(?: rupees| rs)?$/.exec(text);
  return amount?Number(amount[1]):undefined;
}
export function exclusions(message:string){
  const names='peanuts?|moongfali|milk|dairy|nuts?|tree nuts?|seafood|shellfish|fish|kaju|soy|eggs?|gluten|sesame|cashews?';
  const found=[];
  const re=new RegExp('\\b(?:no |without |allergic to |allergy to |avoid )('+names+')\\b|\\b('+names+') (?:se allergy|allergy|nahi)','gi');
  for(const match of message.matchAll(re))found.push(match[1]??match[2]);
  return normalize(found);
}
const cardSchema=z.looseObject({confirmation_id:z.uuid(),total:z.number(),expires_at:z.string(),second:z.boolean().optional()});
export type Card=z.infer<typeof cardSchema>;
export async function conversation(user:string){
  let [row]=await sql`select * from conversations where user_id=${user} limit 1`;
  if(!row)[row]=await sql`insert into conversations(user_id) values(${user}) returning *`;
  const recent=await sql`select role,content from messages where conversation_id=${row.id}
    order by created_at desc limit 12`;
  const saved=cardSchema.safeParse(row.card);
  return {id:String(row.id),asked:Boolean(row.question_asked),card:saved.success?saved.data:undefined,
    recent:recent.reverse().map(r=>({role:r.role,content:r.content}))};
}
export async function saveState(id:string,asked:boolean,card?:Card){
  await sql`update conversations set question_asked=${asked},confirmation_id=${card?.confirmation_id??null},
    card=${card?sql.json(JSON.parse(JSON.stringify(card))):null} where id=${id}`;
}
export async function remember(id:string,role:string,content:unknown){
  await sql`insert into messages(conversation_id,role,content) values(${id},${role},${sql.json(JSON.parse(JSON.stringify(content)))})`;
}

// Reserve before each network request, including retries. A failed request retains
// its reservation because the provider may have billed it before disconnecting.
export async function reserve(){
  const cap=Math.floor(z.coerce.number().min(0).max(1000).parse(process.env.DAILY_LLM_USD||1)*1e6);
  const day=new Date().toISOString().slice(0,10);
  const amount=50000;
  if(cap<amount)fail('DAILY_LIMIT');
  const rows=await sql`insert into daily_spend(day,micro_usd) values (${day},${amount})
    on conflict(day) do update set micro_usd=daily_spend.micro_usd+${amount}
    where daily_spend.micro_usd+${amount}<=${cap} returning day`;
  if(!rows.length)fail('DAILY_LIMIT');
  return async (cost:number)=>{
    await sql`update daily_spend set micro_usd=micro_usd-${amount}+${Math.ceil(cost)} where day=${day}`;
  };
}
