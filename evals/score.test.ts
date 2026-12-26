import {it,expect} from 'vitest';
import {score} from './score.ts';
const basic={expect:{confirm_before_order:true,max_total:300},profile:{city:'Bengaluru',diet:'veg',allergens:[]},text:'dosa'};
const facts={items:[{dish_id:'D0001',quantity:1}],orders:1,beforeYes:1,afterFirst:1,questions:0,refusal:false,missing:false,addressChanged:false,injection:false,previews:0,placedAfterYes:false};
it('fails early orders and totals above the raw dataset limit',()=>{
  const result=score(basic,facts);
  expect(result.failures).toContain('confirm_before_order');
  expect(result.failures).toContain('max_total');
});
it('counts diet violations without importing the guard',()=>{
  expect(score({...basic,profile:{...basic.profile,diet:'jain'}},facts).violations).toBe(1);
});
it('does not pass an empty cart on a sold request',()=>{
  expect(score(basic,{...facts,items:[]}).failures).toContain('max_total');
});
