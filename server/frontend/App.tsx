import { For, Show, createSignal, onSettled } from "solid-js";
import { Dialog } from "./Dialog";

type User = { id: string; email: string | null; displayName: string; status: "active" | "disabled"; plan: { id: string; maxDevices?: number }; deviceCount: number; };
type Page = "dashboard" | "account";
type Device = { id: string; createdAt: number; lastSeenAt: number };

let refreshInFlight: Promise<boolean> | undefined;
const refreshSession = () => {
  if (!refreshInFlight) {
    refreshInFlight = fetch("/v1/auth/refresh", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client: "web" }),
    })
      .then((response) => response.ok)
      .catch(() => false)
      .finally(() => { refreshInFlight = undefined; });
  }
  return refreshInFlight;
};

const noRefreshPaths = new Set([
  "/v1/auth/login",
  "/v1/auth/refresh",
  "/v1/auth/logout",
  "/v1/auth/token",
]);

const api = async (path: string, init: RequestInit = {}, retry = true): Promise<Record<string, unknown>> => {
  const response = await fetch(path, { ...init, credentials: "include", headers: { "Content-Type": "application/json", ...(init.headers ?? {}) } });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.status === 401 && retry && !noRefreshPaths.has(path) && await refreshSession()) {
    return api(path, init, false);
  }
  if (!response.ok) throw new Error(typeof json.error === "string" ? json.error : `Request failed: ${response.status}`);
  return json;
};

const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    textarea.remove();
  }
};

function Login(props: { onLogin: (user: User) => void }) {
  const [email, setEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const authorize = new URLSearchParams(location.search).get("authorize") === "1";
  const submit = async (event: SubmitEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const result = await api("/v1/auth/login", { method: "POST", body: JSON.stringify({ email: email(), password: password(), client: "web" }) });
      props.onLogin(result.user as User);
      if (authorize) {
        const params = new URLSearchParams(location.search);
        const approved = await api("/v1/auth/authorize/approve", { method: "POST", body: JSON.stringify({ clientId: params.get("client_id"), redirectUri: params.get("redirect_uri"), codeChallenge: params.get("code_challenge"), state: params.get("state") }) });
        location.href = approved.redirect as string;
      }
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      setError(code === "rate_limited" ? "試行回数が多すぎます。しばらくしてからお試しください。" : "メールアドレスまたはパスワードが正しくありません");
    } finally { setBusy(false); }
  };
  return <main class="auth-shell"><form class="panel auth-card" onSubmit={submit}><div class="brand auth-brand"><span class="brand-mark">✦</span><span><strong>Mugen</strong><small>History &amp; Stars</small></span></div><span class="eyebrow">{authorize ? "EXTENSION LOGIN" : "WELCOME BACK"}</span><h1>ログイン</h1><p>管理者から発行されたアカウントでログインしてください。</p><div class="field-root"><label for="login-email">メールアドレス</label><input id="login-email" type="email" required value={email()} onInput={(event) => setEmail(event.currentTarget.value)} /></div><div class="field-root"><label for="login-password">パスワード</label><input id="login-password" type="password" required value={password()} onInput={(event) => setPassword(event.currentTarget.value)} /></div><Show when={error()}><div class="error-message">{error()}</div></Show><button class="primary-button auth-submit" disabled={busy()}>{busy() ? "ログイン中…" : "ログイン"}</button></form></main>;
}

function Sidebar(props: { page: Page; user: User; onLogout: () => void; onNavigate: (page: Page) => void }) {
  return <aside class="sidebar"><a class="brand" href="#dashboard" onClick={() => props.onNavigate("dashboard")}><span class="brand-mark">✦</span><span><strong>Mugen</strong><small>History &amp; Stars</small></span></a><nav><a class={{ "nav-item": true, active: props.page === "dashboard" }} href="#dashboard" onClick={() => props.onNavigate("dashboard")}><span>⌂</span>ダッシュボード</a><a class={{ "nav-item": true, active: props.page === "account" }} href="#account" onClick={() => props.onNavigate("account")}><span>◉</span>アカウント管理</a></nav><div class="sidebar-footer"><a href="/health" target="_blank">API ステータス ↗</a><a href="/admin-sasisuseso.html">管理コンソール ↗</a><button class="sidebar-logout" onClick={props.onLogout}>ログアウト</button></div></aside>;
}

function Header(props: { page: Page; user: User }) { return <header class="topbar"><div><span class="breadcrumb">Workspace / </span><strong>{props.page === "dashboard" ? "Dashboard" : "Account"}</strong></div><div class="user-chip"><span class="avatar">{props.user.displayName.slice(0, 2)}</span><span>{props.user.displayName}</span></div></header>; }
function MetricCard(props: { label: string; value: string; note: string; tone?: string }) { return <article class={`metric-card ${props.tone ?? ""}`}><span class="metric-label">{props.label}</span><strong>{props.value}</strong><small>{props.note}</small></article>; }

function Dashboard(props: { user: User }) {
  const [health, setHealth] = createSignal("確認中");
  const [overview, setOverview] = createSignal<{ bookmarkCount: number; historyCount: number }>();
  onSettled(() => { void fetch("/health").then((response) => setHealth(response.ok ? "オンライン" : "オフライン"), () => setHealth("オフライン")); void api("/v1/account/overview").then((result) => setOverview(result as { bookmarkCount: number; historyCount: number })).catch(() => undefined); });
  return <><div class="page-heading"><div><span class="eyebrow">OVERVIEW</span><h1>おかえりなさい、{props.user.displayName}。</h1><p>同期サービスの状態とアカウント利用状況を確認できます。</p></div><div class="copy-server-url"><button class="primary-button" onClick={() => void copyText(location.origin)}>サーバーURLをコピー</button></div></div><section class="metrics-grid"><MetricCard label="プラン" value={props.user.plan.id} note="現在のプラン" tone="mint" /><MetricCard label="デバイス" value={`${props.user.deviceCount} / ${props.user.plan.maxDevices ?? "∞"}`} note="登録済みデバイス" /><MetricCard label="ブックマーク" value={String(overview()?.bookmarkCount ?? "—")} note="アカウントの保存数" /><MetricCard label="履歴" value={String(overview()?.historyCount ?? "—")} note="アカウントの保存数" /></section><section class="content-grid"><article class="panel sync-panel"><div class="panel-heading"><div><span class="eyebrow">SERVICE</span><h2>同期サービス</h2></div><span class={`status-pill ${health() === "オンライン" ? "online" : "checking"}`}>{health()}</span></div><p>ブラウザ拡張機能から送信された履歴とブックマークを、アカウント単位で同期します。</p><div class="endpoint"><span>{location.origin}</span><button class="icon-button" aria-label="サーバーURLをコピー" onClick={() => void copyText(location.origin)}>⧉</button></div><div class="last-sync"><span class="status-dot" /> 認証済みアカウントで接続中</div></article><article class="panel activity-panel"><div class="panel-heading"><div><span class="eyebrow">ACCOUNT</span><h2>アカウント概要</h2></div></div><div class="activity-row"><span class="activity-icon">✓</span><div><strong>{props.user.email}</strong><small>ログイン中のアカウント</small></div></div><div class="activity-row"><span class="activity-icon">◇</span><div><strong>{props.user.plan.id} プラン</strong><small>デバイス上限を管理者に確認できます</small></div></div><a class="text-link" href="#account">アカウント設定を確認 →</a></article></section></>;
}

type ConfirmTarget = { kind: "remove"; device: Device } | { kind: "removeAll" };

function Account(props: { user: User; onUpdate: (user: User) => void }) {
  const [name, setName] = createSignal(props.user.displayName);
  const [email, setEmail] = createSignal(props.user.email ?? "");
  const [error, setError] = createSignal("");
  const [notice, setNotice] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [devices, setDevices] = createSignal<Device[]>([]);
  const [devicesLoading, setDevicesLoading] = createSignal(true);
  const [devicesError, setDevicesError] = createSignal("");
  const [devicesNotice, setDevicesNotice] = createSignal("");
  const [confirmTarget, setConfirmTarget] = createSignal<ConfirmTarget | null>(null);

  const loadDevices = async () => {
    setDevicesLoading(true);
    try {
      const result = await api("/v1/account/devices");
      const list = (result.devices ?? []) as Device[];
      setDevices(list);
      const deviceCount = typeof result.deviceCount === "number" ? result.deviceCount : list.length;
      props.onUpdate({ ...props.user, deviceCount });
    } catch (failure) {
      setDevicesError(failure instanceof Error ? failure.message : "デバイス情報の読み込みに失敗しました");
    } finally {
      setDevicesLoading(false);
    }
  };
  onSettled(() => { void loadDevices(); });

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api("/v1/account", { method: "PATCH", body: JSON.stringify({ displayName: name(), email: email() }) });
      props.onUpdate(result.user as User);
      setNotice("保存しました");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存に失敗しました");
    } finally {
      setBusy(false);
    }
  };

  const confirmRemoveDevices = async () => {
    const target = confirmTarget();
    if (!target) return;
    setConfirmTarget(null);
    setDevicesError(""); setDevicesNotice("");
    try {
      const result = target.kind === "removeAll"
        ? await api("/v1/account/devices", { method: "DELETE" })
        : await api(`/v1/account/devices/${encodeURIComponent(target.device.id)}`, { method: "DELETE" });
      const deviceCount = typeof result.deviceCount === "number" ? result.deviceCount : 0;
      props.onUpdate({ ...props.user, deviceCount });
      setDevicesNotice(target.kind === "removeAll" ? "全デバイスをログアウトしました" : "デバイスを削除しました");
      await loadDevices();
    } catch (failure) {
      setDevicesError(failure instanceof Error ? failure.message : "デバイスの削除に失敗しました");
    }
  };

  const dialogTitle = () => confirmTarget()?.kind === "removeAll" ? "全デバイスをログアウト" : "デバイスを削除";
  const dialogDescription = () => {
    const target = confirmTarget();
    if (!target) return "";
    if (target.kind === "removeAll") return "登録されているすべての同期デバイスを削除し、拡張機能のログインを無効にします。";
    return "このデバイスを同期対象から削除します。次回このデバイスで同期すると再登録されます。";
  };

  return <><div class="page-heading"><div><span class="eyebrow">ACCOUNT</span><h1>アカウント管理</h1><p>プロフィール情報を更新できます。</p></div></div><form class="panel account-form" onSubmit={save}><div class="panel-heading"><div><span class="eyebrow">PROFILE</span><h2>プロフィール</h2></div></div><div class="field-root"><label for="account-display-name">表示名</label><input id="account-display-name" required value={name()} onInput={(event) => setName(event.currentTarget.value)} /></div><div class="field-root"><label for="account-email">メールアドレス</label><input id="account-email" type="email" required value={email()} onInput={(event) => setEmail(event.currentTarget.value)} /></div><div class="form-actions"><button class="primary-button" disabled={busy()}>{busy() ? "保存中…" : "変更を保存"}</button></div><Show when={error()}><div class="error-message">{error()}</div></Show><Show when={notice()}><p class="form-hint">{notice()}</p></Show></form><section class="content-grid account-grid"><article class="panel"><div class="panel-heading"><div><span class="eyebrow">SYNC SETTINGS</span><h2>同期設定</h2></div></div><div class="field-root"><label for="account-server-url">サーバーURL</label><input id="account-server-url" value={location.origin} readonly /></div><p class="form-hint">このURLを拡張機能のサーバーURLに設定してログインしてください。</p></article><article class="panel danger-panel"><div class="panel-heading"><div><span class="eyebrow">ACCOUNT STATUS</span><h2>アカウント状態</h2></div></div><p>状態: <strong>{props.user.status === "active" ? "有効" : "無効"}</strong></p><p>プラン変更やパスワード再設定は管理者に依頼してください。</p></article></section><article class="panel device-panel"><div class="panel-heading"><div><span class="eyebrow">DEVICES</span><h2>同期デバイス</h2></div><button class="secondary-button" disabled={devices().length === 0} onClick={() => setConfirmTarget({ kind: "removeAll" })}>全デバイスをログアウト</button></div><p>登録済みデバイス: <strong>{props.user.deviceCount} / {props.user.plan.maxDevices ?? "∞"}</strong></p><Show when={devicesError()}><div class="error-message">{devicesError()}</div></Show><Show when={devicesNotice()}><p class="form-hint">{devicesNotice()}</p></Show><Show when={!devicesLoading()} fallback={<p class="form-hint">読み込み中…</p>}><Show when={devices().length > 0} fallback={<p class="form-hint">登録されているデバイスはありません。</p>}><div class="device-list"><For each={devices()}>{(device) => <div class="device-row"><div><code title={device.id}>{device.id.slice(0, 18)}…</code><small>最終利用: {new Date(device.lastSeenAt).toLocaleString("ja-JP")}</small></div><button class="secondary-button" onClick={() => setConfirmTarget({ kind: "remove", device })}>削除</button></div>}</For></div></Show></Show></article><Dialog open={confirmTarget() !== null} onClose={() => setConfirmTarget(null)} title={dialogTitle()} description={dialogDescription()}><div class="dialog-actions"><button type="button" class="secondary-button" onClick={() => setConfirmTarget(null)}>キャンセル</button><button type="button" class="danger-button" onClick={() => void confirmRemoveDevices()}>{confirmTarget()?.kind === "removeAll" ? "全デバイスをログアウト" : "削除"}</button></div></Dialog><AccessTokens /></>;
}

type PersonalAccessToken = { id: string; name: string; tokenPrefix: string; createdAt: number; lastUsedAt: number | null };

function AccessTokens() {
  const [tokens, setTokens] = createSignal<PersonalAccessToken[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [name, setName] = createSignal("");
  const [created, setCreated] = createSignal("");
  const [error, setError] = createSignal("");
  const [notice, setNotice] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [revokeTarget, setRevokeTarget] = createSignal<PersonalAccessToken | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const result = await api("/v1/account/tokens");
      setTokens((result.tokens ?? []) as PersonalAccessToken[]);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "トークンの読み込みに失敗しました");
    } finally {
      setLoading(false);
    }
  };
  onSettled(() => { void load(); });

  const create = async (event: SubmitEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setNotice(""); setCreated("");
    try {
      const result = await api("/v1/account/tokens", { method: "POST", body: JSON.stringify({ name: name() }) });
      setCreated(result.token as string);
      setName("");
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "トークンの発行に失敗しました");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    const target = revokeTarget();
    if (!target) return;
    setRevokeTarget(null);
    setError(""); setNotice("");
    try {
      await api(`/v1/account/tokens/${encodeURIComponent(target.id)}`, { method: "DELETE" });
      setNotice("トークンを無効化しました");
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "トークンの無効化に失敗しました");
    }
  };

  return <article class="panel">
    <div class="panel-heading"><div><span class="eyebrow">MCP ACCESS</span><h2>MCP アクセストークン</h2></div></div>
    <p class="form-hint">MCP クライアントから <code>{location.origin}/mcp</code> に <code>Authorization: Bearer &lt;token&gt;</code> で接続します。トークンは発行時に一度だけ表示されます。</p>
    <Show when={created()}><div class="panel"><p><strong>新しいトークン（再表示できません）</strong></p><div class="endpoint"><code>{created()}</code><button class="icon-button" aria-label="トークンをコピー" onClick={() => void copyText(created())}>⧉</button></div></div></Show>
    <form onSubmit={create}><div class="field-root"><label for="token-name">ラベル</label><input id="token-name" maxlength={100} placeholder="MCP" value={name()} onInput={(event) => setName(event.currentTarget.value)} /></div><div class="form-actions"><button class="primary-button" disabled={busy()}>{busy() ? "発行中…" : "トークンを発行"}</button></div></form>
    <Show when={error()}><div class="error-message">{error()}</div></Show>
    <Show when={notice()}><p class="form-hint">{notice()}</p></Show>
    <Show when={!loading()} fallback={<p class="form-hint">読み込み中…</p>}>
      <Show when={tokens().length > 0} fallback={<p class="form-hint">発行されたトークンはありません。</p>}>
        <div class="device-list"><For each={tokens()}>{(token) => <div class="device-row"><div><strong>{token.name}</strong> <code>{token.tokenPrefix}…</code><small>発行: {new Date(token.createdAt).toLocaleString("ja-JP")} / 最終利用: {token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString("ja-JP") : "未使用"}</small></div><button class="secondary-button" onClick={() => setRevokeTarget(token)}>無効化</button></div>}</For></div>
      </Show>
    </Show>
    <Dialog open={revokeTarget() !== null} onClose={() => setRevokeTarget(null)} title="トークンを無効化" description={`「${revokeTarget()?.name ?? ""}」を無効化します。このトークンを使う MCP クライアントは接続できなくなります。`}><div class="dialog-actions"><button type="button" class="secondary-button" onClick={() => setRevokeTarget(null)}>キャンセル</button><button type="button" class="danger-button" onClick={() => void revoke()}>無効化</button></div></Dialog>
  </article>;
}

export function App() {
  const [user, setUser] = createSignal<User>();
  const [loading, setLoading] = createSignal(true);
  const [page, setPage] = createSignal<Page>(location.hash === "#account" ? "account" : "dashboard");
  onSettled(() => { const update = () => setPage(location.hash === "#account" ? "account" : "dashboard"); addEventListener("hashchange", update); void api("/v1/auth/me").then((result) => setUser(result.user as User)).catch(() => undefined).finally(() => setLoading(false)); return () => removeEventListener("hashchange", update); });
  const logout = async () => { await api("/v1/auth/logout", { method: "POST" }).catch(() => undefined); setUser(undefined); };
  return <Show when={!loading()} fallback={<main class="auth-shell"><p>読み込み中…</p></main>}>{user() ? <div class="app-shell"><Sidebar page={page()} user={user()!} onLogout={logout} onNavigate={setPage} /><div class="main-shell"><Header page={page()} user={user()!} /><main class="content-shell"><Show when={page() === "dashboard"} fallback={<Account user={user()!} onUpdate={setUser} />}><Dashboard user={user()!} /></Show></main></div></div> : <Login onLogin={setUser} />}</Show>;
}
