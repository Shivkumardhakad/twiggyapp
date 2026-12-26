import {useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {z} from 'zod';

const strings=z.array(z.string());
const profile=z.object({city:z.string(),address:z.string(),diet:z.string(),allergens:strings,
  unverified_allergens:strings,default_budget:z.number().nullable(),lat:z.number(),lng:z.number()});
const dish=z.object({dish_id:z.string(),name:z.string(),price:z.number()});
const menu=z.object({restaurants:z.array(z.object({dishes:z.array(dish)})).optional(),code:z.string().optional()});
const items=z.array(dish.extend({quantity:z.number()}));
const cart=z.object({items,total:z.number(),warnings:strings,eta_minutes:z.number()});
const card=cart.extend({address:z.string(),confirmation_id:z.string(),second:z.boolean().optional()});
const question=z.object({question:z.string(),choices:strings});
const state=z.object({cart:cart.extend({rules:z.object({diet:z.string(),allergens:strings})}),
  card:card.optional(),overrides:z.record(z.string(),z.unknown()),joined:z.boolean(),guests:z.number(),
  recent:z.array(z.object({role:z.string(),content:z.unknown()})),
  orders:z.array(z.object({order_id:z.string(),status:z.string(),total:z.number()}))});
type Basket=z.infer<typeof cart>;
const headers={'Content-Type':'application/json'};
async function api(path:string,body?:unknown,method=body?'POST':'GET'){
  const res=await fetch('/api/'+path,{headers,method,body:JSON.stringify(body)});
  const data:unknown=await res.json();
  if(!res.ok)throw Error(z.object({message:z.string()}).parse(data).message);
  return data;
}
function Mark(){return <strong className="brand"><b>✦</b> twiggy <i>genie</i></strong>}
function Bowl(){return <svg viewBox="0 0 360 245" aria-hidden="true">
  <g fill="none" stroke="#542334" strokeWidth="5" strokeLinecap="round">
    <path d="M146 64q-16-13 0-27t0-25M180 65q-16-12 0-25M212 62q-15-13 0-28t0-23"/>
    <path fill="#f9b44d" d="M210 115L302 18q6-5 9 3l-82 98m-8 4 109-74q7-2 7 5l-98 82"/>
    <path fill="#fff5d9" d="M54 132Q64 87 99 98q15-37 53-22 30-19 66 0 40-2 43 26 39-6 48 36Z"/>
    <path fill="#739755" d="M64 131q-49-21-38-63 54 0 58 50-1-41 27-53 28 46-15 72"/>
    <circle fill="#ffdc83" cx="166" cy="122" r="43"/><circle fill="#ff852e" cx="166" cy="122" r="21"/>
    <path fill="#fa6943" d="M39 127h282q-14 83-104 99v10h-75v-10Q59 210 39 127Z"/>
    <path d="M49 151h262M146 177v5m68-5v5m-47 3q13 16 26 0"/>
    <path fill="#ffe589" strokeWidth="3" d="M58 6q3 27 24 28-22 2-24 27-4-24-24-27Q54 31 58 6Zm269 153q3 18 19 21-16 1-19 20-3-18-19-20 17-4 19-21Z"/>
  </g></svg>}
function Rich({text}:{text:string}){
  return <p>{text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((s,i)=>s.startsWith('**')?<strong key={i}>{s.slice(2,-2)}</strong>:s.startsWith('`')?<code key={i}>{s.slice(1,-1)}</code>:s)}</p>
}
function Summary({value,change}:{value:Basket,change?:(id:string,n:number)=>void}){
  return <>{value.items.map(d=><div className="row" key={d.dish_id}>
    <span>{d.name}<br/>{change&&<button aria-label={'Remove one '+d.name} onClick={()=>change(d.dish_id,d.quantity-1)}>−</button>} {d.quantity} × ₹{d.price} {change&&<button aria-label={'Add one '+d.name} onClick={()=>change(d.dish_id,d.quantity+1)}>+</button>}</span>
    <b>₹{d.price*d.quantity}</b></div>)}
    {!!value.items.length&&<div className="row"><b>Total · {value.eta_minutes} min</b><b>₹{value.total}</b></div>}
    {value.warnings.map(w=><p className="warning" key={w}>{w}</p>)}</>
}
const tokens=z.array(z.object({id:z.string(),expires_at:z.string()}));
const Speech=(window as Window & {webkitSpeechRecognition?:new()=>{lang:string;start():void;onresult:(e:{results:{transcript:string}[][]})=>void;onerror:()=>void;onend:()=>void}}).webkitSpeechRecognition;
function App(){
  const [page,setPage]=useState('Loading');
  const [p,setProfile]=useState<z.infer<typeof profile>>();
  const [s,setState]=useState<z.infer<typeof state>>();
  const [keys,setKeys]=useState<z.infer<typeof tokens>>([]);
  const [key,setKey]=useState('');
  const [invite,setInvite]=useState('');
  const [code,setCode]=useState('');
  const [pos,setPos]=useState<{lat:number,lng:number}>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [voice,setVoice]=useState(false);
  const [listening,listen]=useState(false);
  const [draft,setDraft]=useState('');
  const [progress,show]=useState('');
  const [trace,setTrace]=useState<string[]>([]);
  const [results,found]=useState<z.infer<typeof dish>[]>([]);
  const end=useRef<HTMLDivElement>(null);
  const version=useRef(0);
  async function refresh(){
    const n=++version.current;
    const next=state.parse(await api('state'));
    if(n===version.current)setState(next);
  }
  async function run(task:()=>Promise<void>){
    setError('');setBusy(true);
    try{await task()}catch(e){setError(e instanceof Error?e.message:'Please try again.')}
    finally{setBusy(false)}
  }
  async function load(){
    const data=profile.nullable().parse(await api('profile'));
    setProfile(data??undefined);
    if(data){await refresh();setPage('Chat')}else setPage('Profile');
  }
  useEffect(()=>{load().catch(e=>{setPage('Sign in');if(e.message!=='unauthorized')setError(e.message)})},[]);
  useEffect(()=>{
    if(!p)return;
    const source=new EventSource('/api/events');
    const update=()=>refresh().catch(()=>setError('Could not refresh. Please sign in again.'));
    source.onmessage=update;source.onopen=update;
    return ()=>source.close();
  },[p]);
  useEffect(()=>{
    // Some browsers return a promise here. React reserves the return value for cleanup.
    end.current?.scrollIntoView({block:'nearest'});
  },[progress,s?.recent.length,page,results]);
  const change=(dish_id:string,quantity?:number)=>run(async()=>{
    await api('cart/items',{dish_id,quantity},quantity===undefined?'POST':'PATCH');await refresh();
  });
  async function browse(query:string){
    const response=menu.parse(await api(query==='Desserts'?'restaurants?cuisine=Desserts':'restaurants?query='+encodeURIComponent(query)));
    found(response.restaurants?.flatMap(r=>r.dishes).slice(0,6)??[]);
    if(response.code)setError(response.code.replaceAll('_',' '));
  }
  function send(message:string){
    if(!message.trim()||busy)return;
    setDraft('');show('Thinking…');setTrace([]);found([]);
    void run(async()=>{
      try{
        const r=await fetch('/api/chat',{method:'POST',headers,body:JSON.stringify({message})});
        if(!r.ok||!r.body)throw Error('Chat unavailable. Try again.');
        const reader=r.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer='',reply='';
        while(true){
          const part=await reader.read();
          if(part.done)break;
          buffer+=part.value;
          const lines=buffer.split('\n\n');buffer=lines.pop()!;
          for(const line of lines){
            const event=z.looseObject({type:z.string(),name:z.string().optional(),text:z.string().optional(),message:z.string().optional()}).parse(JSON.parse(line.slice(6)));
            if(event.type==='tool_start'&&event.name==='search_restaurants')show('Searching the menu…');
            if(event.type==='text'){
              reply+=event.text;show(reply);
              if(event.dishes)found(z.array(dish).parse(event.dishes));
            }
            if(event.type==='tool_result'){
              const result=menu.parse(event.result);
              if(event.name==='view_cart'&&!reply)show('Checking your request… Free AI can take a few seconds.');
              setTrace(t=>[...t,(event.name??'').replaceAll('_',' ')+' · '+(result.code??'OK')]);
              if(event.name==='search_restaurants'){
                const dishes=result.restaurants?.flatMap(r=>r.dishes).slice(0,6)??[];
                found(dishes);
                if(!reply)show(dishes.length?'Menu ready. Finishing your reply…':'Checking for alternatives…');
              }else if(event.name==='add_to_cart'||event.name==='update_cart_item')found([]);
            }
            if(event.type==='question')reply=question.parse(event).question;
            if(event.type==='error')setError(event.message??String(event.code));
          }
        }
        if(voice&&reply)speechSynthesis.speak(new SpeechSynthesisUtterance(reply));
      }finally{show('');await refresh()}
    });
  }
  const [manual,preview]=useState<z.infer<typeof card>>();
  const checkout=()=>run(async()=>{
    if(!manual){preview(card.parse(await api('orders/preview',{})));return}
    try{
      await api('orders',{confirmation_id:manual.confirmation_id,reconfirm_total:manual.second?manual.total:undefined});
      preview(undefined);await refresh();
    }catch(e){
      if(e instanceof Error&&e.message==='reconfirm required')preview({...manual,second:true});
      else{preview(undefined);throw e}
    }
  });
  const notice=error&&<p className="warning" role="alert">{error}</p>;
  if(page==='Loading')return <main><Mark/> Loading…</main>;
  if(page==='Sign in'||page==='Sign up')return <main className="welcome">
    <section className="hero"><Mark/><div><h1>Good food.<br/><i>Just ask.</i></h1>
    <p>Find your favourites, from a quick dosa to a feast for friends.</p></div><Bowl/></section>
    <form onSubmit={e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.currentTarget));
      void run(async()=>{await api(page==='Sign up'?'auth/signup':'auth/login',body);await load()})}}>
      <small>YOUR FOOD ASSISTANT</small><h2>{page==='Sign up'?'Create an account':'Welcome back'}</h2>
      <label>Email<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required/></label>
      <label>Password<input name="password" type="password" autoComplete={page==='Sign up'?'new-password':'current-password'} minLength={8} placeholder="At least 8 characters" required/></label>
      {notice}<button className="primary" disabled={busy}>{busy?'Please wait…':page+' →'}</button>
      <button type="button" onClick={()=>{setError('');setPage(page==='Sign up'?'Sign in':'Sign up')}}>{page==='Sign up'?'Already registered? Sign in':'New here? Sign up'}</button>
    </form></main>;
  const tokenList=async()=>setKeys(tokens.parse(await api('tokens')));
  const current=manual??s?.card;
  return <><header><Mark/><nav>{p&&['Chat','Profile','MCP tokens'].map(n=><button key={n} aria-current={page===n} onClick={()=>{
    setPage(n);setKey('');setError('');if(n==='MCP tokens')void run(tokenList);
  }}>{n}</button>)}
    <button onClick={()=>run(async()=>{await api('auth/logout',{});location.reload()})}>Sign out</button></nav></header>
    <main>{page!=='Chat'&&notice}
    {page==='Profile'?<form onSubmit={e=>{
      e.preventDefault();const body=Object.fromEntries(new FormData(e.currentTarget));
      void run(async()=>{await api('profile',{...body,...pos,budget:Number(body.budget)||null,
        allergens:String(body.allergens).split(',').map(s=>s.trim()).filter(Boolean)},'PUT');setPos(undefined);await load()});
    }}><h2>Your food profile</h2>
      <label>City<select name="city" defaultValue={p?.city} onChange={()=>setPos(undefined)}>{['Bengaluru','Mumbai','Pune','Chennai','Delhi','Hyderabad'].map(c=><option key={c}>{c}</option>)}</select></label>
      <label>Delivery address<input required name="address" defaultValue={p?.address} placeholder="Flat, street and neighbourhood" /></label>
      <button type="button" onClick={()=>navigator.geolocation?navigator.geolocation.getCurrentPosition(({coords})=>setPos({lat:coords.latitude,lng:coords.longitude}),()=>setError('Location unavailable. Using city centre.')):setError('Location unavailable')}>{pos?'✓ Location captured':'◎ Use my location'}</button>
      <label>Diet<select name="diet" defaultValue={p?.diet}>{['nonveg','veg','eggetarian','jain'].map(d=><option key={d}>{d}</option>)}</select></label>
      <label>Allergies, separated by commas<input name="allergens" defaultValue={p&&[...p.allergens,...p.unverified_allergens].join(', ')} placeholder="Peanuts, milk"/></label>
      <label>Default budget (₹)<input type="number" name="budget" min="1" defaultValue={p?.default_budget??''}/></label>
      <button className="primary" disabled={busy}>Save profile</button>
    </form>:page==='MCP tokens'?<section className="panel"><h2>MCP tokens</h2>
      <p>Connect your assistant at {location.origin}/mcp</p>
      <button className="primary" onClick={()=>run(async()=>{setKey(z.object({token:z.string()}).parse(await api('tokens',{})).token);await tokenList()})}>Create token</button>
      {key&&<p>Copy now. Shown only once.<br/><code>{key}</code></p>}
      {keys.map(k=><div className="row" key={k.id}>Expires {new Date(k.expires_at).toLocaleDateString()}<button onClick={()=>run(async()=>{await api('tokens',{id:k.id},'DELETE');setKey('');await tokenList()})}>Revoke</button></div>)}</section>
      :s&&<div className="workspace"><section className="chat">
        <div className="row"><strong>✦ Genie</strong><span>{p?.city} · {p?.diet}</span></div>
        <div className="messages" aria-live="polite">
          {!s.recent.length&&<div className="empty"><Bowl/><h2>What are you craving?</h2><p>Tell me what sounds good, or search the menu.</p>
          {['My usual','For now','Dosa','Chicken biryani','Paneer','Desserts'].map(q=><button key={q} onClick={()=>run(()=>browse(q))}>{q}</button>)}</div>}
          {s.recent.map(({role,content},i)=>{
            const q=question.safeParse(content);
            if(role==='tool')return null;
            return <div key={i} className={role}>{typeof content==='string'?<Rich text={content}/>:q.success?<><p>{q.data.question}</p>{q.data.choices.map(c=><button key={c} onClick={()=>send(c)}>{c}</button>)}</>:null}</div>
          })}
          {results.map(d=><div className="row" key={d.dish_id}>{d.name} · ₹{d.price}<button disabled={busy} onClick={()=>change(d.dish_id)}>+ Add</button></div>)}
          {progress&&<p>{progress}</p>}
          {!!trace.length&&<details><summary>Tool activity ({trace.length})</summary>{trace.map((t,i)=><p key={i}>{t}</p>)}</details>}
          <div ref={end}/>
        </div>
        {notice}
        <div className="compose"><input aria-label="Message" value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')send(draft)}} placeholder="Ask Genie or search dishes…"/>
          {Speech&&<button onClick={()=>{const mic=new Speech();mic.lang='en-IN';mic.onresult=e=>setDraft(e.results[0][0].transcript);mic.onerror=()=>setError('Microphone unavailable');mic.onend=()=>listen(false);mic.start();listen(true)}}>{listening?'Listening…':'Mic'}</button>}
          {'speechSynthesis' in window&&<button aria-pressed={voice} onClick={()=>setVoice(!voice)}>Voice {voice?'on':'off'}</button>}
          <button disabled={busy} onClick={()=>run(()=>browse(draft))}>Search</button><button className="primary" disabled={busy} onClick={()=>send(draft)}>Send ↑</button>
        </div>
      </section><aside>
        {current&&!progress&&<section className="confirm"><small>{current.second?'CONFIRM AGAIN':'REVIEW ORDER'}</small>
          <Summary value={current}/><p>{current.address}</p><button className="primary" disabled={busy} onClick={()=>manual?checkout():send('confirm')}>{current.second?'Confirm again':'Confirm'} · ₹{current.total}</button>
          {manual&&<button onClick={()=>preview(undefined)}>Back to cart</button>}</section>}
        <h3>Your cart</h3>{!s.cart.items.length&&<p>No dishes yet.</p>}
        <Summary value={s.cart} change={change}/>
        {Object.entries(s.overrides).filter(([,v])=>v!=null&&String(v)).map(([k,v])=><button key={k} onClick={()=>run(async()=>{await api('cart/rules/'+k,{},'DELETE');await refresh()})}>{k.replaceAll('_',' ')} · {String(v)} ×</button>)}
        {!!s.cart.items.length&&!current&&<button disabled={busy} className="primary" onClick={checkout}>Review order</button>}
        <details><summary>Group order · {s.guests} guests</summary>
          <p>Cart diet · {s.cart.rules.diet}<br/>Excluded allergens · {s.cart.rules.allergens.join(', ')||'None listed'}</p>
          <p>Invite someone to add their food restrictions to your cart. Only you can place this order.</p>
          <button disabled={busy} onClick={()=>run(async()=>{
            setInvite(z.object({token:z.string()}).parse(await api('group/invite',{})).token);
          })}>Create invite</button>
          {invite&&<p>Share privately. One use within 15 minutes.<br/><code>{invite}</code></p>}
          {s.joined?<button onClick={()=>run(async()=>{await api('group/leave',{});await refresh()})}>Leave joined group</button>:
          <><p>Joining shares your diet and allergy restrictions with the host until you leave or the order closes.</p>
            <input aria-label="Guest invitation" placeholder="Paste invite code" value={code} onChange={e=>setCode(e.target.value)}/>
            <button disabled={!code||busy} onClick={()=>run(async()=>{await api('group/join',{token:code.trim()});setCode('');await refresh()})}>Join as guest</button></>}
        </details>
        <h3>Orders</h3>{!s.orders.length&&<p>Tracking appears here after checkout.</p>}
        {s.orders.map(o=><div key={o.order_id} className="row"><span>#{o.order_id.slice(0,6)} · ₹{o.total}<br/><b>{o.status.replaceAll('_',' ')}</b></span>
          {['ACCEPTED','PLACED'].includes(o.status)&&<button onClick={()=>run(async()=>{await api('orders/'+o.order_id+'/cancel',{});await refresh()})}>Cancel</button>}</div>)}
      </aside></div>}
    </main></>
}
createRoot(document.getElementById('root')!).render(<App/>);
