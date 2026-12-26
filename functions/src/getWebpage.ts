import type { Request } from 'firebase-functions/v2/https';
import type express from 'express';
import { lookup } from 'dns/promises';
import * as http from 'http';
import * as https from 'https';
import type { LookupFunction } from 'net';
import { fetchableURL, isPrivateAddress } from './webpageGuard.js';

/** How long a site gets to answer. Without one, a site that accepts the
 *  connection and says nothing holds an instance until the function times out. */
const TimeoutMs = 8_000;

/** The most HTML we will relay. A page is text; anything past this is either
 *  not a page or not worth an instance's memory. */
const MaxBytes = 2 * 1024 * 1024;

/** Fetch one page from a public address, answering the same three words the
 *  client has always been given when it can't. */
function fetchPage(url: URL, address: string, family: number): Promise<string> {
    // The address checked is the address connected to: resolving again inside
    // the request would let a name answer publicly once and privately next.
    const pinned: LookupFunction = (_hostname, options, callback) => {
        if (options.all) callback(null, [{ address, family }]);
        else callback(null, address, family);
    };
    const lib = url.protocol === 'https:' ? https : http;
    return new Promise((resolve) => {
        const request = lib.get(url, { lookup: pinned }, (resp) => {
            const contentType = resp.headers['content-type'];
            if (resp.statusCode !== 200) {
                console.error(`GET status: Code: ${resp.statusCode}`);
                resp.resume();
                resolve('not-available');
                return;
            }
            if (!contentType?.startsWith('text/html')) {
                console.error(`GET received ${contentType}`);
                resp.resume();
                resolve('not-html');
                return;
            }

            const chunks: Buffer[] = [];
            let bytes = 0;
            resp.on('data', (chunk: Buffer) => {
                bytes += chunk.length;
                if (bytes > MaxBytes) {
                    request.destroy();
                    resolve('not-available');
                } else chunks.push(chunk);
            });
            resp.on('end', () =>
                resolve(Buffer.concat(chunks).toString('utf8')),
            );
        });
        request.setTimeout(TimeoutMs, () => {
            request.destroy();
            resolve('not-available');
        });
        request.on('error', (err) => {
            console.error('GET error: ' + err.message);
            resolve('not-available');
        });
    });
}

export default async function getWebpage(
    request: Request,
    response: express.Response,
): Promise<void> {
    const url = fetchableURL(
        'url' in request.query && typeof request.query.url === 'string'
            ? decodeURI(request.query['url'])
            : undefined,
    );

    // Cache the response for 10 minutes to minimize requests.
    response.set('Cache-Control', 'public, max-age=600, s-maxage=600');

    if (url === undefined) {
        response.json('invalid-url');
        return;
    }

    // Every address the name answers with has to be public, since which one a
    // connection would use is not ours to choose.
    const addresses = await lookup(url.hostname, { all: true }).catch(() => []);
    // An IPv4 answer where there is one: a function has no IPv6 route out, so
    // a name that answers with both and lists IPv6 first could not be fetched.
    const first = addresses.find(({ family }) => family === 4) ?? addresses[0];
    if (
        first === undefined ||
        addresses.some(({ address }) => isPrivateAddress(address))
    ) {
        response.json('not-available');
        return;
    }

    const result = await fetchPage(url, first.address, first.family);

    response.set('Content-Length', `${new Blob([result]).size}`);

    response.json(result);
}
