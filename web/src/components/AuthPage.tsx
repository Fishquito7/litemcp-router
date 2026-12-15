import React, { useEffect, useState } from "react";
import { ArrowRight, KeyRound, Lock, Mail, ShieldCheck, User } from "lucide-react";
import { apiFetch, setAuthToken } from "../lib/api";
import type { PublicUser } from "../types";

interface AuthPageProps {
  onAuthenticated: (user: PublicUser) => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [account, setAccount] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [inviteRequired, setInviteRequired] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/health")
      .then((r) => r.json())
      .then((d: { inviteCodeRequired?: boolean }) => {
        setInviteRequired(Boolean(d.inviteCodeRequired));
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "login") {
        const res = await apiFetch<{ ok: boolean; token: string; user: PublicUser }>(
          "/api/auth/login",
          {
            method: "POST",
            body: JSON.stringify({ account: account.trim(), password })
          }
        );
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ ok: boolean; token: string; user: PublicUser }>(
          "/api/auth/register",
          {
            method: "POST",
            body: JSON.stringify({
              username: account.trim(),
              email: email.trim() || undefined,
              displayName: displayName.trim() || undefined,
              password,
              inviteCode: inviteCode.trim() || undefined
            })
          }
        );
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#151517] px-4 py-10 text-[#f9fafb]">
      {/* DeepSeek Dark Wordmark Header */}
      <div className="mb-8 flex flex-col items-center text-center">
        <div className="flex items-center gap-2">
          <span className="text-[28px] font-bold tracking-tight text-[#f9fafb]">litemcp</span>
          <span className="rounded-[5px] bg-[#f9fafb] px-2 py-0.5 text-[11px] font-bold text-[#0f1115]">
            开放平台
          </span>
        </div>
        <p className="mt-2.5 text-[13px] text-[#adb2b8]">
          双栈语义 MCP 路由网关 · 多租户 Profile 工具托管与订阅计费平台
        </p>
      </div>

      {/* DeepSeek Dark Auth Card (.ds-modal styling) */}
      <div className="ds-modal w-full max-w-[440px] p-7">
        {/* Segmented Mode Tabs */}
        <div className="ds-segmented mb-6 grid w-full grid-cols-2 !p-1">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`ds-segmented-btn !py-2 !text-[13px] ${
              mode === "login" ? "ds-segmented-btn--active" : ""
            }`}
          >
            账号登录
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setError(null);
            }}
            className={`ds-segmented-btn !py-2 !text-[13px] ${
              mode === "register" ? "ds-segmented-btn--active" : ""
            }`}
          >
            注册新账号
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#cfd3d6]">
              {mode === "login" ? "用户名或邮箱" : "用户名（3~32 位字母/数字/下划线）"}
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[#81858c]" />
              <input
                type="text"
                required
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                placeholder={mode === "login" ? "输入用户名或邮箱" : "例如：alice_dev"}
                className="ds-input !bg-[#1b1b1c] py-2.5 pl-10 pr-3.5 text-sm"
              />
            </div>
          </div>

          {mode === "register" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#cfd3d6]">
                    昵称（可选）
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="队员姓名"
                    className="ds-input !bg-[#1b1b1c] px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#cfd3d6]">
                    邮箱（可选）
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#81858c]" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.cn"
                      className="ds-input !bg-[#1b1b1c] py-2.5 pl-9 pr-3 text-sm"
                    />
                  </div>
                </div>
              </div>

              {inviteRequired && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#cfd3d6]">
                    团队测试邀请码
                  </label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[#81858c]" />
                    <input
                      type="text"
                      required
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder="请联系管理员获取邀请码"
                      className="ds-input !bg-[#1b1b1c] py-2.5 pl-10 pr-3.5 text-sm"
                    />
                  </div>
                </div>
              )}
            </>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#cfd3d6]">密码</label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[#81858c]" />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 6 位字符"
                className="ds-input !bg-[#1b1b1c] py-2.5 pl-10 pr-3.5 text-sm"
              />
            </div>
          </div>

          {error && (
            <div className="ds-tag-error rounded-xl px-3.5 py-2.5 text-xs">{error}</div>
          )}

          {/* DeepSeek Dark Auth Primary Button (42px height, 4096px pill, inverted white) */}
          <button
            type="submit"
            disabled={submitting}
            className="ds-btn-primary !h-[42px] w-full !text-sm"
          >
            {submitting
              ? "处理中…"
              : mode === "login"
                ? "登录控制台"
                : "注册并领取 ¥20.00 体验金"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="mt-5 rounded-xl bg-[#232324] px-3.5 py-3 text-xs leading-relaxed text-[#adb2b8]">
          <div className="flex items-center gap-1.5 font-medium text-[#679efe]">
            <ShieldCheck className="h-4 w-4" />
            多租户 Profile 隔离 & Bearer Token 鉴权
          </div>
          <p className="mt-1">
            每个账号拥有独立 API Key、用量统计与 MCP 托管空间；外部客户端连接{" "}
            <code className="ds-inline-code">/mcp</code> 需携带{" "}
            <code className="ds-inline-code">Authorization: Bearer sk-lmcp-...</code>。
          </p>
        </div>
      </div>

      <p className="mt-6 text-xs text-[#81858c]">
        LiteMCP-Router · 多租户 MCP 语义路由与工具托管开放平台
      </p>
    </div>
  );
};
