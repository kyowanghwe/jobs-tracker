    const API_URL = "https://remote-jobs.huycan19991999.workers.dev/jobs";
    function emptyDataset() {
      return { crawledAt: null, count: 0, countsBySource: {}, countsByRegion: {}, sources: [], sourceStats: [], jobs: [] };
    }
    let dataset = emptyDataset();
    let dataState = "loading";
    let dataError = "";
    let isLoading = false;

    const STATUSES = ["New", "Saved", "Applied", "Interview", "Rejected"];
    const STORAGE_KEY_TRACKING = "worker_jobs_tracker_state_v1";
    const STORAGE_KEY_THEME = "worker_jobs_tracker_theme_v1";
    const STORAGE_KEY_VIEW = "worker_jobs_tracker_view_v1";

    let tracking = {};
    let activeView = "table";
    const PAGE_SIZE_OPTIONS = [10, 20, 50];
    let pageSize = 10;
    let currentPage = 1;
    let lastTotalPages = 1;

    let activeJobId = null;

    let filters = {
      search: "",
      region: "all",
      source: "all",
      status: "all",
      verification: "all",
      remoteOnly: false,
      sort: "newest"
    };

    try {
      activeView = localStorage.getItem(STORAGE_KEY_VIEW) || "table";
    } catch (e) {
      activeView = "table";
    }

    try {
      const saved = localStorage.getItem(STORAGE_KEY_TRACKING);
      if (saved) tracking = JSON.parse(saved);
    } catch (e) {
      tracking = {};
    }

    function saveTracking() {
      try {
        localStorage.setItem(STORAGE_KEY_TRACKING, JSON.stringify(tracking));
      } catch (e) {
        console.warn("Unable to save to localStorage", e);
      }
    }

    function getJobStatus(jobId) {
      return (tracking[jobId] && tracking[jobId].status) || "New";
    }

    function setJobStatus(jobId, status) {
      if (!tracking[jobId]) tracking[jobId] = { status: "New", notes: "" };
      tracking[jobId].status = status;
      saveTracking();
      renderAll();
    }

    function getJobNotes(jobId) {
      return (tracking[jobId] && tracking[jobId].notes) || "";
    }

    function setJobNotes(jobId, notes) {
      if (!tracking[jobId]) tracking[jobId] = { status: "New", notes: "" };
      tracking[jobId].notes = notes;
      saveTracking();
    }

    function normalizeDataset(payload) {
      if (!payload || typeof payload !== "object" || !Array.isArray(payload.jobs)) {
        throw new Error("Response is missing a 'jobs' array.");
      }
      const jobs = payload.jobs.map((raw, i) => {
        const job = raw && typeof raw === "object" ? raw : {};
        return {
          id: String(job.id || `job-${i}`),
          title: String(job.title || "Untitled role"),
          company: String(job.company || "Unknown company"),
          location: job.location == null ? "" : String(job.location),
          region: String(job.region || "worldwide"),
          regionConfidence: String(job.regionConfidence || "medium"),
          needsVerification: Boolean(job.needsVerification),
          eligibilityNote: job.eligibilityNote == null ? "" : String(job.eligibilityNote),
          remote: Boolean(job.remote),
          tags: Array.isArray(job.tags) ? job.tags.map(String) : [],
          url: typeof job.url === "string" ? job.url : "",
          publishedAt: job.publishedAt || null,
          employmentType: String(job.employmentType || job.employment_type || job.employmentTypeName || "").trim(),
          sources: Array.isArray(job.sources) ? job.sources.map(String) : []
        };
      });
      let sourceStats = Array.isArray(payload.sourceStats)
        ? payload.sourceStats.map(raw => {
            const s = raw && typeof raw === "object" ? raw : {};
            return { id: String(s.id || ""), name: String(s.name || s.id || "Unknown"), jobs: Number(s.jobs) || 0 };
          })
        : [];
      if (!sourceStats.length) {
        const counts = {};
        jobs.forEach(j => (j.sources || []).forEach(id => { counts[id] = (counts[id] || 0) + 1; }));
        sourceStats = Object.keys(counts).sort().map(id => ({ id, name: id, jobs: counts[id] }));
      }
      return {
        crawledAt: payload.crawledAt || null,
        count: typeof payload.count === "number" ? payload.count : jobs.length,
        countsBySource: payload.countsBySource && typeof payload.countsBySource === "object" ? payload.countsBySource : {},
        countsByRegion: payload.countsByRegion && typeof payload.countsByRegion === "object" ? payload.countsByRegion : {},
        sources: Array.isArray(payload.sources) ? payload.sources.map(String) : [],
        sourceStats,
        jobs
      };
    }

    function validJobUrl(url) {
      if (!url) return "";
      try {
        const parsed = new URL(url);
        return parsed.protocol === "http:" || parsed.protocol === "https:" ? url : "";
      } catch (e) {
        return "";
      }
    }

    function safeUrl(url) {
      return validJobUrl(url) || "#";
    }

    const EXTERNAL_LINK_ICON = '<svg class="w-3.5 h-3.5 shrink-0 opacity-70" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/></svg>';

    function jobTitleHtml(job, tag, className) {
      const title = escapeHtml(job.title);
      const url = validJobUrl(job.url);
      if (!url) {
        return `<${tag} class="${className}">${title}</${tag}>`;
      }
      return `<${tag} class="${className}"><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" draggable="false" onclick="event.stopPropagation()" title="Open job listing in a new tab" class="inline-flex items-center gap-1.5 hover:text-sky-600 dark:hover:text-sky-400 hover:underline underline-offset-2 transition-colors">${title}${EXTERNAL_LINK_ICON}</a></${tag}>`;
    }

    function updateRefreshButton() {
      const btn = document.getElementById("refreshJobsBtn");
      const icon = document.getElementById("refreshIcon");
      const label = document.getElementById("refreshBtnLabel");
      if (!btn || !label) return;
      btn.disabled = isLoading;
      if (icon) icon.classList.toggle("animate-spin", isLoading);
      label.textContent = isLoading ? "Refreshing…" : "Refresh";
    }

    async function loadJobs({ manual = false } = {}) {
      if (isLoading) return;
      currentPage = 1;
      isLoading = true;
      dataState = "loading";
      dataError = "";
      renderAll();
      try {
        const response = await fetch(API_URL, { cache: "no-store", headers: { Accept: "application/json" } });
        if (!response.ok) throw new Error("HTTP " + response.status);
        let payload;
        try {
          payload = await response.json();
        } catch (e) {
          throw new Error("Response was not valid JSON.");
        }
        dataset = normalizeDataset(payload);
        dataState = "ready";
        if (manual) showToast(`Loaded ${dataset.jobs.length} jobs`);
      } catch (err) {
        dataState = "error";
        dataError = err && err.message ? err.message : "Network error";
        if (manual) showToast(`Refresh failed: ${dataError}`);
      } finally {
        isLoading = false;
        renderAll();
      }
    }

    function renderLoadingState() {
      return `
        <div class="bg-white dark:bg-[#12151d] border border-slate-200 dark:border-[#222634] rounded-2xl p-12 text-center">
          <div class="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/25">
            <svg class="w-5 h-5 text-sky-500 animate-spin" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/><path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4"/></svg>
          </div>
          <p class="text-sm font-semibold text-slate-700 dark:text-slate-200 mt-4">Loading jobs…</p>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Fetching the latest listings from the /jobs worker.</p>
        </div>
      `;
    }

    function renderErrorState() {
      return `
        <div class="bg-white dark:bg-[#12151d] border border-rose-500/30 dark:border-rose-500/30 rounded-2xl p-12 text-center">
          <div class="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-rose-500/10 border border-rose-500/25">
            <svg class="w-5 h-5 text-rose-500" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/></svg>
          </div>
          <p class="text-sm font-semibold text-slate-700 dark:text-slate-200 mt-4">Couldn't load jobs</p>
          <p class="text-xs font-mono text-rose-500 mt-1">${escapeHtml(dataError || "Unknown error")}</p>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Check your connection and try again.</p>
          <button data-retry-load class="mt-4 px-3 py-2 text-xs font-medium rounded-xl bg-white dark:bg-[#161922] border border-slate-300 dark:border-[#262b38] hover:bg-slate-100 dark:hover:bg-[#1f2431] transition-colors">Retry</button>
        </div>
      `;
    }

    function escapeHtml(str) {
      if (!str) return "";
      return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
    }

    function formatRelativeAge(iso, now = new Date()) {
      if (!iso) return "";
      const d = new Date(iso);
      if (isNaN(d.getTime())) return "";
      const diffMs = now.getTime() - d.getTime();
      const diffSec = Math.floor(diffMs / 1000);
      if (diffSec < 60) return "just now";
      const diffMin = Math.floor(diffSec / 60);
      if (diffMin < 60) return `${diffMin}m ago`;
      const diffHr = Math.floor(diffMin / 60);
      if (diffHr < 24) return `${diffHr}h ago`;
      const diffDays = Math.floor(diffHr / 24);
      if (diffDays < 7) return `${diffDays}d ago`;
      const diffWeeks = Math.floor(diffDays / 7);
      if (diffDays < 30) return `${diffWeeks}w ago`;
      const diffMonths = Math.floor(diffDays / 30);
      if (diffDays < 365) return `${diffMonths} month${diffMonths === 1 ? "" : "s"} ago`;
      const diffYears = Math.floor(diffDays / 365);
      return `${diffYears} year${diffYears === 1 ? "" : "s"} ago`;
    }

    function formatFullDate(iso) {
      if (!iso) return "";
      const d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      try {
        return new Intl.DateTimeFormat(undefined, {
          year: "numeric",
          month: "long",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit"
        }).format(d);
      } catch (e) {
        return String(iso);
      }
    }

    function publishedTooltip(iso) {
      if (!iso) return "No publication date provided";
      const d = new Date(iso);
      if (isNaN(d.getTime())) return `Invalid publication date (${iso})`;
      const exact = formatFullDate(iso);
      const relative = formatRelativeAge(iso);
      return `Published: ${exact}${relative ? ` (${relative})` : ""}\nISO: ${iso}`;
    }

    function formatPublishedText(iso) {
      if (!iso) return "Not provided";
      const d = new Date(iso);
      if (isNaN(d.getTime())) return "Invalid";
      const exact = formatDate(iso);
      const relative = formatRelativeAge(iso);
      return relative ? `${exact} \u00b7 ${relative}` : exact;
    }

    function formatPublishedDisplay(iso, opts = {}) {
      const { tooltip = true } = opts || {};
      if (!iso) {
        return tooltip ? '<span title="No publication date provided" class="text-slate-400 dark:text-slate-500">Not provided</span>' : "Not provided";
      }
      const d = new Date(iso);
      if (isNaN(d.getTime())) {
        return tooltip ? `<span title="Invalid publication date (${escapeHtml(iso)})">Invalid</span>` : "Invalid";
      }
      const display = formatPublishedText(iso);
      if (!tooltip) return escapeHtml(display);
      return `<span title="${escapeHtml(publishedTooltip(iso))}">${escapeHtml(display)}</span>`;
    }

    function formatDate(iso) {
      if (!iso) return "No date";
      const d = new Date(iso);
      if (isNaN(d.getTime())) return "Invalid";
      return d.toISOString().slice(0, 10);
    }

    function formatCrawledAt(iso) {
      if (!iso) return "";
      const d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      try {
        return new Intl.DateTimeFormat(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit"
        }).format(d);
      } catch (e) {
        return String(iso);
      }
    }

    function regionBadge(region) {
      if (region === "vietnam") {
        return `<span class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">Vietnam</span>`;
      }
      if (region === "apac") {
        return `<span class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">APAC</span>`;
      }
      return `<span class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30">Worldwide</span>`;
    }

    function confidenceBadge(conf) {
      const colors = {
        high: "text-emerald-600 dark:text-emerald-400 border-emerald-500/25 bg-emerald-500/5",
        medium: "text-slate-600 dark:text-slate-300 border-slate-400/30 bg-slate-500/5",
        low: "text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10"
      };
      return `<span class="px-1.5 py-0.5 text-[10px] font-mono uppercase rounded border ${colors[conf] || colors.medium}">${escapeHtml(conf || "med")}</span>`;
    }

    function verificationBadge(job) {
      if (!job.needsVerification) return "";
      return `<span title="${escapeHtml(job.eligibilityNote || "Verify Vietnam eligibility")}" class="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
        <svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/></svg>
        Verify
      </span>`;
    }

    function remoteBadge(remote) {
      if (remote) return "";
      return `<span class="inline-flex items-center px-2 py-0.5 text-[10px] font-medium rounded-md bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-300 dark:border-slate-700">Non-remote</span>`;
    }

    function employmentTypeBadge(job) {
      const value = job.employmentType || "";
      if (!value) return "";
      return `<span class="inline-flex items-center px-2 py-0.5 text-[10px] font-medium rounded-md bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30">${escapeHtml(value)}</span>`;
    }

    function statusSelectHtml(jobId) {
      const current = getJobStatus(jobId);
      const options = STATUSES.map(s => `<option value="${s}" ${s === current ? "selected" : ""}>${s}</option>`).join("");
      const styleMap = {
        New: "bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700",
        Saved: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
        Applied: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
        Interview: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
        Rejected: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30"
      };
      return `<select data-status-job="${escapeHtml(jobId)}" class="status-inline-select px-2 py-1 text-[11px] font-medium rounded-lg border focus:outline-none focus:ring-2 focus:ring-sky-500/40 cursor-pointer ${styleMap[current] || styleMap.New}" onclick="event.stopPropagation()">${options}</select>`;
    }

    function showToast(message) {
      const toast = document.getElementById("toast");
      toast.textContent = message;
      toast.classList.remove("opacity-0", "translate-y-2", "pointer-events-none");
      clearTimeout(toast._timer);
      toast._timer = setTimeout(() => {
        toast.classList.add("opacity-0", "translate-y-2", "pointer-events-none");
      }, 2400);
    }

    function getFilteredJobs() {
      const q = filters.search.trim().toLowerCase();
      let list = dataset.jobs.filter(job => {
        if (filters.region !== "all" && job.region !== filters.region) return false;
        if (filters.source !== "all" && !(job.sources || []).includes(filters.source)) return false;
        if (filters.status !== "all" && getJobStatus(job.id) !== filters.status) return false;
        if (filters.verification === "hide" && job.needsVerification) return false;
        if (filters.verification === "only" && !job.needsVerification) return false;
        if (filters.remoteOnly && !job.remote) return false;
        if (q) {
          const hay = [
            job.title,
            job.company,
            job.location,
            (job.tags || []).join(" "),
            (job.sources || []).join(" "),
            job.employmentType || ""
          ].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const regionWeight = { vietnam: 0, apac: 1, worldwide: 2 };
      list.sort((a, b) => {
        if (filters.sort === "region") {
          const wa = regionWeight[a.region] ?? 3;
          const wb = regionWeight[b.region] ?? 3;
          if (wa !== wb) return wa - wb;
        } else if (filters.sort === "company") {
          const cmp = (a.company || "").localeCompare(b.company || "");
          if (cmp !== 0) return cmp;
        }
        const da = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
        const db = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
        return db - da;
      });

      return list;
    }

    function paginateJobs(jobs) {
      const total = jobs.length;
      lastTotalPages = Math.max(1, Math.ceil(total / pageSize));
      if (currentPage > lastTotalPages) currentPage = lastTotalPages;
      if (currentPage < 1) currentPage = 1;
      const startIndex = (currentPage - 1) * pageSize;
      return {
        pageJobs: jobs.slice(startIndex, startIndex + pageSize),
        total,
        totalPages: lastTotalPages,
        startIndex
      };
    }

    function renderPagination(pagination) {
      const bar = document.getElementById("paginationBar");
      const isPaginatedView = activeView === "table" || activeView === "cards";
      const show = dataState === "ready" && isPaginatedView && pagination.total > 0;
      bar.classList.toggle("hidden", !show);
      if (!show) return;
      const start = pagination.startIndex + 1;
      const end = pagination.startIndex + pagination.pageJobs.length;
      document.getElementById("paginationStart").textContent = start;
      document.getElementById("paginationEnd").textContent = end;
      document.getElementById("paginationTotal").textContent = pagination.total;
      document.getElementById("paginationCurrentPage").textContent = currentPage;
      document.getElementById("paginationTotalPages").textContent = pagination.totalPages;
      document.getElementById("paginationPrevBtn").disabled = currentPage <= 1;
      document.getElementById("paginationNextBtn").disabled = currentPage >= pagination.totalPages;
    }

    function renderKPIs() {
      const jobs = dataset.jobs;
      const total = jobs.length;
      const vn = jobs.filter(j => j.region === "vietnam").length;
      const apac = jobs.filter(j => j.region === "apac").length;
      const ww = jobs.filter(j => j.region === "worldwide").length;
      const tracked = jobs.filter(j => {
        const st = getJobStatus(j.id);
        return st !== "New";
      }).length;
      const needsVerify = jobs.filter(j => j.needsVerification).length;

      const cards = [
        { label: "Total Jobs", value: total, accent: "text-slate-900 dark:text-white", border: "border-slate-200 dark:border-[#222634]" },
        { label: "Vietnam", value: vn, accent: "text-emerald-600 dark:text-emerald-400", border: "border-emerald-500/25" },
        { label: "APAC", value: apac, accent: "text-amber-600 dark:text-amber-400", border: "border-amber-500/25" },
        { label: "Worldwide", value: ww, accent: "text-sky-600 dark:text-sky-400", border: "border-sky-500/25" },
        { label: "Tracked / Active", value: tracked, accent: "text-indigo-600 dark:text-indigo-400", border: "border-indigo-500/25" },
        { label: "Needs Verification", value: needsVerify, accent: "text-rose-600 dark:text-rose-400", border: "border-rose-500/25" }
      ];

      document.getElementById("kpiGrid").innerHTML = cards.map(c => `
        <div class="bg-white dark:bg-[#12151d] border ${c.border} rounded-2xl p-3.5 transition-colors">
          <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">${c.label}</div>
          <div class="text-2xl font-bold font-mono mt-1 ${c.accent}">${c.value}</div>
        </div>
      `).join("");
    }

    function renderSourceStats() {
      const stats = [...(dataset.sourceStats || [])].sort((a, b) => {
        const aActive = Number(a.jobs) > 0;
        const bActive = Number(b.jobs) > 0;
        if (aActive !== bActive) return aActive ? -1 : 1;
        const byName = String(a.name || a.id || "").localeCompare(String(b.name || b.id || ""), undefined, { sensitivity: "base" });
        if (byName !== 0) return byName;
        return String(a.id || "").localeCompare(String(b.id || ""), undefined, { sensitivity: "base" });
      });
      const bar = document.getElementById("sourceStatsBar");
      const clearBtn = document.getElementById("clearSourceFilterBtn");
      clearBtn.classList.toggle("hidden", filters.source === "all");

      if (!stats.length) {
        bar.innerHTML = `<span class="text-xs text-slate-400 dark:text-slate-600 font-mono">${dataState === "loading" ? "Loading sources…" : "No source data"}</span>`;
        return;
      }

      bar.innerHTML = stats.map(s => {
        const isActive = filters.source === s.id;
        const isZero = s.jobs === 0;
        const base = isActive
          ? "bg-sky-600 text-white border-sky-600"
          : isZero
            ? "bg-slate-100/60 dark:bg-[#0f1117] text-slate-400 dark:text-slate-600 border-slate-200/70 dark:border-[#1e222e] opacity-60 cursor-not-allowed"
            : "bg-slate-50 dark:bg-[#0b0d13] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#262b38] hover:border-sky-500/50 cursor-pointer";
        return `
          <button data-source="${escapeHtml(s.id)}" ${isZero ? "disabled" : ""} class="source-pill inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg border transition-colors ${base}">
            <span>${escapeHtml(s.name)}</span>
            <span class="font-mono text-[11px] ${isActive ? "text-sky-100" : "opacity-75"}">${s.jobs}</span>
          </button>
        `;
      }).join("");

      bar.querySelectorAll(".source-pill:not([disabled])").forEach(btn => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.source;
          filters.source = filters.source === id ? "all" : id;
          currentPage = 1;
          renderAll();
        });
      });
    }

    function renderViewSwitcher() {
      document.querySelectorAll(".view-btn").forEach(btn => {
        const active = btn.dataset.view === activeView;
        btn.className = `view-btn px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-all ${
          active
            ? "bg-white dark:bg-[#0b0d13] text-slate-900 dark:text-white shadow-sm"
            : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
        }`;
      });
    }

    function renderRegionPills() {
      document.querySelectorAll(".region-pill").forEach(btn => {
        const active = btn.dataset.region === filters.region;
        btn.className = `region-pill px-3 py-1 text-xs font-medium rounded-lg border transition-colors ${
          active
            ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100"
            : "bg-slate-50 dark:bg-[#0b0d13] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-[#262b38] hover:border-slate-400 dark:hover:border-slate-600"
        }`;
      });
    }

    function renderTableView(jobs) {
      if (!jobs.length) return renderEmptyState();
      const rows = jobs.map(job => {
        const tags = (job.tags || []).slice(0, 3).map(t =>
          `<span class="px-1.5 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/60">${escapeHtml(t)}</span>`
        ).join("");
        const more = (job.tags || []).length > 3 ? `<span class="text-[10px] font-mono text-slate-400">+${job.tags.length - 3}</span>` : "";

        return `
          <tr data-job-id="${escapeHtml(job.id)}" class="job-row group border-b border-slate-100 dark:border-[#1c202c] hover:bg-slate-50 dark:hover:bg-[#171b26] cursor-pointer transition-colors">
            <td class="py-3 px-4">
              ${jobTitleHtml(job, "div", "font-semibold text-sm text-slate-900 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors")}
              <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2 flex-wrap">
                <span class="font-medium text-slate-700 dark:text-slate-300">${escapeHtml(job.company)}</span>
                <span>•</span>
                <span class="truncate max-w-[260px]">${escapeHtml(job.location || "Unspecified")}</span>
              </div>
            </td>
            <td class="py-3 px-3 whitespace-nowrap">
              <div class="flex items-center gap-1.5">
                ${regionBadge(job.region)}
                ${confidenceBadge(job.regionConfidence)}
                ${employmentTypeBadge(job)}
              </div>
              <div class="flex items-center gap-1 mt-1">
                ${verificationBadge(job)}
                ${remoteBadge(job.remote)}
              </div>
            </td>
            <td class="py-3 px-3 hidden lg:table-cell">
              <div class="flex flex-wrap items-center gap-1">${tags}${more}</div>
            </td>
            <td class="py-3 px-3 hidden md:table-cell whitespace-nowrap text-xs font-mono text-slate-500 dark:text-slate-400">
              ${escapeHtml((job.sources || []).join(", "))}
            </td>
            <td class="py-3 px-3 hidden sm:table-cell whitespace-nowrap text-xs font-mono text-slate-500 dark:text-slate-400">
              ${formatPublishedDisplay(job.publishedAt)}
            </td>
            <td class="py-3 px-3 whitespace-nowrap">
              ${statusSelectHtml(job.id)}
            </td>
          </tr>
        `;
      }).join("");

      return `
        <div class="bg-white dark:bg-[#12151d] border border-slate-200 dark:border-[#222634] rounded-2xl overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="border-b border-slate-200 dark:border-[#222634] bg-slate-50/80 dark:bg-[#0f1219] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th class="py-2.5 px-4">Role & Company</th>
                  <th class="py-2.5 px-3">Region / Flags</th>
                  <th class="py-2.5 px-3 hidden lg:table-cell">Tags</th>
                  <th class="py-2.5 px-3 hidden md:table-cell">Source</th>
                  <th class="py-2.5 px-3 hidden sm:table-cell">Published</th>
                  <th class="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
      `;
    }

    function renderCardsView(jobs) {
      if (!jobs.length) return renderEmptyState();
      const cards = jobs.map(job => {
        const tags = (job.tags || []).slice(0, 5).map(t =>
          `<span class="px-2 py-0.5 text-[10px] font-mono rounded-md bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/60">${escapeHtml(t)}</span>`
        ).join("");
        const more = (job.tags || []).length > 5 ? `<span class="text-[10px] font-mono text-slate-400">+${job.tags.length - 5}</span>` : "";

        return `
          <article data-job-id="${escapeHtml(job.id)}" class="job-card flex flex-col justify-between bg-white dark:bg-[#12151d] border border-slate-200 dark:border-[#222634] hover:border-sky-500/50 rounded-2xl p-4 cursor-pointer transition-all hover:shadow-lg hover:shadow-black/5 dark:hover:shadow-black/30">
            <div class="space-y-3">
              <div class="flex items-start justify-between gap-2">
                <div class="flex flex-wrap items-center gap-1.5">
                  ${regionBadge(job.region)}
                  ${confidenceBadge(job.regionConfidence)}
                  ${verificationBadge(job)}
                  ${remoteBadge(job.remote)}
                  ${employmentTypeBadge(job)}
                </div>
                ${statusSelectHtml(job.id)}
              </div>

              <div>
                ${jobTitleHtml(job, "h3", "font-semibold text-sm leading-snug text-slate-900 dark:text-slate-100")}
                <p class="text-xs font-medium text-slate-600 dark:text-slate-300 mt-1">${escapeHtml(job.company)}</p>
                <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">${escapeHtml(job.location || "Unspecified location")}</p>
              </div>

              <p class="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#0b0d13] border border-slate-100 dark:border-[#1e222e] rounded-lg p-2 leading-relaxed">
                ${escapeHtml(job.eligibilityNote || "No eligibility note.")}
              </p>

              ${tags ? `<div class="flex flex-wrap items-center gap-1">${tags}${more}</div>` : ""}
            </div>

            <div class="flex items-center justify-between pt-3 mt-3 border-t border-slate-100 dark:border-[#1e222e] text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span>${escapeHtml((job.sources || []).join(", "))}</span>
              <span>${formatPublishedDisplay(job.publishedAt)}</span>
            </div>
          </article>
        `;
      }).join("");

      return `<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">${cards}</div>`;
    }

    function renderKanbanView(jobs) {
      const colColors = {
        New: "border-t-slate-400",
        Saved: "border-t-indigo-500",
        Applied: "border-t-sky-500",
        Interview: "border-t-emerald-500",
        Rejected: "border-t-rose-500"
      };

      const columns = STATUSES.map(status => {
        const colJobs = jobs.filter(j => getJobStatus(j.id) === status);
        const items = colJobs.map(job => `
          <div draggable="true" data-job-id="${escapeHtml(job.id)}" class="kanban-card bg-white dark:bg-[#161a24] border border-slate-200 dark:border-[#262b38] hover:border-sky-500/50 rounded-xl p-3 cursor-grab active:cursor-grabbing space-y-2 transition-colors">
            <div class="flex items-center justify-between gap-1.5">
              <div class="flex flex-wrap items-center gap-1">
                ${regionBadge(job.region)}
                ${employmentTypeBadge(job)}
              </div>
              <span title="${escapeHtml(publishedTooltip(job.publishedAt))}" class="text-[10px] font-mono text-slate-400">${escapeHtml(formatRelativeAge(job.publishedAt) || formatDate(job.publishedAt))}</span>
            </div>
            <div>
              ${jobTitleHtml(job, "div", "text-xs font-semibold leading-snug text-slate-900 dark:text-slate-100")}
              <div class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">${escapeHtml(job.company)}</div>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              ${verificationBadge(job)}
              ${remoteBadge(job.remote)}
              ${getJobNotes(job.id) ? `<span class="px-1.5 py-0.5 text-[10px] rounded bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">Note</span>` : ""}
            </div>
          </div>
        `).join("");

        return `
          <div data-kanban-col="${status}" class="kanban-col flex flex-col bg-slate-100/70 dark:bg-[#10131a] border border-slate-200 dark:border-[#222634] border-t-2 ${colColors[status]} rounded-2xl p-2.5 min-w-[260px] max-h-[72vh]">
            <div class="flex items-center justify-between px-1.5 py-1.5 mb-2">
              <span class="text-xs font-bold tracking-wide">${status}</span>
              <span class="px-2 py-0.5 text-[11px] font-mono rounded-full bg-white dark:bg-[#191d28] border border-slate-200 dark:border-[#262b38]">${colJobs.length}</span>
            </div>
            <div class="flex-1 overflow-y-auto space-y-2 pr-0.5">
              ${items || `<div class="text-[11px] text-center text-slate-400 dark:text-slate-600 py-8 border border-dashed border-slate-300/70 dark:border-[#262b38] rounded-xl">Drop job here</div>`}
            </div>
          </div>
        `;
      }).join("");

      return `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 overflow-x-auto pb-2">${columns}</div>`;
    }

    function renderEmptyState() {
      if (dataset.jobs.length === 0) {
        return `
          <div class="bg-white dark:bg-[#12151d] border border-dashed border-slate-300 dark:border-[#262b38] rounded-2xl p-12 text-center">
            <p class="text-sm font-semibold text-slate-700 dark:text-slate-200">No jobs available</p>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">The /jobs endpoint returned no listings. Try refreshing.</p>
          </div>
        `;
      }
      return `
        <div class="bg-white dark:bg-[#12151d] border border-dashed border-slate-300 dark:border-[#262b38] rounded-2xl p-12 text-center">
          <p class="text-sm font-semibold text-slate-700 dark:text-slate-200">No jobs match your current filters</p>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Try clearing your search or switching region/status filters.</p>
        </div>
      `;
    }

    function renderAll() {
      const crawledEl = document.getElementById("lastCrawledText");
      if (dataset.crawledAt) {
        crawledEl.textContent = formatCrawledAt(dataset.crawledAt);
        crawledEl.title = dataset.crawledAt;
      } else {
        crawledEl.textContent = dataState === "loading" ? "Loading…" : "Unavailable";
        crawledEl.removeAttribute("title");
      }
      updateRefreshButton();
      renderKPIs();
      renderSourceStats();
      renderViewSwitcher();
      renderRegionPills();

      const filtered = getFilteredJobs();
      document.getElementById("visibleCount").textContent = filtered.length;
      document.getElementById("totalCount").textContent = dataset.jobs.length;

      const pagination = paginateJobs(filtered);

      const main = document.getElementById("mainContent");
      if (dataState === "loading") {
        main.innerHTML = renderLoadingState();
      } else if (dataState === "error") {
        main.innerHTML = renderErrorState();
      } else if (activeView === "table") {
        main.innerHTML = renderTableView(pagination.pageJobs);
      } else if (activeView === "cards") {
        main.innerHTML = renderCardsView(pagination.pageJobs);
      } else {
        main.innerHTML = renderKanbanView(filtered);
      }

      renderPagination(pagination);
      bindMainEvents();
    }

    function bindMainEvents() {
      const retryBtn = document.querySelector("[data-retry-load]");
      if (retryBtn) retryBtn.addEventListener("click", () => loadJobs({ manual: true }));

      document.querySelectorAll(".status-inline-select").forEach(sel => {
        sel.addEventListener("change", (e) => {
          e.stopPropagation();
          const jobId = sel.dataset.statusJob;
          setJobStatus(jobId, sel.value);
          showToast(`Moved to ${sel.value}`);
        });
      });

      document.querySelectorAll(".job-row, .job-card, .kanban-card").forEach(el => {
        el.addEventListener("click", () => {
          const id = el.dataset.jobId;
          openDrawer(id);
        });
      });

      if (activeView === "kanban") {
        let draggedId = null;
        document.querySelectorAll(".kanban-card").forEach(card => {
          card.addEventListener("dragstart", (e) => {
            draggedId = card.dataset.jobId;
            e.dataTransfer.setData("text/plain", draggedId);
            card.classList.add("opacity-50");
          });
          card.addEventListener("dragend", () => {
            card.classList.remove("opacity-50");
          });
        });

        document.querySelectorAll(".kanban-col").forEach(col => {
          col.addEventListener("dragover", (e) => {
            e.preventDefault();
            col.classList.add("kanban-drag-over");
          });
          col.addEventListener("dragleave", () => {
            col.classList.remove("kanban-drag-over");
          });
          col.addEventListener("drop", (e) => {
            e.preventDefault();
            col.classList.remove("kanban-drag-over");
            const id = e.dataTransfer.getData("text/plain") || draggedId;
            const targetStatus = col.dataset.kanbanCol;
            if (id && targetStatus) {
              setJobStatus(id, targetStatus);
              showToast(`Moved to ${targetStatus}`);
            }
          });
        });
      }
    }

    function openDrawer(jobId) {
      const job = dataset.jobs.find(j => j.id === jobId);
      if (!job) return;
      activeJobId = jobId;

      document.getElementById("drawerTitle").textContent = job.title;
      document.getElementById("drawerCompany").textContent = job.company;
      document.getElementById("drawerLocation").textContent = job.location || "Unspecified";
      const drawerPublished = document.getElementById("drawerPublished");
      if (job.publishedAt) {
        drawerPublished.textContent = formatPublishedText(job.publishedAt);
        drawerPublished.title = publishedTooltip(job.publishedAt);
      } else {
        drawerPublished.textContent = "Not provided";
        drawerPublished.removeAttribute("title");
      }
      document.getElementById("drawerEmploymentType").textContent = job.employmentType || "—";
      document.getElementById("drawerJobId").textContent = job.id;
      document.getElementById("drawerOpenLink").href = safeUrl(job.url);

      document.getElementById("drawerBadges").innerHTML = [
        regionBadge(job.region),
        confidenceBadge(job.regionConfidence),
        verificationBadge(job),
        remoteBadge(job.remote),
        employmentTypeBadge(job)
      ].join("");

      const eligBox = document.getElementById("drawerEligibilityBox");
      if (job.needsVerification) {
        eligBox.className = "rounded-xl p-3.5 border text-xs leading-relaxed bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200";
      } else {
        eligBox.className = "rounded-xl p-3.5 border text-xs leading-relaxed bg-emerald-500/10 border-emerald-500/25 text-emerald-800 dark:text-emerald-200";
      }
      eligBox.textContent = job.eligibilityNote || "No eligibility note provided.";

      const tagsEl = document.getElementById("drawerTags");
      if (job.tags && job.tags.length) {
        tagsEl.innerHTML = job.tags.map(t =>
          `<span class="px-2 py-0.5 text-[11px] font-mono rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">${escapeHtml(t)}</span>`
        ).join("");
      } else {
        tagsEl.innerHTML = `<span class="text-xs text-slate-400">No tags</span>`;
      }

      document.getElementById("drawerStatusSelect").value = getJobStatus(jobId);
      document.getElementById("drawerNotes").value = getJobNotes(jobId);

      const backdrop = document.getElementById("drawerBackdrop");
      const drawer = document.getElementById("detailDrawer");
      backdrop.classList.remove("hidden");
      requestAnimationFrame(() => {
        backdrop.classList.remove("opacity-0");
        drawer.classList.remove("translate-x-full");
      });
    }

    function closeDrawer() {
      const backdrop = document.getElementById("drawerBackdrop");
      const drawer = document.getElementById("detailDrawer");
      backdrop.classList.add("opacity-0");
      drawer.classList.add("translate-x-full");
      setTimeout(() => {
        backdrop.classList.add("hidden");
        activeJobId = null;
      }, 220);
    }

    function exportCsv() {
      if (dataset.jobs.length === 0) {
        showToast("No jobs to export");
        return;
      }
      const headers = ["ID", "Title", "Company", "Region", "Confidence", "Remote", "EmploymentType", "NeedsVerification", "Status", "PublishedAt", "Location", "Sources", "Tags", "Notes", "URL"];
      const rows = dataset.jobs.map(job => {
        const vals = [
          job.id,
          job.title,
          job.company,
          job.region,
          job.regionConfidence,
          job.remote,
          job.employmentType || "",
          job.needsVerification,
          getJobStatus(job.id),
          job.publishedAt || "",
          job.location || "",
          (job.sources || []).join("|"),
          (job.tags || []).join("|"),
          getJobNotes(job.id).replace(/\r?\n/g, " "),
          job.url || ""
        ];
        return vals.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",");
      });

      const csv = [headers.join(","), ...rows].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `remote-jobs-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast("Exported CSV successfully");
    }

    document.querySelectorAll(".view-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        activeView = btn.dataset.view;
        try {
          localStorage.setItem(STORAGE_KEY_VIEW, activeView);
        } catch (e) {
          console.warn("Unable to save view preference", e);
        }
        renderAll();
      });
    });

    document.querySelectorAll(".region-pill").forEach(btn => {
      btn.addEventListener("click", () => {
        filters.region = btn.dataset.region;
        currentPage = 1;
        renderAll();
      });
    });

    document.getElementById("clearSourceFilterBtn").addEventListener("click", () => {
      filters.source = "all";
      currentPage = 1;
      renderAll();
    });

    document.getElementById("searchInput").addEventListener("input", (e) => {
      filters.search = e.target.value;
      currentPage = 1;
      renderAll();
    });

    document.getElementById("statusFilter").addEventListener("change", (e) => {
      filters.status = e.target.value;
      currentPage = 1;
      renderAll();
    });

    document.getElementById("verificationFilter").addEventListener("change", (e) => {
      filters.verification = e.target.value;
      currentPage = 1;
      renderAll();
    });

    document.getElementById("sortSelect").addEventListener("change", (e) => {
      filters.sort = e.target.value;
      currentPage = 1;
      renderAll();
    });

    document.getElementById("remoteOnlyToggle").addEventListener("change", (e) => {
      filters.remoteOnly = e.target.checked;
      currentPage = 1;
      renderAll();
    });

    document.getElementById("pageSizeSelect").addEventListener("change", (e) => {
      const nextSize = Number(e.target.value);
      pageSize = PAGE_SIZE_OPTIONS.includes(nextSize) ? nextSize : 10;
      currentPage = 1;
      renderAll();
    });

    document.getElementById("paginationPrevBtn").addEventListener("click", () => {
      if (currentPage > 1) {
        currentPage -= 1;
        renderAll();
      }
    });

    document.getElementById("paginationNextBtn").addEventListener("click", () => {
      if (currentPage < lastTotalPages) {
        currentPage += 1;
        renderAll();
      }
    });

    document.getElementById("themeToggleBtn").addEventListener("click", () => {
      const isDark = document.documentElement.classList.toggle("dark");
      try {
        localStorage.setItem(STORAGE_KEY_THEME, isDark ? "dark" : "light");
      } catch (e) {
        console.warn("Unable to save theme preference", e);
      }
    });

    document.getElementById("exportCsvBtn").addEventListener("click", exportCsv);

    document.getElementById("refreshJobsBtn").addEventListener("click", () => {
      loadJobs({ manual: true });
    });

    document.getElementById("closeDrawerBtn").addEventListener("click", closeDrawer);
    document.getElementById("drawerBackdrop").addEventListener("click", closeDrawer);
    document.getElementById("drawerStatusSelect").addEventListener("change", (e) => {
      if (!activeJobId) return;
      setJobStatus(activeJobId, e.target.value);
      showToast(`Status updated to ${e.target.value}`);
    });

    let noteTimer = null;
    document.getElementById("drawerNotes").addEventListener("input", (e) => {
      if (!activeJobId) return;
      setJobNotes(activeJobId, e.target.value);
      const ind = document.getElementById("noteSavedIndicator");
      ind.classList.remove("opacity-0");
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => ind.classList.add("opacity-0"), 1200);
    });

    const jsonModal = document.getElementById("jsonModal");
    const jsonInput = document.getElementById("jsonInput");
    const jsonError = document.getElementById("jsonError");

    function openJsonModal() {
      jsonError.classList.add("hidden");
      jsonInput.value = "";
      jsonModal.classList.remove("hidden");
      jsonModal.classList.add("flex");
    }

    function closeJsonModal() {
      jsonModal.classList.add("hidden");
      jsonModal.classList.remove("flex");
    }

    document.getElementById("openJsonModalBtn").addEventListener("click", openJsonModal);
    document.getElementById("closeJsonModalBtn").addEventListener("click", closeJsonModal);
    document.getElementById("cancelJsonModalBtn").addEventListener("click", closeJsonModal);

    document.getElementById("resetDatasetBtn").addEventListener("click", () => {
      closeJsonModal();
      loadJobs({ manual: true });
    });

    document.getElementById("loadJsonConfirmBtn").addEventListener("click", () => {
      try {
        const parsed = JSON.parse(jsonInput.value);
        dataset = normalizeDataset(parsed);
        dataState = "ready";
        dataError = "";
        filters.source = "all";
        currentPage = 1;
        renderAll();
        closeJsonModal();
        showToast(`Loaded ${dataset.jobs.length} jobs`);
      } catch (err) {
        jsonError.textContent = "Invalid JSON: " + err.message;
        jsonError.classList.remove("hidden");
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!jsonModal.classList.contains("hidden")) closeJsonModal();
        else if (activeJobId) closeDrawer();
      }
    });

    renderAll();
    loadJobs();
