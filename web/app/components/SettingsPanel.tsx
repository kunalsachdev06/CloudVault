"use client";
import { useState, type FormEvent } from "react";
import { LogOut, Save, ShieldCheck } from "lucide-react";
type User = {
  id: string;
  name: string;
  email: string;
  role: string;
  notificationsEnabled?: boolean;
};
type Request = <T>(path: string, options?: RequestInit) => Promise<T>;
export function SettingsPanel({
  user,
  request,
  onSaved,
  onLogout,
}: {
  user: User;
  request: Request;
  onSaved: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const [name, setName] = useState(user.name),
    [enabled, setEnabled] = useState(user.notificationsEnabled !== false),
    [previous, setPrevious] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function save(e: FormEvent, kind: "profile" | "password") {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await request(kind === "profile" ? "/api/v1/me" : "/api/v1/me/password", {
        method: kind === "profile" ? "PATCH" : "POST",
        body: JSON.stringify(
          kind === "profile"
            ? { name, notificationsEnabled: enabled }
            : { previous, password },
        ),
      });
      setMessage(kind === "profile" ? "Profile saved." : "Password changed.");
      setPrevious("");
      setPassword("");
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div aria-live="polite">
        {message && <div className="notice">{message}</div>}
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
      </div>
      <div className="two-columns">
        <section className="panel">
          <div className="panel-title">
            <h2>Profile and preferences</h2>
          </div>
          <form className="settings-form" onSubmit={(e) => save(e, "profile")}>
            <span className="avatar large">{user.name.slice(0, 1)}</span>
            <label htmlFor="profile-name">Display name</label>
            <input
              id="profile-name"
              required
              maxLength={180}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <label htmlFor="profile-email">Email</label>
            <input id="profile-email" value={user.email} readOnly />
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              Receive in-app notifications
            </label>
            <div className="settings-actions">
              <button className="primary" disabled={busy}>
                <Save size={15} /> Save profile
              </button>
              <button type="button" className="secondary" onClick={onLogout}>
                <LogOut size={15} /> Sign out
              </button>
            </div>
          </form>
        </section>
        <section className="panel">
          <div className="panel-title">
            <h2>Change password</h2>
            <ShieldCheck size={18} />
          </div>
          <form className="settings-form" onSubmit={(e) => save(e, "password")}>
            <label htmlFor="previous-password">Current password</label>
            <input
              id="previous-password"
              type="password"
              autoComplete="current-password"
              required
              value={previous}
              onChange={(e) => setPrevious(e.target.value)}
            />
            <label htmlFor="new-password">New password</label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p>
              Use at least 8 characters. AWS mode additionally follows your
              Cognito password policy.
            </p>
            <button className="primary" disabled={busy}>
              Change password
            </button>
          </form>
        </section>
      </div>
    </>
  );
}
