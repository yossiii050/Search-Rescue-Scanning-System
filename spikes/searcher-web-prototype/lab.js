'use strict';
window.LAB_VERSION = '0.5.0';
/*
 * Coverage lab: records raw GPS fixes in labelled sessions (standing still, walking, free) and computes what the
 * coverage service (ADR-0018) would do with them: accuracy classes, sampling gaps, jumps, over-speed segments,
 * and swept area under several assumptions. The analysis is pure (no DOM) so it can be tested in Node.
 * Defaults mirror the incident coverage settings of ICD-004 §1.x (FR-1xx defaults of the SRS).
 */
const SarLab = (() => {
  const DEFAULTS = {
    sweepWidthM: 20,
    lowAccuracyM: 20,
    rejectionAccuracyM: 50,
    onFootKmh: 10,
    maxSpeedKmh: 150,
    gapTimeSec: 120,
    gapDistanceM: 100,
    settledAccuracyM: 10,
  };
  const SAMPLING_STEPS_SEC = [0, 5, 10, 15, 30, 60]; // 0 = every fix as received

  const sum = (a) => a.reduce((s, v) => s + v, 0);
  function quantile(sorted, q) {
    if (!sorted.length) return null;
    const i = (sorted.length - 1) * q;
    const lo = Math.floor(i);
    const hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }
  function stats(values) {
    const v = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!v.length) return null;
    const mean = sum(v) / v.length;
    const sd = Math.sqrt(sum(v.map((x) => (x - mean) ** 2)) / v.length);
    return {
      n: v.length,
      min: v[0],
      mean,
      median: quantile(v, 0.5),
      p90: quantile(v, 0.9),
      p95: quantile(v, 0.95),
      max: v[v.length - 1],
      sd,
    };
  }

  // A fix: { t (ms, position.timestamp), rx (ms, receive time), lat, lon, acc, spd, hdg, alt, vis }.
  function distinct(fixes) {
    const sorted = fixes.slice().sort((a, b) => a.t - b.t);
    const out = [];
    let dupes = 0;
    for (const f of sorted) {
      const last = out[out.length - 1];
      if (last && last.t === f.t) {
        // Same device timestamp (cached or re-delivered fix): keep the one with the better accuracy.
        dupes++;
        if (f.acc < last.acc) out[out.length - 1] = f;
      } else out.push(f);
    }
    return { pts: out, dupes };
  }

  function project(pts) {
    const lat0 = sum(pts.map((p) => p.lat)) / pts.length;
    const lon0 = sum(pts.map((p) => p.lon)) / pts.length;
    const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
    const ky = 110574;
    for (const p of pts) {
      p.x = (p.lon - lon0) * kx;
      p.y = (p.lat - lat0) * ky;
    }
  }
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

  // ADR-0018 rules 2-4: point statuses, then segments between consecutive kept points.
  function classify(pts, P) {
    const st = pts.map((p) =>
      p.acc > P.rejectionAccuracyM
        ? 'excluded-accuracy'
        : p.acc > P.lowAccuracyM
          ? 'low-accuracy'
          : 'used',
    );
    const maxV = P.maxSpeedKmh / 3.6;
    const speed = (a, b) =>
      dist(pts[a], pts[b]) / Math.max(Math.abs(pts[b].t - pts[a].t) / 1000, 0.001);
    const idx = pts.map((_, i) => i).filter((i) => st[i] !== 'excluded-accuracy');
    idx.forEach((i, k) => {
      const prev = k > 0 ? idx[k - 1] : -1;
      const next = k < idx.length - 1 ? idx[k + 1] : -1;
      if (prev >= 0 && speed(prev, i) > maxV && (next < 0 || speed(i, next) > maxV))
        st[i] = 'excluded-jump';
    });
    const kept = idx.filter((i) => st[i] === 'used' || st[i] === 'low-accuracy');
    const segs = [];
    for (let k = 1; k < kept.length; k++) {
      const a = kept[k - 1];
      const b = kept[k];
      const d = dist(pts[a], pts[b]);
      const dt = (pts[b].t - pts[a].t) / 1000;
      const v = d / Math.max(dt, 0.001);
      const gap = dt > P.gapTimeSec || d > P.gapDistanceM;
      const over = !gap && v > P.onFootKmh / 3.6;
      segs.push({
        a,
        b,
        d,
        dt,
        v,
        gap,
        over,
        coverable: !gap && !over,
        low: st[a] === 'low-accuracy' || st[b] === 'low-accuracy',
        acc: Math.max(pts[a].acc, pts[b].acc),
      });
    }
    const adjacent = new Set();
    segs.forEach((s) => {
      if (s.coverable) {
        adjacent.add(s.a);
        adjacent.add(s.b);
      }
    });
    const discs = kept.filter((i) => !adjacent.has(i)); // ADR-0018 rule 6: a lone kept point is a disc
    return { st, segs, discs };
  }

  // Rasterised union of capsules/discs. items: { x1, y1, x2, y2, r, normal }.
  function raster(items) {
    const live = items.filter((it) => it.r > 0);
    if (!live.length) return { all: 0, normal: 0, lowOnly: 0 };
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const it of live) {
      x0 = Math.min(x0, it.x1 - it.r, it.x2 - it.r);
      y0 = Math.min(y0, it.y1 - it.r, it.y2 - it.r);
      x1 = Math.max(x1, it.x1 + it.r, it.x2 + it.r);
      y1 = Math.max(y1, it.y1 + it.r, it.y2 + it.r);
    }
    let cs = 1;
    while (((x1 - x0) / cs) * ((y1 - y0) / cs) > 4e6) cs *= 2;
    const w = Math.ceil((x1 - x0) / cs) + 1;
    const h = Math.ceil((y1 - y0) / cs) + 1;
    const all = new Uint8Array(w * h);
    const nor = new Uint8Array(w * h);
    for (const it of live) {
      const r2 = it.r * it.r;
      const dx = it.x2 - it.x1;
      const dy = it.y2 - it.y1;
      const len2 = dx * dx + dy * dy;
      const i0 = Math.max(0, Math.floor((Math.min(it.x1, it.x2) - it.r - x0) / cs));
      const i1 = Math.min(w - 1, Math.ceil((Math.max(it.x1, it.x2) + it.r - x0) / cs));
      const j0 = Math.max(0, Math.floor((Math.min(it.y1, it.y2) - it.r - y0) / cs));
      const j1 = Math.min(h - 1, Math.ceil((Math.max(it.y1, it.y2) + it.r - y0) / cs));
      for (let j = j0; j <= j1; j++) {
        const cy = y0 + (j + 0.5) * cs;
        for (let i = i0; i <= i1; i++) {
          const cx = x0 + (i + 0.5) * cs;
          let t = len2 ? ((cx - it.x1) * dx + (cy - it.y1) * dy) / len2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = it.x1 + t * dx - cx;
          const ey = it.y1 + t * dy - cy;
          if (ex * ex + ey * ey <= r2) {
            all[j * w + i] = 1;
            if (it.normal) nor[j * w + i] = 1;
          }
        }
      }
    }
    let a = 0,
      n = 0;
    for (let k = 0; k < all.length; k++) {
      a += all[k];
      n += nor[k];
    }
    const c2 = cs * cs;
    return { all: a * c2, normal: n * c2, lowOnly: (a - n) * c2 };
  }

  function coverageFor(pts, P) {
    const { st, segs, discs } = classify(pts, P);
    const half = P.sweepWidthM / 2;
    const items = (radius) => {
      const out = [];
      for (const s of segs)
        if (s.coverable)
          out.push({
            x1: pts[s.a].x,
            y1: pts[s.a].y,
            x2: pts[s.b].x,
            y2: pts[s.b].y,
            r: radius(s.acc),
            normal: !s.low,
          });
      for (const i of discs)
        out.push({
          x1: pts[i].x,
          y1: pts[i].y,
          x2: pts[i].x,
          y2: pts[i].y,
          r: radius(pts[i].acc),
          normal: st[i] === 'used',
        });
      return out;
    };
    const coverable = segs.filter((s) => s.coverable);
    return {
      st,
      segs,
      discs,
      counts: {
        used: st.filter((s) => s === 'used').length,
        lowAccuracy: st.filter((s) => s === 'low-accuracy').length,
        excludedAccuracy: st.filter((s) => s === 'excluded-accuracy').length,
        excludedJump: st.filter((s) => s === 'excluded-jump').length,
      },
      segments: {
        total: segs.length,
        coverable: coverable.length,
        gap: segs.filter((s) => s.gap).length,
        overFootSpeed: segs.filter((s) => s.over).length,
        lowAccuracy: coverable.filter((s) => s.low).length,
        coverableLengthM: sum(coverable.map((s) => s.d)),
        gapLengthM: sum(segs.filter((s) => s.gap).map((s) => s.d)),
        overFootLengthM: sum(segs.filter((s) => s.over).map((s) => s.d)),
      },
      areaM2: {
        nominal: raster(items(() => half)), // ADR-0018: buffer by half the sweep width
        naiveLengthTimesWidth: sum(coverable.map((s) => s.d)) * P.sweepWidthM,
        certain: raster(items((acc) => Math.max(0, half - acc))).all, // width reduced by the reported accuracy
        possible: raster(items((acc) => half + acc)).all, // width widened by the reported accuracy
        loneDiscs: discs.length,
      },
    };
  }

  function subsample(pts, stepSec) {
    if (!stepSec) return pts;
    const out = [];
    for (const p of pts)
      if (!out.length || (p.t - out[out.length - 1].t) / 1000 >= stepSec) out.push(p);
    return out;
  }

  function angleDiff(a, b) {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  }

  function analyze(fixes, params) {
    const P = Object.assign({}, DEFAULTS, params);
    const { pts, dupes } = distinct(fixes);
    if (pts.length < 2) return { insufficient: true, n: pts.length, params: P };
    project(pts);
    const durationSec = (pts[pts.length - 1].t - pts[0].t) / 1000;
    const accs = pts.map((p) => p.acc);
    // Warm-up: the first fixes of a cold start are coarse and often far from the truth. Settled = from the
    // first fix at or better than settledAccuracyM.
    const firstGood = pts.findIndex((p) => p.acc <= P.settledAccuracyM);
    const k = firstGood > 0 ? firstGood : 0;
    const settled = pts.slice(k);
    const warmup = k
      ? {
          fixes: k,
          seconds: +((pts[k].t - pts[0].t) / 1000).toFixed(1),
          firstAccuracyM: +pts[0].acc.toFixed(1),
          settledAccuracyM: P.settledAccuracyM,
        }
      : null;
    const byRx = fixes.map((f) => f.rx).sort((a, b) => a - b);
    const rxGaps = byRx.slice(1).map((v, i) => (v - byRx[i]) / 1000);
    const delivery = {
      callbacks: fixes.length,
      callbackGapSec: stats(rxGaps),
      burstCallbacksPct: rxGaps.length
        ? +((100 * rxGaps.filter((g) => g < 0.05).length) / rxGaps.length).toFixed(1)
        : 0,
    };
    const bins = [
      ['<5', (a) => a < 5],
      ['5-10', (a) => a >= 5 && a < 10],
      ['10-20', (a) => a >= 10 && a < 20],
      ['20-50', (a) => a >= 20 && a < 50],
      ['50+', (a) => a >= 50],
    ].map(([label, f]) => ({ label, count: accs.filter(f).length }));
    const share = (n) => +((100 * n) / pts.length).toFixed(1);
    const intervals = [];
    const ages = [];
    const segAll = [];
    for (let i = 0; i < pts.length; i++) {
      ages.push((pts[i].rx - pts[i].t) / 1000);
      if (i) {
        const d = dist(pts[i - 1], pts[i]);
        const dt = (pts[i].t - pts[i - 1].t) / 1000;
        intervals.push(dt);
        segAll.push({ d, dt, v: d / Math.max(dt, 0.001), i });
      }
    }
    const cx = sum(pts.map((p) => p.x)) / pts.length;
    const cy = sum(pts.map((p) => p.y)) / pts.length;
    const scatter = stats(pts.map((p) => Math.hypot(p.x - cx, p.y - cy)));
    const rms = Math.sqrt(sum(pts.map((p) => (p.x - cx) ** 2 + (p.y - cy) ** 2)) / pts.length);
    const settledSegs = segAll.filter((s) => s.i > k);
    const rawPath = sum(settledSegs.map((s) => s.d));
    const warmupPath = sum(segAll.filter((s) => s.i <= k).map((s) => s.d));
    const withSpeed = pts.filter((p) => Number.isFinite(p.spd));
    const speedErr = [];
    const headErr = [];
    settledSegs.forEach((s) => {
      const p = pts[s.i];
      if (Number.isFinite(p.spd)) speedErr.push(Math.abs(p.spd - s.v));
      if (Number.isFinite(p.hdg) && s.d > 3 && s.dt > 0) {
        const brg =
          ((Math.atan2(p.x - pts[s.i - 1].x, p.y - pts[s.i - 1].y) * 180) / Math.PI + 360) % 360;
        headErr.push(angleDiff(brg, p.hdg));
      }
    });
    const cov = coverageFor(pts, P);
    const covSettled = k ? coverageFor(settled, P) : cov;
    const overSettled = cov.segs.filter((sg) => sg.over && sg.a >= k).length;
    const segsSettled = cov.segs.filter((sg) => sg.a >= k).length;
    const sampling = SAMPLING_STEPS_SEC.map((step) => {
      const sub = subsample(pts, step);
      if (sub.length < 2) return { stepSec: step, fixes: sub.length };
      const c = step ? coverageFor(sub, P) : cov;
      return {
        stepSec: step,
        fixes: sub.length,
        nominalAreaM2: Math.round(c.areaM2.nominal.all),
        gapSegments: c.segments.gap,
        coverableLengthM: Math.round(c.segments.coverableLengthM),
      };
    });
    const fullArea = sampling[0].nominalAreaM2 || 0;
    sampling.forEach((s) => {
      if (s.nominalAreaM2 != null)
        s.pctOfFull = fullArea ? +((100 * s.nominalAreaM2) / fullArea).toFixed(1) : null;
    });
    const analysis = {
      params: P,
      n: pts.length,
      duplicatesDropped: dupes,
      durationSec: +durationSec.toFixed(1),
      accuracyM: stats(accs),
      accuracySettledM: k ? stats(settled.map((p) => p.acc)) : null,
      warmup,
      delivery,
      accuracyBins: bins,
      accuracyClassesPct: {
        normal: share(accs.filter((a) => a <= P.lowAccuracyM).length),
        low: share(accs.filter((a) => a > P.lowAccuracyM && a <= P.rejectionAccuracyM).length),
        rejected: share(accs.filter((a) => a > P.rejectionAccuracyM).length),
      },
      intervalSec: stats(intervals),
      fixesPerMinute: durationSec > 0 ? +((60 * pts.length) / durationSec).toFixed(1) : null,
      fixAgeSec: stats(ages),
      availabilityPct: {
        speed: share(withSpeed.length),
        heading: share(pts.filter((p) => Number.isFinite(p.hdg)).length),
        altitude: share(pts.filter((p) => Number.isFinite(p.alt)).length),
      },
      scatterFromCentroidM: scatter && {
        cep50: scatter.median,
        cep95: scatter.p95,
        max: scatter.max,
        rms,
      },
      movement: {
        note: 'path, speeds and steps are computed on settled fixes only (after warm-up)',
        rawPathM: Math.round(rawPath),
        warmupPathM: Math.round(warmupPath),
        stepsShorterThanAccuracyPct: settledSegs.length
          ? +(
              (100 * settledSegs.filter((s) => s.d < pts[s.i].acc).length) /
              settledSegs.length
            ).toFixed(1)
          : null,
        computedSpeedMps: stats(settledSegs.map((s) => s.v)),
        reportedVsComputedSpeedErrMps: stats(speedErr),
        headingErrDeg: stats(headErr),
      },
      coverage: {
        pointStatus: cov.counts,
        segments: Object.assign({}, cov.segments, {
          overFootSpeedAfterWarmup: overSettled,
          segmentsAfterWarmup: segsSettled,
        }),
        areaM2: {
          nominal: Math.round(cov.areaM2.nominal.all),
          nominalWithoutWarmup: Math.round(covSettled.areaM2.nominal.all),
          nominalNormal: Math.round(cov.areaM2.nominal.normal),
          nominalLowAccuracyOnly: Math.round(cov.areaM2.nominal.lowOnly),
          naiveLengthTimesWidth: Math.round(cov.areaM2.naiveLengthTimesWidth),
          certainWidthMinusAccuracy: Math.round(cov.areaM2.certain),
          possibleWidthPlusAccuracy: Math.round(cov.areaM2.possible),
          loneDiscs: cov.areaM2.loneDiscs,
        },
        overlapFactor: cov.areaM2.nominal.all
          ? +(cov.areaM2.naiveLengthTimesWidth / cov.areaM2.nominal.all).toFixed(2)
          : null,
        lowAccuracySharePct: cov.areaM2.nominal.all
          ? +((100 * cov.areaM2.nominal.lowOnly) / cov.areaM2.nominal.all).toFixed(1)
          : 0,
      },
      samplingSimulation: sampling,
    };
    return { analysis, draw: { pts, cov } };
  }

  const f0 = (v) => (v == null ? '-' : Math.round(v));
  const f1 = (v) => (v == null ? '-' : (+v).toFixed(1));

  // Plain-language reading of the numbers, aimed at tuning the coverage mechanism.
  function hints(a, label) {
    if (a.insufficient) return [];
    const P = a.params;
    const out = [];
    const acc = a.accuracyM;
    const cls = a.accuracyClassesPct;
    out.push(
      `דיוק: חציון ${f1(acc.median)} מ׳, p90 ${f1(acc.p90)} מ׳, p95 ${f1(acc.p95)} מ׳. ${cls.low}% מהקריאות מעל סף "דיוק נמוך" (${P.lowAccuracyM} מ׳) ו-${cls.rejected}% מעל סף הפסילה (${P.rejectionAccuracyM} מ׳).`,
    );
    if (cls.normal < 90)
      out.push(
        `כדי ש-90% מהקריאות ייחשבו באיכות רגילה סף "דיוק נמוך" היה צריך להיות בערך ${Math.ceil(acc.p90)} מ׳ (היום ${P.lowAccuracyM} מ׳).`,
      );
    const sc = a.scatterFromCentroidM;
    if (label === 'stationary' && sc && a.n >= 10) {
      const ratio = sc.cep95 / Math.max(acc.median, 0.1);
      out.push(
        `עמידה במקום: הפיזור האמיתי (CEP95) ${f1(sc.cep95)} מ׳ מול דיוק מדווח (חציון) ${f1(acc.median)} מ׳, יחס ${ratio.toFixed(2)}: ${ratio > 1.3 ? 'הדיוק המדווח אופטימי מדי, כדאי להכפיל אותו במקדם ביטחון' : ratio < 0.7 ? 'הדיוק המדווח שמרני' : 'הדיוק המדווח תואם את הפיזור'}.`,
      );
      const disc = Math.PI * (P.sweepWidthM / 2) ** 2;
      const nominal = a.coverage.areaM2.nominal;
      if (nominal > disc * 1.05)
        out.push(
          `בעמידה במקום "נסרקו" ${nominal} מ״ר לעומת ${Math.round(disc)} מ״ר של עיגול בודד: ${Math.round(nominal - disc)} מ״ר כיסוי מדומה נוצרו מרעש בלבד. כדאי לסנן תנועה קטנה מהדיוק (סף מרחק מינימלי בין נקודות).`,
        );
    }
    const iv = a.intervalSec;
    const speeds = a.movement.computedSpeedMps;
    const walkV =
      label === 'stationary'
        ? 1.4
        : Math.max(speeds && speeds.median > 0.5 ? speeds.median : 1.4, 0.5);
    const spacing = walkV * iv.median;
    out.push(
      `קצב דגימה: חציון ${f1(iv.median)} שנ׳ בין קריאות, מקסימום ${f1(iv.max)} שנ׳, ${a.fixesPerMinute} קריאות לדקה. במהירות ${f1(walkV)} מ/ש זה מרווח של ${f1(spacing)} מ׳ בין נקודות (רוחב סריקה ${P.sweepWidthM} מ׳).`,
    );
    if (iv.max > P.gapTimeSec)
      out.push(
        `היה מרווח של ${f0(iv.max)} שנ׳, מעל סף הפער (${P.gapTimeSec} שנ׳), אז הקטע לא נספר ככיסוי.`,
      );
    const w = a.warmup;
    if (w) {
      const s2 = a.accuracySettledM;
      out.push(
        `חימום GPS: ${w.fixes} קריאות (${w.seconds} שנ׳) עד שהדיוק ירד ל-${P.settledAccuracyM} מ׳ (הראשונה ${w.firstAccuracyM} מ׳). אחרי החימום הדיוק חציון ${f1(s2.median)} מ׳, מקסימום ${f1(s2.max)} מ׳. קריאות החימום מוסיפות ${a.coverage.areaM2.nominal - a.coverage.areaM2.nominalWithoutWarmup} מ״ר לכיסוי וגם מסלול של ${a.movement.warmupPathM} מ׳ שלא נעשה. כדאי להתעלם מקריאות הפתיחה עד שהדיוק מתייצב.`,
      );
    }
    const dl = a.delivery;
    if (dl.callbackGapSec && (dl.callbackGapSec.max > 3 || dl.burstCallbacksPct > 20))
      out.push(
        `מסירת קריאות: ${dl.burstCallbacksPct}% מהקריאות הגיעו בקבוצה (פחות מ-50 מ״ש מהקודמת), המרווח הגדול ביותר בין callbacks ${f1(dl.callbackGapSec.max)} שנ׳, גיל קריאה מקסימלי ${f1(a.fixAgeSec.max)} שנ׳. חותמות הזמן של המכשיר סדירות, אז זמן המכשיר (deviceTime) שומר על הכיסוי (FR-607), אבל תצוגה חיה יכולה לאחר בכמה שניות.`,
      );
    const sg = a.coverage.segments;
    const overShare = sg.segmentsAfterWarmup
      ? Math.round((100 * sg.overFootSpeedAfterWarmup) / sg.segmentsAfterWarmup)
      : 0;
    out.push(
      `קטעים: ${sg.total} בסך הכל, ${sg.coverable} נספרים ככיסוי, ${sg.gap} פערים, ${sg.overFootSpeed} מעל מהירות הליכה (${P.onFootKmh} קמ״ש), מהם ${sg.overFootSpeedAfterWarmup} אחרי החימום. נקודות: ${a.coverage.pointStatus.used} תקינות, ${a.coverage.pointStatus.lowAccuracy} דיוק נמוך, ${a.coverage.pointStatus.excludedAccuracy} נפסלו בגלל דיוק, ${a.coverage.pointStatus.excludedJump} קפיצות.`,
    );
    if (overShare >= 10)
      out.push(
        `גם אחרי החימום ${overShare}% מהקטעים נפסלו כמהירות יתר: חישוב מהירות לכל קטע רגיש לרעש. כדאי לחשב מהירות על חלון (10–30 שנ׳) או להתחשב בדיוק.`,
      );
    else if (sg.overFootSpeed > 0)
      out.push('קטעי מהירות היתר נוצרו בעיקר בחימום, לא מרעש רגיל בהליכה.');
    const mv = a.movement;
    if (label === 'stationary' && mv.stepsShorterThanAccuracyPct != null)
      out.push(
        `בעמידה במקום ${mv.stepsShorterThanAccuracyPct}% מהצעדים קצרים מהדיוק המדווח, כלומר תנועה בתוך הרעש.`,
      );
    else if (mv.rawPathM > 0 && a.durationSec > 0)
      out.push(
        `מסלול אחרי החימום ${mv.rawPathM} מ׳, מהירות חציונית ${f1(a.movement.computedSpeedMps && a.movement.computedSpeedMps.median)} מ/ש.`,
      );
    const ar = a.coverage.areaM2;
    out.push(
      `שטח: נומינלי ${ar.nominal} מ״ר (${a.coverage.lowAccuracySharePct}% באיכות נמוכה). אם מנכים את הדיוק מרוחב הסריקה: ${ar.certainWidthMinusAccuracy} מ״ר ודאי; אם מוסיפים אותו: ${ar.possibleWidthPlusAccuracy} מ״ר אפשרי. אורך×רוחב ללא איחוד: ${ar.naiveLengthTimesWidth} מ״ר (גורם חפיפה ${a.coverage.overlapFactor}).`,
    );
    const ok = a.samplingSimulation.filter(
      (s) => s.stepSec && s.pctOfFull != null && s.pctOfFull >= 95,
    );
    const worst = a.samplingSimulation.filter((x) => x.pctOfFull != null).pop();
    if (ok.length)
      out.push(
        `דגימה דלילה: אפשר לדלל עד פעם בכל ${ok[ok.length - 1].stepSec} שנ׳ ולשמור ≥95% מהשטח של הדגימה המלאה. בכל ${worst.stepSec} שנ׳ נשמר ${worst.pctOfFull}%.`,
      );
    else out.push('גם דילול ל-5 שנ׳ מוריד את השטח מתחת ל-95%: כדאי לדגום צפוף.');
    if (a.availabilityPct.speed < 50)
      out.push(
        `מהירות מדווחת ב-${a.availabilityPct.speed}% מהקריאות בלבד, אז יש לחשב מהירות ממרחק וזמן.`,
      );
    return out;
  }

  return { DEFAULTS, analyze, hints, stats, coverageFor, distinct, project, raster };
})();
if (typeof module !== 'undefined') module.exports = SarLab;

// ---------------------------------------------------------------------------------------------------------
// UI (browser only)
// ---------------------------------------------------------------------------------------------------------
if (typeof document !== 'undefined' && typeof card === 'function') {
  (function labUi() {
    const lab = { sessions: {}, active: null, view: null, startedAt: 0, last: {}, timer: null };
    const LABELS = { stationary: 'עמידה במקום', walking: 'הליכה', free: 'חופשי' };
    const style = document.createElement('style');
    style.textContent = `
      #labOut table { border-collapse: collapse; width: 100%; font-size: .85rem; direction: ltr; }
      #labOut td, #labOut th { border: 1px solid var(--line); padding: 2px 6px; text-align: end; }
      #labOut th { color: var(--mute); font-weight: 500; }
      #labOut h3 { font-size: .95rem; margin: 12px 0 4px; }
      #labOut ul { margin: 4px 0; padding-inline-start: 18px; font-size: .9rem; }
      #labOut li { margin-block: 4px; }
      #labOut canvas { width: 100%; border: 1px solid var(--line); border-radius: 8px; background: #0a0f14; }
      .labSet { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px 10px; margin-block-start: 8px; font-size: .85rem; }
      .labSet label { display: flex; flex-direction: column; min-inline-size: 0; color: var(--mute); }
      .labSet input, .labSet select { inline-size: 100%; min-inline-size: 0; font-size: 16px; color: var(--text); background: #0a0f14; border: 1px solid var(--line); border-radius: 8px; padding: 6px; min-block-size: 40px; }
      .legend { font-size: .8rem; color: var(--mute); }
    `;
    document.head.append(style);

    const el = card(
      'lab',
      'מעבדת כיסוי: ניתוח GPS',
      'מקליטים הקלטה מסומנת ומקבלים את מה שמנגנון הכיסוי (ADR-0018) היה עושה איתה. מומלץ: דקה עמידה במקום בשטח פתוח, ואז 3–5 דקות הליכה בקו ישר או בסריקה.',
      [
        ['הקלט: עמידה במקום', () => start('stationary'), true],
        ['הקלט: הליכה', () => start('walking'), true],
        ['הקלט: חופשי', () => start('free')],
        ['עצור', stop],
        ['נקה', clearAll],
      ],
    );
    $('#c-gps').after(el);
    const params = Object.assign({}, SarLab.DEFAULTS);
    const fields = [
      ['sweepWidthM', 'רוחב סריקה (מ׳)'],
      ['lowAccuracyM', 'סף דיוק נמוך (מ׳)'],
      ['rejectionAccuracyM', 'סף פסילה (מ׳)'],
      ['onFootKmh', 'מהירות הליכה מקס׳ (קמ״ש)'],
      ['gapTimeSec', 'פער זמן (שנ׳)'],
      ['gapDistanceM', 'פער מרחק (מ׳)'],
    ];
    const setBox = document.createElement('div');
    setBox.className = 'labSet';
    setBox.innerHTML =
      fields
        .map(
          ([k, t]) =>
            `<label>${t}<input type="number" inputmode="decimal" data-k="${k}" value="${params[k]}"></label>`,
        )
        .join('') +
      `<label>דיוק גבוה<select id="labHigh"><option value="1">מופעל</option><option value="0">כבוי (חיסכון)</option></select></label>` +
      `<label>גיל מטמון מותר<select id="labAge"><option value="0">0 (תמיד חדש)</option><option value="5000">5 שנ׳</option><option value="30000">30 שנ׳</option></select></label>`;
    const out = document.createElement('div');
    out.id = 'labOut';
    el.append(setBox, out);
    setBox.addEventListener('change', (e) => {
      if (e.target.dataset.k) {
        const v = parseFloat(e.target.value);
        if (v > 0) params[e.target.dataset.k] = v;
        render();
      } else {
        gpsOpts = {
          enableHighAccuracy: $('#labHigh').value === '1',
          maximumAge: +$('#labAge').value,
          timeout: 20000,
        };
        log('הגדרות GPS: ' + JSON.stringify(gpsOpts));
        if (watchId != null) {
          stopGps();
          startGps();
        }
      }
    });

    window.labOnFix = (p) => {
      if (!lab.active) return;
      const c = p.coords;
      lab.sessions[lab.active].push({
        t: p.timestamp,
        rx: Date.now(),
        lat: c.latitude,
        lon: c.longitude,
        acc: c.accuracy,
        spd: c.speed,
        hdg: c.heading,
        alt: c.altitude,
        vis: document.visibilityState === 'visible' ? 1 : 0,
      });
      if (lab.sessions[lab.active].length > 5000) lab.sessions[lab.active].shift();
    };

    function start(label) {
      startGps();
      lab.active = label;
      lab.view = label;
      lab.sessions[label] = lab.sessions[label] || [];
      lab.startedAt = Date.now();
      clearInterval(lab.timer);
      lab.timer = setInterval(render, 3000);
      acquireWake && acquireWake().catch(() => {});
      log('הקלטה התחילה: ' + LABELS[label]);
      render();
    }
    function stop() {
      if (lab.active)
        log(`הקלטה נעצרה: ${LABELS[lab.active]} (${lab.sessions[lab.active].length} קריאות)`);
      lab.active = null;
      clearInterval(lab.timer);
      render();
    }
    function clearAll() {
      stop();
      lab.sessions = {};
      lab.last = {};
      out.innerHTML = '';
      set('lab', 'warn', 'נוקה');
    }

    function table(rows, head) {
      return `<table>${head ? `<tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>` : ''}${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
    }
    const f1 = (v) => (v == null ? '-' : (+v).toFixed(1));
    const sRow = (name, s) =>
      s
        ? [name, s.n, f1(s.min), f1(s.mean), f1(s.median), f1(s.p90), f1(s.p95), f1(s.max)]
        : [name, 0, '-', '-', '-', '-', '-', '-'];

    function render() {
      const labels = Object.keys(lab.sessions);
      if (!labels.length) return;
      for (const l of labels) lab.last[l] = SarLab.analyze(lab.sessions[l], params);
      const cur = lab.last[lab.view];
      const rec = lab.active
        ? `מקליט (${LABELS[lab.active]}): ${lab.sessions[lab.active].length} קריאות, ${Math.round((Date.now() - lab.startedAt) / 1000)} שנ׳. `
        : '';
      let html = `<p>${rec}הצג:</p><div class="row">${labels.map((l) => `<button data-view="${l}"${l === lab.view ? ' class="primary"' : ''}>${LABELS[l]} (${lab.sessions[l].length})</button>`).join('')}</div>`;
      if (!cur || cur.insufficient) {
        out.innerHTML = html + '<p class="mute">צריך לפחות 2 קריאות שונות.</p>';
        bindViews();
        return;
      }
      const a = cur.analysis;
      html += `<h3>דיוק (מ׳)</h3>${table(
        [
          sRow('דיוק', a.accuracyM),
          sRow('מרווח (שנ׳)', a.intervalSec),
          sRow('גיל קריאה (שנ׳)', a.fixAgeSec),
        ],
        ['', 'n', 'min', 'mean', 'median', 'p90', 'p95', 'max'],
      )}`;
      html += `<p class="mute">מחלקות: ${a.accuracyClassesPct.normal}% רגיל, ${a.accuracyClassesPct.low}% נמוך, ${a.accuracyClassesPct.rejected}% נפסל. התפלגות: ${a.accuracyBins.map((b) => `${b.label}: ${b.count}`).join(' | ')}. כפילויות שהוסרו: ${a.duplicatesDropped}.</p>`;
      const sc = a.scatterFromCentroidM;
      html += `<h3>מסלול ותנועה</h3>${table([
        ['משך', `${a.durationSec} שנ׳`, 'קריאות לדקה', a.fixesPerMinute],
        [
          'פיזור סביב מרכז CEP50 / CEP95 / rms',
          `${f1(sc.cep50)} / ${f1(sc.cep95)} / ${f1(sc.rms)} מ׳`,
          'זמינות מהירות / כיוון / גובה',
          `${a.availabilityPct.speed}% / ${a.availabilityPct.heading}% / ${a.availabilityPct.altitude}%`,
        ],
        [
          'מסלול אחרי חימום / בחימום',
          `${a.movement.rawPathM} / ${a.movement.warmupPathM} מ׳`,
          'מהירות מחושבת חציון / מקס׳',
          a.movement.computedSpeedMps
            ? `${f1(a.movement.computedSpeedMps.median)} / ${f1(a.movement.computedSpeedMps.max)} מ/ש`
            : '-',
        ],
        [
          'שגיאת מהירות מדווחת',
          a.movement.reportedVsComputedSpeedErrMps
            ? f1(a.movement.reportedVsComputedSpeedErrMps.median) + ' מ/ש'
            : '-',
          'שגיאת כיוון חציון',
          a.movement.headingErrDeg ? f1(a.movement.headingErrDeg.median) + '°' : '-',
        ],
      ])}`;
      const ar = a.coverage.areaM2;
      html += `<h3>כיסוי (לפי ADR-0018, רוחב ${a.params.sweepWidthM} מ׳)</h3>${table(
        [
          ['נומינלי (איחוד)', ar.nominal, 'מזה איכות נמוכה', `${a.coverage.lowAccuracySharePct}%`],
          [
            'אורך × רוחב (ללא איחוד)',
            ar.naiveLengthTimesWidth,
            'גורם חפיפה',
            a.coverage.overlapFactor,
          ],
          [
            'ודאי (רוחב − דיוק)',
            ar.certainWidthMinusAccuracy,
            'אפשרי (רוחב + דיוק)',
            ar.possibleWidthPlusAccuracy,
          ],
        ],
        ['מ״ר', '', '', ''],
      )}`;
      html += `<h3>סימולציית דילול דגימה</h3>${table(
        a.samplingSimulation.map((s) => [
          s.stepSec ? `כל ${s.stepSec} שנ׳` : 'כל הקריאות',
          s.fixes,
          s.nominalAreaM2 ?? '-',
          s.pctOfFull != null ? s.pctOfFull + '%' : '-',
          s.gapSegments ?? '-',
        ]),
        ['דגימה', 'קריאות', 'שטח מ״ר', '% מהמלא', 'פערים'],
      )}`;
      html += `<h3>מפה (ירוק = כיסוי רגיל, כתום = דיוק נמוך, אדום מקווקו = פער / מהירות יתר, X = נפסל)</h3><canvas id="labCanvas" height="320"></canvas>`;
      const hs = SarLab.hints(a, lab.view);
      html += `<h3>מה זה אומר לכיסוי</h3><ul>${hs.map((h) => `<li>${h}</li>`).join('')}</ul>`;
      out.innerHTML = html;
      bindViews();
      draw(cur.draw, a.params);
      const bad = a.accuracyClassesPct.normal < 70;
      set(
        'lab',
        bad ? 'warn' : 'ok',
        `${LABELS[lab.view]}: ${a.n} קריאות, שטח נומינלי ${ar.nominal} מ״ר`,
      );
      data.coverageLab = { view: lab.view, nominalAreaM2: ar.nominal };
    }
    function bindViews() {
      out.querySelectorAll('[data-view]').forEach(
        (b) =>
          (b.onclick = () => {
            lab.view = b.dataset.view;
            render();
          }),
      );
    }

    function draw({ pts, cov }, P) {
      const cv = $('#labCanvas');
      if (!cv) return;
      const W = (cv.width = cv.clientWidth * 2);
      const H = cv.height * 1; // height attribute stays 320 (css scales width only)
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const pad = P.sweepWidthM / 2 + Math.max(...pts.map((p) => Math.min(p.acc, 60))) + 4;
      const bw = Math.max(...xs) - Math.min(...xs) + 2 * pad;
      const bh = Math.max(...ys) - Math.min(...ys) + 2 * pad;
      const s = Math.min(W / bw, H / bh, 30);
      const ox = (W - (Math.max(...xs) + Math.min(...xs)) * s) / 2;
      const oy = (H + (Math.max(...ys) + Math.min(...ys)) * s) / 2;
      const X = (p) => ox + p.x * s;
      const Y = (p) => oy - p.y * s;
      const g = cv.getContext('2d');
      g.clearRect(0, 0, W, H);
      const layer = (low) => {
        const o = document.createElement('canvas');
        o.width = W;
        o.height = H;
        const c = o.getContext('2d');
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.strokeStyle = low ? '#ffb020' : '#34d399';
        c.fillStyle = c.strokeStyle;
        c.lineWidth = Math.max(1, P.sweepWidthM * s);
        for (const sg of cov.segs)
          if (sg.coverable && sg.low === low) {
            c.beginPath();
            c.moveTo(X(pts[sg.a]), Y(pts[sg.a]));
            c.lineTo(X(pts[sg.b]), Y(pts[sg.b]));
            c.stroke();
          }
        for (const i of cov.discs)
          if ((cov.st[i] === 'low-accuracy') === low) {
            c.beginPath();
            c.arc(X(pts[i]), Y(pts[i]), (P.sweepWidthM / 2) * s, 0, 7);
            c.fill();
          }
        return o;
      };
      g.globalAlpha = 0.45;
      g.drawImage(layer(false), 0, 0);
      g.drawImage(layer(true), 0, 0);
      g.globalAlpha = 1;
      g.setLineDash([6, 5]);
      g.strokeStyle = '#ff5a5f';
      g.lineWidth = 2;
      for (const sg of cov.segs)
        if (sg.gap || sg.over) {
          g.beginPath();
          g.moveTo(X(pts[sg.a]), Y(pts[sg.a]));
          g.lineTo(X(pts[sg.b]), Y(pts[sg.b]));
          g.stroke();
        }
      g.setLineDash([]);
      pts.forEach((p, i) => {
        const st = cov.st[i];
        g.strokeStyle =
          st === 'used'
            ? 'rgba(76,194,255,.45)'
            : st === 'low-accuracy'
              ? 'rgba(255,176,32,.6)'
              : 'rgba(255,90,95,.6)';
        g.lineWidth = 1;
        g.beginPath();
        g.arc(X(p), Y(p), Math.max(1, p.acc * s), 0, 7);
        g.stroke();
        g.fillStyle = st.startsWith('excluded') ? '#ff5a5f' : '#e8eef4';
        g.beginPath();
        g.arc(X(p), Y(p), 3, 0, 7);
        g.fill();
      });
      g.fillStyle = '#a3b3c3';
      g.font = '22px system-ui';
      const bar = 10 * s; // 10 m scale bar
      g.fillRect(16, H - 22, bar, 4);
      g.fillText('10 מ׳', 16 + bar + 8, H - 14);
    }

    summary();
    window.labReport = () => {
      const res = {};
      for (const l of Object.keys(lab.sessions)) {
        const r = SarLab.analyze(lab.sessions[l], params);
        const raw = lab.sessions[l];
        const step = Math.max(1, Math.ceil(raw.length / 400));
        res[l] = {
          analysis: r.analysis || r,
          readout: SarLab.hints(r.analysis || r, l),
          rawFixesSampled: {
            everyNth: step,
            columns: ['tMs', 'lat', 'lon', 'accM', 'speedMps', 'heading', 'altM', 'visible'],
            rows: raw
              .filter((_, i) => i % step === 0)
              .map((f) => [
                f.t,
                +f.lat.toFixed(6),
                +f.lon.toFixed(6),
                +f.acc.toFixed(1),
                f.spd,
                f.hdg,
                f.alt,
                f.vis,
              ]),
          },
        };
      }
      return res;
    };
  })();
}
