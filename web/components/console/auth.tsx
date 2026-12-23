"use client";

import {
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { ArrowLeft, LoaderCircle } from "lucide-react";
import { BorderBeam } from "border-beam";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { setCsrfToken } from "@/lib/api";
import { errMsg, post, safeNextPath } from "@/lib/console";
import { BrandMark } from "@/components/brand-logo";
import { cn } from "@/lib/utils";

type AuthScreenProps = {
  initialMessage?: string;
  onAuthed: () => void;
};

type AuthMode = "login" | "register" | "forgot" | "reset";

type SwitchableMode = Exclude<AuthMode, "reset">;

type AuthResult = {
  csrfToken?: string;
};

type MessageResult = {
  message?: string;
};

type ValidationField = "email" | "password" | "confirmPassword";

type Feedback = {
  kind: "info" | "success" | "error";
  text: string;
  field?: ValidationField;
};

const AUTH_COPY: Record<
  AuthMode,
  {
    eyebrow: string;
    title: string;
    description: string;
    submit: string;
    submitting: string;
  }
> = {
  login: {
    eyebrow: "欢迎回来",
    title: "登录衡图",
    description: "登录以管理您的网站与业务询盘。",
    submit: "登录",
    submitting: "正在登录…",
  },
  register: {
    eyebrow: "开始使用",
    title: "创建您的账户",
    description: "创建账户，开始搭建您的网站。",
    submit: "创建账户",
    submitting: "正在创建…",
  },
  forgot: {
    eyebrow: "找回账户",
    title: "忘记密码？",
    description: "请输入您的账户邮箱，获取密码重置链接。",
    submit: "发送重置链接",
    submitting: "正在发送…",
  },
  reset: {
    eyebrow: "账户安全",
    title: "重置密码",
    description: "请设置新密码，并再次输入以确认。",
    submit: "重置密码",
    submitting: "正在重置…",
  },
};

const AUTH_STEPS = [
  {
    number: "01",
    title: "提交企业材料",
    description: "整理品牌与产品信息",
  },
  {
    number: "02",
    title: "生成网站初稿",
    description: "预览并确认网站内容",
  },
  {
    number: "03",
    title: "发布并持续运营",
    description: "集中管理网站与询盘",
  },
] as const;

const inputClass =
  "h-12 w-full min-w-0 rounded-xl border-border bg-white px-3.5 text-base shadow-none placeholder:text-muted-foreground/75 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 sm:text-sm";

const labelClass =
  "block text-sm leading-5 font-medium text-[#1d1d1f]";

const focusClass =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2";

function subscribeToLocation(onChange: () => void) {
  window.addEventListener("popstate", onChange);

  return () => {
    window.removeEventListener("popstate", onChange);
  };
}

function getResetToken(): string {
  return new URLSearchParams(window.location.search).get("reset") || "";
}

function getServerResetToken(): string {
  return "";
}

function removeResetParameter() {
  const url = new URL(window.location.href);
  url.searchParams.delete("reset");

  window.history.replaceState(
    window.history.state,
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
}

export function AuthScreen({
  initialMessage = "",
  onAuthed,
}: AuthScreenProps) {
  const resetToken = useSyncExternalStore(
    subscribeToLocation,
    getResetToken,
    getServerResetToken,
  );

  const [selectedMode, setSelectedMode] =
    useState<SwitchableMode>("login");
  const [accountType, setAccountType] =
    useState<"personal" | "enterprise">("enterprise");
  const [siteType, setSiteType] = useState<string>("enterprise-site");
  const [emailValue, setEmailValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>({
    kind: "info",
    text: initialMessage,
  });

  const mode: AuthMode = resetToken ? "reset" : selectedMode;
  const copy = AUTH_COPY[mode];
  const isLogin = mode === "login";
  const isRegister = mode === "register";
  const isForgot = mode === "forgot";
  const isReset = mode === "reset";

  function changeMode(next: SwitchableMode, message = "") {
    if (resetToken) {
      removeResetParameter();
    }

    setSelectedMode(next);
    setFeedback({
      kind: message ? "success" : "info",
      text: message,
    });
  }

  function showValidationError(
    form: HTMLFormElement,
    field: ValidationField,
    text: string,
  ) {
    setFeedback({
      kind: "error",
      text,
      field,
    });

    const input = form.elements.namedItem(field);

    if (input instanceof HTMLInputElement) {
      input.focus();
    }
  }

  function clearFieldError(field: ValidationField) {
    if (feedback.field === field) {
      setFeedback({
        kind: "info",
        text: "",
      });
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting) {
      return;
    }

    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");

    if (!isReset && !email) {
      showValidationError(form, "email", "请先填写邮箱");
      return;
    }

    if (!isForgot && password.length < 8) {
      showValidationError(
        form,
        "password",
        isReset ? "新密码至少 8 位字符" : "密码至少 8 位字符",
      );
      return;
    }

    if (isReset && password !== data.get("confirmPassword")) {
      showValidationError(
        form,
        "confirmPassword",
        "两次输入的密码不一致，请重新确认。",
      );
      return;
    }

    setSubmitting(true);
    setFeedback({
      kind: "info",
      text: "",
    });

    try {
      if (isForgot) {
        const result = await post<MessageResult>("/api/auth/forgot", {
          email,
        });

        setFeedback({
          kind: "success",
          text: result.message || "如该邮箱已注册，重置链接已发送",
        });

        return;
      }

      if (isReset) {
        const result = await post<MessageResult>("/api/auth/reset", {
          token: resetToken,
          password,
        });

        changeMode(
          "login",
          result.message || "密码已重置，请使用新密码登录。",
        );

        return;
      }

      const result = isRegister
        ? await post<AuthResult>("/api/auth/register", {
            companyName: String(data.get("companyName") ?? ""),
            accountType,
            siteType,
            email,
            password,
            identityDeclaration: data.get("identityDeclaration") === "on",
          })
        : await post<AuthResult>("/api/auth/login", {
            email,
            password,
          });

      if (result.csrfToken) {
        setCsrfToken(result.csrfToken);
      }

      const next = safeNextPath();

      if (next) {
        window.location.href = next;
        return;
      }

      await onAuthed();
    } catch (error) {
      setFeedback({
        kind: "error",
        text: errMsg(error),
      });
    } finally {
      setSubmitting(false);
    }
  }

  const authCard = (
    <Card className="w-full min-w-0 gap-6 rounded-3xl border border-border bg-white py-7 text-[#1d1d1f] shadow-[0_8px_32px_rgba(0,0,0,0.035)] sm:py-9">
      <CardHeader className="min-w-0 gap-2 px-5 sm:px-8">
        <p className="text-sm font-medium text-primary">
          {copy.eyebrow}
        </p>

        <h1
          id="auth-title"
          aria-live="polite"
          className="text-[28px] leading-tight font-semibold tracking-tight sm:text-[32px]"
        >
          {copy.title}
        </h1>

        <CardDescription
          id="auth-description"
          className="text-sm leading-6 text-muted-foreground"
        >
          {copy.description}
        </CardDescription>
      </CardHeader>

      <CardContent className="min-w-0 px-5 sm:px-8">
        <form
          key={mode}
          id="auth-form"
          method="post"
          aria-labelledby="auth-title"
          aria-describedby={
            feedback.text
              ? "auth-description auth-message"
              : "auth-description"
          }
          aria-busy={submitting}
          onSubmit={handleSubmit}
          className="flex min-w-0 flex-col gap-5"
        >
          {isRegister && (
            <>
              <div className="min-w-0 space-y-2">
                <span className={labelClass}>账户类型</span>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="账户类型">
                  {([
                    ["enterprise", "企业", "公司 / 组织建站"],
                    ["personal", "个人", "个人品牌 / 工作室"],
                  ] as const).map(([value, label, note]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={accountType === value}
                      disabled={submitting}
                      onClick={() => {
                        setAccountType(value);
                        // 联动：外贸站/其他两种账户都可建，保留已选；冲突项自动修正为该账户的默认类型
                        setSiteType((current) =>
                          current === "foreign-trade" || current === "other"
                            ? current
                            : value === "personal"
                              ? "personal-brand"
                              : "enterprise-site",
                        );
                      }}
                      className={cn(
                        "rounded-xl border px-3.5 py-3 text-left transition-colors",
                        accountType === value
                          ? "border-primary bg-primary/5"
                          : "border-border bg-white hover:border-primary/40",
                        focusClass,
                      )}
                    >
                      <span className="block text-sm font-semibold">{label}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{note}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="min-w-0 space-y-2">
                <label htmlFor="auth-company-name" className={labelClass}>
                  {accountType === "personal" ? "姓名 / 品牌名" : "企业名称"}
                </label>
                <Input
                  id="auth-company-name"
                  name="companyName"
                  type="text"
                  autoComplete={accountType === "personal" ? "name" : "organization"}
                  required
                  disabled={submitting}
                  className={inputClass}
                />
              </div>

              <div className="min-w-0 space-y-2">
                <span className={labelClass}>想建什么站</span>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="建站类型">
                  {(accountType === "personal"
                    ? ([
                        ["personal-brand", "个人品牌站"],
                        ["foreign-trade", "对外贸易站"],
                        ["other", "其他"],
                      ] as const)
                    : ([
                        ["enterprise-site", "企业官网"],
                        ["foreign-trade", "对外贸易站"],
                        ["other", "其他"],
                      ] as const)
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={siteType === value}
                      disabled={submitting}
                      onClick={() => setSiteType(value)}
                      className={cn(
                        "rounded-full border px-3.5 py-2 text-sm font-medium transition-colors",
                        siteType === value
                          ? "border-primary bg-primary text-white"
                          : "border-border bg-white hover:border-primary/40",
                        focusClass,
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {siteType === "foreign-trade" && (
                  <p className="text-xs leading-5 text-muted-foreground">
                    外贸站将按多语言 + 询盘导向生成，面向海外采购商。
                  </p>
                )}
              </div>
            </>
          )}

          {!isReset && (
            <div className="min-w-0 space-y-2">
              <label htmlFor="auth-email" className={labelClass}>
                邮箱地址
              </label>
              <Input
                id="auth-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                required
                disabled={submitting}
                value={emailValue}
                onChange={(event) => {
                  setEmailValue(event.target.value);
                  clearFieldError("email");
                }}
                aria-invalid={feedback.field === "email"}
                aria-describedby={
                  feedback.field === "email" ? "auth-message" : undefined
                }
                className={inputClass}
              />
            </div>
          )}

          {!isForgot && (
            <div className="min-w-0 space-y-2">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <label htmlFor="auth-password" className={labelClass}>
                  {isReset ? "新密码" : "密码"}
                </label>

                {isLogin && (
                  <button
                    id="forgot-btn"
                    type="button"
                    disabled={submitting}
                    onClick={() => changeMode("forgot")}
                    className={cn(
                      "cursor-pointer rounded-md text-sm font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50",
                      focusClass,
                    )}
                  >
                    忘记密码？
                  </button>
                )}
              </div>

              <Input
                id="auth-password"
                name="password"
                type="password"
                autoComplete={isLogin ? "current-password" : "new-password"}
                required
                minLength={8}
                disabled={submitting}
                onChange={() => clearFieldError("password")}
                aria-invalid={feedback.field === "password"}
                aria-describedby={
                  feedback.field === "password" ? "auth-message" : undefined
                }
                className={inputClass}
              />
              {!isLogin && (
                <p className="text-xs leading-5 text-muted-foreground">至少 8 位字符</p>
              )}
            </div>
          )}

          {isReset && (
            <div className="min-w-0 space-y-2">
              <label
                htmlFor="auth-confirm-password"
                className={labelClass}
              >
                确认新密码
              </label>
              <Input
                id="auth-confirm-password"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                disabled={submitting}
                onChange={() => clearFieldError("confirmPassword")}
                aria-invalid={feedback.field === "confirmPassword"}
                aria-describedby={
                  feedback.field === "confirmPassword"
                    ? "auth-message"
                    : undefined
                }
                className={inputClass}
              />
            </div>
          )}

          {isRegister && (
            <div className="flex min-w-0 items-start gap-2.5">
              <input
                id="auth-identity-declaration"
                name="identityDeclaration"
                type="checkbox"
                required
                disabled={submitting}
                className="mt-1 size-4 shrink-0 cursor-pointer rounded border-border accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
              />
              <label
                htmlFor="auth-identity-declaration"
                className="min-w-0 cursor-pointer text-sm leading-6 text-muted-foreground"
              >
                {accountType === "personal"
                  ? "我声明为本人或有权使用该品牌建站，知悉冒充投诉可导致站点下架"
                  : "我声明有权代表该组织建站，知悉冒充投诉可导致站点下架"}
              </label>
            </div>
          )}

          {feedback.text && (
            <div
              id="auth-message"
              role={feedback.kind === "error" ? "alert" : "status"}
              aria-atomic="true"
              className={cn(
                "min-w-0 rounded-xl border px-3.5 py-3 text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]",
                feedback.kind === "error" &&
                  "border-red-200 bg-red-50 text-red-700",
                feedback.kind === "success" &&
                  "border-emerald-200 bg-emerald-50 text-emerald-800",
                feedback.kind === "info" &&
                  "border-primary/15 bg-primary/5 text-[#1d1d1f]",
              )}
            >
              {feedback.text}
            </div>
          )}

          <Button
            id="auth-submit"
            type="submit"
            variant="default"
            size="lg"
            disabled={submitting}
            className="mt-1 h-12 w-full min-w-0 gap-2 rounded-xl bg-primary text-base font-medium text-white hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 disabled:cursor-not-allowed"
          >
            {submitting && (
              <LoaderCircle
                className="size-4 animate-spin"
                aria-hidden="true"
              />
            )}
            {submitting ? copy.submitting : copy.submit}
          </Button>
        </form>
      </CardContent>

      <CardFooter className="flex min-w-0 flex-wrap items-center justify-center gap-1 px-5 sm:px-8">
        {isLogin && (
          <span className="text-sm text-muted-foreground">
            还没有账户？
          </span>
        )}

        {isRegister && (
          <span className="text-sm text-muted-foreground">
            已经有账户？
          </span>
        )}

        <Button
          id="auth-switch"
          type="button"
          variant="ghost"
          size="sm"
          disabled={submitting}
          onClick={() => changeMode(isLogin ? "register" : "login")}
          className="h-9 rounded-lg px-2 text-sm font-medium text-primary hover:bg-primary/5 hover:text-primary focus-visible:ring-2 focus-visible:ring-primary/60"
        >
          {(isForgot || isReset) && (
            <ArrowLeft className="size-4" aria-hidden="true" />
          )}
          {isLogin ? "免费注册" : "返回登录"}
        </Button>
      </CardFooter>
    </Card>
  );

  return (
    <div className="min-h-dvh min-w-0 bg-[#f5f5f7] text-[#1d1d1f]">
      <div className="mx-auto flex min-h-dvh w-full max-w-6xl min-w-0 flex-col px-4 sm:px-8 lg:px-10">
        <header className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-5 sm:py-7">
          <a
            href="/"
            aria-label="衡图 SITEATLAS，返回官网主页"
            className={cn(
              "inline-flex min-w-0 items-center gap-2.5 rounded-xl",
              focusClass,
            )}
          >
            <BrandMark className="size-10" />

            <span className="flex min-w-0 flex-col">
              <span className="text-base leading-5 font-semibold tracking-tight">
                衡图
              </span>
              <span className="mt-0.5 text-[10px] leading-3 font-semibold tracking-[0.16em] text-muted-foreground">
                SITEATLAS
              </span>
            </span>

            <span className="hidden shrink-0 border-l border-border pl-3 text-xs font-medium text-muted-foreground sm:inline">
              全自动托管
            </span>
          </a>

          <a
            href="/"
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-1 py-2 text-sm text-muted-foreground transition-colors hover:text-primary",
              focusClass,
            )}
          >
            <ArrowLeft
              className="size-4"
              strokeWidth={1.8}
              aria-hidden="true"
            />
            返回官网主页
          </a>
        </header>

        <main className="grid min-w-0 flex-1 grid-cols-1 items-center gap-12 pt-5 pb-12 sm:pt-8 sm:pb-16 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-14 lg:pt-10 lg:pb-24 xl:gap-20">
          <section
            aria-labelledby="auth-hero-title"
            className="order-2 mx-auto w-full max-w-lg min-w-0 lg:order-1 lg:mx-0"
          >
            <p className="text-sm font-medium text-primary">
              面向全球业务的官方网站
            </p>

            <h2
              id="auth-hero-title"
              className="mt-4 text-[36px] leading-[1.16] font-semibold tracking-tight sm:text-5xl lg:text-[54px] xl:text-[60px]"
            >
              让好产品，
              <br />
              <span className="text-primary">被世界看见。</span>
            </h2>

            <p className="mt-5 max-w-md text-base leading-8 text-muted-foreground sm:text-lg">
              从真实业务材料出发，快速构建、审核并托管您的多语言网站。
            </p>

            <ol
              aria-label="网站搭建流程"
              className="mt-8 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3 lg:mt-10"
            >
              {AUTH_STEPS.map((step) => (
                <li
                  key={step.number}
                  className="flex min-w-0 items-center gap-4 rounded-2xl border border-border bg-white px-4 py-4 sm:flex-col sm:items-start sm:gap-3 sm:px-3.5 sm:py-5"
                >
                  <span className="shrink-0 text-sm font-semibold tracking-wide text-primary tabular-nums">
                    {step.number}
                  </span>

                  <div className="min-w-0">
                    <p className="text-sm leading-6 font-semibold">
                      {step.title}
                    </p>
                    <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                      {step.description}
                    </p>
                  </div>
                </li>
              ))}
            </ol>

            <p className="mt-5 text-xs leading-6 text-muted-foreground">
              内容以您提供的真实材料为依据，不编造企业信息。
            </p>
          </section>

          <section
            aria-labelledby="auth-title"
            className="order-1 mx-auto w-full max-w-[440px] min-w-0 lg:order-2 lg:mr-0 lg:ml-auto [&>*]:w-full [&>*]:min-w-0"
          >
            {isLogin ? (
              <BorderBeam colorVariant="ice" size="line" theme="light">
                {authCard}
              </BorderBeam>
            ) : (
              authCard
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
