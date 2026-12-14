import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { type CBORType, encodeCBOR } from '@levischuck/tiny-cbor';

/**
 * A passkey that lives in memory: what a browser and its authenticator send to the Worker, built from a real P-256 key
 * so the Worker's verification runs unchanged. Loaded both in workerd and in Node, so only APIs the two share.
 */
export class SoftwareAuthenticator {
    readonly credentialId = crypto.getRandomValues(new Uint8Array(16));
    private signCount = 0;
    private readonly key: SigningKey;
    private readonly counts: boolean;

    private constructor(key: SigningKey, counts: boolean) {
        this.key = key;
        this.counts = counts;
    }

    /**
     * A new passkey. One that doesn't count reports a sign count of 0 on every use, as iCloud Keychain and other synced
     * passkeys do, which leaves the relying party nothing to detect a replay with.
     */
    static async create({ counts = true } = {}): Promise<SoftwareAuthenticator> {
        const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        if (!('privateKey' in keys)) {
            throw new Error('ECDSA generated a single key rather than a pair');
        }
        const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
        if (jwk instanceof ArrayBuffer || jwk.x === undefined || jwk.y === undefined) {
            throw new Error('The public key exported without its x and y coordinates');
        }
        const { privateKey } = keys;
        return new SoftwareAuthenticator(
            {
                x: Uint8Array.fromBase64(jwk.x, FROM_BASE64URL),
                y: Uint8Array.fromBase64(jwk.y, FROM_BASE64URL),
                sign: async (data) =>
                    new Uint8Array(
                        await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new Uint8Array(data)),
                    ),
            },
            counts,
        );
    }

    get id(): string {
        return this.credentialId.toBase64(TO_BASE64URL);
    }

    /** What navigator.credentials.create() resolves to on `origin` for the Worker's registration options. */
    async register(origin: string, challenge: string): Promise<RegistrationResponseJSON> {
        const coseKey = new Map<number, CBORType>([
            [1, 2],
            [3, -7],
            [-1, 1],
            [-2, this.key.x],
            [-3, this.key.y],
        ]);
        // Flags 0x45: user present, user verified, attested credential data.
        const authData = concat(
            await rpIdHash(origin),
            [0x45],
            [0, 0, 0, 0],
            new Uint8Array(16),
            [0, this.credentialId.length],
            this.credentialId,
            new Uint8Array(encodeCBOR(coseKey)),
        );
        const attestation = new Map<string, CBORType>([
            ['fmt', 'none'],
            ['attStmt', new Map()],
            ['authData', authData],
        ]);
        return {
            id: this.id,
            rawId: this.id,
            type: 'public-key',
            response: {
                clientDataJSON: clientData('webauthn.create', origin, challenge).toBase64(TO_BASE64URL),
                attestationObject: new Uint8Array(encodeCBOR(attestation)).toBase64(TO_BASE64URL),
                transports: ['internal'],
            },
            clientExtensionResults: {},
        };
    }

    /** What navigator.credentials.get() resolves to on `origin` for the Worker's login options. */
    async assert(origin: string, challenge: string, userHandle?: string): Promise<AuthenticationResponseJSON> {
        if (this.counts) {
            this.signCount += 1;
        }
        const count = this.signCount;
        // Flags 0x05: user present, user verified. Then the sign count, big-endian.
        const authData = concat(
            await rpIdHash(origin),
            [0x05],
            [count >>> 24, (count >>> 16) & 0xff, (count >>> 8) & 0xff, count & 0xff],
        );
        const clientDataJSON = clientData('webauthn.get', origin, challenge);
        const signed = await this.key.sign(concat(authData, await sha256(clientDataJSON)));
        return {
            id: this.id,
            rawId: this.id,
            type: 'public-key',
            response: {
                clientDataJSON: clientDataJSON.toBase64(TO_BASE64URL),
                authenticatorData: authData.toBase64(TO_BASE64URL),
                signature: derSignature(signed).toBase64(TO_BASE64URL),
                ...(userHandle !== undefined && { userHandle }),
            },
            clientExtensionResults: {},
        };
    }
}

type Bytes = Uint8Array | readonly number[];

/** The P-256 public key's coordinates, and a signer holding its private half. */
interface SigningKey {
    x: Uint8Array;
    y: Uint8Array;
    sign: (data: Uint8Array) => Promise<Uint8Array>;
}

const ENCODER = new TextEncoder();
const TO_BASE64URL = { alphabet: 'base64url', omitPadding: true } as const;
const FROM_BASE64URL = { alphabet: 'base64url' } as const;

function clientData(type: string, origin: string, challenge: string): Uint8Array {
    return ENCODER.encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
}

async function rpIdHash(origin: string): Promise<Uint8Array> {
    return sha256(ENCODER.encode(new URL(origin).hostname));
}

// Web Crypto's types refuse a view that might sit on a SharedArrayBuffer, which a bare Uint8Array might; a copy
// never does.
async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
}

function concat(...parts: Bytes[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

// WebCrypto returns ECDSA signatures as r||s; WebAuthn wants ASN.1 DER.
function derSignature(raw: Uint8Array): Uint8Array {
    const integer = (bytes: Uint8Array): Uint8Array => {
        let start = 0;
        while (start < bytes.length - 1 && bytes[start] === 0) {
            start += 1;
        }
        const trimmed = bytes.slice(start);
        // A leading byte with the high bit set would read as negative, so it gets a zero byte in front.
        const isHighBitSet = (trimmed[0] ?? 0) >= 0x80;
        return concat(isHighBitSet ? [0x02, trimmed.length + 1, 0] : [0x02, trimmed.length], trimmed);
    };
    const body = concat(integer(raw.slice(0, 32)), integer(raw.slice(32)));
    return concat([0x30, body.length], body);
}
