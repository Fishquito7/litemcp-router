import React, { useEffect, useState } from "react";
import { ArrowRight, KeyRound, Lock, Mail, ShieldCheck, Sparkles, User } from "lucide-react";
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
        const res = await apiFetch<{ ok: boolean; token: string; user: PublicUser }>("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ account: account.trim(), password })
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ ok: boolean; token: string; user: PublicUser }>("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({
            username: account.trim(),
            email: email.trim() || undefined,
            displayName: displayName.trim() || undefined,
            password,
            inviteCode: inviteCode.trim() || undefined
          })
        });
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
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8FA] px-4 py-10">
      <div className="mb-8 flex flex-col items-center text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#4D6BFE] text-white shadow-lg shadow-[#4D6BFE]/25">
          <Sparkles className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900">
          LiteMCP-Router 开放平台
        </h1>
        <p className="mt-1.5 text-sm text-slate-500">
          双栈语义 MCP 路由网关 · 多租户自定义工具托管与 API 按量计费平台
        </p>
      </div>

      <div className="ds-card w-full max-w-md rounded-2xl p-7">
        {/* Tabs */}
        <div className="mb-6 grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-sm font-medium">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`rounded-lg py-2 transition ${
              mode === "login"
                ? "bg-white text-[#4D6BFE] shadow-sm"
                : "text-slate-500 hover:text-slate-700"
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
            className={`rounded-lg py-2 transition ${
              mode === "register"
                ? "bg-white text-[#4D6BFE] shadow-sm"
                : "text-slate-500 hover:text-slate-700"
            }`}
          >
            注册新账号
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {mode === "login" ? "用户名或邮箱" : "用户名（3~32 位字母/数字/下划线）"}
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                required
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                placeholder={mode === "login" ? "输入用户名或邮箱" : "例如：alice_dev"}
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder-slate-400 focus:border-[#4D6BFE] focus:outline-none focus:ring-2 focus:ring-[#4D6BFE]/15"
              />
            </div>
          </div>

          {mode === "register" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">昵称（可选）</label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="队员姓名"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-[#4D6BFE] focus:outline-none focus:ring-2 focus:ring-[#4D6BFE]/15"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">邮箱（可选）</label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.cn"
                      className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm text-slate-900 placeholder-slate-400 focus:border-[#4D6BFE] focus:outline-none focus:ring-2 focus:ring-[#4D6BFE]/15"
                    />
                  </div>
                </div>
              </div>

              {inviteRequired && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">团队测试邀请码</label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      required
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder="请联系管理员获取邀请码"
                      className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder-slate-400 focus:border-[#4D6BFE] focus:outline-none focus:ring-2 focus:ring-[#4D6BFE]/15"
                    />
                  </div>
                </div>
              )}
            </>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">密码</label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 6 位字符"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder-slate-400 focus:border-[#4D6BFE] focus:outline-none focus:ring-2 focus:ring-[#4D6BFE]/15"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4D6BFE] py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#3B57E8] disabled:opacity-50"
          >
            {submitting ? "处理中…" : mode === "login" ? "登录控制台" : "注册并领取 ¥20.00 体验金"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="mt-5 rounded-xl bg-[#EEF2FF]/70 px-3.5 py-3 text-xs leading-relaxed text-slate-600">
          <div className="flex items-center gap-1.5 font-medium text-[#4D6BFE]">
            <ShieldCheck className="h-4 w-4" />
            多租户数据隔离 & Bearer Token 鉴权计费
          </div>
          <p className="mt-1">
            每个账号拥有独立 API Key、用量统计与余额账本；外部 MCP 客户端调用{" "}
            <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px] text-[#4D6BFE]">/mcp</code>{" "}
            需携带 <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px]">Authorization: Bearer sk-lmcp-...</code>。
          </p>
        </div>
      </div>

      <p className="mt-6 text-xs text-slate-400">
        LiteMCP-Router · 多租户 MCP 语义路由与工具托管开放平台
      </p>
    </div>
  );
};
