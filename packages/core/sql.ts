import postgres from 'postgres';
import { z } from 'zod';
export const sql=postgres(z.url({protocol:/^postgres(ql)?$/}).parse(process.env.DATABASE_URL || 'postgres://twiggy:twiggy@127.0.0.1:5433/twiggy'),{max:25,idle_timeout:10});
export type Tx=postgres.TransactionSql;
export async function ready(){
  await sql`select 1`;
  return {status:'ok'};
}
export class Refusal extends Error {
  constructor(code:string,next_step='Check the request and try again.'){
    super(code.replaceAll('_',' ').toLowerCase());
    this.code=code;
    this.next_step=next_step;
  }
  code:string;
  next_step:string;
}
export function fail(code:string,next?:string):never { throw new Refusal(code,next); }
