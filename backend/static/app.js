function $(id) {
  return document.getElementById(id);
}

function extractDetail(data, status) {
  if (data && data.detail) {
    if (typeof data.detail === "string") return data.detail;
    try {
      return JSON.stringify(data.detail);
    } catch (e) {
      return "Ошибка " + status;
    }
  }
  return "Ошибка " + status;
}

function authHeaders() {
  var token = localStorage.getItem("taprime_token");
  return token ? { Authorization: "Bearer " + token } : {};
}

async function apiRequest(method, path, body) {
  var opts = { method: method, headers: Object.assign({}, authHeaders()) };
  if (body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  var res = await fetch(path, opts);
  var data = null;
  try {
    data = await res.json();
  } catch (e) {
    /* тело ответа могло быть пустым */
  }
  if (!res.ok) {
    throw new Error(extractDetail(data, res.status));
  }
  return data;
}

function apiGet(path) {
  return apiRequest("GET", path);
}
function apiPost(path, body) {
  return apiRequest("POST", path, body === undefined ? {} : body);
}
function apiPut(path, body) {
  return apiRequest("PUT", path, body);
}
function apiPatch(path, body) {
  return apiRequest("PATCH", path, body);
}
function apiDelete(path) {
  return apiRequest("DELETE", path);
}

/* multipart/form-data POST (вложения задач, Phase 2) — в отличие от apiPost
   Content-Type не проставляем сами: браузер сам подставит его вместе с
   boundary для FormData. */
async function apiPostForm(path, formData) {
  var res = await fetch(path, { method: "POST", headers: Object.assign({}, authHeaders()), body: formData });
  var data = null;
  try {
    data = await res.json();
  } catch (e) {
    /* тело ответа могло быть пустым */
  }
  if (!res.ok) {
    throw new Error(extractDetail(data, res.status));
  }
  return data;
}

/* ---------- Вход / восстановление пароля ---------- */

function showAuthView(name) {
  ["login-form", "forgot-form"].forEach(function (id) {
    $(id).classList.toggle("hidden", id !== name);
  });
}

function setError(id, message) {
  var el = $(id);
  if (!message) {
    el.classList.add("hidden");
    el.textContent = "";
  } else {
    el.textContent = message;
    el.classList.remove("hidden");
  }
}

$("login-form").addEventListener("submit", async function (e) {
  e.preventDefault();
  setError("login-error", "");
  var email = $("login-email").value.trim();
  var password = $("login-password").value;
  try {
    var data = await apiPost("/auth/login", { email: email, password: password });
    localStorage.setItem("taprime_token", data.access_token);
    $("login-password").value = "";
    await enterApp();
  } catch (err) {
    setError("login-error", err.message);
  }
});

$("show-forgot").addEventListener("click", function () {
  setError("login-error", "");
  $("forgot-result").classList.add("hidden");
  setError("forgot-error", "");
  $("forgot-form").reset();
  showAuthView("forgot-form");
});

$("show-login").addEventListener("click", function () {
  setError("forgot-error", "");
  $("forgot-result").classList.add("hidden");
  showAuthView("login-form");
});

$("forgot-form").addEventListener("submit", async function (e) {
  e.preventDefault();
  setError("forgot-error", "");
  $("forgot-result").classList.add("hidden");
  var email = $("forgot-email").value.trim();
  try {
    var data = await apiPost("/auth/forgot-password", { email: email });
    $("forgot-result").innerHTML =
      "<p>Новый пароль для <strong>" + data.email + "</strong>:</p>" +
      '<p class="password">' + data.new_password + "</p>" +
      '<p class="hint">' + data.note + "</p>";
    $("forgot-result").classList.remove("hidden");
  } catch (err) {
    setError("forgot-error", err.message);
  }
});

$("logout-btn").addEventListener("click", function () {
  localStorage.removeItem("taprime_token");
  // Полная перезагрузка страницы: сбрасывает всё состояние интерфейса
  // предыдущего пользователя (подменю, кэши, открытые разделы).
  window.location.reload();
});

/* ---------- Основной интерфейс ---------- */

var ROLE_LABELS = {
  superadmin: "Суперадминистратор платформы",
  company_admin: "Администратор компании",
  org_head: "Руководитель организации",
  dept_head: "Руководитель подразделения",
  employee: "Сотрудник",
};

/* ----- Мультиролевая система (Round 9, 2026-09-07) -----
   У пользователя теперь может быть несколько ролей: user.role — основная
   (для обратной совместимости), user.roles — полный набор (основная +
   дополнительные), который присылает бэкенд. Везде, где раньше проверялось
   me.role === "x", теперь нужно использовать hasRole/hasAnyRole — иначе
   пользователь с дополнительной ролью не получит доступ к функциям этой роли. */
function userRoleList(u) {
  return u && u.roles && u.roles.length ? u.roles : [u ? u.role : null];
}
function hasRole(u, role) {
  return userRoleList(u).indexOf(role) !== -1;
}
function hasAnyRole(u, roles) {
  var list = userRoleList(u);
  return roles.some(function (r) {
    return list.indexOf(r) !== -1;
  });
}
function rolesLabel(u) {
  return userRoleList(u)
    .map(function (r) {
      return ROLE_LABELS[r] || r;
    })
    .join(" / ");
}
function getCheckedRoleCheckboxes(containerId) {
  var container = $(containerId);
  if (!container) return [];
  var boxes = container.querySelectorAll('input[type="checkbox"]:checked');
  return Array.prototype.map.call(boxes, function (b) {
    return b.value;
  });
}
function setCheckedRoleCheckboxes(containerId, roles) {
  var container = $(containerId);
  if (!container) return;
  var list = roles || [];
  var boxes = container.querySelectorAll('input[type="checkbox"]');
  Array.prototype.forEach.call(boxes, function (b) {
    b.checked = list.indexOf(b.value) !== -1;
  });
}

var CONTENT_VIEWS = ["view-about", "view-superadmin", "view-structure", "view-tasks", "view-memos", "view-admin-settings"];
var currentViewId = null;
var currentUser = null;
// Название и логотип компании-тенанта (Round 10, часть 2, доп. правка,
// 2026-09-18) — грузится один раз при входе (см. enterApp), используется
// в шапке печатной формы согласованных записок вместо статичного «TA PRIME».
var companyProfile = null;

function setActiveNavItem(viewId) {
  document.querySelectorAll(".sidebar-nav-item").forEach(function (btn) {
    btn.classList.toggle("active", btn.dataset.view === viewId);
  });
}

function showContentView(viewId) {
  CONTENT_VIEWS.forEach(function (id) {
    var el = $(id);
    if (el) el.classList.toggle("hidden", id !== viewId);
  });
}

async function switchToView(viewId, me) {
  currentViewId = viewId;
  setActiveNavItem(viewId);
  showContentView(viewId);
  try {
    if (viewId === "view-about") {
      await loadAboutView(me);
    } else if (viewId === "view-superadmin") {
      await loadCompanies();
    } else if (viewId === "view-structure") {
      await loadStructureView();
    } else if (viewId === "view-tasks") {
      await loadTasksView(me);
    } else if (viewId === "view-memos") {
      await loadMemosView(me);
    } else if (viewId === "view-admin-settings") {
      await loadAdminSettingsView();
    }
  } catch (err) {
    alert("Не удалось загрузить раздел: " + err.message);
  }
}

function makeNavButton(label, viewId, me) {
  var btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sidebar-nav-item";
  btn.textContent = label;
  btn.dataset.view = viewId;
  btn.addEventListener("click", function () {
    if (viewId === currentViewId) return;
    switchToView(viewId, me);
  });
  return btn;
}

function buildSidebarNav(me) {
  var nav = $("sidebar-nav");
  var navBottom = $("sidebar-nav-bottom");
  nav.innerHTML = "";
  navBottom.innerHTML = "";

  if (me.company_id) {
    nav.appendChild(makeNavButton("О компании", "view-about", me));
    nav.appendChild(makeNavButton("Структура компании", "view-structure", me));
    nav.appendChild(makeNavButton("Задачи", "view-tasks", me));
    nav.appendChild(makeNavButton("Служебные записки", "view-memos", me));
  } else {
    nav.appendChild(makeNavButton("Компании-клиенты", "view-superadmin", me));
  }

  if (hasRole(me, "company_admin")) {
    navBottom.appendChild(makeNavButton("Настройка администрирования", "view-admin-settings", me));
  }
}

async function loadAboutView(me) {
  var editable = $("about-editable");
  var empty = $("about-empty");
  var toolbar = $("about-toolbar");
  var actions = $("about-actions");
  actions.innerHTML = "";

  var about = await apiGet("/company/about");
  companyProfile = about;
  var isAdmin = hasRole(me, "company_admin");

  renderCompanyLogoPreview(about.logo);
  $("company-logo-admin-controls").classList.toggle("hidden", !isAdmin);
  $("company-logo-remove-btn").classList.toggle("hidden", !about.logo);

  if (isAdmin) {
    toolbar.classList.remove("hidden");
    editable.setAttribute("contenteditable", "true");
    editable.classList.remove("hidden");
    empty.classList.add("hidden");
    editable.innerHTML = about.content || "";

    var saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "btn-accent";
    saveBtn.textContent = "Сохранить";
    saveBtn.addEventListener("click", async function () {
      try {
        await apiPut("/company/about", { content: editable.innerHTML });
        var msg = $("about-saved-msg");
        msg.classList.remove("hidden");
        setTimeout(function () {
          msg.classList.add("hidden");
        }, 2000);
      } catch (err) {
        alert("Не удалось сохранить: " + err.message);
      }
    });
    actions.appendChild(saveBtn);
  } else {
    toolbar.classList.add("hidden");
    editable.setAttribute("contenteditable", "false");
    if (about.content) {
      editable.innerHTML = about.content;
      editable.classList.remove("hidden");
      empty.classList.add("hidden");
    } else {
      editable.classList.add("hidden");
      empty.classList.remove("hidden");
    }
  }
}

function renderCompanyLogoPreview(logo) {
  var wrap = $("company-logo-preview-wrap");
  var img = $("company-logo-preview");
  if (logo) {
    img.src = logo;
    wrap.classList.remove("hidden");
  } else {
    img.src = "";
    wrap.classList.add("hidden");
  }
}

function wireCompanyLogoControls() {
  var input = $("company-logo-input");
  var removeBtn = $("company-logo-remove-btn");
  if (!input || !removeBtn) return;

  input.addEventListener("change", function () {
    var file = input.files[0];
    if (!file) return;
    // Читаем файл как есть (без пережатия в JPEG, как для фото пользователя)
    // — у логотипа часто прозрачный фон (PNG), и его важно сохранить для
    // печатной формы: на белом листе прозрачность выглядит естественно, а
    // JPEG залил бы прозрачные места чёрным.
    var reader = new FileReader();
    reader.onload = async function () {
      try {
        var updated = await apiPut("/company/logo", { logo: reader.result });
        companyProfile = updated;
        renderCompanyLogoPreview(updated.logo);
        removeBtn.classList.toggle("hidden", !updated.logo);
      } catch (err) {
        alert("Не удалось загрузить логотип: " + err.message);
      } finally {
        input.value = "";
      }
    };
    reader.readAsDataURL(file);
  });

  removeBtn.addEventListener("click", async function () {
    try {
      var updated = await apiPut("/company/logo", { logo: null });
      companyProfile = updated;
      renderCompanyLogoPreview(updated.logo);
      removeBtn.classList.add("hidden");
    } catch (err) {
      alert("Не удалось убрать логотип: " + err.message);
    }
  });
}

function wireEditorToolbar() {
  var editable = $("about-editable");

  document.querySelectorAll(".toolbar-btn[data-cmd]").forEach(function (btn) {
    btn.addEventListener("mousedown", function (e) {
      e.preventDefault();
    });
    btn.addEventListener("click", function () {
      editable.focus();
      document.execCommand(btn.getAttribute("data-cmd"), false, null);
    });
  });

  var insertImageBtn = $("insert-image-btn");
  var imageInput = $("image-input");

  insertImageBtn.addEventListener("mousedown", function (e) {
    e.preventDefault();
  });
  insertImageBtn.addEventListener("click", function () {
    editable.focus();
    imageInput.click();
  });

  imageInput.addEventListener("change", function () {
    var file = imageInput.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      editable.focus();
      document.execCommand("insertImage", false, reader.result);
      imageInput.value = "";
    };
    reader.readAsDataURL(file);
  });
}

/* ---------- Структура компании ---------- */

function initials(fullName) {
  var parts = (fullName || "").trim().split(/\s+/).filter(Boolean);
  var chars = parts.slice(0, 2).map(function (p) {
    return p[0].toUpperCase();
  });
  return chars.join("") || "?";
}

function buildMemberRow(u) {
  var row = document.createElement("div");
  row.className = "member-row";

  if (u.photo) {
    var img = document.createElement("img");
    img.className = "avatar";
    img.src = u.photo;
    img.alt = u.full_name;
    row.appendChild(img);
  } else {
    var fallback = document.createElement("div");
    fallback.className = "avatar-fallback";
    fallback.textContent = initials(u.full_name);
    row.appendChild(fallback);
  }

  var info = document.createElement("div");
  info.className = "member-info";

  var name = document.createElement("div");
  name.className = "member-name";
  name.textContent = u.full_name;
  info.appendChild(name);

  var position = document.createElement("div");
  position.className = "member-position";
  position.textContent = u.position || rolesLabel(u);
  info.appendChild(position);

  row.appendChild(info);
  return row;
}

function buildDeptCard(name, members, depth, parentName) {
  var card = document.createElement("div");
  card.className = "dept-card";
  if (depth) {
    card.style.marginLeft = depth * 28 + "px";
  }

  var header = document.createElement("div");
  header.className = "dept-card-header";

  var h3 = document.createElement("h3");
  h3.textContent = name;
  header.appendChild(h3);

  if (parentName) {
    var sub = document.createElement("span");
    sub.className = "dept-subordinate";
    sub.textContent = "↳ подчиняется: " + parentName;
    header.appendChild(sub);
  }
  card.appendChild(header);

  var membersWrap = document.createElement("div");
  membersWrap.className = "dept-members";

  if (!members.length) {
    var emptyLine = document.createElement("div");
    emptyLine.className = "dept-empty-line";
    emptyLine.textContent = "Нет сотрудников";
    membersWrap.appendChild(emptyLine);
  } else if (members.length > 2) {
    var listWrap = document.createElement("div");
    listWrap.className = "dept-members-list hidden";
    members.forEach(function (u) {
      listWrap.appendChild(buildMemberRow(u));
    });

    var toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "link-small dept-toggle-btn";
    toggleBtn.textContent = "Показать сотрудников (" + members.length + ")";
    toggleBtn.addEventListener("click", function () {
      var nowHidden = listWrap.classList.toggle("hidden");
      toggleBtn.textContent = nowHidden ? "Показать сотрудников (" + members.length + ")" : "Скрыть сотрудников";
    });

    membersWrap.appendChild(toggleBtn);
    membersWrap.appendChild(listWrap);
  } else {
    members.forEach(function (u) {
      membersWrap.appendChild(buildMemberRow(u));
    });
  }

  card.appendChild(membersWrap);
  return card;
}

function buildDeptTree(departments) {
  var byId = {};
  departments.forEach(function (d) {
    byId[d.id] = { id: d.id, name: d.name, parent_id: d.parent_id, icon: d.icon || null, children: [] };
  });
  var roots = [];
  departments.forEach(function (d) {
    if (d.parent_id && byId[d.parent_id]) {
      byId[d.parent_id].children.push(byId[d.id]);
    } else {
      roots.push(byId[d.id]);
    }
  });
  (function sortRec(list) {
    list.sort(function (a, b) {
      return a.name.localeCompare(b.name, "ru");
    });
    list.forEach(function (d) {
      sortRec(d.children);
    });
  })(roots);
  return roots;
}

var DEPT_BOX_LEVELS = 4; // цветовых уровня по глубине дерева, глубже — повтор последнего

function buildDeptBox(node, memberCount) {
  var box = document.createElement("button");
  box.type = "button";
  var lvl = Math.min(node.depth, DEPT_BOX_LEVELS - 1);
  box.className = "dept-box dept-box-lvl" + lvl;

  if (node.icon) {
    var icon = document.createElement("span");
    icon.className = "dept-box-icon";
    icon.textContent = node.icon;
    box.appendChild(icon);
  }

  var name = document.createElement("span");
  name.className = "dept-box-name";
  name.textContent = node.name;
  box.appendChild(name);

  var count = document.createElement("span");
  count.className = "dept-box-count";
  count.textContent = memberCount === 1 ? "1 сотрудник" : memberCount + " сотрудников";
  box.appendChild(count);

  return box;
}

function buildDeptChartNode(node, byDept, depth, parentName) {
  node.depth = depth;
  var li = document.createElement("li");

  var members = byDept[node.id] || [];
  var box = buildDeptBox(node, members.length);
  box.addEventListener("click", function () {
    openDeptModal((node.icon ? node.icon + " " : "") + node.name, parentName, members);
  });
  li.appendChild(box);

  if (node.children.length) {
    var ul = document.createElement("ul");
    node.children.forEach(function (child) {
      ul.appendChild(buildDeptChartNode(child, byDept, depth + 1, node.name));
    });
    li.appendChild(ul);
  }

  return li;
}

function renderStructure(users, departments) {
  var scroll = $("structure-chart-scroll");
  var forest = $("structure-forest");
  var toolbar = $("dept-chart-toolbar");
  var nodeptWrap = $("structure-nodept-wrap");
  var nodeptCard = $("structure-nodept-card");
  var empty = $("structure-empty");
  forest.innerHTML = "";
  nodeptCard.innerHTML = "";

  if (!users.length && !departments.length) {
    scroll.classList.add("hidden");
    if (toolbar) toolbar.classList.add("hidden");
    nodeptWrap.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");

  var byDept = {};
  var noDept = [];
  users.forEach(function (u) {
    if (u.department_id) {
      (byDept[u.department_id] = byDept[u.department_id] || []).push(u);
    } else {
      noDept.push(u);
    }
  });

  var tree = buildDeptTree(departments);
  if (tree.length) {
    scroll.classList.remove("hidden");
    if (toolbar) toolbar.classList.remove("hidden");
    tree.forEach(function (root) {
      var chart = document.createElement("ul");
      chart.className = "dept-chart";
      chart.appendChild(buildDeptChartNode(root, byDept, 0, null));
      forest.appendChild(chart);
    });
    fitDeptZoom();
  } else {
    scroll.classList.add("hidden");
    if (toolbar) toolbar.classList.add("hidden");
  }

  if (noDept.length) {
    nodeptWrap.classList.remove("hidden");
    nodeptCard.appendChild(buildDeptCard("Без подразделения", noDept, 0, null));
  } else {
    nodeptWrap.classList.add("hidden");
  }
}

async function loadStructureView() {
  var results = await Promise.all([apiGet("/users"), apiGet("/departments")]);
  renderStructure(results[0], results[1]);
}

/* ---------- Масштаб органиграммы (чтобы не упираться в горизонтальный бегунок) ---------- */

var deptZoomLevel = 1;
var DEPT_ZOOM_MIN = 0.4;
var DEPT_ZOOM_MAX = 4;
var DEPT_ZOOM_STEP = 0.1;

function applyDeptZoom() {
  var forest = $("structure-forest");
  if (!forest) return;
  forest.style.zoom = deptZoomLevel;
  var label = $("dept-zoom-level");
  if (label) label.textContent = Math.round(deptZoomLevel * 100) + "%";
  var outBtn = $("dept-zoom-out");
  var inBtn = $("dept-zoom-in");
  if (outBtn) outBtn.disabled = deptZoomLevel <= DEPT_ZOOM_MIN + 0.001;
  if (inBtn) inBtn.disabled = deptZoomLevel >= DEPT_ZOOM_MAX - 0.001;
}

function fitDeptZoom() {
  var scroll = $("structure-chart-scroll");
  var forest = $("structure-forest");
  if (!scroll || !forest) return;
  forest.style.zoom = 1;
  var natural = forest.scrollWidth;
  var available = scroll.clientWidth;
  deptZoomLevel = (natural > available && available > 0) ? Math.max(DEPT_ZOOM_MIN, available / natural) : 1;
  deptZoomLevel = Math.round(deptZoomLevel * 100) / 100;
  applyDeptZoom();
}

function wireDeptZoomControls() {
  var inBtn = $("dept-zoom-in");
  var outBtn = $("dept-zoom-out");
  var resetBtn = $("dept-zoom-reset");
  if (inBtn) {
    inBtn.addEventListener("click", function () {
      deptZoomLevel = Math.min(DEPT_ZOOM_MAX, Math.round((deptZoomLevel + DEPT_ZOOM_STEP) * 100) / 100);
      applyDeptZoom();
    });
  }
  if (outBtn) {
    outBtn.addEventListener("click", function () {
      deptZoomLevel = Math.max(DEPT_ZOOM_MIN, Math.round((deptZoomLevel - DEPT_ZOOM_STEP) * 100) / 100);
      applyDeptZoom();
    });
  }
  if (resetBtn) {
    resetBtn.addEventListener("click", function () { fitDeptZoom(); });
  }
}

/* ---------- Модальное окно сотрудников подразделения ---------- */

function openDeptModal(name, parentName, members) {
  $("dept-modal-title").textContent = name;

  var sub = $("dept-modal-sub");
  if (parentName) {
    sub.textContent = "Подчиняется: " + parentName;
    sub.classList.remove("hidden");
  } else {
    sub.textContent = "";
    sub.classList.add("hidden");
  }

  var wrap = $("dept-modal-members");
  wrap.innerHTML = "";
  if (!members.length) {
    var emptyLine = document.createElement("div");
    emptyLine.className = "dept-empty-line";
    emptyLine.textContent = "В этом подразделении пока нет сотрудников";
    wrap.appendChild(emptyLine);
  } else {
    members.forEach(function (u) {
      wrap.appendChild(buildMemberRow(u));
    });
  }

  $("dept-modal").classList.remove("hidden");
}

function wireDeptModal() {
  var modal = $("dept-modal");
  var closeBtn = $("dept-modal-close-btn");
  if (!modal || !closeBtn) return;

  closeBtn.addEventListener("click", function () {
    modal.classList.add("hidden");
  });
  modal.addEventListener("click", function (e) {
    if (e.target === modal) {
      modal.classList.add("hidden");
    }
  });
}

/* ---------- Задачи (Phase 2) ---------- */

var taskAssignableUsers = [];
var taskAttachedFiles = [];
var currentTaskModalTask = null;

function formatTaskDateTime(iso) {
  var d = new Date(iso);
  return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function taskScoreBadgeClass(score) {
  if (score >= 80) return "task-score-good";
  if (score >= 50) return "task-score-mid";
  return "task-score-bad";
}

/* KPI-процент задачи "окончательный" (для среднего рейтинга) — задача
   выполнена или её дедлайн уже прошёл, а не "живой" убывающий по времени
   процент ещё активной задачи (Round 10, часть 2, 2026-09-17). */
function taskScoreIsFinal(task) {
  if (task.status === "done") return true;
  return new Date(task.deadline_at).getTime() <= Date.now();
}

function taskStatusInfo(task) {
  if (task.status === "done") {
    return { cls: "task-status-done", text: "Выполнена" };
  }
  if (task.is_overdue) {
    return { cls: "task-status-overdue", text: "Просрочена" };
  }
  return { cls: "task-status-new", text: "Новая" };
}

function formatFileSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " МБ";
  if (bytes >= 1024) return Math.round(bytes / 1024) + " КБ";
  return bytes + " Б";
}

/* Скачивание вложения через fetch с заголовком Authorization — обычная
   ссылка <a href> его не передаёт (у нас не cookie-based авторизация, а
   JWT в localStorage), эндпоинт вернул бы 401. Тянем файл как blob и
   скачиваем через временную ссылку с object URL. */
async function downloadTaskAttachment(attachment) {
  try {
    var res = await fetch("/tasks/attachments/" + attachment.id + "/download", { headers: authHeaders() });
    if (!res.ok) {
      throw new Error("Ошибка " + res.status);
    }
    var blob = await res.blob();
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = attachment.original_name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  } catch (err) {
    alert("Не удалось скачать файл: " + err.message);
  }
}

/* ----- Список задач (карточки) ----- */

function buildTaskCard(task, opts) {
  var card = document.createElement("div");
  card.className = "task-card";
  card.addEventListener("click", function () {
    openTaskModal(task);
  });

  var main = document.createElement("div");
  main.className = "task-card-main";

  var title = document.createElement("div");
  title.className = "task-card-title";
  title.textContent = task.title;
  main.appendChild(title);

  var metaParts = [];
  if (opts.showBothNames) {
    metaParts.push("Постановщик: " + task.creator_name);
    metaParts.push("Исполнитель: " + task.assignee_name);
  } else if (opts.showCreator) {
    metaParts.push("От: " + task.creator_name);
  } else if (opts.showAssignee) {
    metaParts.push("Кому: " + task.assignee_name);
  }
  metaParts.push("Срок: " + formatTaskDateTime(task.deadline_at));
  if (task.attachments.length) {
    metaParts.push(task.attachments.length + " файл(ов)");
  }

  var meta = document.createElement("div");
  meta.className = "task-card-meta";
  metaParts.forEach(function (text) {
    var span = document.createElement("span");
    span.textContent = text;
    meta.appendChild(span);
  });
  main.appendChild(meta);

  card.appendChild(main);

  var side = document.createElement("div");
  side.className = "task-card-side";

  var statusInfo = taskStatusInfo(task);
  var statusBadge = document.createElement("span");
  statusBadge.className = "task-status-badge " + statusInfo.cls;
  statusBadge.textContent = statusInfo.text;
  side.appendChild(statusBadge);

  if (task.score_percent !== null && task.score_percent !== undefined) {
    var scoreBadge = document.createElement("span");
    scoreBadge.className = "task-score-badge " + taskScoreBadgeClass(task.score_percent);
    scoreBadge.textContent = task.score_percent + "%";
    side.appendChild(scoreBadge);
  }

  if (task.status !== "done" && currentUser && task.assignee_id === currentUser.id) {
    var completeBtn = document.createElement("button");
    completeBtn.type = "button";
    completeBtn.className = "link-small task-complete-btn";
    completeBtn.textContent = "Выполнено";
    completeBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      completeTaskFromList(task);
    });
    side.appendChild(completeBtn);
  }

  card.appendChild(side);
  return card;
}

function renderTaskList(prefix, tasks, opts) {
  var list = $(prefix + "-list");
  var empty = $(prefix + "-empty");
  list.innerHTML = "";

  if (!tasks.length) {
    list.classList.add("hidden");
    if (empty) empty.classList.remove("hidden");
    return;
  }
  list.classList.remove("hidden");
  if (empty) empty.classList.add("hidden");

  tasks.forEach(function (task) {
    list.appendChild(buildTaskCard(task, opts));
  });
}

async function completeTaskFromList(task) {
  var sure = confirm('Отметить задачу «' + task.title + '» выполненной?');
  if (!sure) return;
  try {
    await apiPost("/tasks/" + task.id + "/complete");
    await loadTasksView(currentUser);
  } catch (err) {
    alert("Не удалось отметить задачу выполненной: " + err.message);
  }
}

/* ----- Рейтинг по срокам (средняя оценка по исполнителям) ----- */

function computeTaskRating(tasks) {
  var map = {};
  tasks.forEach(function (t) {
    if (t.score_percent === null || t.score_percent === undefined) return;
    if (!taskScoreIsFinal(t)) return;
    if (!map[t.assignee_id]) {
      map[t.assignee_id] = { name: t.assignee_name, sum: 0, count: 0 };
    }
    map[t.assignee_id].sum += t.score_percent;
    map[t.assignee_id].count += 1;
  });
  return Object.keys(map)
    .map(function (id) {
      var e = map[id];
      return { name: e.name, avg: Math.round((e.sum / e.count) * 10) / 10, count: e.count };
    })
    .sort(function (a, b) {
      return a.avg - b.avg;
    });
}

function renderTaskRating(tasks, heading) {
  var wrap = $("tasks-rating-wrap");
  var list = $("tasks-rating-list");
  list.innerHTML = "";

  var rows = computeTaskRating(tasks);
  if (!rows.length) {
    wrap.classList.add("hidden");
    return;
  }
  $("tasks-rating-heading").textContent = heading;
  wrap.classList.remove("hidden");

  rows.forEach(function (r) {
    var row = document.createElement("div");
    row.className = "task-rating-row";

    var nameEl = document.createElement("span");
    nameEl.className = "task-rating-name";
    nameEl.textContent = r.name + (r.count > 1 ? " (" + r.count + ")" : "");
    row.appendChild(nameEl);

    var scoreEl = document.createElement("span");
    scoreEl.className = "task-score-badge " + taskScoreBadgeClass(r.avg);
    scoreEl.textContent = r.avg + "%";
    row.appendChild(scoreEl);

    list.appendChild(row);
  });
}

function renderPersonalAverage(tasks) {
  var el = $("tasks-assigned-personal-avg");
  var scored = tasks.filter(function (t) {
    return t.score_percent !== null && t.score_percent !== undefined && taskScoreIsFinal(t);
  });
  if (!scored.length) {
    el.classList.add("hidden");
    return;
  }
  var sum = scored.reduce(function (s, t) {
    return s + t.score_percent;
  }, 0);
  var avg = Math.round((sum / scored.length) * 10) / 10;
  el.textContent = "Ваш средний рейтинг по срокам: " + avg + "%";
  el.classList.remove("hidden");
}

/* ----- Загрузка раздела ----- */

async function loadTasksView(me) {
  var isAdmin = hasRole(me, "company_admin");
  var deptFilter = $("tasks-department-filter");
  var filterValue = isAdmin && deptFilter ? deptFilter.value : "";
  var query = filterValue ? "?department_id=" + encodeURIComponent(filterValue) : "";
  var tasks = await apiGet("/tasks" + query);
  var canCreate = hasAnyRole(me, ["org_head", "dept_head"]);

  var createBtn = $("show-create-task-btn");
  if (createBtn) createBtn.classList.toggle("hidden", !canCreate);

  if (canCreate) {
    taskAssignableUsers = await apiGet("/tasks/assignable-users");
    populateTaskAssigneeSelect();
  }

  if (isAdmin) {
    $("tasks-assigned-heading").textContent = "Все задачи компании";
    $("tasks-assigned-personal-avg").classList.add("hidden");
    $("tasks-created-wrap").classList.add("hidden");

    /* Фильтр по отделам (Round 10) — только для администратора компании,
       который видит вообще все задачи. Список отделов подгружается один раз
       (dataset.wired), сам фильтр при смене значения перезапускает загрузку
       раздела с новым query-параметром. */
    if (deptFilter) {
      deptFilter.classList.remove("hidden");
      if (!deptFilter.dataset.wired) {
        var departments = await apiGet("/departments");
        populateDepartmentSelect(deptFilter, departments, { placeholder: "Все отделы" });
        deptFilter.value = filterValue;
        deptFilter.dataset.wired = "1";
        deptFilter.addEventListener("change", function () {
          loadTasksView(currentUser);
        });
      }
    }

    renderTaskList("tasks-assigned", tasks, { showBothNames: true });
    renderTaskRating(tasks, "Средний рейтинг сотрудников по срокам");
  } else {
    if (deptFilter) deptFilter.classList.add("hidden");
    var assigned = tasks.filter(function (t) {
      return t.assignee_id === me.id;
    });
    var created = tasks.filter(function (t) {
      return t.creator_id === me.id;
    });

    $("tasks-assigned-heading").textContent = "Мне назначены";
    renderTaskList("tasks-assigned", assigned, { showCreator: true });
    renderPersonalAverage(assigned);

    if (canCreate) {
      $("tasks-created-wrap").classList.remove("hidden");
      renderTaskList("tasks-created", created, { showAssignee: true });
      var ratingHeading =
        hasRole(me, "org_head")
          ? "Средний рейтинг руководителей подразделений по срокам"
          : "Средний рейтинг сотрудников подразделения по срокам";
      renderTaskRating(created, ratingHeading);
    } else {
      $("tasks-created-wrap").classList.add("hidden");
      $("tasks-rating-wrap").classList.add("hidden");
    }
  }
}

/* ----- Форма постановки задачи ----- */

function populateTaskAssigneeSelect() {
  var select = $("task-assignee");
  var currentValue = select.value;
  select.innerHTML = '<option value="">— выберите —</option>';
  taskAssignableUsers.forEach(function (u) {
    var opt = document.createElement("option");
    opt.value = u.id;
    opt.textContent = u.full_name + (u.position ? " — " + u.position : "");
    select.appendChild(opt);
  });
  if (currentValue) select.value = currentValue;
}

function renderTaskFilesList() {
  var wrap = $("task-files-list");
  wrap.innerHTML = "";
  taskAttachedFiles.forEach(function (file, idx) {
    var row = document.createElement("div");
    row.textContent = file.name + " (" + formatFileSize(file.size) + ") ";
    var removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "link-small";
    removeBtn.textContent = "убрать";
    removeBtn.addEventListener("click", function () {
      taskAttachedFiles.splice(idx, 1);
      renderTaskFilesList();
    });
    row.appendChild(removeBtn);
    wrap.appendChild(row);
  });
}

function wireTaskCreateForm() {
  var showBtn = $("show-create-task-btn");
  var card = $("task-create-card");
  var form = $("task-create-form");
  var cancelBtn = $("cancel-task-create-btn");
  var filesInput = $("task-files");

  if (!showBtn || !form) return;

  showBtn.addEventListener("click", function () {
    setError("task-create-error", "");
    $("task-deadline").min = new Date().toISOString().slice(0, 10);
    card.classList.remove("hidden");
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  cancelBtn.addEventListener("click", function () {
    card.classList.add("hidden");
    form.reset();
    taskAttachedFiles = [];
    renderTaskFilesList();
  });

  filesInput.addEventListener("change", function () {
    taskAttachedFiles = taskAttachedFiles.concat(Array.prototype.slice.call(filesInput.files));
    filesInput.value = "";
    renderTaskFilesList();
  });

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    setError("task-create-error", "");

    var assigneeId = $("task-assignee").value;
    if (!assigneeId) {
      setError("task-create-error", "Выберите исполнителя");
      return;
    }

    var formData = new FormData();
    formData.append("title", $("task-title").value.trim());
    formData.append("description", $("task-description").value.trim());
    formData.append("assignee_id", assigneeId);
    formData.append("deadline_date", $("task-deadline").value);
    taskAttachedFiles.forEach(function (file) {
      formData.append("files", file);
    });

    try {
      await apiPostForm("/tasks", formData);
      card.classList.add("hidden");
      form.reset();
      taskAttachedFiles = [];
      renderTaskFilesList();
      await loadTasksView(currentUser);
    } catch (err) {
      setError("task-create-error", err.message);
    }
  });
}

/* ----- Модальное окно задачи ----- */

function openTaskModal(task) {
  currentTaskModalTask = task;
  $("task-modal-title").textContent = task.title;

  var statusInfo = taskStatusInfo(task);
  var metaParts = [
    "Постановщик: " + task.creator_name,
    "Исполнитель: " + task.assignee_name,
    "Поставлена: " + formatTaskDateTime(task.created_at),
    "Срок: " + formatTaskDateTime(task.deadline_at),
    "Статус: " + statusInfo.text,
  ];
  if (task.done_at) {
    metaParts.push("Выполнена: " + formatTaskDateTime(task.done_at));
  }
  if (task.score_percent !== null && task.score_percent !== undefined) {
    metaParts.push("Оценка по срокам: " + task.score_percent + "%");
  }
  var metaWrap = $("task-modal-meta");
  metaWrap.innerHTML = "";
  metaParts.forEach(function (text) {
    var span = document.createElement("span");
    span.textContent = text;
    metaWrap.appendChild(span);
  });

  $("task-modal-description").textContent = task.description || "Без описания.";

  var attachWrap = $("task-modal-attachments");
  attachWrap.innerHTML = "";
  task.attachments.forEach(function (a) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "link-small task-attachment-link";
    btn.textContent = "📎 " + a.original_name + " (" + formatFileSize(a.size_bytes) + ")";
    btn.addEventListener("click", function () {
      downloadTaskAttachment(a);
    });
    attachWrap.appendChild(btn);
  });

  var completeBtn = $("task-modal-complete-btn");
  if (task.status !== "done" && currentUser && task.assignee_id === currentUser.id) {
    completeBtn.classList.remove("hidden");
  } else {
    completeBtn.classList.add("hidden");
  }

  /* Редактирование/удаление любой задачи — только администратор компании
     (Round 10, см. concept.md). */
  var isAdmin = hasRole(currentUser, "company_admin");
  var editBtn = $("task-modal-edit-btn");
  var deleteBtn = $("task-modal-delete-btn");
  if (editBtn) editBtn.classList.toggle("hidden", !isAdmin);
  if (deleteBtn) deleteBtn.classList.toggle("hidden", !isAdmin);

  $("task-modal").classList.remove("hidden");
}

function wireTaskModal() {
  var modal = $("task-modal");
  var closeBtn = $("task-modal-close-btn");
  var completeBtn = $("task-modal-complete-btn");
  var editBtn = $("task-modal-edit-btn");
  var deleteBtn = $("task-modal-delete-btn");
  if (!modal || !closeBtn) return;

  closeBtn.addEventListener("click", function () {
    modal.classList.add("hidden");
  });
  modal.addEventListener("click", function (e) {
    if (e.target === modal) modal.classList.add("hidden");
  });
  completeBtn.addEventListener("click", async function () {
    if (!currentTaskModalTask) return;
    var sure = confirm('Отметить задачу «' + currentTaskModalTask.title + '» выполненной?');
    if (!sure) return;
    try {
      await apiPost("/tasks/" + currentTaskModalTask.id + "/complete");
      modal.classList.add("hidden");
      await loadTasksView(currentUser);
    } catch (err) {
      alert("Не удалось отметить задачу выполненной: " + err.message);
    }
  });

  if (editBtn) {
    editBtn.addEventListener("click", function () {
      if (!currentTaskModalTask) return;
      modal.classList.add("hidden");
      openTaskEditModal(currentTaskModalTask);
    });
  }

  if (deleteBtn) {
    deleteBtn.addEventListener("click", async function () {
      if (!currentTaskModalTask) return;
      var sure = confirm('Удалить задачу «' + currentTaskModalTask.title + '»? Это необратимо.');
      if (!sure) return;
      try {
        await apiDelete("/tasks/" + currentTaskModalTask.id);
        modal.classList.add("hidden");
        await loadTasksView(currentUser);
      } catch (err) {
        alert("Не удалось удалить задачу: " + err.message);
      }
    });
  }
}

/* ----- Редактирование задачи администратором компании (Round 10) ----- */

var taskEditAllUsers = [];

function populateTaskEditAssigneeSelect(currentAssigneeId) {
  var select = $("task-edit-assignee");
  if (!select) return;
  select.innerHTML = "";
  taskEditAllUsers.forEach(function (u) {
    var opt = document.createElement("option");
    opt.value = u.id;
    opt.textContent = u.full_name + (u.position ? " — " + u.position : "");
    select.appendChild(opt);
  });
  select.value = currentAssigneeId;
}

async function openTaskEditModal(task) {
  var modal = $("task-edit-modal");
  if (!modal) return;
  setError("task-edit-error", "");

  /* Администратор компании может переназначить задачу любому активному
     сотруднику компании (не только по иерархии постановщик->исполнитель,
     как при создании) — список берём из общего /users, а не
     /tasks/assignable-users. */
  var allUsers = await apiGet("/users");
  taskEditAllUsers = allUsers.filter(function (u) {
    return u.is_active || u.id === task.assignee_id;
  });
  populateTaskEditAssigneeSelect(task.assignee_id);

  $("task-edit-title").value = task.title;
  $("task-edit-description").value = task.description || "";
  $("task-edit-deadline").value = task.deadline_at.slice(0, 10);
  modal.dataset.taskId = task.id;
  modal.classList.remove("hidden");
}

function wireTaskEditModal() {
  var modal = $("task-edit-modal");
  var form = $("task-edit-form");
  var cancelBtn = $("task-edit-cancel-btn");
  if (!modal || !form) return;

  cancelBtn.addEventListener("click", function () {
    modal.classList.add("hidden");
  });
  modal.addEventListener("click", function (e) {
    if (e.target === modal) modal.classList.add("hidden");
  });

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    setError("task-edit-error", "");
    var taskId = modal.dataset.taskId;
    var payload = {
      title: $("task-edit-title").value.trim(),
      description: $("task-edit-description").value.trim(),
      assignee_id: Number($("task-edit-assignee").value),
      deadline_date: $("task-edit-deadline").value,
    };
    try {
      await apiPatch("/tasks/" + taskId, payload);
      modal.classList.add("hidden");
      await loadTasksView(currentUser);
    } catch (err) {
      setError("task-edit-error", err.message);
    }
  });
}

function wireTasksView() {
  wireTaskCreateForm();
  wireTaskModal();
  wireTaskEditModal();
}

/* ---------- Служебные записки (Round 10, часть 2, 2026-09-17) ----------
   Сотрудники подают записки по видам (MemoTemplate), настроенным
   администратором компании: набор полей + цепочка согласования. Согласование
   последовательное — шаги видны/активируются по очереди (см. memo_service.py
   на бэкенде). Экран состоит из вкладок внутри одного раздела сайдбара. */

var MEMO_STATUS_LABELS = { pending: "На согласовании", approved: "Согласована", rejected: "Отклонена" };
var MEMO_STATUS_CLASS = { pending: "task-status-new", approved: "task-status-done", rejected: "task-status-overdue" };
var MEMO_STEP_STATUS_LABELS = { waiting: "Ожидает очереди", pending: "На рассмотрении", approved: "Согласован", rejected: "Отклонён" };
var MEMO_FIELD_TYPE_LABELS = { text: "Текст", number: "Число", currency: "Валюта", date: "Дата" };

var memoTemplatesCache = [];
var memoUsersCache = [];
var currentMemoSubview = null;
var MEMO_SUBVIEWS = ["memo-sub-submit", "memo-sub-mine", "memo-sub-approve", "memo-sub-templates", "memo-sub-overdue"];

function formatMemoDateTime(iso) {
  if (!iso) return "—";
  return formatTaskDateTime(iso);
}

function memoTemplateById(id) {
  return memoTemplatesCache.find(function (t) {
    return t.id === id;
  }) || null;
}

function userNameById(id) {
  var u = memoUsersCache.find(function (u2) {
    return u2.id === id;
  });
  return u ? u.full_name : "#" + id;
}

function memoUserById(id) {
  return (
    memoUsersCache.find(function (u2) {
      return u2.id === id;
    }) || null
  );
}

/* ----- Вкладки внутри раздела ----- */

function showMemoSubview(id) {
  MEMO_SUBVIEWS.forEach(function (vid) {
    var el = $(vid);
    if (el) el.classList.toggle("hidden", vid !== id);
  });
  document.querySelectorAll(".memo-subnav-item").forEach(function (btn) {
    btn.classList.toggle("active", btn.dataset.subview === id);
  });
}

async function loadMemoSubview(subviewId, me) {
  if (subviewId === "memo-sub-submit") await loadMemoSubmitView(me);
  else if (subviewId === "memo-sub-mine") await loadMemoMineView(me);
  else if (subviewId === "memo-sub-approve") await loadMemoApproveView(me);
  else if (subviewId === "memo-sub-templates") await loadMemoTemplatesView(me);
  else if (subviewId === "memo-sub-overdue") await loadMemoOverdueView(me);
}

function makeMemoSubnavButton(label, subviewId, me) {
  var btn = document.createElement("button");
  btn.type = "button";
  btn.className = "memo-subnav-item";
  btn.textContent = label;
  btn.dataset.subview = subviewId;
  btn.addEventListener("click", async function () {
    if (subviewId === currentMemoSubview) return;
    currentMemoSubview = subviewId;
    showMemoSubview(subviewId);
    try {
      await loadMemoSubview(subviewId, me);
    } catch (err) {
      alert("Не удалось загрузить раздел: " + err.message);
    }
  });
  return btn;
}

// Сбрасывает подменю «Служебные записки», чтобы при входе под другим
// пользователем оно перестроилось под его роли (фикс 2026-09-28).
function resetMemoSubnav() {
  var nav = $("memo-subnav");
  nav.innerHTML = "";
  delete nav.dataset.built;
  currentMemoSubview = null;
}

function buildMemoSubnav(me) {
  var nav = $("memo-subnav");
  if (nav.dataset.built) return;
  nav.dataset.built = "1";

  nav.appendChild(makeMemoSubnavButton("Подать записку", "memo-sub-submit", me));
  nav.appendChild(makeMemoSubnavButton("Мои записки", "memo-sub-mine", me));
  nav.appendChild(makeMemoSubnavButton("На согласование", "memo-sub-approve", me));
  if (hasRole(me, "company_admin")) {
    nav.appendChild(makeMemoSubnavButton("Виды записок", "memo-sub-templates", me));
  }
  if (hasAnyRole(me, ["company_admin", "org_head"])) {
    nav.appendChild(makeMemoSubnavButton("Просрочки", "memo-sub-overdue", me));
  }
}

async function loadMemosView(me) {
  buildMemoSubnav(me);
  memoUsersCache = await apiGet("/users");
  memoTemplatesCache = await apiGet("/memo-templates");

  if (!currentMemoSubview) currentMemoSubview = "memo-sub-submit";
  showMemoSubview(currentMemoSubview);
  await loadMemoSubview(currentMemoSubview, me);
}

/* ----- Подать записку ----- */

/* Живое форматирование суммы в поле ввода (Round 10, часть 2, доп. правка,
   2026-09-18) — по просьбе показывать разряды через пробел уже во время
   набора (500000 -> "500 000"), а не только при последующем отображении
   (см. formatMoneyAmount ниже). Поле держим как type="text" (в type="number"
   браузер не даёт вставить пробелы), а реальное число парсим отдельно
   через parseFormattedMoneyInput при сборе значений формы. */
function attachLiveMoneyFormatting(input) {
  input.addEventListener("input", function () {
    var raw = input.value;
    var caret = input.selectionStart == null ? raw.length : input.selectionStart;
    var digitsBeforeCaret = raw.slice(0, caret).replace(/[^\d]/g, "").length;

    var cleaned = raw.replace(/[^\d.,]/g, "");
    var sepIndex = cleaned.search(/[.,]/);
    var intPart, fracPart;
    if (sepIndex === -1) {
      intPart = cleaned;
      fracPart = "";
    } else {
      intPart = cleaned.slice(0, sepIndex);
      fracPart = "." + cleaned.slice(sepIndex + 1).replace(/[.,]/g, "");
    }
    intPart = intPart.replace(/^0+(?=\d)/, "");
    var formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    var newValue = formattedInt + fracPart;
    input.value = newValue;

    var pos = 0;
    var seen = 0;
    while (pos < newValue.length && seen < digitsBeforeCaret) {
      if (/\d/.test(newValue[pos])) seen++;
      pos++;
    }
    input.setSelectionRange(pos, pos);
  });
}

function parseFormattedMoneyInput(value) {
  var cleaned = String(value)
    .replace(/[^\d.,]/g, "")
    .replace(",", ".");
  var firstDot = cleaned.indexOf(".");
  if (firstDot !== -1) {
    cleaned = cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, "");
  }
  return cleaned === "" ? NaN : Number(cleaned);
}

function buildMemoFieldInput(field) {
  var wrap = document.createElement("label");
  wrap.className = "memo-field-input-wrap";
  var labelText = document.createElement("span");
  labelText.textContent = field.label + (field.required ? "" : " (необязательно)");
  wrap.appendChild(labelText);

  if (field.field_type === "currency") {
    var row = document.createElement("span");
    row.className = "memo-currency-row";
    var amountInput = document.createElement("input");
    amountInput.type = "text";
    amountInput.inputMode = "decimal";
    amountInput.autocomplete = "off";
    amountInput.placeholder = "0";
    amountInput.dataset.fieldId = field.id;
    amountInput.dataset.role = "amount";
    if (field.required) amountInput.required = true;
    attachLiveMoneyFormatting(amountInput);
    var currencySelect = document.createElement("select");
    currencySelect.dataset.fieldId = field.id;
    currencySelect.dataset.role = "currency";
    ["KZT", "USD", "EUR"].forEach(function (c) {
      var opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      currencySelect.appendChild(opt);
    });
    row.appendChild(amountInput);
    row.appendChild(currencySelect);
    wrap.appendChild(row);
  } else if (field.field_type === "number") {
    var numInput = document.createElement("input");
    numInput.type = "number";
    numInput.step = "any";
    numInput.dataset.fieldId = field.id;
    numInput.dataset.role = "value";
    if (field.required) numInput.required = true;
    wrap.appendChild(numInput);
  } else if (field.field_type === "date") {
    var dateInput = document.createElement("input");
    dateInput.type = "date";
    dateInput.dataset.fieldId = field.id;
    dateInput.dataset.role = "value";
    if (field.required) dateInput.required = true;
    wrap.appendChild(dateInput);
  } else {
    var textInput = document.createElement("textarea");
    textInput.rows = 3;
    if (field.max_length) textInput.maxLength = field.max_length;
    textInput.dataset.fieldId = field.id;
    textInput.dataset.role = "value";
    if (field.required) textInput.required = true;
    wrap.appendChild(textInput);
  }
  return wrap;
}

function renderMemoSubmitFields(template) {
  var wrap = $("memo-submit-fields");
  wrap.innerHTML = "";
  if (!template) return;
  template.fields
    .slice()
    .sort(function (a, b) {
      return a.order_index - b.order_index;
    })
    .forEach(function (f) {
      wrap.appendChild(buildMemoFieldInput(f));
    });
}

function collectMemoSubmitValues(template) {
  var values = {};
  template.fields.forEach(function (f) {
    if (f.field_type === "currency") {
      var amountEl = document.querySelector('[data-field-id="' + f.id + '"][data-role="amount"]');
      var currencyEl = document.querySelector('[data-field-id="' + f.id + '"][data-role="currency"]');
      if (amountEl && amountEl.value !== "") {
        values[String(f.id)] = { amount: parseFormattedMoneyInput(amountEl.value), currency: currencyEl.value };
      }
    } else if (f.field_type === "number") {
      var numEl = document.querySelector('[data-field-id="' + f.id + '"][data-role="value"]');
      if (numEl && numEl.value !== "") values[String(f.id)] = Number(numEl.value);
    } else {
      var txtEl = document.querySelector('[data-field-id="' + f.id + '"][data-role="value"]');
      if (txtEl && txtEl.value.trim() !== "") values[String(f.id)] = txtEl.value.trim();
    }
  });
  return values;
}

function populateMemoTemplateSelect() {
  var select = $("memo-submit-template");
  select.innerHTML = '<option value="">— выберите —</option>';
  memoTemplatesCache
    .filter(function (t) {
      return t.is_active;
    })
    .forEach(function (t) {
      var opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = t.name;
      select.appendChild(opt);
    });
}

async function loadMemoSubmitView(me) {
  populateMemoTemplateSelect();
  var hasActive = memoTemplatesCache.some(function (t) {
    return t.is_active;
  });
  $("memo-submit-card").classList.toggle("hidden", !hasActive);
  $("memo-submit-empty").classList.toggle("hidden", hasActive);
  $("memo-submit-fields").innerHTML = "";
  $("memo-submit-btn").disabled = true;
}

function wireMemoSubmitForm() {
  var select = $("memo-submit-template");
  var form = $("memo-submit-form");
  var submitBtn = $("memo-submit-btn");
  var attachmentWrap = $("memo-submit-attachment-wrap");
  var attachmentInput = $("memo-submit-attachment");
  if (!form) return;

  select.addEventListener("change", function () {
    var tpl = select.value ? memoTemplateById(Number(select.value)) : null;
    renderMemoSubmitFields(tpl);
    submitBtn.disabled = !tpl;
    attachmentWrap.classList.toggle("hidden", !(tpl && tpl.allow_attachment));
    if (!(tpl && tpl.allow_attachment)) attachmentInput.value = "";
  });

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    setError("memo-submit-error", "");
    var tpl = select.value ? memoTemplateById(Number(select.value)) : null;
    if (!tpl) {
      setError("memo-submit-error", "Выберите вид записки");
      return;
    }
    var values = collectMemoSubmitValues(tpl);
    try {
      var memo = await apiPost("/memos", { template_id: tpl.id, values: values });
      if (tpl.allow_attachment && attachmentInput.files && attachmentInput.files[0]) {
        var formData = new FormData();
        formData.append("file", attachmentInput.files[0]);
        await apiPostForm("/memos/" + memo.id + "/attachment", formData);
      }
      form.reset();
      $("memo-submit-fields").innerHTML = "";
      attachmentWrap.classList.add("hidden");
      submitBtn.disabled = true;
      currentMemoSubview = "memo-sub-mine";
      showMemoSubview("memo-sub-mine");
      await loadMemoMineView(currentUser);
    } catch (err) {
      setError("memo-submit-error", err.message);
    }
  });
}

/* Скачивание вложения записки — тот же паттерн, что и у вложений задач
   (Bearer-токен через fetch + Blob, а не голая <a href>-ссылка). */
async function downloadMemoAttachment(memo) {
  try {
    var res = await fetch("/memos/" + memo.id + "/attachment/download", { headers: authHeaders() });
    if (!res.ok) {
      throw new Error("Ошибка " + res.status);
    }
    var blob = await res.blob();
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = memo.attachment_original_name || "attachment";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  } catch (err) {
    alert("Не удалось скачать вложение: " + err.message);
  }
}

/* ----- Мои записки / На согласование (список карточек) ----- */

function buildMemoCard(memo, opts) {
  var card = document.createElement("div");
  card.className = "task-card";
  card.addEventListener("click", function () {
    openMemoDetailModal(memo, opts);
  });

  var main = document.createElement("div");
  main.className = "task-card-main";

  var tpl = memoTemplateById(memo.template_id);
  var title = document.createElement("div");
  title.className = "task-card-title";
  title.textContent = tpl ? tpl.name : "Записка #" + memo.id;
  main.appendChild(title);

  var metaParts = [];
  if (opts.showAuthor) metaParts.push("От: " + userNameById(memo.author_id));
  metaParts.push("Подана: " + formatMemoDateTime(memo.created_at));
  if (memo.status === "pending") {
    var activeStep = memo.steps.find(function (s) {
      return s.status === "pending";
    });
    if (activeStep) metaParts.push("Ожидает: " + userNameById(activeStep.approver_id));
  }

  var meta = document.createElement("div");
  meta.className = "task-card-meta";
  metaParts.forEach(function (text) {
    var span = document.createElement("span");
    span.textContent = text;
    meta.appendChild(span);
  });
  main.appendChild(meta);
  card.appendChild(main);

  var side = document.createElement("div");
  side.className = "task-card-side";
  var badge = document.createElement("span");
  badge.className = "task-status-badge " + (MEMO_STATUS_CLASS[memo.status] || "task-status-new");
  badge.textContent = MEMO_STATUS_LABELS[memo.status] || memo.status;
  side.appendChild(badge);
  card.appendChild(side);

  return card;
}

function renderMemoList(prefix, memos, opts) {
  var list = $(prefix + "-list");
  var empty = $(prefix + "-empty");
  list.innerHTML = "";

  if (!memos.length) {
    list.classList.add("hidden");
    if (empty) empty.classList.remove("hidden");
    return;
  }
  list.classList.remove("hidden");
  if (empty) empty.classList.add("hidden");

  memos.forEach(function (m) {
    list.appendChild(buildMemoCard(m, opts));
  });
}

/* ----- Мои записки: таблица с фильтрами (Round 10, часть 2, доп. правка,
   2026-09-18) — вместо карточек, по которым нужно было кликать по одной,
   чтобы увидеть суть, показываем сразу таблицу со сводкой по каждой записке
   (вид, описание, сумма, статус, дата) плюс фильтр по статусу и периоду
   подачи. Список по-прежнему кликабелен — открывает то же модальное окно
   с полной историей согласования. */

var memoMineCache = [];

function formatMoneyAmount(amount) {
  var n = Number(amount);
  if (isNaN(n)) return String(amount);
  return n.toLocaleString("ru-RU");
}

function summarizeMemoValues(memo) {
  var tpl = memoTemplateById(memo.template_id);
  var descParts = [];
  var amountText = "—";
  if (tpl) {
    tpl.fields
      .slice()
      .sort(function (a, b) {
        return a.order_index - b.order_index;
      })
      .forEach(function (f) {
        var raw = memo.values[String(f.id)];
        if (raw === undefined || raw === null || raw === "") return;
        if (f.field_type === "currency" && typeof raw === "object") {
          if (amountText === "—") amountText = formatMoneyAmount(raw.amount) + " " + raw.currency;
        } else {
          descParts.push(String(raw));
        }
      });
  }
  return { description: descParts.length ? descParts.join("; ") : "—", amount: amountText };
}

function buildMemoMineRow(memo) {
  var tpl = memoTemplateById(memo.template_id);
  var summary = summarizeMemoValues(memo);

  var tr = document.createElement("tr");
  tr.addEventListener("click", function () {
    openMemoDetailModal(memo, { showAuthor: false, mode: "view" });
  });

  var tdNumber = document.createElement("td");
  tdNumber.textContent = "№ " + memo.number;
  tr.appendChild(tdNumber);

  var tdName = document.createElement("td");
  tdName.textContent = tpl ? tpl.name : "Записка #" + memo.id;
  tr.appendChild(tdName);

  var tdDesc = document.createElement("td");
  tdDesc.className = "memo-table-desc";
  tdDesc.textContent = summary.description;
  tdDesc.title = summary.description;
  tr.appendChild(tdDesc);

  var tdAmount = document.createElement("td");
  tdAmount.textContent = summary.amount;
  tr.appendChild(tdAmount);

  var tdStatus = document.createElement("td");
  var badge = document.createElement("span");
  badge.className = "task-status-badge " + (MEMO_STATUS_CLASS[memo.status] || "task-status-new");
  badge.textContent = MEMO_STATUS_LABELS[memo.status] || memo.status;
  tdStatus.appendChild(badge);
  tr.appendChild(tdStatus);

  var tdDate = document.createElement("td");
  tdDate.textContent = formatMemoDateTime(memo.created_at);
  tr.appendChild(tdDate);

  return tr;
}

function renderMemoMineTable() {
  var table = $("memo-mine-table");
  var body = $("memo-mine-table-body");
  var empty = $("memo-mine-empty");
  var filteredEmpty = $("memo-mine-filtered-empty");
  body.innerHTML = "";

  if (!memoMineCache.length) {
    table.classList.add("hidden");
    filteredEmpty.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");

  var statusFilter = $("memo-mine-filter-status").value;
  var fromFilter = $("memo-mine-filter-from").value;
  var toFilter = $("memo-mine-filter-to").value;

  var filtered = memoMineCache.filter(function (m) {
    if (statusFilter && m.status !== statusFilter) return false;
    var day = (m.created_at || "").slice(0, 10);
    if (fromFilter && day < fromFilter) return false;
    if (toFilter && day > toFilter) return false;
    return true;
  });

  if (!filtered.length) {
    table.classList.add("hidden");
    filteredEmpty.classList.remove("hidden");
    return;
  }
  filteredEmpty.classList.add("hidden");
  table.classList.remove("hidden");
  filtered.forEach(function (m) {
    body.appendChild(buildMemoMineRow(m));
  });
}

function wireMemoMineFilters() {
  var statusSelect = $("memo-mine-filter-status");
  var fromInput = $("memo-mine-filter-from");
  var toInput = $("memo-mine-filter-to");
  var resetBtn = $("memo-mine-filter-reset");
  if (!statusSelect || statusSelect.dataset.wired) return;
  statusSelect.dataset.wired = "1";

  [statusSelect, fromInput, toInput].forEach(function (el) {
    el.addEventListener("change", renderMemoMineTable);
  });
  resetBtn.addEventListener("click", function () {
    statusSelect.value = "";
    fromInput.value = "";
    toInput.value = "";
    renderMemoMineTable();
  });
}

async function loadMemoMineView(me) {
  memoMineCache = await apiGet("/memos/mine");
  renderMemoMineTable();
}

async function loadMemoApproveView(me) {
  var memos = await apiGet("/memos/pending-approval");
  renderMemoList("memo-approve", memos, { showAuthor: true, mode: "decide" });
}

/* ----- Модальное окно записки (просмотр + решение согласующего) ----- */

var currentMemoModalMemo = null;
var currentMemoModalOpts = null;

function openMemoDetailModal(memo, opts) {
  currentMemoModalMemo = memo;
  currentMemoModalOpts = opts || {};
  var tpl = memoTemplateById(memo.template_id);
  $("memo-detail-title").textContent = tpl ? tpl.name : "Записка #" + memo.id;

  var metaParts = [
    "№ " + memo.number,
    "Автор: " + userNameById(memo.author_id),
    "Подана: " + formatMemoDateTime(memo.created_at),
    "Статус: " + (MEMO_STATUS_LABELS[memo.status] || memo.status),
  ];
  if (memo.decided_at) metaParts.push("Решение принято: " + formatMemoDateTime(memo.decided_at));
  var metaWrap = $("memo-detail-meta");
  metaWrap.innerHTML = "";
  metaParts.forEach(function (text) {
    var span = document.createElement("span");
    span.textContent = text;
    metaWrap.appendChild(span);
  });

  var fieldsWrap = $("memo-detail-fields");
  fieldsWrap.innerHTML = "";
  if (tpl) {
    tpl.fields
      .slice()
      .sort(function (a, b) {
        return a.order_index - b.order_index;
      })
      .forEach(function (f) {
        var raw = memo.values[String(f.id)];
        var row = document.createElement("div");
        row.className = "memo-detail-field-row";
        var label = document.createElement("div");
        label.className = "memo-detail-field-label";
        label.textContent = f.label;
        row.appendChild(label);
        var value = document.createElement("div");
        value.className = "memo-detail-field-value";
        if (raw === undefined || raw === null || raw === "") {
          value.textContent = "—";
        } else if (f.field_type === "currency" && raw && typeof raw === "object") {
          value.textContent = formatMoneyAmount(raw.amount) + " " + raw.currency;
        } else {
          value.textContent = String(raw);
        }
        row.appendChild(value);
        fieldsWrap.appendChild(row);
      });
  }

  var attachmentBtn = $("memo-detail-attachment-btn");
  attachmentBtn.classList.toggle("hidden", !memo.attachment_original_name);
  attachmentBtn.textContent = "📎 Скачать: " + (memo.attachment_original_name || "");

  var printBtn = $("memo-detail-print-btn");
  if (printBtn) printBtn.classList.toggle("hidden", memo.status !== "approved");

  var stepsWrap = $("memo-detail-steps");
  stepsWrap.innerHTML = "";
  memo.steps
    .slice()
    .sort(function (a, b) {
      return a.step_order - b.step_order;
    })
    .forEach(function (s) {
      var row = document.createElement("div");
      row.className = "memo-detail-step-row memo-step-status-" + s.status;

      var main = document.createElement("div");
      main.textContent = s.step_order + ". " + userNameById(s.approver_id) + " — " + (MEMO_STEP_STATUS_LABELS[s.status] || s.status);
      row.appendChild(main);

      if (s.deadline_at && (s.status === "pending" || s.status === "waiting")) {
        var dl = document.createElement("div");
        dl.className = "memo-detail-step-sub";
        dl.textContent = "Срок: " + formatMemoDateTime(s.deadline_at) + (s.is_overdue ? " (просрочено)" : "");
        row.appendChild(dl);
      }
      if (s.decided_at) {
        var dec = document.createElement("div");
        dec.className = "memo-detail-step-sub";
        dec.textContent = "Решение: " + formatMemoDateTime(s.decided_at);
        row.appendChild(dec);
      }
      if (s.comment) {
        var comment = document.createElement("div");
        comment.className = "memo-detail-step-sub";
        comment.textContent = "Комментарий: " + s.comment;
        row.appendChild(comment);
      }

      stepsWrap.appendChild(row);
    });

  var decideBlock = $("memo-decide-block");
  var canDecide =
    currentMemoModalOpts.mode === "decide" &&
    memo.status === "pending" &&
    memo.steps.some(function (s) {
      return s.status === "pending" && s.approver_id === currentUser.id;
    });
  decideBlock.classList.toggle("hidden", !canDecide);
  $("memo-decide-comment").value = "";
  setError("memo-decide-error", "");

  $("memo-detail-modal").classList.remove("hidden");
}

function wireMemoDetailModal() {
  var modal = $("memo-detail-modal");
  if (!modal) return;

  $("memo-detail-close-btn").addEventListener("click", function () {
    modal.classList.add("hidden");
  });
  modal.addEventListener("click", function (e) {
    if (e.target === modal) modal.classList.add("hidden");
  });

  $("memo-detail-attachment-btn").addEventListener("click", function () {
    if (currentMemoModalMemo) downloadMemoAttachment(currentMemoModalMemo);
  });

  var printBtn = $("memo-detail-print-btn");
  if (printBtn) {
    printBtn.addEventListener("click", function () {
      if (currentMemoModalMemo) printMemoDetail(currentMemoModalMemo);
    });
  }

  async function decide(approve) {
    if (!currentMemoModalMemo) return;
    setError("memo-decide-error", "");
    try {
      await apiPost("/memos/" + currentMemoModalMemo.id + "/decide", {
        approve: approve,
        comment: $("memo-decide-comment").value.trim() || null,
      });
      modal.classList.add("hidden");
      await loadMemoApproveView(currentUser);
    } catch (err) {
      setError("memo-decide-error", err.message);
    }
  }

  $("memo-approve-btn").addEventListener("click", function () {
    decide(true);
  });
  $("memo-reject-btn").addEventListener("click", function () {
    var sure = confirm("Отклонить записку?");
    if (!sure) return;
    decide(false);
  });
}

/* ----- Печатная форма согласованной записки (Round 10, часть 2, доп.
   правка, 2026-09-18) — общий бланк для всех видов записок (не только
   служебных): собирается в скрытый #memo-print-area и выводится через
   window.print(); на экране остаётся скрытым (см. .memo-print-area и
   @media print в style.css). Доступно только для memo.status === "approved"
   (кнопка "Печать" показывается только у согласованных записок — см.
   openMemoDetailModal). ----- */

function buildMemoPrintTable(className, headers, rows) {
  var table = document.createElement("table");
  table.className = "memo-print-table " + className;
  if (headers) {
    var thead = document.createElement("thead");
    var headRow = document.createElement("tr");
    headers.forEach(function (h) {
      var th = document.createElement("th");
      th.textContent = h;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);
  }
  var tbody = document.createElement("tbody");
  rows.forEach(function (cells) {
    var tr = document.createElement("tr");
    cells.forEach(function (cellSpec) {
      var td = document.createElement("td");
      if (cellSpec && typeof cellSpec === "object") {
        td.textContent = cellSpec.text;
        if (cellSpec.className) td.className = cellSpec.className;
      } else {
        td.textContent = cellSpec;
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  return table;
}

function printMemoDetail(memo) {
  var area = $("memo-print-area");
  if (!area) return;
  area.innerHTML = "";

  var tpl = memoTemplateById(memo.template_id);
  var author = memoUserById(memo.author_id);

  var doc = document.createElement("div");
  doc.className = "memo-print-doc";

  var header = document.createElement("div");
  header.className = "memo-print-header";

  if (companyProfile && companyProfile.logo) {
    var logoImg = document.createElement("img");
    logoImg.className = "memo-print-logo";
    logoImg.src = companyProfile.logo;
    header.appendChild(logoImg);
  }

  var headerText = document.createElement("div");
  headerText.className = "memo-print-header-text";
  var companyLine = document.createElement("div");
  companyLine.className = "memo-print-company";
  companyLine.textContent = (companyProfile && companyProfile.name) || "TA PRIME";
  var title = document.createElement("div");
  title.className = "memo-print-title";
  title.textContent = tpl ? tpl.name : "Записка";
  headerText.appendChild(companyLine);
  headerText.appendChild(title);
  header.appendChild(headerText);

  var number = document.createElement("div");
  number.className = "memo-print-number";
  number.textContent = "№ " + memo.number;
  header.appendChild(number);
  doc.appendChild(header);

  var meta = document.createElement("div");
  meta.className = "memo-print-meta";
  var metaLines = [
    "Автор: " + userNameById(memo.author_id) + (author && author.position ? " (" + author.position + ")" : ""),
    "Дата подачи: " + formatMemoDateTime(memo.created_at),
    "Статус: Согласована",
  ];
  if (memo.decided_at) metaLines.push("Дата согласования: " + formatMemoDateTime(memo.decided_at));
  metaLines.forEach(function (line) {
    var p = document.createElement("div");
    p.textContent = line;
    meta.appendChild(p);
  });
  doc.appendChild(meta);

  if (tpl && tpl.fields && tpl.fields.length) {
    var fieldRows = tpl.fields
      .slice()
      .sort(function (a, b) {
        return a.order_index - b.order_index;
      })
      .map(function (f) {
        var raw = memo.values[String(f.id)];
        var valueText;
        if (raw === undefined || raw === null || raw === "") {
          valueText = "—";
        } else if (f.field_type === "currency" && raw && typeof raw === "object") {
          valueText = formatMoneyAmount(raw.amount) + " " + raw.currency;
        } else {
          valueText = String(raw);
        }
        return [{ text: f.label, className: "memo-print-field-label" }, valueText];
      });
    doc.appendChild(buildMemoPrintTable("memo-print-fields", null, fieldRows));
  }

  var approvalsHeading = document.createElement("h3");
  approvalsHeading.textContent = "Лист согласования";
  doc.appendChild(approvalsHeading);

  var stepRows = memo.steps
    .slice()
    .sort(function (a, b) {
      return a.step_order - b.step_order;
    })
    .map(function (s) {
      var u = memoUserById(s.approver_id);
      return [
        String(s.step_order),
        (u && u.position) || "—",
        userNameById(s.approver_id),
        MEMO_STEP_STATUS_LABELS[s.status] || s.status,
        s.decided_at ? formatMemoDateTime(s.decided_at) : "—",
        s.comment || "—",
        { text: "", className: "memo-print-sign-cell" },
      ];
    });
  doc.appendChild(
    buildMemoPrintTable(
      "memo-print-approvals",
      ["№", "Должность", "ФИО", "Решение", "Дата решения", "Комментарий", "Подпись"],
      stepRows
    )
  );

  var footer = document.createElement("div");
  footer.className = "memo-print-footer";
  footer.textContent =
    "Печатная форма сформирована (" +
    ((companyProfile && companyProfile.name) || "TA PRIME") +
    "): " +
    formatMemoDateTime(new Date().toISOString());
  doc.appendChild(footer);

  area.appendChild(doc);

  document.body.classList.add("memo-printing");
  window.print();
}

window.addEventListener("afterprint", function () {
  document.body.classList.remove("memo-printing");
});

/* ----- Отчёт о просрочках (company_admin/org_head) ----- */

async function loadMemoOverdueView(me) {
  var rows = await apiGet("/reports/overdue");
  var table = $("memo-overdue-table");
  var body = $("memo-overdue-table-body");
  var empty = $("memo-overdue-empty");
  body.innerHTML = "";

  if (!rows.length) {
    table.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  table.classList.remove("hidden");
  empty.classList.add("hidden");

  rows.forEach(function (r) {
    var tr = document.createElement("tr");
    tr.className = "memo-overdue-row";

    [
      "Записка #" + r.memo_id,
      String(r.step_order),
      userNameById(r.approver_id),
      formatMemoDateTime(r.deadline_at),
      r.overdue_hours + " ч",
    ].forEach(function (text) {
      var td = document.createElement("td");
      td.textContent = text;
      tr.appendChild(td);
    });

    tr.addEventListener("click", async function () {
      try {
        var memo = await apiGet("/memos/" + r.memo_id);
        openMemoDetailModal(memo, { mode: "view" });
      } catch (err) {
        alert("Не удалось открыть записку: " + err.message);
      }
    });

    body.appendChild(tr);
  });
}

/* ----- Виды записок: конструктор (company_admin) ----- */

var templateFieldRows = [];
var templateStepRows = [];
var templateEditingId = null;

function renderTemplateFieldsList() {
  var wrap = $("template-fields-list");
  wrap.innerHTML = "";
  templateFieldRows.forEach(function (row, idx) {
    var rowEl = document.createElement("div");
    rowEl.className = "memo-constructor-row";

    var labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.placeholder = "Название поля";
    labelInput.value = row.label;
    labelInput.addEventListener("input", function () {
      row.label = labelInput.value;
    });
    rowEl.appendChild(labelInput);

    var typeSelect = document.createElement("select");
    [
      ["text", MEMO_FIELD_TYPE_LABELS.text],
      ["number", MEMO_FIELD_TYPE_LABELS.number],
      ["currency", MEMO_FIELD_TYPE_LABELS.currency],
      ["date", MEMO_FIELD_TYPE_LABELS.date],
    ].forEach(function (pair) {
      var opt = document.createElement("option");
      opt.value = pair[0];
      opt.textContent = pair[1];
      typeSelect.appendChild(opt);
    });
    typeSelect.value = row.field_type;
    typeSelect.addEventListener("change", function () {
      row.field_type = typeSelect.value;
      renderTemplateFieldsList();
    });
    rowEl.appendChild(typeSelect);

    if (row.field_type === "text") {
      var maxLenInput = document.createElement("input");
      maxLenInput.type = "number";
      maxLenInput.min = "1";
      maxLenInput.placeholder = "Макс. длина (необяз.)";
      maxLenInput.value = row.max_length || "";
      maxLenInput.addEventListener("input", function () {
        row.max_length = maxLenInput.value ? Number(maxLenInput.value) : null;
      });
      rowEl.appendChild(maxLenInput);
    }

    if (row.field_type === "date") {
      var dateHint = document.createElement("span");
      dateHint.className = "memo-constructor-hint";
      dateHint.textContent = "Срок окончательного согласования — часы автоматически делятся между шагами цепочки";
      rowEl.appendChild(dateHint);
    }

    var requiredLabel = document.createElement("label");
    requiredLabel.className = "memo-constructor-checkbox";
    var requiredCheckbox = document.createElement("input");
    requiredCheckbox.type = "checkbox";
    requiredCheckbox.checked = row.required;
    requiredCheckbox.addEventListener("change", function () {
      row.required = requiredCheckbox.checked;
    });
    requiredLabel.appendChild(requiredCheckbox);
    requiredLabel.appendChild(document.createTextNode("обязательное"));
    rowEl.appendChild(requiredLabel);

    var removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "link-small";
    removeBtn.textContent = "убрать";
    removeBtn.addEventListener("click", function () {
      templateFieldRows.splice(idx, 1);
      renderTemplateFieldsList();
    });
    rowEl.appendChild(removeBtn);

    wrap.appendChild(rowEl);
  });
}

function addTemplateFieldRow() {
  templateFieldRows.push({ label: "", field_type: "text", max_length: null, required: true });
  renderTemplateFieldsList();
}

function renderTemplateStepsList() {
  var wrap = $("template-steps-list");
  wrap.innerHTML = "";
  templateStepRows.forEach(function (row, idx) {
    var rowEl = document.createElement("div");
    rowEl.className = "memo-constructor-row";

    var order = document.createElement("span");
    order.className = "memo-constructor-step-order";
    order.textContent = idx + 1 + ".";
    rowEl.appendChild(order);

    var approverSelect = document.createElement("select");
    var placeholderOpt = document.createElement("option");
    placeholderOpt.value = "";
    placeholderOpt.textContent = "— выберите согласующего —";
    approverSelect.appendChild(placeholderOpt);
    memoUsersCache
      .filter(function (u) {
        return u.is_active;
      })
      .forEach(function (u) {
        var opt = document.createElement("option");
        opt.value = u.id;
        opt.textContent = u.full_name + (u.position ? " — " + u.position : "");
        approverSelect.appendChild(opt);
      });
    approverSelect.value = row.approver_id || "";
    approverSelect.addEventListener("change", function () {
      row.approver_id = approverSelect.value ? Number(approverSelect.value) : null;
    });
    rowEl.appendChild(approverSelect);

    var deadlineInput = document.createElement("input");
    deadlineInput.type = "number";
    deadlineInput.min = "1";
    deadlineInput.placeholder = "Часов на решение";
    deadlineInput.value = row.deadline_hours || "";
    deadlineInput.addEventListener("input", function () {
      row.deadline_hours = deadlineInput.value ? Number(deadlineInput.value) : null;
    });
    rowEl.appendChild(deadlineInput);

    var removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "link-small";
    removeBtn.textContent = "убрать";
    removeBtn.addEventListener("click", function () {
      templateStepRows.splice(idx, 1);
      renderTemplateStepsList();
    });
    rowEl.appendChild(removeBtn);

    wrap.appendChild(rowEl);
  });
}

function addTemplateStepRow() {
  templateStepRows.push({ approver_id: null, deadline_hours: 24 });
  renderTemplateStepsList();
}

function openTemplateForm(template) {
  templateEditingId = template ? template.id : null;
  $("template-form-title").textContent = template ? "Изменить вид записки" : "Новый вид записки";
  $("template-form-submit").textContent = template ? "Сохранить" : "Создать";
  $("template-name").value = template ? template.name : "";
  $("template-allow-attachment").checked = template ? template.allow_attachment : false;
  setError("template-form-error", "");

  if (template) {
    templateFieldRows = template.fields
      .slice()
      .sort(function (a, b) {
        return a.order_index - b.order_index;
      })
      .map(function (f) {
        return { label: f.label, field_type: f.field_type, max_length: f.max_length, required: f.required };
      });
    templateStepRows = template.approval_steps
      .slice()
      .sort(function (a, b) {
        return a.step_order - b.step_order;
      })
      .map(function (s) {
        return { approver_id: s.approver_id, deadline_hours: s.deadline_hours };
      });
  } else {
    templateFieldRows = [{ label: "", field_type: "text", max_length: null, required: true }];
    templateStepRows = [{ approver_id: null, deadline_hours: 24 }];
  }
  renderTemplateFieldsList();
  renderTemplateStepsList();

  var card = $("template-form-card");
  card.classList.remove("hidden");
  card.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeTemplateForm() {
  $("template-form-card").classList.add("hidden");
  templateEditingId = null;
}

function buildTemplateRow(template) {
  var row = document.createElement("div");
  row.className = "memo-template-row" + (template.is_active ? "" : " memo-template-row-inactive");

  var info = document.createElement("div");
  info.className = "memo-template-row-info";
  var name = document.createElement("div");
  name.className = "memo-template-row-name";
  name.textContent = template.name;
  info.appendChild(name);
  var sub = document.createElement("div");
  sub.className = "memo-template-row-sub";
  sub.textContent =
    template.fields.length +
    " пол. · " +
    template.approval_steps.length +
    " шаг. согласования" +
    (template.allow_attachment ? " · вложения разрешены" : "") +
    (template.is_active ? "" : " · неактивен");
  info.appendChild(sub);
  row.appendChild(info);

  var actions = document.createElement("div");
  actions.className = "memo-template-row-actions";

  var editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "link-small";
  editBtn.textContent = "изменить";
  editBtn.addEventListener("click", function () {
    openTemplateForm(template);
  });
  actions.appendChild(editBtn);

  var toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "link-small";
  toggleBtn.textContent = template.is_active ? "деактивировать" : "активировать";
  toggleBtn.addEventListener("click", async function () {
    try {
      await apiPatch("/memo-templates/" + template.id, { is_active: !template.is_active });
      await loadMemoTemplatesView(currentUser);
    } catch (err) {
      alert("Не удалось изменить статус: " + err.message);
    }
  });
  actions.appendChild(toggleBtn);

  row.appendChild(actions);
  return row;
}

function renderTemplatesList() {
  var wrap = $("templates-list");
  var empty = $("templates-empty");
  wrap.innerHTML = "";
  if (!memoTemplatesCache.length) {
    wrap.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  empty.classList.add("hidden");
  memoTemplatesCache.forEach(function (t) {
    wrap.appendChild(buildTemplateRow(t));
  });
}

async function loadMemoTemplatesView(me) {
  memoTemplatesCache = await apiGet("/memo-templates");
  renderTemplatesList();
}

function wireTemplateForm() {
  var showBtn = $("show-create-template-btn");
  var cancelBtn = $("cancel-template-form-btn");
  var form = $("template-form");
  var addFieldBtn = $("add-template-field-btn");
  var addStepBtn = $("add-template-step-btn");
  if (!form) return;

  showBtn.addEventListener("click", function () {
    openTemplateForm(null);
  });
  cancelBtn.addEventListener("click", closeTemplateForm);
  addFieldBtn.addEventListener("click", addTemplateFieldRow);
  addStepBtn.addEventListener("click", addTemplateStepRow);

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    setError("template-form-error", "");

    var name = $("template-name").value.trim();
    if (!name) {
      setError("template-form-error", "Укажите название");
      return;
    }
    if (!templateFieldRows.length || templateFieldRows.some(function (f) { return !f.label.trim(); })) {
      setError("template-form-error", "У каждого поля должно быть название, и должно быть хотя бы одно поле");
      return;
    }
    if (!templateStepRows.length || templateStepRows.some(function (s) { return !s.approver_id || !s.deadline_hours; })) {
      setError("template-form-error", "У каждого шага согласования должен быть выбран согласующий и указан срок в часах");
      return;
    }

    var payload = {
      name: name,
      allow_attachment: $("template-allow-attachment").checked,
      fields: templateFieldRows.map(function (f, idx) {
        return {
          label: f.label.trim(),
          field_type: f.field_type,
          max_length: f.field_type === "text" ? f.max_length : null,
          order_index: idx,
          required: f.required,
        };
      }),
      approval_steps: templateStepRows.map(function (s, idx) {
        return { step_order: idx + 1, approver_id: s.approver_id, deadline_hours: s.deadline_hours };
      }),
    };

    try {
      if (templateEditingId) {
        await apiPatch("/memo-templates/" + templateEditingId, payload);
      } else {
        await apiPost("/memo-templates", payload);
      }
      closeTemplateForm();
      await loadMemoTemplatesView(currentUser);
    } catch (err) {
      setError("template-form-error", err.message);
    }
  });
}

function wireMemosView() {
  wireMemoSubmitForm();
  wireMemoDetailModal();
  wireTemplateForm();
  wireMemoMineFilters();
}

/* ---------- Панель суперадминистратора: компании-клиенты ---------- */

function renderCompaniesTable(companies) {
  var table = $("companies-table");
  var tbody = $("companies-table-body");
  var empty = $("companies-empty");
  tbody.innerHTML = "";

  if (!companies.length) {
    table.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }

  table.classList.remove("hidden");
  empty.classList.add("hidden");

  companies.forEach(function (c) {
    var tr = document.createElement("tr");

    var tdId = document.createElement("td");
    tdId.textContent = c.id;
    tr.appendChild(tdId);

    var tdName = document.createElement("td");
    tdName.textContent = c.name;
    tr.appendChild(tdName);

    var tdBin = document.createElement("td");
    tdBin.textContent = c.bin || "—";
    tr.appendChild(tdBin);

    var tdLicense = document.createElement("td");
    if (c.license_expires_at) {
      var expired = new Date(c.license_expires_at + "T00:00:00") < new Date(new Date().toDateString());
      tdLicense.textContent = c.license_expires_at;
      if (expired) {
        tdLicense.classList.add("link-danger");
        tdLicense.title = "Срок лицензии истёк";
      }
    } else {
      tdLicense.textContent = "бессрочно";
    }
    tr.appendChild(tdLicense);

    var tdStatus = document.createElement("td");
    tdStatus.textContent = c.is_active ? "Активна" : "Отключена";
    tr.appendChild(tdStatus);

    var tdActions = document.createElement("td");

    var editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "link-small";
    editBtn.textContent = "Редактировать";
    editBtn.addEventListener("click", function () {
      openEditCompanyCard(c);
    });
    tdActions.appendChild(editBtn);

    var toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "link-small";
    toggleBtn.textContent = c.is_active ? "Отключить" : "Включить";
    toggleBtn.addEventListener("click", async function () {
      var next = !c.is_active;
      var sure = confirm(
        (next ? "Включить" : "Отключить") + ' доступ для компании «' + c.name + '»?' +
        (next ? "" : " Сотрудники компании сразу потеряют доступ (например, пока затягивается оплата).")
      );
      if (!sure) return;
      toggleBtn.disabled = true;
      try {
        await apiPatch("/platform/companies/" + c.id, { is_active: next });
        await loadCompanies();
      } catch (err) {
        alert("Не удалось изменить статус компании: " + err.message);
        toggleBtn.disabled = false;
      }
    });
    tdActions.appendChild(toggleBtn);

    var delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "link-small link-danger";
    delBtn.textContent = "Удалить";
    delBtn.addEventListener("click", async function () {
      var sure = confirm(
        'Удалить компанию «' + c.name + '»? Вместе с ней удалятся все её пользователи. Это необратимо.'
      );
      if (!sure) return;
      delBtn.disabled = true;
      try {
        await apiDelete("/platform/companies/" + c.id);
        await loadCompanies();
      } catch (err) {
        alert("Не удалось удалить компанию: " + err.message);
        delBtn.disabled = false;
      }
    });
    tdActions.appendChild(delBtn);
    tr.appendChild(tdActions);

    tbody.appendChild(tr);
  });
}

async function loadCompanies() {
  var companies = await apiGet("/platform/companies");
  renderCompaniesTable(companies);
}

function generateRandomPassword(length) {
  length = length || 12;
  var alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%";
  var bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  var out = "";
  for (var i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

var editingCompanyId = null;

function openEditCompanyCard(c) {
  $("create-company-card").classList.add("hidden");
  setError("edit-company-error", "");
  editingCompanyId = c.id;
  $("edit-company-name").value = c.name;
  $("edit-company-bin").value = c.bin || "";
  $("edit-company-license-expires").value = c.license_expires_at || "";
  $("edit-company-card").classList.remove("hidden");
}

function wireSuperadminView() {
  var showBtn = $("show-create-company-btn");
  var cancelBtn = $("cancel-create-company-btn");
  var genBtn = $("generate-company-password-btn");
  var card = $("create-company-card");
  var form = $("create-company-form");

  showBtn.addEventListener("click", function () {
    $("edit-company-card").classList.add("hidden");
    setError("create-company-error", "");
    form.reset();
    card.classList.remove("hidden");
  });

  cancelBtn.addEventListener("click", function () {
    card.classList.add("hidden");
  });

  genBtn.addEventListener("click", function () {
    $("company-admin-password").value = generateRandomPassword();
  });

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    setError("create-company-error", "");
    var binValue = $("company-bin").value.trim();
    if (binValue && !/^\d{12}$/.test(binValue)) {
      setError("create-company-error", "БИН должен состоять ровно из 12 цифр");
      return;
    }
    var payload = {
      name: $("company-name").value.trim(),
      bin: binValue || null,
      license_expires_at: $("company-license-expires").value || null,
      admin_email: $("company-admin-email").value.trim(),
      admin_password: $("company-admin-password").value,
      admin_full_name: $("company-admin-full-name").value.trim(),
    };
    try {
      await apiPost("/platform/companies", payload);
      card.classList.add("hidden");
      form.reset();
      await loadCompanies();
    } catch (err) {
      setError("create-company-error", err.message);
    }
  });

  var editCard = $("edit-company-card");
  var editForm = $("edit-company-form");
  var editCancelBtn = $("cancel-edit-company-btn");

  editCancelBtn.addEventListener("click", function () {
    editCard.classList.add("hidden");
    editingCompanyId = null;
  });

  editForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    setError("edit-company-error", "");
    var nameValue = $("edit-company-name").value.trim();
    if (!nameValue) {
      setError("edit-company-error", "Название компании не может быть пустым");
      return;
    }
    var binValue = $("edit-company-bin").value.trim();
    if (binValue && !/^\d{12}$/.test(binValue)) {
      setError("edit-company-error", "БИН должен состоять ровно из 12 цифр");
      return;
    }
    var payload = {
      name: nameValue,
      bin: binValue || null,
      license_expires_at: $("edit-company-license-expires").value || null,
    };
    try {
      await apiPatch("/platform/companies/" + editingCompanyId, payload);
      editCard.classList.add("hidden");
      editingCompanyId = null;
      await loadCompanies();
    } catch (err) {
      setError("edit-company-error", err.message);
    }
  });
}

/* ---------- Настройка администрирования ---------- */

// Сжимает фото сотрудника перед кодированием в base64: без этого исходник с
// телефона (несколько МБ) улетал в базу как есть и потом тащился в каждом
// GET /users — список пользователей из-за этого заметно тормозил при
// открытии и после добавления/редактирования сотрудника. Уменьшаем до
// 480px по длинной стороне и пережимаем в JPEG — для превью/аватара более
// чем достаточно, а весит это обычно в 20-50 раз меньше оригинала.
function fileToDataURL(file, maxDim, quality) {
  maxDim = maxDim || 480;
  quality = quality || 0.82;
  return new Promise(function (resolve, reject) {
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        var canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        var ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        try {
          resolve(canvas.toDataURL("image/jpeg", quality));
        } catch (err) {
          resolve(reader.result);
        }
      };
      img.onerror = function () {
        resolve(reader.result);
      };
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

var adminDepartments = [];
var adminUsers = [];

function collectDescendantIds(departments, id) {
  var childrenByParent = {};
  departments.forEach(function (d) {
    if (d.parent_id) {
      (childrenByParent[d.parent_id] = childrenByParent[d.parent_id] || []).push(d.id);
    }
  });
  var result = new Set();
  var stack = [id];
  while (stack.length) {
    var cur = stack.pop();
    (childrenByParent[cur] || []).forEach(function (childId) {
      if (!result.has(childId)) {
        result.add(childId);
        stack.push(childId);
      }
    });
  }
  return result;
}

function populateDepartmentSelect(selectEl, departments, opts) {
  opts = opts || {};
  var excludeIds = new Set();
  if (opts.excludeId != null) {
    excludeIds = collectDescendantIds(departments, opts.excludeId);
    excludeIds.add(opts.excludeId);
  }

  var tree = buildDeptTree(departments);
  var flat = [];
  (function walk(nodes, depth) {
    nodes.forEach(function (node) {
      if (!excludeIds.has(node.id)) {
        flat.push({ id: node.id, name: node.name, depth: depth });
      }
      walk(node.children, depth + 1);
    });
  })(tree, 0);

  var currentValue = selectEl.value;
  selectEl.innerHTML = "";

  var placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = opts.placeholder || "— без подразделения —";
  selectEl.appendChild(placeholder);

  flat.forEach(function (item) {
    var opt = document.createElement("option");
    opt.value = String(item.id);
    opt.textContent = (item.depth > 0 ? "— ".repeat(item.depth) : "") + item.name;
    selectEl.appendChild(opt);
  });

  if (currentValue) {
    selectEl.value = currentValue;
  }
}

async function loadAdminSettingsView() {
  var results = await Promise.all([apiGet("/departments"), apiGet("/users")]);
  adminDepartments = results[0];
  adminUsers = results[1];

  populateDepartmentSelect($("add-user-department"), adminDepartments);
  populateDepartmentSelect($("add-department-parent"), adminDepartments, { placeholder: "— нет (верхний уровень) —" });

  renderDepartmentsList(adminDepartments);
  renderUsersTable(adminUsers, adminDepartments);
}

/* ----- Добавить пользователя ----- */

var addUserPhotoDataUrl = null;

function wireAddUserForm() {
  var functionCard = $("function-add-user");
  var card = $("add-user-card");
  var form = $("add-user-form");
  var cancelBtn = $("cancel-add-user-btn");
  var genBtn = $("generate-add-user-password-btn");
  var photoInput = $("add-user-photo");
  var photoPreviewWrap = $("add-user-photo-preview-wrap");
  var photoPreview = $("add-user-photo-preview");
  var removePhotoBtn = $("remove-add-user-photo-btn");

  function resetPhoto() {
    addUserPhotoDataUrl = null;
    photoInput.value = "";
    photoPreviewWrap.classList.add("hidden");
  }

  functionCard.addEventListener("click", function () {
    $("departments-card").classList.add("hidden");
    setError("add-user-error", "");
    card.classList.remove("hidden");
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  cancelBtn.addEventListener("click", function () {
    card.classList.add("hidden");
    form.reset();
    resetPhoto();
  });

  genBtn.addEventListener("click", function () {
    $("add-user-password").value = generateRandomPassword();
  });

  photoInput.addEventListener("change", async function () {
    var file = photoInput.files[0];
    if (!file) return;
    try {
      addUserPhotoDataUrl = await fileToDataURL(file);
      photoPreview.src = addUserPhotoDataUrl;
      photoPreviewWrap.classList.remove("hidden");
    } catch (err) {
      alert("Не удалось прочитать файл фото: " + err.message);
    }
  });

  removePhotoBtn.addEventListener("click", resetPhoto);

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    setError("add-user-error", "");
    var deptValue = $("add-user-department").value;
    var payload = {
      full_name: $("add-user-full-name").value.trim(),
      position: $("add-user-position").value.trim() || null,
      photo: addUserPhotoDataUrl,
      department_id: deptValue ? Number(deptValue) : null,
      role: $("add-user-role").value,
      extra_roles: getCheckedRoleCheckboxes("add-user-extra-roles"),
      email: $("add-user-email").value.trim(),
      password: $("add-user-password").value,
    };
    try {
      await apiPost("/users", payload);
      card.classList.add("hidden");
      form.reset();
      setCheckedRoleCheckboxes("add-user-extra-roles", []);
      resetPhoto();
      await loadAdminSettingsView();
    } catch (err) {
      setError("add-user-error", err.message);
    }
  });
}

/* ----- Подразделения (справочник, иерархия) ----- */

var DEPT_ICONS = ["💼", "🏢", "💰", "📊", "🛠️", "📦", "🛒", "📢", "👥", "🖥️", "⚖️", "🛡️", "🎯", "📞", "🚚", "🏭"];

function renderIconPicker(container, hiddenInput) {
  container.innerHTML = "";

  function markSelected(value) {
    container.querySelectorAll(".icon-option").forEach(function (btn) {
      btn.classList.toggle("icon-option-selected", btn.dataset.value === value);
    });
  }

  var noneBtn = document.createElement("button");
  noneBtn.type = "button";
  noneBtn.className = "icon-option icon-option-none";
  noneBtn.dataset.value = "";
  noneBtn.textContent = "—";
  noneBtn.title = "Без значка";
  noneBtn.addEventListener("click", function () {
    hiddenInput.value = "";
    markSelected("");
  });
  container.appendChild(noneBtn);

  DEPT_ICONS.forEach(function (icon) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "icon-option";
    btn.dataset.value = icon;
    btn.textContent = icon;
    btn.addEventListener("click", function () {
      hiddenInput.value = icon;
      markSelected(icon);
    });
    container.appendChild(btn);
  });

  markSelected(hiddenInput.value || "");
}

function setIconPickerValue(container, hiddenInput, value) {
  hiddenInput.value = value || "";
  container.querySelectorAll(".icon-option").forEach(function (btn) {
    btn.classList.toggle("icon-option-selected", btn.dataset.value === (value || ""));
  });
}

function renderDepartmentsList(departments) {
  var list = $("departments-list");
  var empty = $("departments-empty");
  list.innerHTML = "";

  if (!departments.length) {
    list.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  list.classList.remove("hidden");
  empty.classList.add("hidden");

  var tree = buildDeptTree(departments);

  function renderNode(node, depth) {
    var row = document.createElement("div");
    row.className = "dept-tree-row";
    row.style.marginLeft = depth * 20 + "px";

    var label = document.createElement("span");
    label.className = "dept-tree-label";
    label.textContent = (depth > 0 ? "↳ " : "") + (node.icon ? node.icon + " " : "") + node.name;
    row.appendChild(label);

    var actions = document.createElement("span");
    actions.className = "dept-tree-actions";

    var editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "link-small";
    editBtn.textContent = "Редактировать";
    editBtn.addEventListener("click", function () {
      openEditDepartmentCard(node.id, node.name, node.parent_id, node.icon);
    });
    actions.appendChild(editBtn);

    var delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "link-small link-danger";
    delBtn.textContent = "Удалить";
    delBtn.addEventListener("click", async function () {
      var sure = confirm(
        'Удалить подразделение «' + node.name + '»? Сотрудники этого отдела и его подотделы не удалятся, но останутся без указанного отдела/родителя.'
      );
      if (!sure) return;
      delBtn.disabled = true;
      try {
        await apiDelete("/departments/" + node.id);
        await loadAdminSettingsView();
      } catch (err) {
        alert("Не удалось удалить подразделение: " + err.message);
        delBtn.disabled = false;
      }
    });
    actions.appendChild(delBtn);

    row.appendChild(actions);
    list.appendChild(row);

    node.children.forEach(function (child) {
      renderNode(child, depth + 1);
    });
  }

  tree.forEach(function (root) {
    renderNode(root, 0);
  });
}

var editingDepartmentId = null;

function openEditDepartmentCard(id, name, parentId, icon) {
  editingDepartmentId = id;
  $("edit-department-name").value = name;
  setIconPickerValue($("edit-department-icon-picker"), $("edit-department-icon"), icon);
  populateDepartmentSelect($("edit-department-parent"), adminDepartments, {
    excludeId: id,
    placeholder: "— нет (верхний уровень) —",
  });
  $("edit-department-parent").value = parentId ? String(parentId) : "";
  setError("edit-department-error", "");
  $("edit-department-card").classList.remove("hidden");
  $("edit-department-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function wireDepartmentsPanel() {
  var functionCard = $("function-departments");
  var card = $("departments-card");
  var addForm = $("add-department-form");
  var addIconInput = $("add-department-icon");
  var addIconPicker = $("add-department-icon-picker");
  var editCard = $("edit-department-card");
  var editForm = $("edit-department-form");
  var editIconInput = $("edit-department-icon");
  var editIconPicker = $("edit-department-icon-picker");
  var editCancelBtn = $("cancel-edit-department-btn");

  renderIconPicker(addIconPicker, addIconInput);
  renderIconPicker(editIconPicker, editIconInput);

  functionCard.addEventListener("click", function () {
    $("add-user-card").classList.add("hidden");
    card.classList.remove("hidden");
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  addForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    setError("add-department-error", "");
    var nameValue = $("add-department-name").value.trim();
    if (!nameValue) {
      setError("add-department-error", "Название подразделения не может быть пустым");
      return;
    }
    var parentValue = $("add-department-parent").value;
    var payload = {
      name: nameValue,
      parent_id: parentValue ? Number(parentValue) : null,
      icon: addIconInput.value || null,
    };
    try {
      await apiPost("/departments", payload);
      addForm.reset();
      setIconPickerValue(addIconPicker, addIconInput, "");
      await loadAdminSettingsView();
    } catch (err) {
      setError("add-department-error", err.message);
    }
  });

  editCancelBtn.addEventListener("click", function () {
    editCard.classList.add("hidden");
    editingDepartmentId = null;
  });

  editForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    setError("edit-department-error", "");
    var nameValue = $("edit-department-name").value.trim();
    if (!nameValue) {
      setError("edit-department-error", "Название подразделения не может быть пустым");
      return;
    }
    var parentValue = $("edit-department-parent").value;
    var payload = {
      name: nameValue,
      parent_id: parentValue ? Number(parentValue) : null,
      icon: editIconInput.value || null,
    };
    try {
      await apiPatch("/departments/" + editingDepartmentId, payload);
      editCard.classList.add("hidden");
      editingDepartmentId = null;
      await loadAdminSettingsView();
    } catch (err) {
      setError("edit-department-error", err.message);
    }
  });
}

/* ----- Пользователи компании (список, редактирование, деактивация, удаление) ----- */

function departmentNameById(departments, id) {
  if (!id) return "—";
  var found = departments.filter(function (d) {
    return d.id === id;
  })[0];
  return found ? found.name : "—";
}

function renderUsersTable(users, departments) {
  var table = $("users-table");
  var tbody = $("users-table-body");
  var empty = $("users-empty");
  tbody.innerHTML = "";

  if (!users.length) {
    table.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  table.classList.remove("hidden");
  empty.classList.add("hidden");

  users.forEach(function (u) {
    var tr = document.createElement("tr");
    var isSelf = currentUser && u.id === currentUser.id;
    if (!u.is_active) {
      tr.classList.add("user-row-inactive");
    }

    [u.full_name, u.email, u.position || "—", departmentNameById(departments, u.department_id), rolesLabel(u)].forEach(
      function (text) {
        var td = document.createElement("td");
        td.textContent = text;
        tr.appendChild(td);
      }
    );

    var tdStatus = document.createElement("td");
    var statusBadge = document.createElement("span");
    statusBadge.className = "status-badge " + (u.is_active ? "status-badge-active" : "status-badge-inactive");
    statusBadge.textContent = u.is_active ? "Активен" : "Деактивирован";
    tdStatus.appendChild(statusBadge);
    tr.appendChild(tdStatus);

    var tdActions = document.createElement("td");

    var editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "link-small";
    editBtn.textContent = "Редактировать";
    editBtn.addEventListener("click", function () {
      openEditUserCard(u);
    });
    tdActions.appendChild(editBtn);

    var toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "link-small";
    toggleBtn.textContent = u.is_active ? "Деактивировать" : "Активировать";
    if (isSelf) {
      toggleBtn.disabled = true;
      toggleBtn.title = "Нельзя деактивировать самого себя";
    }
    toggleBtn.addEventListener("click", async function () {
      var next = !u.is_active;
      var sure = confirm((next ? "Активировать" : "Деактивировать") + ' пользователя «' + u.full_name + '»?');
      if (!sure) return;
      toggleBtn.disabled = true;
      try {
        await apiPatch("/users/" + u.id, { is_active: next });
        await loadAdminSettingsView();
      } catch (err) {
        alert("Не удалось изменить статус пользователя: " + err.message);
        toggleBtn.disabled = false;
      }
    });
    tdActions.appendChild(toggleBtn);

    var delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "link-small link-danger";
    delBtn.textContent = "Удалить";
    if (isSelf) {
      delBtn.disabled = true;
      delBtn.title = "Нельзя удалить самого себя";
    }
    delBtn.addEventListener("click", async function () {
      var sure = confirm('Удалить пользователя «' + u.full_name + '»? Это необратимо.');
      if (!sure) return;
      delBtn.disabled = true;
      try {
        await apiDelete("/users/" + u.id);
        await loadAdminSettingsView();
      } catch (err) {
        alert("Не удалось удалить пользователя: " + err.message);
        delBtn.disabled = false;
      }
    });
    tdActions.appendChild(delBtn);

    tr.appendChild(tdActions);
    tbody.appendChild(tr);
  });
}

var editingUserId = null;
var editUserPhotoDataUrl; // undefined = не менялось, null = убрано, строка = новое фото

function openEditUserCard(u) {
  $("add-user-card").classList.add("hidden");
  $("departments-card").classList.add("hidden");
  editingUserId = u.id;
  editUserPhotoDataUrl = undefined;

  $("edit-user-full-name").value = u.full_name;
  $("edit-user-position").value = u.position || "";
  $("edit-user-email").value = u.email;
  $("edit-user-role").value = u.role;
  setCheckedRoleCheckboxes(
    "edit-user-extra-roles",
    userRoleList(u).filter(function (r) {
      return r !== u.role;
    })
  );
  populateDepartmentSelect($("edit-user-department"), adminDepartments);
  $("edit-user-department").value = u.department_id ? String(u.department_id) : "";

  var previewWrap = $("edit-user-photo-preview-wrap");
  var preview = $("edit-user-photo-preview");
  $("edit-user-photo").value = "";
  if (u.photo) {
    preview.src = u.photo;
    previewWrap.classList.remove("hidden");
  } else {
    previewWrap.classList.add("hidden");
  }

  setError("edit-user-error", "");
  $("edit-user-card").classList.remove("hidden");
  $("edit-user-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function wireEditUserForm() {
  var card = $("edit-user-card");
  var form = $("edit-user-form");
  var cancelBtn = $("cancel-edit-user-btn");
  var photoInput = $("edit-user-photo");
  var photoPreviewWrap = $("edit-user-photo-preview-wrap");
  var photoPreview = $("edit-user-photo-preview");
  var removePhotoBtn = $("remove-edit-user-photo-btn");

  cancelBtn.addEventListener("click", function () {
    card.classList.add("hidden");
    editingUserId = null;
  });

  photoInput.addEventListener("change", async function () {
    var file = photoInput.files[0];
    if (!file) return;
    try {
      editUserPhotoDataUrl = await fileToDataURL(file);
      photoPreview.src = editUserPhotoDataUrl;
      photoPreviewWrap.classList.remove("hidden");
    } catch (err) {
      alert("Не удалось прочитать файл фото: " + err.message);
    }
  });

  removePhotoBtn.addEventListener("click", function () {
    editUserPhotoDataUrl = null;
    photoInput.value = "";
    photoPreviewWrap.classList.add("hidden");
  });

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    setError("edit-user-error", "");
    var deptValue = $("edit-user-department").value;
    var payload = {
      full_name: $("edit-user-full-name").value.trim(),
      position: $("edit-user-position").value.trim() || null,
      department_id: deptValue ? Number(deptValue) : null,
      role: $("edit-user-role").value,
      extra_roles: getCheckedRoleCheckboxes("edit-user-extra-roles"),
      email: $("edit-user-email").value.trim(),
    };
    if (editUserPhotoDataUrl !== undefined) {
      payload.photo = editUserPhotoDataUrl;
    }
    try {
      await apiPatch("/users/" + editingUserId, payload);
      card.classList.add("hidden");
      editingUserId = null;
      await loadAdminSettingsView();
    } catch (err) {
      setError("edit-user-error", err.message);
    }
  });
}

function wireAdminSettingsView() {
  wireAddUserForm();
  wireDepartmentsPanel();
  wireEditUserForm();
}

/* ---------- Пасхалка у логотипа ---------- */

function wireEasterEgg() {
  var btn = $("easter-egg-btn");
  var modal = $("easter-egg-modal");
  var closeBtn = $("close-easter-egg-btn");
  if (!btn || !modal || !closeBtn) return;

  btn.addEventListener("click", function () {
    modal.classList.remove("hidden");
  });
  closeBtn.addEventListener("click", function () {
    modal.classList.add("hidden");
  });
  modal.addEventListener("click", function (e) {
    if (e.target === modal) {
      modal.classList.add("hidden");
    }
  });
}

async function enterApp() {
  var token = localStorage.getItem("taprime_token");
  if (!token) {
    showAuthView("login-form");
    return;
  }
  var me;
  try {
    me = await apiGet("/auth/me");
  } catch (e) {
    localStorage.removeItem("taprime_token");
    showAuthView("login-form");
    return;
  }

  currentUser = me;
  resetMemoSubnav();

  if (me.company_id) {
    try {
      companyProfile = await apiGet("/company/about");
    } catch (e) {
      companyProfile = null;
    }
  }

  $("auth-screen").classList.add("hidden");
  $("app-shell").classList.remove("hidden");

  $("sidebar-user-name").textContent = me.full_name;
  $("sidebar-user-role").textContent = rolesLabel(me);

  buildSidebarNav(me);

  var initialView = me.company_id ? "view-about" : "view-superadmin";
  await switchToView(initialView, me);
}

wireEditorToolbar();
wireCompanyLogoControls();
wireSuperadminView();
wireAdminSettingsView();
wireEasterEgg();
wireDeptModal();
wireDeptZoomControls();
wireTasksView();
wireMemosView();
enterApp();
