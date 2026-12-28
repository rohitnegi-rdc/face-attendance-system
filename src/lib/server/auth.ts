import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { queryOne } from './db';

export function getJwtSecret(): string {
	const secret = process.env.JWT_SECRET?.trim();
	if (!secret || secret.length < 32 || secret === 'dev-secret-change-me') {
		throw new Error('JWT_SECRET must be configured with at least 32 characters');
	}
	return secret;
}

export type Role = 'admin' | 'vendor' | 'plant-manager' | 'pump';

export interface AuthToken {
	role: Role;
	id: string;
	email: string;
	mustChangePassword?: boolean;
	// Signed in with this pump link (pumpLinks.ts): revoking the link ends the session.
	linkId?: string;
	// An admin testing as this login from the Users page (src/lib/server/users.ts). The admin's own
	// session waits in the admin_return cookie; Back to admin or Log out restores it.
	actingAdmin?: { id: string; email: string };
	// Signed in by face at /operator (operatorSignIn.ts). The session belongs to the operator:
	// hooks.server.ts sets `id` to their present pump on every request, and `v` must still match
	// operators.signout_version (Sign out phone, Remove end it).
	operator?: { id: string; v: number };
}

export function signToken(
	payload: AuthToken,
	expiresIn: jwt.SignOptions['expiresIn'] = '7d'
): string {
	return jwt.sign(payload, getJwtSecret(), { expiresIn });
}

// A pump link's session has no end date of its own: it lasts until the pump logs out or the link
// is revoked, and hooks.server.ts checks the link on every request.
export function signLinkSession(payload: AuthToken): string {
	return jwt.sign(payload, getJwtSecret());
}

export function verifyToken(token: string): AuthToken | null {
	try {
		return jwt.verify(token, getJwtSecret()) as AuthToken;
	} catch {
		return null;
	}
}

// Every login except an admin starts with this password (CSV import, new plant managers, monitors,
// business managers and heads) and goes back to it when reset. Signing in with it makes every
// login except a pump choose its own password first (api/auth/login); it cannot be chosen again.
export const DEFAULT_PASSWORD = 'Test1234!';

export async function hashPassword(plain: string): Promise<string> {
	return bcrypt.hash(plain, 10);
}

export async function checkPassword(plain: string, hash: string): Promise<boolean> {
	return bcrypt.compare(plain, hash);
}

// Unified login: detect role by matching email against admins, vendors, or pumps.
export async function findAccountByEmail(email: string): Promise<{
	role: Role;
	id: string;
	email: string;
	password_hash: string;
	must_change_password: boolean;
	status?: string;
} | null> {
	const admin = await queryOne<any>(
		'SELECT id, email, password_hash, must_change_password FROM admins WHERE lower(email) = lower($1)',
		[email]
	);
	if (admin) return { role: 'admin', ...admin };

	const vendor = await queryOne<any>(
		'SELECT id, email, password_hash, must_change_password FROM vendors WHERE lower(email) = lower($1)',
		[email]
	);
	if (vendor) return { role: 'vendor', ...vendor };

	const plantManager = await queryOne<any>(
		`SELECT id, email, password_hash, must_change_password,
		        CASE WHEN disabled_at IS NULL THEN 'active' ELSE 'disabled' END AS status
		 FROM plant_managers WHERE lower(email) = lower($1)`,
		[email]
	);
	if (plantManager) return { role: 'plant-manager', ...plantManager };

	// Pumps are never asked to update their password (removed 2026-10-27): operators keep the
	// password they were given, including the default after a reset.
	const pump = await queryOne<any>(
		'SELECT id, login_email AS email, password_hash, status, FALSE AS must_change_password FROM pumps WHERE lower(login_email) = lower($1)',
		[email]
	);
	if (pump) return { role: 'pump', ...pump };

	return null;
}

const LOGIN_TABLES: Record<Role, string> = {
	admin: 'admins',
	vendor: 'vendors',
	'plant-manager': 'plant_managers',
	pump: 'pumps'
};

// When the login last signed in (migration 063), shown on the admin Users page. Called by every way
// of signing in (password, Google, pump link), never by an admin's Sign in as. A failure here never
// stops the sign-in.
export async function recordSignIn(role: Role, id: string) {
	await queryOne(`UPDATE ${LOGIN_TABLES[role]} SET last_login_at = now() WHERE id = $1`, [id]).catch(
		() => {}
	);
}
