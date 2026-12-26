import { beforeAll,afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';

const name='test_'+randomUUID().replaceAll('-','');
const local='postgres://twiggy:twiggy@127.0.0.1:5433/';
const admin=postgres(local+'twiggy');
process.env.DATABASE_URL=local+name;
export const {sql}=await import('./sql.ts');
let created=false;
beforeAll(async()=>{
  await admin`create database ${admin(name)}`;
  created=true;
  for(const file of ['migrate','seed']) execFileSync(process.execPath,['packages/db/src/'+file+'.ts']);
},90000);
afterAll(async()=>{
  await sql.end();
  if(created) await admin`drop database ${admin(name)}`;
  await admin.end();
},30000);
export async function fixture(city='Bengaluru'):Promise<string>{
  const [u]=await sql`insert into users(is_eval) values(true) returning id`;
  await sql`insert into profiles(user_id,diet,address,city,lat,lng) select ${u.id},'nonveg','test',name,lat,lng from cities where name=${city}`;
  return u.id;
}
