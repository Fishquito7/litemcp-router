import crypto from "node:crypto";
import type { CustomMcpServerRecord, CustomServerOAuthConfig } from "../types.js";
import { logger } from "../utils/logger.js";

export interface OAuthDiscoveredMetadata {
  issuer?: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  registrationEndpoint?: string;
  scopesSupported?: string[];
  resource?: string;
}

export interface OAuthTokenBundle {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  expiresAt: string | null;
}

interface PendingAuthFlow {
  state: string;
  userId: string;
  serverId: string;
  codeVerifier: string;
  redirectUri: string;
  createdAtMs: number;
}

const FLOW_TTL_MS = 10 * 60 * 1000;
const REFRESH_SKEW_MS = 60 * 1000;

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash("sha256").update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

function parseTokenResponse(
  payload: Record<string, unknown>,
  fallbackRefreshToken?: string
): OAuthTokenBundle {
  const accessToken = typeof payload.access_token === "string" ? payload.access_token.trim() : "";
  if (!accessToken) {
    const errDesc =
      typeof payload.error_description === "string"
        ? payload.error_description
        : typeof payload.error === "string"
          ? payload.error
          : "OAuth token endpoint did not return access_token";
    throw new Error(errDesc);
  }

  const refreshToken =
    typeof payload.refresh_token === "string" && payload.refresh_token.trim()
      ? payload.refresh_token.trim()
      : fallbackRefreshToken;
  const tokenType =
    typeof payload.token_type === "string" && payload.token_type.trim()
      ? payload.token_type.trim()
      : "Bearer";
  const expiresInSec = Number(payload.expires_in);
  const expiresAt =
    Number.isFinite(expiresInSec) && expiresInSec > 0
      ? new Date(Date.now() + expiresInSec * 1000).toISOString()
      : null;

  return {
    accessToken,
    refreshToken,
    tokenType,
    expiresAt
  };
}

export class OAuthManager {
  private readonly pendingFlows = new Map<string, PendingAuthFlow>();

  private cleanupExpiredFlows(): void {
    const now = Date.now();
    for (const [state, flow] of this.pendingFlows.entries()) {
      if (now - flow.createdAtMs > FLOW_TTL_MS) {
        this.pendingFlows.delete(state);
      }
    }
  }

  /**
   * Implements RFC 9728 (Protected Resource Metadata) + RFC 8414 (Authorization Server Metadata)
   * discovery used by MCP OAuth 2.1 servers.
   */
  async discoverMetadata(targetUrl: string): Promise<OAuthDiscoveredMetadata> {
    const parsed = new URL(targetUrl);
    const origin = parsed.origin;
    let authServerOrigin = origin;
    let resourceUrl: string | undefined;

    const fetchJsonSafe = async (url: string): Promise<Record<string, unknown> | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(url, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal
        });
        if (!res.ok) return null;
        return (await res.json()) as Record<string, unknown>;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    // Step 1: RFC 9728 Protected Resource Metadata
    const prmCandidates = [
      `${origin}/.well-known/oauth-protected-resource${parsed.pathname === "/" ? "" : parsed.pathname}`,
      `${origin}/.well-known/oauth-protected-resource`
    ];
    for (const prmUrl of prmCandidates) {
      const prm = await fetchJsonSafe(prmUrl);
      if (prm) {
        if (typeof prm.resource === "string") resourceUrl = prm.resource;
        if (Array.isArray(prm.authorization_servers) && typeof prm.authorization_servers[0] === "string") {
          authServerOrigin = prm.authorization_servers[0].replace(/\/+$/, "");
          break;
        }
      }
    }

    // Step 2: RFC 8414 Authorization Server Metadata (or OIDC fallback)
    const asCandidates = [
      `${authServerOrigin}/.well-known/oauth-authorization-server`,
      `${authServerOrigin}/.well-known/openid-configuration`
    ];
    for (const asUrl of asCandidates) {
      const meta = await fetchJsonSafe(asUrl);
      if (meta && (typeof meta.token_endpoint === "string" || typeof meta.authorization_endpoint === "string")) {
        return {
          issuer: typeof meta.issuer === "string" ? meta.issuer : undefined,
          authorizationEndpoint:
            typeof meta.authorization_endpoint === "string" ? meta.authorization_endpoint : undefined,
          tokenEndpoint: typeof meta.token_endpoint === "string" ? meta.token_endpoint : undefined,
          registrationEndpoint:
            typeof meta.registration_endpoint === "string" ? meta.registration_endpoint : undefined,
          scopesSupported: Array.isArray(meta.scopes_supported)
            ? meta.scopes_supported.map((s) => String(s))
            : undefined,
          resource: resourceUrl
        };
      }
    }

    throw new Error(
      `未在 ${origin} 发现标准的 /.well-known/oauth-authorization-server 或 /.well-known/oauth-protected-resource 元数据，请手动填写 Authorization URL 与 Token URL`
    );
  }

  /**
   * Starts an OAuth 2.0 Authorization Code + PKCE (S256) flow bound strictly to (userId, serverId).
   */
  startAuthorizationCodeFlow(params: {
    userId: string;
    server: CustomMcpServerRecord;
    defaultRedirectUri: string;
  }): { authorizeUrl: string; state: string; redirectUri: string } {
    this.cleanupExpiredFlows();
    const oauth = params.server.auth.oauth;
    if (!oauth?.authorizationUrl || !oauth?.tokenUrl) {
      throw new Error("OAuth 授权码模式需要配置 Authorization URL 和 Token URL");
    }
    if (!oauth.clientId) {
      throw new Error("OAuth 授权码模式需要配置 Client ID");
    }

    const state = crypto.randomBytes(24).toString("hex");
    const { codeVerifier, codeChallenge } = createPkcePair();
    const redirectUri = oauth.redirectUri?.trim() || params.defaultRedirectUri;

    this.pendingFlows.set(state, {
      state,
      userId: params.userId,
      serverId: params.server.id,
      codeVerifier,
      redirectUri,
      createdAtMs: Date.now()
    });

    const url = new URL(oauth.authorizationUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", oauth.clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    if (oauth.scope?.trim()) {
      url.searchParams.set("scope", oauth.scope.trim());
    }
    if (oauth.audience?.trim()) {
      url.searchParams.set("audience", oauth.audience.trim());
    }

    return {
      authorizeUrl: url.toString(),
      state,
      redirectUri
    };
  }

  consumePendingFlow(state: string): PendingAuthFlow | null {
    this.cleanupExpiredFlows();
    const flow = this.pendingFlows.get(state) ?? null;
    if (flow) {
      this.pendingFlows.delete(state);
    }
    return flow;
  }

  /**
   * Exchanges authorization code + PKCE code_verifier for tokens.
   */
  async exchangeAuthorizationCode(params: {
    server: CustomMcpServerRecord;
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<OAuthTokenBundle> {
    const oauth = params.server.auth.oauth;
    if (!oauth?.tokenUrl || !oauth.clientId) {
      throw new Error("OAuth Server missing tokenUrl or clientId");
    }

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: params.redirectUri,
      client_id: oauth.clientId,
      code_verifier: params.codeVerifier
    });
    if (oauth.clientSecret) {
      body.set("client_secret", oauth.clientSecret);
    }

    return this.postTokenEndpoint(oauth.tokenUrl, body, oauth.clientId, oauth.clientSecret);
  }

  /**
   * Acquires an OAuth 2.0 access token using the Client Credentials grant.
   */
  async fetchClientCredentialsToken(oauth: CustomServerOAuthConfig): Promise<OAuthTokenBundle> {
    if (!oauth.tokenUrl || !oauth.clientId || !oauth.clientSecret) {
      throw new Error("OAuth Client Credentials 模式需要填写 Token URL、Client ID 和 Client Secret");
    }

    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: oauth.clientId,
      client_secret: oauth.clientSecret
    });
    if (oauth.scope?.trim()) body.set("scope", oauth.scope.trim());
    if (oauth.audience?.trim()) body.set("audience", oauth.audience.trim());

    return this.postTokenEndpoint(oauth.tokenUrl, body, oauth.clientId, oauth.clientSecret);
  }

  /**
   * Refreshes an expired OAuth 2.0 access token via refresh_token.
   */
  async refreshAccessToken(oauth: CustomServerOAuthConfig): Promise<OAuthTokenBundle> {
    if (!oauth.tokenUrl || !oauth.refreshToken) {
      throw new Error("缺少 refresh_token 或 tokenUrl，请重新完成 OAuth 授权");
    }
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: oauth.refreshToken
    });
    if (oauth.clientId) body.set("client_id", oauth.clientId);
    if (oauth.clientSecret) body.set("client_secret", oauth.clientSecret);
    if (oauth.scope?.trim()) body.set("scope", oauth.scope.trim());

    return this.postTokenEndpoint(
      oauth.tokenUrl,
      body,
      oauth.clientId,
      oauth.clientSecret,
      oauth.refreshToken
    );
  }

  /**
   * Ensures the given OAuth config has a non-expired access token, refreshing or fetching automatically.
   */
  async ensureValidToken(
    server: CustomMcpServerRecord,
    persistTokens: (bundle: OAuthTokenBundle) => void
  ): Promise<OAuthTokenBundle> {
    const oauth = server.auth.oauth;
    if (!oauth) {
      throw new Error(`服务器 ${server.name} 未配置 OAuth 参数`);
    }

    const now = Date.now();
    const expMs = oauth.expiresAt ? Date.parse(oauth.expiresAt) : null;
    const stillValid = Boolean(
      oauth.accessToken && (expMs === null || !Number.isFinite(expMs) || expMs - REFRESH_SKEW_MS > now)
    );

    if (stillValid && oauth.accessToken) {
      return {
        accessToken: oauth.accessToken,
        refreshToken: oauth.refreshToken,
        tokenType: oauth.tokenType || "Bearer",
        expiresAt: oauth.expiresAt ?? null
      };
    }

    if (oauth.grantType === "client_credentials") {
      const fresh = await this.fetchClientCredentialsToken(oauth);
      persistTokens(fresh);
      return fresh;
    }

    if (oauth.refreshToken) {
      try {
        const refreshed = await this.refreshAccessToken(oauth);
        persistTokens(refreshed);
        return refreshed;
      } catch (err) {
        logger.warn("OAuthManager", "Refresh token exchange failed", {
          serverId: server.id,
          error: err instanceof Error ? err.message : String(err)
        });
        throw new Error(
          `OAuth 令牌刷新失败，请点击「OAuth 授权」重新登录认证（${err instanceof Error ? err.message : String(err)}）`
        );
      }
    }

    throw new Error(`服务 "${server.name}" 尚未完成 OAuth 授权，请先在控制台点击「OAuth 授权」`);
  }

  private async postTokenEndpoint(
    tokenUrl: string,
    body: URLSearchParams,
    clientId?: string,
    clientSecret?: string,
    fallbackRefreshToken?: string
  ): Promise<OAuthTokenBundle> {
    const execFetch = async (useBasicAuth: boolean): Promise<Response> => {
      const headers: Record<string, string> = {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json"
      };
      const paramsCopy = new URLSearchParams(body);
      if (useBasicAuth && clientId && clientSecret) {
        headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
        paramsCopy.delete("client_id");
        paramsCopy.delete("client_secret");
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        return await fetch(tokenUrl, {
          method: "POST",
          headers,
          body: paramsCopy.toString(),
          signal: controller.signal
        });
      } finally {
        clearTimeout(timer);
      }
    };

    let res = await execFetch(false);
    // Some strict OAuth servers require HTTP Basic Auth for confidential clients
    if (res.status === 401 && clientId && clientSecret) {
      res = await execFetch(true);
    }

    const rawText = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      // Some providers return form-encoded token response (e.g. GitHub without Accept header)
      const sp = new URLSearchParams(rawText);
      for (const [k, v] of sp.entries()) parsed[k] = v;
    }

    if (!res.ok) {
      const reason =
        typeof parsed.error_description === "string"
          ? parsed.error_description
          : typeof parsed.error === "string"
            ? parsed.error
            : `HTTP ${res.status}: ${rawText.slice(0, 180)}`;
      throw new Error(`OAuth Token 换取失败: ${reason}`);
    }

    return parseTokenResponse(parsed, fallbackRefreshToken);
  }
}
