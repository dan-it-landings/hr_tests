(function () {
  'use strict';
  const app = document.getElementById('app'), who = document.getElementById('who');
  const API = (window.HR_TESTS || {}).endpoint;
  let state = null, busy = false;

  /* ---------- допоміжне ---------- */
  const mem = {};
  const store = {
    get(k) { try { return localStorage.getItem('hrt:' + k); } catch (e) { return mem[k] || null; } },
    set(k, v) { mem[k] = v; try { localStorage.setItem('hrt:' + k, v); } catch (e) {} },
    del(k) { delete mem[k]; try { localStorage.removeItem('hrt:' + k); } catch (e) {} }
  };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Нерозривний пробіл у числах і перед «грн» та «%».
  const txt = s => esc(s).replace(/(\d) (?=\d|грн|%)/g, '$1\u00a0');
  const $ = s => app.querySelector(s);
  const ERR = {
    bad_email: 'Перевірте адресу пошти.',
    bad_code: 'Код неправильний. Перевірте цифри та спробуйте ще раз.',
    code_expired: 'Код більше не діє. Запросіть новий.',
    mail_limit: 'На сьогодні ліміт листів вичерпано. Спробуйте завтра або напишіть координатору.',
    closed: 'Цей тест зараз закрито.',
    net: 'Немає звʼязку із сервером. Перевірте інтернет і спробуйте ще раз.',
    server: 'Сталася помилка на сервері. Спробуйте ще раз за хвилину.'
  };
  const msg = e => ERR[e] || ERR.server;

  async function api(action, data) {
    try {
      // text/plain: Apps Script не відповідає на попередні запити CORS.
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ action }, data)) });
      return await r.json();
    } catch (e) { return { ok: false, error: 'net' }; }
  }
  function show(html, title) {
    app.innerHTML = html; window.scrollTo(0, 0);
    document.title = (title ? title + ' · ' : '') + 'HR Generalist · DAN.IT';
  }
  function setBusy(btn, on, text) {
    busy = on; if (!btn) return;
    if (on) { btn.dataset.t = btn.textContent; btn.textContent = text; } else if (btn.dataset.t) btn.textContent = btn.dataset.t;
    btn.disabled = on;
  }
  function plural(n, one, few, many) {
    const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? one : a > 1 && a < 5 && (b < 12 || b > 14) ? few : many;
  }

  /* ---------- вхід ---------- */
  function hello(form) {
    who.hidden = true;
    show(`<div class="login"><section class="hello"><h1>Кабінет тестування</h1>
      <p>Курс HR Generalist. Проходьте тести після уроків і стежте за своїм прогресом.</p></section>${form}</div>`, 'Вхід');
  }
  function viewEmail(err) {
    hello(`<form novalidate><h2>Вхід</h2><label class="f" for="em">Пошта, з якою ви навчаєтеся</label>
      <input class="t" id="em" type="email" autocomplete="email" inputmode="email" value="${esc(store.get('email'))}">
      <button class="btn" ${API ? '' : 'disabled'}>Отримати код</button>
      <p class="err" role="alert" ${err ? '' : 'hidden'}>${esc(err)}</p>
      ${API ? '' : '<p class="muted" style="margin-top:14px">Кабінет ще налаштовують. Вхід відкриється згодом.</p>'}</form>`);
    $('form').onsubmit = async e => {
      e.preventDefault(); if (busy || !API) return;
      const email = $('#em').value.trim().toLowerCase(), box = $('.err');
      if (!/^\S+@\S+\.\S+$/.test(email)) { box.textContent = ERR.bad_email; box.hidden = false; $('#em').focus(); return; }
      const b = $('.btn'); setBusy(b, true, 'Надсилаємо…');
      const r = await api('code', { email }); setBusy(b, false);
      if (!r.ok) { box.textContent = msg(r.error); box.hidden = false; return; }
      store.set('email', email); viewCode(email);
    };
  }
  function viewCode(email) {
    hello(`<form novalidate><h2>Введіть код</h2>
      <p class="muted" style="margin-top:12px">Якщо ${esc(email)} є у списку групи, за хвилину на цю пошту прийде код із 6 цифр. Перевірте також папку «Спам».</p>
      <label class="f" for="cd">Код із листа</label>
      <input class="t code" id="cd" inputmode="numeric" autocomplete="one-time-code" maxlength="6">
      <button class="btn">Увійти</button><p class="err" role="alert" hidden></p>
      <button type="button" class="link" id="again" disabled></button>
      <button type="button" class="link" id="other">Змінити пошту</button></form>`);
    const box = $('.err'), again = $('#again'); let left = 60;
    const tick = () => {
      if (!again.isConnected) return clearInterval(timer);
      again.disabled = left > 0; again.textContent = left > 0 ? `Надіслати код ще раз через ${left} с` : 'Надіслати код ще раз'; left--;
    };
    const timer = setInterval(() => { if (left >= 0) tick(); }, 1000); tick();
    again.onclick = async () => { left = 60; tick(); const r = await api('code', { email }); if (!r.ok) { box.textContent = msg(r.error); box.hidden = false; } };
    $('#other').onclick = () => viewEmail();
    $('#cd').focus();
    $('form').onsubmit = async e => {
      e.preventDefault(); if (busy) return;
      const code = $('#cd').value.replace(/\D/g, '');
      if (code.length !== 6) { box.textContent = 'Код складається із 6 цифр.'; box.hidden = false; return; }
      const b = $('.btn'); setBusy(b, true, 'Перевіряємо…');
      const r = await api('login', { email, code }); setBusy(b, false);
      if (!r.ok) { box.textContent = msg(r.error); box.hidden = false; $('#cd').select(); return; }
      store.set('token', r.token); state = r; route();
    };
  }
  function logout(text) { store.del('token'); state = null; if (location.hash) history.replaceState(null, '', location.pathname); viewEmail(text); }
  document.getElementById('logout').onclick = () => logout();

  /* ---------- кабінет ---------- */
  function viewCabinet() {
    const s = state.student, ts = state.tests, done = ts.filter(t => t.passed).length;
    const mods = [...new Set(ts.map(t => t.module))];
    const row = t => `<article class="row"><div class="no">Урок<b>${esc(t.lesson)}</b></div>
      <div><h3>${esc(t.title)}</h3><p class="muted">${t.count} ${plural(t.count, 'питання', 'питання', 'питань')}, прохідний бал ${t.pass} %</p></div>
      <span class="chip ${t.passed ? 'ok' : t.best === null ? '' : 'no'}">${t.passed ? 'Складено, ' + t.best + ' %' : t.best === null ? 'Не пройдено' : 'Не складено, ' + t.best + ' %'}</span>
      <a class="btn small ${t.passed ? 'ghost' : ''}" href="#${esc(t.code)}">${t.best === null ? 'Почати тест' : t.passed ? 'Пройти ще раз' : 'Спробувати ще'}</a></article>`;
    show(`<h1>Вітаємо, ${esc(s.first)}!</h1><p class="lead">Курс HR Generalist${s.group ? ', група ' + esc(s.group) : ''}</p>
      <div class="sum"><b>${done} із ${ts.length}</b><div><p>${plural(ts.length, 'тест', 'тести', 'тестів')} складено</p>
      <div class="bar"><i style="width:${ts.length ? done / ts.length * 100 : 0}%"></i></div></div></div>
      ${ts.length ? mods.map(m => `<section class="mod"><h2>Модуль «${esc(m)}»</h2>${ts.filter(t => t.module === m).sort((a, b) => a.lesson - b.lesson).map(row).join('')}</section>`).join('')
        : '<p class="lead">Відкритих тестів поки немає.</p>'}`, 'Мої тести');
  }

  /* ---------- тест ---------- */
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const newId = () => window.crypto && crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');

  async function viewTest(t) {
    show('<p class="lead">Завантажуємо тест…</p>', t.title);
    let q;
    try { const r = await fetch(`tests/${encodeURIComponent(t.code)}.json`, { cache: 'no-cache' }); if (!r.ok) throw 0; q = await r.json(); }
    catch (e) { show(`<h1>Тест не завантажився</h1><p class="lead">${ERR.net}</p><div class="foot"><a class="btn" href="#">До кабінету</a></div>`); return; }
    if (location.hash.slice(1) !== t.code) return;
    const key = 'draft:' + state.student.last + state.student.first + ':' + t.code;
    let d; try { d = JSON.parse(store.get(key)); } catch (e) {}
    if (!d || !d.id) d = { id: newId(), a: {} };
    const total = q.questions.length;
    show(`<h1>${esc(q.title)}</h1><p class="lead">Урок ${esc(q.lesson)}. ${total} питань, одна правильна відповідь у кожному. Щоб скласти тест, потрібно ${Math.ceil(total * t.pass / 100)} правильних.</p>
      <div class="prog"><span></span><div class="bar"><i></i></div></div>
      <form novalidate>${q.questions.map((x, i) => `<fieldset id="${esc(x.id)}"><legend><small>Питання ${i + 1}</small>${txt(x.t)}</legend>
        ${x.note ? `<p class="note">${txt(x.note)}</p>` : ''}<div class="opts">${shuffle(Object.keys(x.o)).map(k =>
          `<label class="opt"><input type="radio" name="${esc(x.id)}" value="${esc(k)}" ${d.a[x.id] === k ? 'checked' : ''}><span>${txt(x.o[k])}</span></label>`).join('')}</div></fieldset>`).join('')}
      <p class="err" role="alert" hidden></p>
      <div class="foot"><button class="btn">Завершити тест</button><a class="btn ghost" href="#">До кабінету</a></div></form>`, t.title);
    const prog = () => { const n = Object.keys(d.a).length; $('.prog span').textContent = `Відповіді: ${n} із ${total}`; $('.prog i').style.width = n / total * 100 + '%'; };
    prog();
    $('form').onchange = e => { d.a[e.target.name] = e.target.value; e.target.closest('fieldset').classList.remove('miss'); store.set(key, JSON.stringify(d)); prog(); };
    $('form').onsubmit = async e => {
      e.preventDefault(); if (busy) return;
      const box = $('.err'), miss = q.questions.filter(x => !d.a[x.id]);
      app.querySelectorAll('fieldset').forEach(f => f.classList.toggle('miss', !d.a[f.id]));
      if (miss.length) { box.textContent = `Без відповіді: ${miss.length} ${plural(miss.length, 'питання', 'питання', 'питань')}.`; box.hidden = false; document.getElementById(miss[0].id).scrollIntoView({ block: 'center' }); return; }
      const b = $('button.btn'); box.hidden = true; setBusy(b, true, 'Перевіряємо…');
      const r = await api('submit', { token: store.get('token'), test: t.code, attempt: d.id, answers: d.a }); setBusy(b, false);
      if (r.error === 'auth') return logout('Час входу минув. Увійдіть ще раз, ваші відповіді збережено.');
      if (!r.ok) { box.textContent = msg(r.error) + ' Ваші відповіді збережено.'; box.hidden = false; return; }
      store.del(key); t.best = r.best; t.passed = t.best >= t.pass; viewResult(t, q, r);
    };
  }

  function viewResult(t, q, r) {
    const text = Object.fromEntries(q.questions.map(x => [x.id, x.t]));
    show(`<section class="res ${r.passed ? 'ok' : ''}"><h1>${r.passed ? 'Тест складено' : 'Тест поки не складено'}</h1><div class="big">${r.percent} %</div>
      <p>${r.score} із ${r.total} правильних відповідей. Прохідний бал ${r.pass} %.${r.best > r.percent ? ` Ваш найкращий результат ${r.best} %.` : ''}</p></section>
      ${r.wrong.length ? `<section class="mod"><h2>Що повторити</h2><ul class="wrong">${r.wrong.map(w => `<li><b>${txt(text[w.q])}</b><p>${w.why ? txt(w.why) : 'Тема: ' + esc(w.topic)}</p></li>`).join('')}</ul></section>` : ''}
      <div class="foot"><a class="btn" href="#" id="back">До кабінету</a>${r.passed ? '' : '<button class="btn ghost" type="button" id="retry">Спробувати ще</button>'}</div>`, 'Результат');
    const x = $('#retry'); if (x) x.onclick = () => viewTest(t);
  }

  /* ---------- маршрути ---------- */
  async function route() {
    const token = store.get('token');
    if (!API || !token) return viewEmail();
    if (!state) {
      show('<p class="lead">Завантажуємо кабінет…</p>');
      const r = await api('me', { token });
      if (r.error === 'auth') return logout('Час входу минув. Увійдіть ще раз.');
      if (!r.ok) { show(`<h1>Кабінет не завантажився</h1><p class="lead">${msg(r.error)}</p><div class="foot"><button class="btn" id="re">Оновити</button></div>`); $('#re').onclick = route; return; }
      state = r;
    }
    who.hidden = false; document.getElementById('whoName').textContent = state.student.first + ' ' + state.student.last;
    const t = state.tests.find(x => x.code === location.hash.slice(1));
    t ? viewTest(t) : viewCabinet();
  }
  window.addEventListener('hashchange', route);
  route();
})();
