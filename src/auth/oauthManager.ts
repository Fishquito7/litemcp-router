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
  wwwAuthScope?: string;
}

export interface OAuthTokenBundle {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  expiresAt: string | null;
}

export interface OAuthDynamicClientInfo {
  clientId: string;
  clientSecret?: string;
}

export class OAuthBootstrapError extends Error {
  readonly code: "NEEDS_MANUAL_CLIENT_ID" | "DISCOVERY_FAILED" | "DCR_FAILED";
  readonly discovered?: OAuthDiscoveredMetadata;

  constructor(
    message: string,
    code: "NEEDS_MANUAL_CLIENT_ID" | "DISCOVERY_FAILED" | "DCR_FAILED",
    discovered?: OAuthDiscoveredMetadata
  ) {
    super(message);
    this.name = "OAuthBootstrapError";
    this.code = code;
    this.discovered = discovered;
  }
}

interface PendingAuthFlow {
  state: string;
  userId: string;
  serverId: string;
  codeVerifier: string;
  redirectUri: string;
  resource?: string;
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

function parseWwwAuthenticate(headerVal: string | null): {
  resourceMetadataUrl?: string;
  scope?: string;
} {
  if (!headerVal) return {};
  const rmMatch = headerVal.match(/resource_metadata="([^"]+)"/i);
  const scopeMatch = headerVal.match(/scope="([^"]+)"/i);
  return {
    resourceMetadataUrl: rmMatch?.[1],
    scope: scopeMatch?.[1]
  };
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
   * Implements full MCP OAuth 2.1 Discovery:
   * 1. Probes the MCP endpoint for 401 `WWW-Authenticate: Bearer resource_metadata="..."`
   * 2. Fetches RFC 9728 Protected Resource Metadata (`/.well-known/oauth-protected-resource`)
   * 3. Fetches RFC 8414 Authorization Server Metadata or OIDC Discovery (`/.well-known/oauth-authorization-server` / `openid-configuration`)
   */
  async discoverMetadata(targetUrl: string): Promise<OAuthDiscoveredMetadata> {
    const parsed = new URL(targetUrl);
    const origin = parsed.origin;
    let authServerUrl = origin;
    let resourceUrl: string | undefined;
    let prmScopes: string[] | undefined;
    let wwwAuthScope: string | undefined;
    let hintedResourceMetadataUrl: string | undefined;

    const fetchJsonSafe = async (url: string): Promise<Record<string, unknown> | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(url, {
          method: "GET",
          headers: { Accept: "application/json", "MCP-Protocol-Version": "2025-03-26" },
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

    // Step 1: Probe the MCP endpoint directly to capture RFC 9728 WWW-Authenticate challenge
    const probeEndpoint = async (method: "POST" | "GET"): Promise<void> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(targetUrl, {
          method,
          headers:
            method === "POST"
              ? {
                  "Content-Type": "application/json",
                  Accept: "application/json, text/event-stream",
                  "MCP-Protocol-Version": "2025-03-26"
                }
              : { Accept: "text/event-stream, application/json" },
          body:
            method === "POST"
              ? JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  method: "initialize",
                  params: {
                    protocolVersion: "2025-03-26",
                    capabilities: {},
                    clientInfo: { name: "litemcp-oauth-probe", version: "1.0.0" }
                  }
                })
              : undefined,
          signal: controller.signal
        });
        const www = parseWwwAuthenticate(res.headers.get("www-authenticate"));
        if (www.resourceMetadataUrl) hintedResourceMetadataUrl = www.resourceMetadataUrl;
        if (www.scope) wwwAuthScope = www.scope;
      } catch {
        // ignore probe network error and still try well-known paths
      } finally {
        clearTimeout(timer);
      }
    };

    await probeEndpoint("POST");
    if (!hintedResourceMetadataUrl) {
      await probeEndpoint("GET");
    }

    // Step 2: RFC 9728 Protected Resource Metadata
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    const prmCandidates = Array.from(
      new Set(
        [
          hintedResourceMetadataUrl,
          cleanPath && cleanPath !== "/" ? `${origin}/.well-known/oauth-protected-resource${cleanPath}` : undefined,
          `${origin}/.well-known/oauth-protected-resource`
        ].filter((u): u is string => Boolean(u))
      )
    );

    for (const prmUrl of prmCandidates) {
      const prm = await fetchJsonSafe(prmUrl);
      if (prm) {
        if (typeof prm.resource === "string") resourceUrl = prm.resource;
        if (Array.isArray(prm.scopes_supported)) {
          prmScopes = prm.scopes_supported.map((s) => String(s));
        }
        if (Array.isArray(prm.authorization_servers) && typeof prm.authorization_servers[0] === "string") {
          authServerUrl = prm.authorization_servers[0].replace(/\/+$/, "");
          break;
        }
      }
    }

    // Step 3: RFC 8414 Authorization Server Metadata (including path-aware & OIDC fallback)
    const authParsed = new URL(authServerUrl);
    const authOrigin = authParsed.origin;
    const authPath = authParsed.pathname.replace(/\/+$/, "");

    const asCandidates = Array.from(
      new Set(
        [
          authPath && authPath !== "/"
            ? `${authOrigin}/.well-known/oauth-authorization-server${authPath}`
            : undefined,
          `${authServerUrl}/.well-known/oauth-authorization-server`,
          `${authOrigin}/.well-known/oauth-authorization-server`,
          authPath && authPath !== "/" ? `${authOrigin}/.well-known/openid-configuration${authPath}` : undefined,
          `${authServerUrl}/.well-known/openid-configuration`,
          `${authOrigin}/.well-known/openid-configuration`
        ].filter((u): u is string => Boolean(u))
      )
    );

    for (const asUrl of asCandidates) {
      const meta = await fetchJsonSafe(asUrl);
      if (meta && (typeof meta.token_endpoint === "string" || typeof meta.authorization_endpoint === "string")) {
        const metaScopes = Array.isArray(meta.scopes_supported)
          ? meta.scopes_supported.map((s) => String(s))
          : undefined;
        return {
          issuer: typeof meta.issuer === "string" ? meta.issuer : undefined,
          authorizationEndpoint:
            typeof meta.authorization_endpoint === "string" ? meta.authorization_endpoint : undefined,
          tokenEndpoint: typeof meta.token_endpoint === "string" ? meta.token_endpoint : undefined,
          registrationEndpoint:
            typeof meta.registration_endpoint === "string" ? meta.registration_endpoint : undefined,
          scopesSupported: prmScopes ?? metaScopes,
          resource: resourceUrl,
          wwwAuthScope
        };
      }
    }

    throw new OAuthBootstrapError(
      `未在 ${origin} 探测到标准 MCP OAuth 2.1 元数据（/.well-known/oauth-protected-resource 或 oauth-authorization-server）。如该服务使用自定义 OAuth 端点，请展开「高级设置」手动填写。`,
      "DISCOVERY_FAILED"
    );
  }

  /**
   * Implements RFC 7591 OAuth 2.0 Dynamic Client Registration (DCR) so users can connect
   * to modern MCP OAuth servers (Notion, Linear, Figma, Stripe, etc.) by entering ONLY the URL.
   */
  async dynamicRegisterClient(params: {
    registrationEndpoint: string;
    redirectUri: string;
    clientName?: string;
    scope?: string;
  }): Promise<OAuthDynamicClientInfo> {
    const attemptRegister = async (includePublicAuthMethod: boolean): Promise<Response> => {
      const bodyObj: Record<string, unknown> = {
        client_name: params.clientName || "LiteMCP-Router",
        redirect_uris: [params.redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"]
      };
      if (includePublicAuthMethod) {
        bodyObj.token_endpoint_auth_method = "none";
      }
      if (params.scope?.trim()) {
        bodyObj.scope = params.scope.trim();
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        return await fetch(params.registrationEndpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json"
          },
          body: JSON.stringify(bodyObj),
          signal: controller.signal
        });
      } finally {
        clearTimeout(timer);
      }
    };

    let res = await attemptRegister(true);
    if (!res.ok && res.status === 400) {
      // Fallback for authorization servers that default to client_secret_basic/post on DCR
      res = await attemptRegister(false);
    }

    const rawText = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      // non-json error body
    }

    if (!res.ok || typeof data.client_id !== "string" || !data.client_id.trim()) {
      const reason =
        typeof data.error_description === "string"
          ? data.error_description
          : typeof data.error === "string"
            ? data.error
            : `HTTP ${res.status}: ${rawText.slice(0, 180)}`;
      throw new OAuthBootstrapError(
        `动态客户端注册 (DCR) 失败：${reason}。请展开「高级设置」手动填入预先申请的 Client ID。`,
        "DCR_FAILED"
      );
    }

    logger.info("OAuthManager", "Dynamically registered OAuth 2.1 client via RFC 7591 DCR", {
      registrationEndpoint: params.registrationEndpoint,
      clientIdPrefix: data.client_id.slice(0, 10)
    });

    return {
      clientId: data.client_id.trim(),
      clientSecret:
        typeof data.client_secret === "string" && data.client_secret.trim()
          ? data.client_secret.trim()
          : undefined
    };
  }

  /**
   * Zero-Config 1-click OAuth bootstrap:
   * Given just a server URL (or partial OAuth config), automatically runs:
   *   1) 401/RFC 9728/RFC 8414 metadata discovery (if endpoints missing)
   *   2) RFC 7591 Dynamic Client Registration (if clientId missing and registration_endpoint available)
   *   3) Persists discovered endpoints & clientId
   *   4) Generates PKCE S256 authorizeUrl ready to open immediately in the browser!
   */
  async bootstrapAndStartAuthorizationFlow(params: {
    userId: string;
    server: CustomMcpServerRecord;
    defaultRedirectUri: string;
    persistOAuthPatch: (patch: Partial<CustomServerOAuthConfig>) => CustomMcpServerRecord;
  }): Promise<{
    authorizeUrl: string;
    state: string;
    redirectUri: string;
    server: CustomMcpServerRecord;
    discovered: boolean;
    dynamicallyRegistered: boolean;
  }> {
    let server = params.server;
    let oauth: CustomServerOAuthConfig = {
      grantType: "authorization_code",
      ...(server.auth.oauth ?? {})
    };
    const redirectUri = oauth.redirectUri?.trim() || params.defaultRedirectUri;

    let discoveredMeta: OAuthDiscoveredMetadata | undefined;
    let didDiscover = false;
    let didDcr = false;

    const needsDiscovery =
      !oauth.authorizationUrl || !oauth.tokenUrl || (!oauth.clientId && !oauth.registrationUrl);

    if (needsDiscovery && server.url) {
      discoveredMeta = await this.discoverMetadata(server.url);
      didDiscover = true;

      const patch: Partial<CustomServerOAuthConfig> = {};
      if (!oauth.authorizationUrl && discoveredMeta.authorizationEndpoint) {
        patch.authorizationUrl = discoveredMeta.authorizationEndpoint;
      }
      if (!oauth.tokenUrl && discoveredMeta.tokenEndpoint) {
        patch.tokenUrl = discoveredMeta.tokenEndpoint;
      }
      if (!oauth.registrationUrl && discoveredMeta.registrationEndpoint) {
        patch.registrationUrl = discoveredMeta.registrationEndpoint;
      }
      if (!oauth.resource && discoveredMeta.resource) {
        patch.resource = discoveredMeta.resource;
      }
      if (!oauth.scope) {
        if (discoveredMeta.wwwAuthScope) {
          patch.scope = discoveredMeta.wwwAuthScope;
        } else if (discoveredMeta.scopesSupported?.length) {
          patch.scope = discoveredMeta.scopesSupported.slice(0, 6).join(" ");
        }
      }

      if (Object.keys(patch).length > 0) {
        server = params.persistOAuthPatch(patch);
        oauth = { ...oauth, ...patch };
      }
    }

    if (!oauth.authorizationUrl || !oauth.tokenUrl) {
      throw new OAuthBootstrapError(
        "未能自动获取到 Authorization URL 或 Token URL，请展开「高级设置」手动填写。",
        "DISCOVERY_FAILED",
        discoveredMeta
      );
    }

    // Dynamic Client Registration (RFC 7591) if clientId is not yet configured
    if (!oauth.clientId) {
      const regUrl = oauth.registrationUrl || discoveredMeta?.registrationEndpoint;
      if (!regUrl) {
        throw new OAuthBootstrapError(
          "已自动探测到 OAuth 认证与令牌端点，但该服务商未开放动态客户端注册 (RFC 7591 DCR)。请展开「高级设置」填入您的 Client ID 后再次点击认证。",
          "NEEDS_MANUAL_CLIENT_ID",
          discoveredMeta
        );
      }
      const dcrInfo = await this.dynamicRegisterClient({
        registrationEndpoint: regUrl,
        redirectUri,
        clientName: `LiteMCP-Router (${server.name})`,
        scope: oauth.scope
      });
      didDcr = true;
      server = params.persistOAuthPatch({
        clientId: dcrInfo.clientId,
        clientSecret: dcrInfo.clientSecret
      });
    }

    const flow = this.startAuthorizationCodeFlow({
      userId: params.userId,
      server,
      defaultRedirectUri: redirectUri
    });

    return {
      ...flow,
      server,
      discovered: didDiscover,
      dynamicallyRegistered: didDcr
    };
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
      resource: oauth.resource,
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
    if (oauth.resource?.trim()) {
      url.searchParams.set("resource", oauth.resource.trim());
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
    resource?: string;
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
    const resourceVal = params.resource || oauth.resource;
    if (resourceVal?.trim()) {
      body.set("resource", resourceVal.trim());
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
    if (oauth.resource?.trim()) body.set("resource", oauth.resource.trim());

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
    if (oauth.resource?.trim()) body.set("resource", oauth.resource.trim());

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
          `OAuth 令牌刷新失败，请点击「OAuth 认证」重新登录授权（${err instanceof Error ? err.message : String(err)}）`
        );
      }
    }

    throw new Error(`服务 "${server.name}" 尚未完成 OAuth 认证，请点击「立即 OAuth 认证」打开登录页`);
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
    if (res.status === 401 && clientId && clientSecret) {
      res = await execFetch(true);
    }

    const rawText = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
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
