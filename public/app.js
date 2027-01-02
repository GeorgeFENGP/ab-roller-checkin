const CIRCUMFERENCE = 2 * Math.PI * 52;
const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

let currentDate = localDate();
let data = null;
let view = 'home';
let timerId = null;
let toastId = null;
let wasResting = false;
let audioCtx = null;
let beepTimers = [];
let activeRestKey = null;
let playedBeeps = new Set();
let readyPlayed = false;
let calYear = Number(currentDate.slice(0, 4));
let calMonth = Number(currentDate.slice(5, 7)) - 1;
let selectedDate = currentDate;

function localDate(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return {
    short: `${m}月${d}日`,
    full: `${y}年${m}月${d}日 ${WEEKDAYS[dt.getDay()]}`,
    week: WEEKDAYS[dt.getDay()]
  };
}

function $(id) { return document.getElementById(id); }

function showToast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastId);
  toastId = setTimeout(() => el.classList.remove('show'), 2400);
}

async function api(path, body) {
  const options = body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, date: currentDate })
  } : {};
  const res = await fetch(path, options);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || '请求失败');
    err.status = res.status;
    err.payload = json;
    throw err;
  }
  return json;
}

/* ---------- 声音与倒计时提示 ---------- */

function unlockAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  } catch (e) {
    // 浏览器不支持音频时静音
  }
}

function tone(freq, duration, volume) {
  unlockAudio();
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  } catch (e) {
    // 浏览器禁止自动播放时静音即可
  }
}

function playBeep() {
  tone(880, 0.08, 0.14);
}

function notifyReady() {
  if (navigator.vibrate) navigator.vibrate([180, 100, 180]);
  tone(660, 0.32, 0.12);
}

function clearRestAudio() {
  beepTimers.forEach((id) => clearTimeout(id));
  beepTimers = [];
  activeRestKey = null;
  playedBeeps = new Set();
  readyPlayed = false;
}

// 以服务端 restEndsAt 为基准，按绝对时刻调度 5、4、3、2、1 秒的「滴」声，
// 每个整秒只触发一次；倒计时结束时播放一次开始下一轮提示。
function scheduleRestAudio(restEndsAt) {
  if (!restEndsAt) return;
  if (activeRestKey === restEndsAt) return;
  clearRestAudio();
  activeRestKey = restEndsAt;
  const end = Number(restEndsAt);
  if (!Number.isFinite(end)) return;

  for (let n = 5; n >= 1; n -= 1) {
    const target = end - n * 1000;
    const delay = target - Date.now();
    if (delay < -300) continue;
    const key = `${end}:${n}`;
    const fire = () => {
      if (activeRestKey !== end || playedBeeps.has(key)) return;
      if (Date.now() > end - 150) return;
      playedBeeps.add(key);
      playBeep();
    };
    beepTimers.push(setTimeout(fire, Math.max(0, delay)));
  }

  beepTimers.push(setTimeout(() => {
    if (activeRestKey !== end || readyPlayed) return;
    readyPlayed = true;
    notifyReady();
  }, Math.max(0, end - Date.now())));
}

document.addEventListener('pointerdown', unlockAudio, { passive: true });

/* ---------- 状态与渲染 ---------- */

function sessionInfo() {
  const active = data.active;
  const record = data.record;
  const settings = data.settings;
  if (active) {
    return {
      active,
      done: active.completedRounds,
      total: active.rounds,
      reps: active.reps,
      restSeconds: active.restSeconds,
      restEndsAt: active.restEndsAt,
      isDone: false
    };
  }
  if (record) {
    return {
      active: null,
      done: record.completedRounds,
      total: record.rounds,
      reps: record.reps,
      restSeconds: record.restSeconds,
      restEndsAt: null,
      isDone: record.completed
    };
  }
  return {
    active: null,
    done: 0,
    total: settings.rounds,
    reps: settings.reps,
    restSeconds: settings.restSeconds,
    restEndsAt: null,
    isDone: false
  };
}

function restRemaining(info) {
  if (!info.restEndsAt) return 0;
  return Math.max(0, Math.ceil((info.restEndsAt - Date.now()) / 1000));
}

function setRing(el, ratio) {
  el.style.strokeDashoffset = String(CIRCUMFERENCE * (1 - Math.min(1, Math.max(0, ratio))));
}

function recordMap() {
  const map = {};
  (data.records || []).forEach((r) => {
    if (r && r.date) map[r.date] = r;
  });
  return map;
}

function dayStatus(dateStr, map) {
  if (dateStr === currentDate && data.active) {
    return {
      cls: 'partial',
      mark: '·',
      label: `进行中 · 已完成 ${data.active.completedRounds}/${data.active.rounds} 轮`
    };
  }
  const r = map[dateStr];
  if (!r || !(Number(r.completedRounds) > 0)) {
    return { cls: 'empty', mark: '', label: '未打卡' };
  }
  const detail = `${r.completedRounds}/${r.rounds} 轮 · ${r.totalReps} 次往返`;
  if (r.completed) return { cls: 'done', mark: '✓', label: `${detail} · 已完成` };
  return { cls: 'partial', mark: '·', label: `${detail} · 未完成` };
}

function renderCalendar() {
  const map = recordMap();
  const monthKey = `${calYear}-${String(calMonth + 1).padStart(2, '0')}`;
  const prefix = `${monthKey}-`;
  let monthDays = 0;
  Object.keys(map).forEach((d) => {
    if (d.startsWith(prefix) && Number(map[d].completedRounds) > 0) monthDays += 1;
  });

  $('calMonthLabel').textContent = `${calYear}年${calMonth + 1}月`;
  $('calMonthCount').textContent = monthDays ? `打卡 ${monthDays} 天` : '';
  $('nextMonthBtn').disabled = calYear === Number(currentDate.slice(0, 4))
    && calMonth === Number(currentDate.slice(5, 7)) - 1;

  const firstOffset = (new Date(calYear, calMonth, 1).getDay() + 6) % 7;
  const days = new Date(calYear, calMonth + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < firstOffset; i += 1) {
    cells.push('<div class="cal-cell blank" aria-hidden="true"></div>');
  }
  for (let d = 1; d <= days; d += 1) {
    const ds = `${monthKey}-${String(d).padStart(2, '0')}`;
    const st = dayStatus(ds, map);
    const cls = ['cal-cell', `st-${st.cls}`];
    if (ds === currentDate) cls.push('is-today');
    if (ds === selectedDate) cls.push('is-selected');
    cells.push(`<button type="button" class="${cls.join(' ')}" data-date="${ds}" title="${st.label}"><span>${d}</span>${st.mark ? `<span class="cal-mark">${st.mark}</span>` : ''}</button>`);
  }
  $('calendarGrid').innerHTML = cells.join('');

  const sel = dayStatus(selectedDate, map);
  const label = selectedDate === currentDate ? '今天' : formatDate(selectedDate).short;
  $('calDetail').textContent = `${label} · ${sel.label}`;
}

function renderHome() {
  const info = sessionInfo();
  const fmt = formatDate(currentDate);
  $('todayChip').textContent = fmt.short;
  $('homeDateLabel').textContent = fmt.full;

  $('goalRounds').textContent = `${info.total} 轮`;
  $('goalReps').textContent = `${info.reps} 次`;
  $('goalRest').textContent = `${info.restSeconds} 秒`;
  $('goalTotal').textContent = `累计目标 ${info.total * info.reps} 次往返`;
  $('ringNum').textContent = `${info.done}/${info.total}`;
  setRing($('progressRing'), info.done / info.total);

  const pill = $('homeStatusPill');
  pill.className = 'status-pill';
  if (info.isDone) {
    pill.textContent = '已完成';
    pill.classList.add('done');
  } else if (info.active) {
    pill.textContent = '进行中';
    pill.classList.add('active');
  } else {
    pill.textContent = '未开始';
  }

  const remaining = restRemaining(info);
  const note = $('progressNote');
  const startBtn = $('startBtn');
  if (info.isDone) {
    note.textContent = `今日已完成 ${info.done} 轮，累计 ${info.done * info.reps} 次往返，做得好！`;
    startBtn.textContent = '今日打卡已完成';
    startBtn.disabled = true;
    startBtn.className = 'btn btn-lg btn-primary btn-success';
  } else if (info.active) {
    if (remaining > 0) {
      note.textContent = `第 ${info.done} 轮已完成，休息 ${remaining} 秒后开始第 ${info.done + 1} 轮`;
      startBtn.textContent = '查看休息倒计时';
    } else {
      note.textContent = `进行中：请完成第 ${info.done + 1} 轮（${info.reps} 次往返）`;
      startBtn.textContent = `继续打卡 · 第 ${info.done + 1} 轮`;
    }
    startBtn.disabled = false;
    startBtn.className = 'btn btn-lg btn-primary';
  } else {
    note.textContent = `今日尚未开始，共 ${info.total} 轮 × ${info.reps} 次往返`;
    startBtn.textContent = '开始今日打卡';
    startBtn.disabled = false;
    startBtn.className = 'btn btn-lg btn-primary';
  }

  $('statStreak').textContent = data.stats.streak;
  $('statDays').textContent = data.stats.totalDays;
  $('statReps').textContent = data.stats.totalReps;

  renderCalendar();
}

function renderTraining() {
  const info = sessionInfo();
  const remaining = restRemaining(info);
  const resting = remaining > 0;

  $('trainingSummary').textContent = `${info.total} 轮 × ${info.reps} 次往返 · 休息 ${info.restSeconds} 秒`;
  $('roundsProgressText').textContent = `${info.done} / ${info.total} 已完成`;

  const restPanel = $('restPanel');
  const readyBanner = $('readyBanner');
  const completeBtn = $('completeRoundBtn');

  if (resting) {
    restPanel.classList.remove('hidden');
    $('restSeconds').textContent = remaining;
    setRing($('restRing'), remaining / info.restSeconds);
    $('restTitle').textContent = `第 ${info.done} 轮已完成 · 轮间休息`;
    $('restDesc').textContent = `倒计时结束后开始第 ${info.done + 1} 轮（${info.reps} 次往返）`;
    completeBtn.disabled = true;
    completeBtn.textContent = `休息中 · ${remaining} 秒后开始第 ${info.done + 1} 轮`;
    completeBtn.className = 'btn btn-lg btn-primary';
    readyBanner.classList.add('hidden');
  } else {
    restPanel.classList.add('hidden');
    if (info.isDone) {
      readyBanner.textContent = `今日训练全部完成：${info.total} 轮共 ${info.done * info.reps} 次往返！`;
      readyBanner.classList.remove('hidden');
      completeBtn.disabled = true;
      completeBtn.textContent = '今日训练已完成';
      completeBtn.className = 'btn btn-lg btn-primary btn-success';
    } else {
      if (info.done > 0) {
        readyBanner.textContent = `休息结束，开始第 ${info.done + 1} 轮 · ${info.reps} 次往返`;
        readyBanner.classList.remove('hidden');
      } else {
        readyBanner.classList.add('hidden');
      }
      completeBtn.disabled = false;
      completeBtn.textContent = `完成第 ${info.done + 1} 轮（${info.reps} 次往返）`;
      completeBtn.className = 'btn btn-lg btn-primary';
    }
  }

  const rows = [];
  for (let i = 1; i <= info.total; i += 1) {
    let cls = '';
    if (i <= info.done) cls = 'done';
    else if (i === info.done + 1 && !info.isDone) cls = 'current';
    rows.push(`<div class="round-item ${cls}">
      <div class="round-name">第 ${i} 轮</div>
      <div class="round-reps">${info.reps} 次</div>
    </div>`);
  }
  const list = $('roundsList');
  list.classList.toggle('dense', info.total > 10);
  list.innerHTML = rows.join('');
}

function renderSettingsInputs() {
  $('inputRounds').value = data.settings.rounds;
  $('inputReps').value = data.settings.reps;
  $('inputRest').value = data.settings.restSeconds;
}

function render() {
  if (!data) return;
  scheduleRestAudio(sessionInfo().restEndsAt);
  renderHome();
  renderTraining();
}

function startTimer() {
  clearInterval(timerId);
  timerId = setInterval(() => {
    const info = sessionInfo();
    const remaining = restRemaining(info);
    scheduleRestAudio(info.restEndsAt);
    if (!info.active) return;

    if (remaining > 0) {
      $('restSeconds').textContent = remaining;
      setRing($('restRing'), remaining / info.restSeconds);
      if (view === 'home') {
        $('progressNote').textContent = `第 ${info.done} 轮已完成，休息 ${remaining} 秒后开始第 ${info.done + 1} 轮`;
        $('startBtn').textContent = '查看休息倒计时';
      } else if (view === 'training') {
        $('completeRoundBtn').textContent = `休息中 · ${remaining} 秒后开始第 ${info.done + 1} 轮`;
      }
      wasResting = true;
    } else if (wasResting) {
      wasResting = false;
      render();
    }
  }, 200);
}

function setView(next) {
  view = next;
  ['home', 'training', 'settings'].forEach((v) => {
    $(`view-${v}`).classList.toggle('hidden', v !== next);
  });
  $('tabHome').classList.toggle('active', next !== 'settings');
  $('tabSettings').classList.toggle('active', next === 'settings');
  if (next === 'settings' && data) renderSettingsInputs();
  if (next === 'training' && data) renderTraining();
  window.scrollTo(0, 0);
}

async function refresh() {
  data = await api(`/api/state?date=${currentDate}`);
  render();
  if (view === 'settings') renderSettingsInputs();
}

$('startBtn').addEventListener('click', async () => {
  const info = sessionInfo();
  if (info.isDone) return;
  try {
    if (!info.active) {
      data = await api('/api/start', {});
      render();
    }
    setView('training');
  } catch (err) {
    showToast(err.message);
    await refresh();
  }
});

$('backHomeBtn').addEventListener('click', () => setView('home'));

$('completeRoundBtn').addEventListener('click', async () => {
  const btn = $('completeRoundBtn');
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    data = await api('/api/round', {});
    render();
    const info = sessionInfo();
    if (info.isDone) showToast('今日训练全部完成！');
    else if (restRemaining(info) > 0) showToast(`第 ${info.done} 轮已记录，开始休息`);
  } catch (err) {
    showToast(err.message);
    await refresh();
  }
});

$('resetTodayBtn').addEventListener('click', async () => {
  if (!window.confirm('确定清空今日打卡记录并重新开始吗？')) return;
  try {
    clearRestAudio();
    wasResting = false;
    data = await api('/api/reset', {});
    render();
    setView('home');
    showToast('今日打卡已重置');
  } catch (err) {
    showToast(err.message);
  }
});

$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rounds = Number($('inputRounds').value);
  const reps = Number($('inputReps').value);
  const restSeconds = Number($('inputRest').value);
  if (!rounds || !reps || !restSeconds) return showToast('请填写有效的数字');
  try {
    data = await api('/api/settings', { rounds, reps, restSeconds });
    renderSettingsInputs();
    render();
    showToast('训练设置已保存');
  } catch (err) {
    showToast(err.message);
  }
});

document.querySelectorAll('.step-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = $(btn.dataset.target);
    const min = Number(input.min);
    const max = Number(input.max);
    const next = Math.min(max, Math.max(min, (Number(input.value) || min) + Number(btn.dataset.delta)));
    input.value = next;
  });
});

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => setView(tab.dataset.view));
});

$('prevMonthBtn').addEventListener('click', () => {
  calMonth -= 1;
  if (calMonth < 0) { calMonth = 11; calYear -= 1; }
  renderCalendar();
});

$('nextMonthBtn').addEventListener('click', () => {
  calMonth += 1;
  if (calMonth > 11) { calMonth = 0; calYear += 1; }
  renderCalendar();
});

$('calendarGrid').addEventListener('click', (e) => {
  const cell = e.target.closest('.cal-cell[data-date]');
  if (!cell) return;
  selectedDate = cell.dataset.date;
  renderCalendar();
});

setInterval(() => {
  const now = localDate();
  if (now !== currentDate) {
    currentDate = now;
    selectedDate = now;
    calYear = Number(now.slice(0, 4));
    calMonth = Number(now.slice(5, 7)) - 1;
    refresh().catch(() => {});
  }
}, 15000);

refresh()
  .then(() => {
    startTimer();
    setView('home');
  })
  .catch(() => showToast('加载失败，请确认服务已启动'));
