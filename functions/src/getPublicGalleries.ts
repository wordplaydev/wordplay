import type express from 'express';
import { getFirestore } from 'firebase-admin/firestore';
import type { Request } from 'firebase-functions/v2/https';

/** The same cap the galleries page asked for when it read them itself. */
const PublicGalleryLimit = 200;

/** The page asks its browser every time and the CDN answers for ten minutes,
 *  so a listing decision shows within that and never waits on a browser. */
export const PublicGalleriesCache = 'public, max-age=0, s-maxage=600';

/**
 * Serves /galleries.json (a Hosting rewrite): the approved public galleries,
 * as the galleries page lists them.
 *
 * Every visit to that page read up to two hundred gallery documents, for a
 * list that is the same for everyone and changes when a moderator decides
 * something. Read here, the CDN keeps the answer, and a thousand visitors cost
 * what one did. Nothing here is not already readable signed out.
 */
export default async function getPublicGalleries(
    _: Request,
    response: express.Response,
): Promise<void> {
    try {
        const approved = await getFirestore()
            .collection('galleries')
            .where('public', '==', true)
            // Being public is the curator's request; being approved is what
            // lists it (#1311).
            .where('moderation', '==', 'approved')
            .orderBy('id')
            .limit(PublicGalleryLimit)
            .get();
        response.set('Cache-Control', PublicGalleriesCache);
        response.status(200).json({
            galleries: approved.docs.map((gallery) => gallery.data()),
        });
    } catch (error) {
        console.error('Could not read the public galleries', error);
        // Not kept: the page falls back to reading them itself, and the next
        // visitor should get a real answer.
        response.set('Cache-Control', 'no-store');
        response.status(503).json({ error: 'unavailable' });
    }
}
