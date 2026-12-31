import { For, Show, createSignal, createUniqueId, onSettled } from "solid-js";
import { Dialog } from "./Dialog";

type AdminUser = { id: string; email: string | null; displayName: string; planId: string; status: "active" | "disabled"; deviceCount: number; registeredAt: number; lastLoginAt: number | null };
type Page = "overview" | "users" | "plans";

const api = async (path: string, init: RequestInit = {}) => {
  const response = await fetch(path, { ...init, credentials: "include", headers: { "Content-Type": "application/json", ...(init.headers ?? {}) } });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof json.error === "string" ? json.error : `Request failed: ${response.status}`);
  return json;
};

const plans = [{ label: "Free", value: "free" }, { label: "Pro", value: "pro" }];

function AdminLogin(props: { onLogin: () => void }) {
  const [password, setPassword] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const submit = async (event: SubmitEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try { await api("/v1/admin/login", { method: "POST", body: JSON.stringify({ password: password() }) }); props.onLogin(); }
    catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      setError(code === "rate_limited" ? "試行回数が多すぎます。しばらくしてからお試しください。" : "管理者パスワードが正しくありません");
    }
    finally { setBusy(false); }
  };
  return <main class="auth-shell"><form class="panel auth-card" onSubmit={submit}><div class="brand auth-brand"><span class="brand-mark admin-mark">✦</span><span><strong>Mugen</strong><small>Admin Console</small></span></div><span class="eyebrow">RESTRICTED AREA</span><h1>管理者ログイン</h1><p>管理者パスワードを入力してください。</p><div class="field-root"><label for="admin-password">パスワード</label><input id="admin-password" type="password" required value={password()} onInput={(event) => setPassword(event.currentTarget.value)} /></div><Show when={error()}><div class="error-message">{error()}</div></Show><button class="primary-button auth-submit" disabled={busy()}>{busy() ? "確認中…" : "ログイン"}</button></form></main>;
}

function Sidebar(props: { page: Page; navigate: (page: Page) => void; logout: () => void }) {
  const items: Array<{ id: Page; label: string; icon: string }> = [{ id: "overview", label: "Overview", icon: "▦" }, { id: "users", label: "Users", icon: "♙" }, { id: "plans", label: "Plans & limits", icon: "◇" }];
  return <aside class="sidebar admin-sidebar"><a class="brand" href="#overview" onClick={() => props.navigate("overview")}><span class="brand-mark admin-mark">✦</span><span><strong>Mugen</strong><small>Admin Console</small></span></a><div class="admin-label">CONTROL CENTER</div><nav><For each={items}>{(item) => <a class={{ "nav-item": true, active: props.page === item.id }} href={`#${item.id}`} onClick={() => props.navigate(item.id)}><span>{item.icon}</span>{item.label}</a>}</For></nav><div class="sidebar-footer"><a href="/">← User dashboard</a><button class="sidebar-logout" onClick={props.logout}>ログアウト</button></div></aside>;
}

function Overview() {
  const [data, setData] = createSignal<{ users: number; activeUsers: number; devices: number; activeSessions: number }>();
  onSettled(() => { void api("/v1/admin/overview").then((result) => setData(result as typeof data extends () => infer T ? T : never)); });
  const bars = [42, 58, 47, 71, 64, 88, 77, 94, 72, 82, 91, 84];
  return <><div class="page-heading"><div><span class="eyebrow">ADMIN / OVERVIEW</span><h1>サービス概況</h1><p>同期サービス全体の利用状況を確認します。</p></div><span class="status-pill online">システム正常</span></div><section class="metrics-grid"><Metric label="登録ユーザー" value={String(data()?.users ?? "—")} note={`${data()?.activeUsers ?? "—"} active`} tone="mint" /><Metric label="アクティブデバイス" value={String(data()?.devices ?? "—")} note="全ユーザー合計" /><Metric label="有効セッション" value={String(data()?.activeSessions ?? "—")} note="access token" /><Metric label="API" value="正常" note="/health" /></section><section class="content-grid"><article class="panel chart-panel"><div class="panel-heading"><div><span class="eyebrow">TRAFFIC</span><h2>同期トラフィック</h2></div><span class="range-chip">API接続済み</span></div><div class="fake-chart"><div class="chart-bars"><For each={bars}>{(height) => <span style={{ height: `${height}%` }} />}</For></div><div class="chart-axis"><span>recent</span><span>active</span><span>users</span><span>now</span></div></div></article><article class="panel"><div class="panel-heading"><div><span class="eyebrow">HEALTH</span><h2>サービス状態</h2></div></div><div class="health-item"><span class="status-dot" /><div><strong>Sync API</strong><small>Worker endpoint</small></div><b>正常</b></div><div class="health-item"><span class="status-dot" /><div><strong>Database</strong><small>D1 · primary</small></div><b>正常</b></div></article></section></>;
}

function Metric(props: { label: string; value: string; note: string; tone?: string }) { return <article class={`metric-card ${props.tone ?? ""}`}><span class="metric-label">{props.label}</span><strong>{props.value}</strong><small>{props.note}</small></article>; }

function PlanSelect(props: { value: string; onChange: (value: string) => void }) {
  const id = createUniqueId();
  return <div class="select-root"><label for={id}>プラン</label><select id={id} class="select-trigger" value={props.value} onChange={(event) => props.onChange(event.currentTarget.value)}><For each={plans}>{(item) => <option value={item.value}>{item.label}</option>}</For></select></div>;
}

function Users() {
  const [users, setUsers] = createSignal<AdminUser[]>([]);
  const [total, setTotal] = createSignal(0);
  const [page, setPage] = createSignal(1);
  const [totalPages, setTotalPages] = createSignal(1);
  const [query, setQuery] = createSignal("");
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal("");
  const [notice, setNotice] = createSignal("");
  const [showCreate, setShowCreate] = createSignal(false);
  const [createPlan, setCreatePlan] = createSignal("free");
  const [createError, setCreateError] = createSignal("");
  const [createBusy, setCreateBusy] = createSignal(false);
  const [toggleTarget, setToggleTarget] = createSignal<AdminUser | null>(null);
  const [resetTarget, setResetTarget] = createSignal<AdminUser | null>(null);
  const [resetPassword, setResetPassword] = createSignal("");
  const [resetError, setResetError] = createSignal("");
  const [resetBusy, setResetBusy] = createSignal(false);
  let createForm: HTMLFormElement | undefined;
  let loadRequest = 0;
  let searchTimer: number | undefined;

  const load = async (targetPage: number) => {
    const request = ++loadRequest;
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(targetPage), pageSize: "50" });
      const trimmed = query().trim();
      if (trimmed) params.set("query", trimmed);
      const result = await api(`/v1/admin/users?${params.toString()}`);
      if (request !== loadRequest) return;
      setUsers(result.users as AdminUser[]);
      setTotal(Number(result.total ?? 0));
      setPage(Number(result.page ?? targetPage));
      setTotalPages(Number(result.totalPages ?? 1));
    } catch (failure) {
      if (request === loadRequest) setError(failure instanceof Error ? failure.message : "読み込みに失敗しました");
    } finally {
      if (request === loadRequest) setLoading(false);
    }
  };

  onSettled(() => {
    void load(1);
    return () => window.clearTimeout(searchTimer);
  });

  const onSearchInput = (value: string) => {
    setQuery(value);
    setError(""); setNotice("");
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => { void load(1); }, 250);
  };

  const goToPage = (targetPage: number) => {
    setError(""); setNotice("");
    void load(targetPage);
  };

  const openCreate = () => {
    setCreatePlan("free");
    setCreateError("");
    createForm?.reset();
    setShowCreate(true);
  };

  const createUser = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    setCreateBusy(true); setCreateError("");
    try {
      await api("/v1/admin/users", { method: "POST", body: JSON.stringify({ email: form.get("email"), displayName: form.get("displayName"), password: form.get("password"), planId: createPlan() }) });
      setShowCreate(false);
      setNotice("ユーザーを作成しました");
      await load(1);
    } catch (failure) {
      setCreateError(failure instanceof Error ? failure.message : "作成に失敗しました");
    } finally {
      setCreateBusy(false);
    }
  };

  const requestToggle = (user: AdminUser) => {
    setError(""); setNotice("");
    setToggleTarget(user);
  };

  const confirmToggle = async () => {
    const user = toggleTarget();
    if (!user) return;
    setToggleTarget(null);
    setError(""); setNotice("");
    const nextStatus = user.status === "active" ? "disabled" : "active";
    try {
      await api(`/v1/admin/users/${user.id}`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) });
      setNotice(nextStatus === "disabled" ? `${user.displayName} を無効化しました` : `${user.displayName} を有効化しました`);
      await load(page());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "更新に失敗しました");
    }
  };

  const changePlan = async (user: AdminUser, planId: string) => {
    if (planId === user.planId) return;
    setError(""); setNotice("");
    try {
      await api(`/v1/admin/users/${user.id}`, { method: "PATCH", body: JSON.stringify({ planId }) });
      setNotice(`${user.displayName} のプランを変更しました`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "プランの変更に失敗しました");
    } finally {
      await load(page());
    }
  };

  const openResetPassword = (user: AdminUser) => {
    setResetTarget(user);
    setResetPassword("");
    setResetError("");
  };

  const submitResetPassword = async (event: SubmitEvent) => {
    event.preventDefault();
    const user = resetTarget();
    if (!user) return;
    setResetBusy(true); setResetError("");
    try {
      await api(`/v1/admin/users/${user.id}/password-reset`, { method: "POST", body: JSON.stringify({ password: resetPassword() }) });
      setResetTarget(null);
      setResetPassword("");
      setNotice(`${user.displayName} のパスワードを再設定しました`);
    } catch (failure) {
      setResetError(failure instanceof Error ? failure.message : "再設定に失敗しました");
    } finally {
      setResetBusy(false);
    }
  };

  return <><div class="page-heading"><div><span class="eyebrow">ADMIN / USERS</span><h1>ユーザー</h1><p>登録ユーザーとプランの利用状況です。</p></div><button class="primary-button" onClick={openCreate}>ユーザーを作成</button></div><Show when={error()}><div class="error-message">{error()}</div></Show><Show when={notice()}><p class="form-hint">{notice()}</p></Show><section class="panel table-panel"><div class="table-toolbar"><input type="search" placeholder="ユーザーを検索..." aria-label="ユーザーを検索" value={query()} onInput={(event) => onSearchInput(event.currentTarget.value)} /><span>{total()} users</span></div><Show when={!loading()} fallback={<div class="table-toolbar"><span>読み込み中…</span></div>}><Show when={users().length > 0} fallback={<div class="table-toolbar"><span>該当するユーザーがいません</span></div>}><div class="table-scroll"><table><thead><tr><th>ユーザー</th><th>プラン</th><th>デバイス</th><th>最終ログイン</th><th>状態</th><th /></tr></thead><tbody><For each={users()}>{(user) => <tr><td><strong>{user.displayName}</strong><small>{user.email}<br /><code>{user.id}</code></small></td><td><PlanSelect value={user.planId} onChange={(planId) => void changePlan(user, planId)} /></td><td>{user.deviceCount}</td><td>{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString("ja-JP") : "未ログイン"}</td><td><span class={`user-status ${user.status}`}>{user.status === "active" ? "Active" : "Disabled"}</span></td><td><button class="secondary-button" onClick={() => requestToggle(user)}>{user.status === "active" ? "無効化" : "有効化"}</button><button class="secondary-button" onClick={() => openResetPassword(user)}>PW再設定</button></td></tr>}</For></tbody></table></div></Show></Show><div class="table-toolbar table-footer"><span>ページ {page()} / {totalPages()}</span><div class="pagination-actions"><button class="secondary-button" disabled={page() <= 1 || loading()} onClick={() => goToPage(page() - 1)}>前へ</button><button class="secondary-button" disabled={page() >= totalPages() || loading()} onClick={() => goToPage(page() + 1)}>次へ</button></div></div></section><Dialog open={showCreate()} onClose={() => setShowCreate(false)} title="新しいユーザー" description="ユーザーのアカウントと利用プランを設定します。"><form ref={createForm} onSubmit={createUser}><div class="field-root"><label for="create-user-email">メール</label><input id="create-user-email" name="email" type="email" required /></div><div class="field-root"><label for="create-user-display-name">表示名</label><input id="create-user-display-name" name="displayName" required /></div><div class="field-root"><label for="create-user-password">初期パスワード</label><input id="create-user-password" name="password" type="password" required minlength="12" /></div><PlanSelect value={createPlan()} onChange={setCreatePlan} /><Show when={createError()}><div class="error-message">{createError()}</div></Show><div class="dialog-actions"><button type="button" class="secondary-button" onClick={() => setShowCreate(false)}>キャンセル</button><button class="primary-button" type="submit" disabled={createBusy()}>{createBusy() ? "作成中…" : "作成"}</button></div></form></Dialog><Dialog open={toggleTarget() !== null} onClose={() => setToggleTarget(null)} title={toggleTarget()?.status === "active" ? "ユーザーを無効化" : "ユーザーを有効化"} description={toggleTarget()?.status === "active" ? `${toggleTarget()?.displayName} を無効化し、すべてのログインセッションを失効させます。` : `${toggleTarget()?.displayName} を有効化します。`}><div class="dialog-actions"><button type="button" class="secondary-button" onClick={() => setToggleTarget(null)}>キャンセル</button><button type="button" class={toggleTarget()?.status === "active" ? "danger-button" : "primary-button"} onClick={() => void confirmToggle()}>{toggleTarget()?.status === "active" ? "無効化する" : "有効化する"}</button></div></Dialog><Dialog open={resetTarget() !== null} onClose={() => setResetTarget(null)} title="パスワード再設定" description={resetTarget() ? `${resetTarget()!.displayName} の新しいパスワードを入力してください。` : ""}><form onSubmit={submitResetPassword}><div class="field-root"><label for="reset-user-password">新しいパスワード</label><input id="reset-user-password" type="password" required minlength="12" value={resetPassword()} onInput={(event) => setResetPassword(event.currentTarget.value)} /></div><Show when={resetError()}><div class="error-message">{resetError()}</div></Show><div class="dialog-actions"><button type="button" class="secondary-button" onClick={() => setResetTarget(null)}>キャンセル</button><button class="primary-button" type="submit" disabled={resetBusy()}>{resetBusy() ? "再設定中…" : "再設定"}</button></div></form></Dialog></>;
}

function Plans() { return <><div class="page-heading"><div><span class="eyebrow">ADMIN / PLANS</span><h1>プランと制限</h1><p>プラン設定はユーザー作成時とユーザー編集APIから適用されます。</p></div></div><section class="plan-grid"><article class="panel plan-card"><span class="eyebrow">PLAN</span><h2>Free</h2><ul><li>✓ ブックマーク 500件</li><li>✓ 履歴 10,000件</li><li>✓ デバイス 3台</li></ul></article><article class="panel plan-card mint"><span class="eyebrow">PLAN</span><h2>Pro</h2><ul><li>✓ ブックマーク 10,000件</li><li>✓ 履歴 100,000件</li><li>✓ デバイス 10台</li></ul></article></section></>; }

export function AdminApp() {
  const [authenticated, setAuthenticated] = createSignal<boolean>();
  const [page, setPage] = createSignal<Page>(location.hash === "#users" ? "users" : location.hash === "#plans" ? "plans" : "overview");
  onSettled(() => { void api("/v1/admin/me").then(() => setAuthenticated(true)).catch(() => setAuthenticated(false)); const update = () => setPage(location.hash === "#users" ? "users" : location.hash === "#plans" ? "plans" : "overview"); addEventListener("hashchange", update); return () => removeEventListener("hashchange", update); });
  const logout = async () => { await api("/v1/admin/logout", { method: "POST" }).catch(() => undefined); setAuthenticated(false); };
  return <Show when={authenticated() !== undefined} fallback={<main class="auth-shell"><p>読み込み中…</p></main>}>{authenticated() ? <div class="app-shell"><Sidebar page={page()} navigate={setPage} logout={logout} /><div class="main-shell"><header class="topbar"><div><span class="breadcrumb">Admin Console / </span><strong>{page()}</strong></div><div class="user-chip"><span class="avatar admin-avatar">AD</span><span>Administrator</span></div></header><main class="content-shell">{page() === "overview" ? <Overview /> : page() === "users" ? <Users /> : <Plans />}</main></div></div> : <AdminLogin onLogin={() => setAuthenticated(true)} />}</Show>;
}
