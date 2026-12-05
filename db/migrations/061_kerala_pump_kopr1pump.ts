// New Kerala pump KOPR1PUMP at KER-Kochi 1 Edyar, vendor PR ENTERPRISES (user, 2026-12-05).
// Same importCsv() as the admin CSV upload: login kopr1pump@pumps.rdc, password DEFAULT_PASSWORD,
// change forced at first sign-in. Safe to rerun (pumps upsert on code).
// The plant must already be there: if not, the pump is skipped with a message, never creating a
// second plant under a slightly different name. The vendor is reused when one with the same name
// in any letter case exists; otherwise importCsv creates it (prenterprises@vendors.rdc).
import { query, queryOne } from '../../src/lib/server/db.ts';
import { importCsv } from '../../src/lib/server/csvImport.ts';

const AREA = 'Kerala';
const PLANT = 'KER-Kochi 1 Edyar';
const PUMP = 'KOPR1PUMP';
const VENDOR = 'PR ENTERPRISES';

export default async function up(): Promise<void> {
	if (!(await queryOne('SELECT 1 FROM pumps LIMIT 1'))) {
		console.log('  no pumps yet, skipping (an empty database is not the real one)');
		return;
	}
	const admin = await queryOne<{ id: string }>('SELECT id FROM admins ORDER BY created_at LIMIT 1');
	if (!admin) throw new Error('no admin to record the import against');

	const plant = await queryOne<{ area: string; plant: string }>(
		`SELECT a.name AS area, pl.name AS plant FROM areas a JOIN plants pl ON pl.area_id = a.id
		 WHERE lower(a.name) = lower($1) AND lower(pl.name) = lower($2)`,
		[AREA, PLANT]
	);
	if (!plant) {
		console.log(
			`  SKIPPED ${PUMP}: no plant "${PLANT}" in Area "${AREA}". Add it by the admin CSV upload.`
		);
		return;
	}
	const vendor = await queryOne<{ name: string }>(
		`SELECT name FROM vendors WHERE lower(name) = lower($1) AND area_id IS NULL
		 ORDER BY created_at LIMIT 1`,
		[VENDOR]
	);

	const csv = [
		'Area Name,Plant Name,PUMP Name,Vendor Name',
		[plant.area, plant.plant, PUMP, vendor?.name ?? VENDOR].join(',')
	].join('\n');
	const summary = await importCsv(csv);
	if (summary.errors.length) {
		throw new Error(`${PUMP} import had errors: ${JSON.stringify(summary.errors)}`);
	}
	await query(
		`INSERT INTO csv_imports (admin_id, filename, rows_total, rows_created, rows_skipped, errors_json)
		 VALUES ($1, $2, $3, $4, $5, '[]')`,
		[
			admin.id,
			'061_kerala_pump_kopr1pump (migration)',
			summary.rows_total,
			summary.rows_created,
			summary.rows_skipped
		]
	);
	console.log(
		`  ${PUMP}: ${summary.pumps_created} added, ${summary.pumps_updated} already there, ` +
			`${summary.vendors_created} vendor added`
	);
}
