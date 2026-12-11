// Run inside the deployed panel-api container: node < infra/tests/billing.cjs
// PostgreSQL TEMP tables shadow production tables on ONE connection. Agent
// calls are mocked: this test cannot stop, start or delete customer containers.
const assert = require('node:assert/strict');
// Isolated fixture checks always use test semantics, even on a live deployment.
process.env.STRIPE_MODE = 'test';
process.env.STRIPE_SECRET_KEY = '';
const { pool } = require('/app/dist/db');
const agent = require('/app/dist/agentClient');
const billing = require('/app/dist/billing');
const owner = '00000000-0000-4000-8000-000000000001';
const serverId = '00000000-0000-4000-8000-000000000002';
const calls = [];
agent.getStatus = async () => 'running';
agent.stopServer = async slug => { calls.push(`stop:${slug}`); };
agent.startServer = async slug => { calls.push(`start:${slug}`); };
let db;
const sub = (status = 'active', invoiceStatus = 'paid') => ({
  id: 'sub_fixture', customer: 'cus_fixture', livemode: false, status,
  metadata: { planId: 'standard', userId: owner },
  latest_invoice: { id: 'in_fixture', attempted: true, status: invoiceStatus },
  items: { data: [{ quantity: 1, price: {
    unit_amount: 1200, currency: 'chf', metadata: { planId: 'standard' },
    recurring: { interval: 'month', interval_count: 1 },
    product: { id: 'prod_fixture', metadata: { planId: 'standard' } },
  } }] },
});
const user = async () => (await db.query('SELECT * FROM users WHERE id=$1', [owner])).rows[0];
const server = async () => (await db.query('SELECT * FROM servers WHERE id=$1', [serverId])).rows[0];
async function main() {
  db = await pool.connect();
  await db.query(`
    CREATE TEMP TABLE users (id uuid PRIMARY KEY, plan_id text, stripe_customer_id text,
      subscription_status text, billing_suspended_at timestamptz);
    CREATE TEMP TABLE servers (id uuid PRIMARY KEY, owner_id uuid, slug text,
      host_memory_mb integer, status text, billing_suspended boolean DEFAULT false,
      billing_resume boolean DEFAULT false, created_at timestamptz DEFAULT now());
    CREATE TEMP TABLE subscriptions (id uuid DEFAULT gen_random_uuid(), user_id uuid,
      plan_id text, stripe_customer_id text, stripe_subscription_id text,
      status text, created_at timestamptz DEFAULT now());
  `);
  await db.query("INSERT INTO users (id,plan_id) VALUES ($1,'standard')", [owner]);
  await db.query("INSERT INTO servers (id,owner_id,slug,host_memory_mb,status) VALUES ($1,$2,'billing-fixture',5376,'running')", [serverId,owner]);

  await billing.applySubscription(db,owner,sub());
  assert.equal((await user()).plan_id,'standard');
  assert.equal(calls.length,0);
  console.log('PASS paid subscription retains access');

  await billing.applySubscription(db,owner,sub('past_due','open'));
  assert.equal((await user()).plan_id,'none');
  assert.equal((await server()).status,'suspended');
  assert.equal((await server()).billing_resume,true);
  assert.equal((await server()).host_memory_mb,5376);
  assert.deepEqual(calls,['stop:billing-fixture']);
  const suspendedAt = (await user()).billing_suspended_at.toISOString();
  await billing.applySubscription(db,owner,sub('past_due','open'));
  assert.equal((await user()).billing_suspended_at.toISOString(),suspendedAt);
  assert.equal((await db.query('SELECT count(*)::int n FROM subscriptions')).rows[0].n,1);
  console.log('PASS nonpayment suspends without deleting data or releasing reserved RAM; duplicate sync is safe');

  await billing.applySubscription(db,owner,sub());
  assert.equal((await server()).status,'running');
  assert.equal((await server()).billing_suspended,false);
  assert.equal((await user()).billing_suspended_at,null);
  assert.equal(calls.at(-1),'start:billing-fixture');
  console.log('PASS payment recovery restarts previously running server');

  await db.query("UPDATE servers SET status='stopped'");
  calls.length=0;
  await billing.applySubscription(db,owner,sub('canceled'));
  assert.equal((await user()).plan_id,'none');
  await billing.applySubscription(db,owner,sub());
  assert.equal((await server()).status,'stopped');
  assert.equal(calls.some(c=>c.startsWith('start:')),false);
  console.log('PASS cancellation revokes access; manually stopped server remains stopped after recovery');

  assert.equal(await billing.planFits(db,owner,'starter'),false);
  assert.equal(await billing.planFits(db,owner,'standard'),true);
  const incompatible=sub();
  incompatible.items.data[0].price.unit_amount=600;
  incompatible.items.data[0].price.metadata.planId='starter';
  await billing.applySubscription(db,owner,incompatible);
  assert.equal((await user()).plan_id,'none');
  assert.equal((await user()).subscription_status,'limits_exceeded');
  console.log('PASS downgrade below existing server memory fails closed');

  const pendingCancellation=sub();
  pendingCancellation.cancel_at_period_end=true;
  await billing.applySubscription(db,owner,pendingCancellation);
  assert.equal((await user()).plan_id,'standard');
  console.log('PASS period-end cancellation retains already paid service');

  await billing.applySubscription(db,owner,sub('active','open'));
  assert.equal((await user()).plan_id,'none');
  console.log('PASS failed latest invoice suspends even while Stripe subscription still says active');

  await db.query("UPDATE servers SET billing_resume=true");
  agent.startServer=async()=>{throw new Error('fixture host outage');};
  await assert.rejects(()=>billing.applySubscription(db,owner,sub()),/fixture host outage/);
  assert.equal((await server()).billing_suspended,true);
  agent.startServer=async slug=>{calls.push(`start:${slug}`);};
  await billing.applySubscription(db,owner,sub());
  assert.equal((await server()).billing_suspended,false);
  console.log('PASS host failure preserves pending recovery and retries successfully');

  const invalid=sub();
  invalid.livemode=true;
  await assert.rejects(()=>billing.applySubscription(db,owner,invalid),/live subscriptions/);
  console.log('PASS live-mode subscription rejected');
  assert.equal(billing.invoiceSubscription({parent:{subscription_details:{subscription:'sub_fixture'}}}),'sub_fixture');
  assert.equal(billing.invoiceSubscription({parent:null}),null);
  console.log('PASS invoice subscription resolution');
}
main().catch(()=>{ console.error('FAIL billing isolation test (details hidden to protect environment)'); process.exitCode=1; })
  .finally(async()=>{ if(db) db.release(); await pool.end(); });
