const CIRCUMFERENCE = 2 * Math.PI * 52;
const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

let currentDate = localDate();
let data = null;
let view = 'home';
let timerId = null;
let toastId = null;
let wasResting = false;
let audioCtx = null;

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

function notifyReady() {
  if (navigator.vibrate) navigator.vibrate([180, 100, 180]);
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, audioCtx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.36);
  } catch (e) {
    // 浏览器禁止自动播放时静音即可
  }
}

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

  const past = data.records.filter((r) => r.date < currentDate);
  $('historyCount').textContent = past.length ? `共 ${past.length} 天` : '';
  const list = $('historyList');
  if (!past.length) {
    list.innerHTML = '<div class="empty-state">还没有往日打卡记录，完成今天的训练后这里会显示记录。</div>';
    return;
  }
  list.innerHTML = past.slice(0, 30).map((r) => {
    const f = formatDate(r.date);
    const done = r.completed;
    return `<div class="history-item">
      <div>
        <div class="history-date">${f.short}</div>
        <div class="history-week">${f.week}</div>
      </div>
      <div class="history-right">
        <div class="history-detail">${r.completedRounds}/${r.rounds} 轮 · ${r.totalReps} 次往返</div>
        <span class="badge ${done ? 'done' : 'partial'}">${done ? '已完成' : '未完成'}</span>
      </div>
    </div>`;
  }).join('');
}

function renderTraining() {
  const info = sessionInfo();
  const remaining = restRemaining(info);
  const resting = remaining > 0;
  wasResting = resting;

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
    let stateText = '待开始';
    if (i <= info.done) {
      cls = 'done';
      stateText = '已完成 ✓';
    } else if (i === info.done + 1 && !info.isDone) {
      cls = 'current';
      stateText = resting ? '休息后开始' : '本轮进行中';
    }
    rows.push(`<div class="round-item ${cls}">
      <div>
        <div class="round-name">第 ${i} 轮</div>
        <div class="round-reps">${info.reps} 次往返</div>
      </div>
      <div class="round-state">${stateText}</div>
    </div>`);
  }
  $('roundsList').innerHTML = rows.join('');
}

function renderSettingsInputs() {
  $('inputRounds').value = data.settings.rounds;
  $('inputReps').value = data.settings.reps;
  $('inputRest').value = data.settings.restSeconds;
}

function render() {
  if (!data) return;
  renderHome();
  renderTraining();
}

function startTimer() {
  clearInterval(timerId);
  timerId = setInterval(() => {
    const info = sessionInfo();
    const remaining = restRemaining(info);
    if (!info.active) return;

    if (remaining > 0) {
      if (view === 'training' || view === 'home') {
        $('restSeconds').textContent = remaining;
        setRing($('restRing'), remaining / info.restSeconds);
        if (view === 'home') {
          $('progressNote').textContent = `第 ${info.done} 轮已完成，休息 ${remaining} 秒后开始第 ${info.done + 1} 轮`;
          $('startBtn').textContent = '查看休息倒计时';
        } else {
          $('completeRoundBtn').textContent = `休息中 · ${remaining} 秒后开始第 ${info.done + 1} 轮`;
        }
      }
      wasResting = true;
    } else if (wasResting) {
      wasResting = false;
      notifyReady();
      render();
    }
  }, 250);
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

setInterval(() => {
  const now = localDate();
  if (now !== currentDate) {
    currentDate = now;
    refresh().catch(() => {});
  }
}, 15000);

refresh()
  .then(() => {
    startTimer();
    setView('home');
  })
  .catch(() => showToast('加载失败，请确认服务已启动'));
