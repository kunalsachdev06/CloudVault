"use client";
import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  Cloud,
  FileText,
  History,
  Link2,
  ShieldCheck,
  Users,
} from "lucide-react";
const API = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:4000";
const mock = (process.env.NEXT_PUBLIC_AUTH_MODE ?? "mock") === "mock";
type Step = "login" | "register" | "verify" | "forgot" | "reset" | "welcome";
export function AuthPortal({
  onAuthenticated,
}: {
  onAuthenticated: (
    token: string,
    refreshToken?: string,
    portal?: string,
  ) => Promise<void>;
}) {
  const [step, setStep] = useState<Step>("login"),
    [portal, setPortal] = useState("user"),
    [email, setEmail] = useState(mock ? "alex@local.test" : ""),
    [password, setPassword] = useState(mock ? "CloudVault@123" : ""),
    [name, setName] = useState(""),
    [code, setCode] = useState(""),
    [hint, setHint] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  function change(next: Step) {
    if (next === "register") setPortal("user");
    setStep(next);
    setError("");
    setHint("");
    setCode("");
    if (next === "register" || next === "reset") setPassword("");
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const path =
        step === "register"
          ? "register"
          : step === "verify"
            ? "verify"
            : step === "forgot"
              ? "forgot"
              : step === "reset"
                ? "reset"
                : "login";
      const res = await fetch(`${API}/api/v1/auth/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, name, code }),
      });
      const body = await res.json();
      if (!res.ok)
        throw new Error(
          body.error?.message ?? "Unable to complete this request.",
        );
      if (step === "login") {
        await onAuthenticated(body.token, body.refreshToken, portal);
      } else if (step === "register") {
        setStep("verify");
        setHint(
          body.mockCode
            ? `Mock email verification code: ${body.mockCode}`
            : "Check your email for the verification code.",
        );
      } else if (step === "forgot") {
        setStep("reset");
        setHint(
          body.mockCode
            ? `Mock password reset code: ${body.mockCode}`
            : "If the account exists, a reset code has been sent.",
        );
        setPassword("");
      } else {
        setStep("login");
        setHint(
          step === "verify"
            ? "Email verified. You can sign in now."
            : "Password reset. Sign in with your new password.",
        );
        setPassword("");
      }
    } catch (e) {
      setError(
        (e as Error).message === "Failed to fetch"
          ? "The API is unavailable. Start the local backend and try again."
          : (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="public-site">
      <header className="public-header">
        <button className="brand" onClick={() => change("welcome")}>
          <span className="brand-symbol">
            <Cloud size={24} />
          </span>
          CloudVault
        </button>
        <nav aria-label="Public navigation">
          <button onClick={() => change("welcome")}>About</button>
          <button
            onClick={() => {
              change("login");
              setPortal("user");
            }}
          >
            User portal
          </button>
          <button
            onClick={() => {
              change("login");
              setPortal("admin");
              if (mock) setEmail("kunal@local.test");
            }}
          >
            Admin portal
          </button>
        </nav>
      </header>
      {step === "welcome" ? (
        <main className="landing">
          <span className="eyebrow">SECURE. STORE. SHARE. MONITOR.</span>
          <h1>
            Your documents.
            <br />
            Your space to work.
          </h1>
          <p>
            A complete workspace for managing files, collaborating with people,
            and keeping every version within reach.
          </p>
          <div className="landing-actions">
            <button className="primary" onClick={() => change("login")}>
              Open your workspace <ArrowRight size={18} />
            </button>
            <button className="secondary" onClick={() => change("register")}>
              Create an account
            </button>
          </div>
          <section className="infra-grid">
            {[
              {
                icon: FileText,
                title: "Organize your work",
                text: "Folders, search, previews, and downloads make files easy to find.",
              },
              {
                icon: Link2,
                title: "Share with control",
                text: "Grant registered users access or create a temporary, revocable link.",
              },
              {
                icon: History,
                title: "Keep your history",
                text: "Save versions, restore deleted files, and recover local workspace backups.",
              },
              {
                icon: ShieldCheck,
                title: "Built around access",
                text: "The backend checks ownership and permissions on every document action.",
              },
              {
                icon: Cloud,
                title: "AWS architecture",
                text: "Prepared for Cognito, private S3, KMS, PostgreSQL/RDS and Fargate.",
              },
              {
                icon: Users,
                title: "Manage the workspace",
                text: "Administrators can manage users, review audit events and monitor service status.",
              },
            ].map((x) => (
              <article className="panel infra-card" key={x.title}>
                <span className="stat-icon green">
                  <x.icon size={20} />
                </span>
                <h3>{x.title}</h3>
                <p>{x.text}</p>
              </article>
            ))}
          </section>
          <div className="dev-callout">
            <ShieldCheck size={20} />
            <span>
              {mock
                ? "This review version uses mock credentials and local storage. Real AWS resources will be connected after review."
                : "AWS integration mode. Availability depends on the configured backend and AWS resources."}
            </span>
          </div>
        </main>
      ) : (
        <main className="auth-page">
          <section className="auth-art">
            <div className="auth-copy">
              <span className="eyebrow">A HOME FOR YOUR DOCUMENTS</span>
              <h1>
                Your work.
                <br />
                In good hands.
              </h1>
              <p>
                One calm workspace to store, organize, and share the things that
                matter.
              </p>
              <div className="auth-features">
                <span>
                  <ShieldCheck size={18} /> Private by design
                </span>
                <span>
                  <History size={18} /> Every version, preserved
                </span>
                <span>
                  <Link2 size={18} /> Sharing on your terms
                </span>
              </div>
            </div>
            <div className="auth-footer">
              {mock ? "MOCK REVIEW ENVIRONMENT" : "CLOUDVAULT WORKSPACE"}
            </div>
          </section>
          <section className="auth-card">
            <span className="eyebrow">
              {portal === "admin"
                ? "ADMINISTRATOR PORTAL"
                : "YOUR PERSONAL WORKSPACE"}
            </span>
            <h2>
              {step === "register"
                ? "Create your account"
                : step === "verify"
                  ? "Verify your email"
                  : step === "forgot"
                    ? "Forgot your password?"
                    : step === "reset"
                      ? "Set a new password"
                      : "Welcome to CloudVault"}
            </h2>
            <p>
              {step === "login"
                ? "Sign in to your workspace."
                : step === "verify"
                  ? "Enter the code to finish creating your account."
                  : step === "forgot"
                    ? "Enter the email address for your account."
                    : "Enter your details below."}
            </p>
            {step === "login" && (
              <div className="portal-tabs">
                <button
                  className={portal === "user" ? "selected" : ""}
                  onClick={() => {
                    setPortal("user");
                    if (mock) setEmail("alex@local.test");
                  }}
                >
                  User
                </button>
                <button
                  className={portal === "admin" ? "selected" : ""}
                  onClick={() => {
                    setPortal("admin");
                    if (mock) setEmail("kunal@local.test");
                  }}
                >
                  Administrator
                </button>
              </div>
            )}
            <form onSubmit={submit}>
              {step === "register" && (
                <>
                  <label htmlFor="auth-name">Name</label>
                  <input
                    id="auth-name"
                    required
                    maxLength={180}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </>
              )}
              <label htmlFor="auth-email">Email address</label>
              <input
                id="auth-email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {["verify", "reset"].includes(step) && (
                <>
                  <label htmlFor="auth-code">Verification code</label>
                  <input
                    id="auth-code"
                    required
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </>
              )}
              {["login", "register", "reset"].includes(step) && (
                <>
                  <label htmlFor="auth-password">
                    {step === "reset" ? "New password" : "Password"}
                  </label>
                  <input
                    id="auth-password"
                    required
                    type="password"
                    minLength={step === "login" ? undefined : 8}
                    maxLength={128}
                    autoComplete={
                      step === "login" ? "current-password" : "new-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </>
              )}
              {hint && (
                <div className="notice" role="status">
                  {hint}
                </div>
              )}
              {error && (
                <div className="error" role="alert">
                  {error}
                </div>
              )}
              <button className="primary full" disabled={busy}>
                {busy
                  ? "Please wait…"
                  : step === "login"
                    ? "Sign in"
                    : step === "register"
                      ? "Create account"
                      : step === "verify"
                        ? "Verify email"
                        : step === "forgot"
                          ? "Send reset code"
                          : "Reset password"}
                <ArrowRight size={16} />
              </button>
            </form>
            <div className="auth-links">
              {step === "login" ? (
                <>
                  <button onClick={() => change("forgot")}>
                    Forgot password?
                  </button>
                  <button onClick={() => change("register")}>
                    Create account
                  </button>
                  <button onClick={() => change("verify")}>Verify email</button>
                </>
              ) : (
                <button onClick={() => change("login")}>Back to sign in</button>
              )}
            </div>
            {mock && (
              <div className="dev-callout">
                <ShieldCheck size={18} />
                <span>
                  <strong>Mock credentials for review</strong>User:
                  alex@local.test
                  <br />
                  Admin: kunal@local.test
                  <br />
                  Password for both: CloudVault@123
                  <br />
                  Verification/reset codes appear here instead of being emailed.
                </span>
              </div>
            )}
          </section>
        </main>
      )}
    </div>
  );
}
