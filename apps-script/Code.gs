/**
 * Кабінет тестування HR Generalist, DAN.IT Education.
 * Скрипт живе в Google-таблиці з результатами. Публікує його office@dan-it.com.ua:
 * з цієї ж скриньки студенти отримують коди.
 *
 * У коді немає ключів, паролів і персональних даних: усе це лише в таблиці.
 */
const S = { students: 'Студенти', tests: 'Тести', keys: 'Ключі', summary: 'Зведення' };
const RESULT_HEAD = ['Дата', 'Пошта', 'Прізвище', 'Імʼя', 'Група', 'Спроба', 'Правильних', 'Усього', '%', 'Складено'];
const SUMMARY_HEAD = ['Пошта', 'Прізвище', 'Імʼя', 'Група', 'Складено тестів'];
const CODE_MINUTES = 10, CODE_TRIES = 5, CODES_PER_HOUR = 5, SESSION_DAYS = 30;
const TZ = 'Europe/Kyiv';

/* ---------- Меню та підготовка ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Тести HR')
    .addItem('Підготувати таблицю', 'setup')
    .addItem('Перебудувати зведення', 'rebuildSummary')
    .addToUi();
}

/** Перший запуск: дає скрипту дозволи, створює закладки тестів і секрет для входу. */
function setup() {
  secret_();
  tests_().forEach(function (t) { resultSheet_(t); });
  rebuildSummary();
  console.log('Готово. Залишок листів на сьогодні: ' + MailApp.getRemainingDailyQuota());
}

/* ---------- Запити зі сторінки ---------- */

function doGet() { return json_({ ok: true, service: 'hr_tests' }); }

function doPost(e) {
  try {
    const b = JSON.parse(e.postData.contents);
    const actions = { code: requestCode_, login: login_, me: me_, submit: submit_ };
    if (!Object.prototype.hasOwnProperty.call(actions, b.action)) return json_({ ok: false, error: 'bad_request' });
    return json_(actions[b.action](b));
  } catch (err) {
    console.error(err && err.stack || err);
    return json_({ ok: false, error: 'server' });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Вхід за кодом ---------- */

function requestCode_(b) {
  const email = email_(b.email);
  if (!email) return { ok: false, error: 'bad_email' };
  return locked_(function () {
    const cache = CacheService.getScriptCache();
    // Однакова відповідь для всіх адрес: сторінка не повідомляє, хто є у списку.
    const same = { ok: true };
    const st = student_(email);
    if (!st) return same;
    if (cache.get('wait:' + email)) return same;
    const sent = Number(cache.get('sent:' + email) || 0);
    if (sent >= CODES_PER_HOUR) return same;
    if (MailApp.getRemainingDailyQuota() < 1) return { ok: false, error: 'mail_limit' };

    const code = newCode_();
    cache.put('code:' + email, JSON.stringify({ h: sign_('code|' + email + '|' + code), n: 0 }), CODE_MINUTES * 60);
    cache.put('wait:' + email, '1', 60);
    cache.put('sent:' + email, String(sent + 1), 3600);
    MailApp.sendEmail({
      to: email,
      name: 'DAN.IT Education',
      subject: 'Код для входу: ' + code,
      body: 'Добрий день, ' + st.first + '!\n\nВаш код для входу в кабінет тестування: ' + code +
        '\nКод діє ' + CODE_MINUTES + ' хвилин.\n\nЯкщо ви не запитували код, просто не зважайте на цей лист.\n\nDAN.IT Education',
      htmlBody: '<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#212121">' +
        '<p>Добрий день, ' + esc_(st.first) + '!</p><p>Ваш код для входу в кабінет тестування:</p>' +
        '<p style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:16px 0">' + code + '</p>' +
        '<p>Код діє ' + CODE_MINUTES + ' хвилин.</p>' +
        '<p style="color:#646464">Якщо ви не запитували код, просто не зважайте на цей лист.</p><p>DAN.IT Education</p></div>'
    });
    return same;
  });
}

function login_(b) {
  const email = email_(b.email), code = String(b.code || '').replace(/\D/g, '');
  if (!email || code.length !== 6) return { ok: false, error: 'bad_code' };
  return locked_(function () {
    const cache = CacheService.getScriptCache(), key = 'code:' + email;
    const saved = JSON.parse(cache.get(key) || 'null');
    if (!saved) return { ok: false, error: 'code_expired' };
    if (saved.h !== sign_('code|' + email + '|' + code)) {
      saved.n++;
      if (saved.n >= CODE_TRIES) { cache.remove(key); return { ok: false, error: 'code_expired' }; }
      cache.put(key, JSON.stringify(saved), CODE_MINUTES * 60);
      return { ok: false, error: 'bad_code' };
    }
    cache.remove(key);
    const st = student_(email);
    if (!st) return { ok: false, error: 'auth' };
    const exp = Date.now() + SESSION_DAYS * 864e5;
    const token = Utilities.base64EncodeWebSafe(email + '|' + exp) + '.' + sign_('session|' + email + '|' + exp);
    return Object.assign({ token: token }, cabinet_(st));
  });
}

/** Повертає студента за токеном або null. Закритий доступ у «Студенти» діє одразу. */
function session_(token) {
  const p = String(token || '').split('.');
  if (p.length !== 2) return null;
  let raw;
  try { raw = Utilities.newBlob(Utilities.base64DecodeWebSafe(p[0])).getDataAsString().split('|'); } catch (e) { return null; }
  if (raw.length !== 2 || !(Number(raw[1]) > Date.now())) return null;
  if (p[1] !== sign_('session|' + raw[0] + '|' + raw[1])) return null;
  return student_(raw[0]);
}

/* ---------- Кабінет і тест ---------- */

function me_(b) {
  const st = session_(b.token);
  return st ? cabinet_(st) : { ok: false, error: 'auth' };
}

function cabinet_(st) {
  const best = best_(st.email);
  return {
    ok: true,
    student: { first: st.first, last: st.last, group: st.group },
    tests: tests_().filter(function (t) { return t.open; }).map(function (t) {
      const v = best[t.code];
      return { code: t.code, module: t.module, lesson: t.lesson, title: t.title, count: t.count, pass: t.pass,
        best: v === undefined ? null : v, passed: v !== undefined && v >= t.pass };
    })
  };
}

function submit_(b) {
  const st = session_(b.token);
  if (!st) return { ok: false, error: 'auth' };
  const t = tests_().filter(function (x) { return x.open && x.code === b.test; })[0];
  if (!t) return { ok: false, error: 'closed' };
  const id = String(b.attempt || '');
  if (!/^[a-z0-9-]{16,64}$/i.test(id)) return { ok: false, error: 'bad_request' };

  const keys = rows_(S.keys).filter(function (r) { return String(r[0]).trim() === t.code; });
  if (!keys.length) throw new Error('Немає ключів для ' + t.code);
  const a = b.answers || {}, wrong = [], marks = [];
  keys.forEach(function (k) {
    const q = String(k[1]).trim();
    const ok = String(a[q] || '').toLowerCase() === String(k[2]).trim().toLowerCase();
    marks.push(ok ? '✓' : '✗');
    if (!ok) wrong.push({ q: q, topic: String(k[3]), why: String(k[4]) });
  });
  const total = keys.length, score = total - wrong.length;
  const percent = Math.round(score / total * 100), passed = percent >= t.pass;

  return locked_(function () {
    const sh = resultSheet_(t), idCol = RESULT_HEAD.length + total + 1;
    const last = sh.getLastRow();
    const old = last > 1 ? sh.getRange(2, 1, last - 1, idCol).getValues() : [];
    const repeated = old.some(function (r) { return r[idCol - 1] === id; });
    if (!repeated) {
      const n = old.filter(function (r) { return email_(r[1]) === st.email; }).length + 1;
      const row = [Utilities.formatDate(new Date(), TZ, 'dd.MM.yyyy HH:mm'), st.email, st.last, st.first, st.group,
        n, score, total, percent, passed ? 'так' : 'ні'].concat(marks, [id]);
      fit_(sh, last + 1, row.length);
      sh.getRange(last + 1, 1, 1, row.length).setValues([row]);
      saveBest_(st, t, percent);
      SpreadsheetApp.flush();
    }
    // Пояснення видно лише після складання, щоб повторна спроба лишалася перевіркою знань.
    return { ok: true, score: score, total: total, percent: percent, pass: t.pass, passed: passed,
      best: best_(st.email)[t.code],
      wrong: wrong.map(function (w) { return passed ? w : { q: w.q, topic: w.topic }; }) };
  });
}

/* ---------- Таблиця ---------- */

function sheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('Немає закладки «' + name + '»');
  return sh;
}

function rows_(name) {
  const v = sheet_(name).getDataRange().getValues();
  return v.slice(1).filter(function (r) { return String(r[0]).trim() !== ''; });
}

function students_() {
  return rows_(S.students).map(function (r) {
    return { email: email_(r[0]), last: String(r[1]).trim(), first: String(r[2]).trim(), group: String(r[3]).trim(),
      open: String(r[4]).trim().toLowerCase() !== 'ні' };
  }).filter(function (s) { return s.email; });
}

function student_(email) {
  return students_().filter(function (s) { return s.open && s.email === email; })[0] || null;
}

function tests_() {
  return rows_(S.tests).map(function (r) {
    return { code: String(r[0]).trim(), module: String(r[1]).trim(), lesson: Number(r[2]), title: String(r[3]).trim(),
      count: Number(r[4]), pass: Number(r[5]), open: String(r[6]).trim().toLowerCase() === 'відкрито' };
  });
}

function resultSheet_(t) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(t.code);
  if (sh) return sh;
  sh = ss.insertSheet(t.code, ss.getNumSheets());
  const head = RESULT_HEAD.slice();
  for (let i = 1; i <= t.count; i++) head.push('П' + i);
  head.push('ID спроби');
  fit_(sh, 1, head.length);
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#EDEDF9');
  sh.getRange('A:A').setNumberFormat('@');
  sh.setFrozenRows(1);
  return sh;
}

/** Додає рядки й стовпці, якщо аркуш замалий: інакше запис за його межі дає помилку. */
function fit_(sh, rows, cols) {
  if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows() + 200);
  if (sh.getMaxColumns() < cols) sh.insertColumnsAfter(sh.getMaxColumns(), cols - sh.getMaxColumns());
}

/** Найкращі результати студента: { 'HR-10': 83, … } */
function best_(email) {
  const v = sheet_(S.summary).getDataRange().getValues(), out = {};
  const row = v.slice(1).filter(function (r) { return email_(r[0]) === email; })[0];
  if (row) for (let c = SUMMARY_HEAD.length; c < v[0].length; c++) if (v[0][c] && row[c] !== '') out[String(v[0][c])] = Number(row[c]);
  return out;
}

function saveBest_(st, t, percent) {
  const sh = sheet_(S.summary), v = sh.getDataRange().getValues();
  let c = v[0].indexOf(t.code);
  if (c < 0) { c = Math.max(SUMMARY_HEAD.length, v[0].length); fit_(sh, 1, c + 1); sh.getRange(1, c + 1).setValue(t.code).setFontWeight('bold').setBackground('#EDEDF9'); }
  let r = -1;
  for (let i = 1; i < v.length; i++) if (email_(v[i][0]) === st.email) { r = i; break; }
  if (r < 0) { r = v.length; fit_(sh, r + 1, 5); sh.getRange(r + 1, 1, 1, 5).setValues([[st.email, st.last, st.first, st.group, 0]]); }
  const was = v[r] ? v[r][c] : '';
  if (was === undefined || was === '' || Number(was) < percent) sh.getRange(r + 1, c + 1).setValue(percent);
  SpreadsheetApp.flush();
  const best = best_(st.email);
  sh.getRange(r + 1, 5).setValue(tests_().filter(function (x) { return best[x.code] >= x.pass; }).length);
}

/** Збирає «Зведення» заново з усіх закладок тестів. Потрібно після ручних змін. */
function rebuildSummary() {
  return locked_(function () {
    const ss = SpreadsheetApp.getActive(), sh = sheet_(S.summary), ts = tests_(), best = {};
    ts.forEach(function (t) {
      const rs = ss.getSheetByName(t.code);
      if (!rs || rs.getLastRow() < 2) return;
      rs.getRange(2, 1, rs.getLastRow() - 1, RESULT_HEAD.length).getValues().forEach(function (r) {
        const e = email_(r[1]); if (!e) return;
        best[e] = best[e] || {};
        best[e][t.code] = Math.max(best[e][t.code] === undefined ? 0 : best[e][t.code], Number(r[8]));
      });
    });
    const head = SUMMARY_HEAD.concat(ts.map(function (t) { return t.code; }));
    const out = [head].concat(students_().map(function (s) {
      const b = best[s.email] || {};
      return [s.email, s.last, s.first, s.group, ts.filter(function (t) { return b[t.code] >= t.pass; }).length]
        .concat(ts.map(function (t) { return b[t.code] === undefined ? '' : b[t.code]; }));
    }));
    sh.clearContents();
    fit_(sh, out.length, head.length);
    sh.getRange(1, 1, out.length, head.length).setValues(out);
    sh.getRange(1, 1, 1, head.length).setFontWeight('bold').setBackground('#EDEDF9');
    SpreadsheetApp.flush();
  });
}

/* ---------- Допоміжне ---------- */

function email_(v) {
  const s = String(v || '').trim().toLowerCase();
  return /^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/.test(s) && s.length <= 120 ? s : '';
}

function esc_(s) {
  return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
}

function secret_() {
  const p = PropertiesService.getScriptProperties();
  let s = p.getProperty('SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('SECRET', s); }
  return s;
}

function sign_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, secret_(), Utilities.Charset.UTF_8));
}

function newCode_() {
  // UUID дає криптографічно випадкові біти, на відміну від Math.random.
  const n = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 8), 16);
  return ('000000' + (n % 1000000)).slice(-6);
}

function locked_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
