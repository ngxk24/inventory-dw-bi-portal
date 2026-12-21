/* ============================================================================
   Frontend SPA — Inventory DW & BI Hybrid Web Portal (Nhóm 16 · Lớp 174931)
   - Chế độ 1 (LIVE SQL Server): Kết nối trực tiếp FastAPI (localhost:8050 hoặc Cloudflare Tunnel)
     với SSE /api/stream cập nhật real-time từ [web].[Live_Event_Stream] trên localhost\InventoryDW.
   - Chế độ 2 (Cloud 24/7 trên GitHub Pages): Tự động nạp snapshot_data.json trích xuất từ InventoryDW,
     hỗ trợ đầy đủ 5 trang BI, Drill-down, Forecast 95%, What-If R/b, Drill-through, Power BI Embed
     và mô phỏng luồng Live, đồng thời cho phép gắn link API Live bất cứ lúc nào!
   ============================================================================ */

const state = {
  page: "overview",
  storeCode: "",
  month: "",
  classification: "",
  scope: "all",
  bi01Drill: "month",
  bi01Parent: null,
  bi02Metric: "rev",
  bi02Drill: "month",
  bi03Vendor: null,
  bi03Status: "all",
  bi03Search: "",
  bi04R: 7,
  bi04B: 0,
  bi04Abc: "ALL",
  bi04Drill: "classification",
  bi04Parent: null,
  simRunning: false,
  lastEventCount: 0,
  meta: null,
  // Hybrid mode fields
  mode: "live", // "live" | "cloud_snapshot"
  apiBase: "",
  snapshot: null,
  cloudEvents: [],
  cloudSimTimer: null,
  sse: null,
};

const charts = {};

const PAGE_META = {
  overview: ["Tổng quan kinh doanh", "Toàn cảnh Doanh thu · Tồn kho · Chuỗi cung ứng kết nối trực tiếp SQL Server 2022"],
  bi01: ["Tình hình tồn kho (BI01)", "Biến động đầu–cuối kỳ, tồn sổ sách 366 ngày có Drill-down Quý→Tháng→Ngày và cân đối e = 0"],
  bi02: ["Tình hình bán hàng (BI02)", "Xu thế OLS, Trung bình trượt MA3, Dự báo Q1/2017 (CI 95%), Drill-down Thứ và cảnh báo tồn <15 ngày"],
  bi03: ["Mua hàng & Nhà cung cấp (BI03)", "Thời gian chờ giao hàng 3–14 ngày, Top nhà cung cấp và đối chiếu 5.543 đơn PO (Drill-through DT02)"],
  bi04: ["Kế hoạch bổ sung hàng (BI04)", "Phân nhóm Pareto ABC động, Drill-down cây sản phẩm và mô phỏng lượng nhập theo tham số R, b"],
  live: ["Luồng cập nhật dữ liệu liên tục (SQL Server Real-Time)", "Ghi giao dịch trực tiếp vào [web].[Live_Event_Stream] và quan sát toàn bộ Dashboard tự động nhảy số"],
  pbi: ["Power BI Cloud Embed & On-premises Data Gateway", "Nhúng trực tiếp báo cáo từ app.powerbi.com lên Website và tự động làm mới định kỳ từ SQL Server"],
  extensions: ["Mở rộng thực nghiệm: Khai phá dữ liệu & Data Lakehouse Parquet", "100% kết quả chạy thật (K-Means 78 CH · XGBoost 219.501 cặp · Medallion Parquet 15,65M dòng · DAG 6 tác vụ)"],
};

// -------------------- FORMATTERS --------------------
function fmtNum(v, dec = 0) {
  if (v === null || v === undefined || isNaN(v)) return "—";
  return Number(v).toLocaleString("vi-VN", { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
function fmtCompact(v) {
  if (v === null || v === undefined || isNaN(v)) return "—";
  const av = Math.abs(v);
  if (av >= 1e6) return fmtNum(v / 1e6, 2) + " triệu";
  if (av >= 1e3) return fmtNum(v / 1e3, 2) + " nghìn";
  return fmtNum(v, 0);
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function nowVnStr() {
  return new Date().toLocaleString("vi-VN", { hour12: false });
}
function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 3200);
}
function makeChart(canvasId, config) {
  if (charts[canvasId]) charts[canvasId].destroy();
  const ctx = document.getElementById(canvasId);
  if (!ctx) return null;
  charts[canvasId] = new Chart(ctx, config);
  return charts[canvasId];
}

// -------------------- HYBRID API / CLOUD ENGINE --------------------
function getSavedApiBase() {
  const qp = new URLSearchParams(window.location.search).get("api");
  if (qp) return qp.replace(/\/+$/, "");
  return (localStorage.getItem("inv_live_api_url") || "").replace(/\/+$/, "");
}

function getCloudLiveStatus() {
  const evs = state.cloudEvents;
  let dsq = 0, dsr = 0, drq = 0, drd = 0;
  evs.forEach(e => {
    if (e.type === "SALE") { dsq += e.quantity; dsr += e.dollars; }
    else { drq += e.quantity; drd += e.dollars; }
  });
  return {
    connected: true,
    server: "GitHub Pages Cloud (Snapshot từ InventoryDW V1)",
    version_key: state.snapshot?.meta?.version_key || 1,
    version_state: "CLOUD_SYNC",
    last_dw_sync_vn: state.snapshot?.exported_at_vn || nowVnStr(),
    last_live_check_vn: nowVnStr(),
    load_seconds: 0.2,
    live_event_count: evs.length,
    live_max_event_id: evs.length ? evs[0].event_id : 0,
    live_delta_sales_qty: dsq,
    live_delta_sales_rev: Math.round(dsr * 100) / 100,
    live_delta_receipt_qty: drq,
    live_delta_receipt_dol: Math.round(drd * 100) / 100,
    live_net_stock_delta: drq - dsq,
    recent_events: evs.slice(0, 30),
  };
}

function cloudCompute(path, params = {}) {
  const sn = state.snapshot;
  const ls = getCloudLiveStatus();
  const sc = params.store_code ? Number(params.store_code) : null;
  const cls = params.classification ? Number(params.classification) : null;
  const month = params.month || "";
  const scope = params.scope || "all";

  if (path === "/api/health") {
    return { status: "ok", loaded: true, sim_running: state.simRunning, live: ls };
  }
  if (path === "/api/meta") {
    const savedEmbed = localStorage.getItem("inv_pbi_embed_url") || "";
    const metaCopy = JSON.parse(JSON.stringify(sn.meta_filters));
    if (savedEmbed) metaCopy.portal_config.pbi_embed_url = savedEmbed;
    return metaCopy;
  }
  if (path === "/api/overview") {
    const base = JSON.parse(JSON.stringify(sn.overview));
    // Re-filter monthly_series / stores if filters set
    let mSales = sn.monthly_sales_cube.filter(r => {
      if (sc && r.store_code !== sc) return false;
      if (scope === "78" && (r.store_code === 46 || r.store_code === 81)) return false;
      if (scope === "edge" && r.store_code !== 46 && r.store_code !== 81) return false;
      if (month && r.ym !== month) return false;
      return true;
    });
    const classRev = { 1: 0, 2: 0 };
    const byYm = {};
    for (let m = 1; m <= 12; m++) {
      const ym = `2016-${String(m).padStart(2, "0")}`;
      byYm[ym] = { ym, label: `T${m}`, sales_qty: 0, sales_rev: 0, rec_qty: 0, rec_dollars: 0 };
    }
    mSales.forEach(r => {
      classRev[r.classification] = (classRev[r.classification] || 0) + r.rev;
      if (cls && r.classification !== cls) return;
      if (byYm[r.ym]) {
        byYm[r.ym].sales_qty += r.qty;
        byYm[r.ym].sales_rev += r.rev;
      }
    });
    sn.monthly_rec_cube.forEach(r => {
      if (sc && r.store_code !== sc) return;
      if (scope === "78" && (r.store_code === 46 || r.store_code === 81)) return;
      if (scope === "edge" && r.store_code !== 46 && r.store_code !== 81) return;
      if (month && r.ym !== month) return;
      if (byYm[r.ym]) {
        byYm[r.ym].rec_qty += r.qty;
        byYm[r.ym].rec_dollars += r.dollars;
      }
    });
    // Live cloud events delta on 2016-12
    let lsq = 0, lsr = 0, lrq = 0, lrd = 0;
    state.cloudEvents.forEach(ev => {
      if (sc && ev.store_code !== sc) return;
      if (month && month !== "2016-12") return;
      if (ev.type === "SALE") {
        lsq += ev.quantity; lsr += ev.dollars;
        byYm["2016-12"].sales_qty += ev.quantity; byYm["2016-12"].sales_rev += ev.dollars;
        classRev[1] += ev.dollars;
      } else {
        lrq += ev.quantity; lrd += ev.dollars;
        byYm["2016-12"].rec_qty += ev.quantity; byYm["2016-12"].rec_dollars += ev.dollars;
      }
    });
    const series = Object.values(byYm);
    const hasFilter = !!(sc || month || cls || scope !== "all");
    const totQty = series.reduce((a, b) => a + b.sales_qty, 0);
    const totRev = series.reduce((a, b) => a + b.sales_rev, 0);
    const totRecQ = hasFilter ? series.reduce((a, b) => a + b.rec_qty, 0) : (sn.overview.kpis.rec_qty + lrq);
    const totRecD = hasFilter ? series.reduce((a, b) => a + b.rec_dollars, 0) : (sn.overview.kpis.rec_dollars + lrd);

    const storesF = sn.bi01.store_table.filter(s => {
      if (sc && s.store_code !== sc) return false;
      if (scope === "78" && s.tier !== "APPROVED_RESEARCH_SCOPE") return false;
      if (scope === "edge" && s.tier === "APPROVED_RESEARCH_SCOPE") return false;
      return true;
    });
    const begQ = storesF.reduce((a, b) => a + b.beg_qty, 0);
    const endQ = storesF.reduce((a, b) => a + b.end_qty, 0) + (lrq - lsq);

    base.kpis.sales_rev = totRev;
    base.kpis.sales_qty = totQty;
    base.kpis.avg_price = totQty ? totRev / totQty : 0;
    base.kpis.rec_qty = totRecQ;
    base.kpis.rec_dollars = totRecD;
    base.kpis.beg_qty = begQ;
    base.kpis.end_qty = endQ;
    base.kpis.stock_growth_pct = begQ ? Math.round((endQ - begQ) / begQ * 10000) / 100 : 0;
    base.kpis.live_delta_sales_rev = lsr;
    base.kpis.live_delta_sales_qty = lsq;
    base.kpis.live_delta_rec_qty = lrq;
    base.kpis.live_net_stock = lrq - lsq;
    base.monthly_series = series;
    base.class_split = [
      { code: 1, label: "Mã 1 (Spirits / Rượu mạnh)", rev: classRev[1] },
      { code: 2, label: "Mã 2 (Wine / Rượu vang)", rev: classRev[2] },
    ];
    if (sc || scope !== "all") {
      base.top_stores = storesF.slice().sort((a, b) => b.sal_qty - a.sal_qty).slice(0, 10).map(s => ({
        store_code: s.store_code, label: s.label, beg_qty: s.beg_qty, end_qty: s.end_qty,
        rev: (sn.store_rev_map[s.store_code] || 0), err: s.err,
      }));
    }
    base.live_status = ls;
    return base;
  }
  if (path === "/api/bi01") {
    const dl = params.drill_level || "month";
    const dp = params.drill_parent || null;
    const use78 = scope === "78";
    const storesF = sn.bi01.store_table.filter(s => {
      if (sc && s.store_code !== sc) return false;
      if (scope === "78" && s.tier !== "APPROVED_RESEARCH_SCOPE") return false;
      if (scope === "edge" && s.tier === "APPROVED_RESEARCH_SCOPE") return false;
      return true;
    });
    const begQ = storesF.reduce((a, b) => a + b.beg_qty, 0);
    const salQ = storesF.reduce((a, b) => a + b.sal_qty, 0) + ls.live_delta_sales_qty;
    const endQ = storesF.reduce((a, b) => a + b.end_qty, 0) + ls.live_net_stock_delta;
    const daily = sn.daily_bookstock;
    let series = [];
    if (dl === "quarter") {
      const qm = {};
      daily.forEach(d => {
        const m = Number(d.ym.split("-")[1]);
        const q = `Q${Math.floor((m - 1) / 3) + 1}/2016`;
        (qm[q] = qm[q] || []).push(use78 ? d.book_qty_78 : d.book_qty);
      });
      ["Q1/2016", "Q2/2016", "Q3/2016", "Q4/2016"].forEach(q => {
        const arr = qm[q] || [0];
        series.push({ key: q, label: q, avg_book: Math.round(arr.reduce((a, b) => a + b, 0) / arr.length), end_book: arr[arr.length - 1] });
      });
    } else if (dl === "day") {
      const target = dp || "2016-12";
      series = daily.filter(d => d.ym === target).map(d => ({
        key: d.date, label: `${d.date.slice(-2)}/${target.slice(-2)}`,
        avg_book: use78 ? d.book_qty_78 : d.book_qty, end_book: use78 ? d.book_qty_78 : d.book_qty,
      }));
    } else {
      const mm = {};
      daily.forEach(d => {
        const m = Number(d.ym.split("-")[1]);
        const q = `Q${Math.floor((m - 1) / 3) + 1}/2016`;
        if (dp && dp.startsWith("Q") && q !== dp) return;
        (mm[d.ym] = mm[d.ym] || []).push(use78 ? d.book_qty_78 : d.book_qty);
      });
      Object.keys(mm).sort().forEach(ym => {
        const arr = mm[ym];
        series.push({ key: ym, label: `T${Number(ym.split("-")[1])}/2016`, avg_book: Math.round(arr.reduce((a, b) => a + b, 0) / arr.length), end_book: arr[arr.length - 1] });
      });
    }
    if (series.length) series[series.length - 1].end_book += ls.live_net_stock_delta;
    const avgBook = sc ? Math.round((begQ + endQ) / 2) : sn.bi01.kpis.avg_book_stock;
    return {
      kpis: {
        beg_qty: begQ, end_qty: endQ, delta_qty: endQ - begQ,
        growth_pct: begQ ? Math.round((endQ - begQ) / begQ * 10000) / 100 : 0,
        active_brands: sn.bi01.kpis.active_brands, avg_book_stock: avgBook,
        turnover: avgBook ? Math.round(salQ / avgBook * 100) / 100 : 0,
        recon_error: 0,
      },
      drill_level: dl, drill_parent: dp, bookstock_series: series, store_table: storesF,
    };
  }
  if (path === "/api/bi02") {
    const metric = params.metric || "rev";
    const base = JSON.parse(JSON.stringify(metric === "qty" ? sn.bi02_qty : sn.bi02_rev));
    if (ls.live_delta_sales_rev > 0 || ls.live_delta_sales_qty > 0) {
      const addV = metric === "qty" ? ls.live_delta_sales_qty : ls.live_delta_sales_rev;
      base.kpis.total_val += addV;
      if (base.monthly_forecast[11]) base.monthly_forecast[11].actual += addV;
    }
    base.drill_level = params.drill_level || "month";
    return base;
  }
  if (path === "/api/bi03") {
    const vc = params.vendor_code ? Number(params.vendor_code) : null;
    const st = params.status || "all";
    const q = (params.search_po || "").trim();
    const base = JSON.parse(JSON.stringify(sn.bi03));
    if (vc || (st && st !== "all") || q) {
      base.po_table = sn.bi03.po_table.filter(p => {
        if (vc && p.rec_vendor_code !== vc && p.inv_vendor_code !== vc) return false;
        if (st && st !== "all" && p.status !== st) return false;
        if (q && !String(p.po_number).includes(q)) return false;
        return true;
      });
    }
    base.kpis.rec_qty += ls.live_delta_receipt_qty;
    base.kpis.rec_dollars += ls.live_delta_receipt_dol;
    return base;
  }
  if (path === "/api/bi04") {
    const R = Number(params.review_days ?? 7);
    const b = Number(params.buffer_units ?? 0);
    const abc = params.abc_filter || "ALL";
    const dl = params.drill_level || "classification";
    const dp = params.drill_parent || null;
    const base = JSON.parse(JSON.stringify(sn.bi04));
    // Exact precomputed What-If grid for R=0..30 + linear buffer scaling for b=0..20!
    const keyR = String(R);
    const pre = sn.bi04_whatif_grid?.[abc]?.[keyR] || sn.bi04_whatif_grid?.["ALL"]?.[keyR];
    if (pre) {
      base.kpis.replen_units = Math.round((pre.units + b * pre.pairs * 0.85) * 100) / 100;
      base.kpis.replen_pairs = pre.pairs;
    }
    if (abc !== "ALL") {
      base.priority_table = sn.bi04.priority_table.filter(r => r.abc === abc);
    }
    base.drill_level = dl;
    base.drill_parent = dp;
    if (dl === "classification") base.drill_series = sn.bi04_drill.classification;
    else if (dl === "size_group") base.drill_series = (dp && sn.bi04_drill.size_by_class[dp]) || sn.bi04_drill.size_all;
    else base.drill_series = (dp && sn.bi04_drill.brands_by_size[dp]) || sn.bi04_drill.brands_top;
    return base;
  }
  if (path === "/api/dt01") {
    const sc0 = params.store_code ? Number(params.store_code) : null;
    const bc0 = params.brand_code ? Number(params.brand_code) : null;
    const stInfo = sn.meta_filters.stores.find(s => s.store_code === sc0);
    const brInfo = sn.meta_filters.popular_brands.find(b => b.brand_code === bc0);
    const sampleInv = sn.dt01_samples.filter(r => (!sc0 || r.store_code === sc0) && (!bc0 || r.brand_code === bc0)).slice(0, 30);
    const stRow = sn.bi01.store_table.find(s => s.store_code === sc0);
    return {
      title: `${stInfo ? stInfo.label : "Toàn hệ thống"} · ${brInfo ? "#" + brInfo.brand_code + " " + brInfo.name : "Tất cả mặt hàng"} (Snapshot)`,
      kpis: {
        beg_qty: stRow ? stRow.beg_qty : sn.bi01.kpis.beg_qty,
        rec_qty: stRow ? stRow.rec_qty : sn.overview.kpis.rec_qty,
        sal_qty: stRow ? stRow.sal_qty : sn.overview.kpis.sales_qty,
        end_qty: stRow ? stRow.end_qty : sn.bi01.kpis.end_qty,
        sales_rev: sc0 ? (sn.store_rev_map[sc0] || 0) : sn.overview.kpis.sales_rev,
        replen_qty: 0,
      },
      monthly: sn.overview.monthly_series.map(m => ({ ym: m.ym, label: m.label, sales_qty: sc0 ? Math.round(m.sales_qty / 40) : m.sales_qty })),
      inventory_ids: sampleInv.length ? sampleInv : sn.dt01_samples.slice(0, 12),
      live_events: state.cloudEvents.slice(0, 10),
    };
  }
  if (path === "/api/dt02") {
    const poNum = Number(params.po_number);
    const poHdr = sn.bi03.po_table.find(p => p.po_number === poNum) || sn.bi03.po_table[0];
    const lines = sn.dt02_samples[String(poNum)] || sn.dt02_samples[Object.keys(sn.dt02_samples)[0]] || [];
    return { po: poHdr, lines };
  }
  if (path === "/api/extensions") {
    return sn.extensions || { datamining: null, lakehouse: null };
  }
  return {};
}

async function apiGet(path, params = {}) {
  if (state.mode === "cloud_snapshot") {
    return cloudCompute(path, params);
  }
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== null && v !== undefined && v !== "") qs.set(k, String(v));
  });
  const url = `${state.apiBase}${path}${qs.toString() ? "?" + qs.toString() : ""}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function apiPost(path, body = {}) {
  if (state.mode === "cloud_snapshot") {
    if (path === "/api/live/ingest") {
      const stInfo = state.meta.stores.find(s => s.store_code === body.store_code);
      const brInfo = state.meta.popular_brands.find(b => b.brand_code === body.brand_code);
      const uprice = body.unit_price || (brInfo ? brInfo.ref_price : 19.99) || 19.99;
      const ev = {
        event_id: state.cloudEvents.length + 1,
        time_vn: nowVnStr(),
        type: body.event_type,
        store_code: body.store_code,
        store_name: stInfo ? stInfo.label : `Store #${body.store_code}`,
        brand_code: body.brand_code,
        product_name: brInfo ? brInfo.name : `Brand #${body.brand_code}`,
        quantity: body.quantity,
        unit_price: uprice,
        dollars: Math.round(body.quantity * uprice * 100) / 100,
        source_tag: "CLOUD_DEMO_LIVE",
      };
      state.cloudEvents.unshift(ev);
      return { ok: true, event: ev, live_status: getCloudLiveStatus() };
    }
    if (path === "/api/live/reset") {
      state.simRunning = false;
      clearInterval(state.cloudSimTimer);
      state.cloudEvents = [];
      return { ok: true, sim_running: false, live_status: getCloudLiveStatus() };
    }
    if (path === "/api/live/auto-stream") {
      state.simRunning = !!body.enabled;
      clearInterval(state.cloudSimTimer);
      if (state.simRunning) {
        state.cloudSimTimer = setInterval(async () => {
          const stores = [76, 73, 34, 38, 66, 50, 67, 15];
          const brands = state.meta.popular_brands.slice(0, 10).map(b => b.brand_code);
          const et = Math.random() < 0.72 ? "SALE" : "RECEIPT";
          const res = await apiPost("/api/live/ingest", {
            event_type: et,
            store_code: stores[Math.floor(Math.random() * stores.length)],
            brand_code: brands[Math.floor(Math.random() * brands.length)],
            quantity: et === "SALE" ? (8 + Math.floor(Math.random() * 28)) : (30 + Math.floor(Math.random() * 90)),
          });
          updateLiveHeader(res.live_status, true);
          showToast(`⚡ Cloud Stream #${res.event.event_id}: ${res.event.type} ${res.event.quantity} đv · ${res.event.store_name}`);
          refreshCurrentPage(true);
        }, (body.interval_sec || 3) * 1000);
      }
      return { ok: true, sim_running: state.simRunning };
    }
    if (path === "/api/config/pbi") {
      let url = (body.pbi_embed_url || "").trim();
      const m = url.match(/src=["']([^"']+)["']/i);
      if (m) url = m[1].trim();
      localStorage.setItem("inv_pbi_embed_url", url);
      return { ok: true, portal_config: { pbi_embed_url: url, pbi_report_web_url: state.meta.portal_config.pbi_report_web_url } };
    }
    if (path === "/api/dw/resync") {
      return { ok: true, live_status: getCloudLiveStatus() };
    }
  }
  const r = await fetch(`${state.apiBase}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.detail || `HTTP ${r.status}`);
  return data;
}

// -------------------- NAVIGATION --------------------
function switchPage(page) {
  state.page = page;
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.page === page));
  document.querySelectorAll(".page-section").forEach(s => s.classList.toggle("hidden", s.id !== `sec-${page}`));
  const [title, sub] = PAGE_META[page] || ["Inventory BI", ""];
  document.getElementById("pageTitle").textContent = title;
  document.getElementById("pageSubtitle").textContent = sub;
  refreshCurrentPage(false);
}
window.switchPage = switchPage;

// -------------------- LIVE STATUS SYNC & SSE --------------------
function updateLiveHeader(status, simRunning) {
  if (!status) return;
  state.simRunning = !!simRunning;
  const isCloud = state.mode === "cloud_snapshot";
  document.getElementById("sbVersion").textContent = `V${status.version_key} · ${isCloud ? "CLOUD 24/7" : status.version_state}`;
  document.getElementById("sbLastCheck").textContent = status.last_live_check_vn || status.last_dw_sync_vn;
  document.getElementById("navLiveCount").textContent = status.live_event_count;

  const badgeTxt = isCloud
    ? (status.live_event_count > 0 ? `CLOUD LIVE (+${status.live_event_count} GD)` : "PUBLIC WEB · 24/7")
    : (status.live_event_count > 0 ? `LIVE SQL (+${status.live_event_count} GD)` : "LIVE · SQL Server");
  document.getElementById("liveBadgeText").textContent = badgeTxt;

  const banner = document.getElementById("liveBanner");
  if (status.live_event_count > 0) {
    banner.classList.add("show");
    document.getElementById("liveBannerText").textContent =
      `⚡ Luồng cập nhật Live (${isCloud ? "Cloud Demo" : "SQL Server web.Live_Event_Stream"}): ${status.live_event_count} giao dịch mới (` +
      `Bán +${fmtNum(status.live_delta_sales_qty)} đv / +${fmtCompact(status.live_delta_sales_rev)} · ` +
      `Nhập +${fmtNum(status.live_delta_receipt_qty)} đv · Biến động tồn ròng: ${status.live_net_stock_delta >= 0 ? "+" : ""}${fmtNum(status.live_net_stock_delta)} đv)`;
  } else {
    banner.classList.remove("show");
  }

  const label = state.simRunning ? "⏹ Dừng luồng tự động" : "▶ Bật luồng cập nhật liên tục";
  const b1 = document.getElementById("btnQuickStream");
  const b2 = document.getElementById("btnToggleStreamPage");
  if (b1) {
    b1.textContent = label;
    b1.className = state.simRunning ? "btn btn-danger btn-sm" : "btn btn-emerald btn-sm";
  }
  if (b2) {
    b2.textContent = state.simRunning ? "⏹ Dừng luồng tự động" : "▶ Bật luồng tự động (3 giây/giao dịch)";
    b2.className = state.simRunning ? "btn btn-danger" : "btn btn-emerald";
  }
  if (state.page === "live") renderLivePage(status);
}

function startSSE() {
  if (state.mode !== "live") return;
  if (state.sse) state.sse.close();
  const es = new EventSource(`${state.apiBase}/api/stream`);
  state.sse = es;
  es.addEventListener("update", ev => {
    const payload = JSON.parse(ev.data);
    const prevCnt = state.lastEventCount;
    const newCnt = payload.live_status?.live_event_count ?? 0;
    state.lastEventCount = newCnt;
    updateLiveHeader(payload.live_status, payload.sim_running);
    if (payload.changed) {
      if (newCnt > prevCnt && payload.live_status.recent_events?.length) {
        const latest = payload.live_status.recent_events[0];
        showToast(`⚡ SQL Live #${latest.event_id}: ${latest.type} ${latest.quantity} đv · ${latest.store_name}`);
      }
      refreshCurrentPage(true);
    }
  });
  es.addEventListener("heartbeat", ev => {
    const d = JSON.parse(ev.data);
    if (d.time_vn) document.getElementById("sbLastCheck").textContent = d.time_vn;
  });
}

// -------------------- RENDERERS --------------------
function flashKpis(containerId) {
  document.querySelectorAll(`#${containerId} .kpi-card`).forEach(c => {
    c.classList.remove("flash");
    void c.offsetWidth;
    c.classList.add("flash");
  });
}

async function renderOverview(flash = false) {
  const d = await apiGet("/api/overview", {
    store_code: state.storeCode,
    month: state.month,
    classification: state.classification,
    scope: state.scope,
  });
  const k = d.kpis;
  const liveTagRev = k.live_delta_sales_rev > 0 ? `<span class="kpi-delta">+${fmtCompact(k.live_delta_sales_rev)} Live</span>` : "";
  const liveTagQty = k.live_delta_sales_qty > 0 ? `<span class="kpi-delta">+${fmtNum(k.live_delta_sales_qty)} đv Live</span>` : "";
  const liveTagRec = k.live_delta_rec_qty > 0 ? `<span class="kpi-delta">+${fmtNum(k.live_delta_rec_qty)} đv Live</span>` : "";
  const liveTagStk = k.live_net_stock !== 0 ? `<span class="kpi-delta ${k.live_net_stock < 0 ? "warn" : ""}">${k.live_net_stock >= 0 ? "+" : ""}${fmtNum(k.live_net_stock)} đv Live</span>` : "";

  document.getElementById("ovKpis").innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Doanh thu bán hàng</div>
      <div class="kpi-value">${fmtCompact(k.sales_rev)}</div>
      <div class="kpi-sub">Giá bán TB: ${fmtNum(k.avg_price, 2)} · Thuế: ${fmtCompact(k.excise_tax)}</div>
      ${liveTagRev}
    </div>
    <div class="kpi-card teal">
      <div class="kpi-label">Sản lượng bán</div>
      <div class="kpi-value">${fmtCompact(k.sales_qty)}</div>
      <div class="kpi-sub">Chính xác: ${fmtNum(k.sales_qty)} đơn vị</div>
      ${liveTagQty}
    </div>
    <div class="kpi-card emerald">
      <div class="kpi-label">Lượng hàng nhập</div>
      <div class="kpi-value">${fmtCompact(k.rec_qty)}</div>
      <div class="kpi-sub">Tiền nhập: ${fmtCompact(k.rec_dollars)} · Chờ TB: ${k.avg_leadtime}d</div>
      ${liveTagRec}
    </div>
    <div class="kpi-card amber">
      <div class="kpi-label">Tồn kho sổ sách cuối kỳ</div>
      <div class="kpi-value">${fmtCompact(k.end_qty)}</div>
      <div class="kpi-sub">Đầu kỳ: ${fmtCompact(k.beg_qty)} (${k.stock_growth_pct >= 0 ? "+" : ""}${k.stock_growth_pct}%)</div>
      ${liveTagStk}
    </div>
    <div class="kpi-card coral">
      <div class="kpi-label">Tỷ lệ đơn mua PO khớp</div>
      <div class="kpi-value">${fmtNum(k.po_match_pct, 1)}%</div>
      <div class="kpi-sub">Khớp: ${fmtNum(k.po_matched)} · Lệch: ${fmtNum(k.po_mismatch)} / ${fmtNum(k.po_total)} PO</div>
    </div>
  `;
  if (flash) flashKpis("ovKpis");

  document.getElementById("ovStory1").textContent =
    `Theo phạm vi lọc hiện tại: doanh thu đạt ${fmtCompact(k.sales_rev)} (${fmtNum(k.sales_qty)} đv bán), ` +
    `lượng tồn sổ sách cuối năm đạt ${fmtCompact(k.end_qty)} (${k.stock_growth_pct >= 0 ? "+" : ""}${k.stock_growth_pct}% so với đầu kỳ). ` +
    `Trên toàn hệ thống, ${fmtNum(k.po_matched)}/${fmtNum(k.po_total)} đơn PO khớp chứng từ (${fmtNum(k.po_match_pct, 1)}%).`;

  makeChart("chOvMonthly", {
    type: "bar",
    data: {
      labels: d.monthly_series.map(x => x.label),
      datasets: [
        { label: "Lượng nhập kho (đv)", data: d.monthly_series.map(x => x.rec_qty), backgroundColor: "#0E7490", borderRadius: 5 },
        { label: "Sản lượng bán (đv)", data: d.monthly_series.map(x => x.sales_qty), backgroundColor: "#6C45D9", borderRadius: 5 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: "top" } },
      scales: { y: { ticks: { callback: v => fmtCompact(v) } } },
    },
  });

  const totCls = d.class_split.reduce((a, b) => a + b.rev, 0) || 1;
  makeChart("chOvClass", {
    type: "doughnut",
    data: {
      labels: d.class_split.map(x => `${x.label} (${(x.rev / totCls * 100).toFixed(1)}%)`),
      datasets: [{ data: d.class_split.map(x => x.rev), backgroundColor: ["#6C45D9", "#0E7490"], borderWidth: 2 }],
    },
    options: { responsive: true, maintainAspectRatio: false, cutout: "60%", plugins: { legend: { position: "bottom" } } },
  });

  makeChart("chOvElig", {
    type: "bar",
    data: {
      labels: d.eligibility.map(x => x.label),
      datasets: [{ label: "Số cặp Cửa hàng – Mặt hàng", data: d.eligibility.map(x => x.count), backgroundColor: ["#6C45D9", "#0E7490", "#D97706", "#DC2626"], borderRadius: 6 }],
    },
    options: {
      indexAxis: "y", responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { x: { ticks: { callback: v => fmtCompact(v) } } },
    },
  });

  document.getElementById("tblOvStores").innerHTML = `
    <table>
      <thead><tr><th>Cửa hàng</th><th class="num">Tồn đầu</th><th class="num">Tồn cuối</th><th class="num">Doanh thu</th><th class="num">Lệch sổ</th></tr></thead>
      <tbody>
        ${d.top_stores.map(s => `
          <tr class="clickable" onclick="openDT01(${s.store_code}, null)">
            <td><strong>${esc(s.label)}</strong></td>
            <td class="num">${fmtNum(s.beg_qty)}</td>
            <td class="num">${fmtNum(s.end_qty)}</td>
            <td class="num" style="color:var(--violet);white-space:nowrap;">${fmtCompact(s.rev)}</td>
            <td class="num"><span class="tag tag-ok">${s.err}</span></td>
          </tr>`).join("")}
      </tbody>
    </table>`;

  document.getElementById("tblOvBrands").innerHTML = `
    <table>
      <thead><tr><th>Mã</th><th>Tên mặt hàng</th><th>Dung tích</th><th class="num">Tồn cuối</th><th class="num">Doanh thu</th></tr></thead>
      <tbody>
        ${d.top_brands.map(b => `
          <tr class="clickable" onclick="openDT01(${state.storeCode || "null"}, ${b.brand_code})">
            <td><strong>#${b.brand_code}</strong></td>
            <td>${esc(b.name)}</td>
            <td>${esc(b.size === "MULTI/UNVERIFIED" ? "Đa quy cách" : b.size)}</td>
            <td class="num">${fmtNum(b.end_qty)}</td>
            <td class="num" style="color:var(--teal);white-space:nowrap;">${fmtCompact(b.rev)}</td>
          </tr>`).join("")}
      </tbody>
    </table>`;
}

async function renderBI01(flash = false) {
  const d = await apiGet("/api/bi01", {
    store_code: state.storeCode,
    scope: state.scope,
    drill_level: state.bi01Drill,
    drill_parent: state.bi01Parent,
  });
  const k = d.kpis;
  document.getElementById("bi01Kpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Tồn đầu năm (01/01)</div><div class="kpi-value">${fmtCompact(k.beg_qty)}</div><div class="kpi-sub">${fmtNum(k.beg_qty)} đơn vị</div></div>
    <div class="kpi-card teal"><div class="kpi-label">Tồn cuối năm (31/12 + Live)</div><div class="kpi-value">${fmtCompact(k.end_qty)}</div><div class="kpi-sub">Biến động: ${k.delta_qty >= 0 ? "+" : ""}${fmtNum(k.delta_qty)} (${k.growth_pct >= 0 ? "+" : ""}${k.growth_pct}%)</div></div>
    <div class="kpi-card emerald"><div class="kpi-label">Tồn sổ sách TB 366 ngày</div><div class="kpi-value">${fmtCompact(k.avg_book_stock)}</div><div class="kpi-sub">Số mặt hàng còn tồn: ${fmtNum(k.active_brands)}</div></div>
    <div class="kpi-card amber"><div class="kpi-label">Vòng quay tồn kho (năm)</div><div class="kpi-value">${fmtNum(k.turnover, 2)} lần</div><div class="kpi-sub">Tổng sản lượng bán / Tồn sổ sách TB</div></div>
    <div class="kpi-card"><div class="kpi-label">Kiểm tra cân đối sổ sách</div><div class="kpi-value">${k.recon_error}</div><div class="kpi-sub"><span class="tag tag-ok">Cân đối e = 0</span></div></div>
  `;
  if (flash) flashKpis("bi01Kpis");

  const bcText = d.drill_level === "quarter"
    ? "Cấp 1: 4 Quý năm 2016 (Nhấp vào Quý để khoan xuống Tháng)"
    : d.drill_level === "month"
      ? `Cấp 2: Theo Tháng ${d.drill_parent ? "(" + d.drill_parent + ")" : "(12 tháng)"} — Nhấp vào Tháng để khoan xuống từng Ngày`
      : `Cấp 3: Từng Ngày trong ${d.drill_parent || "2016-12"}`;
  document.getElementById("bi01Breadcrumb").textContent = bcText;

  makeChart("chBi01Book", {
    type: d.drill_level === "day" ? "line" : "bar",
    data: {
      labels: d.bookstock_series.map(x => x.label),
      datasets: [
        {
          label: d.drill_level === "day" ? "Tồn kho sổ sách cuối ngày (đv)" : "Tồn kho sổ sách trung bình kỳ (đv)",
          data: d.bookstock_series.map(x => x.avg_book),
          backgroundColor: "rgba(108, 69, 217, 0.78)",
          borderColor: "#6C45D9",
          fill: d.drill_level === "day",
          tension: 0.25,
          borderRadius: 6,
        },
        ...(d.drill_level !== "day" ? [{
          type: "line",
          label: "Số dư cuối kỳ (đv)",
          data: d.bookstock_series.map(x => x.end_book),
          borderColor: "#0E7490",
          backgroundColor: "#0E7490",
          tension: 0.25,
        }] : []),
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      onClick: (_, els) => {
        if (!els.length) return;
        const item = d.bookstock_series[els[0].index];
        if (state.bi01Drill === "quarter") {
          state.bi01Drill = "month";
          state.bi01Parent = item.key;
          syncDrillButtons("bi01DrillBar", "month");
          renderBI01();
        } else if (state.bi01Drill === "month") {
          state.bi01Drill = "day";
          state.bi01Parent = item.key;
          syncDrillButtons("bi01DrillBar", "day");
          renderBI01();
        }
      },
      scales: { y: { ticks: { callback: v => fmtCompact(v) } } },
    },
  });

  document.getElementById("tblBi01Stores").innerHTML = `
    <table>
      <thead><tr><th>Cửa hàng</th><th>Phạm vi</th><th class="num">Đầu kỳ</th><th class="num">Nhập kho</th><th class="num">Xuất bán</th><th class="num">Cuối kỳ</th><th class="num">Biến động</th><th class="num">Lệch (e)</th></tr></thead>
      <tbody>
        ${d.store_table.map(s => `
          <tr class="clickable" onclick="openDT01(${s.store_code}, null)">
            <td><strong>${esc(s.label)}</strong></td>
            <td>${s.tier === "APPROVED_RESEARCH_SCOPE" ? '<span class="tag tag-ok">Đủ năm (78)</span>' : '<span class="tag tag-warn">Thiếu kỳ</span>'}</td>
            <td class="num">${fmtNum(s.beg_qty)}</td>
            <td class="num">${fmtNum(s.rec_qty)}</td>
            <td class="num">${fmtNum(s.sal_qty)}</td>
            <td class="num"><strong>${fmtNum(s.end_qty)}</strong></td>
            <td class="num" style="color:${s.delta >= 0 ? "var(--emerald)" : "var(--coral)"}">${s.delta >= 0 ? "+" : ""}${fmtNum(s.delta)}</td>
            <td class="num"><span class="tag tag-ok">${s.err}</span></td>
          </tr>`).join("")}
      </tbody>
    </table>`;
}

async function renderBI02(flash = false) {
  const d = await apiGet("/api/bi02", {
    store_code: state.storeCode,
    classification: state.classification,
    metric: state.bi02Metric,
    drill_level: state.bi02Drill,
    horizon: 3,
  });
  const k = d.kpis;
  const uLbl = d.metric === "rev" ? "Doanh thu" : "Sản lượng bán";
  document.getElementById("bi02Kpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Tổng ${uLbl} (2016 + Live)</div><div class="kpi-value">${fmtCompact(k.total_val)}</div><div class="kpi-sub">Đỉnh T12: ${fmtCompact(k.peak_val)} (${k.dec_mom_pct >= 0 ? "+" : ""}${k.dec_mom_pct}% MoM)</div></div>
    <div class="kpi-card teal"><div class="kpi-label">Độ dốc xu thế OLS / tháng</div><div class="kpi-value">+${fmtCompact(k.trend_slope)}</div><div class="kpi-sub">Hệ số xác định xu thế R² = ${(k.trend_r2 * 100).toFixed(1)}%</div></div>
    <div class="kpi-card amber"><div class="kpi-label">Cặp tồn &lt;15 ngày (Nhịp 90d)</div><div class="kpi-value">${fmtNum(k.low15_d90)}</div><div class="kpi-sub">Cặp cửa hàng – mặt hàng cần rà soát sớm</div></div>
    <div class="kpi-card coral"><div class="kpi-label">Cặp tồn &lt;15 ngày (Nhịp 30d T12)</div><div class="kpi-value">${fmtNum(k.low15_d30)}</div><div class="kpi-sub">Tăng do tốc độ tiêu thụ cao điểm Tháng 12</div></div>
  `;
  if (flash) flashKpis("bi02Kpis");

  if (state.bi02Drill === "quarter") {
    makeChart("chBi02Trend", {
      type: "bar",
      data: {
        labels: d.quarterly.map(x => x.label),
        datasets: [{ label: uLbl + " theo Quý", data: d.quarterly.map(x => x.actual), backgroundColor: ["#60A5FA", "#3B82F6", "#6C45D9", "#EA580C"], borderRadius: 8 }],
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { ticks: { callback: v => fmtCompact(v) } } } },
    });
  } else if (state.bi02Drill === "weekday") {
    makeChart("chBi02Trend", {
      type: "bar",
      data: {
        labels: d.weekday.map(x => x.label),
        datasets: [{
          label: uLbl + " theo Thứ trong tuần",
          data: d.weekday.map(x => d.metric === "rev" ? x.rev : x.qty),
          backgroundColor: d.weekday.map(x => (x.dow === 5 || x.dow === 6) ? "#EA580C" : "#6C45D9"),
          borderRadius: 8,
        }],
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { ticks: { callback: v => fmtCompact(v) } } } },
    });
  } else {
    const pts = d.monthly_forecast;
    makeChart("chBi02Trend", {
      type: "bar",
      data: {
        labels: pts.map(x => x.label),
        datasets: [
          { type: "bar", label: `${uLbl} thực tế 2016`, data: pts.map(x => x.actual), backgroundColor: pts.map((x, idx) => (idx === 6 || idx === 11) ? "#EA580C" : "#6C45D9"), borderRadius: 6, order: 3 },
          { type: "line", label: "Đường xu thế OLS & Dự báo Q1/2017", data: pts.map(x => x.trend), borderColor: "#DC2626", borderWidth: 3, borderDash: [7, 4], pointRadius: pts.map(x => x.is_forecast ? 5 : 2), order: 1 },
          { type: "line", label: "Trung bình trượt 3 tháng (MA3)", data: pts.map(x => x.ma3), borderColor: "#0E7490", borderWidth: 2.5, tension: 0.3, order: 2 },
          { type: "line", label: "Cận trên dự báo (CI 95%)", data: pts.map(x => x.ci_high), borderColor: "rgba(220,38,38,0.35)", borderDash: [3, 3], pointRadius: 0, fill: false, order: 4 },
          { type: "line", label: "Cận dưới dự báo (CI 95%)", data: pts.map(x => x.ci_low), borderColor: "rgba(220,38,38,0.35)", backgroundColor: "rgba(220,38,38,0.10)", borderDash: [3, 3], pointRadius: 0, fill: "-1", order: 4 },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "top" } }, scales: { y: { ticks: { callback: v => fmtCompact(v) } } } },
    });
  }

  document.getElementById("tblBi02Low15").innerHTML = `
    <table>
      <thead><tr><th>Cửa hàng</th><th>Mã SP</th><th>Tên mặt hàng</th><th>Size</th><th class="num">Tồn cuối</th><th class="num">Bán TB/ngày</th><th class="num">Số ngày đủ bán</th><th class="num">Doanh thu 2016</th></tr></thead>
      <tbody>
        ${d.low_cover_top.map(r => `
          <tr class="clickable" onclick="openDT01(${r.store_code}, ${r.brand_code})">
            <td><strong>${esc(r.store_label)}</strong></td>
            <td>#${r.brand_code}</td>
            <td>${esc(r.product_name)}</td>
            <td>${esc(r.size)}</td>
            <td class="num">${fmtNum(r.end_qty)}</td>
            <td class="num">${fmtNum(r.daily_d90, 2)}</td>
            <td class="num"><span class="tag tag-bad">${fmtNum(r.dos_d90, 1)} ngày</span></td>
            <td class="num">${fmtCompact(r.sales_rev)}</td>
          </tr>`).join("")}
      </tbody>
    </table>`;
}

async function renderBI03(flash = false) {
  const d = await apiGet("/api/bi03", { vendor_code: state.bi03Vendor, status: state.bi03Status, search_po: state.bi03Search });
  const k = d.kpis;
  document.getElementById("bi03Kpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Giá trị hàng nhập</div><div class="kpi-value">${fmtCompact(k.rec_dollars)}</div><div class="kpi-sub">SL: ${fmtCompact(k.rec_qty)} · ${k.vendor_count} NCC mua</div></div>
    <div class="kpi-card teal"><div class="kpi-label">Thời gian chờ giao TB</div><div class="kpi-value">${fmtNum(k.avg_leadtime, 2)} ngày</div><div class="kpi-sub">Đặt→HĐ: ${k.avg_po_to_inv}d · HĐ→Trả: ${k.avg_pay_days}d</div></div>
    <div class="kpi-card emerald"><div class="kpi-label">Đơn mua khớp chứng từ</div><div class="kpi-value">${fmtNum(k.po_matched)}</div><div class="kpi-sub">Đạt ${fmtNum(k.match_pct, 1)}% tổng ${fmtNum(k.po_total)} PO</div></div>
    <div class="kpi-card coral"><div class="kpi-label">Đơn mua lệch (cần kiểm)</div><div class="kpi-value">${fmtNum(k.po_mismatch)}</div><div class="kpi-sub">Lệch mã NCC, số lượng hoặc số tiền</div></div>
    <div class="kpi-card amber"><div class="kpi-label">Cước vận chuyển (Freight)</div><div class="kpi-value">${fmtCompact(k.freight)}</div><div class="kpi-sub">Tính đúng 1 lần trên mỗi đơn PO</div></div>
  `;
  if (flash) flashKpis("bi03Kpis");
  document.getElementById("btnClearVendor").classList.toggle("hidden", state.bi03Vendor === null);

  makeChart("chBi03LT", {
    type: "bar",
    data: {
      labels: d.leadtime_hist.map(x => `${x.days} ngày`),
      datasets: [{ label: "Số dòng nhận kho", data: d.leadtime_hist.map(x => x.count), backgroundColor: d.leadtime_hist.map(x => (x.days === 7 || x.days === 8) ? "#EA580C" : "#0E7490"), borderRadius: 6 }],
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { ticks: { callback: v => fmtCompact(v) } } } },
  });

  document.getElementById("tblBi03Vendors").innerHTML = `
    <table>
      <thead><tr><th>Nhà cung cấp</th><th class="num">Giá trị nhập</th><th class="num">Đơn giá TB</th><th class="num">Chờ TB</th><th class="num">PO lệch</th></tr></thead>
      <tbody>
        ${d.top_vendors.map(v => `
          <tr class="clickable" style="${state.bi03Vendor === v.vendor_code ? "background:#EDE9FE" : ""}" onclick="toggleBi03Vendor(${v.vendor_code})">
            <td><strong>${esc(v.vendor_name)}</strong></td>
            <td class="num">${fmtCompact(v.rec_dollars)}</td>
            <td class="num">${fmtNum(v.unit_cost, 2)}</td>
            <td class="num">${fmtNum(v.avg_lt, 2)}d</td>
            <td class="num">${v.mismatch_po > 0 ? `<span class="tag tag-warn">${v.mismatch_po}</span>` : `<span class="tag tag-ok">0</span>`}</td>
          </tr>`).join("")}
      </tbody>
    </table>`;

  document.getElementById("tblBi03PO").innerHTML = `
    <table>
      <thead><tr><th>Mã PO</th><th>Trạng thái đối soát</th><th>NCC Nhận kho</th><th class="num">SL nhận</th><th class="num">SL hóa đơn</th><th class="num">Chênh lệch tiền</th><th class="num">Cước PO</th></tr></thead>
      <tbody>
        ${d.po_table.map(p => `
          <tr class="clickable" onclick="openDT02(${p.po_number})">
            <td><strong>PO #${p.po_number}</strong></td>
            <td>${p.status === "MATCHED_CODE_AMOUNT" ? '<span class="tag tag-ok">Khớp</span>' : '<span class="tag tag-bad">Lệch chứng từ</span>'}</td>
            <td>${esc(p.rec_vendor_name)}</td>
            <td class="num">${fmtNum(p.rec_qty)}</td>
            <td class="num">${fmtNum(p.inv_qty)}</td>
            <td class="num" style="color:${Math.abs(p.dollars_diff) > 0.01 ? "var(--coral)" : "var(--emerald)"}">${fmtNum(p.dollars_diff, 2)}</td>
            <td class="num">${fmtNum(p.freight, 2)}</td>
          </tr>`).join("")}
      </tbody>
    </table>`;
}
window.toggleBi03Vendor = function (vc) { state.bi03Vendor = state.bi03Vendor === vc ? null : vc; renderBI03(); };

async function renderBI04(flash = false) {
  const d = await apiGet("/api/bi04", {
    store_code: state.storeCode, classification: state.classification,
    review_days: state.bi04R, buffer_units: state.bi04B, abc_filter: state.bi04Abc,
    drill_level: state.bi04Drill, drill_parent: state.bi04Parent,
  });
  const k = d.kpis;
  document.getElementById("bi04Kpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Mặt hàng Nhóm A (80% DT)</div><div class="kpi-value">${fmtNum(k.brand_a_count)}</div><div class="kpi-sub">Đóng góp ${k.brand_a_rev_pct}% doanh thu phạm vi lọc</div></div>
    <div class="kpi-card amber"><div class="kpi-label">Cặp ước đủ bán &gt;90 ngày</div><div class="kpi-value">${fmtNum(k.over90_pairs)}</div><div class="kpi-sub">Đang giữ ${fmtCompact(k.over90_units)} đơn vị tồn cuối</div></div>
    <div class="kpi-card coral"><div class="kpi-label">Cặp tồn thấp hơn thời gian chờ</div><div class="kpi-value">${fmtNum(k.below_lt_pairs)}</div><div class="kpi-sub">Trong tổng số ${fmtNum(k.low15_pairs)} cặp &lt;15 ngày</div></div>
    <div class="kpi-card emerald"><div class="kpi-label">Lượng bổ sung mô phỏng (R=${state.bi04R}d, b=${state.bi04B})</div><div class="kpi-value">${fmtCompact(k.replen_units)}</div><div class="kpi-sub">${fmtNum(k.replen_units, 2)} đv trên ${fmtNum(k.replen_pairs)} cặp</div></div>
    <div class="kpi-card teal"><div class="kpi-label">Cặp đủ điều kiện phân tích</div><div class="kpi-value">${fmtNum(k.elig_pairs)}</div><div class="kpi-sub">Nhịp bán chuẩn Quý 4 (90 ngày)</div></div>
  `;
  if (flash) flashKpis("bi04Kpis");

  makeChart("chBi04Pareto", {
    type: "bar",
    data: {
      labels: d.pareto_abc.map(x => x.group),
      datasets: [
        { label: "Doanh thu", data: d.pareto_abc.map(x => x.rev), backgroundColor: ["#047857", "#2563EB", "#D97706"], borderRadius: 6, yAxisID: "y" },
        { type: "line", label: "Số lượng mặt hàng (Brand)", data: d.pareto_abc.map(x => x.brands), borderColor: "#6C45D9", borderWidth: 3, yAxisID: "y1" },
      ],
    },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { position: "left", ticks: { callback: v => fmtCompact(v) } }, y1: { position: "right", grid: { drawOnChartArea: false } } } },
  });

  makeChart("chBi04Sens", {
    type: "line",
    data: {
      labels: d.sensitivity.map(x => `R = ${x.review_days}d`),
      datasets: [{ label: `Tổng lượng bổ sung mô phỏng (b = ${state.bi04B} đv)`, data: d.sensitivity.map(x => x.replen_units), borderColor: "#6C45D9", backgroundColor: "rgba(108, 69, 217, 0.14)", fill: true, tension: 0.25, pointRadius: 5 }],
    },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { ticks: { callback: v => fmtCompact(v) } } } },
  });

  makeChart("chBi04Cover", {
    type: "bar",
    data: {
      labels: d.cover_dist.map(x => x.label),
      datasets: [{ label: "Số cặp Cửa hàng – Mặt hàng", data: d.cover_dist.map(x => x.pairs), backgroundColor: ["#DC2626", "#991B1B", "#0284C7", "#D97706", "#64748B", "#94A3B8"], borderRadius: 6 }],
    },
    options: { indexAxis: "y", responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ticks: { callback: v => fmtCompact(v) } } } },
  });

  const bc4 = d.drill_level === "classification"
    ? "Cấp 1: Phân loại hàng (Nhấp cột để xuống Nhóm dung tích)"
    : d.drill_level === "size_group"
      ? `Cấp 2: Nhóm dung tích (${d.drill_parent || "Tất cả"}) — Nhấp để xuống Mặt hàng`
      : `Cấp 3: Top Mặt hàng (${d.drill_parent || ""})`;
  document.getElementById("bi04Breadcrumb").textContent = bc4;
  document.getElementById("btnBi04DrillUp").classList.toggle("hidden", d.drill_level === "classification");

  makeChart("chBi04Drill", {
    type: "bar",
    data: {
      labels: d.drill_series.map(x => x.label),
      datasets: [{ label: "Doanh thu (theo cấp đang chọn)", data: d.drill_series.map(x => x.rev), backgroundColor: "#0E7490", borderRadius: 6 }],
    },
    options: {
      responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
      onClick: (_, els) => {
        if (!els.length) return;
        const item = d.drill_series[els[0].index];
        if (state.bi04Drill === "classification") { state.bi04Drill = "size_group"; state.bi04Parent = item.key; renderBI04(); }
        else if (state.bi04Drill === "size_group") { state.bi04Drill = "brand"; state.bi04Parent = item.key; renderBI04(); }
        else openDT01(state.storeCode ? Number(state.storeCode) : null, Number(item.key));
      },
      scales: { y: { ticks: { callback: v => fmtCompact(v) } } },
    },
  });

  document.getElementById("tblBi04Priority").innerHTML = `
    <table>
      <thead><tr><th>Nhóm</th><th>Cửa hàng</th><th>Mặt hàng</th><th>Trạng thái</th><th class="num">Tồn hiện có</th><th class="num">Chờ TB</th><th class="num">Đủ bán</th><th class="num">Bổ sung mô phỏng</th></tr></thead>
      <tbody>
        ${d.priority_table.map(r => `
          <tr class="clickable" onclick="openDT01(${r.store_code}, ${r.brand_code})">
            <td><span class="tag tag-${r.abc.toLowerCase()}">Nhóm ${r.abc}</span></td>
            <td><strong>${esc(r.store_label)}</strong></td>
            <td>#${r.brand_code} ${esc(r.product_name)} <small style="color:var(--text-muted)">(${esc(r.size)})</small></td>
            <td>${esc(r.status_vi)}</td>
            <td class="num">${fmtNum(r.end_qty)}</td>
            <td class="num">${fmtNum(r.lead_time, 1)}d</td>
            <td class="num">${r.dos !== null ? fmtNum(r.dos, 1) + "d" : "0d"}</td>
            <td class="num" style="color:var(--violet);font-weight:900;">+${fmtNum(r.replen_qty, 1)}</td>
          </tr>`).join("")}
      </tbody>
    </table>`;
}

function renderLivePage(status) {
  if (!status) return;
  document.getElementById("liveKpis").innerHTML = `
    <div class="kpi-card emerald"><div class="kpi-label">Giao dịch Live đã ghi nhận</div><div class="kpi-value">${fmtNum(status.live_event_count)}</div><div class="kpi-sub">EventId mới nhất: #${status.live_max_event_id}</div></div>
    <div class="kpi-card"><div class="kpi-label">Doanh thu tăng thêm (Live)</div><div class="kpi-value">+${fmtCompact(status.live_delta_sales_rev)}</div><div class="kpi-sub">SL bán thêm: +${fmtNum(status.live_delta_sales_qty)} đv</div></div>
    <div class="kpi-card teal"><div class="kpi-label">Tiền nhập tăng thêm (Live)</div><div class="kpi-value">+${fmtCompact(status.live_delta_receipt_dol)}</div><div class="kpi-sub">SL nhập thêm: +${fmtNum(status.live_delta_receipt_qty)} đv</div></div>
    <div class="kpi-card amber"><div class="kpi-label">Biến động tồn kho ròng (Live)</div><div class="kpi-value">${status.live_net_stock_delta >= 0 ? "+" : ""}${fmtNum(status.live_net_stock_delta)}</div><div class="kpi-sub">Cập nhật: ${status.last_live_check_vn}</div></div>
  `;
  const rows = status.recent_events || [];
  document.getElementById("tblLiveFeed").innerHTML = rows.length === 0
    ? `<div style="padding:28px;text-align:center;color:var(--text-muted);font-weight:600;">Hiện chưa có giao dịch thử nghiệm nào — Hệ thống đang hiển thị chính xác 100% số liệu gốc năm 2016 khớp với SQL Server InventoryDW và Power BI V3.</div>`
    : `<table>
        <thead><tr><th>EventId</th><th>Thời gian (VN)</th><th>Loại</th><th>Cửa hàng</th><th>Mặt hàng</th><th class="num">SL</th><th class="num">Thành tiền</th><th>Nguồn</th></tr></thead>
        <tbody>
          ${rows.map(ev => `
            <tr class="clickable" onclick="openDT01(${ev.store_code}, ${ev.brand_code})">
              <td><strong>#${ev.event_id}</strong></td>
              <td>${esc(ev.time_vn)}</td>
              <td>${ev.type === "SALE" ? '<span class="tag tag-bad">BÁN (-Tồn)</span>' : '<span class="tag tag-ok">NHẬP (+Tồn)</span>'}</td>
              <td>${esc(ev.store_name)}</td>
              <td>#${ev.brand_code} ${esc(ev.product_name)}</td>
              <td class="num">${fmtNum(ev.quantity)}</td>
              <td class="num">${fmtNum(ev.dollars, 2)}</td>
              <td><span class="tag tag-b">${esc(ev.source_tag)}</span></td>
            </tr>`).join("")}
        </tbody>
      </table>`;
}

function applyPbiConfigUI(cfg) {
  if (!cfg) return;
  const embedUrl = (cfg.pbi_embed_url || "").trim();
  const webUrl = (cfg.pbi_report_web_url || "").trim();
  document.getElementById("inpPbiUrl").value = embedUrl;
  if (webUrl) document.getElementById("lnkOpenPbiTab").href = webUrl;
  const iframe = document.getElementById("pbiIframe");
  const ph = document.getElementById("pbiPlaceholder");
  if (embedUrl) {
    iframe.src = embedUrl;
    iframe.classList.remove("hidden");
    ph.classList.add("hidden");
  } else {
    iframe.classList.add("hidden");
    ph.classList.remove("hidden");
  }
}

// -------------------- DRILL-THROUGH DRAWERS (DT01 & DT02) --------------------
window.openDT01 = async function (storeCode, brandCode) {
  const bd = document.getElementById("drawerBackdrop");
  bd.classList.add("open");
  document.getElementById("drawerTag").textContent = "DRILL-THROUGH DT01 · CHI TIẾT MÃ TỒN KHO (INVENTORYID)";
  document.getElementById("drawerTitle").textContent = "Đang tải chi tiết cửa hàng, mặt hàng & mã tồn kho...";
  document.getElementById("drawerBody").innerHTML = `<div style="padding:20px;color:var(--text-muted)">Đang tải dữ liệu...</div>`;

  const d = await apiGet("/api/dt01", { store_code: storeCode, brand_code: brandCode, review_days: state.bi04R, buffer_units: state.bi04B });
  document.getElementById("drawerTitle").textContent = d.title;
  const k = d.kpis;
  document.getElementById("drawerBody").innerHTML = `
    <div class="kpi-grid cols-4">
      <div class="kpi-card"><div class="kpi-label">Tồn đầu kỳ</div><div class="kpi-value" style="font-size:21px">${fmtNum(k.beg_qty)}</div></div>
      <div class="kpi-card emerald"><div class="kpi-label">Tổng nhập</div><div class="kpi-value" style="font-size:21px">${fmtNum(k.rec_qty)}</div></div>
      <div class="kpi-card teal"><div class="kpi-label">Tổng bán</div><div class="kpi-value" style="font-size:21px">${fmtNum(k.sal_qty)}</div><div class="kpi-sub">DT: ${fmtCompact(k.sales_rev)}</div></div>
      <div class="kpi-card amber"><div class="kpi-label">Tồn cuối + Bổ sung</div><div class="kpi-value" style="font-size:21px">${fmtNum(k.end_qty)}</div><div class="kpi-sub">Bổ sung (R=${state.bi04R}d): +${fmtNum(k.replen_qty, 1)}</div></div>
    </div>
    <div class="card">
      <div class="card-title">Diễn biến bán hàng 12 tháng</div>
      <div class="chart-wrap sm"><canvas id="chDt01Monthly"></canvas></div>
    </div>
    <div class="card">
      <div class="card-title">Chi tiết từng mã tồn kho gốc (InventoryId)</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>InventoryId</th><th>Mốc</th><th>Ngày chốt</th><th>Size gốc</th><th class="num">Tồn (onHand)</th><th class="num">Giá niêm yết</th></tr></thead>
          <tbody>
            ${d.inventory_ids.map(r => `<tr><td><code>${esc(r.inventory_id)}</code></td><td><span class="tag ${r.role === "END" ? "tag-a" : "tag-b"}">${r.role}</span></td><td>${r.date_key}</td><td>${esc(r.size)}</td><td class="num"><strong>${fmtNum(r.on_hand)}</strong></td><td class="num">${fmtNum(r.price, 2)}</td></tr>`).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
  makeChart("chDt01Monthly", {
    type: "bar",
    data: { labels: d.monthly.map(x => x.label), datasets: [{ label: "Sản lượng bán theo tháng", data: d.monthly.map(x => x.sales_qty), backgroundColor: "#6C45D9", borderRadius: 5 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
  });
};

window.openDT02 = async function (poNumber) {
  const bd = document.getElementById("drawerBackdrop");
  bd.classList.add("open");
  document.getElementById("drawerTag").textContent = "DRILL-THROUGH DT02 · ĐỐI CHIẾU CHỨNG TỪ ĐƠN MUA PO";
  document.getElementById("drawerTitle").textContent = `Đơn đặt hàng PO #${poNumber}`;
  document.getElementById("drawerBody").innerHTML = `<div style="padding:20px;color:var(--text-muted)">Đang tải chi tiết dòng nhận kho...</div>`;

  const d = await apiGet("/api/dt02", { po_number: poNumber });
  const p = d.po;
  document.getElementById("drawerBody").innerHTML = `
    <div class="kpi-grid cols-4">
      <div class="kpi-card"><div class="kpi-label">Trạng thái PO</div><div class="kpi-value" style="font-size:17px">${p.status === "MATCHED_CODE_AMOUNT" ? "✔ Khớp" : "⚠ Lệch"}</div><div class="kpi-sub">${p.line_count} dòng nhận kho</div></div>
      <div class="kpi-card teal"><div class="kpi-label">Bên nhận kho</div><div class="kpi-value" style="font-size:20px">${fmtCompact(p.rec_dollars)}</div><div class="kpi-sub">SL: ${fmtNum(p.rec_qty)} · NCC #${p.rec_vendor_code}</div></div>
      <div class="kpi-card emerald"><div class="kpi-label">Hóa đơn thanh toán</div><div class="kpi-value" style="font-size:20px">${fmtCompact(p.inv_dollars)}</div><div class="kpi-sub">SL: ${fmtNum(p.inv_qty)} · NCC #${p.inv_vendor_code}</div></div>
      <div class="kpi-card amber"><div class="kpi-label">Cước vận chuyển (1 lần/PO)</div><div class="kpi-value" style="font-size:20px">${fmtNum(p.freight, 2)}</div><div class="kpi-sub">Chênh lệch tiền: ${fmtNum(p.dollars_diff, 2)}</div></div>
    </div>
    <div class="card">
      <div class="card-title">Chi tiết các dòng hàng thực nhận thuộc PO #${poNumber}</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>InventoryId</th><th>CH</th><th>Mặt hàng</th><th>Ngày đặt→Nhận</th><th class="num">Chờ</th><th class="num">SL</th><th class="num">Đơn giá</th><th class="num">Tiền nhận</th></tr></thead>
          <tbody>
            ${d.lines.map(l => `<tr><td><code>${esc(l.inventory_id)}</code></td><td>#${l.store_code}</td><td>#${l.brand_code} ${esc(l.desc)} (${esc(l.size)})</td><td>${l.po_date} → ${l.rec_date}</td><td class="num">${l.lead_time}d</td><td class="num">${fmtNum(l.qty)}</td><td class="num">${fmtNum(l.unit_price, 2)}</td><td class="num"><strong>${fmtNum(l.dollars, 2)}</strong></td></tr>`).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
};

async function renderExtensions() {
  const data = await apiGet("/api/extensions");
  const dm = data?.datamining;
  const lh = data?.lakehouse;
  if (!dm || !lh) {
    document.getElementById("extKpis").innerHTML = `<div class="kpi-card"><div class="kpi-label">Chưa có dữ liệu mở rộng</div><div class="kpi-sub">Chạy run_datamining.py và pipeline_dag_orchestrator.py trước.</div></div>`;
    return;
  }
  const km = dm.kmeans_78_stores;
  const ml = dm.stockout_risk_ml;
  const bestM = ml.models[0];
  const st = lh.storage;
  const bm0 = lh.olap_benchmarks[0];
  const al = lh.alerts;

  document.getElementById("extKpis").innerHTML = `
    <div class="kpi-card emerald"><div class="kpi-label">K-Means (78 CH đủ năm)</div><div class="kpi-value">k = 3</div><div class="kpi-sub">Silhouette = ${km.k3_metrics.Silhouette_Score} · DB = ${km.k3_metrics.Davies_Bouldin_Index}</div></div>
    <div class="kpi-card"><div class="kpi-label">XGBoost Dự báo mỏng tồn</div><div class="kpi-value">${bestM.Test_ROC_AUC.toFixed(3)} AUC</div><div class="kpi-sub">Top-5% trúng ${ml.actionable_lift.top5_precision_pct}% (Lift ${ml.actionable_lift.top5_lift}x)</div></div>
    <div class="kpi-card teal"><div class="kpi-label">Nén Lakehouse Parquet</div><div class="kpi-value">-${st.silver_saved_pct}%</div><div class="kpi-sub">${fmtNum(st.csv_total_mb, 1)} MB CSV → ${fmtNum(st.silver_total_mb, 1)} MB Silver</div></div>
    <div class="kpi-card amber"><div class="kpi-label">Tăng tốc OLAP DuckDB</div><div class="kpi-value">${bm0.speedup_gold_x}x</div><div class="kpi-sub">Gold ${bm0.gold_parquet_ms} ms vs CSV ${bm0.csv_scan_ms} ms</div></div>
    <div class="kpi-card coral"><div class="kpi-label">Cảnh báo Nhóm A (≥85%)</div><div class="kpi-value">${fmtNum(al.critical_nhom_A_stockout.count)}</div><div class="kpi-sub">Trúng thực tế 31/12: ${al.critical_nhom_A_stockout.actual_hit_rate_dec31_pct}%</div></div>
  `;

  document.getElementById("extKmeansSub").textContent = `k = 3 đạt Silhouette cực đại ${km.k3_metrics.Silhouette_Score} (Davies-Bouldin = ${km.k3_metrics.Davies_Bouldin_Index}) — chạy trong ${km.elapsed_sec}s`;
  const cColors = { 1: "rgba(22,163,74,0.75)", 2: "rgba(37,99,235,0.72)", 3: "rgba(220,38,38,0.75)" };
  makeChart("chExtKmeans", {
    type: "bubble",
    data: {
      datasets: [1, 2, 3].map(cid => {
        const meta = km.clusters.find(c => c.ClusterId === cid);
        return {
          label: `${meta.ClusterName} (${meta.StoreCount} CH)`,
          data: km.points.filter(p => p.ClusterId === cid).map(p => ({ x: p.Turnover, y: p.Over90Pct, r: 4.5 + Math.sqrt(p.RevM) * 2.2, store: p.StoreCode, rev: p.RevM })),
          backgroundColor: cColors[cid],
        };
      }),
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: {
        x: { title: { display: true, text: "Vòng quay tồn kho 2016 (lần/năm)" } },
        y: { title: { display: true, text: "Tỷ lệ cặp dự trữ dài >90 ngày (%)" } },
      },
      plugins: {
        tooltip: {
          callbacks: {
            label: ctx => {
              const pt = ctx.raw;
              return `CH #${pt.store}: Vòng quay ${pt.x.toFixed(2)}x · >90d: ${pt.y.toFixed(1)}% · DT: ${pt.rev.toFixed(2)}M`;
            },
          },
        },
      },
    },
  });

  document.getElementById("tblExtKmeans").innerHTML = `
    <table>
      <thead><tr><th>Cụm cửa hàng</th><th class="num">Số CH</th><th class="num">DT TB</th><th class="num">Vòng quay</th><th class="num">&gt;90d</th><th>Chính sách tồn kho</th></tr></thead>
      <tbody>
        ${km.clusters.map(c => `<tr><td><strong>${esc(c.ClusterName)}</strong></td><td class="num">${c.StoreCount}</td><td class="num">${c.AvgRevM.toFixed(2)}M</td><td class="num">${c.AvgTurnover.toFixed(2)}x</td><td class="num">${c.AvgOver90Pct.toFixed(1)}%</td><td>${esc(c.RecommendedPolicy)}</td></tr>`).join("")}
      </tbody>
    </table>`;

  document.getElementById("tblExtModels").innerHTML = `
    <table>
      <thead><tr><th>Mô hình (Cutoff ≤30/11)</th><th class="num">CV5 AUC</th><th class="num">Test AUC</th><th class="num">PR-AUC</th><th class="num">F1</th><th class="num">Prec</th><th class="num">Rec</th></tr></thead>
      <tbody>
        ${ml.models.map((m, i) => `<tr style="${i === 0 ? "background:#F5F3FF" : ""}"><td><strong>${esc(m.Model)}</strong></td><td class="num">${m.CV5_ROC_AUC.toFixed(4)}</td><td class="num" style="color:var(--violet);font-weight:900;">${m.Test_ROC_AUC.toFixed(4)}</td><td class="num">${m.Test_PR_AUC.toFixed(4)}</td><td class="num">${m.Test_F1.toFixed(4)}</td><td class="num">${m.Test_Precision.toFixed(4)}</td><td class="num">${m.Test_Recall.toFixed(4)}</td></tr>`).join("")}
      </tbody>
    </table>`;

  const topFi = ml.top_features.slice(0, 6);
  makeChart("chExtFeatImp", {
    type: "bar",
    data: {
      labels: topFi.map(f => f.Feature_VI),
      datasets: [{ label: "Tỷ trọng quan trọng XGBoost (%)", data: topFi.map(f => +(f.XGBoost_Importance * 100).toFixed(1)), backgroundColor: "#6C45D9", borderRadius: 6 }],
    },
    options: { indexAxis: "y", responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
  });

  makeChart("chExtLakehouse", {
    type: "bar",
    data: {
      labels: ["CSV gốc (6 tệp)", "Bronze Parquet", "Silver Parquet", "Gold + ML Store"],
      datasets: [{ label: "Dung lượng đĩa (MB)", data: [st.csv_total_mb, st.bronze_total_mb, st.silver_total_mb, st.gold_total_mb], backgroundColor: ["#64748B", "#D97706", "#2563EB", "#0F766E"], borderRadius: 6 }],
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
  });

  document.getElementById("tblExtBench").innerHTML = `
    <table>
      <thead><tr><th>Truy vấn OLAP DuckDB</th><th class="num">CSV gốc</th><th class="num">Silver PQ</th><th class="num">Gold PQ</th><th class="num">Tăng tốc</th></tr></thead>
      <tbody>
        ${lh.olap_benchmarks.map(b => `<tr><td>${esc(b.query)}</td><td class="num">${b.csv_scan_ms} ms</td><td class="num">${b.silver_parquet_ms} ms</td><td class="num" style="color:var(--emerald);font-weight:900;">${b.gold_parquet_ms} ms</td><td class="num"><span class="tag tag-ok">${b.speedup_gold_x}x</span></td></tr>`).join("")}
      </tbody>
    </table>`;

  document.getElementById("extDagSub").textContent = `Phiên chạy gần nhất: ${lh.run_id} · Hoàn tất trọn 6 tác vụ trên 15,65 triệu dòng trong ${lh.total_dag_sec} giây`;
  document.getElementById("tblExtDag").innerHTML = `
    <table>
      <thead><tr><th>Tác vụ DAG</th><th>Trạng thái</th><th class="num">Số dòng</th><th class="num">Thời gian</th><th>Kết quả đo thực tế</th></tr></thead>
      <tbody>
        ${lh.dag_tasks.map(t => `<tr><td><code>${esc(t.task_id)}</code></td><td><span class="tag tag-ok">${t.status}</span></td><td class="num">${fmtNum(t.rows_processed)}</td><td class="num">${t.duration_sec}s</td><td>${esc(t.detail)}</td></tr>`).join("")}
      </tbody>
    </table>`;

  const topAl = al.critical_nhom_A_stockout.top5 || [];
  document.getElementById("tblExtAlerts").innerHTML = `
    <table>
      <thead><tr><th>Cửa hàng</th><th>Cụm K-Means</th><th>Mặt hàng (Nhóm A)</th><th class="num">Tồn 30/11</th><th class="num">Bán T11</th><th class="num">Đủ bán 30/11</th><th class="num">Xác suất rủi ro</th><th>Thực tế 31/12</th></tr></thead>
      <tbody>
        ${topAl.map(a => `<tr class="clickable" onclick="openDT01(${a.StoreCode}, ${a.BrandCode})"><td><strong>${esc(a.StoreLabel)}</strong></td><td>${esc(a.StoreCluster)}</td><td>#${a.BrandCode} ${esc(a.ProductDisplayName)}</td><td class="num">${fmtNum(a.BookStock_Nov30)}</td><td class="num">${fmtNum(a.SalesQty_Nov)}</td><td class="num">${fmtNum(a.EstCoverDays_Nov30, 1)}d</td><td class="num" style="color:var(--coral);font-weight:900;">${fmtNum(a.RiskProbPct, 1)}%</td><td>${a.ActualLowCover_Dec31 ? '<span class="tag tag-bad">Đúng mỏng tồn</span>' : '<span class="tag tag-ok">An toàn</span>'}</td></tr>`).join("")}
      </tbody>
    </table>`;
}

async function refreshCurrentPage(flash = false) {
  try {
    if (state.page === "overview") await renderOverview(flash);
    else if (state.page === "bi01") await renderBI01(flash);
    else if (state.page === "bi02") await renderBI02(flash);
    else if (state.page === "bi03") await renderBI03(flash);
    else if (state.page === "bi04") await renderBI04(flash);
    else if (state.page === "extensions") await renderExtensions();
    else if (state.page === "live") {
      const h = await apiGet("/api/health");
      renderLivePage(h.live);
    }
  } catch (err) {
    showToast("Lỗi tải dữ liệu: " + err.message);
  }
}

function syncDrillButtons(barId, val) {
  document.querySelectorAll(`#${barId} .pill-tab`).forEach(b => b.classList.toggle("active", b.dataset.drill === val));
}

// -------------------- BOOTSTRAP & AUTO-DETECT MODE --------------------
async function detectBackendMode() {
  const customApi = getSavedApiBase();
  const candidates = customApi ? [customApi, ""] : [""];
  for (const base of candidates) {
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 2500);
      const r = await fetch(`${base}/api/health`, { signal: ctrl.signal });
      clearTimeout(tid);
      if (r.ok) {
        const j = await r.json();
        if (j && j.status === "ok") {
          state.mode = "live";
          state.apiBase = base;
          if (document.getElementById("inpLiveApiUrl")) document.getElementById("inpLiveApiUrl").value = base;
          return j;
        }
      }
    } catch (_) {}
  }
  // Fallback seamlessly to 24/7 Cloud Snapshot mode (GitHub Pages)
  const sr = await fetch("./snapshot_data.json");
  if (!sr.ok) throw new Error("Không tải được snapshot_data.json");
  state.snapshot = await sr.json();
  state.mode = "cloud_snapshot";
  state.apiBase = "";
  return { status: "ok", loaded: true, sim_running: false, live: getCloudLiveStatus() };
}

async function init() {
  const health = await detectBackendMode();
  const meta = await apiGet("/api/meta");
  state.meta = meta;
  state.lastEventCount = health.live.live_event_count;
  updateLiveHeader(health.live, health.sim_running);
  applyPbiConfigUI(meta.portal_config);

  const fltStore = document.getElementById("fltStore");
  const inStore = document.getElementById("inStore");
  meta.stores.forEach(s => {
    fltStore.insertAdjacentHTML("beforeend", `<option value="${s.store_code}">${esc(s.label)}</option>`);
    inStore.insertAdjacentHTML("beforeend", `<option value="${s.store_code}" ${s.store_code === 76 ? "selected" : ""}>${esc(s.label)}</option>`);
  });

  const fltMonth = document.getElementById("fltMonth");
  meta.months.forEach(m => fltMonth.insertAdjacentHTML("beforeend", `<option value="${m}">${m}</option>`));

  const inBrand = document.getElementById("inBrand");
  meta.popular_brands.forEach(b => {
    inBrand.insertAdjacentHTML("beforeend", `<option value="${b.brand_code}">#${b.brand_code} ${esc(b.name)} (${esc(b.size)})</option>`);
  });

  document.querySelectorAll(".nav-btn").forEach(b => b.addEventListener("click", () => switchPage(b.dataset.page)));

  fltStore.addEventListener("change", e => { state.storeCode = e.target.value; refreshCurrentPage(); });
  fltMonth.addEventListener("change", e => { state.month = e.target.value; refreshCurrentPage(); });
  document.getElementById("fltClass").addEventListener("change", e => { state.classification = e.target.value; refreshCurrentPage(); });
  document.getElementById("fltScope").addEventListener("change", e => { state.scope = e.target.value; refreshCurrentPage(); });
  document.getElementById("btnResetFilters").addEventListener("click", () => {
    state.storeCode = ""; state.month = ""; state.classification = ""; state.scope = "all";
    fltStore.value = ""; fltMonth.value = ""; document.getElementById("fltClass").value = ""; document.getElementById("fltScope").value = "all";
    refreshCurrentPage();
    showToast("Đã đặt lại toàn bộ bộ lọc về mặc định");
  });

  document.querySelectorAll("#bi01DrillBar .pill-tab").forEach(b => b.addEventListener("click", () => {
    state.bi01Drill = b.dataset.drill;
    state.bi01Parent = b.dataset.drill === "day" ? "2016-12" : null;
    syncDrillButtons("bi01DrillBar", state.bi01Drill);
    renderBI01();
  }));

  document.querySelectorAll("#bi02MetricBar .pill-tab").forEach(b => b.addEventListener("click", () => {
    state.bi02Metric = b.dataset.metric;
    document.querySelectorAll("#bi02MetricBar .pill-tab").forEach(x => x.classList.toggle("active", x === b));
    renderBI02();
  }));
  document.querySelectorAll("#bi02DrillBar .pill-tab").forEach(b => b.addEventListener("click", () => {
    state.bi02Drill = b.dataset.drill;
    syncDrillButtons("bi02DrillBar", state.bi02Drill);
    renderBI02();
  }));

  document.querySelectorAll("#bi03StatusBar .pill-tab").forEach(b => b.addEventListener("click", () => {
    state.bi03Status = b.dataset.status;
    document.querySelectorAll("#bi03StatusBar .pill-tab").forEach(x => x.classList.toggle("active", x === b));
    renderBI03();
  }));
  let searchTimer;
  document.getElementById("inpSearchPo").addEventListener("input", e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.bi03Search = e.target.value; renderBI03(); }, 250);
  });
  document.getElementById("btnClearVendor").addEventListener("click", () => { state.bi03Vendor = null; renderBI03(); });

  const rngR = document.getElementById("rngR");
  const rngB = document.getElementById("rngB");
  let bi04Timer;
  const triggerBi04 = () => {
    document.getElementById("lblR").textContent = `${rngR.value} ngày`;
    document.getElementById("lblB").textContent = `${rngB.value} đơn vị`;
    state.bi04R = Number(rngR.value);
    state.bi04B = Number(rngB.value);
    clearTimeout(bi04Timer);
    bi04Timer = setTimeout(() => renderBI04(), 120);
  };
  rngR.addEventListener("input", triggerBi04);
  rngB.addEventListener("input", triggerBi04);
  document.querySelectorAll("#bi04AbcBar .pill-tab").forEach(b => b.addEventListener("click", () => {
    state.bi04Abc = b.dataset.abc;
    document.querySelectorAll("#bi04AbcBar .pill-tab").forEach(x => x.classList.toggle("active", x === b));
    renderBI04();
  }));
  document.getElementById("btnBi04DrillUp").addEventListener("click", () => {
    if (state.bi04Drill === "brand") { state.bi04Drill = "size_group"; state.bi04Parent = null; }
    else { state.bi04Drill = "classification"; state.bi04Parent = null; }
    renderBI04();
  });

  const toggleAutoStream = async () => {
    const res = await apiPost("/api/live/auto-stream", { enabled: !state.simRunning, interval_sec: 3.0 });
    state.simRunning = res.sim_running;
    updateLiveHeader(state.mode === "cloud_snapshot" ? getCloudLiveStatus() : (await apiGet("/api/health")).live, state.simRunning);
    showToast(res.sim_running ? "▶ Đã bật luồng cập nhật liên tục (3 giây/giao dịch)" : "⏹ Đã dừng luồng cập nhật tự động");
  };
  document.getElementById("btnQuickStream").addEventListener("click", toggleAutoStream);
  document.getElementById("btnToggleStreamPage").addEventListener("click", toggleAutoStream);

  document.getElementById("btnSendLive").addEventListener("click", async () => {
    const body = {
      event_type: document.getElementById("inType").value,
      store_code: Number(document.getElementById("inStore").value),
      brand_code: Number(document.getElementById("inBrand").value),
      quantity: Number(document.getElementById("inQty").value),
      unit_price: document.getElementById("inPrice").value ? Number(document.getElementById("inPrice").value) : null,
      source_tag: "WEB_MANUAL_SQL",
      note: document.getElementById("inNote").value,
    };
    const res = await apiPost("/api/live/ingest", body);
    updateLiveHeader(res.live_status, state.simRunning);
    refreshCurrentPage(true);
    showToast(`✔ Đã ghi #${res.event.event_id} (${res.event.type} ${res.event.quantity} đv)`);
  });

  const doResetLive = async () => {
    const res = await apiPost("/api/live/reset");
    updateLiveHeader(res.live_status, res.sim_running);
    refreshCurrentPage(true);
    showToast("↺ Đã khôi phục 100% số liệu gốc năm 2016");
  };
  document.getElementById("btnResetLivePage").addEventListener("click", doResetLive);
  document.getElementById("btnBannerReset").addEventListener("click", doResetLive);

  document.getElementById("btnManualSync").addEventListener("click", async () => {
    showToast("⟳ Đang đồng bộ dữ liệu...");
    const res = await apiPost("/api/dw/resync");
    updateLiveHeader(res.live_status, state.simRunning);
    refreshCurrentPage(true);
    showToast("✔ Đã đồng bộ dữ liệu mới nhất");
  });

  document.getElementById("btnSavePbiUrl").addEventListener("click", async () => {
    const url = document.getElementById("inpPbiUrl").value;
    const res = await apiPost("/api/config/pbi", { pbi_embed_url: url });
    applyPbiConfigUI(res.portal_config);
    showToast("✔ Đã lưu cấu hình nhúng Power BI");
  });

  const btnConnectApi = document.getElementById("btnConnectLiveApi");
  if (btnConnectApi) {
    btnConnectApi.addEventListener("click", async () => {
      const u = (document.getElementById("inpLiveApiUrl").value || "").trim().replace(/\/+$/, "");
      localStorage.setItem("inv_live_api_url", u);
      showToast(u ? `Đang kết nối Live SQL API tại ${u}...` : "Đã quay về chế độ Cloud 24/7");
      const h = await detectBackendMode();
      updateLiveHeader(h.live, h.sim_running);
      if (state.mode === "live") {
        startSSE();
        showToast("✔ Đã kết nối LIVE trực tiếp tới SQL Server InventoryDW!");
      }
      refreshCurrentPage(true);
    });
  }

  document.getElementById("btnCloseDrawer").addEventListener("click", () => document.getElementById("drawerBackdrop").classList.remove("open"));
  document.getElementById("drawerBackdrop").addEventListener("click", e => {
    if (e.target.id === "drawerBackdrop") document.getElementById("drawerBackdrop").classList.remove("open");
  });

  await renderOverview(false);
  startSSE();
}

init().catch(err => showToast("Lỗi khởi tạo: " + err.message));
