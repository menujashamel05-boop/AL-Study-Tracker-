/**
 * AL 2027 Command Planner — Hybrid Dark Study Tracker
 * Features:
 * - 1 Page per Month (Dec 2026 -> Aug 2027) + All-Months Overview Page
 * - 24-Hour Daily Table (04:00 - 05:00 through 03:00 - 04:00)
 * - Worked Hours + What I Did | Wasted Hours + What I Did + Subject Tags
 * - End-of-Day Totals, Monthly Day-by-Day Graph, All-Months Progress & Cumulative Graph
 * - Daily & Next-Day Task Checklist with Tick Completion + End-of-Day Reset / Carry-Over
 * - Live Countdown to August 3, 2027 AL Exam
 * - Instant LocalStorage + Background Google Sheets Sync (CORS-safe Apps Script bridge)
 */

const STORAGE_KEY = 'al_tracker_2027_v1';

const MONTHS_CONFIG = [
  { key: '2026-12', label: 'Dec 2026', short: 'Dec', year: 2026, month: 12, days: 31 },
  { key: '2027-01', label: 'Jan 2027', short: 'Jan', year: 2027, month: 1, days: 31 },
  { key: '2027-02', label: 'Feb 2027', short: 'Feb', year: 2027, month: 2, days: 28 },
  { key: '2027-03', label: 'Mar 2027', short: 'Mar', year: 2027, month: 3, days: 31 },
  { key: '2027-04', label: 'Apr 2027', short: 'Apr', year: 2027, month: 4, days: 30 },
  { key: '2027-05', label: 'May 2027', short: 'May', year: 2027, month: 5, days: 31 },
  { key: '2027-06', label: 'Jun 2027', short: 'Jun', year: 2027, month: 6, days: 30 },
  { key: '2027-07', label: 'Jul 2027', short: 'Jul', year: 2027, month: 7, days: 31 },
  { key: '2027-08', label: 'Aug 2027', short: 'Aug ★', year: 2027, month: 8, days: 31 }
];

// Generate 24-hour labels starting at 04:00 - 05:00 -> 03:00 - 04:00
const TIME_SLOTS = Array.from({ length: 24 }, (_, idx) => {
  const startH = (idx + 4) % 24;
  const endH = (idx + 5) % 24;
  const pad = (n) => String(n).padStart(2, '0');
  const isDefaultSleep = startH >= 23 || startH < 4;
  return {
    index: idx,
    label: `${pad(startH)}:00 - ${pad(endH)}:00`,
    isDefaultSleep
  };
});

const DEFAULT_SUBJECTS = [
  { id: 'Bio', name: 'Biology', color: '#10b981' },
  { id: 'Phy', name: 'Physics', color: '#6366f1' },
  { id: 'Chem', name: 'Chemistry', color: '#f59e0b' },
  { id: 'Papers', name: 'Past Papers / MCQs', color: '#38bdf8' },
  { id: 'Routine', name: 'Routine / Break', color: '#64748b' },
  { id: 'Sleep', name: 'Sleep', color: '#475569' }
];

function getInitialDateStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const key = `${y}-${m}`;
  if (MONTHS_CONFIG.some(mc => mc.key === key)) {
    return `${y}-${m}-${d}`;
  }
  return '2026-12-22';
}

function createEmptyDaySlots() {
  return TIME_SLOTS.map(slot => ({
    worked: 0,
    didWork: slot.isDefaultSleep ? 'Sleeping' : '',
    wasted: 0,
    didWaste: '',
    tag: slot.isDefaultSleep ? 'Sleep' : 'Bio'
  }));
}

// Application State
let state = loadState();
let syncTimer = null;
let syncStatus = state.settings.sheetUrl ? 'idle' : 'local'; // 'local' | 'idle' | 'syncing' | 'synced' | 'error'
let syncMessage = state.settings.sheetUrl ? 'Ready to sync' : 'Saved locally (Connect Google Sheet anytime)';

function loadState() {
  const todayStr = getInitialDateStr();
  const defaultState = {
    activePage: todayStr.slice(0, 7), // 'all' or 'YYYY-MM'
    selectedDate: todayStr,
    hideSleepRows: false,
    taskTab: 'today', // 'today' | 'tomorrow'
    bulkTaskMode: false,
    lastTaskTag: 'Bio',
    subjectScope: 'day', // 'day' | 'month'
    settings: {
      examDate: '2027-08-03',
      examTitle: 'A-Level Final Exam',
      dailyGoalHours: 8,
      totalGoalHours: 1800,
      sheetUrl: '',
      sheetPasscode: '',
      subjects: JSON.parse(JSON.stringify(DEFAULT_SUBJECTS))
    },
    days: {}, // 'YYYY-MM-DD' -> Array(24) of { worked, didWork, wasted, didWaste, tag }
    tasksByDate: {} // 'YYYY-MM-DD' -> Array of { id, text, tag, done, createdAt }
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState;
    const parsed = JSON.parse(raw);
    const loadedSubjects = (parsed.settings && parsed.settings.subjects && parsed.settings.subjects.length)
      ? parsed.settings.subjects.map(s => {
          if (s.id === 'Sub1' && (s.name.includes('Maths') || s.name.includes('Subject 1'))) return { ...s, name: 'Biology' };
          if (s.id === 'Sub2' && s.name.includes('Subject 2')) return { ...s, name: 'Physics' };
          if (s.id === 'Sub3' && s.name.includes('Subject 3')) return { ...s, name: 'Chemistry' };
          return s;
        })
      : defaultState.settings.subjects;
    return {
      ...defaultState,
      ...parsed,
      settings: {
        ...defaultState.settings,
        ...(parsed.settings || {}),
        subjects: loadedSubjects
      },
      days: parsed.days || {},
      tasksByDate: parsed.tasksByDate || {}
    };
  } catch (e) {
    console.error('Failed to load state:', e);
    return defaultState;
  }
}

function saveLocalOnly() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.error('Local save error:', e);
  }
}

function saveAndScheduleSync(changedDate = null) {
  saveLocalOnly();
  if (!state.settings.sheetUrl) {
    syncStatus = 'local';
    syncMessage = 'Saved on device';
    updateSyncBadgeDOM();
    return;
  }
  syncStatus = 'syncing';
  syncMessage = 'Syncing to Sheet...';
  updateSyncBadgeDOM();

  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    pushToGoogleSheet(changedDate);
  }, 1400);
}

// Date Helpers
function parseDateParts(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return { y, m, d };
}

function formatDateReadable(dateStr) {
  const { y, m, d } = parseDateParts(dateStr);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function getAdjacentDate(dateStr, offsetDays) {
  const { y, m, d } = parseDateParts(dateStr);
  const dt = new Date(y, m - 1, d + offsetDays);
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, '0');
  const nd = String(dt.getDate()).padStart(2, '0');
  const candidate = `${ny}-${nm}-${nd}`;
  const key = `${ny}-${nm}`;
  if (MONTHS_CONFIG.some(mc => mc.key === key)) return candidate;
  return dateStr;
}

function getTomorrowDate(dateStr) {
  const next = getAdjacentDate(dateStr, 1);
  if (next !== dateStr) return next;
  // Fallback if at Aug 31, 2027
  return '2027-08-31';
}

function ensureDaySlots(dateStr) {
  if (!state.days[dateStr] || !Array.isArray(state.days[dateStr]) || state.days[dateStr].length !== 24) {
    state.days[dateStr] = createEmptyDaySlots();
  }
  return state.days[dateStr];
}

function getDayTotals(dateStr) {
  const slots = state.days[dateStr];
  if (!slots) return { worked: 0, wasted: 0, hasData: false };
  let worked = 0;
  let wasted = 0;
  let hasData = false;
  for (let i = 0; i < slots.length; i++) {
    const w = Number(slots[i].worked) || 0;
    const x = Number(slots[i].wasted) || 0;
    worked += w;
    wasted += x;
    if (w > 0 || x > 0 || (slots[i].didWork && slots[i].didWork !== 'Sleeping') || slots[i].didWaste) {
      hasData = true;
    }
  }
  return { worked, wasted, hasData };
}

function getMonthStats(monthKey) {
  const cfg = MONTHS_CONFIG.find(m => m.key === monthKey);
  if (!cfg) return { worked: 0, wasted: 0, loggedDays: 0, daily: [] };
  let worked = 0;
  let wasted = 0;
  let loggedDays = 0;
  const daily = [];

  for (let d = 1; d <= cfg.days; d++) {
    const dateStr = `${monthKey}-${String(d).padStart(2, '0')}`;
    const t = getDayTotals(dateStr);
    worked += t.worked;
    wasted += t.wasted;
    if (t.worked > 0 || t.wasted > 0) loggedDays++;
    daily.push({ day: d, dateStr, worked: t.worked, wasted: t.wasted });
  }
  return { worked, wasted, loggedDays, daily, cfg };
}

function getAllMonthsSummary() {
  let totalWorked = 0;
  let totalWasted = 0;
  let totalLoggedDays = 0;
  const series = MONTHS_CONFIG.map(mc => {
    const st = getMonthStats(mc.key);
    totalWorked += st.worked;
    totalWasted += st.wasted;
    totalLoggedDays += st.loggedDays;
    return {
      ...mc,
      worked: st.worked,
      wasted: st.wasted,
      loggedDays: st.loggedDays
    };
  });
  return { totalWorked, totalWasted, totalLoggedDays, series };
}

function getSubjectTotalsForDates(dateList) {
  const map = {};
  state.settings.subjects.forEach(s => { map[s.id] = 0; });
  dateList.forEach(dt => {
    const slots = state.days[dt];
    if (!slots) return;
    slots.forEach(r => {
      const w = Number(r.worked) || 0;
      if (w > 0) {
        const key = map[r.tag] !== undefined ? r.tag : state.settings.subjects[0].id;
        map[key] = (map[key] || 0) + w;
      }
    });
  });
  return state.settings.subjects
    .filter(s => s.id !== 'Sleep' && s.id !== 'Routine')
    .map(s => ({ ...s, hours: map[s.id] || 0 }));
}

function getExamCountdown() {
  const now = new Date();
  const [ey, em, ed] = (state.settings.examDate || '2027-08-03').split('-').map(Number);
  const exam = new Date(ey, em - 1, ed, 8, 0, 0);
  const start = new Date(2026, 11, 1, 0, 0, 0);
  const diffMs = exam - now;
  const daysLeft = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  const hoursLeft = Math.max(0, Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)));
  const totalWindow = Math.max(1, exam - start);
  const elapsed = Math.min(totalWindow, Math.max(0, now - start));
  const pctElapsed = Math.round((elapsed / totalWindow) * 100);
  return { daysLeft, hoursLeft, pctElapsed };
}

// Toast Notification
function showToast(msg, type = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  const colors = type === 'success'
    ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200'
    : type === 'error'
      ? 'bg-rose-950/95 border-rose-500/40 text-rose-200'
      : 'bg-slate-900/95 border-indigo-500/40 text-slate-200';
  el.className = `pointer-events-auto px-4 py-2.5 rounded-xl border shadow-xl text-xs font-medium transition-all ${colors}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 250);
  }, 2800);
}

// Google Sheets Sync (CORS-Safe Simple POST with text/plain)
async function pushToGoogleSheet(changedDate = null) {
  const url = (state.settings.sheetUrl || '').trim();
  if (!url) return;

  syncStatus = 'syncing';
  syncMessage = 'Syncing to Google Sheet...';
  updateSyncBadgeDOM();

  // Build compact payload (only days with activity + tasks + settings)
  const activeDays = {};
  Object.keys(state.days).forEach(dt => {
    const t = getDayTotals(dt);
    if (t.hasData) {
      activeDays[dt] = state.days[dt];
    }
  });

  const payload = {
    action: 'sync_push',
    passcode: state.settings.sheetPasscode || '',
    changedDate,
    updatedAt: new Date().toISOString(),
    data: {
      settings: {
        examDate: state.settings.examDate,
        examTitle: state.settings.examTitle,
        dailyGoalHours: state.settings.dailyGoalHours,
        totalGoalHours: state.settings.totalGoalHours,
        subjects: state.settings.subjects
      },
      days: activeDays,
      tasksByDate: state.tasksByDate
    }
  };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (json && json.ok) {
      syncStatus = 'synced';
      const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      syncMessage = `Synced to Sheet • ${nowTime}`;
    } else {
      throw new Error((json && json.error) || 'Sync rejected');
    }
  } catch (err) {
    console.error('Google Sheet Sync Error:', err);
    syncStatus = 'error';
    syncMessage = 'Sheet sync failed (Saved locally)';
  }
  updateSyncBadgeDOM();
}

async function pullFromGoogleSheet() {
  const url = (state.settings.sheetUrl || '').trim();
  if (!url) {
    openSettingsModal();
    return;
  }
  syncStatus = 'syncing';
  syncMessage = 'Loading from Google Sheet...';
  updateSyncBadgeDOM();

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'sync_pull',
        passcode: state.settings.sheetPasscode || ''
      })
    });
    const json = await res.json();
    if (!json || !json.ok) {
      throw new Error((json && json.error) || 'Pull failed');
    }
    if (json.data) {
      if (json.data.days) {
        state.days = { ...state.days, ...json.data.days };
      }
      if (json.data.tasksByDate) {
        state.tasksByDate = { ...state.tasksByDate, ...json.data.tasksByDate };
      }
      if (json.data.settings) {
        state.settings = {
          ...state.settings,
          ...json.data.settings,
          sheetUrl: state.settings.sheetUrl,
          sheetPasscode: state.settings.sheetPasscode
        };
      }
      saveLocalOnly();
      syncStatus = 'synced';
      syncMessage = 'Loaded latest from Sheet ✓';
      renderApp();
      showToast('Pulled latest study data from Google Sheet!', 'success');
    } else {
      syncStatus = 'synced';
      syncMessage = 'Sheet connected (empty)';
      updateSyncBadgeDOM();
      showToast('Connected! Sheet has no saved data yet — pushing current data...', 'info');
      pushToGoogleSheet();
    }
  } catch (err) {
    console.error('Pull Error:', err);
    syncStatus = 'error';
    syncMessage = 'Could not connect — check URL/Passcode';
    updateSyncBadgeDOM();
    showToast('Sync error: ' + err.message, 'error');
  }
}

function updateSyncBadgeDOM() {
  const badge = document.getElementById('sync-status-pill');
  if (!badge) return;
  let dotClass = 'bg-slate-400';
  let borderClass = 'border-slate-700/80 text-slate-300 bg-slate-900/90';
  if (syncStatus === 'syncing') {
    dotClass = 'bg-amber-400 sync-pulse';
    borderClass = 'border-amber-500/40 text-amber-200 bg-amber-950/40';
  } else if (syncStatus === 'synced') {
    dotClass = 'bg-emerald-400';
    borderClass = 'border-emerald-500/40 text-emerald-300 bg-emerald-950/40';
  } else if (syncStatus === 'error') {
    dotClass = 'bg-rose-400';
    borderClass = 'border-rose-500/40 text-rose-300 bg-rose-950/40';
  }
  badge.className = `inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer transition ${borderClass}`;
  badge.innerHTML = `<span class="w-2 h-2 rounded-full ${dotClass}"></span><span>${escapeHTML(syncMessage)}</span>`;
}

function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Navigation & Actions
window.switchPage = function(pageKey) {
  state.activePage = pageKey;
  if (pageKey !== 'all') {
    if (!state.selectedDate.startsWith(pageKey)) {
      const today = getInitialDateStr();
      state.selectedDate = today.startsWith(pageKey) ? today : `${pageKey}-01`;
    }
  }
  saveLocalOnly();
  renderApp();
};

window.selectDate = function(dateStr) {
  state.selectedDate = dateStr;
  state.activePage = dateStr.slice(0, 7);
  saveLocalOnly();
  renderApp();
};

window.stepDay = function(delta) {
  const next = getAdjacentDate(state.selectedDate, delta);
  selectDate(next);
};

window.jumpToToday = function() {
  selectDate(getInitialDateStr());
};

window.toggleSleepRows = function() {
  state.hideSleepRows = !state.hideSleepRows;
  saveLocalOnly();
  renderApp();
};

window.setSubjectScope = function(scope) {
  state.subjectScope = scope;
  renderRightSidebarOnly();
};

// Table Editing Handlers (Zero cursor jump on text typing!)
window.onTextCellInput = function(slotIdx, field, val) {
  const slots = ensureDaySlots(state.selectedDate);
  slots[slotIdx][field] = val;
  saveAndScheduleSync(state.selectedDate);
};

window.onTagChange = function(slotIdx, val) {
  const slots = ensureDaySlots(state.selectedDate);
  slots[slotIdx].tag = val;
  if (val === 'Sleep') {
    slots[slotIdx].worked = 0;
    slots[slotIdx].wasted = 0;
    if (!slots[slotIdx].didWork) slots[slotIdx].didWork = 'Sleeping';
  }
  saveAndScheduleSync(state.selectedDate);
  renderApp();
};

window.onHoursChange = function(slotIdx, field, rawVal) {
  const slots = ensureDaySlots(state.selectedDate);
  let num = parseFloat(rawVal);
  if (isNaN(num) || num < 0) num = 0;
  if (num > 1) num = 1;
  num = Math.round(num * 100) / 100;
  slots[slotIdx][field] = num;

  // Keep worked + wasted <= 1.0 hour inside a 1-hour slot
  const otherField = field === 'worked' ? 'wasted' : 'worked';
  if (slots[slotIdx][field] + slots[slotIdx][otherField] > 1) {
    slots[slotIdx][otherField] = Math.max(0, Math.round((1 - num) * 100) / 100);
    const otherInput = document.getElementById(`input-${otherField}-${slotIdx}`);
    if (otherInput) otherInput.value = slots[slotIdx][otherField];
  }

  saveAndScheduleSync(state.selectedDate);
  refreshLiveMetricsWithoutTableRebuild();
};

window.quickFillSlot = function(slotIdx, workedVal, wastedVal) {
  const slots = ensureDaySlots(state.selectedDate);
  slots[slotIdx].worked = workedVal;
  slots[slotIdx].wasted = wastedVal;
  if (workedVal > 0 && slots[slotIdx].tag === 'Sleep') {
    slots[slotIdx].tag = state.settings.subjects[0].id;
    if (slots[slotIdx].didWork === 'Sleeping') slots[slotIdx].didWork = '';
  }
  saveAndScheduleSync(state.selectedDate);
  renderApp();
};

function refreshLiveMetricsWithoutTableRebuild() {
  const totalsFooter = document.getElementById('day-totals-footer');
  if (totalsFooter) totalsFooter.innerHTML = buildDayTotalsFooterInnerHTML();
  const kpiStrip = document.getElementById('month-kpi-strip');
  if (kpiStrip) kpiStrip.innerHTML = buildMonthKPIStripInnerHTML();
  renderRightSidebarOnly();
}

function renderRightSidebarOnly() {
  const rightCol = document.getElementById('planner-right-sidebar');
  if (rightCol && state.activePage !== 'all') {
    rightCol.innerHTML = buildRightSidebarHTML();
  }
}

// Task & Next-Day Planning System
window.setTaskTab = function(tab) {
  state.taskTab = tab;
  renderRightSidebarOnly();
};

function getActiveTaskDate() {
  return state.taskTab === 'tomorrow'
    ? getTomorrowDate(state.selectedDate)
    : state.selectedDate;
}

window.toggleBulkTaskMode = function() {
  state.bulkTaskMode = !state.bulkTaskMode;
  renderRightSidebarOnly();
  const el = document.getElementById(state.bulkTaskMode ? 'bulk-task-input' : 'new-task-input');
  if (el) el.focus();
};

window.addNewTask = function(e) {
  if (e) e.preventDefault();
  const tagSel = document.getElementById('new-task-tag');
  const chosenTag = tagSel ? tagSel.value : (state.lastTaskTag || state.settings.subjects[0].id);
  state.lastTaskTag = chosenTag;

  const input = document.getElementById(state.bulkTaskMode ? 'bulk-task-input' : 'new-task-input');
  if (!input) return;
  const rawText = input.value.trim();
  if (!rawText) return;

  // Support adding 1 task OR multiple tasks separated by new lines (or semicolons)
  const lines = rawText
    .split(/\r?\n|;/)
    .map(l => l.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean);

  if (!lines.length) return;

  const targetDate = getActiveTaskDate();
  if (!state.tasksByDate[targetDate]) state.tasksByDate[targetDate] = [];

  lines.forEach((line, idx) => {
    state.tasksByDate[targetDate].push({
      id: 'tsk_' + Date.now() + '_' + idx + '_' + Math.random().toString(36).slice(2, 6),
      text: line,
      tag: chosenTag,
      done: false,
      createdAt: Date.now() + idx
    });
  });

  input.value = '';
  saveAndScheduleSync(targetDate);
  renderRightSidebarOnly();
  if (lines.length > 1) {
    showToast(`Added ${lines.length} tasks to checklist!`, 'success');
  }
  const refreshedInput = document.getElementById(state.bulkTaskMode ? 'bulk-task-input' : 'new-task-input');
  if (refreshedInput) refreshedInput.focus();
};

window.toggleTaskDone = function(dateStr, taskId) {
  const list = state.tasksByDate[dateStr] || [];
  const item = list.find(t => t.id === taskId);
  if (item) {
    item.done = !item.done;
    saveAndScheduleSync(dateStr);
    renderRightSidebarOnly();
  }
};

window.deleteTask = function(dateStr, taskId) {
  if (!state.tasksByDate[dateStr]) return;
  state.tasksByDate[dateStr] = state.tasksByDate[dateStr].filter(t => t.id !== taskId);
  saveAndScheduleSync(dateStr);
  renderRightSidebarOnly();
};

// End-of-Day Task Reset & Next-Day Rollover Modal
window.openEndDayResetModal = function() {
  const todayDate = state.selectedDate;
  const tomorrowDate = getTomorrowDate(todayDate);
  const todayTasks = state.tasksByDate[todayDate] || [];
  const unfinishedCount = todayTasks.filter(t => !t.done).length;
  const completedCount = todayTasks.filter(t => t.done).length;
  const tomorrowTasks = state.tasksByDate[tomorrowDate] || [];

  const modalRoot = document.getElementById('modal-root');
  modalRoot.innerHTML = `
    <div class="fixed inset-0 z-50 modal-backdrop flex items-center justify-center p-4" onclick="if(event.target===this)closeModal()">
      <div class="planner-card max-w-md w-full p-5 space-y-4 border border-indigo-500/30">
        <div class="flex items-start justify-between gap-3">
          <div>
            <span class="text-xs font-semibold uppercase tracking-wider text-indigo-400">End-of-Day Routine</span>
            <h3 class="text-base font-bold text-white mt-0.5">Reset Tasks &amp; Plan Next Day</h3>
          </div>
          <button onclick="closeModal()" class="text-slate-400 hover:text-white text-sm px-2 py-1">✕</button>
        </div>

        <div class="bg-slate-950/80 border border-slate-800 rounded-xl p-3.5 text-xs space-y-1.5 text-slate-300">
          <div class="flex justify-between"><span>Selected Day (${formatDateReadable(todayDate)}):</span><span class="font-semibold text-emerald-400">${completedCount} done / ${unfinishedCount} pending</span></div>
          <div class="flex justify-between"><span>Next Day (${formatDateReadable(tomorrowDate)}):</span><span class="font-semibold text-indigo-400">${tomorrowTasks.length} planned tasks</span></div>
        </div>

        <div class="space-y-2.5">
          <button onclick="executeRollToTomorrow(true)" class="w-full text-left p-3.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 transition group">
            <div class="text-xs font-bold text-indigo-300 group-hover:text-indigo-200">1. Carry Unfinished → Tomorrow &amp; Plan Next Day (Recommended)</div>
            <div class="text-xs text-slate-400 mt-0.5">Keeps today's completed ticks in history, moves ${unfinishedCount} unfinished task(s) to ${tomorrowDate}, and opens tomorrow's checklist.</div>
          </button>

          <button onclick="executeRollToTomorrow(false)" class="w-full text-left p-3.5 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/30 transition group">
            <div class="text-xs font-bold text-emerald-300">2. Start Fresh on Next Day (${tomorrowDate})</div>
            <div class="text-xs text-slate-400 mt-0.5">Leaves today's tasks as-is and jumps straight to tomorrow to add brand-new tasks.</div>
          </button>

          <button onclick="executeClearDayTasks('${todayDate}', 'completed')" class="w-full text-left p-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 transition">
            <div class="text-xs font-semibold text-slate-200">3. Clear Completed Tasks on Current List</div>
            <div class="text-xs text-slate-400 mt-0.5">Removes ${completedCount} ticked task(s) from ${todayDate} and keeps unfinished ones.</div>
          </button>

          <button onclick="executeClearDayTasks('${todayDate}', 'all')" class="w-full text-left p-3 rounded-xl bg-rose-950/30 hover:bg-rose-950/50 border border-rose-500/30 transition">
            <div class="text-xs font-semibold text-rose-300">4. Wipe All Tasks on ${todayDate} &amp; Reset Empty</div>
            <div class="text-xs text-slate-400 mt-0.5">Clears the entire checklist for this day so you can write a fresh list.</div>
          </button>
        </div>
      </div>
    </div>
  `;
};

window.executeRollToTomorrow = function(carryUnfinished) {
  const todayDate = state.selectedDate;
  const tomorrowDate = getTomorrowDate(todayDate);
  if (!state.tasksByDate[tomorrowDate]) state.tasksByDate[tomorrowDate] = [];

  if (carryUnfinished && state.tasksByDate[todayDate]) {
    const unfinished = state.tasksByDate[todayDate].filter(t => !t.done);
    unfinished.forEach(task => {
      const alreadyExists = state.tasksByDate[tomorrowDate].some(t => t.text.toLowerCase() === task.text.toLowerCase());
      if (!alreadyExists) {
        state.tasksByDate[tomorrowDate].push({
          id: 'tsk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          text: task.text,
          tag: task.tag,
          done: false,
          createdAt: Date.now()
        });
      }
    });
    // Keep only completed tasks in today's record so unfinished aren't duplicated
    state.tasksByDate[todayDate] = state.tasksByDate[todayDate].filter(t => t.done);
  }

  state.selectedDate = tomorrowDate;
  state.activePage = tomorrowDate.slice(0, 7);
  state.taskTab = 'today';
  closeModal();
  saveAndScheduleSync(tomorrowDate);
  renderApp();
  showToast(`Ready to plan ${formatDateReadable(tomorrowDate)}!`, 'success');
  setTimeout(() => {
    const inp = document.getElementById('new-task-input');
    if (inp) inp.focus();
  }, 80);
};

window.executeClearDayTasks = function(dateStr, mode) {
  if (mode === 'completed') {
    state.tasksByDate[dateStr] = (state.tasksByDate[dateStr] || []).filter(t => !t.done);
    showToast('Cleared completed tasks!', 'info');
  } else {
    state.tasksByDate[dateStr] = [];
    showToast('Checklist reset — add your new tasks!', 'info');
  }
  closeModal();
  saveAndScheduleSync(dateStr);
  renderRightSidebarOnly();
  setTimeout(() => {
    const inp = document.getElementById('new-task-input');
    if (inp) inp.focus();
  }, 80);
};

window.closeModal = function() {
  const modalRoot = document.getElementById('modal-root');
  if (modalRoot) modalRoot.innerHTML = '';
};

// Settings, Subjects, Google Sheets Sync & Backup Modal
window.openSettingsModal = function() {
  const s = state.settings;
  const subjectsRows = s.subjects.map((sub, i) => {
    const isFixed = sub.id === 'Routine' || sub.id === 'Sleep';
    return `
      <div class="flex items-center gap-2">
        <input type="color" id="sub-color-${i}" value="${sub.color}" class="w-8 h-8 rounded bg-transparent border border-slate-700 cursor-pointer" />
        <input type="text" id="sub-name-${i}" value="${escapeHTML(sub.name)}" ${isFixed ? 'readonly' : ''}
          class="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white ${isFixed ? 'opacity-60' : ''}" />
      </div>
    `;
  }).join('');

  const modalRoot = document.getElementById('modal-root');
  modalRoot.innerHTML = `
    <div class="fixed inset-0 z-50 modal-backdrop flex items-center justify-center p-4 overflow-y-auto" onclick="if(event.target===this)closeModal()">
      <div class="planner-card max-w-xl w-full p-5 sm:p-6 space-y-5 my-8 border border-slate-700/80 max-h-[90vh] overflow-y-auto">
        <div class="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <span class="text-xs font-semibold uppercase tracking-wider text-emerald-400">Configuration &amp; Cloud Sync</span>
            <h2 class="text-lg font-bold text-white">Google Sheets Connection &amp; Study Settings</h2>
          </div>
          <button onclick="closeModal()" class="text-slate-400 hover:text-white px-2 py-1">✕</button>
        </div>

        <!-- Google Sheets Connection -->
        <div class="space-y-3 bg-slate-950/70 border border-slate-800 rounded-xl p-4">
          <div class="flex items-center justify-between">
            <h3 class="text-xs font-bold uppercase tracking-wider text-emerald-400">1. Google Sheets Auto-Sync (Free Forever)</h3>
            <button onclick="pullFromGoogleSheet()" class="text-xs px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25">
              Pull Latest from Sheet
            </button>
          </div>
          <p class="text-xs text-slate-400 leading-relaxed">
            Paste your deployed <strong>Google Apps Script Web App URL</strong> (from <code class="text-indigo-300">google-apps-script/Code.gs</code>) below. Every edit saves locally right away and syncs to clean monthly tabs in your Google Sheet.
          </p>
          <div class="space-y-2">
            <label class="block text-xs text-slate-300">Apps Script Web App URL</label>
            <input id="cfg-sheet-url" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${escapeHTML(s.sheetUrl)}"
              class="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500" />
          </div>
          <div class="space-y-2">
            <label class="block text-xs text-slate-300">Secret Passcode (matches <code class="text-indigo-300">SECRET_PASSCODE</code> in Code.gs)</label>
            <input id="cfg-sheet-pass" type="password" placeholder="e.g. my-al-2027-secret" value="${escapeHTML(s.sheetPasscode)}"
              class="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500" />
          </div>
        </div>

        <!-- Exam Date & Targets -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs text-slate-400 mb-1">AL Exam Date</label>
            <input id="cfg-exam-date" type="date" value="${escapeHTML(s.examDate)}"
              class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white" />
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Daily Study Goal (hrs)</label>
            <input id="cfg-daily-goal" type="number" step="0.5" min="1" max="18" value="${s.dailyGoalHours}"
              class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white" />
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Total AL Goal (hrs)</label>
            <input id="cfg-total-goal" type="number" step="50" min="100" max="5000" value="${s.totalGoalHours}"
              class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white" />
          </div>
        </div>

        <!-- Subjects Customization -->
        <div class="space-y-2">
          <label class="block text-xs font-bold uppercase tracking-wider text-indigo-400">2. Your AL Subjects &amp; Activity Tags</label>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            ${subjectsRows}
          </div>
        </div>

        <!-- Local JSON Backup & Export -->
        <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
          <div class="flex flex-wrap items-center gap-2">
            <button onclick="exportBackupJSON()" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700">
              ⬇ Export (.json)
            </button>
            <button onclick="exportCSV()" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700">
              ⬇ Export (.csv)
            </button>
            <label class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700 cursor-pointer">
              ⬆ Import Backup
              <input type="file" accept=".json" class="hidden" onchange="importBackupJSON(event)" />
            </label>
            <button onclick="loadDemoData()" class="px-3 py-1.5 rounded-lg bg-indigo-950/70 hover:bg-indigo-900/70 text-xs text-indigo-300 border border-indigo-500/30">
              ✨ Load Sample Data
            </button>
            <button onclick="clearAllLogs()" class="px-3 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/60 text-xs text-rose-300 border border-rose-500/30">
              🗑 Clear All Logs
            </button>
          </div>
          <button onclick="saveSettingsFromModal()" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white shadow-lg">
            Save &amp; Sync
          </button>
        </div>
      </div>
    </div>
  `;
};

window.saveSettingsFromModal = function() {
  const url = document.getElementById('cfg-sheet-url').value.trim();
  const pass = document.getElementById('cfg-sheet-pass').value.trim();
  const examDate = document.getElementById('cfg-exam-date').value || '2027-08-03';
  const dailyGoal = Math.max(1, parseFloat(document.getElementById('cfg-daily-goal').value) || 8);
  const totalGoal = Math.max(50, parseFloat(document.getElementById('cfg-total-goal').value) || 1800);

  state.settings.sheetUrl = url;
  state.settings.sheetPasscode = pass;
  state.settings.examDate = examDate;
  state.settings.dailyGoalHours = dailyGoal;
  state.settings.totalGoalHours = totalGoal;

  state.settings.subjects.forEach((sub, i) => {
    const colorEl = document.getElementById(`sub-color-${i}`);
    const nameEl = document.getElementById(`sub-name-${i}`);
    if (colorEl) sub.color = colorEl.value;
    if (nameEl && nameEl.value.trim()) sub.name = nameEl.value.trim();
  });

  closeModal();
  saveLocalOnly();
  renderApp();
  showToast('Settings saved!', 'success');
  if (url) pushToGoogleSheet();
};

window.exportBackupJSON = function() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `al-study-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  showToast('Downloaded JSON backup!', 'success');
};

window.exportCSV = function() {
  const rows = [['Date', 'Time Slot', 'Subject/Tag', 'Hours Worked', 'What I Did (Worked)', 'Hours Wasted', 'What I Did (Wasted)']];
  Object.keys(state.days).sort().forEach(dt => {
    const t = getDayTotals(dt);
    if (!t.hasData) return;
    state.days[dt].forEach((r, idx) => {
      const sub = state.settings.subjects.find(s => s.id === r.tag);
      rows.push([
        dt,
        TIME_SLOTS[idx].label,
        sub ? sub.name : r.tag,
        r.worked,
        `"${String(r.didWork || '').replace(/"/g, '""')}"`,
        r.wasted,
        `"${String(r.didWaste || '').replace(/"/g, '""')}"`
      ]);
    });
  });
  const csv = rows.map(r => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `al-study-logs-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  showToast('Exported CSV spreadsheet!', 'success');
};

window.importBackupJSON = function(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      if (parsed && typeof parsed === 'object' && parsed.days) {
        state = { ...state, ...parsed, settings: { ...state.settings, ...(parsed.settings || {}) } };
        saveLocalOnly();
        closeModal();
        renderApp();
        showToast('Backup restored!', 'success');
      } else {
        showToast('Invalid backup file format.', 'error');
      }
    } catch (err) {
      showToast('Failed to parse JSON file.', 'error');
    }
  };
  reader.readAsText(file);
};

window.loadDemoData = function() {
  const subs = state.settings.subjects.filter(s => s.id !== 'Routine' && s.id !== 'Sleep').map(s => s.id);
  const bioTopics = [
    'Biology — Plant Physiology & Photosynthesis essay notes',
    'Biology — Genetics & Molecular Biology structured Qs',
    'Physics — Mechanics & Waves 2022 Past Paper MCQs',
    'Chemistry — Organic Reaction Pathways & Equilibrium',
    'Biology — Human Nervous & Endocrine System diagrams'
  ];
  const sampleWaste = ['YouTube Shorts / Reels', 'Snoozed alarm', 'Overslept afternoon nap', 'Phone group chat'];

  ['2026-12', '2027-01', '2027-02'].forEach((mk, mIdx) => {
    const maxD = mk === '2026-12' ? 22 : (mk === '2027-01' ? 18 : 10);
    for (let d = 1; d <= maxD; d++) {
      const dt = `${mk}-${String(d).padStart(2, '0')}`;
      const slots = createEmptyDaySlots();
      const targetSlots = 6 + ((d + mIdx) % 5);
      for (let s = 1; s <= targetSlots + 2; s++) {
        if (s === 3 || s === 8) continue;
        slots[s].worked = (s % 4 === 0) ? 0.5 : 1;
        slots[s].wasted = (s % 4 === 0) ? 0.5 : 0;
        slots[s].tag = subs[(d + s) % subs.length];
        slots[s].didWork = bioTopics[(d + s) % bioTopics.length];
        slots[s].didWaste = slots[s].wasted > 0 ? sampleWaste[(d + s) % sampleWaste.length] : '';
      }
      slots[10].wasted = 1;
      slots[10].didWaste = sampleWaste[d % sampleWaste.length];
      state.days[dt] = slots;
    }
  });

  const today = state.selectedDate;
  const tmrw = getTomorrowDate(today);
  const bioId = subs[0] || 'Bio';
  const phyId = subs[1] || 'Phy';
  const chemId = subs[2] || 'Chem';
  const papId = subs[3] || bioId;
  state.tasksByDate[today] = [
    { id: 'd1', text: 'Biology Unit 4 — Photosynthesis & Respiration essay outline', tag: bioId, done: true, createdAt: Date.now() },
    { id: 'd2', text: '2022 Biology Past Paper MCQs (1–35)', tag: papId, done: true, createdAt: Date.now() },
    { id: 'd3', text: 'Physics Waves & Optics structured Q1–Q3', tag: phyId, done: false, createdAt: Date.now() },
    { id: 'd4', text: 'Chemistry Chemical Equilibrium calculations', tag: chemId, done: false, createdAt: Date.now() },
    { id: 'd5', text: 'Review Biology Resource Book diagrams before 22:00', tag: bioId, done: false, createdAt: Date.now() }
  ];
  state.tasksByDate[tmrw] = [
    { id: 't1', text: '04:30 Biology Resource Book Unit 5 active recall', tag: bioId, done: false, createdAt: Date.now() },
    { id: 't2', text: 'Physics 2021 Past Paper MCQs (26–50)', tag: papId, done: false, createdAt: Date.now() },
    { id: 't3', text: 'Chemistry Organic Conversions sheet', tag: chemId, done: false, createdAt: Date.now() }
  ];

  saveLocalOnly();
  closeModal();
  renderApp();
  showToast('Loaded Biology stream sample data!', 'success');
};

window.clearAllLogs = function() {
  state.days = {};
  state.tasksByDate = {};
  saveLocalOnly();
  closeModal();
  renderApp();
  showToast('Cleared all study logs — ready for your real data!', 'info');
};

// SVG CHARTS
function renderMonthlyDailyChartSVG(monthStats) {
  const daily = monthStats.daily;
  const w = 540, h = 200, padL = 34, padR = 12, padT = 18, padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const goal = state.settings.dailyGoalHours || 8;
  const maxVal = Math.max(12, goal + 2, ...daily.map(d => Math.max(d.worked, d.wasted) + 1));
  const colW = plotW / daily.length;

  let grid = `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" rx="6" fill="#0b0f18" />`;
  const steps = [0, Math.round(maxVal / 3), Math.round((2 * maxVal) / 3), Math.round(maxVal)];
  steps.forEach(val => {
    const y = padT + plotH - (val / maxVal) * plotH;
    grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#1e2638" stroke-dasharray="${val === 0 ? '0' : '3,3'}" />`;
    grid += `<text x="${padL - 6}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="12">${val}h</text>`;
  });

  // Goal dashed line + label
  const goalY = padT + plotH - (goal / maxVal) * plotH;
  const goalLine = `
    <line x1="${padL}" y1="${goalY}" x2="${w - padR}" y2="${goalY}" stroke="#818cf8" stroke-dasharray="4,3" stroke-width="1.3" opacity="0.85" />
    <text x="${w - padR - 4}" y="${goalY - 4}" text-anchor="end" fill="#818cf8" font-size="11" font-weight="600">Goal ${goal}h</text>
  `;

  const selDayNum = parseDateParts(state.selectedDate).d;
  let bars = '';
  const trendPts = [];

  daily.forEach((d, i) => {
    const cx = padL + i * colW + colW / 2;
    const bw = Math.max(3.5, colW * 0.35);
    const trackW = bw * 2 + 1;
    const wh = Math.max(d.worked > 0 ? 3 : 0, (d.worked / maxVal) * plotH);
    const xh = Math.max(d.wasted > 0 ? 3 : 0, (d.wasted / maxVal) * plotH);
    const isSel = d.dateStr === state.selectedDate;

    if (d.worked > 0) {
      trendPts.push(`${cx - bw / 2},${padT + plotH - wh}`);
    }

    bars += `<g class="cursor-pointer" onclick="selectDate('${d.dateStr}')">
      <rect x="${cx - trackW / 2}" y="${padT + 2}" width="${trackW}" height="${plotH - 2}" rx="2" fill="${isSel ? '#312e81' : '#131b2b'}" opacity="${isSel ? '0.55' : '0.65'}" />
      <rect x="${cx - bw - 0.5}" y="${padT + plotH - (wh || 2)}" width="${bw}" height="${wh || 2}" rx="1.5" fill="${d.worked > 0 ? '#10b981' : '#1e293b'}" />
      <rect x="${cx + 0.5}" y="${padT + plotH - (xh || 2)}" width="${bw}" height="${xh || 2}" rx="1.5" fill="${d.wasted > 0 ? '#f43f5e' : '#1e293b'}" opacity="0.9" />
      <title>Day ${d.day} (${d.dateStr}): ${d.worked.toFixed(2)}h worked, ${d.wasted.toFixed(2)}h wasted</title>
    </g>`;

    if (d.day === 1 || d.day % 3 === 0 || d.day === daily.length) {
      bars += `<text x="${cx}" y="${h - 7}" text-anchor="middle" fill="${isSel && state.selectedDate.startsWith(monthStats.cfg.key) ? '#34d399' : '#94a3b8'}" font-weight="${d.day === selDayNum ? '700' : '400'}" font-size="11">${d.day}</text>`;
    }
  });

  const trendLine = trendPts.length > 1
    ? `<polyline fill="none" stroke="#34d399" stroke-width="1.6" opacity="0.7" points="${trendPts.join(' ')}" pointer-events="none" />`
    : '';

  return `<svg viewBox="0 0 ${w} ${h}" class="w-full h-auto select-none">${grid}${ bars }${trendLine}${goalLine}</svg>`;
}

function renderCompactAllMonthsSVG() {
  const summary = getAllMonthsSummary();
  const series = summary.series;
  const w = 540, h = 190, padL = 38, padR = 42, padT = 18, padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxBar = Math.max(220, ...series.map(m => Math.max(m.worked, m.wasted) + 25));
  const maxCum = Math.max(state.settings.totalGoalHours || 1800, summary.totalWorked + 100);
  const colW = plotW / series.length;

  let grid = `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" rx="6" fill="#0b0f18" />`;
  [0, 0.5, 1].forEach(frac => {
    const y = padT + plotH - frac * plotH;
    grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#1e2638" stroke-dasharray="${frac === 0 ? '0' : '3,3'}" />`;
    grid += `<text x="${padL - 5}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="11">${Math.round(maxBar * frac)}h</text>`;
    grid += `<text x="${w - padR + 5}" y="${y + 4}" text-anchor="start" fill="#38bdf8" font-size="11">${Math.round(maxCum * frac)}h</text>`;
  });

  let cum = 0;
  let bars = '';
  const pts = [];

  series.forEach((m, i) => {
    cum += m.worked;
    const cx = padL + i * colW + colW / 2;
    const bw = 12;
    const wh = Math.max(m.worked > 0 ? 3 : 0, (m.worked / maxBar) * plotH);
    const xh = Math.max(m.wasted > 0 ? 3 : 0, (m.wasted / maxBar) * plotH);
    const isCur = state.activePage === m.key;

    bars += `<g class="cursor-pointer" onclick="switchPage('${m.key}')">
      <rect x="${cx - bw - 3}" y="${padT + 2}" width="${bw * 2 + 6}" height="${plotH - 2}" rx="3" fill="${isCur ? '#312e81' : '#131b2b'}" opacity="${isCur ? '0.5' : '0.6'}" />
      <rect x="${cx - bw - 1}" y="${padT + plotH - (wh || 2.5)}" width="${bw}" height="${wh || 2.5}" rx="2" fill="${m.worked > 0 ? '#10b981' : '#1f2937'}" />
      <rect x="${cx + 1}" y="${padT + plotH - (xh || 2.5)}" width="${bw}" height="${xh || 2.5}" rx="2" fill="${m.wasted > 0 ? '#f43f5e' : '#1f2937'}" opacity="0.88" />
      <text x="${cx}" y="${h - 9}" text-anchor="middle" fill="${isCur ? '#a5b4fc' : '#94a3b8'}" font-weight="${isCur ? '700' : '500'}" font-size="11">${m.short.replace(' ★', '')}</text>
      <title>${m.label}: ${m.worked.toFixed(1)}h worked, ${m.wasted.toFixed(1)}h wasted</title>
    </g>`;

    const ly = padT + plotH - (cum / maxCum) * plotH;
    pts.push({ x: cx, y: ly, cum, label: m.label });
  });

  const poly = pts.map(p => `${p.x},${p.y}`).join(' ');
  const dots = pts.map(p => `<circle cx="${p.x}" cy="${p.y}" r="3.2" fill="#090b10" stroke="#38bdf8" stroke-width="2"><title>Cumulative: ${p.cum.toFixed(1)}h</title></circle>`).join('');

  return `<svg viewBox="0 0 ${w} ${h}" class="w-full h-auto select-none">${grid}${bars}<polyline fill="none" stroke="#38bdf8" stroke-width="2" points="${poly}" />${dots}</svg>`;
}

function renderAllMonthsChartSVG(summary) {
  const series = summary.series;
  const w = 860, h = 270, padL = 46, padR = 54, padT = 24, padB = 36;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxBar = Math.max(250, ...series.map(m => Math.max(m.worked, m.wasted) + 30));
  const maxCum = Math.max(state.settings.totalGoalHours || 1800, summary.totalWorked + 100);
  const colW = plotW / series.length;

  let grid = '';
  [0, 0.25, 0.5, 0.75, 1].forEach(frac => {
    const val = Math.round(maxBar * frac);
    const y = padT + plotH - frac * plotH;
    grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#1e2638" stroke-dasharray="3,3" />`;
    grid += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="12">${val}h</text>`;
    const cumVal = Math.round(maxCum * frac);
    grid += `<text x="${w - padR + 8}" y="${y + 4}" text-anchor="start" fill="#38bdf8" font-size="12">${cumVal}h</text>`;
  });

  let cum = 0;
  const pts = [];
  let bars = '';

  series.forEach((m, i) => {
    cum += m.worked;
    const cx = padL + i * colW + colW / 2;
    const bw = 22;
    const wh = Math.max(m.worked > 0 ? 3 : 0, (m.worked / maxBar) * plotH);
    const xh = Math.max(m.wasted > 0 ? 3 : 0, (m.wasted / maxBar) * plotH);

    bars += `<g class="cursor-pointer" onclick="switchPage('${m.key}')">
      <rect x="${cx - bw - 2}" y="${padT + plotH - wh}" width="${bw}" height="${wh}" rx="4" fill="#10b981" />
      <rect x="${cx + 2}" y="${padT + plotH - xh}" width="${bw}" height="${xh}" rx="4" fill="#f43f5e" opacity="0.85" />
      <text x="${cx}" y="${h - 11}" text-anchor="middle" fill="#cbd5e1" font-size="12" font-weight="600">${m.short}</text>
      ${m.worked > 0 ? `<text x="${cx - bw / 2 - 2}" y="${padT + plotH - wh - 6}" text-anchor="middle" fill="#34d399" font-size="11" font-weight="700">${m.worked.toFixed(0)}h</text>` : ''}
      <title>${m.label}: ${m.worked.toFixed(1)}h worked, ${m.wasted.toFixed(1)}h wasted (Click to open month)</title>
    </g>`;

    const ly = padT + plotH - (cum / maxCum) * plotH;
    pts.push({ x: cx, y: ly, cum, label: m.label });
  });

  const polyline = pts.map(p => `${p.x},${p.y}`).join(' ');
  const circles = pts.map(p => `<circle cx="${p.x}" cy="${p.y}" r="4.5" fill="#090b10" stroke="#38bdf8" stroke-width="2.5"><title>Cumulative through ${p.label}: ${p.cum.toFixed(1)}h</title></circle>`).join('');

  return `<svg viewBox="0 0 ${w} ${h}" class="w-full h-auto select-none">
    ${grid}
    ${bars}
    <polyline fill="none" stroke="#38bdf8" stroke-width="2.5" points="${polyline}" />
    ${circles}
  </svg>`;
}

// UI Builders
function buildHeaderBannerHTML() {
  const cd = getExamCountdown();
  const allSum = getAllMonthsSummary();
  const goalPct = Math.min(100, Math.round((allSum.totalWorked / (state.settings.totalGoalHours || 1800)) * 100));

  const monthPills = MONTHS_CONFIG.map(mc => {
    const active = state.activePage === mc.key;
    return `<button onclick="switchPage('${mc.key}')" class="px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition ${
      active
        ? 'bg-indigo-600 text-white shadow-md shadow-indigo-950/60 ring-1 ring-indigo-400/50'
        : 'bg-[#131824] text-slate-300 border border-[#1e2638] hover:bg-[#1a2234] hover:text-white'
    }">${mc.short}</button>`;
  }).join('');

  const allActive = state.activePage === 'all';

  return `
    <header class="space-y-3.5">
      <div class="glass-banner p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-2.5">
            <span class="text-xs font-bold uppercase tracking-widest text-indigo-400">AL 2027 Study Planner</span>
            <button id="sync-status-pill" onclick="openSettingsModal()" title="Configure Google Sheets Sync &amp; Settings"></button>
          </div>
          <h1 class="text-lg sm:text-xl font-extrabold text-white tracking-tight">
            Daily 24-Hour Work &amp; Progress Command Center
          </h1>
          <div class="text-xs text-slate-400 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>Total Logged Worked: <strong class="text-emerald-400 font-mono">${allSum.totalWorked.toFixed(1)}h</strong> / ${state.settings.totalGoalHours}h (${goalPct}%)</span>
            <span>Total Wasted: <strong class="text-rose-400 font-mono">${allSum.totalWasted.toFixed(1)}h</strong></span>
          </div>
        </div>

        <!-- Countdown + Quick Settings -->
        <div class="flex flex-wrap items-center gap-3">
          <div class="bg-[#0b0e16] border border-amber-500/35 rounded-2xl px-4 py-2.5 flex items-center gap-3.5 shadow-inner">
            <div>
              <div class="text-[11px] uppercase tracking-wider text-amber-300/90 font-semibold">Exam Countdown (${escapeHTML(state.settings.examDate)})</div>
              <div class="flex items-baseline gap-2 mt-0.5">
                <span class="text-xl sm:text-2xl font-extrabold font-mono text-amber-400">${cd.daysLeft}</span>
                <span class="text-xs font-semibold text-amber-200/80">days</span>
                <span class="text-sm font-bold font-mono text-amber-300/90">${cd.hoursLeft}h</span>
                <span class="text-xs text-slate-400">left</span>
              </div>
            </div>
          </div>

          <button onclick="openSettingsModal()" class="p-2.5 rounded-xl bg-[#131824] hover:bg-[#1c2436] border border-[#253047] text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition" title="Google Sheets Sync, Subjects &amp; Backups">
            <span>⚙</span><span class="hidden sm:inline">Sheets &amp; Settings</span>
          </button>
        </div>
      </div>

      <!-- Page Navigation Bar: All-Months + 1 Page per Month -->
      <nav class="flex items-center justify-between gap-2 overflow-x-auto pb-1">
        <div class="flex items-center gap-1.5">
          <button onclick="switchPage('all')" class="px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition ${
            allActive
              ? 'bg-emerald-500 text-slate-950 shadow-md ring-1 ring-emerald-300'
              : 'bg-[#131824] text-emerald-300 border border-emerald-500/30 hover:bg-emerald-950/40'
          }">📊 All-Months Progress</button>
          <span class="text-slate-700 px-0.5">|</span>
          ${monthPills}
        </div>
        <button onclick="jumpToToday()" class="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#131824] hover:bg-[#1b2233] text-slate-300 border border-[#1e2638] whitespace-nowrap shrink-0">
          Jump to Today
        </button>
      </nav>
    </header>
  `;
}

function buildMonthKPIStripInnerHTML() {
  const mStats = getMonthStats(state.activePage);
  const dayTotals = getDayTotals(state.selectedDate);
  const avgWorked = mStats.loggedDays > 0 ? (mStats.worked / mStats.loggedDays) : 0;
  const monthEff = (mStats.worked + mStats.wasted) > 0
    ? Math.round((mStats.worked / (mStats.worked + mStats.wasted)) * 100)
    : 100;
  const goalPct = Math.min(100, Math.round((dayTotals.worked / (state.settings.dailyGoalHours || 8)) * 100));

  return `
    <div class="planner-card p-3.5 flex items-center justify-between">
      <div>
        <div class="text-xs text-slate-400">Selected Day Worked</div>
        <div class="text-lg font-extrabold font-mono text-emerald-400 mt-0.5">${dayTotals.worked.toFixed(2)}h <span class="text-xs font-normal text-slate-400">/ ${state.settings.dailyGoalHours}h (${goalPct}%)</span></div>
      </div>
      <div class="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-400 font-bold text-xs">${goalPct}%</div>
    </div>
    <div class="planner-card p-3.5">
      <div class="text-xs text-slate-400">${mStats.cfg.short} Total Worked</div>
      <div class="text-lg font-extrabold font-mono text-indigo-400 mt-0.5">${mStats.worked.toFixed(1)} hrs <span class="text-xs font-normal text-slate-500">(${avgWorked.toFixed(1)}h/day avg)</span></div>
    </div>
    <div class="planner-card p-3.5">
      <div class="text-xs text-slate-400">${mStats.cfg.short} Total Wasted</div>
      <div class="text-lg font-extrabold font-mono text-rose-400 mt-0.5">${mStats.wasted.toFixed(1)} hrs</div>
    </div>
    <div class="planner-card p-3.5">
      <div class="text-xs text-slate-400">${mStats.cfg.short} Focus Efficiency</div>
      <div class="text-lg font-extrabold font-mono text-sky-400 mt-0.5">${monthEff}% <span class="text-xs font-normal text-slate-500">(${mStats.loggedDays} active days)</span></div>
    </div>
  `;
}

function buildDayTotalsFooterInnerHTML() {
  const totals = getDayTotals(state.selectedDate);
  const eff = (totals.worked + totals.wasted) > 0
    ? Math.round((totals.worked / (totals.worked + totals.wasted)) * 100)
    : 100;

  return `
    <td colspan="2" class="py-3.5 px-3 text-xs font-extrabold uppercase tracking-wider text-indigo-200">
      End of Day Total
    </td>
    <td class="py-3.5 px-2 text-center font-mono text-sm font-extrabold text-emerald-400">
      ${totals.worked.toFixed(2)}h
    </td>
    <td class="py-3.5 px-3 text-xs text-emerald-300/90 font-medium">
      Total Worked • Focus Efficiency: <strong class="font-mono">${eff}%</strong>
    </td>
    <td class="py-3.5 px-2 text-center font-mono text-sm font-extrabold text-rose-400">
      ${totals.wasted.toFixed(2)}h
    </td>
    <td class="py-3.5 px-3 text-xs text-rose-300/90 font-medium" colspan="2">
      Total Wasted Today
    </td>
  `;
}

function buildRightSidebarHTML() {
  const mStats = getMonthStats(state.activePage);
  const todayDate = state.selectedDate;
  const tomorrowDate = getTomorrowDate(todayDate);
  const activeTaskDate = getActiveTaskDate();
  const tasks = state.tasksByDate[activeTaskDate] || [];
  const doneCount = tasks.filter(t => t.done).length;
  const taskPct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;

  const activeTag = state.lastTaskTag || state.settings.subjects[0].id;
  const subjectOptions = state.settings.subjects
    .filter(s => s.id !== 'Sleep')
    .map(s => `<option value="${escapeHTML(s.id)}" ${s.id === activeTag ? 'selected' : ''}>${escapeHTML(s.name.split('(')[0].trim())}</option>`)
    .join('');

  const taskItemsHTML = tasks.length === 0
    ? `<div class="text-xs text-slate-500 text-center py-5 border border-dashed border-slate-800 rounded-xl">
         No tasks planned for <strong class="text-slate-300">${formatDateReadable(activeTaskDate)}</strong> yet.<br/>Add your study targets above!
       </div>`
    : tasks.map(t => {
        const sub = state.settings.subjects.find(s => s.id === t.tag);
        const subLabel = sub ? sub.name.split('(')[0].trim() : t.tag;
        const subColor = sub ? sub.color : '#6366f1';
        return `
          <div class="task-item ${t.done ? 'done bg-slate-950/40' : 'bg-[#0e121b]'} border border-[#1e2638] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
            <label class="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
              <input type="checkbox" ${t.done ? 'checked' : ''} onchange="toggleTaskDone('${activeTaskDate}', '${t.id}')"
                class="w-4 h-4 rounded accent-emerald-500 cursor-pointer shrink-0" />
              <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0" style="background:${subColor}22; color:${subColor}; border:1px solid ${subColor}44;">
                ${escapeHTML(subLabel)}
              </span>
              <span class="task-title text-xs text-slate-200 truncate">${escapeHTML(t.text)}</span>
            </label>
            <button onclick="deleteTask('${activeTaskDate}', '${t.id}')" class="text-slate-500 hover:text-rose-400 text-xs px-1.5" title="Remove task">✕</button>
          </div>
        `;
      }).join('');

  // Calendar day grid (color-coded by hours worked, hybrid of Design A & B)
  const goal = state.settings.dailyGoalHours || 8;
  const dayTilesHTML = mStats.daily.map(d => {
    const isSel = d.dateStr === state.selectedDate;
    let tone = 'bg-[#0e121b] text-slate-400 border-[#1e2638] hover:border-slate-600';
    if (d.worked >= goal) {
      tone = 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
    } else if (d.worked >= goal * 0.5) {
      tone = 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    } else if (d.worked > 0 || d.wasted > 0) {
      tone = 'bg-rose-500/15 text-rose-300 border-rose-500/40';
    }
    if (isSel) {
      tone = 'bg-indigo-600 text-white font-bold border-indigo-400 ring-2 ring-indigo-400/40';
    }
    return `<button onclick="selectDate('${d.dateStr}')" title="${d.dateStr}: ${d.worked.toFixed(1)}h worked, ${d.wasted.toFixed(1)}h wasted"
      class="py-1.5 rounded-lg text-xs font-mono border transition ${tone}">${d.day}</button>`;
  }).join('');

  // Subject Breakdown (Today vs Month toggle)
  const datesForSubjects = state.subjectScope === 'day'
    ? [state.selectedDate]
    : mStats.daily.map(d => d.dateStr);
  const subBreakdown = getSubjectTotalsForDates(datesForSubjects);
  const maxSubHrs = Math.max(1, ...subBreakdown.map(s => s.hours));

  const subBarsHTML = subBreakdown.map(s => {
    const pct = Math.min(100, Math.round((s.hours / maxSubHrs) * 100));
    return `
      <div class="space-y-1">
        <div class="flex justify-between text-xs">
          <span class="text-slate-300 font-medium">${escapeHTML(s.name)}</span>
          <span class="font-mono font-semibold" style="color:${s.color}">${s.hours.toFixed(2)}h</span>
        </div>
        <div class="w-full h-1.5 bg-[#0b0e16] rounded-full overflow-hidden">
          <div class="h-full rounded-full transition-all" style="width:${pct}%; background:${s.color}"></div>
        </div>
      </div>
    `;
  }).join('');

  return `
    <!-- 1. Daily & Next-Day Task Checklist + End-of-Day Reset -->
    <div class="planner-card p-4 space-y-3.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-sm font-bold text-white flex items-center gap-1.5">
            <span>☑</span><span>Daily &amp; Next-Day Task Planner</span>
          </h2>
          <p class="text-[11px] text-slate-400">Tick completed tasks • Reset or roll forward at night</p>
        </div>
        <button onclick="openEndDayResetModal()" class="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/35 text-xs font-semibold transition">
          🌙 End-of-Day Reset
        </button>
      </div>

      <!-- Today vs Next-Day Plan Tabs -->
      <div class="grid grid-cols-2 gap-1.5 bg-[#0b0e16] p-1 rounded-xl border border-[#1e2638]">
        <button onclick="setTaskTab('today')" class="py-1.5 px-2 rounded-lg text-xs font-semibold transition ${
          state.taskTab === 'today' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-white'
        }">
          Day Plan (${todayDate.slice(5)})
        </button>
        <button onclick="setTaskTab('tomorrow')" class="py-1.5 px-2 rounded-lg text-xs font-semibold transition ${
          state.taskTab === 'tomorrow' ? 'bg-emerald-600 text-white shadow' : 'text-slate-400 hover:text-white'
        }">
          Next-Day Plan (${tomorrowDate.slice(5)})
        </button>
      </div>

      <!-- Completion Bar -->
      <div class="space-y-1">
        <div class="flex justify-between text-xs">
          <span class="text-slate-400">${state.taskTab === 'tomorrow' ? 'Tomorrow’s Planned Tasks' : 'Today’s Completion'}</span>
          <span class="font-mono font-semibold text-emerald-400">${doneCount} / ${tasks.length} Done (${taskPct}%)</span>
        </div>
        <div class="w-full h-1.5 bg-[#0b0e16] rounded-full overflow-hidden">
          <div class="h-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all" style="width:${taskPct}%"></div>
        </div>
      </div>

      <!-- Add Task Form (Unlimited Single or Multi-Line Bulk Add) -->
      <form onsubmit="addNewTask(event)" class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 flex-1 min-w-0">
            <select id="new-task-tag" onchange="state.lastTaskTag=this.value" class="bg-[#0b0e16] border border-[#1e2638] rounded-lg px-2 py-2 text-xs text-slate-200 max-w-[115px]">
              ${subjectOptions}
            </select>
            ${state.bulkTaskMode ? `
              <span class="text-xs text-indigo-300 font-medium">Type 1 task per line below:</span>
            ` : `
              <input id="new-task-input" type="text" placeholder="Add tasks (separate multiple with ; )..."
                class="flex-1 min-w-0 bg-[#0b0e16] border border-[#1e2638] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500" />
            `}
          </div>
          <div class="flex items-center gap-1 shrink-0">
            ${!state.bulkTaskMode ? `
              <button type="submit" class="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold">
                + Add
              </button>
            ` : ''}
            <button type="button" onclick="toggleBulkTaskMode()" title="Paste or type multiple tasks at once"
              class="px-2.5 py-2 rounded-lg border text-xs font-semibold transition ${
                state.bulkTaskMode
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                  : 'bg-[#0b0e16] border-[#1e2638] text-slate-300 hover:text-white'
              }">
              ${state.bulkTaskMode ? 'Single' : 'Bulk +'}
            </button>
          </div>
        </div>
        ${state.bulkTaskMode ? `
          <div class="space-y-1.5">
            <textarea id="bulk-task-input" rows="4" placeholder="Paste or type multiple tasks (one per line):&#10;Biology Unit 4 Resource Book revision&#10;2022 Biology Past Paper MCQs 1-25&#10;Chemistry Organic Reactions practice"
              class="w-full bg-[#0b0e16] border border-[#1e2638] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"></textarea>
            <button type="submit" class="w-full py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold">
              + Add All Tasks to ${state.taskTab === 'tomorrow' ? 'Next-Day Plan' : 'Day Plan'}
            </button>
          </div>
        ` : ''}
      </form>

      <!-- Checklist Items (Unlimited tasks) -->
      <div class="space-y-1.5 max-h-80 overflow-y-auto pr-0.5">
        ${taskItemsHTML}
      </div>
    </div>

    <!-- 2. Monthly Day-by-Day Graph + Color-Coded Day Picker -->
    <div class="planner-card p-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-sm font-bold text-white">📈 ${mStats.cfg.label} — Day-by-Day Graph</h2>
          <p class="text-[11px] text-slate-400">Click any day bar or number below to view/edit that day</p>
        </div>
        <div class="flex items-center gap-2.5 text-[11px] text-slate-300">
          <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block"></span>Worked</span>
          <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block"></span>Wasted</span>
        </div>
      </div>
      ${renderMonthlyDailyChartSVG(mStats)}
      <div class="grid grid-cols-7 gap-1.5 pt-1">
        ${dayTilesHTML}
      </div>
    </div>

    <!-- 3. All-Months Progress Graph (Dec 2026 -> Aug 2027) right on Month Page -->
    <div class="planner-card p-4 space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <div>
          <h2 class="text-sm font-bold text-white">📊 All-Months Progress (Dec → Aug)</h2>
          <p class="text-[11px] text-slate-400">Monthly Worked vs. Wasted + Sky-blue Cumulative Curve</p>
        </div>
        <button onclick="switchPage('all')" class="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold shrink-0">
          Full Page →
        </button>
      </div>
      ${renderCompactAllMonthsSVG()}
    </div>

    <!-- 4. Subject Hours Breakdown (Design B Dark) -->
    <div class="planner-card p-4 space-y-3">
      <div class="flex items-center justify-between">
        <h3 class="text-xs font-bold uppercase tracking-wider text-slate-300">Subject Study Split</h3>
        <div class="inline-flex rounded-lg bg-[#0b0e16] p-0.5 border border-[#1e2638] text-[11px]">
          <button onclick="setSubjectScope('day')" class="px-2 py-0.5 rounded-md ${state.subjectScope === 'day' ? 'bg-indigo-600 text-white font-semibold' : 'text-slate-400'}">Selected Day</button>
          <button onclick="setSubjectScope('month')" class="px-2 py-0.5 rounded-md ${state.subjectScope === 'month' ? 'bg-indigo-600 text-white font-semibold' : 'text-slate-400'}">Full Month</button>
        </div>
      </div>
      <div class="space-y-2.5">
        ${subBarsHTML}
      </div>
    </div>
  `;
}

function buildMonthPageHTML() {
  const slots = ensureDaySlots(state.selectedDate);

  const tableRowsHTML = TIME_SLOTS.map((slotMeta, idx) => {
    const row = slots[idx];
    const isSleepRow = row.tag === 'Sleep' || (slotMeta.isDefaultSleep && row.worked === 0 && row.wasted === 0 && (!row.didWork || row.didWork === 'Sleeping'));
    if (state.hideSleepRows && isSleepRow) return '';

    const subObj = state.settings.subjects.find(s => s.id === row.tag) || state.settings.subjects[0];
    const tagOptionsHTML = state.settings.subjects.map(s => {
      const shortName = s.name.split('(')[0].trim();
      return `<option value="${escapeHTML(s.id)}" ${s.id === row.tag ? 'selected' : ''}>${escapeHTML(shortName)}</option>`;
    }).join('');

    return `
      <tr class="slot-row border-b border-[#1b2232] ${isSleepRow ? 'is-sleep' : ''}">
        <td class="py-2 px-2.5 font-mono text-xs text-slate-300 whitespace-nowrap">${slotMeta.label}</td>
        <td class="py-2 px-1.5">
          <select onchange="onTagChange(${idx}, this.value)" class="tag-select" style="color:${subObj.color}; border-color:${subObj.color}44">
            ${tagOptionsHTML}
          </select>
        </td>
        <td class="py-2 px-1.5 text-center">
          <input id="input-worked-${idx}" type="number" step="0.25" min="0" max="1" value="${row.worked}"
            onchange="onHoursChange(${idx}, 'worked', this.value)"
            class="hrs-input hrs-worked" />
        </td>
        <td class="py-2 px-1.5 min-w-[130px]">
          <input type="text" value="${escapeHTML(row.didWork)}" placeholder="What I studied / did..."
            oninput="onTextCellInput(${idx}, 'didWork', this.value)"
            class="cell-input" />
        </td>
        <td class="py-2 px-1.5 text-center">
          <input id="input-wasted-${idx}" type="number" step="0.25" min="0" max="1" value="${row.wasted}"
            onchange="onHoursChange(${idx}, 'wasted', this.value)"
            class="hrs-input hrs-wasted" />
        </td>
        <td class="py-2 px-1.5 min-w-[120px]">
          <input type="text" value="${escapeHTML(row.didWaste)}" placeholder="What distracted me..."
            oninput="onTextCellInput(${idx}, 'didWaste', this.value)"
            class="cell-input text-slate-300" />
        </td>
        <td class="py-2 px-2 whitespace-nowrap text-right">
          <div class="inline-flex items-center gap-0.5 bg-[#0b0e16] border border-[#1e2638] rounded-lg p-0.5">
            <button onclick="quickFillSlot(${idx}, 1, 0)" title="1h Worked" class="px-1.5 py-0.5 rounded text-[11px] font-semibold ${row.worked === 1 ? 'bg-emerald-500 text-slate-950' : 'text-emerald-400 hover:bg-emerald-500/15'}">1W</button>
            <button onclick="quickFillSlot(${idx}, 0.5, 0.5)" title="0.5h Worked / 0.5h Wasted" class="px-1.5 py-0.5 rounded text-[11px] font-semibold ${row.worked === 0.5 && row.wasted === 0.5 ? 'bg-amber-400 text-slate-950' : 'text-amber-300 hover:bg-amber-500/15'}">½</button>
            <button onclick="quickFillSlot(${idx}, 0, 1)" title="1h Wasted" class="px-1.5 py-0.5 rounded text-[11px] font-semibold ${row.wasted === 1 ? 'bg-rose-500 text-white' : 'text-rose-400 hover:bg-rose-500/15'}">1X</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  return `
    <!-- Month KPI Strip -->
    <section id="month-kpi-strip" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      ${buildMonthKPIStripInnerHTML()}
    </section>

    <!-- Design B Split-Screen Layout in Sleek Dark Mode -->
    <section class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      <!-- Left 7/8 Columns: 24-Hour Daily Planner Sheet -->
      <div class="xl:col-span-7 planner-card overflow-hidden">
        <div class="px-4 py-3.5 bg-[#0f131d] border-b border-[#1e2638] flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <button onclick="stepDay(-1)" class="px-2.5 py-1 rounded-lg bg-[#161c2a] hover:bg-[#1f283b] border border-[#263148] text-xs text-slate-200" title="Previous Day">←</button>
            <div>
              <div class="text-sm font-bold text-white">${formatDateReadable(state.selectedDate)}</div>
              <div class="text-[11px] text-slate-400">24-Hour System (<span class="font-mono text-indigo-400">04:00 – 05:00</span> → <span class="font-mono text-indigo-400">03:00 – 04:00</span>)</div>
            </div>
            <button onclick="stepDay(1)" class="px-2.5 py-1 rounded-lg bg-[#161c2a] hover:bg-[#1f283b] border border-[#263148] text-xs text-slate-200" title="Next Day">→</button>
          </div>

          <button onclick="toggleSleepRows()" class="px-3 py-1.5 rounded-lg bg-[#161c2a] hover:bg-[#1f283b] border border-[#263148] text-xs text-indigo-300 font-medium">
            ${state.hideSleepRows ? 'Show All 24 Hours' : 'Hide Sleep Slots'}
          </button>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="bg-[#0c1018] border-b border-[#1e2638] text-[11px] uppercase tracking-wider text-slate-400">
                <th class="py-2.5 px-3">24h Slot</th>
                <th class="py-2.5 px-2">Tag</th>
                <th class="py-2.5 px-2 text-center text-emerald-400">Worked</th>
                <th class="py-2.5 px-2">What I Did (Worked)</th>
                <th class="py-2.5 px-2 text-center text-rose-400">Wasted</th>
                <th class="py-2.5 px-2">What I Did (Wasted)</th>
                <th class="py-2.5 px-2 text-right">Quick</th>
              </tr>
            </thead>
            <tbody>
              ${tableRowsHTML}
            </tbody>
            <tfoot>
              <tr id="day-totals-footer" class="bg-[#0c1018] border-t-2 border-indigo-500/40">
                ${buildDayTotalsFooterInnerHTML()}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <!-- Right 5 Columns: Tasks & Next-Day Planner + Monthly Graph + Subject Split -->
      <div id="planner-right-sidebar" class="xl:col-span-5 space-y-4">
        ${buildRightSidebarHTML()}
      </div>
    </section>
  `;
}

function buildAllMonthsPageHTML() {
  const summary = getAllMonthsSummary();
  const totalEff = (summary.totalWorked + summary.totalWasted) > 0
    ? Math.round((summary.totalWorked / (summary.totalWorked + summary.totalWasted)) * 100)
    : 100;

  // Gather all dates for all-months subject distribution & consistency heatmap
  const allDates = [];
  MONTHS_CONFIG.forEach(mc => {
    for (let d = 1; d <= mc.days; d++) {
      allDates.push(`${mc.key}-${String(d).padStart(2, '0')}`);
    }
  });
  const allSubjects = getSubjectTotalsForDates(allDates);
  const maxSub = Math.max(1, ...allSubjects.map(s => s.hours));

  // Consistency Heatmap cells grouped by month
  const goal = state.settings.dailyGoalHours || 8;
  const monthHeatBlocks = MONTHS_CONFIG.map(mc => {
    let cells = '';
    for (let d = 1; d <= mc.days; d++) {
      const dt = `${mc.key}-${String(d).padStart(2, '0')}`;
      const t = getDayTotals(dt);
      let bg = 'bg-[#161d2b]';
      if (t.worked >= goal) bg = 'bg-emerald-400';
      else if (t.worked >= goal * 0.7) bg = 'bg-emerald-500/80';
      else if (t.worked >= goal * 0.35) bg = 'bg-emerald-700/80';
      else if (t.worked > 0) bg = 'bg-emerald-900';
      else if (t.wasted > 0) bg = 'bg-rose-800/80';

      const isExamDay = dt === state.settings.examDate;
      cells += `<button onclick="selectDate('${dt}')" title="${dt}: ${t.worked.toFixed(1)}h worked, ${t.wasted.toFixed(1)}h wasted"
        class="w-3.5 h-3.5 rounded-[3px] ${bg} ${isExamDay ? 'ring-2 ring-amber-400' : 'hover:ring-1 hover:ring-white'} transition"></button>`;
    }
    return `
      <div class="bg-[#0e121b] border border-[#1e2638] rounded-xl p-3 space-y-2">
        <div class="flex items-center justify-between">
          <button onclick="switchPage('${mc.key}')" class="text-xs font-bold text-white hover:text-indigo-400">${mc.label}</button>
          <span class="text-[11px] font-mono text-emerald-400">${getMonthStats(mc.key).worked.toFixed(0)}h</span>
        </div>
        <div class="grid grid-cols-7 gap-1">
          ${cells}
        </div>
      </div>
    `;
  }).join('');

  const monthCardsRows = summary.series.map(m => {
    const eff = (m.worked + m.wasted) > 0 ? Math.round((m.worked / (m.worked + m.wasted)) * 100) : 100;
    return `
      <tr onclick="switchPage('${m.key}')" class="border-b border-[#1c2333] hover:bg-[#171e2d] cursor-pointer transition">
        <td class="py-3 px-4 text-xs font-bold text-white">${m.label}</td>
        <td class="py-3 px-4 text-xs font-mono font-bold text-emerald-400">${m.worked.toFixed(2)} hrs</td>
        <td class="py-3 px-4 text-xs font-mono font-semibold text-rose-400">${m.wasted.toFixed(2)} hrs</td>
        <td class="py-3 px-4 text-xs font-mono text-slate-300">${m.loggedDays} / ${m.days} days</td>
        <td class="py-3 px-4 text-xs font-mono text-sky-400">${eff}%</td>
        <td class="py-3 px-4 text-right text-xs text-indigo-400 font-semibold">Open Month →</td>
      </tr>
    `;
  }).join('');

  return `
    <!-- All-Months KPI Summary -->
    <section class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
      <div class="planner-card p-4">
        <div class="text-xs text-slate-400">Cumulative Hours Worked</div>
        <div class="text-2xl font-extrabold font-mono text-emerald-400 mt-1">${summary.totalWorked.toFixed(1)}h</div>
        <div class="text-[11px] text-slate-500 mt-0.5">Target: ${state.settings.totalGoalHours}h by Exam</div>
      </div>
      <div class="planner-card p-4">
        <div class="text-xs text-slate-400">Cumulative Hours Wasted</div>
        <div class="text-2xl font-extrabold font-mono text-rose-400 mt-1">${summary.totalWasted.toFixed(1)}h</div>
        <div class="text-[11px] text-slate-500 mt-0.5">Tracked across all months</div>
      </div>
      <div class="planner-card p-4">
        <div class="text-xs text-slate-400">Overall Focus Efficiency</div>
        <div class="text-2xl font-extrabold font-mono text-sky-400 mt-1">${totalEff}%</div>
        <div class="text-[11px] text-slate-500 mt-0.5">Worked ÷ (Worked + Wasted)</div>
      </div>
      <div class="planner-card p-4">
        <div class="text-xs text-slate-400">Total Active Study Days</div>
        <div class="text-2xl font-extrabold font-mono text-indigo-400 mt-1">${summary.totalLoggedDays} days</div>
        <div class="text-[11px] text-slate-500 mt-0.5">Dec 2026 → Aug 2027</div>
      </div>
    </section>

    <!-- All-Months Master Graph -->
    <section class="planner-card p-4 sm:p-5 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-base font-bold text-white">All-Months Progress Graph (Dec 2026 → Aug 2027)</h2>
          <p class="text-xs text-slate-400">Click any month bar to open its monthly page &amp; 24-hour logs</p>
        </div>
        <div class="flex flex-wrap items-center gap-4 text-xs text-slate-300">
          <span class="flex items-center gap-1.5"><span class="w-3 h-3 rounded-sm bg-emerald-500 inline-block"></span>Monthly Worked</span>
          <span class="flex items-center gap-1.5"><span class="w-3 h-3 rounded-sm bg-rose-500 inline-block"></span>Monthly Wasted</span>
          <span class="flex items-center gap-1.5"><span class="w-3.5 h-0.5 bg-sky-400 inline-block"></span>Cumulative Total Worked (Right Axis)</span>
        </div>
      </div>
      ${renderAllMonthsChartSVG(summary)}
    </section>

    <!-- 9-Month Consistency Grid -->
    <section class="planner-card p-4 sm:p-5 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-sm font-bold text-white">9-Month Study Consistency Map (Click any day square to open)</h2>
        <span class="text-xs text-amber-300">Gold ring = AL Exam Day (${escapeHTML(state.settings.examDate)})</span>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        ${monthHeatBlocks}
      </div>
    </section>

    <!-- Bottom Grid: Month Table + Cumulative Subject Breakdown -->
    <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div class="lg:col-span-8 planner-card overflow-hidden">
        <div class="px-4 py-3 border-b border-[#1e2638] text-sm font-bold text-white">Month-by-Month Summary</div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="bg-[#0c1018] border-b border-[#1e2638] text-[11px] uppercase text-slate-400">
                <th class="py-2.5 px-4">Month</th>
                <th class="py-2.5 px-4 text-emerald-400">Total Worked</th>
                <th class="py-2.5 px-4 text-rose-400">Total Wasted</th>
                <th class="py-2.5 px-4">Days Logged</th>
                <th class="py-2.5 px-4">Efficiency</th>
                <th class="py-2.5 px-4 text-right">Page</th>
              </tr>
            </thead>
            <tbody>${monthCardsRows}</tbody>
          </table>
        </div>
      </div>

      <div class="lg:col-span-4 planner-card p-4 space-y-3">
        <h3 class="text-sm font-bold text-white">Cumulative Hours by Subject</h3>
        <div class="space-y-3">
          ${allSubjects.map(s => {
            const pct = Math.min(100, Math.round((s.hours / maxSub) * 100));
            return `
              <div class="space-y-1">
                <div class="flex justify-between text-xs">
                  <span class="text-slate-300 font-medium">${escapeHTML(s.name)}</span>
                  <span class="font-mono font-bold" style="color:${s.color}">${s.hours.toFixed(1)}h</span>
                </div>
                <div class="w-full h-2 bg-[#0b0e16] rounded-full overflow-hidden">
                  <div class="h-full rounded-full" style="width:${pct}%; background:${s.color}"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </section>
  `;
}

function renderApp() {
  const root = document.getElementById('app');
  if (!root) return;
  const bodyHTML = state.activePage === 'all' ? buildAllMonthsPageHTML() : buildMonthPageHTML();
  root.innerHTML = buildHeaderBannerHTML() + bodyHTML;
  updateSyncBadgeDOM();
}

// Initialize
renderApp();
if (state.settings.sheetUrl) {
  pullFromGoogleSheet();
}
