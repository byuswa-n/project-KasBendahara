tailwind.config = {
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "sans-serif"],
        display: ["Plus Jakarta Sans", "sans-serif"],
      },
      colors: {
        brand: {
          50: "#ecfdf5",
          100: "#d1fae5",
          500: "#10b981",
          600: "#059669",
          700: "#047857",
          900: "#064e3b",
        },
        campfire: {
          50: "#fff7ed",
          100: "#ffedd5",
          500: "#f97316",
          600: "#ea580c",
        },
      },
    },
  },
};

// =========================================================================
// 1. KONFIGURASI SUPABASE & PIN BENDAHARA
// =========================================================================
const SUPABASE_URL = "https://gdxrniubrtfgqqllqjun.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_vArigRIEZYG1ZLKccMUu9A_3Fjv8sy9";
const TREASURER_PIN = "200647";
// =========================================================================

const STORAGE_KEY = "kas_bendahara_makrab_v1";
const SESSION_PIN_KEY = "kas_bendahara_unlocked";

const isSupabaseConfigured =
  Boolean(SUPABASE_URL) &&
  Boolean(SUPABASE_ANON_KEY) &&
  !SUPABASE_URL.includes("TEMPEL_PROJECT_URL") &&
  !SUPABASE_ANON_KEY.includes("TEMPEL_ANON_PUBLIC");

const db = isSupabaseConfigured
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

const INCOME_CATEGORIES = [
  "Iuran Peserta",
  "Danus / Usaha Dana",
  "Sponsorship / Donasi",
  "Kas Awal Organisasi",
  "Pemasukan Lainnya",
];

const EXPENSE_CATEGORIES = [
  "Villa / Penginapan & Tempat",
  "Konsumsi, BBQ & Minuman",
  "Transportasi & BBM",
  "Perlengkapan, Games & Dekor",
  "Dokumentasi & Banner",
  "P3K & Keamanan",
  "Penarikan Tunai / Pegangan Panitia",
  "Pengeluaran Lainnya",
];

function getDefaultState() {
  return {
    settings: {
      eventTitle: "Makrab Informatika 2026 - Villa Kaliurang",
      duesPerPerson: 150000,
    },
    transactions: [],
    participants: [],
  };
}

let appState = loadLocalState();
let currentTab = "ledger";
let currentLedgerFilter = "all";
let currentParticipantFilter = "all";
let tempUploadedReceiptBase64 = null;
let pendingDeleteTxId = null;
let pendingClearData = false;
let parsedImportRows = [];
let isTreasurerMode =
  !isSupabaseConfigured || sessionStorage.getItem(SESSION_PIN_KEY) === "true";

// --- 2. STORAGE, CLOUD SYNC & FORMATTING HELPERS ---
function loadLocalState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultState();
    return JSON.parse(raw);
  } catch (e) {
    console.error("Gagal memuat state lokal:", e);
    return getDefaultState();
  }
}

function saveLocalState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
  } catch (e) {
    console.warn("LocalStorage penuh:", e);
  }
}

async function loadCloudState(silent = false) {
  if (!db) {
    document.getElementById("configNoticeBanner").classList.remove("hidden");
    updateConnectionAndLockUI();
    renderAll();
    return;
  }

  try {
    const [settingsRes, txRes, partRes] = await Promise.all([
      db.from("settings").select("*").eq("id", 1).maybeSingle(),
      db.from("transactions").select("*").order("date", { ascending: false }),
      db.from("participants").select("*").order("name", { ascending: true }),
    ]);

    if (settingsRes.error) throw settingsRes.error;
    if (txRes.error) throw txRes.error;
    if (partRes.error) throw partRes.error;

    if (settingsRes.data) {
      appState.settings = {
        eventTitle: settingsRes.data.event_title,
        duesPerPerson: Number(settingsRes.data.dues_per_person),
      };
    }

    appState.transactions = (txRes.data || []).map((row) => ({
      id: row.id,
      type: row.type,
      date: row.date,
      title: row.title,
      category: row.category,
      method: row.method,
      amount: Number(row.amount),
      notes: row.notes || "",
      items: Array.isArray(row.items) ? row.items : [],
      receiptImage: row.receipt_image || null,
    }));

    appState.participants = (partRes.data || []).map((row) => ({
      id: row.id,
      name: row.name,
      paid: Number(row.paid),
    }));

    updateConnectionAndLockUI();
    renderAll();
    if (!silent) showToast("Terhubung ke database online Supabase", "🟢");
  } catch (err) {
    console.error("Error memuat data Supabase:", err);
    showToast("Gagal memuat data Supabase. Cek URL/Key atau SQL tabel.", "⚠️");
    updateConnectionAndLockUI();
    renderAll();
  }
}

function subscribeRealtimeChanges() {
  if (!db) return;
  db.channel("kas-makrab-live")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "transactions" },
      () => loadCloudState(true),
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "participants" },
      () => loadCloudState(true),
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "settings" },
      () => loadCloudState(true),
    )
    .subscribe();
}

function updateConnectionAndLockUI() {
  const badge = document.getElementById("dbStatusBadge");
  if (isSupabaseConfigured) {
    badge.textContent = "🟢 Online (Live)";
    badge.className =
      "px-2.5 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 text-xs font-semibold border border-emerald-500/30";
  } else {
    badge.textContent = "🟡 Mode Lokal";
    badge.className =
      "px-2.5 py-1.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-medium border border-slate-700";
  }

  const lockBtn = document.getElementById("treasurerLockBtn");
  const lockIcon = document.getElementById("treasurerLockIcon");
  const lockText = document.getElementById("treasurerLockText");

  if (isTreasurerMode) {
    lockIcon.textContent = "🔓";
    lockText.textContent = "Mode Bendahara";
    lockBtn.className =
      "px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition";
  } else {
    lockIcon.textContent = "🔒";
    lockText.textContent = "Login Bendahara";
    lockBtn.className =
      "px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-xs sm:text-sm font-semibold flex items-center gap-1.5 border border-amber-500/40 transition";
  }

  document.querySelectorAll(".treasurer-only").forEach((el) => {
    if (isTreasurerMode) {
      el.classList.remove("hidden");
    } else {
      el.classList.add("hidden");
    }
  });
}

function toggleTreasurerAccess() {
  if (isTreasurerMode) {
    isTreasurerMode = false;
    sessionStorage.removeItem(SESSION_PIN_KEY);
    updateConnectionAndLockUI();
    renderAll();
    showToast("Beralih ke Mode Publik (Hanya Lihat)", "🔒");
  } else {
    document.getElementById("treasurerPinInput").value = "";
    document.getElementById("pinErrorMsg").classList.add("hidden");
    document.getElementById("pinModal").classList.remove("hidden");
    setTimeout(() => document.getElementById("treasurerPinInput").focus(), 100);
  }
}

function closePinModal() {
  document.getElementById("pinModal").classList.add("hidden");
}

function verifyTreasurerPin(event) {
  event.preventDefault();
  const entered = document.getElementById("treasurerPinInput").value.trim();
  if (entered === String(TREASURER_PIN)) {
    isTreasurerMode = true;
    sessionStorage.setItem(SESSION_PIN_KEY, "true");
    closePinModal();
    updateConnectionAndLockUI();
    renderAll();
    showToast("Akses Bendahara aktif! Silakan kelola catatan.", "🔓");
  } else {
    document.getElementById("pinErrorMsg").classList.remove("hidden");
  }
}

function saveState() {
  saveLocalState();
  renderAll();
}

function formatRupiah(num) {
  return "Rp " + Number(num || 0).toLocaleString("id-ID");
}

function formatDateIndo(dateStr) {
  if (!dateStr) return "-";
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "Mei",
    "Jun",
    "Jul",
    "Agu",
    "Sep",
    "Okt",
    "Nov",
    "Des",
  ];
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  return `${parseInt(parts[2], 10)} ${months[parseInt(parts[1], 10) - 1]} ${parts[0]}`;
}

function escapeHTML(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg, icon = "✓") {
  const toast = document.getElementById("toast");
  document.getElementById("toastMessage").textContent = msg;
  document.getElementById("toastIcon").textContent = icon;
  toast.classList.remove("hidden");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    toast.classList.add("hidden");
  }, 3000);
}

// --- 3. CORE RENDERING ---
function renderAll() {
  renderHeaderAndKPIs();
  renderLedger();
  renderParticipants();
  renderSummary();
}

function renderHeaderAndKPIs() {
  const { eventTitle, duesPerPerson } = appState.settings;
  document.getElementById("eventTitleDisplay").textContent = eventTitle;
  document.getElementById("duesTargetBadge").textContent =
    `Iuran: ${formatRupiah(duesPerPerson)}/org`;
  document.getElementById("participantTargetText").textContent =
    formatRupiah(duesPerPerson);

  let totalIncome = 0;
  let incomeCount = 0;
  let totalExpense = 0;
  let expenseCount = 0;

  appState.transactions.forEach((tx) => {
    if (tx.type === "income") {
      totalIncome += Number(tx.amount);
      incomeCount++;
    } else {
      totalExpense += Number(tx.amount);
      expenseCount++;
    }
  });

  const balance = totalIncome - totalExpense;
  const balanceEl = document.getElementById("kpiBalance");
  balanceEl.textContent = formatRupiah(balance);
  balanceEl.className = `font-display text-2xl sm:text-3xl font-extrabold tracking-tight ${balance < 0 ? "text-rose-400" : "text-white"}`;

  document.getElementById("kpiIncome").textContent = formatRupiah(totalIncome);
  document.getElementById("kpiIncomeSub").textContent =
    `Dari ${incomeCount} catatan pemasukan`;

  document.getElementById("kpiExpense").textContent =
    formatRupiah(totalExpense);
  document.getElementById("kpiExpenseSub").textContent =
    `Dari ${expenseCount} penarikan & belanja`;

  const totalParticipants = appState.participants.length;
  const paidParticipants = appState.participants.filter(
    (p) => Number(p.paid) >= Number(duesPerPerson),
  ).length;
  const pct =
    totalParticipants > 0
      ? Math.round((paidParticipants / totalParticipants) * 100)
      : 0;

  document.getElementById("kpiPaidCount").textContent =
    `${paidParticipants}/${totalParticipants}`;
  document.getElementById("kpiPaidPercent").textContent = `${pct}%`;
  document.getElementById("kpiPaidBar").style.width = `${pct}%`;
}

// --- 4. TAB 1: BUKU KAS & BELANJA ---
function setLedgerFilter(filter) {
  currentLedgerFilter = filter;
  document.querySelectorAll(".filter-chip").forEach((btn) => {
    btn.className =
      "filter-chip px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition";
  });
  const active = document.getElementById(`filter-${filter}`);
  if (active) {
    active.className =
      "filter-chip px-3.5 py-1.5 rounded-full text-xs font-semibold bg-slate-900 text-white transition";
  }
  renderLedger();
}

function renderLedger() {
  const container = document.getElementById("transactionsContainer");
  const query = (document.getElementById("ledgerSearch").value || "")
    .toLowerCase()
    .trim();

  const filtered = appState.transactions
    .filter((tx) => {
      if (currentLedgerFilter !== "all" && tx.type !== currentLedgerFilter)
        return false;
      if (!query) return true;
      const matchTitle = tx.title.toLowerCase().includes(query);
      const matchCat = tx.category.toLowerCase().includes(query);
      const matchNotes = (tx.notes || "").toLowerCase().includes(query);
      const matchItems = (tx.items || []).some((item) =>
        item.name.toLowerCase().includes(query),
      );
      return matchTitle || matchCat || matchNotes || matchItems;
    })
    .sort((a, b) => new Date(b.date) - new Date(a.date));

  if (filtered.length === 0) {
    container.innerHTML = `
              <div class="bg-white rounded-2xl p-10 text-center border border-slate-200/80">
                  <div class="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                      <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
                  </div>
                  <h3 class="font-display font-bold text-slate-800">Belum ada catatan transaksi</h3>
                  <p class="text-xs text-slate-500 mt-1">Klik tombol "+ Uang Masuk" atau "- Penarikan / Belanja" di atas untuk mulai mencatat.</p>
              </div>
          `;
    return;
  }

  container.innerHTML = filtered
    .map((tx) => {
      const isIncome = tx.type === "income";
      const hasItems = tx.items && tx.items.length > 0;
      const hasPhoto = Boolean(tx.receiptImage);
      const isDriveLink =
        hasPhoto && tx.receiptImage.includes("drive.google.com");

      let itemsHTML = "";
      if (hasItems) {
        const badges = tx.items
          .map(
            (it) =>
              `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium">
                      <span>${escapeHTML(it.name)}</span>
                      <span class="text-slate-400">(${it.qty}x)</span>
                  </span>`,
          )
          .join("");
        itemsHTML = `
                  <div class="mt-3 pt-3 border-t border-slate-100">
                      <div class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">Rincian Dibeli:</div>
                      <div class="flex flex-wrap gap-1.5">${badges}</div>
                  </div>
              `;
      }

      return `
              <div class="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs hover:border-slate-300 transition">
                  <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div class="flex items-start gap-3.5 min-w-0">
                          <div class="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center ${isIncome ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"}">
                              ${
                                isIncome
                                  ? '<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M7 11l5-5m0 0l5 5m-5-5v12"/></svg>'
                                  : '<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/></svg>'
                              }
                          </div>

                          <div class="min-w-0 flex-1">
                              <div class="flex flex-wrap items-center gap-2">
                                  <span class="text-xs font-semibold px-2.5 py-0.5 rounded-full ${isIncome ? "bg-emerald-100/80 text-emerald-800" : "bg-rose-100/80 text-rose-800"}">
                                      ${escapeHTML(tx.category)}
                                  </span>
                                  <span class="text-xs text-slate-400">${formatDateIndo(tx.date)}</span>
                                  <span class="text-xs text-slate-400">• ${escapeHTML(tx.method)}</span>
                              </div>
                              <h3 class="font-display font-bold text-base text-slate-900 mt-1">${escapeHTML(tx.title)}</h3>
                              ${tx.notes ? `<p class="text-xs text-slate-500 mt-0.5">${escapeHTML(tx.notes)}</p>` : ""}
                          </div>
                      </div>

                      <div class="flex sm:flex-col items-center sm:items-end justify-between gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 shrink-0">
                          <div class="font-display font-extrabold text-base sm:text-lg ${isIncome ? "text-emerald-600" : "text-rose-600"}">
                              ${isIncome ? "+" : "-"} ${formatRupiah(tx.amount)}
                          </div>

                          <div class="flex items-center gap-1.5">
                              <button onclick="openDetailModal('${tx.id}')" class="px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${hasPhoto ? "bg-sky-50 text-sky-700 hover:bg-sky-100 border border-sky-200" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}">
                                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
                                  <span>${isDriveLink ? "Bukti Drive" : hasPhoto ? "Foto Bukti" : "Detail & Struk"}</span>
                              </button>
                              ${
                                isTreasurerMode
                                  ? `
                              <button onclick="editTransaction('${tx.id}')" title="Edit" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition">
                                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
                              </button>
                              <button onclick="confirmDeleteTransaction('${tx.id}', this)" title="Hapus" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition">
                                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                              </button>
                              `
                                  : ""
                              }
                          </div>
                      </div>
                  </div>
                  ${itemsHTML}
              </div>
          `;
    })
    .join("");
}

// --- 5. TRANSACTION MODAL (ADD / EDIT / ITEMIZED LIST / RECEIPT UPLOAD) ---
function openTransactionModal(type = "income", editTx = null) {
  const modal = document.getElementById("transactionModal");
  const form = document.getElementById("transactionForm");
  form.reset();

  tempUploadedReceiptBase64 = null;
  document.getElementById("receiptPreviewBox").classList.add("hidden");
  document.getElementById("removeReceiptBtn").classList.add("hidden");
  document.getElementById("receiptFileLabel").textContent =
    "Pilih Foto Struk / Bukti Transfer";
  document.getElementById("itemsListContainer").innerHTML = "";

  if (editTx) {
    document.getElementById("txId").value = editTx.id;
    setTxFormType(editTx.type);
    document.getElementById("txDate").value = editTx.date;
    document.getElementById("txMethod").value = editTx.method;
    document.getElementById("txTitle").value = editTx.title;
    document.getElementById("txCategory").value = editTx.category;
    document.getElementById("txAmount").value = editTx.amount;
    document.getElementById("txNotes").value = editTx.notes || "";

    if (editTx.items && editTx.items.length > 0) {
      editTx.items.forEach((item) =>
        addItemRow(item.name, item.qty, item.price),
      );
    }

    if (editTx.receiptImage) {
      tempUploadedReceiptBase64 = editTx.receiptImage;
      if (!editTx.receiptImage.includes("drive.google.com")) {
        document.getElementById("receiptPreviewImg").src = editTx.receiptImage;
        document.getElementById("receiptPreviewBox").classList.remove("hidden");
      }
      document.getElementById("removeReceiptBtn").classList.remove("hidden");
      document.getElementById("receiptFileLabel").textContent =
        "Ganti Foto Bukti";
    }
  } else {
    document.getElementById("txId").value = "";
    setTxFormType(type);
    document.getElementById("txDate").value = new Date()
      .toISOString()
      .split("T")[0];
    if (type === "expense") {
      addItemRow();
    }
  }

  modal.classList.remove("hidden");
}

function closeTransactionModal() {
  document.getElementById("transactionModal").classList.add("hidden");
}

function setTxFormType(type) {
  document.getElementById("txType").value = type;
  const isIncome = type === "income";

  document.getElementById("txModalTitle").textContent = isIncome
    ? "Catat Uang Masuk"
    : "Catat Penarikan / Belanja";
  document.getElementById("txModalBadge").className =
    `w-3 h-3 rounded-full ${isIncome ? "bg-emerald-500" : "bg-rose-500"}`;

  document.getElementById("btnTypeIncome").className = isIncome
    ? "py-2 rounded-lg text-xs sm:text-sm font-bold transition bg-emerald-600 text-white shadow-xs"
    : "py-2 rounded-lg text-xs sm:text-sm font-bold transition text-slate-600 hover:text-slate-900";

  document.getElementById("btnTypeExpense").className = !isIncome
    ? "py-2 rounded-lg text-xs sm:text-sm font-bold transition bg-rose-600 text-white shadow-xs"
    : "py-2 rounded-lg text-xs sm:text-sm font-bold transition text-slate-600 hover:text-slate-900";

  const catSelect = document.getElementById("txCategory");
  const cats = isIncome ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  catSelect.innerHTML = cats
    .map((c) => `<option value="${c}">${c}</option>`)
    .join("");

  const expenseSection = document.getElementById("expenseItemsSection");
  if (isIncome) {
    expenseSection.classList.add("hidden");
    document.getElementById("txTitle").placeholder =
      "Contoh: Iuran Peserta 5 Orang / Hasil Danus";
  } else {
    expenseSection.classList.remove("hidden");
    document.getElementById("txTitle").placeholder =
      "Contoh: Belanja Bahan BBQ / Tarik Tunai Kas";
  }
  recalculateItemsTotal();
}

function addItemRow(name = "", qty = 1, price = "") {
  const container = document.getElementById("itemsListContainer");
  const row = document.createElement("div");
  row.className =
    "item-row grid grid-cols-12 gap-2 items-center bg-white p-2 rounded-xl border border-rose-200/70";
  row.innerHTML = `
          <input type="text" placeholder="Nama barang (mis: Arang)" value="${escapeHTML(name)}" class="item-name col-span-5 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-rose-500">
          <input type="number" min="1" placeholder="Qty" value="${qty}" oninput="recalculateItemsTotal()" class="item-qty col-span-2 px-2 py-1.5 text-xs text-center bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-rose-500">
          <input type="number" min="0" placeholder="Harga satuan" value="${price}" oninput="recalculateItemsTotal()" class="item-price col-span-4 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-rose-500">
          <button type="button" onclick="this.parentElement.remove(); recalculateItemsTotal();" class="col-span-1 text-slate-400 hover:text-rose-600 flex justify-center">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
      `;
  container.appendChild(row);
}

function recalculateItemsTotal() {
  const type = document.getElementById("txType").value;
  const amountInput = document.getElementById("txAmount");
  const hint = document.getElementById("amountHint");

  if (type !== "expense") {
    hint.classList.add("hidden");
    return;
  }

  const rows = document.querySelectorAll("#itemsListContainer .item-row");
  let sum = 0;
  let hasValidItem = false;

  rows.forEach((row) => {
    const name = row.querySelector(".item-name").value.trim();
    const qty = Number(row.querySelector(".item-qty").value) || 0;
    const price = Number(row.querySelector(".item-price").value) || 0;
    if (name && price > 0) {
      sum += qty * price;
      hasValidItem = true;
    }
  });

  if (hasValidItem) {
    amountInput.value = sum;
    hint.classList.remove("hidden");
  } else {
    hint.classList.add("hidden");
  }
}

function handleReceiptUpload(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function (e) {
    const img = new Image();
    img.onload = function () {
      const canvas = document.createElement("canvas");
      const MAX_WIDTH = 700;
      let width = img.width;
      let height = img.height;

      if (width > MAX_WIDTH) {
        height = Math.round((height * MAX_WIDTH) / width);
        width = MAX_WIDTH;
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);

      tempUploadedReceiptBase64 = canvas.toDataURL("image/jpeg", 0.72);
      document.getElementById("receiptPreviewImg").src =
        tempUploadedReceiptBase64;
      document.getElementById("receiptPreviewBox").classList.remove("hidden");
      document.getElementById("removeReceiptBtn").classList.remove("hidden");
      document.getElementById("receiptFileLabel").textContent = file.name;
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function clearUploadedReceipt() {
  tempUploadedReceiptBase64 = null;
  document.getElementById("txReceiptInput").value = "";
  document.getElementById("receiptPreviewBox").classList.add("hidden");
  document.getElementById("removeReceiptBtn").classList.add("hidden");
  document.getElementById("receiptFileLabel").textContent =
    "Pilih Foto Struk / Bukti Transfer";
}

async function uploadReceiptToStorage(dataUrl) {
  if (!db || !dataUrl || !dataUrl.startsWith("data:image")) return dataUrl;
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const fileName = `struk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;

    const { error: uploadError } = await db.storage
      .from("bukti-struk")
      .upload(fileName, blob, {
        contentType: "image/jpeg",
        upsert: false,
      });

    if (uploadError) throw uploadError;

    const { data: urlData } = db.storage
      .from("bukti-struk")
      .getPublicUrl(fileName);
    return urlData.publicUrl;
  } catch (err) {
    console.warn(
      "Gagal upload ke bucket Supabase Storage, menyimpan fallback:",
      err,
    );
    showToast("Bucket bukti-struk belum publik, foto disimpan fallback.", "⚠️");
    return dataUrl;
  }
}

async function saveTransaction(event) {
  event.preventDefault();
  const id = document.getElementById("txId").value;
  const type = document.getElementById("txType").value;
  const date = document.getElementById("txDate").value;
  const method = document.getElementById("txMethod").value;
  const title = document.getElementById("txTitle").value.trim();
  const category = document.getElementById("txCategory").value;
  const amount = Number(document.getElementById("txAmount").value);
  const notes = document.getElementById("txNotes").value.trim();

  const items = [];
  if (type === "expense") {
    document
      .querySelectorAll("#itemsListContainer .item-row")
      .forEach((row) => {
        const name = row.querySelector(".item-name").value.trim();
        const qty = Number(row.querySelector(".item-qty").value) || 1;
        const price = Number(row.querySelector(".item-price").value) || 0;
        if (name) {
          items.push({ name, qty, price });
        }
      });
  }

  showToast("Menyimpan catatan...", "⏳");
  const finalReceiptUrl = await uploadReceiptToStorage(
    tempUploadedReceiptBase64,
  );

  if (db) {
    const payload = {
      id: id || "tx-" + Date.now(),
      type,
      date,
      method,
      title,
      category,
      amount,
      notes,
      items,
      receipt_image: finalReceiptUrl,
    };

    const { error } = id
      ? await db.from("transactions").update(payload).eq("id", id)
      : await db.from("transactions").insert([payload]);

    if (error) {
      console.error("Supabase saveTransaction error:", error);
      showToast("Gagal menyimpan ke Supabase: " + error.message, "⚠️");
      return;
    }

    closeTransactionModal();
    await loadCloudState(true);
    showToast(
      id
        ? "Catatan transaksi diperbarui!"
        : "Berhasil tersimpan ke database online!",
    );
    return;
  }

  if (id) {
    const idx = appState.transactions.findIndex((t) => t.id === id);
    if (idx !== -1) {
      appState.transactions[idx] = {
        ...appState.transactions[idx],
        type,
        date,
        method,
        title,
        category,
        amount,
        notes,
        items,
        receiptImage: finalReceiptUrl,
      };
    }
    showToast("Catatan transaksi diperbarui");
  } else {
    appState.transactions.unshift({
      id: "tx-" + Date.now(),
      type,
      date,
      method,
      title,
      category,
      amount,
      notes,
      items,
      receiptType: finalReceiptUrl ? "photo" : "digital",
      receiptImage: finalReceiptUrl,
    });
    showToast(
      type === "income"
        ? "Uang masuk berhasil dicatat!"
        : "Pengeluaran berhasil dicatat!",
    );
  }

  closeTransactionModal();
  saveState();
}

function editTransaction(id) {
  if (!isTreasurerMode) return;
  const tx = appState.transactions.find((t) => t.id === id);
  if (tx) openTransactionModal(tx.type, tx);
}

async function confirmDeleteTransaction(id, btnEl) {
  if (!isTreasurerMode) return;
  if (pendingDeleteTxId === id) {
    pendingDeleteTxId = null;
    if (db) {
      const { error } = await db.from("transactions").delete().eq("id", id);
      if (error) {
        showToast("Gagal menghapus di Supabase: " + error.message, "⚠️");
        return;
      }
      await loadCloudState(true);
      showToast("Transaksi dihapus dari database", "🗑️");
    } else {
      appState.transactions = appState.transactions.filter((t) => t.id !== id);
      saveState();
      showToast("Transaksi dihapus", "🗑️");
    }
  } else {
    pendingDeleteTxId = id;
    btnEl.classList.add("bg-rose-600", "text-white");
    showToast("Klik ikon hapus sekali lagi untuk mengonfirmasi", "⚠️");
    setTimeout(() => {
      if (pendingDeleteTxId === id) {
        pendingDeleteTxId = null;
        btnEl.classList.remove("bg-rose-600", "text-white");
      }
    }, 3000);
  }
}

// --- 6. MODAL DETAIL & BUKTI STRUK ---
function openDetailModal(id) {
  const tx = appState.transactions.find((t) => t.id === id);
  if (!tx) return;

  const isIncome = tx.type === "income";
  const content = document.getElementById("detailModalContent");

  let itemsTable = "";
  if (tx.items && tx.items.length > 0) {
    const rows = tx.items
      .map(
        (it) => `
              <tr class="border-b border-dashed border-slate-200 text-xs">
                  <td class="py-2 text-slate-800 font-medium">${escapeHTML(it.name)}</td>
                  <td class="py-2 text-center text-slate-500">${it.qty}x</td>
                  <td class="py-2 text-right text-slate-600">${formatRupiah(it.price)}</td>
                  <td class="py-2 text-right font-semibold text-slate-900">${formatRupiah(it.qty * it.price)}</td>
              </tr>
          `,
      )
      .join("");

    itemsTable = `
              <div class="mt-4">
                  <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">Rincian Item Belanja</div>
                  <table class="w-full">
                      <thead>
                          <tr class="border-b border-slate-300 text-[11px] text-slate-500">
                              <th class="pb-1 text-left">Barang</th>
                              <th class="pb-1 text-center">Qty</th>
                              <th class="pb-1 text-right">Harga</th>
                              <th class="pb-1 text-right">Subtotal</th>
                          </tr>
                      </thead>
                      <tbody>${rows}</tbody>
                  </table>
              </div>
          `;
  }

  let receiptVisual = "";
  if (tx.receiptImage && tx.receiptImage.includes("drive.google.com")) {
    const driveMatch = tx.receiptImage.match(/[?&]id=([^&]+)|\/d\/([^\/]+)/);
    const driveId = driveMatch ? driveMatch[1] || driveMatch[2] : null;
    const thumbUrl = driveId
      ? `https://drive.google.com/thumbnail?id=${driveId}&sz=w800`
      : "";

    receiptVisual = `
              <div class="space-y-2.5">
                  <div class="text-xs font-bold text-slate-700">🔗 Bukti Pembayaran (Google Drive):</div>
                  ${
                    thumbUrl
                      ? `<div class="rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 flex justify-center">
                           <img src="${thumbUrl}" alt="Preview Bukti Drive" onerror="this.parentElement.style.display='none'" class="max-h-72 object-contain">
                         </div>`
                      : ""
                  }
                  <a href="${escapeHTML(tx.receiptImage)}" target="_blank" rel="noopener noreferrer" class="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-xs transition">
                      <span>Buka File Bukti di Google Drive</span>
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/></svg>
                  </a>
              </div>
          `;
  } else if (tx.receiptImage) {
    receiptVisual = `
              <div class="space-y-2">
                  <div class="text-xs font-bold text-slate-700">📸 Foto Bukti Lampiran:</div>
                  <div class="rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 flex justify-center">
                      <img src="${tx.receiptImage}" alt="Bukti Transaksi" class="max-h-80 object-contain">
                  </div>
              </div>
          `;
  } else {
    receiptVisual = `
              <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center justify-between">
                  <span>Belum ada foto struk fisik yang diunggah.</span>
                  ${isTreasurerMode ? `<button onclick="closeDetailModal(); editTransaction('${tx.id}')" class="underline font-bold">Upload Foto</button>` : ""}
              </div>
          `;
  }

  content.innerHTML = `
          <div class="receipt-paper bg-slate-50 border border-slate-200 rounded-2xl p-5 shadow-inner">
              <div class="text-center border-b border-dashed border-slate-300 pb-3">
                  <div class="text-[11px] font-bold uppercase tracking-widest text-slate-400">Bukti Kas Digital • ${escapeHTML(appState.settings.eventTitle)}</div>
                  <div class="font-display font-extrabold text-xl mt-1 ${isIncome ? "text-emerald-600" : "text-rose-600"}">
                      ${isIncome ? "UANG MASUK" : "PENGELUARAN / BELANJA"}
                  </div>
                  <div class="text-xs text-slate-500 mt-0.5">${formatDateIndo(tx.date)} • ${escapeHTML(tx.method)}</div>
              </div>

              <div class="py-3 space-y-1.5 text-xs border-b border-dashed border-slate-300">
                  <div class="flex justify-between">
                      <span class="text-slate-500">Keterangan:</span>
                      <span class="font-bold text-slate-900 text-right">${escapeHTML(tx.title)}</span>
                  </div>
                  <div class="flex justify-between">
                      <span class="text-slate-500">Kategori:</span>
                      <span class="font-semibold text-slate-700">${escapeHTML(tx.category)}</span>
                  </div>
                  ${
                    tx.notes
                      ? `
                  <div class="flex justify-between gap-4">
                      <span class="text-slate-500 shrink-0">Catatan:</span>
                      <span class="text-slate-700 text-right">${escapeHTML(tx.notes)}</span>
                  </div>`
                      : ""
                  }
              </div>

              ${itemsTable}

              <div class="pt-3 mt-2 flex items-center justify-between">
                  <span class="text-xs font-bold uppercase text-slate-600">Total Nominal</span>
                  <span class="font-display font-extrabold text-xl text-slate-900">${formatRupiah(tx.amount)}</span>
              </div>
          </div>

          ${receiptVisual}
      `;

  document.getElementById("detailModal").classList.remove("hidden");
}

function closeDetailModal() {
  document.getElementById("detailModal").classList.add("hidden");
}

// --- 7. TAB 2: CHECKLIST IURAN PESERTA & IMPORT SPREADSHEET ---
function openImportSheetModal() {
  if (!isTreasurerMode) return;
  document.getElementById("sheetPasteInput").value = "";
  document.getElementById("importPreviewSection").classList.add("hidden");
  document.getElementById("btnConfirmImport").disabled = true;
  parsedImportRows = [];
  document.getElementById("importSheetModal").classList.remove("hidden");
  setTimeout(() => document.getElementById("sheetPasteInput").focus(), 100);
}

function closeImportSheetModal() {
  document.getElementById("importSheetModal").classList.add("hidden");
}

function parseIndoTimestampToISO(ts) {
  if (!ts) return new Date().toISOString().split("T")[0];
  const match = ts.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (match) {
    const day = match[1].padStart(2, "0");
    const month = match[2].padStart(2, "0");
    const year = match[3];
    return `${year}-${month}-${day}`;
  }
  const isoMatch = ts.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
  }
  return new Date().toISOString().split("T")[0];
}

function previewSpreadsheetImport() {
  const raw = document.getElementById("sheetPasteInput").value;
  const statusMode = document.getElementById("importPayStatus").value;
  const skipDuplicates = document.getElementById(
    "importSkipDuplicates",
  ).checked;

  document
    .getElementById("importAutoLedgerWrapper")
    .classList.toggle("hidden", statusMode !== "paid");

  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) {
    document.getElementById("importPreviewSection").classList.add("hidden");
    document.getElementById("btnConfirmImport").disabled = true;
    parsedImportRows = [];
    return;
  }

  const existingNames = new Set(
    appState.participants.map((p) => p.name.toLowerCase().trim()),
  );
  const seenBatchNames = new Set();
  const todayISO = new Date().toISOString().split("T")[0];
  const datePattern = /^(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{1,2}-\d{1,2})/;

  const rows = [];

  lines.forEach((line) => {
    const cols = line.split("\t").map((c) => c.trim());
    const lowerCols = cols.map((c) => c.toLowerCase());

    // Lewati baris header jika ikut ter-copy
    if (
      lowerCols.includes("timestamp") ||
      lowerCols.includes("nama") ||
      lowerCols.includes("nama lengkap")
    ) {
      return;
    }

    let date = todayISO;
    let name = "";
    let nim = "";
    let receiptUrl = "";

    if (cols.length >= 4) {
      if (datePattern.test(cols[0])) {
        date = parseIndoTimestampToISO(cols[0]);
        name = cols[1] || "";
        nim = cols[2] || "";
        receiptUrl =
          cols.slice(3).find((c) => c.startsWith("http")) || cols[3] || "";
      } else {
        name = cols[0] || "";
        nim = cols[1] || "";
        receiptUrl = cols.find((c) => c.startsWith("http")) || "";
      }
    } else if (cols.length === 3) {
      if (datePattern.test(cols[0])) {
        date = parseIndoTimestampToISO(cols[0]);
        name = cols[1] || "";
        if (cols[2].startsWith("http")) receiptUrl = cols[2];
        else nim = cols[2];
      } else {
        name = cols[0] || "";
        nim = cols[1] || "";
        if (cols[2].startsWith("http")) receiptUrl = cols[2];
      }
    } else if (cols.length === 2) {
      if (datePattern.test(cols[0])) {
        date = parseIndoTimestampToISO(cols[0]);
        name = cols[1] || "";
      } else {
        name = cols[0] || "";
        if (cols[1].startsWith("http")) receiptUrl = cols[1];
        else nim = cols[1];
      }
    } else {
      name = cols[0] || "";
    }

    name = name.trim();
    if (!name) return;

    const normName = name.toLowerCase();
    const isDuplicate =
      existingNames.has(normName) || seenBatchNames.has(normName);
    if (!isDuplicate) {
      seenBatchNames.add(normName);
    }

    rows.push({
      name,
      nim,
      date,
      receiptUrl,
      isDuplicate,
      willImport: skipDuplicates ? !isDuplicate : true,
    });
  });

  parsedImportRows = rows;
  const readyCount = rows.filter((r) => r.willImport).length;
  const skippedCount = rows.length - readyCount;

  document.getElementById("importPreviewSection").classList.remove("hidden");
  document.getElementById("importPreviewSummary").textContent =
    `${readyCount} siap diimport` +
    (skippedCount > 0 ? ` (${skippedCount} dilewati)` : "");

  document.getElementById("btnConfirmImport").disabled = readyCount === 0;
  document.getElementById("btnConfirmImport").textContent =
    readyCount > 0
      ? `Import ${readyCount} Peserta Sekarang`
      : "Import Peserta Sekarang";

  document.getElementById("importPreviewBody").innerHTML = rows
    .map(
      (r) => `
      <tr class="${r.willImport ? "bg-white" : "bg-slate-50 opacity-55"}">
        <td class="py-2 px-3 font-semibold text-slate-900">${escapeHTML(r.name)}</td>
        <td class="py-2 px-3 text-slate-600">${escapeHTML(r.nim || "-")}</td>
        <td class="py-2 px-3 text-slate-500">${formatDateIndo(r.date)}</td>
        <td class="py-2 px-3">${r.receiptUrl ? '<span class="text-sky-600 font-semibold">Ada Link</span>' : '<span class="text-slate-400">-</span>'}</td>
        <td class="py-2 px-3 text-right">
          ${
            r.willImport
              ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[11px]">Baru</span>'
              : '<span class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 font-semibold text-[11px]">Sudah Ada</span>'
          }
        </td>
      </tr>
    `,
    )
    .join("");
}

async function executeSpreadsheetImport() {
  if (!isTreasurerMode) return;
  const toImport = parsedImportRows.filter((r) => r.willImport);
  if (toImport.length === 0) return;

  const statusMode = document.getElementById("importPayStatus").value;
  const method = document.getElementById("importPayMethod").value;
  const autoLedger =
    statusMode === "paid" &&
    document.getElementById("importAutoLedger").checked;
  const targetDues = Number(appState.settings.duesPerPerson);
  const paidAmount = statusMode === "paid" ? targetDues : 0;

  const now = Date.now();
  const newParticipants = toImport.map((r, i) => ({
    id: `p-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`,
    name: r.name,
    paid: paidAmount,
  }));

  const newTransactions = autoLedger
    ? toImport.map((r, i) => ({
        id: `tx-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        type: "income",
        date: r.date,
        title: `Iuran Makrab - ${r.name} (Lunas)`,
        category: "Iuran Peserta",
        method,
        amount: targetDues,
        notes: r.nim
          ? `NIM: ${r.nim} • Import dari Spreadsheet`
          : "Import dari Spreadsheet",
        items: [],
        receipt_image: r.receiptUrl || null,
      }))
    : [];

  showToast(`Mengimport ${toImport.length} peserta...`, "⏳");

  if (db) {
    const { error: partErr } = await db
      .from("participants")
      .insert(newParticipants);

    if (partErr) {
      showToast("Gagal import peserta: " + partErr.message, "⚠️");
      return;
    }

    if (newTransactions.length > 0) {
      const { error: txErr } = await db
        .from("transactions")
        .insert(newTransactions);
      if (txErr) {
        showToast(
          "Peserta masuk, tapi gagal catat ke Buku Kas: " + txErr.message,
          "⚠️",
        );
      }
    }

    closeImportSheetModal();
    await loadCloudState(true);
    showToast(
      `${toImport.length} peserta berhasil diimport ke database online!`,
    );
    return;
  }

  appState.participants.push(...newParticipants);
  if (newTransactions.length > 0) {
    const localTxs = newTransactions.map((t) => ({
      ...t,
      receiptType: t.receipt_image ? "photo" : "digital",
      receiptImage: t.receipt_image,
    }));
    appState.transactions.unshift(...localTxs);
  }

  closeImportSheetModal();
  saveState();
  showToast(`${toImport.length} peserta berhasil diimport!`);
}

function setParticipantFilter(filter) {
  currentParticipantFilter = filter;
  document.querySelectorAll(".pfilter-chip").forEach((btn) => {
    btn.className =
      "pfilter-chip px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white text-slate-600 border border-slate-200 transition";
  });
  const active = document.getElementById(`pfilter-${filter}`);
  if (active)
    active.className =
      "pfilter-chip px-3.5 py-1.5 rounded-full text-xs font-semibold bg-slate-900 text-white transition";
  renderParticipants();
}

async function addParticipant(event) {
  event.preventDefault();
  if (!isTreasurerMode) return;
  const input = document.getElementById("newParticipantName");
  const name = input.value.trim();
  if (!name) return;

  const newParticipant = {
    id: "p-" + Date.now(),
    name,
    paid: 0,
  };

  if (db) {
    const { error } = await db.from("participants").insert([newParticipant]);
    if (error) {
      showToast("Gagal menambah peserta: " + error.message, "⚠️");
      return;
    }
    input.value = "";
    await loadCloudState(true);
    showToast(`${name} ditambahkan ke daftar online`);
    return;
  }

  appState.participants.push(newParticipant);
  input.value = "";
  saveState();
  showToast(`${name} ditambahkan ke daftar peserta`);
}

function renderParticipants() {
  const tbody = document.getElementById("participantsTableBody");
  const target = Number(appState.settings.duesPerPerson);

  const filtered = appState.participants.filter((p) => {
    const paid = Number(p.paid);
    if (currentParticipantFilter === "paid") return paid >= target;
    if (currentParticipantFilter === "partial")
      return paid > 0 && paid < target;
    if (currentParticipantFilter === "unpaid") return paid === 0;
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-xs text-slate-400">Tidak ada peserta pada filter ini.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((p, index) => {
      const paid = Number(p.paid);
      const remaining = Math.max(0, target - paid);
      let badge = "";
      if (paid >= target) {
        badge = `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">✅ Lunas</span>`;
      } else if (paid > 0) {
        badge = `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800">⏳ Cicil</span>`;
      } else {
        badge = `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800">❌ Belum</span>`;
      }

      return `
              <tr class="hover:bg-slate-50/80 transition">
                  <td class="py-3.5 px-4 text-slate-400 font-medium">${index + 1}</td>
                  <td class="py-3.5 px-4 font-semibold text-slate-900">${escapeHTML(p.name)}</td>
                  <td class="py-3.5 px-4">${badge}</td>
                  <td class="py-3.5 px-4 font-bold text-emerald-600">${formatRupiah(paid)}</td>
                  <td class="py-3.5 px-4 text-slate-500">${remaining > 0 ? formatRupiah(remaining) : "-"}</td>
                  <td class="py-3.5 px-4 text-right space-x-1 whitespace-nowrap">
                      ${
                        isTreasurerMode
                          ? `
                          ${
                            remaining > 0
                              ? `<button onclick="openPayDuesModal('${p.id}')" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition">+ Bayar</button>`
                              : `<button onclick="resetParticipantPayment('${p.id}')" class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-medium transition">Reset</button>`
                          }
                          <button onclick="removeParticipant('${p.id}')" title="Hapus Peserta" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition">
                              <svg class="w-4 h-4 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
                          </button>
                      `
                          : `<span class="text-xs text-slate-400 italic">${remaining === 0 ? "Terkonfirmasi" : "Menunggu"}</span>`
                      }
                  </td>
              </tr>
          `;
    })
    .join("");
}

function openPayDuesModal(participantId) {
  if (!isTreasurerMode) return;
  const p = appState.participants.find((item) => item.id === participantId);
  if (!p) return;

  const target = Number(appState.settings.duesPerPerson);
  const remaining = Math.max(0, target - Number(p.paid));

  document.getElementById("payParticipantId").value = p.id;
  document.getElementById("payParticipantName").textContent = p.name;
  document.getElementById("payParticipantRemaining").textContent =
    `Kekurangan saat ini: ${formatRupiah(remaining)}`;
  document.getElementById("payAmountInput").value = remaining;
  document.getElementById("payDuesModal").classList.remove("hidden");
}

function closePayDuesModal() {
  document.getElementById("payDuesModal").classList.add("hidden");
}

function setQuickPayAmount(mode) {
  const id = document.getElementById("payParticipantId").value;
  const p = appState.participants.find((item) => item.id === id);
  if (!p) return;
  const remaining = Math.max(
    0,
    Number(appState.settings.duesPerPerson) - Number(p.paid),
  );
  document.getElementById("payAmountInput").value =
    mode === "full" ? remaining : Math.ceil(remaining / 2);
}

async function submitDuesPayment(event) {
  event.preventDefault();
  if (!isTreasurerMode) return;
  const id = document.getElementById("payParticipantId").value;
  const payVal = Number(document.getElementById("payAmountInput").value);
  const method = document.getElementById("payMethodInput").value;
  const autoLog = document.getElementById("autoLogToLedger").checked;

  const idx = appState.participants.findIndex((p) => p.id === id);
  if (idx === -1 || payVal <= 0) return;

  const participant = appState.participants[idx];
  const newPaidAmount = Number(participant.paid) + payVal;
  const isLunas = newPaidAmount >= Number(appState.settings.duesPerPerson);

  if (db) {
    const { error: partErr } = await db
      .from("participants")
      .update({ paid: newPaidAmount })
      .eq("id", id);

    if (partErr) {
      showToast("Gagal update iuran: " + partErr.message, "⚠️");
      return;
    }

    if (autoLog) {
      await db.from("transactions").insert([
        {
          id: "tx-" + Date.now(),
          type: "income",
          date: new Date().toISOString().split("T")[0],
          title: `Iuran Makrab - ${participant.name} (${isLunas ? "Lunas" : "Cicilan"})`,
          category: "Iuran Peserta",
          method,
          amount: payVal,
          notes: `Total terkumpul dari ${participant.name}: ${formatRupiah(newPaidAmount)}`,
          items: [],
          receipt_image: null,
        },
      ]);
    }

    closePayDuesModal();
    await loadCloudState(true);
    showToast(`Pembayaran ${participant.name} tersimpan online!`);
    return;
  }

  participant.paid = newPaidAmount;
  if (autoLog) {
    appState.transactions.unshift({
      id: "tx-" + Date.now(),
      type: "income",
      date: new Date().toISOString().split("T")[0],
      title: `Iuran Makrab - ${participant.name} (${isLunas ? "Lunas" : "Cicilan"})`,
      category: "Iuran Peserta",
      method,
      amount: payVal,
      notes: `Total terkumpul dari ${participant.name}: ${formatRupiah(participant.paid)}`,
      items: [],
      receiptType: "digital",
      receiptImage: null,
    });
  }

  closePayDuesModal();
  saveState();
  showToast(`Pembayaran ${participant.name} berhasil dicatat!`);
}

async function resetParticipantPayment(id) {
  if (!isTreasurerMode) return;
  const p = appState.participants.find((item) => item.id === id);
  if (!p) return;

  if (db) {
    await db.from("participants").update({ paid: 0 }).eq("id", id);
    await loadCloudState(true);
  } else {
    p.paid = 0;
    saveState();
  }
  showToast(`Status iuran ${p.name} direset ke Belum Bayar`);
}

async function removeParticipant(id) {
  if (!isTreasurerMode) return;
  if (db) {
    await db.from("participants").delete().eq("id", id);
    await loadCloudState(true);
  } else {
    appState.participants = appState.participants.filter((p) => p.id !== id);
    saveState();
  }
  showToast("Peserta dihapus dari daftar");
}

// --- 8. TAB 3: REKAP KATEGORI & METODE ---
function renderSummary() {
  const expContainer = document.getElementById("expenseCategoryBreakdown");
  const incContainer = document.getElementById("incomeCategoryBreakdown");
  const methodContainer = document.getElementById("paymentMethodBreakdown");

  const expMap = {};
  const incMap = {};
  const methodBalance = {
    "Tunai (Cash)": 0,
    "Transfer Bank": 0,
    "E-Wallet / QRIS": 0,
  };

  let totalExp = 0;
  let totalInc = 0;

  appState.transactions.forEach((tx) => {
    const amt = Number(tx.amount);
    if (tx.type === "expense") {
      expMap[tx.category] = (expMap[tx.category] || 0) + amt;
      totalExp += amt;
      methodBalance[tx.method] = (methodBalance[tx.method] || 0) - amt;
    } else {
      incMap[tx.category] = (incMap[tx.category] || 0) + amt;
      totalInc += amt;
      methodBalance[tx.method] = (methodBalance[tx.method] || 0) + amt;
    }
  });

  const expEntries = Object.entries(expMap).sort((a, b) => b[1] - a[1]);
  if (expEntries.length === 0) {
    expContainer.innerHTML = `<p class="text-xs text-slate-400">Belum ada data pengeluaran.</p>`;
  } else {
    expContainer.innerHTML = expEntries
      .map(([cat, val]) => {
        const pct = totalExp > 0 ? Math.round((val / totalExp) * 100) : 0;
        return `
                  <div>
                      <div class="flex justify-between text-xs font-semibold mb-1">
                          <span class="text-slate-700">${escapeHTML(cat)}</span>
                          <span class="text-slate-900">${formatRupiah(val)} <span class="text-slate-400 font-normal">(${pct}%)</span></span>
                      </div>
                      <div class="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div class="bg-rose-500 h-2 rounded-full" style="width: ${pct}%"></div>
                      </div>
                  </div>
              `;
      })
      .join("");
  }

  const incEntries = Object.entries(incMap).sort((a, b) => b[1] - a[1]);
  if (incEntries.length === 0) {
    incContainer.innerHTML = `<p class="text-xs text-slate-400">Belum ada data pemasukan.</p>`;
  } else {
    incContainer.innerHTML = incEntries
      .map(([cat, val]) => {
        const pct = totalInc > 0 ? Math.round((val / totalInc) * 100) : 0;
        return `
                  <div>
                      <div class="flex justify-between text-xs font-semibold mb-1">
                          <span class="text-slate-700">${escapeHTML(cat)}</span>
                          <span class="text-emerald-700">${formatRupiah(val)} <span class="text-slate-400 font-normal">(${pct}%)</span></span>
                      </div>
                      <div class="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div class="bg-emerald-500 h-2 rounded-full" style="width: ${pct}%"></div>
                      </div>
                  </div>
              `;
      })
      .join("");
  }

  methodContainer.innerHTML = Object.entries(methodBalance)
    .map(
      ([method, bal]) => `
          <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div class="text-xs text-slate-500 font-medium">${escapeHTML(method)}</div>
              <div class="font-display font-bold text-base mt-1 ${bal < 0 ? "text-rose-600" : "text-slate-900"}">${formatRupiah(bal)}</div>
          </div>
      `,
    )
    .join("");
}

// --- 9. WHATSAPP REPORT & CSV EXPORT ---
function openWhatsappModal() {
  const { eventTitle, duesPerPerson } = appState.settings;
  let totalIn = 0;
  let totalOut = 0;
  appState.transactions.forEach((t) => {
    if (t.type === "income") totalIn += Number(t.amount);
    else totalOut += Number(t.amount);
  });
  const saldo = totalIn - totalOut;

  const recentExpenses =
    appState.transactions
      .filter((t) => t.type === "expense")
      .slice(0, 6)
      .map((t) => `• ${t.title}: ${formatRupiah(t.amount)}`)
      .join("\n") || "• Belum ada pengeluaran";

  const unpaidList =
    appState.participants
      .filter((p) => Number(p.paid) < Number(duesPerPerson))
      .map((p) => {
        const kurang = Number(duesPerPerson) - Number(p.paid);
        return `• ${p.name} (Kurang ${formatRupiah(kurang)})`;
      })
      .join("\n") || "• Semua peserta sudah LUNAS! 🎉";

  const today = new Date().toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  const text = `*📊 LAPORAN KEUANGAN ${eventTitle.toUpperCase()}*
Update per: ${today}

*RINGKASAN KAS:*
✅ Total Uang Masuk: ${formatRupiah(totalIn)}
💸 Total Pengeluaran: ${formatRupiah(totalOut)}
💰 *Sisa Saldo Kas: ${formatRupiah(saldo)}*

*RINCIAN PENGELUARAN TERBARU:*
${recentExpenses}

*DAFTAR BELUM LUNAS IURAN (${formatRupiah(duesPerPerson)}/org):*
${unpaidList}

_Catatan transparan oleh Bendahara Panitia._`;

  document.getElementById("whatsappReportText").value = text;
  document.getElementById("whatsappModal").classList.remove("hidden");
}

function closeWhatsappModal() {
  document.getElementById("whatsappModal").classList.add("hidden");
}

function copyWhatsappReport() {
  const textarea = document.getElementById("whatsappReportText");
  textarea.select();
  textarea.setSelectionRange(0, 99999);
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(textarea.value);
  } else {
    document.execCommand("copy");
  }
  showToast("Laporan berhasil disalin! Siap paste ke WhatsApp.");
}

function exportToCSV() {
  const headers = [
    "Tanggal",
    "Tipe",
    "Kategori",
    "Judul Transaksi",
    "Metode",
    "Nominal (Rp)",
    "Rincian Barang",
    "Catatan",
  ];
  const rows = appState.transactions.map((tx) => {
    const itemsStr = (tx.items || [])
      .map((i) => `${i.name} (${i.qty}x @${i.price})`)
      .join("; ");
    return [
      tx.date,
      tx.type === "income" ? "Uang Masuk" : "Pengeluaran",
      `"${tx.category.replace(/"/g, '""')}"`,
      `"${tx.title.replace(/"/g, '""')}"`,
      `"${tx.method}"`,
      tx.amount,
      `"${itemsStr.replace(/"/g, '""')}"`,
      `"${(tx.notes || "").replace(/"/g, '""')}"`,
    ].join(",");
  });

  const csvContent =
    "data:text/csv;charset=utf-8," + [headers.join(","), ...rows].join("\n");
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute(
    "download",
    `Laporan_Keuangan_Makrab_${new Date().toISOString().split("T")[0]}.csv`,
  );
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast("File CSV berhasil diunduh!");
}

// --- 10. TABS, SETTINGS & RESET ---
function switchTab(tabName) {
  currentTab = tabName;
  ["ledger", "participants", "summary"].forEach((t) => {
    document.getElementById(`view-${t}`).classList.add("hidden");
    document.getElementById(`tab-${t}`).className =
      "tab-btn flex-1 sm:flex-none px-4 py-2 rounded-lg text-sm font-semibold transition whitespace-nowrap text-slate-600 hover:text-slate-900";
  });

  document.getElementById(`view-${tabName}`).classList.remove("hidden");
  document.getElementById(`tab-${tabName}`).className =
    "tab-btn flex-1 sm:flex-none px-4 py-2 rounded-lg text-sm font-semibold transition whitespace-nowrap bg-white text-slate-900 shadow-sm";
}

function openSettingsModal() {
  if (!isTreasurerMode) return;
  document.getElementById("settingEventTitle").value =
    appState.settings.eventTitle;
  document.getElementById("settingDuesAmount").value =
    appState.settings.duesPerPerson;
  document.getElementById("settingsModal").classList.remove("hidden");
}

function closeSettingsModal() {
  document.getElementById("settingsModal").classList.add("hidden");
}

async function saveSettings(event) {
  event.preventDefault();
  if (!isTreasurerMode) return;
  const newTitle = document.getElementById("settingEventTitle").value.trim();
  const newDues = Number(document.getElementById("settingDuesAmount").value);

  if (db) {
    const { error } = await db.from("settings").upsert({
      id: 1,
      event_title: newTitle,
      dues_per_person: newDues,
    });
    if (error) {
      showToast("Gagal menyimpan pengaturan: " + error.message, "⚠️");
      return;
    }
    closeSettingsModal();
    await loadCloudState(true);
    showToast("Pengaturan acara disimpan online");
    return;
  }

  appState.settings.eventTitle = newTitle;
  appState.settings.duesPerPerson = newDues;
  closeSettingsModal();
  saveState();
  showToast("Pengaturan acara disimpan");
}

async function resetToEmpty() {
  if (!isTreasurerMode) return;
  const btn = document.getElementById("btnClearData");
  if (!pendingClearData) {
    pendingClearData = true;
    btn.textContent = "Klik Sekali Lagi untuk Yakin Kosongkan!";
    btn.classList.add("bg-rose-600", "text-white");
    setTimeout(() => {
      pendingClearData = false;
      btn.textContent = "Kosongkan Semua Data (Mulai Rp 0)";
      btn.classList.remove("bg-rose-600", "text-white");
    }, 3500);
    return;
  }

  pendingClearData = false;
  btn.textContent = "Kosongkan Semua Data (Mulai Rp 0)";
  btn.classList.remove("bg-rose-600", "text-white");

  if (db) {
    await Promise.all([
      db.from("transactions").delete().neq("id", ""),
      db.from("participants").delete().neq("id", ""),
    ]);
    await loadCloudState(true);
    showToast("Semua data online dikosongkan. Siap mulai dari Rp 0!");
    return;
  }

  appState.transactions = [];
  appState.participants = [];
  saveState();
  showToast("Semua data dikosongkan. Siap mulai dari Rp 0!");
}

async function restoreSampleData() {
  if (!isTreasurerMode) return;
  const sample = {
    settings: {
      eventTitle: "Makrab Informatika 2026 - Villa Kaliurang",
      duesPerPerson: 150000,
    },
    transactions: [
      {
        id: "tx-101",
        type: "income",
        date: "2026-12-01",
        title: "Setoran Iuran Gelombang 1 (7 Peserta Lunas)",
        category: "Iuran Peserta",
        method: "Transfer Bank",
        amount: 1050000,
        notes: "Transfer masuk ke rekening BCA Bendahara",
        items: [],
        receiptImage: null,
      },
    ],
    participants: [
      { id: "p-1", name: "Aditya Pratama", paid: 150000 },
      { id: "p-2", name: "Nabila Putri Rahma", paid: 0 },
    ],
  };
  if (db) {
    await db.from("settings").upsert({
      id: 1,
      event_title: sample.settings.eventTitle,
      dues_per_person: sample.settings.duesPerPerson,
    });
    await db.from("transactions").upsert(
      sample.transactions.map((t) => ({
        id: t.id,
        type: t.type,
        date: t.date,
        title: t.title,
        category: t.category,
        method: t.method,
        amount: t.amount,
        notes: t.notes,
        items: t.items,
        receipt_image: t.receiptImage,
      })),
    );
    await db.from("participants").upsert(sample.participants);
    await loadCloudState(true);
    showToast("Data contoh dimuat ke database online");
    return;
  }

  appState = sample;
  saveState();
  showToast("Data contoh berhasil dimuat ulang");
}

// Initialize on load
window.addEventListener("DOMContentLoaded", () => {
  if (isSupabaseConfigured) {
    loadCloudState();
    subscribeRealtimeChanges();
  } else {
    document.getElementById("configNoticeBanner").classList.remove("hidden");
    updateConnectionAndLockUI();
    renderAll();
  }
});
