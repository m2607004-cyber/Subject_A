"use strict";

/* ---------- データ ---------- */
const FIELDS = { T: "テクノロジ系", M: "マネジメント系", S: "ストラテジ系" };
const CHOICES = ["ア", "イ", "ウ", "エ"];
const STORE_KEY = "fe-kamoku-a-v1";

let DB = null;          // exams.json
let ALL = [];           // 全問題のフラットな配列
let BY_ID = {};         // qid -> question
let session = null;     // 進行中の演習

const qid = (e, n) => `${e}/${n}`;

async function loadData() {
  const res = await fetch("data/exams.json");
  DB = await res.json();
  for (const ex of DB.exams) {
    for (const q of ex.questions) {
      const item = { ...q, exam: ex.id, examLabel: ex.label, id: qid(ex.id, q.n), img: `img/${ex.id}/${String(q.n).padStart(2, "0")}.png` };
      ALL.push(item);
      BY_ID[item.id] = item;
    }
  }
}

/* ---------- 学習履歴（この端末のブラウザに保存） ---------- */
function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && s.attempts && s.sessions) return s;
  } catch (e) { /* 使えない環境では保存しない */ }
  return { attempts: {}, sessions: [] };
}
let STORE = loadStore();
function saveStore() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(STORE)); } catch (e) { /* ignore */ }
}
function recordAnswer(id, ok) {
  (STORE.attempts[id] = STORE.attempts[id] || []).push({ t: Date.now(), ok });
  saveStore();
}
const lastResult = (id) => { const a = STORE.attempts[id]; return a && a.length ? a[a.length - 1].ok : null; };
const wrongIds = () => ALL.filter((q) => lastResult(q.id) === false).map((q) => q.id);

/* ---------- 便利関数 ---------- */
const $app = () => document.getElementById("app");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function parseHash() {
  const h = location.hash.replace(/^#/, "") || "/";
  const [path, qs] = h.split("?");
  return { path, params: new URLSearchParams(qs || "") };
}
function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
const fieldTag = (q) => `<span class="tag ${q.field}">${FIELDS[q.field]}${q.fieldGuessed ? "（推定）" : ""}</span>`;

/* ---------- 画面: ホーム ---------- */
function viewHome() {
  const answered = Object.keys(STORE.attempts).length;
  const tries = Object.values(STORE.attempts).flat();
  const okCount = tries.filter((a) => a.ok).length;
  const wrong = wrongIds().length;
  $app().innerHTML = `
    <h1>科目A 過去問ドリル</h1>
    <p class="muted small">IPAが公開している科目A免除試験（修了試験）の過去問 ${ALL.length}問・${DB.exams.length}回分から出題します。</p>
    <div class="stats">
      <div class="card stat"><b>${answered}</b><span>解いた問題</span></div>
      <div class="card stat"><b>${pct(okCount, tries.length)}%</b><span>正答率</span></div>
      <div class="card stat"><b>${wrong}</b><span>復習待ち</span></div>
    </div>

    <h2>ランダム演習</h2>
    <div class="card">
      <div class="row" style="margin-bottom:10px">
        <label class="opt">問題数
          <select id="n">${[10, 20, 30, 60].map((n) => `<option ${n === 20 ? "selected" : ""}>${n}</option>`).join("")}</select>
        </label>
        <label class="opt">範囲
          <select id="range">
            <option value="all">全回</option>
            <option value="60">60問形式の回（2023年〜）</option>
            <option value="80">80問形式の回（〜2023年1月）</option>
          </select>
        </label>
      </div>
      <div class="row" style="margin-bottom:12px">
        ${Object.entries(FIELDS).map(([k, v]) => `<label class="opt"><input type="checkbox" class="fld" value="${k}" checked> ${v}</label>`).join("")}
        <label class="opt"><input type="checkbox" id="unseen"> 未回答の問題だけ</label>
      </div>
      <div class="row">
        <button class="btn primary" id="go">演習を始める</button>
        <button class="btn" id="review" ${wrong ? "" : "disabled"}>間違えた問題を復習（${wrong}問）</button>
      </div>
    </div>

    <h2>試験回を選んで本番形式で解く</h2>
    <div class="list">
      ${DB.exams.slice(0, 5).map(examItem).join("")}
    </div>
    <p><a href="#/exams">すべての試験回（${DB.exams.length}回）を見る →</a></p>
  `;
  document.getElementById("go").onclick = () => {
    const n = document.getElementById("n").value;
    const range = document.getElementById("range").value;
    const f = [...document.querySelectorAll(".fld:checked")].map((x) => x.value).join("");
    const unseen = document.getElementById("unseen").checked ? 1 : 0;
    location.hash = `#/session?mode=random&n=${n}&range=${range}&field=${f}&unseen=${unseen}`;
  };
  document.getElementById("review").onclick = () => { location.hash = "#/session?mode=review"; };
}

function examBest(id) {
  const s = STORE.sessions.filter((x) => x.mode === "exam" && x.target === id);
  return s.length ? Math.max(...s.map((x) => pct(x.correct, x.total))) : null;
}
function examItem(ex) {
  const best = examBest(ex.id);
  return `<a class="card item" href="#/session?mode=exam&target=${ex.id}">
      <span><b>${esc(ex.label)}</b> <span class="muted small">${ex.count}問</span></span>
      <span class="small ${best === null ? "muted" : ""}">${best === null ? "未挑戦" : `最高 ${best}%`}</span>
    </a>`;
}

/* ---------- 画面: 試験回一覧 ---------- */
function viewExams() {
  const years = {};
  for (const ex of DB.exams) (years[ex.id.slice(0, 4)] = years[ex.id.slice(0, 4)] || []).push(ex);
  $app().innerHTML = `
    <h1>試験回</h1>
    <p class="muted small">本番形式では解き終わってからまとめて採点します。合格基準は ${"60問中36問以上 / 80問中48問以上"}。</p>
    ${Object.keys(years).sort().reverse().map((y) => `<h2>${y}年</h2><div class="list">${years[y].map(examItem).join("")}</div>`).join("")}
  `;
}

/* ---------- 演習の開始 ---------- */
function startSession(params) {
  const mode = params.get("mode") || "random";
  let qs = [];
  let title = "";
  let examMode = false;
  let exam = null;
  if (mode === "exam") {
    exam = DB.exams.find((e) => e.id === params.get("target"));
    if (!exam) return null;
    qs = ALL.filter((q) => q.exam === exam.id);
    title = `${exam.label} 本番形式`;
    examMode = true;
  } else if (mode === "review") {
    qs = shuffle(wrongIds().map((id) => BY_ID[id]));
    title = "間違えた問題の復習";
  } else if (mode === "ids") {
    qs = (params.get("ids") || "").split(",").map((id) => BY_ID[id]).filter(Boolean);
    title = "選んだ問題の演習";
  } else {
    const n = parseInt(params.get("n") || "20", 10);
    const fields = (params.get("field") || "TMS").split("");
    const range = params.get("range") || "all";
    const counts = Object.fromEntries(DB.exams.map((e) => [e.id, e.count]));
    let pool = ALL.filter((q) => fields.includes(q.field));
    if (range !== "all") pool = pool.filter((q) => String(counts[q.exam]) === range);
    if (params.get("unseen") === "1") pool = pool.filter((q) => !STORE.attempts[q.id]);
    qs = shuffle(pool).slice(0, n);
    title = "ランダム演習";
  }
  if (!qs.length) return { empty: true };
  return {
    key: location.hash, mode, title, examMode, exam, qs,
    picks: new Array(qs.length).fill(null), idx: 0, started: Date.now(), done: false,
  };
}

/* ---------- 画面: 出題 ---------- */
let timer = null;
function viewSession(params) {
  if (!session || session.key !== location.hash || session.done) session = startSession(params);
  if (!session) { $app().innerHTML = `<p>試験回が見つかりませんでした。</p><p><a href="#/exams">試験回一覧へ</a></p>`; return; }
  if (session.empty) { session = null; $app().innerHTML = `<p>条件に合う問題がありませんでした。</p><p><a href="#/">ホームへ</a></p>`; return; }
  renderQuestion();
}

function renderQuestion() {
  const s = session;
  const q = s.qs[s.idx];
  const pick = s.picks[s.idx];
  const answered = pick !== null;
  const reveal = answered && !s.examMode;
  const done = s.picks.filter((p) => p !== null).length;

  const btn = (c, i) => {
    let cls = "choice";
    if (reveal) cls += c === q.answer ? " correct" : c === pick ? " wrong" : "";
    else if (c === pick) cls += " picked";
    return `<button class="${cls}" data-c="${c}" ${reveal ? "disabled" : ""} title="キー ${i + 1}">${c}</button>`;
  };

  $app().innerHTML = `
    <div class="spread">
      <div><b>${esc(s.title)}</b> <span class="muted small">${s.idx + 1} / ${s.qs.length}</span></div>
      <div class="small muted">${s.examMode ? `経過 <span id="clock">${fmtTime(Date.now() - s.started)}</span>` : ""}</div>
    </div>
    <div class="progress"><div style="width:${pct(done, s.qs.length)}%"></div></div>
    <div class="spread small" style="margin-bottom:8px">
      <span class="muted">${esc(q.examLabel)} 問${q.n}</span>
      ${fieldTag(q)}
    </div>
    <div class="card qcard"><img class="qimg" src="${q.img}" alt="${esc(q.examLabel)} 問${q.n}"></div>
    <div class="choices">${CHOICES.map(btn).join("")}</div>
    ${reveal ? `<p class="verdict ${pick === q.answer ? "ok" : "ng"}">${pick === q.answer ? "正解！" : `不正解… 正解は「${q.answer}」`}</p>` : ""}
    <div class="spread">
      <button class="btn" id="prev" ${s.idx === 0 ? "disabled" : ""}>← 前へ</button>
      <span class="kbd">キー: 1〜4 で解答 / ← → で移動</span>
      ${s.idx < s.qs.length - 1
        ? `<button class="btn ${answered ? "primary" : ""}" id="next">次へ →</button>`
        : `<button class="btn primary" id="finish">${s.examMode ? "採点する" : "結果を見る"}</button>`}
    </div>
    ${s.examMode ? `<h2>問題一覧</h2><div class="dots">${s.qs.map((x, i) =>
      `<span class="dot ${i === s.idx ? "cur" : ""}" data-i="${i}" style="${s.picks[i] !== null ? "background:var(--accent-soft)" : ""}">${x.n}</span>`).join("")}</div>` : ""}
  `;
  document.querySelectorAll(".choice").forEach((b) => (b.onclick = () => answer(b.dataset.c)));
  const go = (d) => { s.idx = Math.min(s.qs.length - 1, Math.max(0, s.idx + d)); renderQuestion(); window.scrollTo(0, 0); };
  document.getElementById("prev").onclick = () => go(-1);
  const next = document.getElementById("next");
  if (next) next.onclick = () => go(1);
  const fin = document.getElementById("finish");
  if (fin) fin.onclick = finish;
  document.querySelectorAll(".dot[data-i]").forEach((d) => (d.onclick = () => { s.idx = +d.dataset.i; renderQuestion(); }));

  clearInterval(timer);
  if (s.examMode) timer = setInterval(() => { const c = document.getElementById("clock"); if (c) c.textContent = fmtTime(Date.now() - s.started); else clearInterval(timer); }, 1000);
}

function answer(c) {
  const s = session;
  if (!s.examMode && s.picks[s.idx] !== null) return;
  s.picks[s.idx] = c;
  if (!s.examMode) recordAnswer(s.qs[s.idx].id, c === s.qs[s.idx].answer);
  if (s.examMode && s.idx < s.qs.length - 1) { s.idx++; window.scrollTo(0, 0); }
  renderQuestion();
}

function finish() {
  const s = session;
  const left = s.picks.filter((p) => p === null).length;
  if (s.examMode && left && !confirm(`未回答が ${left} 問あります。採点しますか？`)) return;
  if (s.examMode) s.qs.forEach((q, i) => recordAnswer(q.id, s.picks[i] === q.answer));
  const correct = s.qs.filter((q, i) => s.picks[i] === q.answer).length;
  s.result = { correct, total: s.qs.length, time: Date.now() - s.started };
  STORE.sessions.push({ t: Date.now(), mode: s.mode, target: s.exam ? s.exam.id : null, correct, total: s.qs.length, time: s.result.time });
  saveStore();
  s.done = true;
  clearInterval(timer);
  location.hash = "#/result";
}

/* ---------- 画面: 結果 ---------- */
function viewResult() {
  const s = session;
  if (!s || !s.result) { location.hash = "#/"; return; }
  const { correct, total, time } = s.result;
  const passLine = s.exam ? s.exam.passLine : null;
  const byField = {};
  s.qs.forEach((q, i) => {
    const f = (byField[q.field] = byField[q.field] || { ok: 0, n: 0 });
    f.n++; if (s.picks[i] === q.answer) f.ok++;
  });
  const wrongList = s.qs.map((q, i) => ({ q, p: s.picks[i] })).filter((x) => x.p !== x.q.answer);
  $app().innerHTML = `
    <h1>結果</h1>
    <div class="card">
      <div class="spread">
        <div><b style="font-size:30px">${correct}</b> / ${total} 問正解（${pct(correct, total)}%）</div>
        ${passLine ? `<div class="verdict ${correct >= passLine ? "ok" : "ng"}">${correct >= passLine ? "合格ライン到達" : `合格まであと ${passLine - correct} 問`}</div>` : ""}
      </div>
      <p class="muted small">${esc(s.title)} ・ 所要時間 ${fmtTime(time)}${passLine ? ` ・ 合格基準 ${passLine}問以上` : ""}</p>
      <table class="table">
        ${Object.entries(byField).map(([k, v]) => `<tr><td>${FIELDS[k]}</td><td>${v.ok} / ${v.n}</td><td style="width:45%"><div class="bar"><div style="width:${pct(v.ok, v.n)}%;background:var(--${k})"></div></div></td></tr>`).join("")}
      </table>
    </div>
    <div class="row" style="margin:14px 0">
      ${wrongList.length ? `<a class="btn primary" href="#/session?mode=ids&ids=${wrongList.map((x) => x.q.id).join(",")}">間違えた ${wrongList.length} 問を解き直す</a>` : ""}
      <a class="btn" href="#/">ホームへ</a>
    </div>
    <h2>解答一覧</h2>
    <table class="table">
      <tr><th>問題</th><th>あなた</th><th>正解</th><th></th></tr>
      ${s.qs.map((q, i) => `<tr>
        <td>${s.examMode ? "" : esc(q.examLabel) + " "}問${q.n}</td>
        <td>${s.picks[i] || "—"}</td><td>${q.answer}</td>
        <td>${s.picks[i] === q.answer ? '<span class="mark">○</span>' : '<span class="mark ng">×</span>'}
          <a class="small" href="#/q?id=${q.id}">問題を見る</a></td></tr>`).join("")}
    </table>
  `;
}

/* ---------- 画面: 1問表示 ---------- */
function viewQuestion(params) {
  const q = BY_ID[params.get("id")];
  if (!q) { location.hash = "#/"; return; }
  const hist = STORE.attempts[q.id] || [];
  $app().innerHTML = `
    <p><a href="javascript:history.back()">← 戻る</a></p>
    <div class="spread small" style="margin-bottom:8px"><span class="muted">${esc(q.examLabel)} 問${q.n}</span>${fieldTag(q)}</div>
    <div class="card qcard"><img class="qimg" src="${q.img}" alt=""></div>
    <p>正解：<b>${q.answer}</b>　<span class="muted small">これまで ${hist.length} 回解答・${hist.filter((a) => a.ok).length} 回正解</span></p>
  `;
}

/* ---------- 画面: 成績 ---------- */
function viewStats() {
  const f = {};
  for (const q of ALL) {
    const r = (f[q.field] = f[q.field] || { total: 0, seen: 0, ok: 0 });
    r.total++;
    const last = lastResult(q.id);
    if (last !== null) { r.seen++; if (last) r.ok++; }
  }
  const recent = STORE.sessions.slice(-15).reverse();
  $app().innerHTML = `
    <h1>成績</h1>
    <p class="muted small">学習履歴はこのブラウザだけに保存されます（別の端末やブラウザとは共有されません）。</p>
    <h2>分野別（最後に解いた結果）</h2>
    <div class="card"><table class="table">
      <tr><th>分野</th><th>解いた</th><th>正答率</th><th></th></tr>
      ${Object.entries(FIELDS).map(([k, v]) => { const r = f[k] || { total: 0, seen: 0, ok: 0 }; return `<tr><td>${v}</td><td>${r.seen} / ${r.total}</td><td>${pct(r.ok, r.seen)}%</td>
        <td style="width:35%"><div class="bar"><div style="width:${pct(r.ok, r.seen)}%;background:var(--${k})"></div></div></td></tr>`; }).join("")}
    </table></div>
    <h2>最近の演習</h2>
    ${recent.length ? `<div class="card"><table class="table">
      <tr><th>日時</th><th>内容</th><th>得点</th></tr>
      ${recent.map((x) => `<tr><td class="small">${new Date(x.t).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
        <td>${x.mode === "exam" ? esc((DB.exams.find((e) => e.id === x.target) || {}).label || x.target) : x.mode === "review" ? "復習" : "ランダム"}</td>
        <td>${x.correct} / ${x.total}（${pct(x.correct, x.total)}%）</td></tr>`).join("")}
    </table></div>` : `<p class="muted">まだ記録がありません。</p>`}
    <h2>データ</h2>
    <div class="row">
      <button class="btn" id="export">履歴を書き出す</button>
      <label class="btn">履歴を読み込む<input type="file" id="import" accept="application/json" hidden></label>
      <button class="btn" id="reset">履歴を消す</button>
    </div>
    <p class="muted small">学校と家など別の端末で続きをやるときは、書き出したファイルをもう一方で読み込んでください。</p>
  `;
  document.getElementById("export").onclick = () => {
    const blob = new Blob([JSON.stringify(STORE)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `kamoku-a-history-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  document.getElementById("import").onchange = async (e) => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      if (!data.attempts || !data.sessions) throw new Error();
      for (const [id, arr] of Object.entries(data.attempts)) {
        const cur = STORE.attempts[id] || [];
        const seen = new Set(cur.map((a) => a.t));
        STORE.attempts[id] = cur.concat(arr.filter((a) => !seen.has(a.t))).sort((a, b) => a.t - b.t);
      }
      const ts = new Set(STORE.sessions.map((s) => s.t));
      STORE.sessions = STORE.sessions.concat(data.sessions.filter((s) => !ts.has(s.t))).sort((a, b) => a.t - b.t);
      saveStore();
      viewStats();
    } catch (err) { alert("読み込めないファイルでした。"); }
  };
  document.getElementById("reset").onclick = () => {
    if (confirm("学習履歴をすべて消しますか？")) { STORE = { attempts: {}, sessions: [] }; saveStore(); viewStats(); }
  };
}

/* ---------- ルーター ---------- */
function route() {
  clearInterval(timer);
  const { path, params } = parseHash();
  if (path === "/session") return viewSession(params);
  if (path === "/result") return viewResult();
  if (path === "/exams") return viewExams();
  if (path === "/stats") return viewStats();
  if (path === "/q") return viewQuestion(params);
  return viewHome();
}

document.addEventListener("keydown", (e) => {
  if (!session || parseHash().path !== "/session" || e.target.tagName === "SELECT") return;
  if (e.key >= "1" && e.key <= "4") answer(CHOICES[+e.key - 1]);
  else if (e.key === "ArrowRight" || e.key === "Enter") document.getElementById("next")?.click();
  else if (e.key === "ArrowLeft") document.getElementById("prev")?.click();
});

window.addEventListener("hashchange", route);
loadData().then(route).catch(() => {
  $app().innerHTML = `<p>問題データを読み込めませんでした。<code>python tools/extract.py</code> でデータを作成してから、サーバー経由で開いてください。</p>`;
});
