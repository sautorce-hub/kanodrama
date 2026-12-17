import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Coins,
  Database,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';

interface AdminDashboardViewProps {
  onBack: () => void;
}

interface ProviderHealthRow {
  provider: string;
  successCount: number;
  errorCount: number;
  consecutiveErrors: number;
  avgLatencyMs: number;
  lastError: string | null;
  lastUpdatedAt: number;
  circuitOpenUntil: number;
}

interface AdminOverviewData {
  db: {
    enabled: boolean;
    source: string;
    reason?: string | null;
  };
  homeCache: {
    memoryEntries?: number;
    dbEntries?: number;
    ttlMs?: number;
  } | null;
  counts: {
    pendingPayouts: number;
    totalComments: number;
    catalogTitles: number;
  };
  providerHealth: {
    providers: ProviderHealthRow[];
    degradedProviders: string[];
  };
}

interface AdminPayoutRow {
  id: string;
  uid: string;
  displayName?: string;
  email?: string;
  method: string;
  currency: string;
  amount: number;
  pointsSpent: number;
  destinationAccount: string;
  status: string;
  createdAt: number;
}

interface AdminCommentRow {
  id: string;
  dramaId: string;
  provider: string;
  episodeNumber: number;
  authorName: string;
  content: string;
  createdAt: number;
}

type AdminSectionTab = 'health' | 'payouts' | 'comments';

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  onBack,
}) => {
  // Token kept strictly in React memory (never persisted to browser storage)
  const [adminToken, setAdminToken] = useState<string>('');
  const [authMode, setAuthMode] = useState<{
    configuredViaEnv: boolean;
    claimed: boolean;
    loading: boolean;
  }>({ configuredViaEnv: false, claimed: true, loading: true });

  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [submittingAuth, setSubmittingAuth] = useState(false);

  const [section, setSection] = useState<AdminSectionTab>('health');
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [payouts, setPayouts] = useState<AdminPayoutRow[]>([]);
  const [comments, setComments] = useState<AdminCommentRow[]>([]);
  const [commentQuery, setCommentQuery] = useState('');
  const [loadingData, setLoadingData] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void fetch('/api/admin/auth-mode')
      .then((r) => r.json())
      .then((data: { configuredViaEnv?: boolean; claimed?: boolean }) => {
        if (!mounted) return;
        setAuthMode({
          configuredViaEnv: Boolean(data.configuredViaEnv),
          claimed: Boolean(data.claimed),
          loading: false,
        });
      })
      .catch(() => {
        if (mounted) {
          setAuthMode({
            configuredViaEnv: false,
            claimed: true,
            loading: false,
          });
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const loadAdminData = useCallback(
    async (token: string, query = '') => {
      if (!token) return;
      setLoadingData(true);
      setActionMessage(null);
      const headers = { Authorization: `Bearer ${token}` };
      try {
        const [ovRes, payRes, comRes] = await Promise.all([
          fetch('/api/admin/overview', { headers }),
          fetch('/api/admin/payouts?limit=50', { headers }),
          fetch(
            `/api/admin/comments?limit=50${
              query ? `&q=${encodeURIComponent(query)}` : ''
            }`,
            { headers }
          ),
        ]);

        if (ovRes.status === 401 || ovRes.status === 428) {
          setAdminToken('');
          setAuthError('Sesi admin berakhir. Silakan masukkan passcode lagi.');
          return;
        }

        if (ovRes.ok) {
          const ovJson = (await ovRes.json()) as AdminOverviewData & { ok?: boolean };
          setOverview(ovJson);
        }
        if (payRes.ok) {
          const payJson = (await payRes.json()) as { items?: AdminPayoutRow[] };
          setPayouts(Array.isArray(payJson.items) ? payJson.items : []);
        }
        if (comRes.ok) {
          const comJson = (await comRes.json()) as { items?: AdminCommentRow[] };
          setComments(Array.isArray(comJson.items) ? comJson.items : []);
        }
      } catch {
        setActionMessage('Gagal memuat data admin. Coba segarkan ulang.');
      } finally {
        setLoadingData(false);
      }
    },
    []
  );

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = passcodeInput.trim();
    if (!code) return;
    setSubmittingAuth(true);
    setAuthError(null);

    const isSetup = !authMode.configuredViaEnv && !authMode.claimed;
    const endpoint = isSetup ? '/api/admin/claim-passcode' : '/api/admin/login';

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: code }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        error?: string;
        needsSetup?: boolean;
      };
      if (data.needsSetup) {
        setAuthMode((prev) => ({ ...prev, claimed: false }));
        setAuthError('Belum ada passcode admin. Buat passcode baru minimal 8 karakter.');
        return;
      }
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Autentikasi admin gagal.');
        return;
      }
      setAdminToken(data.token);
      setPasscodeInput('');
      setAuthMode((prev) => ({ ...prev, claimed: true }));
      void loadAdminData(data.token);
    } catch {
      setAuthError('Gagal terhubung ke server.');
    } finally {
      setSubmittingAuth(false);
    }
  };

  const handlePayoutAction = async (
    id: string,
    action: 'approve' | 'reject'
  ) => {
    if (!adminToken) return;
    setActionBusyId(id);
    setActionMessage(null);
    try {
      const res = await fetch(`/api/admin/payouts/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setActionMessage(data.error || 'Gagal memperbarui status penarikan.');
        return;
      }
      setActionMessage(
        action === 'approve'
          ? 'Permintaan penarikan disetujui.'
          : 'Permintaan penarikan ditolak & poin dikembalikan.'
      );
      void loadAdminData(adminToken, commentQuery);
    } catch {
      setActionMessage('Gagal menghubungi server.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDeleteComment = async (id: string) => {
    if (!adminToken) return;
    setActionBusyId(id);
    setActionMessage(null);
    try {
      const res = await fetch(`/api/admin/comments/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (!res.ok) {
        setActionMessage('Gagal menghapus komentar.');
        return;
      }
      setComments((prev) => prev.filter((c) => c.id !== id));
      setActionMessage('Komentar berhasil dihapus.');
    } catch {
      setActionMessage('Gagal menghapus komentar.');
    } finally {
      setActionBusyId(null);
    }
  };

  if (!adminToken) {
    const isSetupMode = !authMode.configuredViaEnv && !authMode.claimed;
    return (
      <section className="max-w-lg mx-auto px-4 py-12 space-y-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-medium text-[#A1A1AA] hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Kembali ke Beranda</span>
        </button>

        <div className="rounded-2xl bg-[var(--cd-surface)] border border-white/10 p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl cd-accent-soft border border-white/10 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 cd-accent-text" />
            </span>
            <div>
              <h1 className="text-lg font-bold text-white">
                {isSetupMode ? 'Setup Passcode Admin' : 'Admin Console'}
              </h1>
              <p className="text-xs text-[#A1A1AA]">
                {isSetupMode
                  ? 'Buat passcode pertama untuk mengunci panel monitoring, moderasi & payout.'
                  : 'Masukkan passcode admin server untuk membuka panel kontrol.'}
              </p>
            </div>
          </div>

          {authMode.loading ? (
            <div className="py-6 flex items-center justify-center">
              <Loader2 className="w-5 h-5 cd-accent-text animate-spin" />
            </div>
          ) : (
            <form onSubmit={handleAuthSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#D4D4D8]">
                  {isSetupMode ? 'Passcode Baru (min. 8 karakter)' : 'Passcode Admin'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#A1A1AA] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={passcodeInput}
                    onChange={(e) => setPasscodeInput(e.target.value)}
                    placeholder="••••••••••••"
                    minLength={isSetupMode ? 8 : 1}
                    required
                    className="w-full h-11 pl-10 pr-4 rounded-xl bg-black/40 border border-white/10 focus:border-[var(--cd-accent)] focus:outline-none text-sm text-white"
                  />
                </div>
              </div>

              {authError && (
                <p className="text-xs text-red-400 font-medium">{authError}</p>
              )}

              <button
                type="submit"
                disabled={submittingAuth}
                className="w-full h-11 rounded-xl cd-accent-bg text-sm font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {submittingAuth && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{isSetupMode ? 'Simpan & Buka Panel' : 'Masuk Admin'}</span>
              </button>
            </form>
          )}
        </div>
      </section>
    );
  }

  const providers = overview?.providerHealth.providers ?? [];
  const degradedCount = overview?.providerHealth.degradedProviders.length ?? 0;

  return (
    <section className="max-w-6xl mx-auto px-4 md:px-8 py-6 pb-20 space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1AA] hover:text-white"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Beranda</span>
          </button>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            Admin Console & Monitoring
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAdminData(adminToken, commentQuery)}
            disabled={loadingData}
            className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl bg-[var(--cd-surface)] border border-white/10 hover:border-white/25 text-xs font-semibold text-white disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>
          <button
            type="button"
            onClick={() => setAdminToken('')}
            className="px-4 py-2 min-h-[40px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-[#D4D4D8]"
          >
            Kunci Panel
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[var(--cd-surface)] border border-white/10 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[#A1A1AA]">
            <span>Database</span>
            <Database className="w-4 h-4" />
          </div>
          <p className="text-lg font-bold text-white tabular-nums">
            {overview?.db.enabled ? 'Terhubung' : 'Mode Cache'}
          </p>
          <p className="text-[11px] text-[#A1A1AA] truncate">
            {overview?.counts.catalogTitles ?? 0} judul tersinkron
          </p>
        </div>

        <div className="rounded-xl bg-[var(--cd-surface)] border border-white/10 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[#A1A1AA]">
            <span>Provider Terganggu</span>
            <AlertTriangle className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-lg font-bold text-white tabular-nums">
            {degradedCount}
          </p>
          <p className="text-[11px] text-[#A1A1AA]">
            Dari {providers.length} provider terpantau
          </p>
        </div>

        <div className="rounded-xl bg-[var(--cd-surface)] border border-white/10 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[#A1A1AA]">
            <span>Antrean Penarikan</span>
            <Coins className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-lg font-bold text-white tabular-nums">
            {overview?.counts.pendingPayouts ?? 0}
          </p>
          <p className="text-[11px] text-[#A1A1AA]">Menunggu persetujuan</p>
        </div>

        <div className="rounded-xl bg-[var(--cd-surface)] border border-white/10 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[#A1A1AA]">
            <span>Total Komentar</span>
            <MessageSquare className="w-4 h-4" />
          </div>
          <p className="text-lg font-bold text-white tabular-nums">
            {overview?.counts.totalComments ?? comments.length}
          </p>
          <p className="text-[11px] text-[#A1A1AA]">Aktif di database</p>
        </div>
      </div>

      {actionMessage && (
        <div className="px-4 py-3 rounded-xl bg-white/[0.06] border border-white/15 text-xs font-medium text-white">
          {actionMessage}
        </div>
      )}

      {/* Segmented Navigation Tabs */}
      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--cd-surface)] border border-white/10">
        {(
          [
            { id: 'health', label: 'Kesehatan Provider', icon: Activity },
            { id: 'payouts', label: 'Persetujuan Payout', icon: Coins },
            { id: 'comments', label: 'Moderasi Komentar', icon: MessageSquare },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'cd-accent-bg text-white'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Section Content */}
      {section === 'health' && (
        <div className="rounded-xl bg-[var(--cd-surface)] border border-white/10 overflow-hidden">
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              Telemetri Provider & Circuit Breaker
            </h2>
            <span className="text-xs text-[#A1A1AA] tabular-nums">
              {providers.length} aktif tercatat
            </span>
          </div>

          {providers.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#A1A1AA]">
              Belum ada lalu lintas provider yang tercatat di sesi server ini. Buka salah satu drama/feed untuk mulai memantau latensi secara langsung.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 text-[#A1A1AA] bg-black/20">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Provider</th>
                    <th className="py-2.5 px-4 font-medium text-right">Sukses</th>
                    <th className="py-2.5 px-4 font-medium text-right">Error</th>
                    <th className="py-2.5 px-4 font-medium text-right">Rata-rata Latensi</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {providers.map((p) => {
                    const isCircuitOpen = p.circuitOpenUntil > Date.now();
                    return (
                      <tr key={p.provider} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-4 font-semibold text-white">
                          {p.provider}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-emerald-400">
                          {p.successCount}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-red-400">
                          {p.errorCount}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[#D4D4D8]">
                          {p.avgLatencyMs} ms
                        </td>
                        <td className="py-2.5 px-4">
                          {isCircuitOpen ? (
                            <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Disembunyikan Sementara
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Normal
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {section === 'payouts' && (
        <div className="rounded-xl bg-[var(--cd-surface)] border border-white/10 overflow-hidden">
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              Daftar Permintaan Penarikan Poin
            </h2>
            <span className="text-xs text-[#A1A1AA] tabular-nums">
              {payouts.length} entri
            </span>
          </div>

          {payouts.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#A1A1AA]">
              Tidak ada permintaan penarikan yang tercatat atau database belum terhubung.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 text-[#A1A1AA] bg-black/20">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Pengguna</th>
                    <th className="py-2.5 px-4 font-medium">Metode</th>
                    <th className="py-2.5 px-4 font-medium text-right">Nominal</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {payouts.map((row) => (
                    <tr key={row.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-white">
                          {row.displayName || row.uid}
                        </div>
                        <div className="text-[11px] text-[#A1A1AA]">
                          {row.destinationAccount}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-[#D4D4D8]">{row.method}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-white">
                        {row.currency} {Number(row.amount).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-[#D4D4D8] capitalize">
                        {row.status}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {row.status === 'pending' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={actionBusyId === row.id}
                              onClick={() => void handlePayoutAction(row.id, 'approve')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Setujui
                            </button>
                            <button
                              type="button"
                              disabled={actionBusyId === row.id}
                              onClick={() => void handlePayoutAction(row.id, 'reject')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600/80 hover:bg-red-600 text-[11px] font-semibold text-white disabled:opacity-50"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Tolak
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#A1A1AA]">Selesai</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {section === 'comments' && (
        <div className="rounded-xl bg-[var(--cd-surface)] border border-white/10 overflow-hidden">
          <div className="px-4 py-3 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-white">Moderasi Komentar</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadAdminData(adminToken, commentQuery);
              }}
              className="flex items-center gap-2"
            >
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#A1A1AA] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={commentQuery}
                  onChange={(e) => setCommentQuery(e.target.value)}
                  placeholder="Cari isi / penulis..."
                  className="h-9 pl-8 pr-3 rounded-lg bg-black/40 border border-white/10 text-xs text-white focus:border-[var(--cd-accent)] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="px-3 h-9 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white"
              >
                Cari
              </button>
            </form>
          </div>

          {comments.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#A1A1AA]">
              Tidak ada komentar ditemukan.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {comments.map((comment) => (
                <div
                  key={comment.id}
                  className="px-4 py-3 flex items-start justify-between gap-4 hover:bg-white/[0.02]"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs text-[#A1A1AA]">
                      <span className="font-semibold text-white">
                        {comment.authorName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {comment.provider} · Ep {comment.episodeNumber}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-[#E4E4E7] break-words">
                      {comment.content}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={actionBusyId === comment.id}
                    onClick={() => void handleDeleteComment(comment.id)}
                    aria-label="Hapus komentar"
                    className="p-2 rounded-lg text-[#A1A1AA] hover:text-red-400 hover:bg-red-500/10 transition-colors shrink-0 disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
