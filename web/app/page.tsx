"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Archive,
  ArrowDownToLine,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  Cloud,
  Copy,
  File,
  FileImage,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  History,
  LayoutDashboard,
  Link2,
  LoaderCircle,
  LogOut,
  Menu,
  MoreHorizontal,
  Plus,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Trash2,
  UploadCloud,
  Users,
  X,
  BarChart3,
  ExternalLink,
  RotateCcw,
} from "lucide-react";

import { ActivityChart } from "./components/ActivityChart";
import { InfrastructurePanel } from "./components/InfrastructurePanel";
import { AuthPortal } from "./components/AuthPortal";
import { SettingsPanel } from "./components/SettingsPanel";
import { AdminPanel } from "./components/AdminPanel";
import { SharingPanel, SharedWithMe } from "./components/SharingPanel";
import { NotificationPanel, type Notice } from "./components/NotificationPanel";
import { requestHeaders } from "./request-headers";
const API = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:4000";
const mockMode = (process.env.NEXT_PUBLIC_AUTH_MODE ?? "mock") === "mock";
type Person = {
  id: string;
  name: string;
  email: string;
  role: string;
  notificationsEnabled?: boolean;
};
type Version = { id: string; bytes: number; type: string; createdAt: string };
type Doc = {
  id: string;
  name: string;
  folderId: string | null;
  bytes: number;
  type: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  currentVersionId: string;
  versions: Version[];
};
type Dir = { id: string; name: string; parentId: string | null };
type Event = {
  id: string;
  userId: string;
  action: string;
  fileName: string;
  createdAt: string;
};
type Share = {
  id: string;
  fileName: string;
  expiresAt: string;
  revokedAt: string | null;
};
type Modal = {
  kind:
    | "folder"
    | "rename"
    | "move"
    | "share"
    | "versions"
    | "people"
    | "purge"
    | "folder-rename"
    | "folder-delete";
  file?: Doc;
  folder?: Dir;
};
type Page =
  | "Dashboard"
  | "My files"
  | "Shared links"
  | "Activity"
  | "Analytics"
  | "Trash"
  | "Settings"
  | "Administration"
  | "Infrastructure"
  | "Shared with me"
  | "Notifications";
const bytes = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;
const date = (s: string) =>
  new Date(s).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const kind = (f: Doc) =>
  f.type === "application/pdf"
    ? "PDF"
    : f.type.startsWith("image/")
      ? "Image"
      : (f.name.split(".").pop()?.toUpperCase() ?? "File");
const typeClass = (f: Doc) =>
  f.type === "application/pdf"
    ? "pdf"
    : f.type.startsWith("image/")
      ? "image"
      : "other";
const nav = [
  { name: "Dashboard", icon: LayoutDashboard },
  { name: "My files", icon: Folder },
  { name: "Shared with me", icon: Users },
  { name: "Shared links", icon: Link2 },
  { name: "Activity", icon: Clock3 },
  { name: "Analytics", icon: BarChart3 },
  { name: "Notifications", icon: Bell },
  { name: "Trash", icon: Trash2 },
] as const;
function FileGlyph({ file }: { file: Doc }) {
  const Icon = file.type.startsWith("image/")
    ? FileImage
    : file.type === "application/pdf"
      ? FileText
      : File;
  return (
    <span className={`file-glyph ${typeClass(file)}`}>
      <Icon size={21} />
    </span>
  );
}
function Dialog({
  children,
  onClose,
  title,
}: {
  children: React.ReactNode;
  onClose: () => void;
  title: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dialog-heading">
        <h2>{title}</h2>
        <button
          className="icon-button"
          aria-label="Close dialog"
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export default function Home() {
  const [user, setUser] = useState<Person | null>(null),
    [token, setToken] = useState(""),
    [page, setPage] = useState<Page>("Dashboard");
  const [files, setFiles] = useState<Doc[]>([]),
    [folders, setFolders] = useState<Dir[]>([]),
    [activity, setActivity] = useState<Event[]>([]),
    [shares, setShares] = useState<Share[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [toast, setToast] = useState("");
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [sort, setSort] = useState("updated"),
    [folder, setFolder] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal | null>(null),
    [value, setValue] = useState(""),
    [hours, setHours] = useState(24),
    [shareUrl, setShareUrl] = useState("");
  const [progress, setProgress] = useState<number | null>(null),
    [mobile, setMobile] = useState(false);
  const [shareToken, setShareToken] = useState("");
  const input = useRef<HTMLInputElement>(null),
    versionTarget = useRef<Doc | null>(null);
  const refreshing = useRef<Promise<string> | null>(null);
  const activeToken = useRef("");
  const sessionEpoch = useRef(0);
  async function api<T>(
    path: string,
    options: RequestInit = {},
    auth = activeToken.current,
  ): Promise<T> {
    const epoch = sessionEpoch.current;
    const res = await fetch(`${API}${path}`, {
      ...options,
      headers: requestHeaders(options, auth),
    });
    if (
      res.status === 401 &&
      auth &&
      epoch === sessionEpoch.current &&
      localStorage.getItem("cloudvault-refresh")
    ) {
      // A slower request may return 401 after another request has refreshed.
      if (auth === activeToken.current && !refreshing.current)
        refreshing.current = (async () => {
          const response = await fetch(`${API}/api/v1/auth/refresh`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              refreshToken: localStorage.getItem("cloudvault-refresh"),
            }),
          });
          const refreshed = await response.json();
          if (epoch !== sessionEpoch.current)
            throw new Error("The signed-in account changed. Please retry.");
          if (!response.ok || !refreshed.token) {
            localStorage.removeItem("cloudvault-refresh");
            throw new Error(
              "Your session expired. Sign out and sign in again.",
            );
          }
          if (refreshed.refreshToken) localStorage.setItem("cloudvault-refresh", refreshed.refreshToken);
          localStorage.setItem("cloudvault-token", refreshed.token);
          activeToken.current = refreshed.token;
          setToken(refreshed.token);
          return refreshed.token as string;
        })();
      let updated = activeToken.current;
      const pending = refreshing.current;
      try {
        if (pending) updated = await pending;
      } finally {
        if (refreshing.current === pending) refreshing.current = null;
      }
      if (!updated || epoch !== sessionEpoch.current)
        throw new Error("Your session ended. Sign in again.");
      const retry = await fetch(`${API}${path}`, {
        ...options,
        headers: requestHeaders(options, updated),
      });
      const result = await retry.json();
      if (!retry.ok)
        throw new Error(
          result.error?.message ?? "Could not complete the request.",
        );
      return result;
    }
    const body = await res.json();
    if (!res.ok)
      throw new Error(body.error?.message ?? "Could not complete the request.");
    return body;
  }
  async function load(auth = activeToken.current, portal?: string) {
    const epoch = sessionEpoch.current;
    const [me, docs, dirs, events, links, notes] = await Promise.all([
      api<{ user: Person }>("/api/v1/me", {}, auth),
      api<{ files: Doc[] }>("/api/v1/files", {}, auth),
      api<{ folders: Dir[] }>("/api/v1/folders", {}, auth),
      api<{ activity: Event[] }>("/api/v1/activity", {}, auth),
      api<{ shares: Share[] }>("/api/v1/shares", {}, auth),
      api<{ notifications: Notice[] }>("/api/v1/notifications", {}, auth),
    ]);
    if (epoch !== sessionEpoch.current)
      throw new Error("The signed-in account changed. Please retry.");
    if (portal === "admin" && me.user.role !== "admin")
      throw new Error(
        "This account does not have administrator access. Use the user portal.",
      );
    setUser(me.user);
    setFiles(docs.files);
    setFolders(dirs.folders);
    setActivity(events.activity);
    setShares(links.shares);
    setNotices(notes.notifications);
    return me.user;
  }
  useEffect(() => {
    const share = new URLSearchParams(window.location.search).get("share");
    if (share) {
      setShareToken(share);
      setLoading(false);
      return;
    }
    const saved = localStorage.getItem("cloudvault-token");
    if (saved) {
      activeToken.current = saved;
      setToken(saved);
      const epoch = sessionEpoch.current;
      load(saved)
        .catch(() => {
          if (epoch !== sessionEpoch.current) return;
          localStorage.removeItem("cloudvault-token");
          localStorage.removeItem("cloudvault-refresh");
          activeToken.current = "";
          setToken("");
          setUser(null);
        })
        .finally(() => setLoading(false));
    } else setLoading(false);
    // Session hydration occurs only on the initial visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(t);
  }, [toast]);
  async function authenticated(
    auth: string,
    refreshToken?: string,
    portal?: string,
  ) {
    const epoch = ++sessionEpoch.current;
    refreshing.current = null;
    activeToken.current = auth;
    if (refreshToken) localStorage.setItem("cloudvault-refresh", refreshToken);
    else localStorage.removeItem("cloudvault-refresh");
    try {
      await load(auth, portal);
    } catch (error) {
      if (epoch === sessionEpoch.current) {
        activeToken.current = "";
        localStorage.removeItem("cloudvault-token");
        localStorage.removeItem("cloudvault-refresh");
        setUser(null);
        setToken("");
      }
      throw error;
    }
    setToken(auth);
    localStorage.setItem("cloudvault-token", auth);
    if (refreshToken) localStorage.setItem("cloudvault-refresh", refreshToken);
    else localStorage.removeItem("cloudvault-refresh");
    setPage(portal === "admin" ? "Administration" : "Dashboard");
    window.location.hash = portal === "admin" ? "administration" : "dashboard";
  }
  async function logout() {
    try {
      await api("/api/v1/auth/logout", { method: "POST", body: "{}" });
    } catch {
      // Always remove this browser's session, even if its token already expired.
    } finally {
      sessionEpoch.current++;
      activeToken.current = "";
      refreshing.current = null;
      localStorage.removeItem("cloudvault-token");
      localStorage.removeItem("cloudvault-refresh");
      setUser(null);
      setToken("");
      setFiles([]);
      setFolders([]);
      setNotices([]);
      setActivity([]);
      setShares([]);
      setFolder(null);
      setModal(null);
      setError("");
      setToast("");
      versionTarget.current = null;
      window.location.hash = "login";
    }
  }
  useEffect(() => {
    const route = () => {
      const name = window.location.hash.slice(1);
      const pages: Page[] = [
        "Dashboard",
        "My files",
        "Shared with me",
        "Shared links",
        "Activity",
        "Analytics",
        "Trash",
        "Settings",
        "Administration",
        "Infrastructure",
        "Notifications",
      ];
      const match = pages.find(
        (p) => p.toLowerCase().replaceAll(" ", "-") === name,
      );
      if (match && user) {
        setPage(
          (match === "Administration" || match === "Infrastructure") &&
            user.role !== "admin"
            ? "Dashboard"
            : match,
        );
        setMobile(false);
      }
    };
    route();
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
  }, [user?.id]);
  async function perform(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
      setToast(message);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function navigate(next: Page) {
    if (next === "Notifications") load().catch((e) => setError(e.message));
    window.location.hash = next.toLowerCase().replaceAll(" ", "-");
    setPage(next);
    setQuery("");
    setFilter("all");
    setSort("updated");
    window.scrollTo({ top: 0, behavior: "auto" });
    setMobile(false);
    setError("");
    if (next === "My files") setFolder(null);
  }
  function openModal(next: Modal) {
    setModal(next);
    setValue(
      next.kind === "rename"
        ? next.file!.name
        : next.kind === "folder-rename"
          ? next.folder!.name
          : "",
    );
    setShareUrl("");
    setError("");
  }
  async function upload(file: globalThis.File) {
    const target = versionTarget.current;
    versionTarget.current = null;
    setProgress(0);
    setError("");
    try {
      const reservation = await api<{
        uploadId: string;
        uploadUrl: string;
        uploadHeaders?: Record<string, string>;
      }>("/api/v1/uploads", {
        method: "POST",
        body: JSON.stringify({
          name: file.name,
          bytes: file.size,
          type: file.type || "application/octet-stream",
          folderId: folder,
          ...(target ? { fileId: target.id } : {}),
        }),
      });
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", reservation.uploadUrl);
        for (const [key, value] of Object.entries(
          reservation.uploadHeaders ?? {
            "Content-Type": "application/octet-stream",
          },
        ))
          xhr.setRequestHeader(key, value);
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable)
            setProgress(Math.round((e.loaded / e.total) * 95));
        };
        xhr.onload = () =>
          xhr.status >= 200 && xhr.status < 300
            ? resolve()
            : reject(new Error("Upload failed. Please retry."));
        xhr.onerror = () =>
          reject(new Error("Connection interrupted. Please retry."));
        xhr.send(file);
      });
      await api("/api/v1/uploads/" + reservation.uploadId + "/complete", {
        method: "POST",
        body: "{}",
      });
      setProgress(100);
      await load();
      setToast(target ? "New version saved." : `${file.name} uploaded.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress(null);
      if (input.current) input.current.value = "";
    }
  }
  async function openFile(file: Doc, mode: "view" | "download") {
    const tab = window.open("about:blank", "_blank");
    try {
      const r = await api<{ url: string }>(
        `/api/v1/files/${file.id}/${mode}-url`,
        { method: "POST", body: "{}" },
      );
      if (tab) {
        tab.opener = null;
        tab.location.href = r.url;
      } else setError("Allow pop-ups to open your document.");
      await load();
    } catch (e) {
      tab?.close();
      setError((e as Error).message);
    }
  }
  async function submitModal(e: FormEvent) {
    e.preventDefault();
    if (!modal) return;
    if (["purge", "folder-delete", "folder-rename"].includes(modal.kind)) {
      const ok = await perform(
        () =>
          modal.kind === "purge"
            ? api(`/api/v1/files/${modal.file!.id}/permanent`, {
                method: "DELETE",
              })
            : api(`/api/v1/folders/${modal.folder!.id}`, {
                method: modal.kind === "folder-delete" ? "DELETE" : "PATCH",
                ...(modal.kind === "folder-rename"
                  ? { body: JSON.stringify({ name: value }) }
                  : {}),
              }),
        "Changes saved.",
      );
      if (ok) setModal(null);
      return;
    }
    if (modal.kind === "share") {
      setBusy(true);
      try {
        const r = await api<{ token: string }>(
          `/api/v1/files/${modal.file!.id}/shares`,
          { method: "POST", body: JSON.stringify({ hours }) },
        );
        setShareUrl(`${location.origin}/?share=${r.token}`);
        await load();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
      return;
    }
    const ok = await perform(
      () =>
        modal.kind === "folder"
          ? api("/api/v1/folders", {
              method: "POST",
              body: JSON.stringify({ name: value, parentId: folder }),
            })
          : api(`/api/v1/files/${modal.file!.id}`, {
              method: "PATCH",
              body: JSON.stringify(
                modal.kind === "rename"
                  ? { name: value }
                  : { folderId: value || null },
              ),
            }),
      modal.kind === "folder" ? "Folder created." : "File updated.",
    );
    if (ok) setModal(null);
  }
  const active = files.filter((f) => !f.deletedAt),
    used = files.reduce(
      (n, f) => n + f.versions.reduce((a, v) => a + v.bytes, 0),
      0,
    ),
    storagePercent = (used / (250 * 1048576)) * 100;
  const visible = files
    .filter(
      (f) =>
        (page === "Trash" ? !!f.deletedAt : !f.deletedAt) &&
        (page !== "My files" || query || f.folderId === folder) &&
        f.name.toLowerCase().includes(query.toLowerCase()) &&
        (filter === "all" ||
          (filter === "pdf"
            ? f.type === "application/pdf"
            : filter === "image"
              ? f.type.startsWith("image/")
              : !f.type.startsWith("image/") && f.type !== "application/pdf")),
    )
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : sort === "size"
          ? b.bytes - a.bytes
          : b.updatedAt.localeCompare(a.updatedAt),
    );
  const currentFolder = folders.find((f) => f.id === folder),
    childFolders = folders.filter((f) => f.parentId === folder);
  const liveShares = shares.filter(
    (s) => !s.revokedAt && Date.parse(s.expiresAt) > Date.now(),
  );
  const todayUploads = activity.filter(
    (a) =>
      a.action.startsWith("Uploaded") &&
      new Date(a.createdAt).toDateString() === new Date().toDateString(),
  ).length;
  function fileTable(list: Doc[]) {
    return list.length ? (
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Size</th>
              <th>Modified</th>
              <th>Access</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((f) => (
              <tr key={f.id}>
                <td>
                  <button
                    className="file-name"
                    onClick={() =>
                      page === "Trash"
                        ? openModal({ kind: "versions", file: f })
                        : openFile(f, "view")
                    }
                  >
                    <FileGlyph file={f} />
                    <span>
                      {f.name}
                      <small>
                        {folders.find((d) => d.id === f.folderId)?.name ??
                          "My files"}{" "}
                        · {f.versions.length}{" "}
                        {f.versions.length === 1 ? "version" : "versions"}
                      </small>
                    </span>
                  </button>
                </td>
                <td>
                  <span className={`type-label ${typeClass(f)}`}>
                    {kind(f)}
                  </span>
                </td>
                <td>{bytes(f.bytes)}</td>
                <td>{date(f.updatedAt)}</td>
                <td>
                  <span className="access-label">
                    <ShieldCheck size={12} /> Private
                  </span>
                </td>
                <td>
                  {page === "Trash" ? (
                    <div className="trash-actions">
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          perform(
                            () =>
                              api(`/api/v1/files/${f.id}/restore`, {
                                method: "POST",
                                body: "{}",
                              }),
                            "File restored.",
                          )
                        }
                      >
                        <RotateCcw size={15} /> Restore
                      </button>
                      <button
                        className="icon-button"
                        aria-label={`Permanently delete ${f.name}`}
                        onClick={() => openModal({ kind: "purge", file: f })}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ) : (
                    <details className="actions">
                      <summary aria-label={`Actions for ${f.name}`}>
                        <MoreHorizontal size={19} />
                      </summary>
                      <div className="action-menu">
                        <button onClick={() => openFile(f, "view")}>
                          <ExternalLink size={15} /> Open
                        </button>
                        <button onClick={() => openFile(f, "download")}>
                          <ArrowDownToLine size={15} /> Download
                        </button>
                        <button
                          onClick={() => openModal({ kind: "rename", file: f })}
                        >
                          <FileText size={15} /> Rename
                        </button>
                        <button
                          onClick={() => openModal({ kind: "move", file: f })}
                        >
                          <Folder size={15} /> Move
                        </button>
                        <button
                          onClick={() => openModal({ kind: "people", file: f })}
                        >
                          <Users size={15} /> Share with user
                        </button>
                        <button
                          onClick={() => openModal({ kind: "share", file: f })}
                        >
                          <Link2 size={15} /> Share link
                        </button>
                        <button
                          onClick={() =>
                            openModal({ kind: "versions", file: f })
                          }
                        >
                          <History size={15} /> Versions
                        </button>
                        <button
                          disabled={progress !== null}
                          onClick={() => {
                            versionTarget.current = f;
                            input.current?.click();
                          }}
                        >
                          <UploadCloud size={15} /> Upload version
                        </button>
                        <button
                          className="danger"
                          onClick={() =>
                            perform(
                              () =>
                                api(`/api/v1/files/${f.id}`, {
                                  method: "DELETE",
                                }),
                              "Moved to trash.",
                            )
                          }
                        >
                          <Trash2 size={15} /> Move to trash
                        </button>
                      </div>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <div className="empty">
        <span className="empty-icon">
          {page === "Trash" ? <Trash2 size={30} /> : <Folder size={30} />}
        </span>
        <h3>
          {query
            ? "No matching files"
            : page === "Trash"
              ? "Your trash is empty"
              : "A little space for big ideas"}
        </h3>
        <p>
          {query
            ? "Try a different name or file type."
            : page === "Trash"
              ? "Deleted files will appear here for restoration."
              : "Upload your first document to get started."}
        </p>
        {!query && page !== "Trash" && (
          <button
            className="primary"
            onClick={() => {
              versionTarget.current = null;
              input.current?.click();
            }}
            disabled={progress !== null}
          >
            <Plus size={16} /> Upload a file
          </button>
        )}
      </div>
    );
  }

  if (loading)
    return (
      <main className="loading">
        <Cloud size={34} />
        <p>Opening your workspace…</p>
      </main>
    );
  if (shareToken)
    return (
      <main className="auth-page">
        <div className="auth-card">
          <span className="brand-symbol">
            <Cloud size={26} />
          </span>
          <h1>A document, shared with you.</h1>
          <p>This link grants temporary access to a CloudVault document.</p>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <button
            className="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const tab = window.open("about:blank", "_blank");
              try {
                const r = await api<{ url: string }>(
                  "/api/v1/share-access",
                  {
                    method: "POST",
                    body: JSON.stringify({ token: shareToken }),
                  },
                  "",
                );
                if (tab) {
                  tab.opener = null;
                  tab.location.href = r.url;
                } else setError("Allow pop-ups to open the document.");
              } catch (e) {
                tab?.close();
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Open shared document <ArrowRight size={16} />
          </button>
          <a className="auth-back" href="/">
            Back to CloudVault
          </a>
          <span className="dev-note">
            {mockMode
              ? "Mock review environment · API must be running"
              : "CloudVault shared document"}
          </span>
        </div>
      </main>
    );
  if (!user) return <AuthPortal onAuthenticated={authenticated} />;

  return (
    <div className="app-shell">
      {mobile && (
        <button
          className="sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobile(false)}
        />
      )}
      <aside
        aria-label="Workspace navigation"
        tabIndex={0}
        className={`sidebar ${mobile ? "open" : ""}`}
      >
        <button className="brand" onClick={() => navigate("Dashboard")}>
          <span className="brand-symbol">
            <Cloud size={24} />
          </span>
          CloudVault
          <span className="brand-dot" />
        </button>
        <div className="workspace-label">
          {user.role === "admin" ? "ADMIN WORKSPACE" : "PERSONAL WORKSPACE"}
        </div>
        <nav aria-label="Main navigation">
          {nav.map(({ name, icon: Icon }) => (
            <button
              key={name}
              className={page === name ? "nav-item active" : "nav-item"}
              onClick={() => navigate(name)}
              aria-current={page === name ? "page" : undefined}
            >
              <Icon size={19} />
              <span>{name}</span>
              {name === "My files" && active.length > 0 && (
                <span className="nav-count">{active.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="workspace-label admin-label">MANAGE</div>
        <nav aria-label="Management">
          {user.role === "admin" && (
            <button
              className={`nav-item ${page === "Administration" ? "active" : ""}`}
              onClick={() => navigate("Administration")}
            >
              <Users size={19} />
              Administration
            </button>
          )}
          {user.role === "admin" && (
            <button
              className={`nav-item ${page === "Infrastructure" ? "active" : ""}`}
              onClick={() => navigate("Infrastructure")}
            >
              <Server size={19} />
              Infrastructure
            </button>
          )}
          <button
            className={`nav-item ${page === "Settings" ? "active" : ""}`}
            onClick={() => navigate("Settings")}
          >
            <Settings size={19} />
            Settings
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="storage-card">
            <div>
              <HardDrive size={17} />
              <strong>Your storage</strong>
              <span>{Math.round(storagePercent)}%</span>
            </div>
            <div className="progress-track">
              <i style={{ width: `${Math.min(storagePercent, 100)}%` }} />
            </div>
            <p>
              {bytes(used)} <span>of 250 MB used</span>
            </p>
            <small>Includes versions and trash</small>
          </div>
          <button className="profile" onClick={() => navigate("Settings")}>
            <span className="avatar">{user.name.slice(0, 1)}</span>
            <span>
              <strong>{user.name}</strong>
              <small>Personal workspace</small>
            </span>
            <ChevronDown size={16} />
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              onClick={() => setMobile(true)}
            >
              <Menu size={20} />
            </button>
            <span>Workspace</span>
            <ChevronRight size={14} />
            <strong>{page}</strong>
          </div>
          <div className="header-right">
            <span className="dev-badge">
              <i /> {mockMode ? "Mock review environment" : "Private workspace"}
            </span>
            <div className="notification-container">
              <button
                className="icon-button"
                aria-label="Open notifications"
                onClick={() => navigate("Notifications")}
              >
                <Bell size={19} />
                {notices.some((n) => !n.readAt) && (
                  <span className="notification-dot" />
                )}
              </button>
            </div>
            <span className="avatar small">{user.name.slice(0, 1)}</span>
          </div>
        </header>
        <main className="content">
          <input
            ref={(element) => {
              input.current = element;
              if (element) element.oncancel = () => { versionTarget.current = null; };
            }}
            type="file"
            className="sr-only"
            aria-label="Choose document to upload"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload(file);
            }}
          />
          <div className="page-heading">
            <div>
              <div className="eyebrow">YOUR PERSONAL CLOUD</div>
              <h1>
                {page === "Dashboard"
                  ? `Welcome back, ${user.name.split(" ")[0]}.`
                  : page}
              </h1>
              <p>
                {page === "Dashboard"
                  ? "Everything you need. Right where you left it."
                  : page === "My files"
                    ? "A place for every document, and every idea."
                    : page === "Trash"
                      ? "Restore files you want to keep."
                      : page === "Shared links"
                        ? "Manage the access you’ve given to your documents."
                        : page === "Activity"
                          ? "A clear record of what happened in your workspace."
                          : page === "Analytics"
                            ? "Understand your files, storage, and workspace activity."
                            : page === "Infrastructure"
                              ? "Architecture plans and verified local service status."
                              : page === "Administration"
                                ? "Manage users, storage, access, and recovery."
                                : page === "Shared with me"
                                  ? "Documents others have shared with your account."
                                  : page === "Notifications"
                                    ? "Updates about your documents and workspace."
                                    : "Your account and workspace preferences."}
              </p>
            </div>
            {["Dashboard", "My files"].includes(page) && (
              <div className="heading-actions">
                <button
                  className="secondary"
                  onClick={() => openModal({ kind: "folder" })}
                >
                  <FolderPlus size={17} /> New folder
                </button>
                <button
                  className="primary"
                  onClick={() => {
                    versionTarget.current = null;
                    input.current?.click();
                  }}
                  disabled={progress !== null}
                >
                  <Plus size={18} /> Upload file
                </button>
              </div>
            )}
          </div>
          {error && (
            <div className="error" role="alert">
              {error}
              <button aria-label="Dismiss error" onClick={() => setError("")}>
                <X size={16} />
              </button>
            </div>
          )}
          {progress !== null && (
            <div className="upload-progress" role="status">
              <UploadCloud size={20} />
              <span>Uploading and verifying your document…</span>
              <strong>{progress}%</strong>
              <progress max="100" value={progress} />
            </div>
          )}
          {page === "Dashboard" && (
            <>
              <section className="welcome-banner">
                <div>
                  <span className="banner-pill">
                    <ShieldCheck size={13} /> MADE FOR YOUR PEACE OF MIND
                  </span>
                  <h2>Keep your work together.</h2>
                  <p>
                    Your documents, neatly organized and always within reach.
                  </p>
                  <button onClick={() => navigate("My files")}>
                    Explore your files <ArrowRight size={16} />
                  </button>
                </div>
                <div className="banner-art" aria-hidden="true">
                  <div className="orbit orbit-one" />
                  <div className="orbit orbit-two" />
                  <div className="floating-doc doc-back">
                    <FileText size={45} />
                  </div>
                  <div className="floating-doc doc-front">
                    <Cloud size={40} />
                    <span />
                    <span />
                    <ShieldCheck size={23} />
                  </div>
                  <span className="art-spark spark-one">+</span>
                  <span className="art-spark spark-two">+</span>
                </div>
              </section>
              <section className="stats" aria-label="Workspace statistics">
                {[
                  {
                    label: "Total files",
                    value: String(active.length),
                    caption: "In your workspace",
                    icon: FileText,
                    color: "green",
                  },
                  {
                    label: "Storage used",
                    value: bytes(used),
                    caption: "250 MB local quota",
                    icon: HardDrive,
                    color: "blue",
                  },
                  {
                    label: "Active share links",
                    value: String(liveShares.length),
                    caption: "Temporary access",
                    icon: Link2,
                    color: "purple",
                  },
                  {
                    label: "Uploads today",
                    value: String(todayUploads),
                    caption: "Files and new versions",
                    icon: UploadCloud,
                    color: "orange",
                  },
                ].map((s) => (
                  <div className="stat-card" key={s.label}>
                    <div>
                      <span>{s.label}</span>
                      <span className={`stat-icon ${s.color}`}>
                        <s.icon size={19} />
                      </span>
                    </div>
                    <strong>{s.value}</strong>
                    <small>{s.caption}</small>
                  </div>
                ))}
              </section>
              <div className="dashboard-columns">
                <section className="panel recent-files">
                  <div className="panel-title">
                    <div>
                      <h2>Recent files</h2>
                      <p>Your latest work, all in one place.</p>
                    </div>
                    <button
                      className="text-button"
                      onClick={() => navigate("My files")}
                    >
                      View all <ArrowRight size={15} />
                    </button>
                  </div>
                  {fileTable(visible.slice(0, 5))}
                </section>
                <section className="panel activity-panel">
                  <div className="panel-title">
                    <h2>Recent activity</h2>
                    <Clock3 size={18} />
                  </div>
                  <div className="timeline">
                    {activity.slice(0, 5).map((a) => (
                      <div className="timeline-item" key={a.id}>
                        <span className="timeline-icon">
                          {a.action.includes("Upload") ? (
                            <UploadCloud size={16} />
                          ) : a.action.includes("share") ? (
                            <Link2 size={16} />
                          ) : (
                            <Check size={16} />
                          )}
                        </span>
                        <div>
                          <strong>{a.action}</strong>
                          <p>{a.fileName || "Your workspace"}</p>
                          <small>
                            {new Date(a.createdAt).toLocaleTimeString(
                              undefined,
                              { hour: "numeric", minute: "2-digit" },
                            )}
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                  <button
                    className="activity-footer"
                    onClick={() => navigate("Activity")}
                  >
                    See all activity <ArrowRight size={15} />
                  </button>
                </section>
              </div>
              <div className="bottom-note">
                <ShieldCheck size={16} />
                <span>
                  {mockMode
                    ? "Your files stay in this local workspace."
                    : "Private document access is authorized by the CloudVault API."}
                </span>
              </div>
            </>
          )}
          {(page === "My files" || page === "Trash") && (
            <section className="panel">
              <div className="file-toolbar">
                <div className="search">
                  <Search size={17} />
                  <input
                    aria-label="Search files"
                    placeholder="Search your files…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <div className="filters">
                  <select
                    aria-label="File type filter"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="all">All types</option>
                    <option value="pdf">PDF documents</option>
                    <option value="image">Images</option>
                    <option value="other">Other files</option>
                  </select>
                  <select
                    aria-label="Sort files"
                    value={sort}
                    onChange={(e) => setSort(e.target.value)}
                  >
                    <option value="updated">Recently modified</option>
                    <option value="name">Name A–Z</option>
                    <option value="size">Largest first</option>
                  </select>
                </div>
              </div>
              {page === "My files" && !query && (
                <>
                  <div className="folder-path">
                    <button onClick={() => setFolder(null)}>My files</button>
                    {currentFolder && (
                      <>
                        <ChevronRight size={14} />
                        <button
                          onClick={() => setFolder(currentFolder.parentId)}
                        >
                          Parent folder
                        </button>
                        <ChevronRight size={14} />
                        <strong>{currentFolder.name}</strong>
                      </>
                    )}
                  </div>
                  {childFolders.length > 0 && (
                    <div className="folder-grid">
                      {childFolders.map((d) => (
                        <div className="folder-tile" key={d.id}>
                          <button onClick={() => setFolder(d.id)}>
                            <Folder size={25} />
                            <span>
                              <strong>{d.name}</strong>
                              <small>
                                {
                                  active.filter((f) => f.folderId === d.id)
                                    .length
                                }{" "}
                                files
                              </small>
                            </span>
                            <ChevronRight size={16} />
                          </button>
                          <div className="folder-actions">
                            <button
                              className="text-button"
                              onClick={() =>
                                openModal({ kind: "folder-rename", folder: d })
                              }
                            >
                              Rename
                            </button>
                            <button
                              className="text-button"
                              onClick={() =>
                                openModal({ kind: "folder-delete", folder: d })
                              }
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
              {fileTable(visible)}
              <div className="table-footer">
                {visible.length} {visible.length === 1 ? "file" : "files"}
                {page === "Trash" ? " in trash" : " in this view"}
                <span>Maximum upload: 25 MB</span>
              </div>
            </section>
          )}
          {page === "Shared links" && (
            <section className="panel">
              <div className="panel-title">
                <h2>Links you’ve created</h2>
                <span className="count-pill">{liveShares.length} active</span>
              </div>
              {shares.length ? (
                <div className="share-list">
                  {shares.map((s) => (
                    <div key={s.id}>
                      <span className="stat-icon purple">
                        <Link2 size={20} />
                      </span>
                      <div>
                        <strong>{s.fileName}</strong>
                        <p>
                          {s.revokedAt
                            ? "Revoked"
                            : Date.parse(s.expiresAt) < Date.now()
                              ? "Expired"
                              : `Expires ${new Date(s.expiresAt).toLocaleString()}`}
                        </p>
                      </div>
                      {!s.revokedAt && Date.parse(s.expiresAt) > Date.now() && (
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() =>
                            perform(
                              () =>
                                api(`/api/v1/shares/${s.id}`, {
                                  method: "DELETE",
                                }),
                              "Share revoked.",
                            )
                          }
                        >
                          Revoke access
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty">
                  <Link2 size={32} />
                  <h3>Share something useful.</h3>
                  <p>Create a temporary link from a file’s action menu.</p>
                  <button
                    className="primary"
                    onClick={() => navigate("My files")}
                  >
                    Go to my files <ArrowRight size={16} />
                  </button>
                </div>
              )}
              <div className="info-footer">
                Links follow the current version. Anyone with an active link can
                access its document.
              </div>
            </section>
          )}
          {page === "Activity" && (
            <section className="panel">
              <div className="panel-title">
                <h2>Workspace history</h2>
                <span className="count-pill">Latest 100 events</span>
              </div>
              <div className="event-list">
                {activity.map((a) => (
                  <div key={a.id}>
                    <span className="timeline-icon">
                      <Check size={16} />
                    </span>
                    <span>
                      <strong>{a.action}</strong>
                      <p>{a.fileName || "Your workspace"}</p>
                    </span>
                    <time>{new Date(a.createdAt).toLocaleString()}</time>
                  </div>
                ))}
              </div>
              <div className="info-footer">
                Preview and download events record access requests, not
                completed transfers.
              </div>
            </section>
          )}
          {page === "Analytics" && (
            <>
              <section className="stats">
                {[
                  { label: "Active documents", value: String(active.length) },
                  { label: "Stored data", value: bytes(used) },
                  {
                    label: "Saved versions",
                    value: String(
                      files.reduce((n, f) => n + f.versions.length, 0),
                    ),
                  },
                  {
                    label: "Trashed files",
                    value: String(files.length - active.length),
                  },
                ].map((s) => (
                  <div className="stat-card" key={s.label}>
                    <span>{s.label}</span>
                    <strong>{s.value}</strong>
                    <small>From your saved workspace data</small>
                  </div>
                ))}
              </section>
              <div className="two-columns">
                <section className="panel">
                  <div className="panel-title">
                    <h2>Files by type</h2>
                    <BarChart3 size={19} />
                  </div>
                  <div className="chart">
                    {["PDF", "Images", "Other"].map((label, i) => {
                      const count = active.filter((f) =>
                        i === 0
                          ? f.type === "application/pdf"
                          : i === 1
                            ? f.type.startsWith("image/")
                            : f.type !== "application/pdf" &&
                              !f.type.startsWith("image/"),
                      ).length;
                      return (
                        <div className="chart-row" key={label}>
                          <div>
                            <strong>{label}</strong>
                            <span>{count} files</span>
                          </div>
                          <div className="chart-track">
                            <i
                              style={{
                                width: `${active.length ? (count / active.length) * 100 : 0}%`,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                    <p>
                      Counts reflect active files. Stored data includes
                      historical versions and trash.
                    </p>
                  </div>
                </section>
                <section className="panel">
                  <div className="panel-title">
                    <h2>Storage capacity</h2>
                    <HardDrive size={19} />
                  </div>
                  <div className="capacity">
                    <div
                      className="storage-ring"
                      style={{
                        background: `conic-gradient(#22785d ${storagePercent * 3.6}deg, #edf2ef 0)`,
                      }}
                    >
                      <span>
                        <strong>{storagePercent.toFixed(1)}%</strong>
                        <small>used</small>
                      </span>
                    </div>
                    <div>
                      <h3>{bytes(used)} of 250 MB</h3>
                      <p>
                        This local limit keeps the development workspace
                        manageable.
                      </p>
                    </div>
                  </div>
                </section>
              </div>
              <ActivityChart request={api} />
            </>
          )}
          {page === "Infrastructure" && user.role === "admin" && (
            <InfrastructurePanel request={api} />
          )}
          {page === "Administration" && user.role === "admin" && (
            <AdminPanel
              request={api}
              currentUserId={user.id}
              onChanged={async () => {
                await load();
              }}
            />
          )}
          {page === "Shared with me" && <SharedWithMe request={api} />}
          {page === "Notifications" && (
            <NotificationPanel
              notices={notices}
              request={api}
              onChanged={async () => {
                await load();
              }}
              onOpenFile={(id) => {
                const own = files.find((f) => f.id === id);
                navigate(own ? "My files" : "Shared with me");
                if (own) setQuery(own.name);
              }}
            />
          )}
          {page === "Settings" && (
            <SettingsPanel
              user={user}
              request={api}
              onSaved={async () => {
                await load();
              }}
              onLogout={logout}
            />
          )}
          <footer className="page-footer">
            <span>
              CloudVault <span className="footer-divider">/</span> Your
              documents, together.
            </span>
            <span>
              {mockMode ? "Mock review environment" : "Private workspace"} · v0.2
            </span>
          </footer>
        </main>
      </div>
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={19} />
          {toast}
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {modal && (
        <Dialog
          title={
            modal.kind === "people"
              ? "Share with a user"
              : modal.kind === "purge"
                ? "Permanently delete file?"
                : modal.kind === "folder-delete"
                  ? "Delete empty folder?"
                  : modal.kind === "folder-rename"
                    ? "Rename folder"
                    : modal.kind === "folder"
                      ? "Create a folder"
                      : modal.kind === "rename"
                        ? "Rename file"
                        : modal.kind === "move"
                          ? "Move file"
                          : modal.kind === "share"
                            ? "Share a document"
                            : "Version history"
          }
          onClose={() => {
            if (!busy) setModal(null);
          }}
        >
          {modal.file && (
            <div className="modal-file">
              <FileGlyph file={modal.file} />
              <span>{modal.file.name}</span>
            </div>
          )}
          {modal.kind === "people" ? (
            <SharingPanel fileId={modal.file!.id} request={api} />
          ) : modal.kind === "versions" ? (
            <div className="version-list">
              {[...modal.file!.versions].reverse().map((v, i) => (
                <div key={v.id}>
                  <span className="timeline-icon">
                    <History size={17} />
                  </span>
                  <span>
                    <strong>Version {modal.file!.versions.length - i}</strong>
                    <small>
                      {date(v.createdAt)} · {bytes(v.bytes)}
                    </small>
                  </span>
                  {v.id === modal.file!.currentVersionId ? (
                    <span className="count-pill">Current</span>
                  ) : (
                    !modal.file!.deletedAt && (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={async () => {
                          const ok = await perform(
                            () =>
                              api(
                                `/api/v1/files/${modal.file!.id}/versions/${v.id}/restore`,
                                { method: "POST", body: "{}" },
                              ),
                            "Version restored as a new version.",
                          );
                          if (ok) setModal(null);
                        }}
                      >
                        Restore
                      </button>
                    )
                  )}
                </div>
              ))}
              <p>
                Restore creates a new current version and keeps the existing
                history.
              </p>
            </div>
          ) : (
            <form onSubmit={submitModal}>
              {modal.kind === "purge" || modal.kind === "folder-delete" ? (
                <p className="form-note">
                  {modal.kind === "purge"
                    ? "This permanently removes the document and all saved versions. This action cannot be undone."
                    : "Only empty folders can be deleted. Files in trash still count as folder contents."}
                </p>
              ) : modal.kind === "share" ? (
                <>
                  <label htmlFor="hours">Link expires in</label>
                  <select
                    id="hours"
                    value={hours}
                    onChange={(e) => setHours(Number(e.target.value))}
                  >
                    <option value={1}>1 hour</option>
                    <option value={24}>24 hours</option>
                    <option value={168}>7 days</option>
                  </select>
                  <p className="form-note">
                    Anyone with the link can download the current document. You
                    can revoke it from Shared links.
                  </p>
                  {shareUrl && (
                    <div className="share-result">
                      <label htmlFor="share-url">Your share link</label>
                      <input id="share-url" readOnly value={shareUrl} />
                      <button
                        type="button"
                        className="secondary"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(shareUrl);
                            setToast("Link copied.");
                          } catch {
                            setError("Select the link and copy it manually.");
                          }
                        }}
                      >
                        <Copy size={16} /> Copy link
                      </button>
                    </div>
                  )}
                </>
              ) : modal.kind === "move" ? (
                <>
                  <label htmlFor="destination">Destination folder</label>
                  <select
                    id="destination"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  >
                    <option value="">My files</option>
                    {folders.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <>
                  <label htmlFor="name">
                    {modal.kind === "folder" || modal.kind === "folder-rename"
                      ? "Folder name"
                      : "File name"}
                  </label>
                  <input
                    id="name"
                    autoFocus
                    required
                    maxLength={180}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder={
                      modal.kind === "folder" ? "e.g. Project documents" : ""
                    }
                  />
                </>
              )}
              {error && (
                <div className="error" role="alert">
                  {error}
                </div>
              )}
              <div className="dialog-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => setModal(null)}
                >
                  {shareUrl ? "Done" : "Cancel"}
                </button>
                {!shareUrl && (
                  <button className="primary" disabled={busy}>
                    {busy
                      ? "Saving…"
                      : modal.kind === "share"
                        ? "Generate link"
                        : modal.kind === "purge"
                          ? "Delete permanently"
                          : modal.kind === "folder-delete"
                            ? "Delete folder"
                            : modal.kind === "folder"
                              ? "Create folder"
                              : "Save changes"}
                  </button>
                )}
              </div>
            </form>
          )}
        </Dialog>
      )}
    </div>
  );
}
