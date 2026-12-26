import { it,expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { sql, fixture } from './fixture.ts';
import { checkCart, normalize, search, edit, view } from './commerce.ts';

const data = (name:string) => JSON.parse(readFileSync('data/twiggy_genie_v1/'+name+'.json','utf8'));
it('checks every city, diet and allergen against independent source data',()=>{
  const restaurants = data('restaurants');
  const cities = new Set<string>(restaurants.map((r:{city:string})=>r.city));
  let count = 0;
  for(const d of data('dishes')){
    const r = restaurants.find((x:{id:string})=>x.id===d.restaurant_id);
    const item = {...d,city:r.city,is_open:r.is_open,derived_allergens:d.name.includes('Fish')?['fish']:[]};
    for(const city of cities) for(const diet of ['veg','jain','eggetarian','nonveg'])
      for(const allergen of ['peanut','dairy','soy','tree_nut','shellfish','gluten','egg','fish']){
        const allowed = r.city===city && r.is_open && (diet==='nonveg'||(diet==='eggetarian'?d.veg_type!=='nonveg':d.veg_type==='veg'&&(diet!=='jain'||d.jain_friendly)))
          && !d.allergens.includes(allergen) && !(allergen==='fish' && d.name.startsWith('Fish Fry'));
        const actual = !checkCart({city,diet,allergens:[allergen]},[item]);
        if(actual!==allowed) throw Error([city,diet,allergen,d.id].join(' '));
        count++;
      }
  }
  expect(count).toBe(576000);
});
it('normalizes aliases without losing unknowns',()=>{
  expect(normalize(['Peanuts','milk','nuts','seafood','kaju','sesame'])).toEqual(['peanut','dairy','tree_nut','shellfish','fish','sesame']);
});
it('rejects wrong dish matches, allergens, unsafe quantities and mixed carts',async()=>{
  const u=await fixture('Delhi');
  expect((await search(u,{query:'chicken biryani'})).code).toBe('NOT_SOLD_IN_CITY');
  await sql`update profiles set city='Pune',allergens=array['soy'] where user_id=${u}`;
  expect((await search(u,{cuisine:'Chinese'})).code).toBe('ALL_CONTAIN_ALLERGEN');
  await expect(edit(u,{dish_id:'D0001'})).rejects.toMatchObject({code:'OUT_OF_AREA'});
  await sql`update profiles set city='Bengaluru',diet='jain' where user_id=${u}`;
  await expect(edit(u,{dish_id:'D0001',diet:'nonveg'})).rejects.toMatchObject({code:'DIET_BLOCKED'});
  await sql`update profiles set diet='nonveg' where user_id=${u}`;
  for(const quantity of [0,21,1.5]) await expect(edit(u,{dish_id:'D0001',quantity})).rejects.toMatchObject({code:'BAD_QUANTITY'});
  await search(u,{exclude_allergens:['milk'],max_total:500});
  await edit(u,{dish_id:'D0001',exclude_allergens:[]});
  const [other]=await sql`select d.id from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Bengaluru' and r.is_open and r.id!='R001' and cardinality(d.allergens)=0 limit 1`;
  await expect(edit(u,{dish_id:other.id})).rejects.toMatchObject({code:'DIFFERENT_RESTAURANT'});
  await edit(u,{dish_id:'D0001',quantity:0},true);
  const [milk]=await sql`select d.id from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Bengaluru' and r.is_open and 'dairy'=any(d.allergens) limit 1`;
  await expect(edit(u,{dish_id:milk.id})).rejects.toMatchObject({code:'ALLERGEN_BLOCKED'});
  expect((await view(u)).rules.max_total).toBe(500);
  await search(u,{reset_order_rules:true});
  expect((await view(u)).rules.allergens).toEqual(['soy']);
  await sql`update restaurants set is_open=false where id='R001'`;
  await expect(edit(u,{dish_id:'D0001'})).rejects.toMatchObject({code:'RESTAURANT_CLOSED'});
});
