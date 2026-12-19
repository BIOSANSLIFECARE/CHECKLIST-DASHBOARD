
// API_URL is defined in config.js

const STORAGE_KEY = "globalChecklistUrls";
const CACHE_KEY = "globalChecklistCache";

// CACHE (taaki dobara login par tasks turant dikhein)
function cacheId() {
  return (currentEmail || "").toLowerCase() + "|" +
    JSON.stringify(selectedUrls);
}

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    return c && c.id === cacheId() ? c.result : null;
  } catch (e) {
    return null;
  }
}

function writeCache(result) {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ id: cacheId(), result: result })
    );
  } catch (e) {}
}

let selectedUrls = [];
let currentName = "";
let currentEmail = "";
let currentTasks = [];
let currentFilter = "All";
let lastResult = null;

// MESSAGE
function showMessage(id, message, success = false) {
  const element = document.getElementById(id);
  element.textContent = message;
  element.classList.toggle("success", success);
}

// LOAD SAVED URLS
function loadSavedUrls() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(STORAGE_KEY) || "[]"
    );

    selectedUrls =
      Array.isArray(saved) && saved.length ? saved : [""];

  } catch (error) {
    selectedUrls = [""];
  }

  renderUrls();
}

// SAVE URLS
function saveUrls() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(selectedUrls)
  );
}

// DISPLAY URL INPUTS
function renderUrls() {
  const list = document.getElementById("urlList");
  list.innerHTML = "";

  selectedUrls.forEach((url, index) => {
    const row = document.createElement("div");
    row.className = "url-row";

    const number = document.createElement("div");
    number.className = "url-num";
    number.textContent = index + 1;

    const input = document.createElement("input");
    input.type = "text";
    input.placeholder =
      "Paste Google Spreadsheet URL here";
    input.value = url;

    input.oninput = function() {
      selectedUrls[index] = input.value;
      saveUrls();
    };

    const remove = document.createElement("button");
    remove.className = "remove";
    remove.textContent = "Remove";
    remove.disabled = selectedUrls.length === 1;

    remove.onclick = function() {
      selectedUrls.splice(index, 1);
      saveUrls();
      renderUrls();
    };

    row.appendChild(number);
    row.appendChild(input);
    row.appendChild(remove);
    list.appendChild(row);
  });
}

// ADD ANOTHER SHEET
function addUrl() {
  selectedUrls.push("");
  renderUrls();
}

// CONNECT SHEETS
function connectSheets() {
  const urls = selectedUrls
    .map(url => url.trim())
    .filter(Boolean);

  if (!urls.length) {
    showMessage(
      "connectMessage",
      "Please enter at least one Google Sheet URL."
    );
    return;
  }

  if (urls.length > 10) {
    showMessage(
      "connectMessage",
      "Maximum 10 spreadsheets can be connected."
    );
    return;
  }

  const valid = urls.every(url =>
    /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[a-zA-Z0-9_-]+/.test(url)
  );

  if (!valid) {
    showMessage(
      "connectMessage",
      "Please enter valid Google Spreadsheet URLs."
    );
    return;
  }

  selectedUrls = [...new Set(urls)];
  saveUrls();

  document.getElementById("connectBox")
    .classList.add("hidden");

  document.getElementById("loginBox")
    .classList.remove("hidden");

  showMessage("connectMessage", "");
  tryPrefetchFromInputs();
}

// BACK TO SHEET SCREEN
function backToSheets() {
  document.getElementById("loginBox")
    .classList.add("hidden");

  document.getElementById("connectBox")
    .classList.remove("hidden");
}

// API GET REQUEST (ek sheet = ek request, sab ek saath)
async function fetchOneSheet(name, email, url) {
  const params = new URLSearchParams();

  params.append("name", name);
  params.append("email", email);
  params.append("urls", JSON.stringify([url]));
  params.append("_ts", Date.now());

  // 25 second mein jawab na aaye to request band (atakti nahi)
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);

  try {
    const response = await fetch(
      API_URL + "?" + params.toString(),
      { cache: "no-store", signal: ctrl.signal }
    );

    if (!response.ok) {
      throw new Error("Server error: " + response.status);
    }

    return await response.json();

  } catch (e) {
    if (e.name === "AbortError") {
      throw new Error("Request timed out. Please try again.");
    }
    throw e;

  } finally {
    clearTimeout(timer);
  }
}

// Total time = sabse dheemi sheet ka time, sab ka jod nahi.
async function getTasksFromServer(
  name = currentName, email = currentEmail, onPartial
) {
  const urls = selectedUrls.map(u => u.trim()).filter(Boolean);
  const results = new Array(urls.length).fill(null);
  let firstFail = null;
  const errors = [];

  function build() {
    const done = results.filter(Boolean);
    if (!done.length) return null;
    return {
      success: true,
      employee: done[0].employee,
      tasks: done.reduce((all, r) => all.concat(r.tasks || []), []),
      sheetErrors: errors.slice()
    };
  }

  await Promise.all(urls.map(async (url, i) => {
    try {
      const r = await fetchOneSheet(name, email, url);
      if (r && r.success) {
        results[i] = r;
        (r.sheetErrors || []).forEach(m => errors.push(m));
        if (onPartial) onPartial(build());
      } else if (!firstFail) {
        firstFail = r || { success: false, message: "Login failed." };
      }
    } catch (e) {
      errors.push(e.message);
      if (!firstFail) firstFail = { success: false, message: e.message };
    }
  }));

  const merged = build();
  if (!merged) {
    return firstFail || { success: false, message: "Login failed." };
  }
  return merged;
}

// PREFETCH: login click se pehle hi tasks mangwa lo
const USER_KEY = "globalChecklistUser";
let prefetchKey = "";
let prefetchPromise = null;
let prefetchTime = 0;

function validSheets() {
  return selectedUrls.some(u => u.trim());
}

let prefetchPartial = null;
let partialListener = null;

function prefetchTasks(name, email) {
  const key = name.toLowerCase() + "|" + email.toLowerCase() +
    "|" + JSON.stringify(selectedUrls);

  // 2 minute tak purana prefetch reuse hota hai
  if (prefetchPromise && prefetchKey === key &&
      Date.now() - prefetchTime < 120000) {
    return prefetchPromise;
  }

  prefetchKey = key;
  prefetchTime = Date.now();
  prefetchPartial = null;

  const p = getTasksFromServer(name, email, snap => {
    if (prefetchKey !== key) return;
    prefetchPartial = snap;
    if (partialListener) partialListener(snap);
  });
  prefetchPromise = p;
  p.catch(() => {
    if (prefetchPromise === p) prefetchPromise = null;
  });
  return p;
}

function tryPrefetchFromInputs() {
  const name = document.getElementById("employeeName").value.trim();
  const email = document.getElementById("employeeEmail").value.trim();

  if (name && /^\S+@\S+\.\S+$/.test(email) && validSheets()) {
    prefetchTasks(name, email);
  }
}

function loadSavedUser() {
  try {
    const u = JSON.parse(localStorage.getItem(USER_KEY) || "null");
    if (u && u.name && u.email) {
      document.getElementById("employeeName").value = u.name;
      document.getElementById("employeeEmail").value = u.email;
    }
  } catch (e) {}
}

// SKELETON (login dabate hi dashboard turant dikhta hai)
function renderSkeleton(name, email) {
  document.getElementById("welcome").textContent = "Welcome, " + name;
  document.getElementById("employeeInfo").textContent =
    "Loading your tasks... | " + email;

  document.getElementById("userChip").classList.remove("hidden");
  document.getElementById("userChipName").textContent = name;
  document.getElementById("userAvatar").textContent =
    name.charAt(0).toUpperCase();

  ["totalTasks", "todayTasks", "pendingTasks", "completedTasks"]
    .forEach(id => {
      document.getElementById(id).textContent = "-";
    });

  document.getElementById("progressText").textContent = "Loading...";
  document.getElementById("progressFill").style.width = "0%";
  document.getElementById("taskHeading").textContent = "All Tasks";
  document.getElementById("taskCount").textContent = "...";

  const list = document.getElementById("taskList");
  list.innerHTML = "";
  for (let i = 0; i < 3; i++) {
    const sk = document.createElement("div");
    sk.className = "skeleton-task";
    list.appendChild(sk);
  }
}

function backToLogin(message) {
  currentName = "";
  currentEmail = "";
  prefetchPromise = null;
  partialListener = null;

  document.getElementById("dashboard").classList.add("hidden");
  document.getElementById("userChip").classList.add("hidden");
  document.getElementById("loginBox").classList.remove("hidden");
  showMessage("dashboardMessage", "");
  showMessage("loginMessage", "Login error: " + message);
}

// EMPLOYEE LOGIN - click karte hi dashboard khul jata hai
async function login() {
  const name = document.getElementById("employeeName")
    .value.trim();

  const email = document.getElementById("employeeEmail")
    .value.trim();

  if (!name || !email) {
    showMessage(
      "loginMessage",
      "Please enter employee name and email."
    );
    return;
  }

  if (!selectedUrls.length ||
      !selectedUrls.some(url => url.trim())) {
    showMessage(
      "loginMessage",
      "Please connect your sheets first."
    );
    return;
  }

  currentName = name;
  currentEmail = email;
  currentFilter = "All";

  try {
    localStorage.setItem(
      USER_KEY, JSON.stringify({ name: name, email: email })
    );
  } catch (e) {}

  const cached = readCache();

  // turant dashboard dikhao
  showMessage("loginMessage", "");
  document.getElementById("loginBox").classList.add("hidden");
  document.getElementById("dashboard").classList.remove("hidden");

  if (cached) {
    renderDashboard(cached);
    showMessage("dashboardMessage", "Updating latest tasks...", true);
  } else {
    renderSkeleton(name, email);
  }

  const p = prefetchTasks(name, email);

  partialListener = snap => {
    if (!cached && snap) renderDashboard(snap);
  };
  if (!cached && prefetchPartial) renderDashboard(prefetchPartial);

  try {
    const result = await p;
    partialListener = null;

    if (!result.success) {
      prefetchPromise = null;
      throw new Error(result.message || "Login failed.");
    }

    writeCache(result);
    renderDashboard(result);
    showMessage(
      "dashboardMessage",
      result.sheetErrors && result.sheetErrors.length
        ? result.sheetErrors.join(" | ")
        : ""
    );

  } catch (error) {
    partialListener = null;
    prefetchPromise = null;

    if (cached) {
      showMessage(
        "dashboardMessage",
        "Could not update. Showing saved tasks - press Refresh."
      );
    } else {
      backToLogin(error.message);
    }
  }
}

// PARSE DATE
function parseTaskDate(value) {
  if (!value) return null;

  const text = String(value).trim();

  // dd/MM/yyyy or dd/MM/yyyy HH:mm:ss
  const match = text.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})/
  );

  if (match) {
    return new Date(
      Number(match[3]),
      Number(match[2]) - 1,
      Number(match[1])
    );
  }

  const date = new Date(text);
  return isNaN(date.getTime()) ? null : date;
}

// CHECK TODAY TASK
function isTodayTask(task) {
  const taskDate = parseTaskDate(task.planned);
  if (!taskDate) return false;

  const today = new Date();

  return taskDate.getDate() === today.getDate() &&
    taskDate.getMonth() === today.getMonth() &&
    taskDate.getFullYear() === today.getFullYear();
}

// RENDER DASHBOARD
function renderDashboard(result) {
  document.getElementById("welcome").textContent =
    "Welcome, " + result.employee.name;

  document.getElementById("employeeInfo").textContent =
    (result.employee.department || "") +
    " | " + result.employee.email;

  const chip = document.getElementById("userChip");
  chip.classList.remove("hidden");
  document.getElementById("userChipName").textContent =
    result.employee.name;
  document.getElementById("userAvatar").textContent =
    (result.employee.name || "?").trim().charAt(0).toUpperCase();

  lastResult = result;
  currentTasks = result.tasks || [];
  currentTasks.forEach(t => { t._today = isTodayTask(t); });

  document.getElementById("totalTasks").textContent =
    currentTasks.length;

  document.getElementById("todayTasks").textContent =
    currentTasks.filter(t => t._today).length;

  document.getElementById("pendingTasks").textContent =
    currentTasks.filter(t => t.status === "Pending").length;

  document.getElementById("completedTasks").textContent =
    currentTasks.filter(t => t.status === "Completed").length;

  const completedCount =
    currentTasks.filter(t => t.status === "Completed").length;
  const percent = currentTasks.length
    ? Math.round(completedCount / currentTasks.length * 100)
    : 0;

  document.getElementById("progressText").textContent =
    percent + "% complete (" + completedCount + " of " +
    currentTasks.length + ")";
  document.getElementById("progressFill").style.width =
    percent + "%";

  renderTasks();
}

// FILTER CARDS
function setFilter(filter) {
  currentFilter = filter;

  document.getElementById("allCard")
    .classList.toggle("active", filter === "All");

  document.getElementById("todayCard")
    .classList.toggle("active", filter === "Today");

  document.getElementById("pendingCard")
    .classList.toggle("active", filter === "Pending");

  document.getElementById("completedCard")
    .classList.toggle("active", filter === "Completed");

  renderTasks();
}

// DISPLAY TASKS
function renderTasks() {
  const list = document.getElementById("taskList");
  list.innerHTML = "";

  document.getElementById("taskHeading").textContent =
    currentFilter === "All"
      ? "All Tasks"
      : currentFilter + " Tasks";

  const filtered = currentTasks.filter(task => {
    if (currentFilter === "All") return true;
    if (currentFilter === "Today") return task._today;
    return task.status === currentFilter;
  });

  document.getElementById("taskCount").textContent =
    filtered.length;

  // Aaj ke pending tasks sabse upar, phir baaki
  filtered.sort((a, b) => {
    const rank = t =>
      t.status !== "Completed" && t._today ? 0 :
      t.status !== "Completed" ? 1 : 2;
    return rank(a) - rank(b);
  });

  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<rect x="4" y="4" width="16" height="16" rx="3"/>' +
      '<path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg>';
    const text = document.createElement("p");
    text.textContent = "No tasks found.";
    empty.appendChild(text);
    list.appendChild(empty);
    return;
  }

  function chip(label, value) {
    const span = document.createElement("span");
    span.className = "chip";
    const b = document.createElement("b");
    b.textContent = label;
    span.appendChild(b);
    span.appendChild(document.createTextNode(" " + value));
    return span;
  }

  const frag = document.createDocumentFragment();

  filtered.forEach(task => {
    const isDone = task.status === "Completed";

    const div = document.createElement("div");
    const isToday = task._today;
    div.className = "task" + (isDone ? " is-done" : "") +
      (isToday ? " is-today" : "");

    const main = document.createElement("div");
    main.className = "task-main";

    const title = document.createElement("h3");
    title.textContent = task.task || "Untitled Task";

    if (isToday) {
      const tag = document.createElement("span");
      tag.className = "today-tag";
      tag.textContent = "🎆 TODAY";
      title.prepend(tag);
    }

    const meta = document.createElement("div");
    meta.className = "meta";
    meta.appendChild(chip("ID", task.taskId || "-"));
    meta.appendChild(chip("Frequency", task.frequency || "-"));
    meta.appendChild(chip("Planned", task.planned || "-"));

    const source = document.createElement("p");
    source.className = "sheet-name";
    source.textContent =
      "Spreadsheet: " + (task.spreadsheetName || "") +
      " | Tab: " + (task.sheetName || "");

    main.appendChild(title);
    main.appendChild(meta);
    main.appendChild(source);

    const side = document.createElement("div");
    side.className = "task-side";

    const status = document.createElement("span");
    status.className = "badge " + (isDone ? "done" : "status");
    status.textContent = isDone ? "Completed" : "Pending";
    side.appendChild(status);

    if (isDone && savingKeys.has(taskKey(task))) {
      const saving = document.createElement("span");
      saving.className = "done-time saving";
      saving.textContent = "Saving...";
      side.appendChild(saving);
    } else if (isDone && task.actual) {
      const when = document.createElement("span");
      when.className = "done-time";
      when.textContent = task.actual;
      side.appendChild(when);
    }

    if (!isDone) {
      const button = document.createElement("button");
      button.textContent = "Mark Done";
      button.onclick = () => markDone(task, button);
      side.appendChild(button);
    }

    div.appendChild(main);
    div.appendChild(side);
    frag.appendChild(div);
  });

  list.appendChild(frag);
}

// MARK TASK DONE (optimistic: the screen updates instantly,
// the save to Google Sheets runs in the background)
const savingKeys = new Set();     // tasks whose save is still running
let quietRefreshTimer = null;

function taskKey(t) {
  return t.spreadsheetId + "|" + t.sheetId + "|" + t.rowNumber;
}

// Keep tasks that are still saving shown as Completed,
// even if a refresh returns the old "Pending" value from the sheet.
function applyPending(tasks) {
  (tasks || []).forEach(t => {
    if (savingKeys.has(taskKey(t))) t.status = "Completed";
  });
  return tasks;
}

function currentResult() {
  return {
    success: true,
    employee: (lastResult && lastResult.employee) ||
      { name: currentName, email: currentEmail, department: "" },
    tasks: currentTasks
  };
}

// One POST to Apps Script, with a 30 s timeout and one automatic retry
async function postDone(task, attempt = 1) {
  const body = new URLSearchParams();
  body.append("name", currentName);
  body.append("email", currentEmail);
  body.append("spreadsheetId", task.spreadsheetId);
  body.append("sheetId", task.sheetId);
  body.append("rowNumber", task.rowNumber);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: ctrl.signal
    });
    if (!response.ok) throw new Error("Server error: " + response.status);

    const result = await response.json();
    if (!result.success) {
      // the server answered "no" - retrying will not help
      const err = new Error(result.message || "Update failed.");
      err.final = true;
      throw err;
    }
    return result;

  } catch (e) {
    if (!e.final && attempt < 2) return postDone(task, attempt + 1);
    if (e.name === "AbortError") throw new Error("Request timed out.");
    throw e;

  } finally {
    clearTimeout(timer);
  }
}

async function markDone(task, button) {
  if (!confirm("Are you sure this task is completed?")) {
    return;
  }

  const key = taskKey(task);
  if (savingKeys.has(key)) return;
  savingKeys.add(key);

  const prevStatus = task.status;
  const prevActual = task.actual;

  // 1) Update the screen immediately - no waiting for the server
  task.status = "Completed";
  task.actual = new Date().toLocaleString("en-GB");
  showTaskCompleted(task);
  renderDashboard(currentResult());

  // 2) Save to the sheet in the background
  try {
    const result = await postDone(task);
    savingKeys.delete(key);
    writeCache(currentResult());
    renderTasks();               // removes the "Saving..." label
    showMessage(
      "dashboardMessage",
      result.message || "Task updated successfully.",
      true
    );
    scheduleQuietRefresh();

  } catch (error) {
    // Save failed: put the task back to Pending so nothing is lost
    savingKeys.delete(key);
    task.status = prevStatus;
    task.actual = prevActual;
    renderDashboard(currentResult());
    showMessage(
      "dashboardMessage",
      "Could not save \"" + (task.task || "task") + "\": " +
        error.message + " Please press Mark Done again."
    );
  }
}

// After the last save finishes, sync once with the sheet, silently.
// Several quick Mark Done clicks lead to just one reload, not one each.
function scheduleQuietRefresh() {
  clearTimeout(quietRefreshTimer);
  quietRefreshTimer = setTimeout(async () => {
    if (savingKeys.size || refreshing || !currentEmail) return;
    try {
      const result = await getTasksFromServer();
      if (result.success && !savingKeys.size) {
        applyPending(result.tasks);
        writeCache(result);
        renderDashboard(result);
      }
    } catch (e) {}
  }, 4000);
}

// REFRESH TASKS (fast: list turant dikhti hai, update peeche hota hai)
let refreshing = false;

async function refreshTasks() {
  if (refreshing) return;
  refreshing = true;

  const button = document.getElementById("refreshButton");
  button.classList.add("is-loading");
  button.textContent = "Updating...";

  // saved list turant dikhao, user ko wait na karna pade
  if (lastResult) renderDashboard(lastResult);
  showMessage("dashboardMessage", "Checking for latest tasks...", true);

  try {
    const result = await getTasksFromServer();

    if (!result.success) {
      throw new Error(result.message || "Refresh failed.");
    }

    applyPending(result.tasks);
    writeCache(result);
    renderDashboard(result);

    showMessage(
      "dashboardMessage",
      "Latest tasks loaded!",
      true
    );
    setTimeout(() => {
      const el = document.getElementById("dashboardMessage");
      if (el.textContent === "Latest tasks loaded!") {
        showMessage("dashboardMessage", "");
      }
    }, 2500);

  } catch (error) {
    showMessage(
      "dashboardMessage",
      "Refresh error: " + error.message
    );

  } finally {
    refreshing = false;
    button.classList.remove("is-loading");
    button.textContent = "Refresh \u21bb";
  }
}

// LOGOUT
function logout() {
  clearTimeout(quietRefreshTimer);
  currentName = "";
  currentEmail = "";
  currentTasks = [];
  currentFilter = "All";
  prefetchPromise = null;
  partialListener = null;

  document.getElementById("dashboard")
    .classList.add("hidden");

  document.getElementById("userChip")
    .classList.add("hidden");

  document.getElementById("loginBox")
    .classList.remove("hidden");

  document.getElementById("employeeName").value = "";
  document.getElementById("employeeEmail").value = "";

  showMessage("loginMessage", "");
  showMessage("dashboardMessage", "");
}

// ============================================
//  FIRECRACKERS (aaj ke task par click)
// ============================================
const FIREWORK_COLORS = [
  "#ff3b3b", "#ffb703", "#ffd60a", "#06d6a0",
  "#00b4ff", "#a855f7", "#ff4fd8", "#ffffff"
];

let fwCanvas = null;
let fwCtx = null;
let fwParticles = [];
let fwRunning = false;

function fwSetup() {
  if (fwCanvas) return;

  fwCanvas = document.createElement("canvas");
  fwCanvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;" +
    "pointer-events:none;z-index:9999;";
  document.body.appendChild(fwCanvas);
  fwCtx = fwCanvas.getContext("2d");

  const resize = () => {
    fwCanvas.width = window.innerWidth;
    fwCanvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener("resize", resize);
}

function fwBurst(x, y, count) {
  const color = () =>
    FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)];
  const main = color();

  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 1.5 + Math.random() * 5.5;

    fwParticles.push({
      x: x,
      y: y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1,
      decay: 0.011 + Math.random() * 0.014,
      size: 1.6 + Math.random() * 2.2,
      color: Math.random() < 0.7 ? main : color()
    });
  }
}

function fwRocket(targetX, targetY) {
  const startX = targetX + (Math.random() * 120 - 60);
  fwParticles.push({
    rocket: true,
    x: startX,
    y: window.innerHeight,
    tx: targetX,
    ty: targetY,
    vx: (targetX - startX) / 28,
    vy: (targetY - window.innerHeight) / 28,
    steps: 28,
    life: 1,
    decay: 0,
    size: 2.6,
    color: "#ffe9a8"
  });
}

function fwFrame() {
  fwCtx.clearRect(0, 0, fwCanvas.width, fwCanvas.height);

  const alive = [];

  fwParticles.forEach(p => {
    if (p.rocket) {
      p.x += p.vx;
      p.y += p.vy;
      p.steps--;

      fwCtx.globalAlpha = 1;
      fwCtx.fillStyle = p.color;
      fwCtx.beginPath();
      fwCtx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      fwCtx.fill();

      if (p.steps <= 0) {
        fwBurst(p.tx, p.ty, 70);
      } else {
        alive.push(p);
      }
      return;
    }

    p.vx *= 0.985;
    p.vy = p.vy * 0.985 + 0.07;
    p.x += p.vx;
    p.y += p.vy;
    p.life -= p.decay;

    if (p.life > 0) {
      fwCtx.globalAlpha = Math.max(p.life, 0);
      fwCtx.fillStyle = p.color;
      fwCtx.shadowColor = p.color;
      fwCtx.shadowBlur = 8;
      fwCtx.beginPath();
      fwCtx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      fwCtx.fill();
      fwCtx.shadowBlur = 0;
      alive.push(p);
    }
  });

  fwParticles = alive;

  if (fwParticles.length) {
    requestAnimationFrame(fwFrame);
  } else {
    fwRunning = false;
    fwCtx.clearRect(0, 0, fwCanvas.width, fwCanvas.height);
  }
}

function launchFireworks(x, y) {
  if (window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  fwSetup();

  // click wali jagah par seedha dhamaka
  fwBurst(x, y, 90);

  // aas-paas teen rockets, jo upar ja kar phatte hain
  const w = window.innerWidth;
  const spots = [
    [x, y - 40],
    [Math.max(60, x - 180), Math.max(80, y - 120)],
    [Math.min(w - 60, x + 180), Math.max(80, y - 100)]
  ];
  spots.forEach((s, i) => {
    setTimeout(() => {
      fwRocket(s[0], s[1]);
      if (!fwRunning) {
        fwRunning = true;
        requestAnimationFrame(fwFrame);
      }
    }, 150 + i * 260);
  });

  if (!fwRunning) {
    fwRunning = true;
    requestAnimationFrame(fwFrame);
  }
}

// Today task par har click par firecrackers
document.getElementById("taskList").addEventListener("click", e => {
  if (e.target.closest("button")) return;
  const card = e.target.closest(".task.is-today");
  if (card) launchFireworks(e.clientX, e.clientY);
});

// ============================================
//  TASK COMPLETED ANIMATION (Mark Done ke baad)
// ============================================
function showTaskCompleted(task) {
  const old = document.querySelector(".done-overlay");
  if (old) old.remove();

  const overlay = document.createElement("div");
  overlay.className = "done-overlay";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");

  const box = document.createElement("div");
  box.className = "done-box";

  const icon = document.createElement("div");
  icon.className = "done-icon";
  icon.innerHTML =
    '<span class="done-pulse"></span><span class="done-pulse p2"></span>' +
    '<svg viewBox="0 0 56 56" aria-hidden="true">' +
    '<circle class="done-ring" cx="28" cy="28" r="24"/>' +
    '<path class="done-tick" d="M17 29l8 8 14-16"/></svg>';

  const title = document.createElement("div");
  title.className = "done-title";
  title.textContent = "Task Completed";

  const sub = document.createElement("div");
  sub.className = "done-sub";
  sub.textContent = task && task.task ? task.task : "";

  const time = document.createElement("div");
  time.className = "done-time-note";
  time.textContent = "Marked complete at " +
    new Date().toLocaleTimeString("en-GB", {
      hour: "2-digit", minute: "2-digit"
    });

  const bar = document.createElement("div");
  bar.className = "done-bar";
  bar.appendChild(document.createElement("i"));

  box.appendChild(icon);
  box.appendChild(title);
  if (sub.textContent) box.appendChild(sub);
  box.appendChild(time);
  box.appendChild(bar);
  overlay.appendChild(box);
  document.body.appendChild(overlay);

  setTimeout(() => overlay.classList.add("out"), 1900);
  setTimeout(() => overlay.remove(), 2400);
}

// Apps Script ko pehle se jaga do (cold start ka delay kam)
try {
  fetch(API_URL + "?ping=1&_ts=" + Date.now(),
    { mode: "no-cors", cache: "no-store" }).catch(() => {});
} catch (e) {}

// START
loadSavedUrls();
loadSavedUser();

document.getElementById("employeeName")
  .addEventListener("blur", tryPrefetchFromInputs);
document.getElementById("employeeEmail")
  .addEventListener("blur", tryPrefetchFromInputs);
document.getElementById("employeeEmail")
  .addEventListener("input", () => {
    if (/^\S+@\S+\.\S+$/.test(
      document.getElementById("employeeEmail").value.trim())) {
      clearTimeout(window._pfT);
      window._pfT = setTimeout(tryPrefetchFromInputs, 600);
    }
  });

// returning user: page khulte hi tasks peeche se mangwa lo
tryPrefetchFromInputs();

