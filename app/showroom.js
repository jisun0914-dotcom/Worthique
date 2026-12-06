/**
 * Worthique (워티크) — My Private Gallery (나만의 명품 쇼룸)
 * ---------------------------------------------------------------------------
 * 보석함에 담긴 실제 제품을 골라, 한 장의 매거진 화보로 그려 주는 기능입니다.
 *
 *  · 진입   : 보석함 상단 `쇼룸` 버튼 (index.html)
 *  · 구성   : 템플릿 4종(아이보리 / 블랙&골드 / 패션 매거진 / 미니멀 뮤지엄)
 *             규격 2종(1080×1350 피드·쓰레드 / 1080×1920 스토리)
 *             컬렉션 이름·소개 문구, 제품 선택·순서(끌기 + ▲▼), 표시 항목 토글
 *  · 출력   : HTML5 Canvas 로 실제 PNG 렌더 → 미리보기 / 저장 / 공유
 *  · 기본값 : 가격·현재 가치·상승률은 꺼짐(비공개). 브랜드명·제품명만 켜짐.
 *
 * 데이터는 window.WorthiqueApp.state(보석함 items, 사진 서명 URL)에서만 읽고,
 * 아무것도 서버로 보내지 않습니다. 사진·글 모두 이 기기 안에서 그려집니다.
 * app.js 를 수정하지 않고 붙일 수 있게 따로 둔 파일입니다.
 */
(function () {
  "use strict";

  /* ================================================================ 상수 */
  const STORE_KEY = "worthique_showroom_v1";
  const SERIF = '"Cormorant Garamond","Noto Serif KR","Noto Serif CJK KR","Hahmlet",Georgia,serif';
  const SANS = '"Pretendard",-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif';

  const SIZES = {
    feed: { w: 1080, h: 1350, label: "피드 · 쓰레드", spec: "1080 × 1350", cap: 6 },
    story: { w: 1080, h: 1920, label: "스토리", spec: "1080 × 1920", cap: 9 }
  };

  const TEMPLATES = [
    { id: "ivory", name: "아이보리 갤러리", en: "Ivory Gallery", sw: ["#F7F3EA", "#C5A46D", "#17130E"] },
    { id: "noir", name: "블랙 & 골드", en: "Black & Gold", sw: ["#121212", "#D4B581", "#F3EDE2"] },
    { id: "editorial", name: "패션 매거진", en: "Editorial", sw: ["#F4EEE3", "#A8874F", "#14110D"] },
    { id: "museum", name: "미니멀 뮤지엄", en: "Minimal Museum", sw: ["#FFFFFF", "#E3DED4", "#1A1A1A"] }
  ];

  const TOGGLES = [
    { key: "brand", label: "브랜드명" },
    { key: "name", label: "제품명" },
    { key: "purchase", label: "구매가" },
    { key: "value", label: "현재 가치" },
    { key: "return", label: "상승률" }
  ];

  /* 템플릿 색 — 앱 테마와 무관하게 화보 자체의 팔레트를 씁니다. */
  const PAL = {
    ivory: {
      bg: "#F7F3EA", ink: "#16120C", sub: "#6E6557", gold: "#B79152", goldText: "#97763F",
      frame: "rgba(197,164,109,0.58)", mat: "#FFFFFF", matStroke: "rgba(197,164,109,0.40)",
      tile: "#F4EEE2", shadow: "rgba(70,58,38,0.13)", line: "rgba(197,164,109,0.45)"
    },
    noir: {
      bg: "#121212", ink: "#F4EEE3", sub: "#B8AF9F", gold: "#D4B581",
      frame: "rgba(212,181,129,0.46)", mat: "#EFE6D4", matStroke: "rgba(212,181,129,0.42)",
      tile: "#F8F2E4", shadow: "rgba(0,0,0,0.55)", line: "rgba(212,181,129,0.38)", goldText: "#D4B581"
    },
    editorial: {
      bg: "#F4EEE3", ink: "#14110D", sub: "#5D5548", gold: "#A8874F",
      frame: "rgba(168,135,79,0.42)", mat: "#FFFFFF", matStroke: "rgba(20,17,13,0.14)",
      tile: "#FFFFFF", shadow: "rgba(60,48,30,0.12)", line: "rgba(20,17,13,0.16)", goldText: "#8A6A34"
    },
    museum: {
      bg: "#FFFFFF", ink: "#1A1A1A", sub: "#8A857C", gold: "#B39B6E",
      frame: "rgba(120,110,95,0.20)", mat: "#FFFFFF", matStroke: "#E7E2D8",
      tile: "#FFFFFF", shadow: "rgba(40,36,30,0.05)", line: "#E7E2D8", goldText: "#967C49"
    }
  };

  /* ================================================================ 상태 */
  const settings = {
    title: "My Private Gallery",
    desc: "",
    template: "ivory",
    size: "feed",
    order: null,          // 담은 제품 id 순서 (null = 아직 한 번도 고르지 않음 → 전체 담기)
    show: { brand: true, name: true, purchase: false, value: false, return: false }
  };

  const ui = {
    built: false, el: {}, canvas: null, ctx: null,
    renderSeq: 0, timer: null, imgCache: new Map(), fontsReady: false,
    drag: null, busy: false
  };

  /* ================================================================ 저장 */
  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const o = JSON.parse(raw);
      if (!o || typeof o !== "object") return;
      if (typeof o.title === "string") settings.title = o.title.slice(0, 34);
      if (typeof o.desc === "string") settings.desc = o.desc.slice(0, 90);
      if (TEMPLATES.some((t) => t.id === o.template)) settings.template = o.template;
      if (SIZES[o.size]) settings.size = o.size;
      if (Array.isArray(o.order)) settings.order = o.order.filter((x) => typeof x === "string");
      if (o.show && typeof o.show === "object") {
        TOGGLES.forEach((t) => {
          if (typeof o.show[t.key] === "boolean") settings.show[t.key] = o.show[t.key];
        });
      }
    } catch (e) { /* 저장된 값이 깨졌으면 기본값으로 시작 */ }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        title: settings.title, desc: settings.desc, template: settings.template,
        size: settings.size, order: settings.order, show: settings.show
      }));
    } catch (e) { /* 사생활 보호 모드 등 저장이 막힌 경우 조용히 넘어갑니다 */ }
  }

  /* ============================================================ 데이터 접근 */
  function appState() {
    return (window.WorthiqueApp && window.WorthiqueApp.state) || {};
  }

  function vaultItems() {
    const list = appState().items;
    return Array.isArray(list) ? list.filter((it) => it && it.id) : [];
  }

  function findItem(id) {
    return vaultItems().find((it) => it.id === id) || null;
  }

  function photoUrlFor(it) {
    const p = it && it.photo_path;
    if (!p) return "";
    if (/^(data:image\/|https?:\/\/|blob:)/i.test(p)) return p;
    const urls = appState().urls || {};
    return urls[p] || "";
  }

  function brandText(b) {
    const s = String(b || "").trim();
    if (!s) return "";
    return /[가-힣]/.test(s) ? s : s.toUpperCase();
  }

  function initialsOf(b) {
    const s = String(b || "").trim();
    const m = s.match(/[A-Za-z가-힣]/g) || [];
    return m.slice(0, 2).join("").toUpperCase() || "W";
  }

  function won(n) {
    const v = Number(n);
    if (!isFinite(v) || v <= 0) return "";
    return v.toLocaleString("ko-KR") + "원";
  }

  function pctOf(it) {
    const pur = Number(it.purchase_price || 0);
    const cur = Number(it.current_price);
    if (!pur || !isFinite(cur) || cur <= 0) return null;
    return ((cur - pur) / pur) * 100;
  }

  /* 캡션에 들어갈 줄 — 표시 항목 토글을 그대로 따릅니다. */
  function captionLines(it, show) {
    const lines = [];
    const brand = brandText(it.brand);
    if (show.brand && brand) lines.push({ kind: "brand", text: brand });
    if (show.name && it.name) lines.push({ kind: "name", text: String(it.name) });

    const bits = [];
    if (show.purchase && it.purchase_price) bits.push("구매 " + won(it.purchase_price));
    if (show.value && it.current_price) bits.push("현재 " + won(it.current_price));
    if (show.return) {
      const pct = pctOf(it);
      if (pct !== null) bits.push((pct > 0 ? "+" : "") + pct.toFixed(1) + "%");
    }
    if (bits.length) lines.push({ kind: "price", text: bits.join("  ·  ") });
    return lines;
  }

  /* ============================================================== 글자 도구 */
  function setFont(ctx, weight, size, family) {
    ctx.font = weight + " " + Math.round(size * 10) / 10 + "px " + family;
  }

  function measureTracked(ctx, text, spacing) {
    const chars = Array.from(String(text));
    let w = 0;
    chars.forEach((c, i) => { w += ctx.measureText(c).width + (i < chars.length - 1 ? spacing : 0); });
    return w;
  }

  /* 자간을 직접 넣어 그립니다(캔버스 letterSpacing 미지원 기기 대비). */
  function drawTracked(ctx, text, x, y, o) {
    const size = o.size || 16;
    const spacing = o.spacing || 0;
    setFont(ctx, o.weight || 600, size, o.family || SANS);
    ctx.fillStyle = o.color || "#000";
    let str = String(text || "");
    if (!str) return 0;
    if (o.maxW) {
      while (str.length > 1 && measureTracked(ctx, str, spacing) > o.maxW) str = str.slice(0, -1);
      if (str !== String(text || "")) str = str.replace(/\s+$/, "") + "…";
    }
    const total = measureTracked(ctx, str, spacing);
    let cx = o.align === "center" ? x - total / 2 : o.align === "right" ? x - total : x;
    ctx.textAlign = "left";
    Array.from(str).forEach((c) => {
      ctx.fillText(c, cx, y);
      cx += ctx.measureText(c).width + spacing;
    });
    return total;
  }

  /* 현재 폰트 기준으로 폭에 맞게 줄이고, 넘치면 말줄임 */
  function clampText(ctx, text, maxW) {
    let str = String(text || "");
    if (!str || ctx.measureText(str).width <= maxW) return str;
    while (str.length > 1 && ctx.measureText(str + "…").width > maxW) str = str.slice(0, -1);
    return str.replace(/\s+$/, "") + "…";
  }

  function wrapText(ctx, text, maxW, maxLines) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = "";
    words.forEach((w) => {
      const trial = cur ? cur + " " + w : w;
      if (ctx.measureText(trial).width <= maxW) { cur = trial; return; }
      if (cur) { lines.push(cur); cur = ""; }
      if (ctx.measureText(w).width <= maxW) { cur = w; return; }
      Array.from(w).forEach((ch) => {
        const t2 = cur + ch;
        if (ctx.measureText(t2).width > maxW && cur) { lines.push(cur); cur = ch; }
        else cur = t2;
      });
    });
    if (cur) lines.push(cur);
    if (lines.length > maxLines) {
      const kept = lines.slice(0, maxLines);
      kept[maxLines - 1] = clampText(ctx, kept[maxLines - 1], maxW);
      return kept;
    }
    return lines;
  }

  function fitFontSize(ctx, text, maxW, start, min, weight, family) {
    let size = start;
    setFont(ctx, weight, size, family);
    while (size > min && ctx.measureText(String(text)).width > maxW) {
      size -= 2;
      setFont(ctx, weight, size, family);
    }
    return size;
  }

  /* =============================================================== 이미지 */
  function loadImage(url) {
    if (!url) return Promise.resolve(null);
    const hit = ui.imgCache.get(url);
    if (hit) return hit.promise;

    const rec = { promise: null, ok: null, at: Date.now() };
    rec.promise = new Promise((resolve) => {
      let settled = false;
      const done = (img) => {
        if (settled) return;
        settled = true;
        rec.ok = !!img;
        rec.at = Date.now();
        resolve(img || null);
      };

      const img = new Image();
      img.crossOrigin = "anonymous";     // 캔버스가 오염되지 않게(저장·공유 가능)
      img.decoding = "async";
      img.onload = () => done(img);
      img.onerror = () => {
        /* 2차 시도: fetch → blob URL. CORS가 허용되면 이 역시 캔버스를 오염시키지 않습니다. */
        if (typeof fetch !== "function") return done(null);
        fetch(url, { mode: "cors", cache: "force-cache" })
          .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("http " + r.status))))
          .then((blob) => {
            const objUrl = URL.createObjectURL(blob);
            const img2 = new Image();
            img2.onload = () => done(img2);
            img2.onerror = () => { try { URL.revokeObjectURL(objUrl); } catch (e) {} done(null); };
            img2.src = objUrl;
          })
          .catch(() => done(null));
      };
      img.src = url;
    });
    ui.imgCache.set(url, rec);
    return rec.promise;
  }

  /* 실패했던 사진은 잠시 뒤 다시 시도 (서명 URL이 새로 발급되면 성공할 수 있음) */
  function forgetStaleFailures() {
    ui.imgCache.forEach((rec, url) => {
      if (rec.ok === false && Date.now() - rec.at > 45000) ui.imgCache.delete(url);
    });
  }

  function drawContain(ctx, img, x, y, w, h) {
    const iw = img.width || img.naturalWidth;
    const ih = img.height || img.naturalHeight;
    if (!iw || !ih || w <= 0 || h <= 0) return false;
    const k = Math.min(w / iw, h / ih);
    const dw = iw * k;
    const dh = ih * k;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    return true;
  }

  /* 사진이 없거나 불러오지 못했을 때 — 브랜드 모노그램 매트 */
  function drawMonogram(ctx, it, x, y, w, h, p) {
    ctx.save();
    ctx.fillStyle = p.tile;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = p.matStroke;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    const size = Math.min(w, h) * 0.2;
    setFont(ctx, 500, size, SERIF);
    ctx.fillStyle = p.gold;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initialsOf(it && it.brand), x + w / 2, y + h / 2 + size * 0.04);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.restore();
  }

  function ensureFonts() {
    if (ui.fontsReady) return Promise.resolve();
    const jobs = [];
    try {
      if (document.fonts && document.fonts.load) {
        jobs.push(document.fonts.load('500 64px "Cormorant Garamond"'));
        jobs.push(document.fonts.load('600 40px "Cormorant Garamond"'));
      }
      if (document.fonts && document.fonts.ready) jobs.push(document.fonts.ready);
    } catch (e) { /* 폰트 로드 실패는 치명적이지 않습니다 */ }
    return Promise.all(jobs).catch(() => {}).then(() => { ui.fontsReady = true; });
  }

  /* ======================================================= 그리기: 공통 조각 */
  /* 한글이 섞인 이름은 자간을 좁혀야 글자가 끊겨 보이지 않습니다. */
  function trackFor(text, base) {
    return /[가-힣]/.test(String(text || "")) ? base * 0.4 : base;
  }

  function drawCaption(ctx, p, it, box, show) {
    const k = box.scale || 1;
    const cx = box.x + box.w / 2;
    let y = box.y + 22 * k;
    const lines = captionLines(it, show);
    lines.forEach((ln) => {
      if (ln.kind === "brand") {
        drawTracked(ctx, ln.text, cx, y, {
          size: 15 * k, weight: 700, spacing: trackFor(ln.text, 3.2 * k), color: p.goldText, align: "center", maxW: box.w
        });
        y += 26 * k;
      } else if (ln.kind === "name") {
        setFont(ctx, 500, 21 * k, SANS);
        ctx.fillStyle = p.ink;
        ctx.textAlign = "center";
        ctx.fillText(clampText(ctx, ln.text, box.w), cx, y);
        y += 29 * k;
      } else if (ln.kind === "price") {
        setFont(ctx, 400, 15 * k, SANS);
        ctx.fillStyle = p.sub;
        ctx.textAlign = "center";
        ctx.fillText(clampText(ctx, ln.text, box.w), cx, y);
        y += 23 * k;
      }
    });
    ctx.textAlign = "left";
  }

  function drawFramedCell(ctx, p, entry, box, show) {
    const { x, y, w, matH, pad } = box;
    ctx.save();
    ctx.shadowColor = p.shadow;
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = p.mat;
    ctx.fillRect(x, y, w, matH);
    ctx.restore();

    ctx.strokeStyle = p.matStroke;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, matH - 1);

    const ix = x + pad;
    const iy = y + pad;
    const iw = w - pad * 2;
    const ih = matH - pad * 2;
    let drawn = false;
    if (entry.img) drawn = drawContain(ctx, entry.img, ix, iy, iw, ih);
    if (!drawn) drawMonogram(ctx, entry.item, ix, iy, iw, ih, p);

    drawCaption(ctx, p, entry.item, {
      x, y: y + matH + 18, w, scale: Math.min(1.1, Math.max(0.78, w / 300)) * (box.boost || 1)
    }, show);
  }

  function gridCols(n) {
    if (n <= 1) return 1;
    if (n === 2) return 2;
    if (n === 3) return 3;
    if (n === 4) return 2;
    return 3;
  }

  function drawEmptyArea(ctx, p, area, text) {
    ctx.save();
    ctx.strokeStyle = p.matStroke;
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 8]);
    ctx.strokeRect(area.x + 0.5, area.y + 0.5, area.w - 1, area.h - 1);
    ctx.setLineDash([]);
    setFont(ctx, 400, 20, SANS);
    ctx.fillStyle = p.sub;
    ctx.textAlign = "center";
    ctx.fillText(text, area.x + area.w / 2, area.y + area.h / 2);
    ctx.textAlign = "left";
    ctx.restore();
  }

  /* ============================================== 템플릿 1·2: 아이보리 / 블랙&골드 */
  function drawFramed(ctx, cfg, p) {
    const W = cfg.W;
    const H = cfg.H;

    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, W, H);

    /* 얇은 골드 헤어라인 프레임 */
    ctx.strokeStyle = p.frame;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(40, 40, W - 80, H - 80);

    drawTracked(ctx, "PRIVATE COLLECTION", W / 2, 116, {
      size: 17, weight: 600, spacing: 7, color: p.gold, align: "center", maxW: W - 260
    });
    ctx.fillStyle = p.frame;
    ctx.fillRect(W / 2 - 32, 134, 64, 1);

    const title = (cfg.title || "").trim() || "My Private Gallery";
    const tSize = fitFontSize(ctx, title, W - 260, 68, 40, 600, SERIF);
    setFont(ctx, 600, tSize, SERIF);
    ctx.fillStyle = p.ink;
    ctx.textAlign = "center";
    ctx.fillText(clampText(ctx, title, W - 240), W / 2, 244);
    ctx.textAlign = "left";

    let gridTop = 306;
    if (cfg.desc) {
      setFont(ctx, 400, 24, SANS);
      ctx.fillStyle = p.sub;
      ctx.textAlign = "center";
      const dLines = wrapText(ctx, cfg.desc, 780, 2);
      dLines.forEach((ln, i) => ctx.fillText(ln, W / 2, 306 + i * 36));
      ctx.textAlign = "left";
      gridTop = 306 + dLines.length * 36 + 22;
    }

    const footerTop = H - 172;
    const area = { x: 84, y: gridTop + 8, w: W - 168, h: footerTop - 30 - (gridTop + 8) };

    const items = cfg.items;
    if (!items.length) {
      drawEmptyArea(ctx, p, area, "보석함에서 제품을 담아 주세요");
    } else {
      const cols = gridCols(items.length);
      const gapX = 30;
      const gapY = 34;
      const capH = 86;
      const aspect = 0.8;
      const rows = Math.ceil(items.length / cols);

      let cellW = (area.w - gapX * (cols - 1)) / cols;
      let pad = Math.max(8, cellW * 0.038);
      let photoH = cellW / aspect;
      let matH = photoH + pad * 2;
      let cellH = matH + 18 + capH;
      let totalH = rows * cellH + gapY * (rows - 1);

      if (totalH > area.h) {
        const k = (area.h - gapY * (rows - 1)) / (rows * cellH);
        cellW *= k; pad *= k; photoH *= k; matH *= k; cellH *= k;
        totalH = area.h;
      }

      const startY = area.y + (area.h - totalH) / 2;
      for (let r = 0; r < rows; r++) {
        const row = items.slice(r * cols, r * cols + cols);
        const rowW = row.length * cellW + (row.length - 1) * gapX;
        const rowX = area.x + (area.w - rowW) / 2;
        row.forEach((entry, i) => {
          drawFramedCell(ctx, p, entry, {
            x: rowX + i * (cellW + gapX),
            y: startY + r * (cellH + gapY),
            w: cellW, matH, pad, boost: cfg.H > 1500 ? 1.14 : 1
          }, cfg.show);
        });
      }
    }

    /* 하단 워드마크 + 슬로건 */
    ctx.fillStyle = p.frame;
    ctx.fillRect(W / 2 - 40, footerTop, 80, 1);
    setFont(ctx, 600, 34, SERIF);
    ctx.fillStyle = p.ink;
    ctx.textAlign = "center";
    ctx.fillText("Worthique", W / 2, footerTop + 62);
    ctx.textAlign = "left";
    drawTracked(ctx, "명품을 넘어, 자산으로", W / 2, footerTop + 100, {
      size: 17, weight: 400, spacing: 5, color: p.sub, align: "center"
    });
  }

  /* ==================================================== 템플릿 3: 패션 매거진 */
  function drawEditorial(ctx, cfg, p) {
    const W = cfg.W;
    const H = cfg.H;
    const M = 74;
    const items = cfg.items;

    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, W, H);

    drawTracked(ctx, "PRIVATE COLLECTION", M, 76, {
      size: 15, weight: 600, spacing: 6, color: p.gold, align: "left"
    });
    drawTracked(ctx, "NO. 01", W - M, 76, {
      size: 15, weight: 600, spacing: 6, color: p.sub, align: "right"
    });

    const heroOnly = items.length <= 1;
    const heroY = 96;
    const heroH = Math.round(H * (heroOnly ? 0.54 : 0.42));

    /* 화보 한 장이 페이지를 가로로 꽉 채우는 면 — 사진은 잘리지 않게 매트 위에 그대로 */
    ctx.fillStyle = p.tile;
    ctx.fillRect(0, heroY, W, heroH);
    ctx.fillStyle = p.line;
    ctx.fillRect(0, heroY + heroH, W, 1);

    if (items.length) {
      const hero = items[0];
      let drawn = false;
      if (hero.img) drawn = drawContain(ctx, hero.img, 52, heroY + 16, W - 104, heroH - 32);
      if (!drawn) drawMonogram(ctx, hero.item, 52, heroY + 16, W - 104, heroH - 32, p);
    } else {
      drawEmptyArea(ctx, p, { x: 52, y: heroY + 16, w: W - 104, h: heroH - 32 }, "보석함에서 제품을 담아 주세요");
    }

    const title = (cfg.title || "").trim() || "My Private Gallery";
    let tSize = fitFontSize(ctx, title, W - M * 2, 84, 44, 500, SERIF);
    setFont(ctx, 500, tSize, SERIF);
    const tLines = wrapText(ctx, title, W - M * 2, 2);
    let ty = heroY + heroH + Math.round(tSize * 0.86);
    ctx.fillStyle = p.ink;
    ctx.textAlign = "left";
    tLines.forEach((ln, i) => ctx.fillText(ln, M, ty + i * Math.round(tSize * 1.02)));

    let cursor = ty + (tLines.length - 1) * Math.round(tSize * 1.02) + 18;
    ctx.fillStyle = p.gold;
    ctx.fillRect(M, cursor, 64, 2);
    cursor += 42;

    if (cfg.desc) {
      setFont(ctx, 400, 23, SANS);
      ctx.fillStyle = p.sub;
      const dLines = wrapText(ctx, cfg.desc, W - M * 2 - 40, 2);
      dLines.forEach((ln, i) => ctx.fillText(ln, M, cursor + i * 32));
      cursor += dLines.length * 32 + 10;
    }

    /* 나머지 제품 — 잡지의 컨택트시트처럼 */
    const rest = items.slice(1);
    const footerTop = H - 104;
    if (rest.length) {
      const stripTop = cursor + 26;
      const stripH = footerTop - 24 - stripTop;
      if (stripH > 90) {
        const rows = rest.length <= 5 ? 1 : Math.ceil(rest.length / 4);
        const cols = Math.ceil(rest.length / rows);
        const gap = 16;
        const rawH = (stripH - gap * (rows - 1)) / rows;
        const rawW = (W - M * 2 - gap * (cols - 1)) / cols;
        const cellW = Math.min(rawW, 340);
        const cellH = Math.min(rawH, cellW * 1.5 + 34);
        const capH = 34;
        const rowsTotalH = rows * cellH + gap * (rows - 1);
        const stripY = stripTop + Math.max(0, (stripH - rowsTotalH) / 2);
        for (let r = 0; r < rows; r++) {
          const row = rest.slice(r * cols, r * cols + cols);
          const rowW = row.length * cellW + (row.length - 1) * gap;
          const rowX = M + ((W - M * 2) - rowW) / 2;
          row.forEach((entry, i) => {
            const x = rowX + i * (cellW + gap);
            const y = stripY + r * (cellH + gap);
            const ih = cellH - capH;
            ctx.fillStyle = p.tile;
            ctx.fillRect(x, y, cellW, ih);
            let drawn = false;
            if (entry.img) drawn = drawContain(ctx, entry.img, x + 8, y + 8, cellW - 16, ih - 16);
            if (!drawn) drawMonogram(ctx, entry.item, x + 8, y + 8, cellW - 16, ih - 16, p);

            const idx = String(r * cols + i + 2).padStart(2, "0");
            const brand = cfg.show.brand ? brandText(entry.item.brand) : "";
            drawTracked(ctx, brand ? idx + "  " + brand : idx, x, y + ih + 22, {
              size: 11.5, weight: 600, spacing: trackFor(brand, 2.4), color: p.sub, align: "left", maxW: cellW
            });
          });
        }
      }
    }

    /* 콜로폰 */
    ctx.fillStyle = p.line;
    ctx.fillRect(M, footerTop, W - M * 2, 1);
    setFont(ctx, 600, 26, SERIF);
    ctx.fillStyle = p.ink;
    ctx.textAlign = "left";
    ctx.fillText("Worthique", M, footerTop + 52);
    ctx.textAlign = "left";
    drawTracked(ctx, "명품을 넘어, 자산으로", W - M, footerTop + 52, {
      size: 13, weight: 500, spacing: 4, color: p.sub, align: "right"
    });
  }

  /* ==================================================== 템플릿 4: 미니멀 뮤지엄 */
  function drawMuseum(ctx, cfg, p) {
    const W = cfg.W;
    const H = cfg.H;
    const M = 92;
    const items = cfg.items;

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);

    drawTracked(ctx, "PRIVATE COLLECTION", M, 112, {
      size: 13, weight: 600, spacing: 6.5, color: p.gold, align: "left"
    });

    const title = (cfg.title || "").trim() || "My Private Gallery";
    const tSize = fitFontSize(ctx, title, W - M * 2, 44, 26, 500, SERIF);
    setFont(ctx, 500, tSize, SERIF);
    ctx.fillStyle = p.ink;
    ctx.textAlign = "left";
    ctx.fillText(clampText(ctx, title, W - M * 2), M, 178);

    ctx.fillStyle = p.line;
    ctx.fillRect(M, 210, W - M * 2, 1);

    let cursor = 252;
    if (cfg.desc) {
      setFont(ctx, 400, 19, SANS);
      ctx.fillStyle = p.sub;
      const dLines = wrapText(ctx, cfg.desc, W - M * 2, 2);
      dLines.forEach((ln, i) => ctx.fillText(ln, M, cursor + i * 30));
      cursor += dLines.length * 30 + 34;
    }

    const footerTop = H - 118;
    const area = { x: M, y: cursor + 6, w: W - M * 2, h: footerTop - 34 - (cursor + 6) };

    if (!items.length) {
      drawEmptyArea(ctx, p, area, "보석함에서 제품을 담아 주세요");
    } else {
      const n = items.length;
      const cols = n === 1 ? 1 : n <= 4 ? 2 : 3;
      const rows = Math.ceil(n / cols);
      const gapX = 34;
      const gapY = 40;
      const capH = 64;
      const aspect = 0.86;

      let cellW = (area.w - gapX * (cols - 1)) / cols;
      let photoH = cellW / aspect;
      let cellH = photoH + 16 + capH;
      let totalH = rows * cellH + gapY * (rows - 1);
      if (totalH > area.h) {
        const k = (area.h - gapY * (rows - 1)) / (rows * cellH);
        cellW *= k; photoH *= k; cellH *= k;
        totalH = area.h;
      }
      const startY = area.y + (area.h - totalH) / 2;

      for (let r = 0; r < rows; r++) {
        const row = items.slice(r * cols, r * cols + cols);
        const rowW = row.length * cellW + (row.length - 1) * gapX;
        const rowX = area.x + (area.w - rowW) / 2;
        row.forEach((entry, i) => {
          const x = rowX + i * (cellW + gapX);
          const y = startY + r * (cellH + gapY);
          ctx.fillStyle = p.tile;
          ctx.fillRect(x, y, cellW, photoH);
          let drawn = false;
          if (entry.img) drawn = drawContain(ctx, entry.img, x + 12, y + 12, cellW - 24, photoH - 24);
          if (!drawn) drawMonogram(ctx, entry.item, x + 12, y + 12, cellW - 24, photoH - 24, p);
          ctx.strokeStyle = p.matStroke;
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, photoH - 1);

          /* 얇은 캡션 — 뮤지엄 명패처럼 */
          const no = String(r * cols + i + 1).padStart(2, "0");
          const brand = cfg.show.brand ? brandText(entry.item.brand) : "";
          const head = brand ? no + " — " + brand : no;
          const mBoost = cfg.H > 1500 ? 1.15 : 1;
          drawTracked(ctx, head, x + cellW / 2, y + photoH + 26 * mBoost, {
            size: 11 * mBoost, weight: 600, spacing: trackFor(brand, 2.6), color: p.sub, align: "center", maxW: cellW
          });
          if (cfg.show.name && entry.item.name) {
            setFont(ctx, 400, 13 * mBoost, SANS);
            ctx.fillStyle = p.ink;
            ctx.textAlign = "center";
            ctx.fillText(clampText(ctx, entry.item.name, cellW), x + cellW / 2, y + photoH + 48 * mBoost);
          }
          const bits = [];
          if (cfg.show.purchase && entry.item.purchase_price) bits.push("구매 " + won(entry.item.purchase_price));
          if (cfg.show.value && entry.item.current_price) bits.push("현재 " + won(entry.item.current_price));
          if (cfg.show.return) {
            const pct = pctOf(entry.item);
            if (pct !== null) bits.push((pct > 0 ? "+" : "") + pct.toFixed(1) + "%");
          }
          if (bits.length) {
            setFont(ctx, 400, 10.5 * mBoost, SANS);
            ctx.fillStyle = p.sub;
            ctx.textAlign = "center";
            ctx.fillText(clampText(ctx, bits.join("  ·  "), cellW), x + cellW / 2, y + photoH + 64 * mBoost);
          }
          ctx.textAlign = "left";
        });
      }
    }

    /* 하단 — 아주 조용한 워드마크 */
    ctx.fillStyle = p.line;
    ctx.fillRect(M, footerTop, W - M * 2, 1);
    setFont(ctx, 500, 22, SERIF);
    ctx.fillStyle = p.ink;
    ctx.textAlign = "center";
    ctx.fillText("Worthique", W / 2, footerTop + 46);
    ctx.textAlign = "left";
    drawTracked(ctx, "명품을 넘어, 자산으로", W / 2, footerTop + 72, {
      size: 11, weight: 400, spacing: 3.4, color: p.sub, align: "center"
    });
  }

  function drawScene(ctx, cfg) {
    ctx.clearRect(0, 0, cfg.W, cfg.H);
    ctx.textBaseline = "alphabetic";
    const p = PAL[settings.template] || PAL.ivory;
    if (settings.template === "editorial") drawEditorial(ctx, cfg, p);
    else if (settings.template === "museum") drawMuseum(ctx, cfg, p);
    else drawFramed(ctx, cfg, p);
  }

  /* ============================================================ 미리보기 렌더 */
  function renderSoon() {
    clearTimeout(ui.timer);
    ui.timer = setTimeout(renderPreview, 70);
  }

  function selectedItems() {
    if (!Array.isArray(settings.order)) return [];
    return settings.order.map(findItem).filter(Boolean);
  }

  async function renderPreview() {
    if (!ui.canvas) return;
    const seq = ++ui.renderSeq;
    const size = SIZES[settings.size] || SIZES.feed;

    if (ui.canvas.width !== size.w || ui.canvas.height !== size.h) {
      ui.canvas.width = size.w;
      ui.canvas.height = size.h;
    }
    const ctx = ui.canvas.getContext("2d");
    if (!ctx) return;

    await ensureFonts();
    if (seq !== ui.renderSeq) return;

    const picked = selectedItems();
    const imgs = await Promise.all(picked.map((it) => loadImage(photoUrlFor(it))));
    if (seq !== ui.renderSeq) return;

    drawScene(ctx, {
      W: size.w,
      H: size.h,
      title: settings.title,
      desc: settings.desc,
      show: settings.show,
      items: picked.map((it, i) => ({ item: it, img: imgs[i] }))
    });

    if (ui.el.spec) ui.el.spec.textContent = size.spec;
  }

  /* ============================================================== 작은 토스트 */
  function toast(msg) {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => t.classList.remove("show"), 2600);
  }

  /* ================================================================ UI 구축 */
  const MARKUP = `
  <div class="modal-backdrop sr-backdrop" id="showroomModal" aria-hidden="true">
    <div class="modal-sheet sr-sheet" role="dialog" aria-modal="true" aria-label="나만의 명품 쇼룸">
      <div class="sr-head">
        <div class="sr-head-l">
          <div class="sr-eyebrow">My Private Gallery</div>
          <h3 class="sr-head-title">나만의 명품 쇼룸</h3>
        </div>
        <button class="modal-close sr-close" id="srClose" type="button" aria-label="닫기">✕</button>
      </div>

      <div class="sr-stage">
        <div class="sr-stage-inner">
          <canvas id="srCanvas" width="1080" height="1350" aria-label="쇼룸 미리보기"></canvas>
        </div>
        <div class="sr-stage-meta">
          <span class="sr-badge" id="srSpec">1080 × 1350</span>
          <span class="sr-stage-hint" id="srStageHint">미리보기 · 저장하면 이 크기 그대로</span>
        </div>
      </div>

      <div class="sr-body" id="srBody">
        <section class="sr-sec">
          <div class="sr-sec-head"><span class="sr-sec-title">컬렉션</span></div>
          <input class="form-input sr-input" id="srTitle" maxlength="34" placeholder="My Private Gallery" autocomplete="off" />
          <textarea class="form-input sr-textarea" id="srDesc" maxlength="90" rows="2" placeholder="소개 문구 (선택) — 예: 2026년, 나의 작은 컬렉션"></textarea>
          <div class="sr-counter" id="srDescCount">0 / 90</div>
        </section>

        <section class="sr-sec">
          <div class="sr-sec-head"><span class="sr-sec-title">템플릿</span></div>
          <div class="sr-tpl-grid" id="srTemplates"></div>
        </section>

        <section class="sr-sec">
          <div class="sr-sec-head"><span class="sr-sec-title">규격</span></div>
          <div class="sr-seg" id="srSizes"></div>
        </section>

        <section class="sr-sec">
          <div class="sr-sec-head">
            <span class="sr-sec-title">담을 제품 <em id="srCount">0 / 6</em></span>
            <span class="sr-sec-tools">
              <button type="button" class="sr-link" id="srPickAll">전체 담기</button>
              <span class="sr-dot">·</span>
              <button type="button" class="sr-link" id="srClearAll">모두 빼기</button>
            </span>
          </div>
          <div class="sr-note" id="srCapNote" hidden></div>
          <div class="sr-picked" id="srPicked"></div>
          <div class="sr-others-head" id="srOthersHead" hidden>보석함의 다른 제품 <span>눌러서 담기</span></div>
          <div class="sr-others" id="srOthers"></div>
          <div class="sr-empty" id="srNoItems" hidden>보석함에 등록된 제품이 없어요.<br />먼저 제품을 등록하면 쇼룸에 담을 수 있습니다.</div>
        </section>

        <section class="sr-sec">
          <div class="sr-sec-head">
            <span class="sr-sec-title">표시 항목</span>
            <span class="sr-sec-sub">가격 정보는 기본으로 꺼져 있습니다</span>
          </div>
          <div class="sr-toggles" id="srToggles"></div>
        </section>

        <p class="sr-privacy">사진과 기록은 이 기기 안에서만 그려지고, 공유하기를 누르기 전에는 어디에도 올라가지 않습니다.</p>
      </div>

      <div class="sr-actions">
        <button class="btn btn-outline sr-act" id="srSave" type="button">이미지 저장</button>
        <button class="btn btn-gold sr-act sr-act-main" id="srShare" type="button">공유하기</button>
      </div>
    </div>
  </div>
  <div class="sr-fallback" id="srFallback" hidden>
    <img id="srFallbackImg" alt="저장할 쇼룸 이미지" />
    <div class="sr-fallback-bar">
      <span>이미지를 길게 눌러 <b>사진에 저장</b>을 선택하세요.</span>
      <button class="btn btn-outline btn-sm" id="srFallbackClose" type="button">닫기</button>
    </div>
  </div>`;

  function build() {
    if (ui.built) return;
    const host = document.createElement("div");
    host.innerHTML = MARKUP;
    document.body.appendChild(host);

    ui.el.root = host;
    ui.el.modal = document.getElementById("showroomModal");
    ui.el.canvas = document.getElementById("srCanvas");
    ui.canvas = ui.el.canvas;
    ui.el.title = document.getElementById("srTitle");
    ui.el.desc = document.getElementById("srDesc");
    ui.el.descCount = document.getElementById("srDescCount");
    ui.el.templates = document.getElementById("srTemplates");
    ui.el.sizes = document.getElementById("srSizes");
    ui.el.toggles = document.getElementById("srToggles");
    ui.el.picked = document.getElementById("srPicked");
    ui.el.others = document.getElementById("srOthers");
    ui.el.othersHead = document.getElementById("srOthersHead");
    ui.el.count = document.getElementById("srCount");
    ui.el.capNote = document.getElementById("srCapNote");
    ui.el.noItems = document.getElementById("srNoItems");
    ui.el.spec = document.getElementById("srSpec");
    ui.el.stageHint = document.getElementById("srStageHint");
    ui.el.body = document.getElementById("srBody");
    ui.el.fallback = document.getElementById("srFallback");
    ui.el.fallbackImg = document.getElementById("srFallbackImg");

    /* -------- 컬렉션 글 */
    ui.el.title.addEventListener("input", () => {
      settings.title = ui.el.title.value.slice(0, 34);
      saveSettings();
      renderSoon();
    });
    ui.el.desc.addEventListener("input", () => {
      settings.desc = ui.el.desc.value.slice(0, 90);
      ui.el.descCount.textContent = settings.desc.length + " / 90";
      saveSettings();
      renderSoon();
    });

    /* -------- 템플릿 */
    ui.el.templates.innerHTML = TEMPLATES.map((t) => `
      <button type="button" class="sr-tpl" data-tpl="${t.id}">
        <span class="sr-tpl-swatch" aria-hidden="true"><i style="background:${t.sw[0]}"></i><i style="background:${t.sw[1]}"></i><i style="background:${t.sw[2]}"></i></span>
        <span class="sr-tpl-name">${t.name}</span>
        <span class="sr-tpl-en">${t.en}</span>
      </button>`).join("");
    ui.el.templates.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tpl]");
      if (!btn) return;
      settings.template = btn.dataset.tpl;
      saveSettings();
      paintChips();
      renderSoon();
    });

    /* -------- 규격 */
    ui.el.sizes.innerHTML = Object.keys(SIZES).map((k) => `
      <button type="button" class="sr-size" data-size="${k}">
        <span class="sr-size-name">${SIZES[k].label}</span>
        <span class="sr-size-spec">${SIZES[k].spec}</span>
      </button>`).join("");
    ui.el.sizes.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-size]");
      if (!btn) return;
      settings.size = btn.dataset.size;
      const trimmed = enforceCap();
      saveSettings();
      paintChips();
      renderItemList();
      renderSoon();
      if (trimmed) toast(`이 규격에는 ${SIZES[settings.size].cap}점까지 담을 수 있어요.`);
    });

    /* -------- 표시 항목 */
    ui.el.toggles.innerHTML = TOGGLES.map((t) => `
      <label class="sr-toggle">
        <span class="sr-toggle-label">${t.label}</span>
        <input type="checkbox" data-toggle="${t.key}" />
        <span class="sr-switch" aria-hidden="true"></span>
      </label>`).join("");
    ui.el.toggles.addEventListener("change", (e) => {
      const cb = e.target.closest("[data-toggle]");
      if (!cb) return;
      settings.show[cb.dataset.toggle] = cb.checked;
      saveSettings();
      renderSoon();
    });

    /* -------- 제품 선택 */
    document.getElementById("srPickAll").addEventListener("click", () => {
      const cap = SIZES[settings.size].cap;
      const all = vaultItems();
      settings.order = all.slice(0, cap).map((it) => it.id);
      saveSettings();
      renderItemList();
      renderSoon();
      if (all.length > cap) toast("한 장에는 " + cap + "점까지 담을 수 있어, 앞의 " + cap + "점만 담았어요.");
    });
    document.getElementById("srClearAll").addEventListener("click", () => {
      settings.order = [];
      saveSettings();
      renderItemList();
      renderSoon();
    });

    ui.el.picked.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const row = btn.closest("[data-pid]");
      const id = row && row.dataset.pid;
      const idx = settings.order.indexOf(id);
      if (idx < 0) return;
      const act = btn.dataset.act;
      if (act === "up" && idx > 0) [settings.order[idx - 1], settings.order[idx]] = [settings.order[idx], settings.order[idx - 1]];
      else if (act === "down" && idx < settings.order.length - 1) [settings.order[idx + 1], settings.order[idx]] = [settings.order[idx], settings.order[idx + 1]];
      else if (act === "del") settings.order.splice(idx, 1);
      else return;
      saveSettings();
      renderItemList();
      renderSoon();
    });

    ui.el.others.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-add]");
      if (!btn) return;
      const cap = SIZES[settings.size].cap;
      if (settings.order.length >= cap) {
        toast(`한 장에는 ${cap}점까지 담을 수 있어요.`);
        return;
      }
      settings.order.push(btn.dataset.add);
      saveSettings();
      renderItemList();
      renderSoon();
    });

    /* -------- 저장 · 공유 */
    document.getElementById("srSave").addEventListener("click", saveToDevice);
    document.getElementById("srShare").addEventListener("click", shareImage);
    document.getElementById("srFallbackClose").addEventListener("click", closeFallback);

    /* -------- 닫기 */
    document.getElementById("srClose").addEventListener("click", close);
    ui.el.modal.addEventListener("click", (e) => { if (e.target === ui.el.modal) close(); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && ui.el.modal.classList.contains("open")) close();
    });

    ui.built = true;
  }

  function paintChips() {
    if (!ui.el.templates) return;
    ui.el.templates.querySelectorAll("[data-tpl]").forEach((b) => {
      b.classList.toggle("active", b.dataset.tpl === settings.template);
    });
    ui.el.sizes.querySelectorAll("[data-size]").forEach((b) => {
      b.classList.toggle("active", b.dataset.size === settings.size);
    });
    ui.el.toggles.querySelectorAll("[data-toggle]").forEach((cb) => {
      cb.checked = !!settings.show[cb.dataset.toggle];
    });
  }

  /* ============================================================ 제품 목록 UI */
  function thumbHtml(it, cls) {
    const url = photoUrlFor(it);
    if (url) return `<span class="${cls}"><img src="${escAttr(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></span>`;
    return `<span class="${cls} sr-thumb-mono">${escHtml(initialsOf(it.brand))}</span>`;
  }

  function escHtml(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }
  function escAttr(v) { return escHtml(v); }

  function renderItemList() {
    if (!ui.el.picked) return;
    const all = vaultItems();
    const byId = new Map(all.map((it) => [it.id, it]));
    if (!Array.isArray(settings.order)) settings.order = all.slice(0, SIZES[settings.size].cap).map((it) => it.id);

    const picked = settings.order.map((id) => byId.get(id)).filter(Boolean);
    const rest = all.filter((it) => settings.order.indexOf(it.id) < 0);
    const cap = SIZES[settings.size].cap;

    ui.el.count.textContent = picked.length + " / " + cap;
    if (ui.el.capNote) {
      ui.el.capNote.hidden = picked.length < cap;
      ui.el.capNote.textContent = "한 장에는 " + cap + "점까지 담을 수 있어요. 순서는 끌거나 ▲▼로 바꿀 수 있습니다.";
    }

    ui.el.picked.innerHTML = picked.length
      ? picked.map((it, i) => `
        <div class="sr-row sr-picked-row" data-pid="${escHtml(it.id)}">
          <span class="sr-no">${String(i + 1).padStart(2, "0")}</span>
          <button type="button" class="sr-grip" aria-label="끌어서 순서 바꾸기">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7h8M8 12h8M8 17h8"/></svg>
          </button>
          ${thumbHtml(it, "sr-thumb")}
          <span class="sr-row-text">
            <span class="sr-row-brand">${escHtml(brandText(it.brand))}</span>
            <span class="sr-row-name">${escHtml(it.name || "")}</span>
          </span>
          <span class="sr-move">
            <button type="button" data-act="up" aria-label="위로">▲</button>
            <button type="button" data-act="down" aria-label="아래로">▼</button>
          </span>
          <button type="button" class="sr-del" data-act="del" aria-label="빼기">✕</button>
        </div>`).join("")
      : `<div class="sr-hint">아래 보석함 제품을 눌러 담아 보세요.</div>`;

    ui.el.othersHead.hidden = !rest.length;
    ui.el.others.innerHTML = rest.map((it) => `
      <div class="sr-row sr-other-row">
        ${thumbHtml(it, "sr-thumb sr-thumb-sm")}
        <span class="sr-row-text">
          <span class="sr-row-brand">${escHtml(brandText(it.brand))}</span>
          <span class="sr-row-name">${escHtml(it.name || "")}</span>
        </span>
        <button type="button" class="sr-add" data-add="${escHtml(it.id)}" aria-label="담기">＋</button>
      </div>`).join("");

    ui.el.noItems.hidden = all.length > 0;
    bindDrag();
  }

  /* --------- 끌어서 순서 바꾸기 (손가락·마우스 공통, ▲▼는 항상 함께 제공) */
  function bindDrag() {
    ui.el.picked.querySelectorAll(".sr-picked-row").forEach((row) => {
      const grip = row.querySelector(".sr-grip");
      if (!grip) return;
      grip.addEventListener("pointerdown", (e) => startDrag(e, row, grip));
    });
  }

  function startDrag(e, row, grip) {
    if (e.button !== undefined && e.button > 0) return;
    const rows = Array.from(ui.el.picked.querySelectorAll(".sr-picked-row"));
    const from = rows.indexOf(row);
    if (from < 0) return;
    const step = rows.length > 1 ? (rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().top) : row.offsetHeight;
    const startY = e.clientY;
    const d = { from, to: from, row, step: step || row.offsetHeight, startY, active: true };

    ui.drag = d;
    row.classList.add("sr-dragging");
    try { grip.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();

    const onMove = (ev) => {
      if (!d.active) return;
      const dy = ev.clientY - d.startY;
      row.style.transform = "translateY(" + dy + "px)";
      const shift = Math.round(dy / d.step);
      d.to = Math.max(0, Math.min(rows.length - 1, d.from + shift));
      rows.forEach((r, i) => {
        r.classList.toggle("sr-shift-up", i > d.from && i <= d.to);
        r.classList.toggle("sr-shift-down", i < d.from && i >= d.to);
      });
      ev.preventDefault();
    };

    const onUp = () => {
      if (!d.active) return;
      d.active = false;
      grip.removeEventListener("pointermove", onMove);
      grip.removeEventListener("pointerup", onUp);
      grip.removeEventListener("pointercancel", onUp);
      row.style.transform = "";
      row.classList.remove("sr-dragging");
      rows.forEach((r) => r.classList.remove("sr-shift-up", "sr-shift-down"));
      ui.drag = null;
      if (d.to !== d.from) {
        const moved = settings.order.splice(d.from, 1)[0];
        settings.order.splice(d.to, 0, moved);
        saveSettings();
        renderItemList();
        renderSoon();
      }
    };

    grip.addEventListener("pointermove", onMove);
    grip.addEventListener("pointerup", onUp);
    grip.addEventListener("pointercancel", onUp);
  }

  /* ================================================================ 한도 정리 */
  function enforceCap() {
    const cap = SIZES[settings.size].cap;
    if (!Array.isArray(settings.order) || settings.order.length <= cap) return false;
    settings.order = settings.order.slice(0, cap);
    return true;
  }

  function syncSelection() {
    const all = vaultItems();
    if (!Array.isArray(settings.order)) {
      /* 처음 연 경우 — 보석함의 제품을 한도까지 담아 둡니다.
         아직 불러오는 중(0점)이라면 나중에 열 때 다시 채웁니다. */
      if (!all.length) return false;
      settings.order = all.slice(0, SIZES[settings.size].cap).map((it) => it.id);
      return false;
    }
    const known = new Set(all.map((it) => it.id));
    const before = settings.order.length;
    settings.order = settings.order.filter((id) => known.has(id));
    return settings.order.length !== before;
  }

  /* ================================================================ 열기/닫기 */
  function open() {
    build();
    forgetStaleFailures();
    syncSelection();

    ui.el.title.value = settings.title;
    ui.el.desc.value = settings.desc;
    ui.el.descCount.textContent = settings.desc.length + " / 90";

    paintChips();
    renderItemList();

    const size = SIZES[settings.size];
    ui.el.spec.textContent = size.spec;
    ui.el.stageHint && (ui.el.stageHint.textContent = "미리보기 · 저장하면 이 크기 그대로");

    ui.el.modal.classList.add("open");
    ui.el.modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("sr-lock");
    ui.el.body.scrollTop = 0;

    renderPreview();
  }

  function close() {
    if (!ui.el.modal) return;
    ui.el.modal.classList.remove("open");
    ui.el.modal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("sr-lock");
    closeFallback();
  }

  /* ================================================================ 저장/공유 */
  function canvasBlob() {
    return new Promise((resolve) => {
      try {
        ui.canvas.toBlob((b) => resolve(b), "image/png");
      } catch (e) {
        resolve(null);
      }
    });
  }

  function fileName() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return "worthique-gallery-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + ".png";
  }

  function isNative() {
    return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  }

  function showFallback(blob) {
    const url = URL.createObjectURL(blob);
    ui.el.fallbackImg.src = url;
    ui.el.fallback.hidden = false;
    ui.el.fallback.dataset.url = url;
  }

  function closeFallback() {
    if (!ui.el.fallback) return;
    if (!ui.el.fallback.hidden && ui.el.fallback.dataset.url) {
      try { URL.revokeObjectURL(ui.el.fallback.dataset.url); } catch (e) {}
      ui.el.fallback.dataset.url = "";
      ui.el.fallbackImg.removeAttribute("src");
    }
    ui.el.fallback.hidden = true;
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) {} }, 6000);
  }

  async function saveToDevice() {
    if (ui.busy) return;
    ui.busy = true;
    try {
      await renderPreview();
      const blob = await canvasBlob();
      if (!blob) {
        toast("이미지를 만들지 못했어요. 사진을 불러온 뒤 다시 시도해 주세요.");
        return;
      }
      if (isNative()) {
        showFallback(blob);
        return;
      }
      try {
        downloadBlob(blob, fileName());
        toast("이미지를 저장했어요 · " + SIZES[settings.size].spec + " PNG");
      } catch (e) {
        showFallback(blob);
      }
    } finally {
      ui.busy = false;
    }
  }

  async function shareImage() {
    if (ui.busy) return;
    ui.busy = true;
    try {
      await renderPreview();
      const blob = await canvasBlob();
      if (!blob) {
        toast("이미지를 만들지 못했어요. 사진을 불러온 뒤 다시 시도해 주세요.");
        return;
      }
      const name = fileName();
      const file = new File([blob], name, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: "Worthique — My Private Gallery",
            text: "명품을 넘어, 자산으로."
          });
          return;
        } catch (e) {
          if (e && e.name === "AbortError") return;   // 사용자가 공유를 닫음
        }
      }
      if (isNative()) {
        showFallback(blob);
        return;
      }
      downloadBlob(blob, name);
      toast("이 브라우저에서는 공유가 안 되어 PNG로 저장했어요.");
    } finally {
      ui.busy = false;
    }
  }

  /* ================================================================ 시작점 */
  loadSettings();
  build();

  window.WorthiqueShowroom = { open, close, settings, render: renderPreview };

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("#btnOpenShowroom");
    if (btn) open();
  });
})();
