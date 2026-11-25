// Port of sultana-bot-v3/src/face/FaceRenderer.cpp. Keep math 1:1 with the
// firmware so visual changes can be tuned here and pasted across.
//
// Renders into a TFT.Sprite (see tft.js). Uses RobotSettings for fg/bg.

(function () {
  // Geometry constants — must match SceneTypes.h.
  const kCx = 120;
  const kCy = 120;
  const kEyeY = 95;
  const kEyeLX = 85;
  const kEyeRX = 155;
  const kMouthY = 165;
  const kPivotY = 130;

  // Mood ring (simulator): 10px band, outer edge inset 15px from 240×240 bounds.
  const kDisplayHalf = 120;
  const kMoodRingInsetPx = 15;
  const kMoodRingThickPx = 10;

  function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }
  function smoothstep01(t) { t = clamp01(t); return t * t * (3 - 2 * t); }

  function fg565() {
    const [r, g, b] = window.RobotSettings.rgb("foreground");
    return TFT.color565(r, g, b);
  }
  function bg565() {
    const [r, g, b] = window.RobotSettings.rgb("background");
    return TFT.color565(r, g, b);
  }

  // Semicircular interp between apex (n=0) and corner (|n|=1):
  //   y(n) = corner + (apex - corner) * sqrt(1 - n^2)
  // open_amt / arc_amt expand to apex/corner via arcDerived (matches firmware).
  function curveAt(apex, corner, n) {
    const r = Math.sqrt(Math.max(0, 1 - n * n));
    return corner + (apex - corner) * r;
  }

  const kArcCurlFloorK = 20;
  function arcDerived(openAmt, arcAmtScaled) {
    const O = openAmt;
    const A = arcAmtScaled / 100;
    const S = O > kArcCurlFloorK ? O : kArcCurlFloorK;
    let topApex; let botApex; let corner;
    if (A >= 0) {
      if (A <= 1) {
        topApex = -O;
        botApex = O;
        corner = -S * A;
      } else {
        corner = -S;
        topApex = -O + (A - 1) * S;
        botApex = O;
      }
    } else {
      const a = -A;
      if (a <= 1) {
        topApex = -O;
        botApex = O;
        corner = S * a;
      } else {
        corner = S;
        topApex = -O;
        botApex = O - (a - 1) * S;
      }
    }
    return {
      top: Math.round(topApex),
      bot: Math.round(botApex),
      corner: Math.round(corner),
    };
  }

  // Wave phase is integrated by the caller (FrameControllerV3) and passed in.
  // Computing `phase = speed * nowMs * π/180000` here would jitter when speed
  // is being continuously interpolated by EmotionBlendV3 — every frame would
  // multiply a slightly different speed by a large nowMs, producing huge
  // phase jumps. The integrator lives in frame-controller-v3.js.

  // Paint one local-coord vertical span [ly0, ly1] as a single rotated line.
  function paintLocalSpan(s, cx, cy, fx, ly0, ly1, cosA, sinA, color) {
    const ax = fx * cosA;
    const ay = fx * sinA;
    const x0 = cx + Math.round(ax - ly0 * sinA);
    const y0 = cy + Math.round(ay + ly0 * cosA);
    const x1 = cx + Math.round(ax - ly1 * sinA);
    const y1 = cy + Math.round(ay + ly1 * cosA);
    s.drawLine(x0, y0, x1, y1, color);

    // Match firmware seam fill for rotated spans to reduce 1px cracks.
    const rotMix = Math.abs(sinA * cosA);
    if (rotMix > 0.08) {
      const dx = x1 - x0;
      const dy = y1 - y0;
      if (Math.abs(dx) >= Math.abs(dy)) {
        s.drawLine(x0, y0 + 1, x1, y1 + 1, color);
      } else {
        s.drawLine(x0 + 1, y0, x1 + 1, y1, color);
      }
    }
  }

  function localToScreen(lx, ly, cx, cy, cosA, sinA) {
    return [
      cx + Math.round(lx * cosA - ly * sinA),
      cy + Math.round(lx * sinA + ly * cosA),
    ];
  }

  // Trace an elliptical arc as a polyline, then expand outward by 1px and
  // re-trace, repeating `thick` times so the resulting band has uniform
  // thickness perpendicular to the arc — including at corners where the
  // tangent goes vertical (column-major strokes can't do that because
  // their pixels run parallel to the tangent there).
  function drawEdgeStroke(s, cx, cy, halfw, apex, corner, blinkScale, thick,
                          outwardSign, waveAmp, waveFreq, wavePhase, cosA, sinA, color) {
    if (halfw < 1 || thick < 1) return;
    for (let k = 0; k < thick; k++) {
      const rxk = halfw + k;
      const apexK = apex + outwardSign * k;
      let prevPx = 0, prevPy = 0;
      let havePrev = false;
      for (let lx = -rxk; lx <= rxk; lx++) {
        const n = lx / rxk;
        const r = Math.sqrt(Math.max(0, 1 - n * n));
        let ly = (corner + (apexK - corner) * r) * blinkScale;
        if (waveAmp !== 0) {
          ly += waveAmp * Math.sin(2 * Math.PI * waveFreq * n + wavePhase);
        }
        const px = cx + Math.round(lx * cosA - ly * sinA);
        const py = cy + Math.round(lx * sinA + ly * cosA);
        if (havePrev) s.drawLine(prevPx, prevPy, px, py, color);
        prevPx = px;
        prevPy = py;
        havePrev = true;
      }
    }
  }

  function drawMouth(s, p, cx, cy, wavePhase, cosA, sinA, fg) {
    const halfw = p.mouth_rx | 0;
    if (halfw < 1) return;
    // Slider value / 50 → ~1 full cycle across the shape at value=50.
    const waveFreq = p.mouth_wave_freq * 0.02;
    const waveAmp = p.mouth_wave_amp;
    const minThick = p.mouth_thick;

    const m = arcDerived(p.mouth_open_amt, p.mouth_arc_amt);

    for (let lx = -halfw; lx <= halfw; lx++) {
      const n = lx / halfw;
      let yt = curveAt(m.top, m.corner, n);
      let yb = curveAt(m.bot, m.corner, n);
      if (waveAmp !== 0) {
        const w = waveAmp * Math.sin(2 * Math.PI * waveFreq * n + wavePhase);
        yt += w; yb += w;
      }
      if (yb < yt) { const tmp = yt; yt = yb; yb = tmp; }
      if ((yb - yt) < minThick) {
        const mid = 0.5 * (yt + yb);
        yt = mid - 0.5 * minThick;
        yb = mid + 0.5 * minThick;
      }
      paintLocalSpan(s, cx, cy, lx, yt, yb, cosA, sinA, fg);
    }
  }

  function drawEye(s, p, cx, cy, blinkAmt, gdx, gdy, wavePhase, cosA, sinA, fg, bg) {
    const halfw = p.eye_rx | 0;
    if (halfw < 1) return;

    const blink = clamp01(blinkAmt);
    const blinkScale = 1 - blink;
    const waveFreq = p.eye_wave_freq * 0.02;
    const waveAmp = p.eye_wave_amp;

    const e = arcDerived(p.eye_open_amt, p.eye_arc_amt);

    const pupilLx = p.pupil_dx + gdx;
    const pupilLy = p.pupil_dy + gdy;
    const pupilR = p.pupil_r;
    const pupilR2 = pupilR * pupilR;
    const maskPupilR = pupilR + 2;
    const maskPupilR2 = maskPupilR * maskPupilR;
    const drawPupil = pupilR > 0 && blink < 0.6;
    const pupilMinX = Math.floor(pupilLx - maskPupilR) - 1;
    const pupilMaxX = Math.ceil(pupilLx + maskPupilR) + 1;

    if (drawPupil) {
      const [px, py] = localToScreen(pupilLx, pupilLy, cx, cy, cosA, sinA);
      // Mirror firmware: render smooth circular pupil first.
      s.fillSmoothCircle(px, py, Math.round(pupilR), fg, bg);
    }

    // --- Interior fill (column-major over the inner envelope) ---
    for (let lx = -halfw; lx <= halfw; lx++) {
      const n = lx / halfw;
      let yt = curveAt(e.top, e.corner, n) * blinkScale;
      let yb = curveAt(e.bot, e.corner, n) * blinkScale;
      if (waveAmp !== 0) {
        const w = waveAmp * Math.sin(2 * Math.PI * waveFreq * n + wavePhase);
        yt += w; yb += w;
      }
      if (yb < yt) { const tmp = yt; yt = yb; yb = tmp; }
      const clipTopBound = yt;
      const clipBotBound = yb > yt ? yb : yt;

      if (drawPupil && lx >= pupilMinX && lx <= pupilMaxX) {
        const dx = lx - pupilLx;
        if (dx * dx <= maskPupilR2) {
          const dyMag = Math.sqrt(maskPupilR2 - dx * dx);
          const pupilTop = pupilLy - dyMag;
          const pupilBot = pupilLy + dyMag;

          if (pupilTop < clipTopBound) {
            const maskBot = pupilBot < clipTopBound ? pupilBot : clipTopBound;
            if (maskBot > pupilTop) {
              paintLocalSpan(s, cx, cy, lx, pupilTop, maskBot, cosA, sinA, bg);
            }
          }
          if (pupilBot > clipBotBound) {
            const maskTop = pupilTop > clipBotBound ? pupilTop : clipBotBound;
            if (pupilBot > maskTop) {
              paintLocalSpan(s, cx, cy, lx, maskTop, pupilBot, cosA, sinA, bg);
            }
          }
        }
      }
    }

    // Clip pupil side overhang beyond eye width with bg rectangular bands.
    if (drawPupil) {
      const sideTop = pupilLy - maskPupilR;
      const sideBot = pupilLy + maskPupilR;

      if (pupilMinX < -halfw) {
        const leftEnd = Math.min(pupilMaxX, -halfw - 1);
        for (let lx = pupilMinX; lx <= leftEnd; lx++) {
          paintLocalSpan(s, cx, cy, lx, sideTop, sideBot, cosA, sinA, bg);
        }
      }
      if (pupilMaxX > halfw) {
        const rightStart = Math.max(pupilMinX, halfw + 1);
        for (let lx = rightStart; lx <= pupilMaxX; lx++) {
          paintLocalSpan(s, cx, cy, lx, sideTop, sideBot, cosA, sinA, bg);
        }
      }
    }

    // --- Outward strokes: concentric arc layers ---
    const thick = p.eye_thick > 0 ? p.eye_thick : 1;
    drawEdgeStroke(s, cx, cy, halfw, e.top, e.corner,
                   blinkScale, thick, -1,
                   waveAmp, waveFreq, wavePhase, cosA, sinA, fg);
    drawEdgeStroke(s, cx, cy, halfw, e.bot, e.corner,
                   blinkScale, thick, +1,
                   waveAmp, waveFreq, wavePhase, cosA, sinA, fg);
  }

  function drawFace(s, p, blinkAmt, gdx, gdy, eyeWavePhaseRad, mouthWavePhaseRad) {
    const fg = fg565();
    const bg = bg565();
    const angleRad = (p.face_rot * Math.PI) / 180;
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);

    const shorten = (Math.abs(p.face_y) / 2) | 0;
    const compress = (fy) => {
      const dy = fy - kPivotY;
      if (dy > 0) {
        const nd = dy - shorten;
        return kPivotY + (nd > 0 ? nd : 0);
      }
      if (dy < 0) {
        const nd = -dy - shorten;
        return kPivotY - (nd > 0 ? nd : 0);
      }
      return fy;
    };
    const rotated = (fx, fy) => {
      const dx = fx - kCx;
      const dy = fy - kPivotY;
      return [
        kCx + ((dx * cosA - dy * sinA) | 0),
        kPivotY + ((dx * sinA + dy * cosA) | 0) + p.face_y,
      ];
    };

    const [lex, ley] = rotated(kEyeLX, compress(kEyeY + p.eye_dy));
    const [rex, rey] = rotated(kEyeRX, compress(kEyeY + p.eye_dy));
    const [mx, my] = rotated(kCx, compress(kMouthY + p.mouth_dy));

    drawEye(s, p, lex, ley, blinkAmt, gdx, gdy, eyeWavePhaseRad, cosA, sinA, fg, bg);
    drawEye(s, p, rex, rey, blinkAmt, gdx, gdy, eyeWavePhaseRad, cosA, sinA, fg, bg);
    drawMouth(s, p, mx, my, mouthWavePhaseRad, cosA, sinA, fg);
  }

  /**
   * Perimeter mood ring from FaceParams ring_* (RGB888). Matches firmware
   * idea (annulus of stroked circles); no-op if colour is black.
   */
  function drawMoodRing(s, ringR, ringG, ringB) {
    let r = Number(ringR) | 0;
    let g = Number(ringG) | 0;
    let b = Number(ringB) | 0;
    if (r < 0) r = 0;
    if (r > 255) r = 255;
    if (g < 0) g = 0;
    if (g > 255) g = 255;
    if (b < 0) b = 0;
    if (b > 255) b = 255;
    if (r === 0 && g === 0 && b === 0) return;

    const outerR = kDisplayHalf - kMoodRingInsetPx;
    const innerR = outerR - kMoodRingThickPx;
    if (innerR < 1 || outerR <= innerR) return;

    const color565 = TFT.color565(r, g, b);
    for (let rad = innerR + 1; rad <= outerR; rad++) {
      s.drawCircle(kCx, kCy, rad, color565);
    }
  }

  function renderScene(s, p, blinkAmt, gdx, gdy, eyeWavePhaseRad, mouthWavePhaseRad) {
    s.fillSprite(bg565());
    drawFace(s, p, blinkAmt, gdx, gdy, eyeWavePhaseRad, mouthWavePhaseRad);
    drawMoodRing(s, p.ring_r, p.ring_g, p.ring_b);
  }

  window.RobotFaceV3 = {
    drawFace,
    drawMoodRing,
    renderScene,
    geometry: { kCx, kCy, kEyeY, kEyeLX, kEyeRX, kMouthY, kPivotY },
    smoothstep01,
    clamp01,
  };
})();
