import React from "react";
import {
  ArrowRight,
  Check,
  Cpu,
  FileCode2,
  Globe,
  Layers,
  Route,
  ShieldCheck,
  Sparkles,
  Zap
} from "lucide-react";
import type { PublicUser } from "../types";

interface LandingPageProps {
  user: PublicUser | null;
  onEnterConsole: () => void;
  onOpenAuth: (mode: "login" | "register") => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  user,
  onEnterConsole,
  onOpenAuth
}) => {
  const handlePrimaryAction = () => {
    if (user) {
      onEnterConsole();
    } else {
      onOpenAuth("register");
    }
  };

  return (
    <div className="min-h-screen bg-[#151517] text-[#f9fafb]">
      {/* Subtle Top Ambient Glow */}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-[420px] opacity-60"
        style={{
          background:
            "radial-gradient(60% 50% at 50% 0%, rgba(12, 112, 243, 0.16) 0%, rgba(21, 21, 23, 0) 100%)"
        }}
      />

      {/* Sticky Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#151517]/85 backdrop-blur-md">
        <div className="mx-auto flex h-[64px] max-w-[1120px] items-center justify-between px-5 sm:px-8">
          <div className="flex items-center gap-2">
            <span className="whitespace-nowrap text-[19px] font-bold tracking-tight text-[#f9fafb]">
              LiteMCP-Router
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-[4px] bg-[#f9fafb] px-1.5 py-[1px] text-[10px] font-bold leading-[14px] text-[#0f1115]">
              开放平台
            </span>
          </div>

          <nav className="hidden items-center gap-7 text-[14px] text-[#adb2b8] md:flex">
            <a href="#why" className="transition-colors hover:text-[#f9fafb]">
              痛点对比
            </a>
            <a href="#pillars" className="transition-colors hover:text-[#f9fafb]">
              三大降本核心
            </a>
            <a href="#how" className="transition-colors hover:text-[#f9fafb]">
              三步上手
            </a>
            <a href="#pricing" className="transition-colors hover:text-[#f9fafb]">
              订阅方案
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            {user ? (
              <>
                <span className="hidden text-[13px] text-[#adb2b8] sm:inline">
                  当前账号：<strong className="font-medium text-[#f9fafb]">{user.username}</strong>
                </span>
                <button onClick={onEnterConsole} className="ds-btn-primary">
                  进入 API 控制台
                  <ArrowRight className="h-4 w-4" />
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => onOpenAuth("login")}
                  className="ds-btn-outlined"
                >
                  登录
                </button>
                <button
                  onClick={() => onOpenAuth("register")}
                  className="ds-btn-primary"
                >
                  免费开始
                  <ArrowRight className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="relative z-10">
        {/* Hero Section */}
        <section className="mx-auto max-w-[1120px] px-5 pb-16 pt-16 sm:px-8 sm:pt-24">
          <div className="mx-auto max-w-[820px] text-center">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full bg-[#232324] px-4 py-1.5 text-[13px] text-[#cfd3d6] ring-1 ring-white/[0.08]">
              <Sparkles className="h-3.5 w-3.5 text-[#60b3fe]" />
              <span>面向 AI 使用者与 Agent 工作流的一站式 MCP 工具路由网关</span>
            </div>

            <h1 className="text-[34px] font-bold leading-[1.22] tracking-tight text-[#f9fafb] sm:text-[48px]">
              挂载上百个 AI 工具
              <br />
              <span className="text-[#60b3fe]">只花 2 个工具的 Token 成本</span>
            </h1>

            <p className="mx-auto mt-6 max-w-[680px] text-[16px] leading-[1.75] text-[#adb2b8] sm:text-[17px]">
              给 AI 助手接入大量 MCP 工具时，传统方式每聊一句都要重复发送全部“工具说明书”——账单飙升、响应变慢，还容易选错工具。
              <strong className="font-medium text-[#f9fafb]"> LiteMCP-Router </strong>
              帮你统一托管所有工具，按需只把最相关的那几个精简后交给 AI，把工具侧 Token 消耗压低{" "}
              <strong className="font-medium text-[#4ed17e]">90% 以上</strong>。
            </p>

            <div className="mt-9 flex flex-wrap items-center justify-center gap-3.5">
              <button
                onClick={handlePrimaryAction}
                className="ds-btn-primary !h-[44px] !px-7 !text-[15px]"
              >
                {user ? "进入 API 控制台" : "立即进入 API 控制台"}
                <ArrowRight className="h-4 w-4" />
              </button>
              <a
                href="#pillars"
                className="ds-btn-outlined !h-[44px] !px-6 !text-[15px]"
              >
                了解三大降本核心
              </a>
            </div>
          </div>

          {/* 3 Impact Stat Cards */}
          <div className="mt-16 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="ds-card px-6 py-5">
              <div className="text-[13px] text-[#adb2b8]">首轮 MCP 工具说明 Token 压减</div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-[34px] font-semibold tracking-tight text-[#4ed17e] tabular-nums">
                  ≈ 600
                </span>
                <span className="text-[18px] font-semibold text-[#4ed17e]">Token</span>
                <span className="text-[13px] text-[#81858c]">恒定封顶</span>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-[#adb2b8]">
                无论挂载几十还是上百个 MCP 工具，都不再全量塞进对话，首轮恒定压缩在约 600 Token，挂得越多省得越多。
              </p>
            </div>

            <div className="ds-card px-6 py-5">
              <div className="text-[13px] text-[#adb2b8]">本地小模型意图匹配速度</div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-[34px] font-semibold tracking-tight text-[#60b3fe] tabular-nums">
                  &lt; 10 ms
                </span>
                <span className="text-[13px] text-[#81858c]">无需消耗大模型额度</span>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-[#adb2b8]">
                轻量化中英双语小模型本地运行，普通 2 核 2G 云主机即可做到无感检索。
              </p>
            </div>

            <div className="ds-card px-6 py-5">
              <div className="text-[13px] text-[#adb2b8]">统一接入与多账号隔离</div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-[34px] font-semibold tracking-tight text-[#f9fafb]">
                  1 个地址
                </span>
                <span className="text-[13px] text-[#81858c]">管理全部私有与内置工具</span>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-[#adb2b8]">
                客户端只需填 1 个网关地址和 API Key，后台任意增删工具都不再折腾配置。
              </p>
            </div>
          </div>
        </section>

        {/* Pain Point Contrast Section */}
        <section id="why" className="border-t border-white/[0.06] bg-[#1b1b1c]/55 py-16 sm:py-20">
          <div className="mx-auto max-w-[1120px] px-5 sm:px-8">
            <div className="max-w-[680px]">
              <span className="text-[13px] font-medium text-[#60b3fe]">为什么要做 LiteMCP-Router</span>
              <h2 className="mt-2 text-[26px] font-semibold tracking-tight text-[#f9fafb] sm:text-[32px]">
                AI 工具越挂越多，为什么 Token 账单跟着失控？
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-[#adb2b8]">
                很多用户误以为“没调用工具就不花钱”，其实每次对话大模型都要先读完所有已挂载工具的完整说明书。工具一多，还没开始干活，上下文和预算就已经消耗殆尽。
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Traditional Way */}
              <div className="rounded-[16px] bg-[#232324] p-6 ring-1 ring-white/[0.06]">
                <div className="flex items-center justify-between">
                  <span className="text-[16px] font-semibold text-[#f9fafb]">
                    传统直连方式：全部工具硬塞给 AI
                  </span>
                  <span className="ds-tag-error rounded-[6px] px-2.5 py-0.5 text-[12px] font-medium">
                    高浪费
                  </span>
                </div>
                <ul className="mt-5 space-y-3.5 text-[14px] leading-relaxed text-[#adb2b8]">
                  <li className="flex items-start gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#f25a5a]" />
                    <span>
                      <strong className="text-[#cfd3d6]">每轮重复买单：</strong>
                      挂 10 个 MCP 服务（200+ 工具），每发一句消息都要附带几万字的说明书。
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#f25a5a]" />
                    <span>
                      <strong className="text-[#cfd3d6]">工具太多看花眼：</strong>
                      几十上百个相似工具挤在上下文里，AI 更容易选错工具或填错参数。
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#f25a5a]" />
                    <span>
                      <strong className="text-[#cfd3d6]">配置分散难管理：</strong>
                      换一台电脑或团队成员复用，每个人都要重新填一遍各种服务地址与密钥。
                    </span>
                  </li>
                </ul>
              </div>

              {/* LiteMCP Way */}
              <div className="rounded-[16px] bg-[#232324] p-6 ring-1 ring-[#60b3fe]/40">
                <div className="flex items-center justify-between">
                  <span className="text-[16px] font-semibold text-[#f9fafb]">
                    LiteMCP-Router：统一托管 + 用谁叫谁
                  </span>
                  <span className="ds-tag-success rounded-[6px] px-2.5 py-0.5 text-[12px] font-medium">
                    省 90%+ Token
                  </span>
                </div>
                <ul className="mt-5 space-y-3.5 text-[14px] leading-relaxed text-[#cfd3d6]">
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#4ed17e]" />
                    <span>
                      <strong className="text-[#f9fafb]">固定极简入口：</strong>
                      AI 永远只看到「找工具」和「调工具」2 个入口，对话前缀不变，完整享受缓存折扣。
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#4ed17e]" />
                    <span>
                      <strong className="text-[#f9fafb]">按需精准派发：</strong>
                      收到任务时由本地小模型瞬间挑出最合适的 3~4 个工具，并把说明书“瘦身”后再递给 AI。
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#4ed17e]" />
                    <span>
                      <strong className="text-[#f9fafb]">云端统一托管：</strong>
                      支持多账号独立空间，一条链接 + 一个 Key，在任意客户端随时随地接入全部工具。
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* Core 3 Cost-Reduction Pillars */}
        <section id="pillars" className="mx-auto max-w-[1120px] px-5 py-16 sm:px-8 sm:py-24">
          <div className="mx-auto max-w-[700px] text-center">
            <span className="text-[13px] font-medium text-[#60b3fe]">三大降本核心</span>
            <h2 className="mt-2 text-[28px] font-semibold tracking-tight text-[#f9fafb] sm:text-[34px]">
              三步联动，把每一笔无效 Token 消耗压到极致
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#adb2b8]">
              不是简单粗暴地“砍功能”，而是从工具托管方式、意图检索和说明格式三个环节系统性减负。
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Pillar 1: MCP 路由托管 */}
            <div className="ds-card flex flex-col justify-between p-6">
              <div>
                <div className="flex items-center justify-between">
                  <div className="ds-tag-info flex h-11 w-11 items-center justify-center rounded-xl">
                    <Route className="h-5 w-5" />
                  </div>
                  <span className="text-[12px] font-medium text-[#81858c] tabular-nums">核心 01</span>
                </div>

                <h3 className="mt-5 text-[19px] font-semibold text-[#f9fafb]">MCP 路由托管</h3>
                <p className="mt-1 text-[13px] font-medium text-[#679efe]">
                  统一收口管理 · 固定双入口保住缓存折扣
                </p>

                <p className="mt-4 text-[14px] leading-[1.75] text-[#cfd3d6]">
                  把分散在各处的自有 MCP 服务统一托管在你的专属空间里，对外永远只暴露「搜索工具」和「调用工具」两个固定入口。
                </p>
                <p className="mt-3 text-[13.5px] leading-[1.7] text-[#adb2b8]">
                  这样做最大的隐形省钱点在于：<strong className="text-[#f9fafb]">工具列表从不中途变动</strong>，完整保住了大模型的上下文缓存（长对话命中缓存可享低至 1 折费用），同时支持多账号隔离与远程 HTTP / OAuth 2.1 一键接入。
                </p>
              </div>

              <div className="mt-6 flex flex-wrap gap-2 border-t border-white/[0.08] pt-4 text-[12px]">
                <span className="rounded-md bg-[#232324] px-2.5 py-1 text-[#cfd3d6]">
                  1 个网关接管百级工具
                </span>
                <span className="rounded-md bg-[#232324] px-2.5 py-1 text-[#cfd3d6]">
                  稳保缓存不失效
                </span>
                <span className="rounded-md bg-[#232324] px-2.5 py-1 text-[#cfd3d6]">
                  多账号安全隔离
                </span>
              </div>
            </div>

            {/* Pillar 2: 小模型语义检测 */}
            <div className="ds-card flex flex-col justify-between p-6">
              <div>
                <div className="flex items-center justify-between">
                  <div className="ds-tag-success flex h-11 w-11 items-center justify-center rounded-xl">
                    <Cpu className="h-5 w-5" />
                  </div>
                  <span className="text-[12px] font-medium text-[#81858c] tabular-nums">核心 02</span>
                </div>

                <h3 className="mt-5 text-[19px] font-semibold text-[#f9fafb]">小模型语义检测</h3>
                <p className="mt-1 text-[13px] font-medium text-[#4ed17e]">
                  听懂中英大白话 · 几毫秒精准锁定候选工具
                </p>

                <p className="mt-4 text-[14px] leading-[1.75] text-[#cfd3d6]">
                  网关本地内置经过瘦身优化的轻量中英双语语义小模型，不需要花钱让昂贵的大模型去逐个阅读工具列表。
                </p>
                <p className="mt-3 text-[13.5px] leading-[1.7] text-[#adb2b8]">
                  无论是中文口语需求还是英文服务名，系统在{" "}
                  <strong className="text-[#f9fafb]">10 毫秒内</strong>就能听懂你的真实意图，只返回最匹配的那几个工具；如果只是普通闲聊、没有相关工具，系统自动过滤返回空结果，不塞垃圾信息干扰 AI。
                </p>
              </div>

              <div className="mt-6 flex flex-wrap gap-2 border-t border-white/[0.08] pt-4 text-[12px]">
                <span className="rounded-md bg-[#232324] px-2.5 py-1 text-[#cfd3d6]">
                  中英双语大白话秒懂
                </span>
                <span className="rounded-md bg-[#232324] px-2.5 py-1 text-[#cfd3d6]">
                  检索零大模型费用
                </span>
                <span className="rounded-md bg-[#232324] px-2.5 py-1 text-[#cfd3d6]">
                  低相关自动拦截
                </span>
              </div>
            </div>

            {/* Pillar 3: TS 签名蒸馏压缩 Token */}
            <div className="ds-card flex flex-col justify-between p-6">
              <div>
                <div className="flex items-center justify-between">
                  <div className="ds-tag-warn flex h-11 w-11 items-center justify-center rounded-xl">
                    <FileCode2 className="h-5 w-5" />
                  </div>
                  <span className="text-[12px] font-medium text-[#81858c] tabular-nums">核心 03</span>
                </div>

                <h3 className="mt-5 text-[19px] font-semibold text-[#f9fafb]">
                  TS 签名蒸馏压缩 Token
                </h3>
                <p className="mt-1 text-[13px] font-medium text-[#f7ad31]">
                  厚说明书瘦身成一行清单 · 体积直降 80%+
                </p>

                <p className="mt-4 text-[14px] leading-[1.75] text-[#cfd3d6]">
                  传统工具说明书动辄几十行冗长格式（平均每个约 200 Token）。我们在交给 AI 之前，自动把它提炼成一行极简的函数签名：
                </p>

                {/* Visual Before / After Mini Box */}
                <div className="mt-3.5 rounded-xl bg-[#232324] p-3.5 text-[12px] ring-1 ring-white/[0.06]">
                  <div className="flex items-center justify-between text-[#81858c]">
                    <span>原始 JSON 工具说明书</span>
                    <span className="line-through tabular-nums">~210 Tokens</span>
                  </div>
                  <div className="my-2 flex items-center gap-2 text-[11px] font-medium text-[#4ed17e]">
                    <span>↓ 自动蒸馏压缩（省 80%+）</span>
                  </div>
                  <div className="rounded-lg bg-[#1b1b1c] px-2.5 py-2 text-[12px] text-[#a0dcfd]">
                    ask_wiki_question(repoName: string, question: string)
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#adb2b8]">
                    <span>保留全部必要参数，长输出同时支持自动分页</span>
                    <span className="font-medium text-[#4ed17e] tabular-nums">~32 Tokens</span>
                  </div>
                </div>
              </div>

              <div className="mt-6 flex flex-wrap gap-2 border-t border-white/[0.08] pt-4 text-[12px]">
                <span className="rounded-md bg-[#232324] px-2.5 py-1 text-[#cfd3d6]">
                  单工具瘦身 80%+
                </span>
                <span className="rounded-md bg-[#232324] px-2.5 py-1 text-[#cfd3d6]">
                  参数错误本地拦截
                </span>
                <span className="rounded-md bg-[#232324] px-2.5 py-1 text-[#cfd3d6]">
                  超长返回自动分页
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* 3-Step Workflow */}
        <section id="how" className="border-t border-white/[0.06] bg-[#1b1b1c]/55 py-16 sm:py-20">
          <div className="mx-auto max-w-[1120px] px-5 sm:px-8">
            <div className="mx-auto max-w-[680px] text-center">
              <span className="text-[13px] font-medium text-[#60b3fe]">三步即可上手</span>
              <h2 className="mt-2 text-[26px] font-semibold tracking-tight text-[#f9fafb] sm:text-[32px]">
                不改你的使用习惯，30 秒给 AI 助手接上省钱网关
              </h2>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-3">
              <div className="rounded-[16px] bg-[#232324] p-6 ring-1 ring-white/[0.06]">
                <div className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#34415b] text-[13px] font-semibold text-[#679efe] tabular-nums">
                  1
                </div>
                <h3 className="mt-4 text-[16px] font-semibold text-[#f9fafb]">
                  注册账号并创建 API Key
                </h3>
                <p className="mt-2 text-[14px] leading-relaxed text-[#adb2b8]">
                  仅需账号密码即可完成注册，进入控制台一键生成专属访问密钥，每个账号数据严格隔离。
                </p>
              </div>

              <div className="rounded-[16px] bg-[#232324] p-6 ring-1 ring-white/[0.06]">
                <div className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#34415b] text-[13px] font-semibold text-[#679efe] tabular-nums">
                  2
                </div>
                <h3 className="mt-4 text-[16px] font-semibold text-[#f9fafb]">
                  接入常用 MCP 服务
                </h3>
                <p className="mt-2 text-[14px] leading-relaxed text-[#adb2b8]">
                  直接添加远程 HTTP / OAuth 2.1 MCP（如 DeepWiki、GitHub 等），也可开启内置 200+ 演示工具库即刻体验。
                </p>
              </div>

              <div className="rounded-[16px] bg-[#232324] p-6 ring-1 ring-white/[0.06]">
                <div className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#34415b] text-[13px] font-semibold text-[#679efe] tabular-nums">
                  3
                </div>
                <h3 className="mt-4 text-[16px] font-semibold text-[#f9fafb]">
                  填入 AI 客户端自动省 Token
                </h3>
                <p className="mt-2 text-[14px] leading-relaxed text-[#adb2b8]">
                  将统一网关地址与密钥配置到 AI 助手，像平时一样对话即可实时看到压缩成果。
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing Preview */}
        <section id="pricing" className="mx-auto max-w-[1120px] px-5 py-16 sm:px-8 sm:py-24">
          <div className="mx-auto max-w-[680px] text-center">
            <span className="text-[13px] font-medium text-[#60b3fe]">清晰透明的商业化方案</span>
            <h2 className="mt-2 text-[26px] font-semibold tracking-tight text-[#f9fafb] sm:text-[32px]">
              按工具规模包月订阅，套餐内调用不额外收费
            </h2>
            <p className="mt-3 text-[15px] text-[#adb2b8]">
              省下的大模型 Token 费用往往远高于月费本身，个人开发者与重度 AI 团队都能轻松负担。
            </p>
          </div>

          <div className="mx-auto mt-10 grid max-w-[820px] grid-cols-1 gap-5 md:grid-cols-2">
            <div className="ds-card flex flex-col justify-between p-6 ring-1 ring-white/[0.08]">
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-[18px] font-semibold text-[#f9fafb]">基础版 Starter</h3>
                  <span className="ds-tag-neutral rounded-[6px] px-2 py-0.5 text-[12px]">
                    ≤ 50 个工具
                  </span>
                </div>
                <div className="mt-4 flex items-baseline gap-1 tabular-nums">
                  <span className="text-[15px] text-[#adb2b8]">¥</span>
                  <span className="text-[36px] font-semibold text-[#f9fafb]">7.9</span>
                  <span className="text-[13px] text-[#81858c]">/ 月</span>
                </div>
                <p className="mt-2 text-[13.5px] text-[#adb2b8]">
                  适合个人 AI 使用者日常挂载常用工具与轻量自动化工作流。
                </p>
                <ul className="mt-5 space-y-2.5 text-[13.5px] text-[#cfd3d6]">
                  <li className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-[#4ed17e]" />
                    支持挂载 ≤ 50 个自有 MCP 工具
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-[#4ed17e]" />
                    无限次小模型语义路由与 TS 签名压缩
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-[#4ed17e]" />
                    独立账号隔离空间与实时用量统计
                  </li>
                </ul>
              </div>
              <button
                onClick={handlePrimaryAction}
                className="ds-btn-outlined mt-6 !h-[40px] w-full"
              >
                {user ? "前往控制台管理订阅" : "注册并体验"}
              </button>
            </div>

            <div className="ds-card flex flex-col justify-between p-6 ring-1 ring-[#f9fafb]/80">
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-[18px] font-semibold text-[#f9fafb]">专业版 Pro</h3>
                  <span className="ds-tag-info rounded-[6px] px-2 py-0.5 text-[12px] font-medium">
                    &gt; 50 个工具不限
                  </span>
                </div>
                <div className="mt-4 flex items-baseline gap-1 tabular-nums">
                  <span className="text-[15px] text-[#adb2b8]">¥</span>
                  <span className="text-[36px] font-semibold text-[#f9fafb]">16.6</span>
                  <span className="text-[13px] text-[#81858c]">/ 月</span>
                </div>
                <p className="mt-2 text-[13.5px] text-[#adb2b8]">
                  适合重度多服务集成与百级工具池，释放完整跨工具协同能力。
                </p>
                <ul className="mt-5 space-y-2.5 text-[13.5px] text-[#cfd3d6]">
                  <li className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-[#4ed17e]" />
                    突破数量上限，支持上百个工具同时托管
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-[#4ed17e]" />
                    百级工具毫秒级检索 + 超长正文自动分页
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-[#4ed17e]" />
                    完整支持远程 HTTP / Bearer / OAuth 2.1 鉴权
                  </li>
                </ul>
              </div>
              <button
                onClick={handlePrimaryAction}
                className="ds-btn-primary mt-6 !h-[40px] w-full"
              >
                {user ? "进入控制台" : "立即免费开始"}
              </button>
            </div>
          </div>

          {/* Bottom CTA Banner */}
          <div className="mt-16 rounded-[20px] bg-[#232324] px-6 py-10 text-center ring-1 ring-white/[0.08] sm:px-10">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#34415b] text-[#60b3fe]">
              <Zap className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-[24px] font-semibold text-[#f9fafb]">
              准备好给你的 AI 助手“减负省钱”了吗？
            </h2>
            <p className="mx-auto mt-2 max-w-[540px] text-[14.5px] text-[#adb2b8]">
              进入 API 开放平台，查看实时用量看板、一键接入远程 HTTP MCP 服务，亲眼见证 90%+ 的 Token 压缩效果。
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={handlePrimaryAction}
                className="ds-btn-primary !h-[42px] !px-7 !text-[14.5px]"
              >
                {user ? "进入 API 控制台" : "注册账号 · 立即体验"}
                <ArrowRight className="h-4 w-4" />
              </button>
              {!user && (
                <button
                  onClick={() => onOpenAuth("login")}
                  className="ds-btn-outlined !h-[42px] !px-6 !text-[14.5px]"
                >
                  已有账号，直接登录
                </button>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-white/[0.06] py-8">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-4 px-5 text-[13px] text-[#81858c] sm:px-8">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-[#cfd3d6]">LiteMCP-Router</span>
            <span>·</span>
            <span>MCP 语义路由与低成本工具托管开放平台</span>
          </div>
          <div className="flex items-center gap-5">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-[#4ed17e]" />
              多租户严格隔离
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5 text-[#679efe]" />
              兼容标准 MCP 协议
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-[#f7ad31]" />
              当前演示环境开放 HTTP MCP 接入
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
};
