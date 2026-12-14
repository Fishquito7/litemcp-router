import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { PlatformStore, PublicApiKey, PublicUser, UserRole } from "../billing/platformStore.js";

export interface SessionTokenPayload {
  uid: string;
  username: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  authUser?: PublicUser;
  mcpAuth?: {
    user: PublicUser;
    apiKey: PublicApiKey;
  };
}

const SESSION_TTL_SEC = 7 * 24 * 60 * 60; // 7 days

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

export class AuthService {
  private readonly store: PlatformStore;

  constructor(store: PlatformStore) {
    this.store = store;
  }

  signSessionToken(user: PublicUser): string {
    const now = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const payload: SessionTokenPayload = {
      uid: user.id,
      username: user.username,
      role: user.role,
      iat: now,
      exp: now + SESSION_TTL_SEC
    };
    const encodedPayload = base64UrlEncode(JSON.stringify(payload));
    const sig = crypto
      .createHmac("sha256", this.store.getJwtSecret())
      .update(`${header}.${encodedPayload}`)
      .digest();
    return `${header}.${encodedPayload}.${base64UrlEncode(sig)}`;
  }

  verifySessionToken(token: string): PublicUser | null {
    if (!token) return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payloadB64, sigB64] = parts;

    const expectedSig = base64UrlEncode(
      crypto
        .createHmac("sha256", this.store.getJwtSecret())
        .update(`${header}.${payloadB64}`)
        .digest()
    );
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    try {
      const parsed = JSON.parse(base64UrlDecode(payloadB64)) as SessionTokenPayload;
      if (!parsed.uid || typeof parsed.exp !== "number") return null;
      if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
      const user = this.store.getUserById(parsed.uid);
      if (!user || user.status !== "active") return null;
      return user;
    } catch {
      return null;
    }
  }

  extractSessionUser(req: Request): PublicUser | null {
    const authHeader = req.header("authorization") ?? "";
    let token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token && typeof req.query.token === "string") {
      token = req.query.token.trim();
    }
    if (!token) return null;
    return this.verifySessionToken(token);
  }

  requireUser = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const user = this.extractSessionUser(req);
    if (!user) {
      res.status(401).json({ ok: false, error: "未登录或登录已过期，请重新登录" });
      return;
    }
    req.authUser = user;
    next();
  };

  requireAdmin = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ ok: false, error: "未登录" });
      return;
    }
    if (req.authUser.role !== "admin") {
      res.status(403).json({ ok: false, error: "仅管理员可访问此控制台接口" });
      return;
    }
    next();
  };

  /**
   * Bearer API Key authentication middleware for Streamable HTTP `/mcp`.
   * Requires `Authorization: Bearer sk-lmcp-...` with active key, active user, and positive balance.
   */
  requireMcpBearerKey = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const authHeader = req.header("authorization") ?? "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

    const verified = this.store.verifyBearerApiKey(bearer);
    if (!verified.ok) {
      res.status(verified.httpStatus).json({
        jsonrpc: "2.0",
        error: {
          code: verified.httpStatus === 402 ? -32002 : -32001,
          message: verified.reason
        },
        id: null
      });
      return;
    }

    req.mcpAuth = {
      user: verified.user,
      apiKey: verified.apiKey
    };
    next();
  };
}
