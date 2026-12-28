import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { SESSION_SECONDS, setSessionCookie } from '$lib/server/cookies';
import {
	DEFAULT_PASSWORD,
	findAccountByEmail,
	checkPassword,
	recordSignIn,
	signToken
} from '$lib/server/auth';
import { logger } from '$lib/server/log';

export const POST: RequestHandler = async ({ request, cookies }) => {
	const { email, password } = await request.json();
	if (!email || !password) {
		return json({ error: 'email and password required' }, { status: 400 });
	}

	const account = await findAccountByEmail(email);
	if (
		!account ||
		!account.password_hash ||
		!(await checkPassword(password, account.password_hash))
	) {
		logger.warn({ email }, 'login failed');
		return json({ error: 'Invalid credentials' }, { status: 401 });
	}
	if (account.status === 'disabled') {
		logger.warn({ email, role: account.role }, 'login rejected: account disabled');
		return json(
			{
				error:
					account.role === 'pump'
						? 'Account disabled. Contact your Plant Manager.'
						: 'Account disabled. Contact the administrator.'
			},
			{ status: 403 }
		);
	}

	// The shared starting password is never kept: everyone but a pump replaces it at once.
	const mustChangePassword =
		account.must_change_password || (account.role !== 'pump' && password === DEFAULT_PASSWORD);
	const token = signToken(
		{
			role: account.role,
			id: account.id,
			email: account.email,
			...(mustChangePassword ? { mustChangePassword: true } : {})
		},
		mustChangePassword ? '15m' : '7d'
	);
	setSessionCookie(cookies, request, token, mustChangePassword ? 15 * 60 : SESSION_SECONDS);

	await recordSignIn(account.role, account.id);
	logger.info({ email, role: account.role }, 'login success');
	return json({ role: account.role, id: account.id, email: account.email, mustChangePassword });
};
