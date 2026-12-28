// Operator face sign-in (migration 064), step 3 of "attendance straight from one link": one link
// for the whole company, /operator. The operator takes their photo; a face that is clearly one
// registered operator (worker/operators.js signInOperator: 0.40 and 0.10 ahead of the next, the
// rule measured by scripts/eval-operator-signin.mjs) opens their pump. The session belongs to the
// operator, not the pump: hooks.server.ts looks up their present pump on every request, so a move
// by the plant manager needs nothing on the phone. Pump IDs, passwords and pump links are untouched.
import type { Cookies, RequestEvent } from '@sveltejs/kit';
import type { AuthToken } from './auth';
import { recordSignIn, signLinkSession } from './auth';
import { LINK_SESSION_SECONDS, setSessionCookie } from './cookies';
import { pool, queryOne } from './db';
import { logger } from './log';
import { faceMatchThreshold } from './matching';
import { readFace } from './operators';
import { signInOperator } from '../../../worker/operators.js';

// A forwarded link opens nothing without a registered face; repeated failed photos from one
// address are slowed down so faces cannot be tried one after another.
export const MAX_FAILED_TRIES = 12;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const failures = new Map<string, { count: number; since: number }>();

function failuresOf(address: string) {
	const entry = failures.get(address);
	if (!entry || Date.now() - entry.since > FAIL_WINDOW_MS) return 0;
	return entry.count;
}
export const tooManyTries = (address: string) => failuresOf(address) >= MAX_FAILED_TRIES;

// Whose tries these are: the phone's address as the proxy passes it, with its browser, so phones
// behind one address (or a proxy that passes none) are not slowed down together.
export function tryKey(event: RequestEvent) {
	const forwarded = event.request.headers.get('x-forwarded-for')?.split(',')[0].trim();
	let address = forwarded || event.request.headers.get('x-real-ip') || '';
	if (!address) {
		try {
			address = event.getClientAddress();
		} catch {
			address = 'unknown';
		}
	}
	return `${address}|${event.request.headers.get('user-agent')?.slice(0, 200) ?? ''}`;
}
function noteFailure(address: string) {
	const entry = failures.get(address);
	if (!entry || Date.now() - entry.since > FAIL_WINDOW_MS)
		failures.set(address, { count: 1, since: Date.now() });
	else entry.count++;
	if (failures.size > 5000) failures.clear();
}

export type SignInAnswer =
	| { result: 'signed_in'; pumpCode: string; name: string | null }
	// Close to someone, not clear enough: one more photo. The system never guesses.
	| { result: 'again' }
	// Nobody registered looks like this: the screen offers Register (operatorRequests.ts).
	| { result: 'unknown' }
	// Registered, but face sign-in is not switched on for their Area yet: use the pump login.
	| { result: 'not_on' }
	// Their pump's login is switched off.
	| { result: 'pump_off' }
	| { result: 'problem'; message: string }
	| { result: 'slow_down' };

type OperatorState = {
	id: string;
	status: string;
	signout_version: number;
	pump_id: string;
	pump_code: string;
	login_email: string;
	pump_status: string;
	enabled: boolean;
	name: string | null;
	open_pump_id: string | null;
	open_pump_email: string | null;
};

// The operator and where they work now. open_pump: a shift they started by face at another pump
// is still open, so they stay there until it ends (no shift is left without its end).
async function operatorState(id: string) {
	return queryOne<OperatorState>(
		`SELECT o.id, o.status, o.signout_version, o.pump_id, pu.pump_code, pu.login_email,
		        pu.status AS pump_status, COALESCE(a.operator_link_enabled, false) AS enabled,
		        COALESCE(o.name, (SELECT p.name FROM persons p WHERE p.operator_id = o.id
		          AND p.name IS NOT NULL ORDER BY p.last_seen_at DESC NULLS LAST LIMIT 1)) AS name,
		        open.pump_id AS open_pump_id, open.login_email AS open_pump_email
		 FROM operators o
		 JOIN pumps pu ON pu.id = o.pump_id
		 JOIN plants pl ON pl.id = pu.plant_id
		 JOIN areas a ON a.id = pl.area_id
		 LEFT JOIN LATERAL (
		   SELECT s.pump_id, op.login_email FROM attendance_sessions s JOIN pumps op ON op.id = s.pump_id
		   WHERE s.operator_id = o.id AND s.pump_id <> o.pump_id AND s.session_type = 'morning'
		     AND s.pairing_status = 'open' AND s.status <> 'failed'
		   ORDER BY s.submitted_at DESC LIMIT 1) open ON true
		 WHERE o.id = $1`,
		[id]
	);
}

const usable = (state: OperatorState | null): state is OperatorState =>
	Boolean(state && state.status === 'active' && state.enabled && state.pump_status !== 'disabled');

// Signs the phone in as the operator. Also used when a plant manager approves a request.
export async function startOperatorSession(
	cookies: Cookies,
	request: Request,
	operatorId: string
): Promise<SignInAnswer> {
	const state = await operatorState(operatorId);
	if (!state || state.status !== 'active') return { result: 'unknown' };
	if (!state.enabled) return { result: 'not_on' };
	if (state.pump_status === 'disabled') return { result: 'pump_off' };
	const token = signLinkSession({
		role: 'pump',
		id: state.open_pump_id ?? state.pump_id,
		email: state.open_pump_email ?? state.login_email,
		operator: { id: state.id, v: state.signout_version }
	});
	setSessionCookie(cookies, request, token, LINK_SESSION_SECONDS);
	await pool.query('UPDATE operators SET last_sign_in_at = now() WHERE id = $1', [state.id]);
	await recordSignIn('pump', state.pump_id);
	logger.info({ operatorId: state.id, pumpId: state.pump_id }, 'operator signed in by face');
	return { result: 'signed_in', pumpCode: state.pump_code, name: state.name };
}

export async function signInWithPhoto(
	photo: File,
	cookies: Cookies,
	request: Request,
	address: string
): Promise<SignInAnswer> {
	if (tooManyTries(address)) return { result: 'slow_down' };
	const face = await readFace(photo, { largest: true });
	if (face.problem !== undefined) return { result: 'problem', message: face.problem };
	const match = await signInOperator(pool, face.vector);
	if (!match || match.similarity < faceMatchThreshold()) {
		noteFailure(address);
		return { result: 'unknown' };
	}
	if (!match.clear) {
		noteFailure(address);
		logger.info(
			{ operatorId: match.id, similarity: match.similarity, runnerUp: match.runnerUp?.similarity },
			'operator face sign-in not clear, asked for one more photo'
		);
		return { result: 'again' };
	}
	return startOperatorSession(cookies, request, match.id);
}

// hooks.server.ts, on every request of a face sign-in: the session as the operator's present
// pump, or null when it has ended (removed, Sign out phone, Area switched off, pump disabled).
export async function resolveOperatorSession(auth: AuthToken): Promise<AuthToken | null> {
	if (!auth.operator) return auth;
	const state = await operatorState(auth.operator.id);
	if (!usable(state) || state.signout_version !== auth.operator.v) return null;
	return {
		...auth,
		id: state.open_pump_id ?? state.pump_id,
		email: state.open_pump_email ?? state.login_email
	};
}

// The face and name shown at the top of the pump screen for a face sign-in.
export async function operatorBadge(id: string) {
	return queryOne<{ name: string | null; photo: string | null }>(
		`SELECT COALESCE(o.name, (SELECT p.name FROM persons p WHERE p.operator_id = o.id
		          AND p.name IS NOT NULL ORDER BY p.last_seen_at DESC NULLS LAST LIMIT 1)) AS name,
		        o.photo
		 FROM operators o WHERE o.id = $1`,
		[id]
	);
}
