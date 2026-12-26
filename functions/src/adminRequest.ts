import { getAuth } from 'firebase-admin/auth';
import type { Request } from 'firebase-functions/v2/https';
import type express from 'express';
import { hasClaim } from './claims.js';

/**
 * Whether an HTTP request carries a superuser's ID token, answering 401/403
 * itself when it doesn't.
 *
 * The manual triggers send real mail and edit real GitHub issues, and a
 * function URL is public: anyone who learned it could run them in a loop. They
 * stay available for checking a deployment by hand, with
 * `Authorization: Bearer <an admin's ID token>`.
 */
export async function isAdminRequest(
    request: Request,
    response: express.Response,
): Promise<boolean> {
    const header = request.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (token === '') {
        response.status(401).json({ error: 'unauthenticated' });
        return false;
    }
    const claims = await getAuth()
        .verifyIdToken(token)
        .catch(() => undefined);
    if (!hasClaim(claims, 'admin')) {
        response.status(403).json({ error: 'permission-denied' });
        return false;
    }
    return true;
}
