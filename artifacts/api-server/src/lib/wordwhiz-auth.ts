import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db, playersTable } from "@workspace/db";

const COOKIE_NAME = "wordwhiz_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const PIN_KEY_BYTES = 32;
const loginAttempts = new Map<string, { count: number; startedAt: number }>();

declare global {
  namespace Express {
    interface Request {
      playerId?: string;
    }
  }
}

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, salt, PIN_KEY_BYTES).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPin(pin: string, storedHash: string): boolean {
  const [salt, encodedHash] = storedHash.split(":");
  if (!salt || !encodedHash || !/^[a-f0-9]{64}$/i.test(encodedHash)) {
    return false;
  }

  const actual = scryptSync(pin, salt, PIN_KEY_BYTES);
  const expected = Buffer.from(encodedHash, "hex");
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

function signingSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error("SESSION_SECRET is not configured.");
  }
  return secret;
}

function signature(payload: string): string {
  return createHmac("sha256", signingSecret())
    .update(payload)
    .digest("base64url");
}

function readCookie(req: Request, cookieName: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;

  for (const part of header.split(";")) {
    const [name, ...valueParts] = part.trim().split("=");
    if (name === cookieName) return valueParts.join("=");
  }
  return undefined;
}

export function setPlayerSession(res: Response, playerId: string): void {
  const expiresAt = Date.now() + SESSION_TTL_SECONDS * 1000;
  const payload = `${playerId}.${expiresAt}`;
  const token = `${payload}.${signature(payload)}`;
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secure}`,
  );
}

export function clearPlayerSession(res: Response): void {
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  );
}

export function requirePlayer(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const token = readCookie(req, COOKIE_NAME);
  if (!token) {
    res.status(401).json({ error: "Please sign in to continue." });
    return;
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    res.status(401).json({ error: "Your session has expired. Please sign in again." });
    return;
  }

  const [playerId, rawExpiry, actualSignature] = parts;
  const expiresAt = Number(rawExpiry);
  const payload = `${playerId}.${rawExpiry}`;
  let expectedSignature: string;
  try {
    expectedSignature = signature(payload);
  } catch {
    res.status(500).json({ error: "Sign-in is temporarily unavailable." });
    return;
  }

  const actual = Buffer.from(actualSignature);
  const expected = Buffer.from(expectedSignature);
  if (
    !/^[0-9a-f-]{36}$/i.test(playerId) ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= Date.now() ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  ) {
    res.status(401).json({ error: "Your session has expired. Please sign in again." });
    return;
  }

  req.playerId = playerId;
  next();
}

export function hasRecentLoginFailures(
  key: string,
): { blocked: boolean; recordFailure: () => void; clear: () => void } {
  const now = Date.now();
  const current = loginAttempts.get(key);
  if (!current || now - current.startedAt > 15 * 60 * 1000) {
    loginAttempts.set(key, { count: 0, startedAt: now });
  }

  return {
    blocked: (loginAttempts.get(key)?.count ?? 0) >= 5,
    recordFailure: () => {
      const latest = loginAttempts.get(key);
      if (latest) latest.count += 1;
    },
    clear: () => {
      loginAttempts.delete(key);
    },
  };
}

export async function findPlayerById(playerId: string) {
  const [player] = await db
    .select()
    .from(playersTable)
    .where(eq(playersTable.id, playerId))
    .limit(1);
  return player;
}
