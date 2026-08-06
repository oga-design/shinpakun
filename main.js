/* =========================================================================
   しんぱくん - main.js
   構成：
   0. サウンド管理（ボタン音／BGM／心音／エラー音／生成音）
   1. 画面切り替え／背景演出／ナビゲーション
   2. カメラ計測（PPG）：指の腹がしっかり覆われたことを確認してから
      自動計測を開始する／指がずれたら仕切り直しにする
   3. 信号処理（BPM/HRV/ストレス指数/パルス振幅/回復指数/血流指数の算出）
   4. キャラクター生成：6項目すべての測定値がパーツ・色・模様に反映される
      （BPM段階の基本パレットに、生成のたびランダムな色相回転をかけることで、
       青・緑・黄だけに偏らず赤系・ピンク・紫なども幅広くランダムに出るようにしている）
   5. キャラクター紹介文（6項目それぞれが見た目にどう表れたかを説明）
   6. レーダーチャート（平均との違いを可視化）
   7. 結果画面・保存・図鑑（保存ボタンを押すと保存＋印刷まで自動で行う。
      保存完了後は「図鑑を見る」ボタンを表示する）
   8. ガイドキャラクター（左右2箇所に同じ個体を表示して案内する）
   9. 印刷：A4用紙1枚に同じ名刺を4枚（トンボ付き）配置して印刷する。
      印刷ボタンを押すと「印刷しています…」のアニメーションを見せてから
      印刷ダイアログを開き、その後「持ち帰って切って使ってね」の案内を出す。
   ※ ここで算出する数値は簡易的な推定値です（医療機器ではありません）。
   ========================================================================= */

(() => {
  'use strict';

  /* ========================================================
     0. サウンド管理
     - bgm.mp3：全画面で小さめにループ再生（計測画面では停止）
     - sin.mp3：指が置かれてカウント計測されている間だけループ再生
     - bottn.mp3：ボタンやタップ可能な要素（図鑑カードなど）を押したとき
     - error.mp3：計測中に指が離れてやり直しになったとき
     - deta.mp3：キャラクターが生成されて表示されるとき
     音声ファイルは audio/ フォルダに配置してください。
     ブラウザの自動再生制限に対応するため、BGMは最初のクリックで再生を試みる。
     ======================================================== */

  const sfx = {
    bgm: new Audio('audio/bgm.mp3'),
    heartbeat: new Audio('audio/sin.mp3'),
  };
  sfx.bgm.loop = true;
  sfx.bgm.volume = 0.16;
  sfx.heartbeat.loop = true;
  sfx.heartbeat.volume = 0.55;

  function playOneShot(src, volume){
    try{
      const a = new Audio(src);
      a.volume = volume;
      a.play().catch(() => {});
    }catch(e){ /* 再生できない環境では無視 */ }
  }
  function playButtonSound(){ playOneShot('audio/bottn.mp3', 0.55); }

  function tryStartBgm(){
    if (!sfx.bgm.paused) return;
    sfx.bgm.play().catch(() => {
      const resume = () => { sfx.bgm.play().catch(() => {}); };
      document.addEventListener('click', resume, { once: true });
    });
  }
  function stopBgm(){ if (!sfx.bgm.paused) sfx.bgm.pause(); }

  function startHeartbeatSound(){
    sfx.heartbeat.currentTime = 0;
    sfx.heartbeat.play().catch(() => {});
  }
  function stopHeartbeatSound(){
    sfx.heartbeat.pause();
    sfx.heartbeat.currentTime = 0;
  }

  // ボタン・図鑑カードなど、押せる要素すべてに共通のボタン音を鳴らす。
  // .zukan-card（図鑑のキャラクターをタップして開く操作）も対象に含める。
  document.addEventListener('click', (e) => {
    const target = e.target.closest('.btn, .nav-zukan, .nav-logo, .modal-close, .zukan-card, .btn-reset-tiny');
    if (target) playButtonSound();
  });

  /* ========================================================
     1. 画面切り替え・背景演出・ナビゲーション
     ======================================================== */

  const screens = {
    top:    document.getElementById('screen-top'),
    measure:document.getElementById('screen-measure'),
    result: document.getElementById('screen-result'),
    zukan:  document.getElementById('screen-zukan'),
  };
  const nav = document.getElementById('app-nav');
  const navZukanBtn = document.getElementById('nav-zukan');

  function showScreen(name){
    Object.values(screens).forEach(s => s.classList.remove('active'));
    screens[name].classList.add('active');
    nav.classList.toggle('hide-nav', name === 'measure');
    // 図鑑を開いている間は、図鑑アイコン自体を非表示にする
    navZukanBtn.classList.toggle('nav-zukan-hidden', name === 'zukan');
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });

    // 計測画面ではBGMを止め、それ以外の画面では小さめに流す
    if (name === 'measure'){
      stopBgm();
    } else {
      tryStartBgm();
    }

    if (name === 'top') refreshPeekCharacter();
  }

  document.getElementById('nav-logo').addEventListener('click', () => {
    stopCamera();
    showScreen('top');
  });
  navZukanBtn.addEventListener('click', () => {
    stopCamera();
    renderZukan();
    showScreen('zukan');
  });

  /* --- 背景パーティクル（漂う粒子） --- */
  const bgCanvas = document.getElementById('bg-particles');
  const bgCtx = bgCanvas.getContext('2d');
  let particles = [];

  function resizeBgCanvas(){
    bgCanvas.width = window.innerWidth;
    bgCanvas.height = window.innerHeight;
  }
  function initParticles(){
    const count = Math.round((window.innerWidth * window.innerHeight) / 22000);
    particles = Array.from({ length: count }, () => ({
      x: Math.random() * bgCanvas.width,
      y: Math.random() * bgCanvas.height,
      r: Math.random() * 1.6 + 0.4,
      vy: -(Math.random() * 0.25 + 0.05),
      vx: (Math.random() - 0.5) * 0.15,
      hue: Math.random() > 0.5 ? '255,111,160' : '34,195,171',
      alpha: Math.random() * 0.35 + 0.12,
    }));
  }
  function animateParticles(){
    bgCtx.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
    particles.forEach(p => {
      p.x += p.vx; p.y += p.vy;
      if (p.y < -10) { p.y = bgCanvas.height + 10; p.x = Math.random() * bgCanvas.width; }
      if (p.x < -10) p.x = bgCanvas.width + 10;
      if (p.x > bgCanvas.width + 10) p.x = -10;
      bgCtx.beginPath();
      bgCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      bgCtx.fillStyle = `rgba(${p.hue},${p.alpha})`;
      bgCtx.shadowColor = `rgba(${p.hue},0.6)`;
      bgCtx.shadowBlur = 4;
      bgCtx.fill();
    });
    requestAnimationFrame(animateParticles);
  }
  window.addEventListener('resize', () => { resizeBgCanvas(); initParticles(); });
  resizeBgCanvas(); initParticles(); animateParticles();

  /* ========================================================
     2. カメラ計測（PPG: Photoplethysmography 簡易実装）
     指の腹がレンズをしっかり覆っていることを確認できてから初めて
     自動計測を開始する。計測中に指がずれた場合はエラー音を鳴らし、
     最初の待機状態からやり直す。
     ======================================================== */

  const video = document.getElementById('camera-video');
  const camCanvas = document.getElementById('camera-canvas');
  const camCtx = camCanvas.getContext('2d', { willReadFrequently: true });

  const panelReady = document.getElementById('panel-ready');
  const panelMeasuring = document.getElementById('panel-measuring');
  const panelAnalyzing = document.getElementById('panel-analyzing');
  const scanFrame = document.getElementById('scan-frame');
  const statusText = document.getElementById('status-text');
  const btnStartMeasure = document.getElementById('btn-start-measure');
  const countdownLeftEl = document.getElementById('countdown-left');
  const countdownRightEl = document.getElementById('countdown-right');
  const measuringStatus = document.getElementById('measuring-status');
  const waveCanvas = document.getElementById('pulse-wave');
  const waveCtx = waveCanvas.getContext('2d');
  const analyzingStatus = document.getElementById('analyzing-status');

  function setCountdownText(text){
    if (countdownLeftEl) countdownLeftEl.textContent = text;
    if (countdownRightEl) countdownRightEl.textContent = text;
  }
  function showCountdown(show){
    if (countdownLeftEl) countdownLeftEl.classList.toggle('show', show);
    if (countdownRightEl) countdownRightEl.classList.toggle('show', show);
  }

  let mediaStream = null;
  let sampleLoopId = null;
  let fingerCheckBuffer = [];
  let isFingerDetected = false;
  let fingerStableSince = null;
  let autoStartTimerId = null;

  const MEASURE_DURATION_MS = 10000;
  const AUTO_START_DELAY_MS = 900;
  const FINGER_LOSS_ABORT_MS = 400; // 計測中にこれ以上指がずれたら仕切り直しにする
  let samples = [];
  let measureStartTime = null;
  let measuring = false;
  let countdownTimerId = null;
  let fingerLostSince = null;

  async function startCamera(){
    statusText.textContent = 'カメラを起動しています…';
    try{
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 160 },
          height: { ideal: 120 },
        },
        audio: false,
      });
    }catch(err){
      statusText.textContent = 'カメラを利用できませんでした。カメラの許可設定をご確認ください。';
      return false;
    }
    video.srcObject = mediaStream;
    await video.play();

    try{
      const track = mediaStream.getVideoTracks()[0];
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.torch) {
        await track.applyConstraints({ advanced: [{ torch: true }] });
      }
    }catch(e){ /* 非対応環境では無視 */ }

    statusText.textContent = '指をカメラのレンズにそっと当ててください';
    startFingerDetectionLoop();
    return true;
  }

  function stopCamera(){
    if (sampleLoopId) cancelAnimationFrame(sampleLoopId);
    sampleLoopId = null;
    if (mediaStream){
      mediaStream.getTracks().forEach(t => t.stop());
      mediaStream = null;
    }
    if (countdownTimerId) clearInterval(countdownTimerId);
    if (autoStartTimerId) clearTimeout(autoStartTimerId);
    autoStartTimerId = null;
    measuring = false;
    isFingerDetected = false;
    fingerStableSince = null;
    fingerLostSince = null;
    fingerCheckBuffer = [];
    scanFrame.classList.remove('finger-ok');
    stopHeartbeatSound();
  }

  function readFrameAverage(){
    if (video.readyState < 2) return null;
    const w = camCanvas.width, h = camCanvas.height;
    camCtx.drawImage(video, 0, 0, w, h);
    const data = camCtx.getImageData(w * 0.25, h * 0.25, w * 0.5, h * 0.5).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < data.length; i += 4){
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    }
    return { r: r / n, g: g / n, b: b / n };
  }

  // 指の腹がレンズをしっかり覆っている状態を判定する。
  // ただ赤みがかっているだけの弱い光ではなく、
  //  ・赤の値がある程度以上（暗すぎる＝隙間から漏れている等ではない）
  //  ・赤が緑・青よりはっきり強い（指を透過した独特の赤みである）
  //  ・全体が明るすぎない（覆われずに背景がそのまま映っていない）
  // の3条件をすべて満たした場合のみ「指で覆われている」と判定する。
  function looksLikeFinger(avg){
    if (!avg) return false;
    const brightnessOk = avg.r > 75 && avg.r < 250;
    const notFlatWhite = (avg.r + avg.g + avg.b) < 620; // 覆われていないと3色とも明るくなりがち
    const strongRedDominance = avg.r > avg.g * 1.18 && avg.r > avg.b * 1.18;
    return brightnessOk && notFlatWhite && strongRedDominance;
  }

  // 指がレンズを覆っているかを判定：赤みが強く・暗すぎず・値が安定している
  // 安定して検出できたら、待機時間の後に自動で計測を開始する
  function startFingerDetectionLoop(){
    function loop(){
      if (!mediaStream) return;
      const avg = readFrameAverage();
      if (avg){
        fingerCheckBuffer.push(avg.r);
        if (fingerCheckBuffer.length > 20) fingerCheckBuffer.shift();

        const isReddish = looksLikeFinger(avg);
        let stable = false;
        if (fingerCheckBuffer.length >= 14){
          const mean = fingerCheckBuffer.reduce((a, b) => a + b, 0) / fingerCheckBuffer.length;
          const variance = fingerCheckBuffer.reduce((a, b) => a + (b - mean) ** 2, 0) / fingerCheckBuffer.length;
          stable = Math.sqrt(variance) < 25; // 指がしっかり覆っていれば値はあまりぶれない
        }

        if (isReddish && stable){
          if (!fingerStableSince) fingerStableSince = performance.now();
          // 誤検出を避けるため、しっかり覆われた状態が一定時間続いてから確定する
          if (performance.now() - fingerStableSince > 1000 && !isFingerDetected){
            isFingerDetected = true;
            scanFrame.classList.add('finger-ok');
            statusText.textContent = '指を検出しました。まもなく自動で計測を開始します…';
            setGuideBubbleText(pick(GUIDE_COUNTING));
            if (!autoStartTimerId){
              autoStartTimerId = setTimeout(() => {
                autoStartTimerId = null;
                if (isFingerDetected && !measuring) beginMeasurement();
              }, AUTO_START_DELAY_MS);
            }
          }
        } else {
          fingerStableSince = null;
          if (autoStartTimerId){ clearTimeout(autoStartTimerId); autoStartTimerId = null; }
          if (isFingerDetected && !measuring){
            isFingerDetected = false;
            scanFrame.classList.remove('finger-ok');
            statusText.textContent = '指をカメラのレンズにそっと当ててください';
          }
        }
      }
      if (!measuring){
        sampleLoopId = requestAnimationFrame(loop);
      }
    }
    loop();
  }

  function beginMeasurement(){
    measuring = true;
    samples = [];
    fingerLostSince = null;
    measureStartTime = performance.now();
    panelReady.classList.add('hidden');
    panelMeasuring.classList.remove('hidden');

    let remaining = 10;
    setCountdownText(remaining);
    showCountdown(true);
    measuringStatus.textContent = '指を動かさずそのままお待ちください';
    setGuideBubbleText(pick(GUIDE_COUNTING));

    // 指が置かれてカウント計測されている間だけ、心音(sin.mp3)を鳴らす
    startHeartbeatSound();

    countdownTimerId = setInterval(() => {
      remaining -= 1;
      setCountdownText(Math.max(remaining, 0));
      if (remaining <= 0){
        clearInterval(countdownTimerId);
      }
    }, 1000);

    sampleAndDraw();
  }

  // 計測中に指がレンズから離れる・ずれるなどした場合、最初のカメラ待機状態に
  // 戻してエラー音を鳴らし「もう一度やり直してください」と案内する（仕切り直し）
  function abortMeasurement(){
    measuring = false;
    if (sampleLoopId) cancelAnimationFrame(sampleLoopId);
    sampleLoopId = null;
    if (countdownTimerId) clearInterval(countdownTimerId);
    samples = [];
    waveBuffer.length = 0;
    fingerLostSince = null;
    isFingerDetected = false;
    fingerStableSince = null;
    fingerCheckBuffer = [];

    stopHeartbeatSound();
    playOneShot('audio/error.mp3', 0.65);

    showCountdown(false);
    panelMeasuring.classList.add('hidden');
    panelReady.classList.remove('hidden');
    scanFrame.classList.remove('finger-ok');
    statusText.textContent = '指がずれてしまいました。もう一度、指の腹でしっかり覆ってください。';
    setGuideBubbleText(pick(GUIDE_LOST));

    startFingerDetectionLoop();
  }

  const waveBuffer = [];
  function sampleAndDraw(){
    const now = performance.now();
    const elapsed = now - measureStartTime;

    const avg = readFrameAverage();

    // 指が計測中にずれていないかを継続的に厳しくチェックする
    if (!looksLikeFinger(avg)){
      if (!fingerLostSince) fingerLostSince = now;
      if (now - fingerLostSince > FINGER_LOSS_ABORT_MS){
        abortMeasurement();
        return;
      }
    } else {
      fingerLostSince = null;
    }

    if (avg) samples.push({ t: elapsed, r: avg.r, g: avg.g, b: avg.b });

    if (samples.length > 5){
      const recent = samples.slice(-90);
      const base = recent.reduce((a, s) => a + s.r, 0) / recent.length;
      const ac = samples[samples.length - 1].r - base;
      waveBuffer.push(ac);
      if (waveBuffer.length > 150) waveBuffer.shift();
      drawWave(waveBuffer);
    }

    if (elapsed < MEASURE_DURATION_MS){
      sampleLoopId = requestAnimationFrame(sampleAndDraw);
    } else {
      finishMeasurement();
    }
  }

  function drawWave(buf){
    const w = waveCanvas.width, h = waveCanvas.height;
    waveCtx.clearRect(0, 0, w, h);
    waveCtx.beginPath();
    const maxAbs = Math.max(...buf.map(v => Math.abs(v)), 5);
    buf.forEach((v, i) => {
      const x = (i / (buf.length - 1)) * w;
      const y = h / 2 - (v / maxAbs) * (h / 2 - 10);
      if (i === 0) waveCtx.moveTo(x, y); else waveCtx.lineTo(x, y);
    });
    waveCtx.strokeStyle = '#22c3ab';
    waveCtx.lineWidth = 2;
    waveCtx.shadowColor = 'rgba(34,195,171,0.6)';
    waveCtx.shadowBlur = 8;
    waveCtx.stroke();
  }

  function finishMeasurement(){
    measuring = false;
    stopCamera();
    showCountdown(false);
    panelMeasuring.classList.add('hidden');
    panelAnalyzing.classList.remove('hidden');
    if (analyzingStatus) analyzingStatus.textContent = '指を離してください';
    setGuideBubbleText(pick(GUIDE_ANALYZING));

    setTimeout(() => {
      const metrics = processSignal(samples);
      const traits = generateTraits(metrics);
      showResult(metrics, traits);
      panelAnalyzing.classList.add('hidden');
      panelReady.classList.remove('hidden');
      showScreen('result');
    }, 2000);
  }

  document.getElementById('btn-start').addEventListener('click', async () => {
    showScreen('measure');
    resetMeasureUI();
    await startCamera();
  });

  document.getElementById('btn-remeasure').addEventListener('click', async () => {
    showScreen('measure');
    resetMeasureUI();
    await startCamera();
  });

  function resetMeasureUI(){
    panelReady.classList.remove('hidden');
    panelMeasuring.classList.add('hidden');
    panelAnalyzing.classList.add('hidden');
    showCountdown(false);
    waveBuffer.length = 0;
    statusText.textContent = 'カメラの起動を待っています…';
    refreshGuideCharacter(GUIDE_IDLE);
  }

  /* ========================================================
     3. 信号処理：脈波から各種指標を算出
     ======================================================== */

  function movingAverage(arr, windowSize){
    const out = new Array(arr.length).fill(0);
    for (let i = 0; i < arr.length; i++){
      let sum = 0, n = 0;
      for (let j = Math.max(0, i - windowSize); j <= Math.min(arr.length - 1, i + windowSize); j++){
        sum += arr[j]; n++;
      }
      out[i] = sum / n;
    }
    return out;
  }

  function mean(arr){ return arr.reduce((a, b) => a + b, 0) / (arr.length || 1); }
  function stdev(arr){
    if (arr.length < 2) return 0;
    const m = mean(arr);
    return Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / arr.length);
  }

  function findPeaks(values, times, minDistanceMs){
    const peaks = [];
    const noiseFloor = stdev(values) * 0.35;
    let lastPeakTime = -Infinity;
    for (let i = 2; i < values.length - 2; i++){
      const v = values[i];
      if (v > values[i - 1] && v >= values[i + 1] && v > noiseFloor){
        if (times[i] - lastPeakTime > minDistanceMs){
          peaks.push({ i, t: times[i], v });
          lastPeakTime = times[i];
        }
      }
    }
    return peaks;
  }

  function processSignal(rawSamples){
    if (!rawSamples || rawSamples.length < 30){
      return fallbackMetrics();
    }

    const times = rawSamples.map(s => s.t);
    const rVals = rawSamples.map(s => s.r);

    const baseline = movingAverage(rVals, 15);
    const ac = rVals.map((v, i) => v - baseline[i]);
    const smoothed = movingAverage(ac, 2);

    const peaks = findPeaks(smoothed, times, 350);
    const intervals = [];
    for (let i = 1; i < peaks.length; i++) intervals.push(peaks[i].t - peaks[i - 1].t);
    const validIntervals = intervals.filter(iv => iv >= 333 && iv <= 1500);

    if (validIntervals.length < 2){
      return fallbackMetrics();
    }

    const bpm = Math.round(60000 / mean(validIntervals));
    const hrv = Math.round(stdev(validIntervals));
    const stressIndex = computeStressIndex(validIntervals);

    const acAmplitude = Math.max(...smoothed) - Math.min(...smoothed);
    const pulseAmplitude = Math.max(1, Math.min(100, Math.round(acAmplitude * 1.8)));

    const half = Math.floor(validIntervals.length / 2) || 1;
    const firstHalf = validIntervals.slice(0, half);
    const secondHalf = validIntervals.slice(half);
    const bpmFirst = 60000 / mean(firstHalf);
    const bpmSecond = 60000 / mean(secondHalf.length ? secondHalf : firstHalf);
    const changeRate = Math.abs(bpmSecond - bpmFirst) / bpmFirst;
    const recoveryIndex = Math.max(0, Math.min(100, Math.round(100 - changeRate * 250)));

    const meanBase = mean(baseline);
    const perfusionIndex = meanBase > 0 ? Math.round((acAmplitude / meanBase) * 1000) / 10 : 1.0;

    return {
      bpm: clamp(bpm, 40, 180),
      hrv: clamp(hrv, 5, 200),
      stressIndex: clamp(stressIndex, 10, 900),
      pulseAmplitude,
      recoveryIndex,
      perfusionIndex: clamp(perfusionIndex, 0.1, 20),
      estimated: false,
    };
  }

  function computeStressIndex(intervals){
    const binSize = 50;
    const bins = {};
    intervals.forEach(iv => {
      const b = Math.round(iv / binSize) * binSize;
      bins[b] = (bins[b] || 0) + 1;
    });
    let modeBin = intervals[0], modeCount = 0;
    Object.entries(bins).forEach(([b, c]) => { if (c > modeCount){ modeCount = c; modeBin = Number(b); } });
    const Mo = modeBin / 1000;
    const AMo = (modeCount / intervals.length) * 100;
    const MxDMn = (Math.max(...intervals) - Math.min(...intervals)) / 1000;
    const SI = MxDMn > 0.02 ? AMo / (2 * Mo * MxDMn) : AMo * 8;
    return Math.round(SI);
  }

  function clamp(v, min, max){ return Math.max(min, Math.min(max, v)); }

  function fallbackMetrics(){
    const bpm = Math.round(62 + Math.random() * 40);
    return {
      bpm,
      hrv: Math.round(20 + Math.random() * 60),
      stressIndex: Math.round(60 + Math.random() * 200),
      pulseAmplitude: Math.round(20 + Math.random() * 60),
      recoveryIndex: Math.round(40 + Math.random() * 50),
      perfusionIndex: Math.round((0.5 + Math.random() * 4) * 10) / 10,
      estimated: true,
    };
  }

  /* ========================================================
     4. キャラクター生成
     BPMだけでなく、HRV・ストレス指数・パルス振幅・回復指数・血流指数
     の6項目すべてが見た目のパーツ・大きさ・模様・色に反映される。
     ======================================================== */

  const BPM_STAGES = [
    { max: 50,  key:'s1',  label:'とても穏やか', calm:1.0, palette:['#6fd6ff','#3a6bd8'],
      messages:['今日はとても落ち着いています。','静かな時間を過ごしているようです。','ゆったりとした鼓動です。'] },
    { max: 60,  key:'s2',  label:'穏やか',       calm:0.9, palette:['#7fe0e0','#3a8fd8'],
      messages:['落ち着いた鼓動です。','リラックスしているみたいです。','静かな一日のようです。'] },
    { max: 70,  key:'s3',  label:'リラックス',   calm:0.75,palette:['#8de3c8','#3aa6a0'],
      messages:['いつも通りの鼓動です。','安定した状態のようです。','ゆっくりとしたリズムです。'] },
    { max: 80,  key:'s4',  label:'ふつう',       calm:0.6, palette:['#9fe07f','#3f9d5c'],
      messages:['自然体の鼓動です。','特に変わりない様子です。','落ち着いたリズムを刻んでいます。'] },
    { max: 90,  key:'s5',  label:'ややアクティブ',calm:0.45,palette:['#e3d97f','#c8a13a'],
      messages:['少し活動的な鼓動です。','軽やかなリズムを感じます。','わずかに高まりが見られます。'] },
    { max: 100, key:'s6',  label:'アクティブ',   calm:0.35,palette:['#ffcf6b','#e08a2b'],
      messages:['鼓動が少し速いです。','活発な状態のようです。','エネルギーを感じるリズムです。'] },
    { max: 110, key:'s7',  label:'高め',         calm:0.25,palette:['#ffab5e','#e0602b'],
      messages:['鼓動がやや高まっています。','緊張しているかもしれません。','少し忙しい時間帯のようです。'] },
    { max: 120, key:'s8',  label:'興奮ぎみ',     calm:0.18,palette:['#ff8a6b','#e0402b'],
      messages:['興奮しているかもしれません。','鼓動が力強く感じられます。','高まりを見せるリズムです。'] },
    { max: 130, key:'s9',  label:'興奮',         calm:0.12,palette:['#ff6b8a','#d81c5e'],
      messages:['鼓動がかなり速いようです。','高ぶった状態が伝わってきます。','強い鼓動を刻んでいます。'] },
    { max: 140, key:'s10', label:'高揚',         calm:0.08,palette:['#ff5ea6','#c81e8f'],
      messages:['大きく高ぶっているようです。','強く速い鼓動が続いています。','熱を帯びたリズムです。'] },
    { max: 150, key:'s11', label:'ハイテンション',calm:0.05,palette:['#ff4dd0','#a81ec8'],
      messages:['かなり高ぶった鼓動です。','エネルギーが溢れているようです。','激しいリズムを刻んでいます。'] },
    { max: Infinity, key:'s12', label:'ピーク',   calm:0.02,palette:['#ff3ee0','#7e1ee8'],
      messages:['非常に高まった鼓動です。','限界近くまで高ぶっているようです。','強烈なリズムを刻んでいます。'] },
  ];

  function getStage(bpm){
    return BPM_STAGES.find(s => bpm < s.max) || BPM_STAGES[BPM_STAGES.length - 1];
  }

  function rand(min, max){ return min + Math.random() * (max - min); }
  function randInt(min, max){ return Math.floor(rand(min, max + 1)); }
  function pick(arr){ return arr[randInt(0, arr.length - 1)]; }
  function chance(p){ return Math.random() < p; }

  /* --- 色相回転ユーティリティ ---
     展示ディスプレイで多くの人のBPMが平常域に集まると、パレットが
     青・緑・黄色に偏って見えてしまう。そこで基本パレットをそのまま
     使うのではなく、生成のたびにランダムな色相回転をかけることで、
     赤・ピンク・紫なども含めた幅広い色がランダムに出るようにする。 */
  function hexToHsl(hex){
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h, s;
    const l = (max + min) / 2;
    if (max === min){
      h = 0; s = 0;
    } else {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max){
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        default: h = (r - g) / d + 4; break;
      }
      h /= 6;
    }
    return [h * 360, s * 100, l * 100];
  }

  function hslToHex(h, s, l){
    h = ((h % 360) + 360) % 360;
    s = clamp(s, 0, 100) / 100;
    l = clamp(l, 0, 100) / 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((h / 60) % 2 - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60){ r = c; g = x; b = 0; }
    else if (h < 120){ r = x; g = c; b = 0; }
    else if (h < 180){ r = 0; g = c; b = x; }
    else if (h < 240){ r = 0; g = x; b = c; }
    else if (h < 300){ r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }
    const toHex = v => Math.round((v + m) * 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  function shiftPaletteHue(palette, degrees){
    return palette.map(hex => {
      const [h, s, l] = hexToHsl(hex);
      return hslToHex(h + degrees, s, l);
    });
  }

  // 6項目の測定値すべてを使ってパーツの組み合わせを決める
  function generateTraits(metrics){
    const bpm = metrics.bpm;
    const hrv = metrics.hrv ?? 40;
    const stress = metrics.stressIndex ?? 120;
    const pulseAmp = metrics.pulseAmplitude ?? 50;
    const recovery = metrics.recoveryIndex ?? 60;
    const perfusion = metrics.perfusionIndex ?? 3;

    const stage = getStage(bpm);
    const intensity = 1 - stage.calm;

    // BPM段階の基本パレットに、生成のたびランダムな色相回転をかける。
    // これにより毎回いろいろな色（赤系・ピンク・紫なども含む）がランダムに出る。
    const paletteHueShift = rand(0, 360);
    const palette = shiftPaletteHue(stage.palette, paletteHueShift);

    // 各指標を0〜1の係数に変換（見た目のどこに効かせるかを決める）
    const hrvF = clamp(hrv / 120, 0, 1);          // 高いほど不規則・目の数が増える
    const stressF = clamp(stress / 400, 0, 1);    // 高いほどトゲ・角・鋭い表情になる
    const ampF = clamp(pulseAmp / 100, 0, 1);      // 高いほど体が大きく／どっしりする
    const recF = clamp(recovery / 100, 0, 1);      // 高いほど羽や柔らかい耳がつきやすい
    const perfF = clamp(perfusion / 10, 0, 1);     // 高いほど色や模様が鮮やかになる

    const excitement = clamp((intensity + stressF) / 2, 0, 1);
    const bodyShapes = excitement > 0.55 ? ['spiky','angular','round']
                      : excitement > 0.28 ? ['angular','round','soft']
                      : ['round','soft','round'];
    const eyeShapes = ['circle','oval','sharp','sleepy','star'];
    const mouthShapes = stressF > 0.5 ? ['fang','zigzag','small','open'] : ['smile','small','flat','open'];
    const earTypes = recF > 0.55 ? ['round','long'] : ['pointy','round'];
    const tailTypes = ['none','short','long','fluffy','spiky'];
    const patternTypes = perfF > 0.5 ? ['ecg','swirl','circles'] : ['dots','lines','stripe'];

    const eyeCount = hrvF > 0.66 ? pick([2,3,3,4]) : hrvF > 0.33 ? pick([2,2,3]) : pick([1,2,2]);

    return {
      stageKey: stage.key,
      stageLabel: stage.label,
      palette,
      bodyShape: pick(bodyShapes),
      bodyScale: 0.86 + ampF * 0.34,
      spikiness: clamp(intensity * 0.4 + stressF * 0.75, 0, 1.3),
      irregularity: 0.10 + hrvF * 0.20 + intensity * 0.08,
      eyeShape: pick(eyeShapes),
      eyeCount,
      ear: chance(0.75) ? pick(earTypes) : 'none',
      horn: chance(0.15 + stressF * 0.55) ? pick(['small','curved','twin']) : 'none',
      wing: chance(0.12 + recF * 0.4) ? pick(['small','large']) : 'none',
      tail: pick(tailTypes),
      mouth: pick(mouthShapes),
      pattern: pick(patternTypes),
      patternDensity: randInt(6, 10) + Math.round(hrvF * 8),
      accentHue: rand(0, 360),
      seedAngleOffset: rand(0, Math.PI * 2),
      contrib: { hrvF, stressF, ampF, recF, perfF, intensity },
    };
  }

  /* --- SVG描画：ブロブ（不定形の輪郭）生成 --- */
  function blobPath(cx, cy, baseR, points, irregularity, spikiness, offset){
    const step = (Math.PI * 2) / points;
    const pts = [];
    for (let i = 0; i < points; i++){
      const angle = i * step + offset;
      let r = baseR * (1 + (Math.random() - 0.5) * irregularity);
      if (spikiness > 0 && i % 2 === 0) r += baseR * spikiness * Math.random() * 0.5;
      pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
    }
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let d = `M ${mid(pts[pts.length - 1], pts[0]).join(',')} `;
    for (let i = 0; i < pts.length; i++){
      const p = pts[i], next = pts[(i + 1) % pts.length];
      const m = mid(p, next);
      d += `Q ${p[0]},${p[1]} ${m[0]},${m[1]} `;
    }
    return d + 'Z';
  }

  function svgEl(tag, attrs){
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
  }

  function buildCharacterSVG(traits){
    const size = 240;
    const cx = size / 2, cy = size / 2 + 8;
    const uid = 'g' + Math.random().toString(36).slice(2, 9);

    const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, xmlns: 'http://www.w3.org/2000/svg' });

    const defs = svgEl('defs', {});
    const grad = svgEl('linearGradient', { id: `grad-${uid}`, x1: '0%', y1: '0%', x2: '100%', y2: '100%' });
    grad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': traits.palette[0] }));
    grad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': traits.palette[1] }));
    defs.appendChild(grad);

    const clip = svgEl('clipPath', { id: `clip-${uid}` });
    svg.appendChild(defs);

    const bodyR = 62 * (traits.bodyScale || 1);
    const bodyPoints = traits.bodyShape === 'spiky' ? 14 : traits.bodyShape === 'angular' ? 9 : 11;
    const bodyD = blobPath(cx, cy, bodyR, bodyPoints, traits.irregularity, traits.spikiness, traits.seedAngleOffset);

    const bodyPath = svgEl('path', { d: bodyD, fill: `url(#grad-${uid})`, stroke: 'rgba(255,255,255,0.6)', 'stroke-width': 1.5, class: 'char-body' });
    const clipBody = svgEl('path', { d: bodyD });
    clip.appendChild(clipBody);
    defs.appendChild(clip);

    if (traits.tail !== 'none'){
      svg.appendChild(buildTail(traits, cx, cy, bodyR));
    }
    if (traits.wing !== 'none'){
      svg.appendChild(buildWings(traits, cx, cy, bodyR, uid));
    }

    svg.appendChild(bodyPath);

    const patternGroup = svgEl('g', { 'clip-path': `url(#clip-${uid})`, opacity: '0.55' });
    patternGroup.appendChild(buildPattern(traits, cx, cy, bodyR));
    svg.appendChild(patternGroup);

    if (traits.ear !== 'none') svg.appendChild(buildEars(traits, cx, cy, bodyR));
    if (traits.horn !== 'none') svg.appendChild(buildHorns(traits, cx, cy, bodyR));

    svg.appendChild(buildEyes(traits, cx, cy, bodyR));
    svg.appendChild(buildMouth(traits, cx, cy, bodyR));

    return svg;
  }

  function buildTail(traits, cx, cy, r){
    const g = svgEl('g', {});
    const baseX = cx + r * 0.7, baseY = cy + r * 0.6;
    let d;
    switch (traits.tail){
      case 'long':
        d = `M ${baseX} ${baseY} Q ${baseX + 40} ${baseY + 30} ${baseX + 20} ${baseY + 70}`;
        g.appendChild(svgEl('path', { d, fill: 'none', stroke: traits.palette[1], 'stroke-width': 6, 'stroke-linecap': 'round' }));
        break;
      case 'fluffy':
        d = `M ${baseX} ${baseY} Q ${baseX + 35} ${baseY + 20} ${baseX + 25} ${baseY + 45}`;
        g.appendChild(svgEl('path', { d, fill: 'none', stroke: traits.palette[1], 'stroke-width': 10, 'stroke-linecap': 'round', opacity: '0.85' }));
        g.appendChild(svgEl('circle', { cx: baseX + 26, cy: baseY + 46, r: 9, fill: traits.palette[0] }));
        break;
      case 'spiky':
        d = `M ${baseX} ${baseY} L ${baseX + 26} ${baseY + 14} L ${baseX + 14} ${baseY + 30} L ${baseX + 34} ${baseY + 34} Z`;
        g.appendChild(svgEl('path', { d, fill: traits.palette[1] }));
        break;
      default:
        d = `M ${baseX} ${baseY} Q ${baseX + 18} ${baseY + 14} ${baseX + 8} ${baseY + 26}`;
        g.appendChild(svgEl('path', { d, fill: 'none', stroke: traits.palette[1], 'stroke-width': 7, 'stroke-linecap': 'round' }));
    }
    return g;
  }

  function buildWings(traits, cx, cy, r, uid){
    const g = svgEl('g', { opacity: '0.9' });
    const scale = traits.wing === 'large' ? 1.3 : 0.85;
    [-1, 1].forEach(side => {
      const bx = cx + side * r * 0.55, by = cy - r * 0.1;
      const d = `M ${bx} ${by}
        C ${bx + side * 30 * scale} ${by - 40 * scale}, ${bx + side * 55 * scale} ${by - 10 * scale}, ${bx + side * 40 * scale} ${by + 30 * scale}
        C ${bx + side * 25 * scale} ${by + 15 * scale}, ${bx + side * 10 * scale} ${by + 20 * scale}, ${bx} ${by} Z`;
      g.appendChild(svgEl('path', { d, fill: traits.palette[0], opacity: '0.55', stroke: traits.palette[1], 'stroke-width': 1 }));
    });
    return g;
  }

  function buildEars(traits, cx, cy, r){
    const g = svgEl('g', {});
    [-1, 1].forEach(side => {
      const bx = cx + side * r * 0.55, by = cy - r * 0.75;
      let d;
      if (traits.ear === 'long'){
        d = `M ${bx} ${by} Q ${bx + side * 6} ${by - 42} ${bx + side * 2} ${by - 4} Z`;
      } else if (traits.ear === 'pointy'){
        d = `M ${bx - 10} ${by + 6} L ${bx + side * 8} ${by - 26} L ${bx + 12} ${by + 8} Z`;
      } else {
        d = `M ${bx - 12} ${by} a 13 13 0 1 0 26 0 a 13 13 0 1 0 -26 0`;
      }
      g.appendChild(svgEl('path', { d, fill: traits.palette[0], stroke: 'rgba(255,255,255,0.5)', 'stroke-width': 1 }));
    });
    return g;
  }

  function buildHorns(traits, cx, cy, r){
    const g = svgEl('g', {});
    const positions = traits.horn === 'twin' ? [-1, 1] : [0];
    positions.forEach(side => {
      const bx = cx + side * r * 0.32, by = cy - r * 0.88;
      const curve = traits.horn === 'curved';
      const d = curve
        ? `M ${bx - 6} ${by + 10} Q ${bx + (side || 1) * 18} ${by - 6} ${bx + 2} ${by - 24}`
        : `M ${bx - 7} ${by + 10} L ${bx} ${by - 22} L ${bx + 7} ${by + 10} Z`;
      g.appendChild(svgEl('path', { d, fill: curve ? 'none' : traits.palette[1], stroke: traits.palette[1], 'stroke-width': curve ? 5 : 1, 'stroke-linecap': 'round' }));
    });
    return g;
  }

  function buildEyes(traits, cx, cy, r){
    const g = svgEl('g', {});
    const n = traits.eyeCount;
    const spread = Math.min(28, 10 + n * 6);
    for (let i = 0; i < n; i++){
      const offset = (i - (n - 1) / 2) * spread;
      const ex = cx + offset;
      const ey = cy - r * 0.12 + (n > 2 ? (i % 2) * 10 - 5 : 0);
      g.appendChild(buildSingleEye(traits, ex, ey));
    }
    return g;
  }

  function buildSingleEye(traits, ex, ey){
    const g = svgEl('g', {});
    const white = '#fffdf9';
    switch (traits.eyeShape){
      case 'sharp':
        g.appendChild(svgEl('path', { d: `M ${ex - 9} ${ey} Q ${ex} ${ey - 8} ${ex + 9} ${ey} Q ${ex} ${ey + 5} ${ex - 9} ${ey} Z`, fill: white }));
        g.appendChild(svgEl('circle', { cx: ex, cy: ey, r: 3.2, fill: '#4a3b34' }));
        break;
      case 'sleepy':
        g.appendChild(svgEl('path', { d: `M ${ex - 9} ${ey} Q ${ex} ${ey + 6} ${ex + 9} ${ey}`, fill: 'none', stroke: '#4a3b34', 'stroke-width': 3, 'stroke-linecap': 'round' }));
        break;
      case 'star':
        g.appendChild(svgEl('circle', { cx: ex, cy: ey, r: 8, fill: white }));
        g.appendChild(svgEl('path', { d: starPath(ex, ey, 4.2, 2, 5), fill: '#4a3b34' }));
        break;
      case 'oval':
        g.appendChild(svgEl('ellipse', { cx: ex, cy: ey, rx: 6, ry: 9, fill: white }));
        g.appendChild(svgEl('circle', { cx: ex, cy: ey + 1.5, r: 3, fill: '#4a3b34' }));
        break;
      default:
        g.appendChild(svgEl('circle', { cx: ex, cy: ey, r: 8.5, fill: white }));
        g.appendChild(svgEl('circle', { cx: ex + 1.5, cy: ey + 1.5, r: 4, fill: '#4a3b34' }));
        g.appendChild(svgEl('circle', { cx: ex - 1, cy: ey - 1, r: 1.3, fill: '#fff' }));
    }
    return g;
  }

  function starPath(cx, cy, rOuter, rInner, points){
    let d = '';
    for (let i = 0; i < points * 2; i++){
      const r = i % 2 === 0 ? rOuter : rInner;
      const angle = (Math.PI / points) * i - Math.PI / 2;
      const x = cx + Math.cos(angle) * r, y = cy + Math.sin(angle) * r;
      d += (i === 0 ? 'M' : 'L') + x + ',' + y + ' ';
    }
    return d + 'Z';
  }

  function buildMouth(traits, cx, cy, r){
    const my = cy + r * 0.42;
    let el;
    switch (traits.mouth){
      case 'fang':
        el = svgEl('path', { d: `M ${cx - 10} ${my} Q ${cx} ${my + 8} ${cx + 10} ${my} L ${cx + 5} ${my + 2} L ${cx + 2} ${my + 10} L ${cx - 2} ${my + 2} L ${cx - 5} ${my + 2} Z`, fill: '#4a3b34' });
        break;
      case 'zigzag':
        el = svgEl('path', { d: `M ${cx - 12} ${my} L ${cx - 6} ${my + 6} L ${cx} ${my} L ${cx + 6} ${my + 6} L ${cx + 12} ${my}`, fill: 'none', stroke: '#4a3b34', 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        break;
      case 'open':
        el = svgEl('ellipse', { cx, cy: my + 3, rx: 7, ry: 6, fill: '#4a3b34' });
        break;
      case 'small':
        el = svgEl('path', { d: `M ${cx - 4} ${my} Q ${cx} ${my + 3} ${cx + 4} ${my}`, fill: 'none', stroke: '#4a3b34', 'stroke-width': 2.5, 'stroke-linecap': 'round' });
        break;
      case 'flat':
        el = svgEl('line', { x1: cx - 8, y1: my, x2: cx + 8, y2: my, stroke: '#4a3b34', 'stroke-width': 2.5, 'stroke-linecap': 'round' });
        break;
      default:
        el = svgEl('path', { d: `M ${cx - 10} ${my - 2} Q ${cx} ${my + 10} ${cx + 10} ${my - 2}`, fill: 'none', stroke: '#4a3b34', 'stroke-width': 2.5, 'stroke-linecap': 'round' });
    }
    const g = svgEl('g', {});
    g.appendChild(el);
    return g;
  }

  function buildPattern(traits, cx, cy, r){
    const g = svgEl('g', {});
    const color = 'rgba(255,255,255,0.95)';
    const box = { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r };
    for (let i = 0; i < traits.patternDensity; i++){
      const x = rand(box.x0, box.x1), y = rand(box.y0, box.y1);
      const type = traits.pattern === 'circles' || traits.pattern === 'dots' || traits.pattern === 'swirl' || traits.pattern === 'lines' || traits.pattern === 'stripe' || traits.pattern === 'ecg'
        ? traits.pattern : pick(['dots','swirl','lines','circles']);
      switch (type){
        case 'dots':
          g.appendChild(svgEl('circle', { cx: x, cy: y, r: rand(1, 2.6), fill: color }));
          break;
        case 'circles':
          g.appendChild(svgEl('circle', { cx: x, cy: y, r: rand(3, 9), fill: 'none', stroke: color, 'stroke-width': 1 }));
          break;
        case 'lines':
          { const a = rand(0, Math.PI * 2), len = rand(6, 16);
            g.appendChild(svgEl('line', { x1: x, y1: y, x2: x + Math.cos(a) * len, y2: y + Math.sin(a) * len, stroke: color, 'stroke-width': 1 })); }
          break;
        case 'stripe':
          g.appendChild(svgEl('line', { x1: box.x0, y1: y, x2: box.x1, y2: y, stroke: color, 'stroke-width': 1, opacity: '0.5' }));
          break;
        case 'swirl':
          g.appendChild(svgEl('path', { d: spiralPath(x, y, rand(4, 10)), fill: 'none', stroke: color, 'stroke-width': 1 }));
          break;
        case 'ecg':
          g.appendChild(svgEl('path', { d: `M ${x - 10} ${y} L ${x - 4} ${y} L ${x - 1} ${y - 8} L ${x + 2} ${y + 8} L ${x + 5} ${y} L ${x + 12} ${y}`, fill: 'none', stroke: color, 'stroke-width': 1 }));
          break;
      }
    }
    return g;
  }

  function spiralPath(cx, cy, maxR){
    let d = `M ${cx} ${cy} `;
    const turns = 2.5, steps = 24;
    for (let i = 1; i <= steps; i++){
      const t = i / steps;
      const angle = t * Math.PI * 2 * turns;
      const r = t * maxR;
      d += `L ${cx + Math.cos(angle) * r} ${cy + Math.sin(angle) * r} `;
    }
    return d;
  }

  /* ========================================================
     5. キャラクター紹介文
     ======================================================== */

  const PATTERN_TEXT = { dots:'水玉模様', swirl:'渦巻き模様', lines:'細かい線の模様', stripe:'縞模様', ecg:'心電図のような模様', circles:'まるい模様' };
  const HORN_TEXT = { small:'小さな角', curved:'カーブした角', twin:'2本の角' };
  const WING_TEXT = { small:'小さな羽', large:'大きな羽' };
  const EAR_TEXT = { round:'丸い耳', pointy:'とがった耳', long:'長い耳' };

  function composeBio(traits, stage, metrics){
    const s = [];
    const c = traits.contrib;

    s.push(`鼓動が"${stage.label}"だった瞬間に生まれた個体。`);

    s.push(c.hrvF > 0.6
      ? `心拍変動(HRV)の値が高く、${traits.eyeCount}つの瞳や体表の細かな${PATTERN_TEXT[traits.pattern]}にその揺らぎが表れている。`
      : `心拍変動(HRV)は落ち着いた値で、模様は${PATTERN_TEXT[traits.pattern]}とシンプルにまとまっている。`);

    s.push(c.stressF > 0.5
      ? `ストレス指数が高めで、${traits.horn !== 'none' ? HORN_TEXT[traits.horn] : 'とがった輪郭'}や表情の鋭さにその緊張が影響しているようだ。`
      : 'ストレス指数は低めで、輪郭にも丸みがありやさしい印象。');

    s.push(c.ampF > 0.55
      ? 'パルス振幅が大きく、体つきもどっしりと存在感がある。'
      : 'パルス振幅は控えめで、体もほっそりとした印象。');

    if (traits.wing !== 'none'){
      s.push(`回復指数の高さが${WING_TEXT[traits.wing]}となって表れ、切り替えの早さを感じさせる。`);
    } else if (traits.ear !== 'none'){
      s.push(`回復指数のバランスが${EAR_TEXT[traits.ear]}のかたちに表れている。`);
    } else {
      s.push('回復指数は標準的で、飾り気のないシンプルな姿にまとまった。');
    }

    s.push(c.perfF > 0.5
      ? '血流指数が高く、体の色みも鮮やかに発色している。'
      : '血流指数は落ち着いていて、色みも柔らかい。');

    return s.join('');
  }

  /* ========================================================
     6. レーダーチャート
     ======================================================== */

  const RADAR_AXES = [
    { key:'bpm',             label:'BPM',     unit:'',   min:40,  max:160 },
    { key:'hrv',              label:'HRV',     unit:'ms', min:0,   max:150 },
    { key:'stressIndex',      label:'ストレス', unit:'',   min:0,   max:400 },
    { key:'pulseAmplitude',   label:'振幅',    unit:'%',  min:0,   max:100 },
    { key:'recoveryIndex',    label:'回復',    unit:'%',  min:0,   max:100 },
    { key:'perfusionIndex',   label:'血流',    unit:'%',  min:0,   max:10  },
  ];
  const RADAR_AVERAGE = { bpm:72, hrv:50, stressIndex:150, pulseAmplitude:50, recoveryIndex:70, perfusionIndex:3.0 };

  function radarNorm(axis, value){ return clamp((value - axis.min) / (axis.max - axis.min), 0, 1); }

  function buildRadarChart(metrics){
    const size = 300, cx = size / 2, cy = size / 2 - 4, R = 92;
    const n = RADAR_AXES.length;
    const angleFor = i => -Math.PI / 2 + i * (Math.PI * 2 / n);

    const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size + 30}`, xmlns: 'http://www.w3.org/2000/svg' });

    [0.25, 0.5, 0.75, 1].forEach(f => {
      let d = '';
      for (let i = 0; i < n; i++){
        const a = angleFor(i);
        const x = cx + Math.cos(a) * R * f, y = cy + Math.sin(a) * R * f;
        d += (i === 0 ? 'M' : 'L') + x + ',' + y + ' ';
      }
      d += 'Z';
      svg.appendChild(svgEl('path', { d, fill: 'none', stroke: 'rgba(74,59,50,0.14)', 'stroke-width': 1 }));
    });

    RADAR_AXES.forEach((axis, i) => {
      const a = angleFor(i);
      const x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
      svg.appendChild(svgEl('line', { x1: cx, y1: cy, x2: x, y2: y, stroke: 'rgba(74,59,50,0.18)', 'stroke-width': 1 }));

      const lx = cx + Math.cos(a) * (R + 28), ly = cy + Math.sin(a) * (R + 28);
      const labelEl = svgEl('text', { x: lx, y: ly, 'text-anchor': 'middle', class: 'radar-axis-label' });
      labelEl.textContent = axis.label;
      svg.appendChild(labelEl);

      const val = metrics[axis.key];
      const valueEl = svgEl('text', { x: lx, y: ly + 13, 'text-anchor': 'middle', class: 'radar-axis-value' });
      valueEl.textContent = `${val}${axis.unit}`;
      svg.appendChild(valueEl);
    });

    const avgPts = RADAR_AXES.map((axis, i) => {
      const a = angleFor(i), f = radarNorm(axis, RADAR_AVERAGE[axis.key]);
      return [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f];
    });
    svg.appendChild(svgEl('polygon', {
      points: avgPts.map(p => p.join(',')).join(' '),
      fill: 'none', stroke: 'rgba(74,59,50,0.45)', 'stroke-width': 1.5, 'stroke-dasharray': '4 3',
    }));

    const userPts = RADAR_AXES.map((axis, i) => {
      const a = angleFor(i), f = radarNorm(axis, metrics[axis.key]);
      return [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f];
    });
    svg.appendChild(svgEl('polygon', {
      points: userPts.map(p => p.join(',')).join(' '),
      fill: '#ff6fa0', opacity: '0.35', stroke: '#ff6fa0', 'stroke-width': 2.5, 'stroke-linejoin': 'round',
    }));
    userPts.forEach(p => {
      svg.appendChild(svgEl('circle', { cx: p[0], cy: p[1], r: 3.4, fill: '#ff6fa0' }));
    });

    const legend = svgEl('g', { transform: `translate(${cx - 76}, ${size + 6})` });
    legend.appendChild(svgEl('rect', { x: 0, y: 0, width: 12, height: 12, rx: 3, fill: '#ff6fa0', opacity: '0.55' }));
    const t1 = svgEl('text', { x: 18, y: 10, class: 'radar-legend-text' }); t1.textContent = 'あなた';
    legend.appendChild(t1);
    legend.appendChild(svgEl('line', { x1: 74, y1: 6, x2: 92, y2: 6, stroke: 'rgba(74,59,50,0.5)', 'stroke-width': 2, 'stroke-dasharray': '4 3' }));
    const t2 = svgEl('text', { x: 98, y: 10, class: 'radar-legend-text' }); t2.textContent = '平均';
    legend.appendChild(t2);
    svg.appendChild(legend);

    return svg;
  }

  /* ========================================================
     7. 結果表示・保存・図鑑
     ======================================================== */

  const charVisual = document.getElementById('char-visual');
  const charNameEl = document.getElementById('char-name');
  const charStateEl = document.getElementById('char-state');
  const charBioEl = document.getElementById('char-bio');
  const metricsChartEl = document.getElementById('metrics-chart');
  const btnSave = document.getElementById('btn-save');
  const saveFeedback = document.getElementById('save-feedback');
  const btnViewZukan = document.getElementById('btn-view-zukan');

  let currentResult = null;

  function nextRecordNumber(){
    const records = loadRecords();
    return records.length + 1;
  }

  function showResult(metrics, traits){
    const stage = getStage(metrics.bpm);
    const stateMessage = pick(stage.messages);
    const bio = composeBio(traits, stage, metrics);
    const no = nextRecordNumber();
    const name = `しんぱくん No.${String(no).padStart(3, '0')}`;

    const svg = buildCharacterSVG(traits);
    const savedMarkup = svg.outerHTML;

    charVisual.innerHTML = '';
    svg.classList.add('char-reveal');
    svg.style.opacity = '0';
    svg.style.transform = 'scale(0.85)';
    svg.style.transition = 'opacity 1s ease, transform 1s ease';
    charVisual.appendChild(svg);
    requestAnimationFrame(() => {
      svg.style.opacity = '1';
      svg.style.transform = 'scale(1)';
    });

    // キャラクターが生成されて表示される瞬間に、生成音を鳴らす
    playOneShot('audio/deta.mp3', 0.65);

    charNameEl.textContent = name;
    charStateEl.textContent = stateMessage;
    charBioEl.textContent = bio;

    metricsChartEl.innerHTML = '';
    metricsChartEl.appendChild(buildRadarChart(metrics));

    saveFeedback.textContent = '';
    saveFeedback.classList.remove('show');
    btnSave.disabled = false;
    btnSave.textContent = '図鑑に保存して印刷する';
    // 新しく計測した直後は、まだ保存されていないので「図鑑を見る」は隠しておく
    if (btnViewZukan) btnViewZukan.classList.remove('show');

    currentResult = {
      no, name, stateMessage, bio, metrics, traits,
      dateISO: new Date().toISOString(),
      svgMarkup: savedMarkup,
    };
  }

  // 「図鑑に保存して印刷する」ボタン：
  // 1) 現在のキャラクターを図鑑に保存する
  // 2) 「図鑑を見る」ボタンを表示する（従来通り）
  // 3) そのまま印刷用のカード（A4に4枚・トンボ付き）を作って印刷ダイアログを開く
  btnSave.addEventListener('click', () => {
    if (!currentResult) return;

    // 1) 図鑑に保存
    const records = loadRecords();
    records.push(currentResult);
    saveRecords(records);

    saveFeedback.textContent = '図鑑に保存しました！印刷の準備をしています…';
    saveFeedback.classList.add('show');
    btnSave.disabled = true;
    btnSave.textContent = '保存済み';

    // 2) 保存が完了したので「図鑑を見る」ボタンを表示する
    if (btnViewZukan) btnViewZukan.classList.add('show');

    // 3) 印刷フロー（モーダルの印刷処理と同じ仕組みを使い回す）
    if (printLoadingOverlay) printLoadingOverlay.classList.add('show');

    setTimeout(() => {
      if (printArea) printArea.innerHTML = buildPrintPageHTML(currentResult);
      if (printLoadingOverlay) printLoadingOverlay.classList.remove('show');

      window.print();

      saveFeedback.textContent = '図鑑に保存しました！持ち帰って切って使ってね！生成したしんぱくんで名刺交換しよう！';
    }, 1200);
  });

  if (btnViewZukan){
    btnViewZukan.addEventListener('click', () => {
      stopCamera();
      renderZukan();
      showScreen('zukan');
    });
  }

  /* --- LocalStorage --- */
  const STORAGE_KEY = 'shinpakun_records';

  function loadRecords(){
    try{
      const raw = localStorage.getItem(STORAGE_KEY);
      const records = raw ? JSON.parse(raw) : [];
      return records.map(rec => ({ bio: '', ...rec }));
    }catch(e){ return []; }
  }
  function saveRecords(records){
    try{ localStorage.setItem(STORAGE_KEY, JSON.stringify(records)); }
    catch(e){ /* 保存容量オーバー等は無視 */ }
  }

  /* --- 図鑑画面 --- */
  const zukanGrid = document.getElementById('zukan-grid');
  const zukanEmpty = document.getElementById('zukan-empty');
  const btnResetZukan = document.getElementById('btn-reset-zukan');

  function rewriteSvgIds(markup){
    const match = markup.match(/id="grad-([a-z0-9]+)"/);
    if (!match) return markup;
    const oldUid = match[1];
    const newUid = Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
    return markup.split(oldUid).join(newUid);
  }

  function renderZukan(){
    const records = loadRecords().slice().reverse();
    zukanGrid.innerHTML = '';
    zukanEmpty.style.display = records.length ? 'none' : 'block';
    if (btnResetZukan) btnResetZukan.disabled = records.length === 0;

    records.forEach(rec => {
      const card = document.createElement('div');
      card.className = 'zukan-card';
      const dateStr = formatDate(rec.dateISO);
      card.innerHTML = `
        <div class="thumb">${rewriteSvgIds(rec.svgMarkup)}</div>
        <div class="no">No.${String(rec.no).padStart(3, '0')}</div>
        <div class="date">${dateStr}</div>
        <div class="bpm">${rec.metrics.bpm} bpm</div>
      `;
      // 図鑑カードのタップ音は document 側の共通クリックリスナー（.zukan-card 対象）で鳴る
      card.addEventListener('click', () => openModal(rec));
      zukanGrid.appendChild(card);
    });
  }

  if (btnResetZukan){
    btnResetZukan.addEventListener('click', () => {
      const records = loadRecords();
      if (!records.length) return;
      const ok = window.confirm('図鑑に保存されたキャラクターをすべて削除します。この操作は元に戻せません。よろしいですか？');
      if (!ok) return;
      try{ localStorage.removeItem(STORAGE_KEY); }catch(e){ /* 無視 */ }
      renderZukan();
    });
  }

  function formatDate(iso){
    const d = new Date(iso);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /* --- モーダル --- */
  const modal = document.getElementById('zukan-modal');
  const modalVisual = document.getElementById('modal-visual');
  const modalName = document.getElementById('modal-name');
  const modalDate = document.getElementById('modal-date');
  const modalState = document.getElementById('modal-state');
  const modalBio = document.getElementById('modal-bio');
  const modalMetricsChart = document.getElementById('modal-metrics-chart');
  const btnPrint = document.getElementById('btn-print');
  const printArea = document.getElementById('print-area');
  const printFeedback = document.getElementById('print-feedback');
  const printLoadingOverlay = document.getElementById('print-loading-overlay');

  let currentModalRecord = null;

  function openModal(rec){
    currentModalRecord = rec;
    modalVisual.innerHTML = rewriteSvgIds(rec.svgMarkup);
    modalName.textContent = rec.name;
    modalDate.textContent = formatDate(rec.dateISO);
    modalState.textContent = rec.stateMessage;
    modalBio.textContent = rec.bio || 'この個体についての記録は、まだあまり残っていないようだ。';
    modalMetricsChart.innerHTML = '';
    modalMetricsChart.appendChild(buildRadarChart(rec.metrics));
    // モーダルを開き直したときは、前回の印刷案内メッセージを一旦消しておく
    if (printFeedback){
      printFeedback.textContent = '';
      printFeedback.classList.remove('show');
    }
    modal.classList.add('show');
  }
  function closeModal(){ modal.classList.remove('show'); }

  document.getElementById('modal-close').addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  /* --- 印刷：トンボ（トリムマーク）のマークアップを1枚分作る --- */
  function buildTrimMarksHTML(){
    return `
      <span class="trim-marks">
        <span class="mark h tl"></span><span class="mark v tl"></span>
        <span class="mark h tr"></span><span class="mark v tr"></span>
        <span class="mark h bl"></span><span class="mark v bl"></span>
        <span class="mark h br"></span><span class="mark v br"></span>
      </span>`;
  }

  /* --- 印刷：名刺1枚分（トンボ付き）のマークアップを作る ---
     rewriteSvgIds() を呼ぶたびに新しいグラデーションIDが振られるため、
     同じキャラクターを複数回呼び出しても、印刷ページ内でIDが重複しない。 */
  function buildPrintCardHTML(rec){
    return `
      <div class="print-card-wrap">
        ${buildTrimMarksHTML()}
        <div class="print-card">
          <div class="print-card-visual">${rewriteSvgIds(rec.svgMarkup)}</div>
          <div class="print-card-text">
            <p class="print-card-eyebrow">HEARTBEAT CREATURE CARD</p>
            <p class="print-card-name">${rec.name}</p>
            <p class="print-card-date">${formatDate(rec.dateISO)}</p>
          </div>
        </div>
      </div>
    `;
  }

  /* --- 印刷：A4用紙1枚分（同じ名刺を2×2で4枚、トンボ付き）のマークアップを作る --- */
  function buildPrintPageHTML(rec){
    const cards = Array.from({ length: 4 }).map(() => buildPrintCardHTML(rec)).join('');
    return `
      <div class="print-page">
        <div class="print-grid">${cards}</div>
      </div>
    `;
  }

  if (btnPrint){
    btnPrint.addEventListener('click', () => {
      if (!currentModalRecord || !printArea) return;
      // 印刷ダイアログを開く前に必ずボタン音を鳴らしておく
      playButtonSound();

      if (printFeedback){
        printFeedback.textContent = '';
        printFeedback.classList.remove('show');
      }

      // 「印刷しています…」のアニメーションを見せてから、少し間を置いて印刷を開始する
      if (printLoadingOverlay) printLoadingOverlay.classList.add('show');

      setTimeout(() => {
        printArea.innerHTML = buildPrintPageHTML(currentModalRecord);

        if (printLoadingOverlay) printLoadingOverlay.classList.remove('show');

        // window.print() はブラウザによっては呼び出し中スクリプトの実行が止まるため、
        // 印刷案内メッセージは印刷ダイアログが閉じた後に表示する
        window.print();

        if (printFeedback){
          printFeedback.textContent = '持ち帰って切って使用してね！生成したしんぱくんで名刺交換しよう！';
          printFeedback.classList.add('show');
        }
      }, 1200);
    });
  }

  // ホームに戻るボタン（結果画面・図鑑画面の両方）
  const btnHomeResult = document.getElementById('btn-home-result');
  if (btnHomeResult){
    btnHomeResult.addEventListener('click', () => {
      stopCamera();
      showScreen('top');
    });
  }
  const btnHomeZukan = document.getElementById('btn-home-zukan');
  if (btnHomeZukan){
    btnHomeZukan.addEventListener('click', () => {
      stopCamera();
      showScreen('top');
    });
  }

  /* ========================================================
     8. ガイドキャラクター（左右2箇所に同じ個体を表示して案内する）
     ======================================================== */

  const TOP_GREETINGS = ['こんにちは！', 'はじめまして！', 'しんぱくんだよ！', 'きょうの調子はどう？', 'わたしに会いにきてくれたの？', 'ドキドキ、はじめよう！', 'あそびにきてくれてありがとう！'];
  const GUIDE_IDLE = ['カメラのレンズに指をそっと乗せてね', '指を置くと、じぶんで計測がはじまるよ', 'じゅんびはいい？'];
  const GUIDE_COUNTING = ['そのまま動かさないでね', 'もうすこし、がんばって！', 'いいかんじ！このまま10秒'];
  const GUIDE_LOST = ['あ、指がずれちゃった！', 'だいじょうぶ、もう一度やってみよう', 'もう一度、指の腹でしっかり覆ってね'];
  const GUIDE_ANALYZING = ['きみの"しんぱく"を読みとっているよ', 'もうすぐキャラクターができるよ', 'ワクワク…！'];

  function sampleGuideMetrics(){
    return {
      bpm: Math.round(rand(58, 98)),
      hrv: Math.round(rand(25, 85)),
      stressIndex: Math.round(rand(70, 220)),
      pulseAmplitude: Math.round(rand(25, 75)),
      recoveryIndex: Math.round(rand(45, 90)),
      perfusionIndex: Math.round(rand(1, 6) * 10) / 10,
      estimated: true,
    };
  }
  const guideTraits = generateTraits(sampleGuideMetrics());

  function setBubbleText(el, text){ if (el) el.textContent = text; }

  function refreshPeekCharacter(){
    const c = document.getElementById('peek-char');
    if (c){ c.innerHTML = ''; c.appendChild(buildCharacterSVG(guideTraits)); }
    setBubbleText(document.getElementById('peek-bubble'), pick(TOP_GREETINGS));
  }

  // 計測画面のガイドキャラクター（左右2体）を、それぞれ新しく描画し直す
  function refreshGuideCharacter(pool){
    ['guide-char-left', 'guide-char-right'].forEach(id => {
      const c = document.getElementById(id);
      if (c){ c.innerHTML = ''; c.appendChild(buildCharacterSVG(guideTraits)); }
    });
    setGuideBubbleText(pick(pool));
  }

  // 吹き出しのテキストだけを左右同時に更新する（キャラクターの再描画はしない）
  function setGuideBubbleText(text){
    setBubbleText(document.getElementById('guide-bubble-left'), text);
    setBubbleText(document.getElementById('guide-bubble-right'), text);
  }

  /* --- 初期表示 --- */
  refreshPeekCharacter();
  showScreen('top');
  tryStartBgm();

})();