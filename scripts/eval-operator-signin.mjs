// Step 2 of "attendance straight from one link": would face sign-in open the right pump?
// Replays every operator photo of the last N days (default 90) through the sign-in rule
// (worker/operatorSignInEval.js) in a READ ONLY transaction. Prints counts and rates, and the
// closest calls by id only (no faces). Exit code 1 when any photo would open a wrong pump.
//
//   npm run eval:operators            (last 90 days)
//   npm run eval:operators -- --days=30 --json
import pg from 'pg';
import { evaluateOperatorSignIn } from '../worker/operatorSignInEval.js';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const days = Number(arg('days') ?? 90);
const asJson = process.argv.includes('--json');

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
let result;
try {
	await client.query('BEGIN TRANSACTION READ ONLY');
	result = await evaluateOperatorSignIn(client, { days });
} finally {
	await client.query('ROLLBACK').catch(() => {});
	await client.end();
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;
if (asJson) console.log(JSON.stringify(result, null, 2));
else {
	const { rates } = result;
	console.log(`Face sign-in accuracy check, operator photos of the last ${days} days`);
	console.log(
		`Rule: similarity >= ${result.rule.threshold} and ${result.rule.margin} ahead of the next operator\n`
	);
	console.log(`Photos checked:              ${result.photos}`);
	console.log(`Opens the right pump:        ${result.right} (${pct(rates.right)})`);
	console.log(`  of which moved pump since: ${result.rightOtherPump}`);
	console.log(`Asks for one more photo:     ${result.ask} (${pct(rates.ask)})`);
	console.log(`Not an operator, kept out:   ${result.refused} (${pct(rates.refused)})`);
	console.log(`OPENS A WRONG PUMP:          ${result.wrong} (${pct(rates.wrong)})`);
	console.log(`\nOperators' photos that open first time: ${pct(result.openFirstTry)}`);
	console.log(
		result.pass
			? "PASS: no photo opened another operator's pump."
			: "FAIL: some photos would open another operator's pump. Do not build step 3 until this is 0."
	);
	if (result.closest.length) {
		console.log('\nClosest calls (best other operator similarity; wrong ones first):');
		for (const c of result.closest)
			console.log(
				`  ${c.outcome.padEnd(7)} other ${c.otherBest.toFixed(3)}  session ${c.session_id}  worker ${c.person_id}`
			);
	}
}
process.exitCode = result.pass ? 0 : 1;
