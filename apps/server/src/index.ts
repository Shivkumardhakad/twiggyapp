import { app } from './app.ts';
import { simulator } from '../../../packages/core/orders.ts';

await simulator();

app.listen(3000, () => {
  console.log('Twiggy Genie listening on http://localhost:3000');
});
