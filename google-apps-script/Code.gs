/**
 * ============================================================================
 * AL 2027 STUDY TRACKER — GOOGLE SHEETS BACKEND (Code.gs)
 * ============================================================================
 * HOW TO INSTALL (Takes 2 Minutes, 100% Free Forever):
 * 1. Create a new blank Google Sheet at https://sheets.new
 * 2. Click Extensions -> Apps Script
 * 3. Delete any starter code, paste this entire file, and set your SECRET_PASSCODE below.
 * 4. Click "Deploy" (top right) -> "New deployment"
 * 5. Select type: "Web app"
 *    - Execute as: "Me"
 *    - Who has access: "Anyone" (your SECRET_PASSCODE protects your sheet!)
 * 6. Click "Deploy", authorize access, and copy the "Web app URL" (ends in /exec).
 * 7. Open your AL Study Tracker web app -> click "⚙ Sheets & Settings" -> paste URL & Passcode!
 * ============================================================================
 */

// CHANGE THIS to any personal secret phrase you want:
const SECRET_PASSCODE = 'my-al-2027-secret';

const TIME_SLOTS = Array.from({ length: 24 }, (_, idx) => {
  const s = String((idx + 4) % 24).padStart(2, '0');
  const e = String((idx + 5) % 24).padStart(2, '0');
  return s + ':00 - ' + e + ':00';
});

const MONTH_NAMES = {
  '2026-12': 'Dec_2026',
  '2027-01': 'Jan_2027',
  '2027-02': 'Feb_2027',
  '2027-03': 'Mar_2027',
  '2027-04': 'Apr_2027',
  '2027-05': 'May_2027',
  '2027-06': 'Jun_2027',
  '2027-07': 'Jul_2027',
  '2027-08': 'Aug_2027'
};

function doGet() {
  return jsonResponse({
    ok: true,
    service: 'AL 2027 Study Tracker Google Sheets Sync',
    status: 'Online'
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.tryLock(10000);

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: 'Empty request payload' });
    }

    const body = JSON.parse(e.postData.contents);
    if (SECRET_PASSCODE && body.passcode !== SECRET_PASSCODE) {
      return jsonResponse({ ok: false, error: 'Invalid passcode' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    if (body.action === 'sync_pull') {
      const data = readFullStateFromSheet(ss);
      return jsonResponse({ ok: true, data: data });
    }

    if (body.action === 'sync_push' && body.data) {
      writeStateToSheet(ss, body.data, body.changedDate);
      return jsonResponse({ ok: true, syncedAt: new Date().toISOString() });
    }

    return jsonResponse({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Stores each day in its own row in `_AppSyncStore` (avoids 50k cell char limit forever!)
 * AND writes clean, human-readable tables to `Daily_Summary`, `Tasks_Log`, and Monthly Tabs (`Dec_2026`..`Aug_2027`).
 */
function writeStateToSheet(ss, data, changedDate) {
  const store = getOrCreateSheet(ss, '_AppSyncStore', ['Key', 'Type', 'PayloadJSON', 'UpdatedAt'], true);
  const nowStr = new Date().toISOString();

  const existingValues = store.getDataRange().getValues();
  const rowIndexMap = {};
  for (let i = 1; i < existingValues.length; i++) {
    rowIndexMap[String(existingValues[i][0])] = i + 1;
  }

  function upsertRow(key, type, obj) {
    const json = JSON.stringify(obj);
    if (rowIndexMap[key]) {
      store.getRange(rowIndexMap[key], 1, 1, 4).setValues([[key, type, json, nowStr]]);
    } else {
      store.appendRow([key, type, json, nowStr]);
      rowIndexMap[key] = store.getLastRow();
    }
  }

  if (data.settings) {
    upsertRow('SETTINGS', 'settings', data.settings);
  }

  const days = data.days || {};
  Object.keys(days).sort().forEach(function(dt) {
    upsertRow('DAY:' + dt, 'day', days[dt]);
  });

  const tasksByDate = data.tasksByDate || {};
  Object.keys(tasksByDate).sort().forEach(function(dt) {
    upsertRow('TASKS:' + dt, 'tasks', tasksByDate[dt]);
  });

  // Update clean human-readable sheets (great for reading directly or asking Gemini in Sheets!)
  rebuildReadableSummaryAndTasks(ss, days, tasksByDate, data.settings);

  // Update only affected month tab (or all active months if full push)
  const monthsToRefresh = {};
  if (changedDate && MONTH_NAMES[changedDate.slice(0, 7)]) {
    monthsToRefresh[changedDate.slice(0, 7)] = true;
  } else {
    Object.keys(days).forEach(function(dt) {
      const mk = dt.slice(0, 7);
      if (MONTH_NAMES[mk]) monthsToRefresh[mk] = true;
    });
  }

  Object.keys(monthsToRefresh).forEach(function(mk) {
    rebuildReadableMonthSheet(ss, mk, days, data.settings);
  });
}

function readFullStateFromSheet(ss) {
  const store = ss.getSheetByName('_AppSyncStore');
  if (!store || store.getLastRow() < 2) {
    return null;
  }

  const values = store.getDataRange().getValues();
  const result = {
    settings: null,
    days: {},
    tasksByDate: {}
  };

  for (let i = 1; i < values.length; i++) {
    const key = String(values[i][0] || '');
    const type = String(values[i][1] || '');
    const raw = values[i][2];
    if (!key || !raw) continue;

    try {
      const parsed = JSON.parse(raw);
      if (type === 'settings') {
        result.settings = parsed;
      } else if (type === 'day' && key.indexOf('DAY:') === 0) {
        result.days[key.slice(4)] = parsed;
      } else if (type === 'tasks' && key.indexOf('TASKS:') === 0) {
        result.tasksByDate[key.slice(6)] = parsed;
      }
    } catch (e) {
      // Skip malformed row
    }
  }

  return result;
}

function rebuildReadableSummaryAndTasks(ss, days, tasksByDate, settings) {
  const summarySheet = getOrCreateSheet(
    ss,
    'Daily_Summary',
    ['Date', 'Month', 'Hours Worked', 'Hours Wasted', 'Focus Efficiency %', 'Tasks Completed', 'Tasks Pending'],
    false
  );

  const allDatesSet = {};
  Object.keys(days).forEach(function(d) { allDatesSet[d] = true; });
  Object.keys(tasksByDate).forEach(function(d) { allDatesSet[d] = true; });
  const sortedDates = Object.keys(allDatesSet).sort();

  const summaryRows = [];
  sortedDates.forEach(function(dt) {
    const slots = days[dt] || [];
    let worked = 0;
    let wasted = 0;
    for (let i = 0; i < slots.length; i++) {
      worked += Number(slots[i].worked) || 0;
      wasted += Number(slots[i].wasted) || 0;
    }
    const eff = (worked + wasted) > 0 ? Math.round((worked / (worked + wasted)) * 100) : 100;
    const tList = tasksByDate[dt] || [];
    const done = tList.filter(function(t) { return t.done; }).length;
    const pending = tList.length - done;

    if (worked > 0 || wasted > 0 || tList.length > 0) {
      summaryRows.push([dt, dt.slice(0, 7), worked, wasted, eff + '%', done, pending]);
    }
  });

  overwriteSheetBody(summarySheet, 7, summaryRows);

  // Readable Tasks Log
  const tasksSheet = getOrCreateSheet(
    ss,
    'Tasks_Planner',
    ['Date', 'Subject / Tag', 'Task Description', 'Status'],
    false
  );
  const subjectMap = buildSubjectNameMap(settings);
  const taskRows = [];
  Object.keys(tasksByDate).sort().forEach(function(dt) {
    (tasksByDate[dt] || []).forEach(function(t) {
      taskRows.push([
        dt,
        subjectMap[t.tag] || t.tag,
        t.text,
        t.done ? '✓ Completed' : 'Pending'
      ]);
    });
  });
  overwriteSheetBody(tasksSheet, 4, taskRows);
}

function rebuildReadableMonthSheet(ss, monthKey, days, settings) {
  const tabName = MONTH_NAMES[monthKey];
  if (!tabName) return;

  const sheet = getOrCreateSheet(
    ss,
    tabName,
    ['Date', '24h Time Slot', 'Subject / Tag', 'Hours Worked', 'What I Did (Worked)', 'Hours Wasted', 'What I Did (Wasted)'],
    false
  );

  const subjectMap = buildSubjectNameMap(settings);
  const rows = [];

  Object.keys(days).sort().forEach(function(dt) {
    if (dt.indexOf(monthKey) !== 0) return;
    const slots = days[dt] || [];
    let dayWorked = 0;
    let dayWasted = 0;

    for (let i = 0; i < slots.length; i++) {
      const r = slots[i];
      const w = Number(r.worked) || 0;
      const x = Number(r.wasted) || 0;
      dayWorked += w;
      dayWasted += x;

      const hasNote = (r.didWork && r.didWork !== 'Sleeping') || r.didWaste;
      if (w > 0 || x > 0 || hasNote) {
        rows.push([
          dt,
          TIME_SLOTS[i] || '',
          subjectMap[r.tag] || r.tag,
          w,
          r.didWork || '',
          x,
          r.didWaste || ''
        ]);
      }
    }

    if (dayWorked > 0 || dayWasted > 0) {
      rows.push([dt + ' TOTAL', 'End of Day Summary', '—', dayWorked, 'Total Hours Worked', dayWasted, 'Total Hours Wasted']);
    }
  });

  overwriteSheetBody(sheet, 7, rows);
}

function buildSubjectNameMap(settings) {
  const map = {};
  if (settings && settings.subjects) {
    settings.subjects.forEach(function(s) {
      map[s.id] = s.name;
    });
  }
  return map;
}

function getOrCreateSheet(ss, name, headers, hidden) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#131824')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    if (hidden) sheet.hideSheet();
  }
  return sheet;
}

function overwriteSheetBody(sheet, numCols, rows) {
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, numCols).clearContent();
  }
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, numCols).setValues(rows);
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
