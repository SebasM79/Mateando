// ==========================================================================
// MATEANDO - LÓGICA PRINCIPAL DE LA APLICACIÓN (V2.0)
// ==========================================================================

const TIME_OPTIONS = [
    { value: 10, label: "10 segundos (Modo prueba rápida)" },
    { value: 30, label: "30 segundos" },
    { value: 60, label: "1 minuto (Recomendado)" },
    { value: 90, label: "1 minuto y medio" },
    { value: 120, label: "2 minutos" },
    { value: 180, label: "3 minutos" },
    { value: 300, label: "5 minutos" }
];

const SOUND_OPTIONS = [
    { value: "pava", label: "🫖 Silbido de pava hirviendo (Tradicional)" },
    { value: "campana", label: "🔔 Campanilla rítmica de cocina" }
];

const DEFAULT_CONFIG = {
    holdingTimeSeconds: 60,
    deliveryMode: "circle",
    termoCapacity: 10,
    soundType: "pava"
};

const AUTH_SCREENS = ["screen-menu", "screen-saved", "screen-config", "screen-quick", "screen-cebada"];

const AUTH_ERRORS = {
    google_no_configurado: "El ingreso con Google todavía no está configurado",
    google_cancelado: "Cancelaste el ingreso con Google",
    access_denied: "Cancelaste el ingreso con Google",
    google_estado_invalido: "La sesión de Google venció, probá de nuevo",
    google_token_fallido: "Google no pudo validar tu cuenta, probá de nuevo",
    google_sin_conexion: "No se pudo conectar con Google",
    google_mail_no_verificado: "Tu mail de Google no está verificado"
};

// ---------------- UTILIDADES ----------------
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function $(id) {
    return document.getElementById(id);
}

async function api(path, { method = "GET", body } = {}) {
    const res = await fetch(path, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        credentials: "same-origin"
    });
    let data = null;
    try {
        data = await res.json();
    } catch {
        data = null;
    }
    if (!res.ok) {
        let message = "Ocurrió un error, probá de nuevo";
        if (data && typeof data.detail === "string") {
            message = data.detail;
        } else if (data && Array.isArray(data.detail)) {
            message = "Revisá los datos ingresados";
        }
        const err = new Error(message);
        err.status = res.status;
        throw err;
    }
    return data;
}

function showToast(message) {
    const toast = $("toast-notice");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toast.classList.remove("show"), 3200);
}

function fillSelect(select, options, selectedValue) {
    select.innerHTML = "";
    options.forEach(opt => {
        const o = document.createElement("option");
        o.value = opt.value;
        o.textContent = opt.label;
        select.appendChild(o);
    });
    setSelectValue(select, selectedValue);
}

function setSelectValue(select, value) {
    const str = String(value);
    if (![...select.options].some(o => o.value === str)) {
        const o = document.createElement("option");
        o.value = str;
        o.textContent = select.classList.contains("time-select") ? `${value} segundos` : str;
        select.appendChild(o);
    }
    select.value = str;
}

function describeTime(seconds) {
    const opt = TIME_OPTIONS.find(o => o.value === seconds);
    if (opt) return opt.label.replace(/ \(.*\)/, "");
    return `${seconds} s`;
}

// ---------------- CACHE DE MATEADA EN CURSO ----------------
const SessionCache = {
    key() {
        const uid = AppState.currentUser ? AppState.currentUser.id : "anon";
        return `mateando_active_session_${uid}`;
    },

    save() {
        const { activeSession, currentGroup } = AppState;
        if (!activeSession.isActive) {
            localStorage.removeItem(this.key());
            return;
        }
        localStorage.setItem(this.key(), JSON.stringify({
            session: {
                ...activeSession,
                startTime: activeSession.startTime ? activeSession.startTime.toISOString() : null,
                timerInterval: null
            },
            group: currentGroup
        }));
    },

    get() {
        try {
            const raw = localStorage.getItem(this.key());
            const data = raw ? JSON.parse(raw) : null;
            return data && data.session && data.session.isActive && data.group ? data : null;
        } catch {
            return null;
        }
    },

    clear() {
        localStorage.removeItem(this.key());
    }
};

// ---------------- ESTADO GLOBAL ----------------
const AppState = {
    currentUser: null,
    savedRounds: [],
    editingRoundId: null,
    resetToken: null,

    currentGroup: {
        name: "Ronda de Mate",
        participants: [],
        savedRoundId: null,
        ...DEFAULT_CONFIG
    },

    activeSession: newSessionState(60, 10)
};

function newSessionState(holdingTimeSeconds, termoCapacity) {
    return {
        isActive: false,
        roundNumber: 1,
        totalMates: 0,
        startTime: null,
        currentTurnIndex: 0,
        roundOrder: [],
        state: "READY_TO_DELIVER",
        timerRemaining: holdingTimeSeconds,
        timerInterval: null,
        termoMatesLeft: termoCapacity,
        termoRefillCount: 0
    };
}

// ---------------- NAVEGACIÓN CON HISTORIAL ----------------
const Nav = { stack: [], current: null };

function setScreen(screenId) {
    if (AUTH_SCREENS.includes(screenId) && !AppState.currentUser) {
        screenId = "screen-welcome";
        Nav.stack = [];
    }
    document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
    const target = $(screenId);
    if (target) target.classList.add("active");
    Nav.current = screenId;
    if (screenId === "screen-menu") renderMenu();
    updateBackButton();
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function goTo(screenId) {
    if (Nav.current && Nav.current !== screenId) {
        Nav.stack.push(Nav.current);
    }
    setScreen(screenId);
}

function resetTo(screenId) {
    Nav.stack = [];
    setScreen(screenId);
}

function canGoBack() {
    return Nav.stack.length > 0 || Nav.current === "screen-menu";
}

function updateBackButton() {
    $("btn-back").style.display = canGoBack() ? "flex" : "none";
}

function leaveCebadaIfNeeded() {
    if (Nav.current !== "screen-cebada" || !AppState.activeSession.isActive) return true;
    if (!confirm("¿Salir de la mateada? Queda guardada y la podés reanudar desde el menú.")) return false;
    pauseActiveSession();
    return true;
}

function goBack() {
    if (!leaveCebadaIfNeeded()) return;
    if (Nav.current === "screen-cebada") {
        resetTo("screen-menu");
        return;
    }
    const prev = Nav.stack.pop();
    if (prev) {
        setScreen(prev);
        return;
    }
    if (Nav.current === "screen-menu") {
        confirmLogout();
    }
}

function setupHardwareBack() {
    history.replaceState({ mateando: "base" }, "");
    history.pushState({ mateando: "app" }, "");
    window.addEventListener("popstate", () => {
        if (canGoBack()) {
            goBack();
            history.pushState({ mateando: "app" }, "");
        } else {
            history.back();
        }
    });
}

// ---------------- INICIALIZACIÓN ----------------
document.addEventListener("DOMContentLoaded", async () => {
    document.querySelectorAll(".time-select").forEach(s => fillSelect(s, TIME_OPTIONS, DEFAULT_CONFIG.holdingTimeSeconds));
    document.querySelectorAll(".sound-select").forEach(s => fillSelect(s, SOUND_OPTIONS, DEFAULT_CONFIG.soundType));

    setupEventListeners();
    setupHardwareBack();
    loadGoogleConfig();

    const params = new URLSearchParams(window.location.search);
    const resetToken = params.get("reset_token");
    const googleOk = params.get("google") === "ok";
    const authError = params.get("auth_error");
    if (resetToken || googleOk || authError) {
        window.history.replaceState(history.state, document.title, window.location.pathname);
    }

    if (resetToken) {
        AppState.resetToken = resetToken;
        resetTo("screen-reset");
        return;
    }

    await loadCurrentUser();

    if (AppState.currentUser) {
        resetTo("screen-menu");
        if (googleOk) showToast(`¡Conectado con Google: ${AppState.currentUser.nickname}! 🧉`);
    } else {
        resetTo("screen-welcome");
    }

    if (authError) {
        showToast(AUTH_ERRORS[authError] || `Error al ingresar con Google (${authError})`);
    }
});

async function loadGoogleConfig() {
    try {
        const data = await api("/api/auth/google/config");
        if (data.configured) {
            document.querySelectorAll(".google-auth-block").forEach(el => el.style.display = "block");
        }
    } catch {
        // Sin Google: sólo mail y contraseña
    }
}

async function loadCurrentUser() {
    try {
        const data = await api("/api/auth/me");
        setCurrentUser(data.user);
    } catch {
        setCurrentUser(null);
    }
}

function setCurrentUser(user) {
    AppState.currentUser = user || null;
    const chip = $("user-chip");
    if (user) {
        $("user-chip-name").textContent = user.nickname;
        $("user-chip-avatar").textContent = (user.nickname || "C")[0].toUpperCase();
        chip.style.display = "flex";
    } else {
        chip.style.display = "none";
    }
}

async function confirmLogout() {
    if (!confirm(`¿Cerrar la sesión de ${AppState.currentUser ? AppState.currentUser.nickname : "tu usuario"}?`)) return;
    pauseActiveSession();
    try {
        await api("/api/auth/logout", { method: "POST" });
    } catch {
        // Igual limpiamos el estado local
    }
    setCurrentUser(null);
    AppState.savedRounds = [];
    resetTo("screen-welcome");
    showToast("Sesión cerrada. ¡Hasta la próxima mateada! 🧉");
}

// ---------------- EVENT LISTENERS ----------------
function setupEventListeners() {
    $("btn-back").addEventListener("click", goBack);

    $("brand-badge").addEventListener("click", () => {
        if (!AppState.currentUser) {
            resetTo("screen-welcome");
            return;
        }
        if (!leaveCebadaIfNeeded()) return;
        resetTo("screen-menu");
    });

    $("user-chip").addEventListener("click", () => {
        if (!leaveCebadaIfNeeded()) return;
        confirmLogout();
    });

    // Pantalla inicial
    $("btn-goto-register").addEventListener("click", () => {
        $("form-register").reset();
        $("reg-remember").checked = true;
        goTo("screen-register");
    });

    $("btn-goto-forgot").addEventListener("click", () => {
        $("forgot-email").value = $("login-email").value.trim();
        goTo("screen-forgot");
    });

    $("form-login").addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
            const data = await api("/api/auth/login", {
                method: "POST",
                body: {
                    email: $("login-email").value.trim(),
                    password: $("login-password").value,
                    remember: $("login-remember").checked
                }
            });
            setCurrentUser(data.user);
            $("login-password").value = "";
            resetTo("screen-menu");
            showToast(`¡Hola, ${data.user.nickname}! 🧉`);
        } catch (err) {
            showToast(err.message);
        }
    });

    // Crear usuario
    $("form-register").addEventListener("submit", async (e) => {
        e.preventDefault();
        const password = $("reg-password").value;
        if (password !== $("reg-password2").value) {
            showToast("Las contraseñas no coinciden");
            return;
        }
        try {
            const data = await api("/api/auth/register", {
                method: "POST",
                body: {
                    email: $("reg-email").value.trim(),
                    nickname: $("reg-nickname").value.trim(),
                    password,
                    remember: $("reg-remember").checked
                }
            });
            setCurrentUser(data.user);
            $("form-register").reset();
            resetTo("screen-menu");
            showToast(`¡Bienvenido, ${data.user.nickname}! Tu usuario quedó creado 🧉`);
        } catch (err) {
            showToast(err.message);
        }
    });

    // Recuperar contraseña
    $("form-forgot").addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
            await api("/api/auth/forgot", { method: "POST", body: { email: $("forgot-email").value.trim() } });
            showToast("Si el mail está registrado, te llega un link en unos minutos 📧");
            goBack();
        } catch (err) {
            showToast(err.message);
        }
    });

    $("form-reset").addEventListener("submit", async (e) => {
        e.preventDefault();
        const password = $("reset-password").value;
        if (password !== $("reset-password2").value) {
            showToast("Las contraseñas no coinciden");
            return;
        }
        try {
            await api("/api/auth/reset", { method: "POST", body: { token: AppState.resetToken, password } });
            AppState.resetToken = null;
            $("form-reset").reset();
            resetTo("screen-welcome");
            showToast("¡Contraseña cambiada! Ya podés ingresar 🧉");
        } catch (err) {
            showToast(err.message);
        }
    });

    // Menú
    $("btn-menu-nueva-ronda").addEventListener("click", () => {
        openConfigForNewRound();
    });

    $("btn-menu-ronda-guardada").addEventListener("click", async () => {
        goTo("screen-saved");
        await loadSavedRounds();
        renderSavedRounds();
    });

    $("btn-menu-ronda-rapida").addEventListener("click", () => {
        initQuickRound();
        goTo("screen-quick");
    });

    $("btn-logout").addEventListener("click", confirmLogout);

    $("btn-resume-session").addEventListener("click", resumeCachedSession);

    $("btn-discard-session").addEventListener("click", () => {
        if (confirm("¿Descartar la mateada sin terminar?")) {
            SessionCache.clear();
            AppState.activeSession.isActive = false;
            renderMenu();
        }
    });

    // Configuración
    $("btn-add-participant").addEventListener("click", () => addParticipantRow());

    document.querySelectorAll(".btn-preview-sound").forEach(btn => {
        btn.addEventListener("click", () => {
            const sound = $(btn.dataset.target).value;
            window.mateAudio.previewSound(sound);
            showToast(sound === "pava" ? "🫖 Probando silbido de pava..." : "🔔 Probando campanilla...");
        });
    });

    $("btn-save-round-only").addEventListener("click", async () => {
        const config = collectConfigFromForm();
        if (!config) return;
        const saved = await saveRound($("config-group-name").value.trim(), config);
        if (saved) {
            await loadSavedRounds();
            if (Nav.stack[Nav.stack.length - 1] === "screen-saved") {
                renderSavedRounds();
                goBack();
            }
        }
    });

    $("btn-start-cebada").addEventListener("click", async () => {
        const config = collectConfigFromForm();
        if (!config) return;
        const name = $("config-group-name").value.trim();
        let savedRoundId = AppState.editingRoundId;
        if ($("config-save-checkbox").checked) {
            const saved = await saveRound(name, config);
            if (!saved) return;
            savedRoundId = saved;
        }
        startSession(config, name || "Ronda de Mate", savedRoundId);
    });

    // Ronda rápida
    $("btn-quick-minus").addEventListener("click", () => setQuickCount(getQuickRows().length - 1));
    $("btn-quick-plus").addEventListener("click", () => setQuickCount(getQuickRows().length + 1));
    $("btn-start-quick").addEventListener("click", startQuickRound);

    // Ronda activa
    $("btn-deliver-mate").addEventListener("click", handleMateDelivered);
    $("btn-receive-mate").addEventListener("click", handleMateReceived);
    $("btn-refill-termo").addEventListener("click", handleRefillTermo);
    $("btn-finish-mateada").addEventListener("click", () => {
        if (confirm("¿Finalizar la mateada?")) finishMateada();
    });

    $("btn-open-add-mid-round").addEventListener("click", () => {
        $("form-add-mid-round").reset();
        $("mid-drink-now").checked = true;
        $("modal-add-mid-round").classList.add("active");
    });

    $("btn-close-add-mid-round").addEventListener("click", () => {
        $("modal-add-mid-round").classList.remove("active");
    });

    $("form-add-mid-round").addEventListener("submit", (e) => {
        e.preventDefault();
        handleAddParticipantMidRound();
    });

    const closeSummary = () => {
        $("modal-summary").classList.remove("active");
        resetTo("screen-menu");
    };
    $("btn-close-summary-modal").addEventListener("click", closeSummary);
    $("btn-summary-to-menu").addEventListener("click", closeSummary);

    const btnMute = $("btn-toggle-sound");
    btnMute.addEventListener("click", () => {
        const isMuted = window.mateAudio.toggleMute();
        btnMute.textContent = isMuted ? "🔇 Silenciado" : "🔊 Alarma Activa";
        btnMute.classList.toggle("is-muted", isMuted);
    });
}

// ---------------- MENÚ ----------------
function renderMenu() {
    if (AppState.currentUser) {
        $("menu-greeting").textContent = `¡Hola, ${AppState.currentUser.nickname}! ¿Cómo tomamos hoy?`;
    }
    const cached = SessionCache.get();
    const banner = $("resume-banner");
    if (cached) {
        $("resume-banner-detail").textContent =
            `${cached.group.name} · Ronda #${cached.session.roundNumber} · ${cached.session.totalMates} mates`;
        banner.style.display = "flex";
    } else {
        banner.style.display = "none";
    }
}

function resumeCachedSession() {
    const cached = SessionCache.get();
    if (!cached) {
        renderMenu();
        return;
    }
    AppState.currentGroup = cached.group;
    AppState.activeSession = {
        ...cached.session,
        startTime: cached.session.startTime ? new Date(cached.session.startTime) : new Date(),
        timerInterval: null
    };
    window.mateAudio.setSoundType(cached.group.soundType || "pava");
    goTo("screen-cebada");
    renderActiveCebadaScreen();
    if (AppState.activeSession.state === "DRINKING") {
        startHoldingTimer();
    }
    showToast("Mateada reanudada 🔄");
}

function pauseActiveSession() {
    if (!AppState.activeSession.isActive) return;
    stopActiveTimer();
    window.mateAudio.stopAlarm();
    SessionCache.save();
}

// ---------------- RONDAS GUARDADAS ----------------
async function loadSavedRounds() {
    try {
        const data = await api("/api/rounds");
        AppState.savedRounds = data.rounds || [];
    } catch (err) {
        AppState.savedRounds = [];
        showToast(err.message);
    }
}

async function saveRound(name, config) {
    if (!name) {
        showToast("Ponele un nombre a la ronda para guardarla");
        $("config-group-name").focus();
        return null;
    }
    try {
        let id = AppState.editingRoundId;
        if (id) {
            await api(`/api/rounds/${id}`, { method: "PUT", body: { name, config } });
            showToast("Cambios guardados en la ronda 💾");
        } else {
            const data = await api("/api/rounds", { method: "POST", body: { name, config } });
            id = data.id;
            AppState.editingRoundId = id;
            showToast("Ronda guardada para futuras mateadas 💾");
        }
        return id;
    } catch (err) {
        showToast(err.message);
        return null;
    }
}

function renderSavedRounds() {
    const list = $("saved-rounds-list");
    list.innerHTML = "";

    if (AppState.savedRounds.length === 0) {
        list.innerHTML = `<p class="empty-state">Todavía no tenés rondas guardadas. Creá una en "Nueva ronda" y marcá "Guardar esta ronda".</p>`;
        return;
    }

    AppState.savedRounds.forEach(round => {
        const cfg = round.config;
        const names = cfg.participants.map(p => p.name + (p.isCebador ? " 🧉" : "")).join(", ");
        const sound = cfg.soundType === "campana" ? "🔔 Campanilla" : "🫖 Pava";
        const mode = cfg.deliveryMode === "random" ? "Aleatoria" : "En círculo";
        const termo = cfg.termoCapacity === 0 ? "Termo ilimitado" : `Termo ${cfg.termoCapacity} mates`;

        const card = document.createElement("div");
        card.className = "saved-round-card";
        card.innerHTML = `
            <div class="saved-round-name">${escapeHtml(round.name)}</div>
            <div class="saved-round-meta">
                ${cfg.participants.length} integrantes: ${escapeHtml(names)}<br>
                ⏱ ${escapeHtml(describeTime(cfg.holdingTimeSeconds))} · ${sound} · ${mode} · ${termo}
            </div>
            <div class="saved-round-actions">
                <button type="button" class="btn-apple" data-action="repeat">▶ Repetir ronda</button>
                <button type="button" class="btn-secondary" data-action="edit">✏️ Editar</button>
                <button type="button" class="btn-remove-person" data-action="delete" title="Eliminar ronda">🗑</button>
            </div>
        `;

        card.querySelector('[data-action="repeat"]').addEventListener("click", () => {
            startSession(cfg, round.name, round.id);
        });

        card.querySelector('[data-action="edit"]').addEventListener("click", () => {
            openConfigForSavedRound(round);
        });

        card.querySelector('[data-action="delete"]').addEventListener("click", async () => {
            if (!confirm(`¿Eliminar la ronda "${round.name}"?`)) return;
            try {
                await api(`/api/rounds/${round.id}`, { method: "DELETE" });
                await loadSavedRounds();
                renderSavedRounds();
                showToast("Ronda eliminada");
            } catch (err) {
                showToast(err.message);
            }
        });

        list.appendChild(card);
    });
}

// ---------------- FORMULARIO DE CONFIGURACIÓN ----------------
function fillConfigForm(name, config) {
    $("config-group-name").value = name || "";
    setSelectValue($("config-alarm-time"), config.holdingTimeSeconds);
    $("config-delivery-mode").value = config.deliveryMode;
    setSelectValue($("config-alarm-sound"), config.soundType);
    setSelectValue($("config-termo-capacity"), config.termoCapacity);

    const container = $("participants-container");
    container.innerHTML = "";
    config.participants.forEach(p => addParticipantRow(p.name, p.isCebador, p.frequency));
    ensureAtLeastOneCebador();
}

function openConfigForNewRound() {
    AppState.editingRoundId = null;
    $("config-title").textContent = "Nueva ronda";
    $("config-save-label").textContent = "Guardar esta ronda para volver a usarla otro día";
    $("config-save-checkbox").checked = false;
    const cebador = AppState.currentUser ? AppState.currentUser.nickname : "Cebador";
    fillConfigForm("", {
        ...DEFAULT_CONFIG,
        participants: [
            { name: cebador, isCebador: true, frequency: 1 },
            { name: "", isCebador: false, frequency: 1 },
            { name: "", isCebador: false, frequency: 1 }
        ]
    });
    goTo("screen-config");
}

function openConfigForSavedRound(round) {
    AppState.editingRoundId = round.id;
    $("config-title").textContent = `Editar "${round.name}"`;
    $("config-save-label").textContent = "Guardar los cambios en esta ronda";
    $("config-save-checkbox").checked = true;
    fillConfigForm(round.name, round.config);
    goTo("screen-config");
}

function addParticipantRow(name = "", isCebador = false, frequency = 1) {
    const container = $("participants-container");

    const row = document.createElement("div");
    row.className = "participant-item";
    row.innerHTML = `
        <div class="participant-item-fields">
            <input type="text" class="form-input participant-name-input" maxlength="50">
            <div class="participant-item-row2">
                <label class="cebador-radio-label">
                    <input type="radio" name="cebador-selection">
                    <span>Es el cebador 🧉 (Toma también)</span>
                </label>
                <select class="frequency-select">
                    <option value="1">Toma todas las rondas</option>
                    <option value="2">Saltea 1 vuelta (toma cada 2)</option>
                    <option value="3">Saltea 2 vueltas (toma cada 3)</option>
                </select>
            </div>
        </div>
        <button type="button" class="btn-remove-person" title="Eliminar participante">✕</button>
    `;

    const nameInput = row.querySelector(".participant-name-input");
    nameInput.value = name;
    nameInput.placeholder = `Persona ${container.children.length + 1}`;
    row.querySelector('input[name="cebador-selection"]').checked = isCebador;
    row.querySelector(".frequency-select").value = String(frequency);

    row.querySelector(".btn-remove-person").addEventListener("click", () => {
        if (container.children.length <= 2) {
            showToast("La ronda debe tener al menos 2 personas");
            return;
        }
        row.remove();
        ensureAtLeastOneCebador();
    });

    container.appendChild(row);
}

function ensureAtLeastOneCebador() {
    const radios = $("participants-container").querySelectorAll('input[name="cebador-selection"]');
    if (radios.length > 0 && ![...radios].some(r => r.checked)) {
        radios[0].checked = true;
    }
}

function collectConfigFromForm() {
    const rows = $("participants-container").querySelectorAll(".participant-item");
    const participants = [...rows].map((row, idx) => ({
        name: row.querySelector(".participant-name-input").value.trim() || `Persona ${idx + 1}`,
        isCebador: row.querySelector('input[name="cebador-selection"]').checked,
        frequency: parseInt(row.querySelector(".frequency-select").value, 10) || 1
    }));

    if (participants.length < 2) {
        showToast("Agregá al menos 2 personas para comenzar");
        return null;
    }

    return {
        participants,
        holdingTimeSeconds: parseInt($("config-alarm-time").value, 10) || DEFAULT_CONFIG.holdingTimeSeconds,
        deliveryMode: $("config-delivery-mode").value,
        termoCapacity: parseInt($("config-termo-capacity").value, 10) || 0,
        soundType: $("config-alarm-sound").value || DEFAULT_CONFIG.soundType
    };
}

// ---------------- RONDA RÁPIDA ----------------
function getQuickRows() {
    return [...$("quick-participants").querySelectorAll(".quick-row")];
}

function addQuickRow() {
    const container = $("quick-participants");
    const index = container.children.length;
    const row = document.createElement("label");
    row.className = "quick-row";
    row.innerHTML = `
        <input type="radio" name="quick-cebador" title="Ceba esta persona">
        <input type="text" class="form-input" maxlength="50">
    `;
    const input = row.querySelector('input[type="text"]');
    input.placeholder = `Persona ${index + 1}`;
    if (index === 0) {
        input.value = AppState.currentUser ? AppState.currentUser.nickname : "";
        row.querySelector('input[type="radio"]').checked = true;
    }
    container.appendChild(row);
}

function setQuickCount(count) {
    count = Math.max(2, Math.min(20, count));
    while (getQuickRows().length < count) addQuickRow();
    while (getQuickRows().length > count) getQuickRows().pop().remove();
    if (!getQuickRows().some(r => r.querySelector('input[type="radio"]').checked)) {
        getQuickRows()[0].querySelector('input[type="radio"]').checked = true;
    }
    $("quick-count-value").textContent = count;
}

function initQuickRound() {
    $("quick-participants").innerHTML = "";
    setQuickCount(3);
    setSelectValue($("quick-alarm-time"), DEFAULT_CONFIG.holdingTimeSeconds);
    setSelectValue($("quick-alarm-sound"), DEFAULT_CONFIG.soundType);
}

function startQuickRound() {
    const participants = getQuickRows().map((row, idx) => ({
        name: row.querySelector('input[type="text"]').value.trim() || `Persona ${idx + 1}`,
        isCebador: row.querySelector('input[type="radio"]').checked,
        frequency: 1
    }));
    startSession({
        ...DEFAULT_CONFIG,
        participants,
        holdingTimeSeconds: parseInt($("quick-alarm-time").value, 10) || DEFAULT_CONFIG.holdingTimeSeconds,
        soundType: $("quick-alarm-sound").value || DEFAULT_CONFIG.soundType
    }, "Ronda Rápida", null);
}

// ---------------- INICIAR MATEADA ----------------
function startSession(config, name, savedRoundId) {
    const participants = config.participants.map((p, idx) => ({
        id: idx,
        name: p.name,
        isCebador: !!p.isCebador,
        frequency: p.frequency || 1,
        optedOut: false,
        matesTaken: 0
    }));

    window.mateAudio.setSoundType(config.soundType);

    AppState.currentGroup = {
        name,
        participants,
        holdingTimeSeconds: config.holdingTimeSeconds,
        deliveryMode: config.deliveryMode,
        termoCapacity: config.termoCapacity,
        soundType: config.soundType,
        savedRoundId
    };

    AppState.activeSession = {
        ...newSessionState(config.holdingTimeSeconds, config.termoCapacity),
        isActive: true,
        startTime: new Date()
    };

    prepareRoundOrder();
    SessionCache.save();
    goTo("screen-cebada");
    renderActiveCebadaScreen();
}

// ---------------- GENERADOR DE TURNOS Y RONDAS ----------------
function prepareRoundOrder() {
    const { participants, deliveryMode } = AppState.currentGroup;
    const activeCount = participants.filter(p => !p.optedOut).length;
    if (activeCount === 0) {
        AppState.activeSession.roundOrder = [];
        return;
    }

    let eligible = [];
    while (eligible.length === 0) {
        const roundNumber = AppState.activeSession.roundNumber;
        eligible = participants
            .map((p, idx) => ({ p, idx }))
            .filter(({ p }) => !p.optedOut && ((roundNumber - 1) % p.frequency) === 0)
            .map(({ idx }) => idx);
        if (eligible.length === 0) AppState.activeSession.roundNumber++;
    }

    if (deliveryMode === "random") {
        for (let i = eligible.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [eligible[i], eligible[j]] = [eligible[j], eligible[i]];
        }
    }

    AppState.activeSession.roundOrder = eligible;
    AppState.activeSession.currentTurnIndex = 0;
}

function getCurrentDrinker() {
    const { roundOrder, currentTurnIndex } = AppState.activeSession;
    if (roundOrder.length === 0 || currentTurnIndex >= roundOrder.length) return null;
    return AppState.currentGroup.participants[roundOrder[currentTurnIndex]];
}

// ---------------- TABLERO DE CEBADA ----------------
function renderActiveCebadaScreen() {
    const { activeSession } = AppState;
    const drinker = getCurrentDrinker();

    if (!drinker) {
        advanceToNextRound();
        return;
    }

    $("active-round-label").textContent = `${AppState.currentGroup.name} · Ronda #${activeSession.roundNumber}`;
    $("active-total-mates").textContent = `🧉 ${activeSession.totalMates} mates servidos`;

    const turnCard = document.querySelector(".current-turn-card");
    const turnTag = turnCard.querySelector(".turn-tag");

    if (drinker.isCebador) {
        turnCard.classList.add("is-cebador-turn");
        turnTag.textContent = "¡Tu turno de tomar! 🧉";
        $("current-drinker-name").textContent = `${drinker.name} (Cebador)`;
        $("current-drinker-role").textContent = "¡Cebador oficial, tomate este mate vos!";
    } else {
        turnCard.classList.remove("is-cebador-turn");
        turnTag.textContent = "Turno Actual";
        $("current-drinker-name").textContent = drinker.name;
        $("current-drinker-role").textContent = "Tomador en la ronda";
    }

    const btnDeliver = $("btn-deliver-mate");
    const btnReceive = $("btn-receive-mate");

    if (activeSession.state === "READY_TO_DELIVER") {
        btnDeliver.style.display = "inline-flex";
        btnDeliver.querySelector(".btn-text").textContent = drinker.isCebador
            ? "Tomarme este mate (Cebador) 🧉"
            : `Entregar mate a ${drinker.name}`;
        btnReceive.style.display = "none";
        resetTimerDisplay();
    } else {
        btnDeliver.style.display = "none";
        btnReceive.style.display = "inline-flex";
        btnReceive.querySelector(".btn-text").textContent = drinker.isCebador
            ? "Terminé mi mate (Continuar ronda) ✅"
            : `Recibí mate de ${drinker.name}`;
    }

    updateTermoDisplay();
    renderRosterList();
}

// ---------------- NIVEL DEL TERMO ----------------
function updateTermoDisplay() {
    const { termoCapacity } = AppState.currentGroup;
    const { termoMatesLeft } = AppState.activeSession;
    const label = $("termo-mates-left-label");
    const fill = $("termo-gauge-fill");

    fill.classList.remove("low", "empty");
    if (termoCapacity === 0) {
        label.textContent = "Agua ilimitada ♾️";
        fill.style.width = "100%";
        return;
    }

    label.textContent = `${termoMatesLeft}/${termoCapacity} mates`;
    const percent = Math.max(0, Math.min(100, (termoMatesLeft / termoCapacity) * 100));
    fill.style.width = `${percent}%`;
    if (termoMatesLeft === 0) {
        fill.classList.add("empty");
    } else if (percent <= 30) {
        fill.classList.add("low");
    }
}

function handleRefillTermo() {
    AppState.activeSession.termoMatesLeft = AppState.currentGroup.termoCapacity;
    AppState.activeSession.termoRefillCount++;
    window.mateAudio.playTermoRefill();
    updateTermoDisplay();
    SessionCache.save();
    showToast("🫖 ¡Termo recargado con agua caliente! Listo para seguir cebando.");
}

function renderRosterList() {
    const rosterList = $("active-roster-list");
    rosterList.innerHTML = "";

    const { participants } = AppState.currentGroup;
    const { roundOrder, currentTurnIndex, roundNumber, state } = AppState.activeSession;
    const currentDrinkerIndex = roundOrder[currentTurnIndex];

    participants.forEach((p, idx) => {
        const row = document.createElement("li");
        row.className = "roster-row";

        const isCurrent = idx === currentDrinkerIndex;
        const isEligibleThisRound = ((roundNumber - 1) % p.frequency) === 0;

        if (p.optedOut) {
            row.classList.add("is-opted-out");
        } else if (isCurrent) {
            row.classList.add("is-active-turn");
        }

        let statusText = "Esperando";
        if (p.optedOut) {
            statusText = "No toma más ❌";
        } else if (isCurrent) {
            statusText = state === "DRINKING" ? "Tomando mate 🧉" : "Le toca ahora";
        } else if (!isEligibleThisRound) {
            statusText = "Saltea esta vuelta ⏭";
        }

        row.innerHTML = `
            <div class="roster-row-info">
                <span class="roster-mate-count">${p.matesTaken} 🧉</span>
                <div>
                    <span class="roster-name">${escapeHtml(p.name)} ${p.isCebador ? "<small>(Cebador 🧉)</small>" : ""}</span>
                    <span class="roster-status-pill">${statusText}</span>
                </div>
            </div>
            ${!p.optedOut ? `<button type="button" class="btn-red-drop">No quiero más</button>` : ""}
        `;

        const optOutBtn = row.querySelector(".btn-red-drop");
        if (optOutBtn) {
            optOutBtn.addEventListener("click", () => handleParticipantOptOut(idx));
        }

        rosterList.appendChild(row);
    });
}

// ---------------- SUMAR PARTICIPANTE A MITAD DE RONDA ----------------
function handleAddParticipantMidRound() {
    const name = $("mid-name").value.trim();
    const frequency = parseInt($("mid-frequency").value, 10) || 1;
    const drinkNow = $("mid-drink-now").checked;

    if (!name) {
        showToast("Ingresá el nombre del participante");
        return;
    }

    const newId = AppState.currentGroup.participants.length;
    AppState.currentGroup.participants.push({
        id: newId,
        name,
        isCebador: false,
        frequency,
        optedOut: false,
        matesTaken: 0
    });

    const isEligibleThisRound = ((AppState.activeSession.roundNumber - 1) % frequency) === 0;
    if (drinkNow && isEligibleThisRound) {
        AppState.activeSession.roundOrder.push(newId);
    }

    $("modal-add-mid-round").classList.remove("active");
    window.mateAudio.playDelivered();
    renderRosterList();
    SessionCache.save();
    showToast(`✨ ¡${name} se sumó a la ronda de mates!`);
}

// ---------------- ENTREGAR Y RECIBIR MATE ----------------
function handleMateDelivered() {
    if (!getCurrentDrinker()) return;
    window.mateAudio.playDelivered();
    AppState.activeSession.state = "DRINKING";
    startHoldingTimer();
    renderActiveCebadaScreen();
    SessionCache.save();
}

function handleMateReceived() {
    const drinker = getCurrentDrinker();
    if (!drinker) return;

    stopActiveTimer();
    window.mateAudio.stopAlarm();
    window.mateAudio.playReceived();

    drinker.matesTaken++;
    AppState.activeSession.totalMates++;

    if (AppState.currentGroup.termoCapacity > 0) {
        if (AppState.activeSession.termoMatesLeft > 0) {
            AppState.activeSession.termoMatesLeft--;
        }
        updateTermoDisplay();
        if (AppState.activeSession.termoMatesLeft === 0) {
            showToast("⚠️ ¡Se terminó el agua del termo! Tocá 'Recargar' para rellenar.");
        }
    }

    showToast(`Mate de ${drinker.name} completado ✅`);
    advanceToNextTurn();
    SessionCache.save();
}

function advanceToNextTurn() {
    AppState.activeSession.state = "READY_TO_DELIVER";
    AppState.activeSession.currentTurnIndex++;
    if (AppState.activeSession.currentTurnIndex >= AppState.activeSession.roundOrder.length) {
        advanceToNextRound();
    } else {
        renderActiveCebadaScreen();
    }
}

function advanceToNextRound() {
    if (!AppState.currentGroup.participants.some(p => !p.optedOut)) {
        showToast("Todos dijeron 'No quiero más'. ¡Fin de la mateada!");
        finishMateada();
        return;
    }
    AppState.activeSession.roundNumber++;
    AppState.activeSession.state = "READY_TO_DELIVER";
    prepareRoundOrder();
    showToast(`✨ ¡Comenzó la Ronda #${AppState.activeSession.roundNumber}!`);
    renderActiveCebadaScreen();
}

// ---------------- BOTÓN ROJO: NO QUIERO MÁS ----------------
function handleParticipantOptOut(participantIndex) {
    const p = AppState.currentGroup.participants[participantIndex];
    if (!p || !confirm(`¿${p.name} no tomará más mates por el resto de la mateada?`)) return;

    p.optedOut = true;
    window.mateAudio.playOptOut();
    showToast(`❌ ${p.name} dijo "¡No quiero más!" y fue descartado.`);

    const currentDrinker = getCurrentDrinker();
    if (currentDrinker && currentDrinker.id === p.id) {
        stopActiveTimer();
        window.mateAudio.stopAlarm();
        AppState.activeSession.roundOrder.splice(AppState.activeSession.currentTurnIndex, 1);
        AppState.activeSession.currentTurnIndex--;
        advanceToNextTurn();
    } else {
        const { roundOrder, currentTurnIndex } = AppState.activeSession;
        const pos = roundOrder.indexOf(participantIndex);
        if (pos !== -1) {
            roundOrder.splice(pos, 1);
            if (pos < currentTurnIndex) AppState.activeSession.currentTurnIndex--;
        }
        if (AppState.activeSession.isActive) renderActiveCebadaScreen();
    }
    if (AppState.activeSession.isActive) SessionCache.save();
}

// ---------------- CRONÓMETRO Y ALARMA ----------------
function startHoldingTimer() {
    stopActiveTimer();
    const totalTime = AppState.currentGroup.holdingTimeSeconds;
    AppState.activeSession.timerRemaining = totalTime;
    updateTimerDisplay(totalTime, totalTime);

    AppState.activeSession.timerInterval = setInterval(() => {
        AppState.activeSession.timerRemaining--;
        const remaining = AppState.activeSession.timerRemaining;
        updateTimerDisplay(remaining, totalTime);
        if (remaining <= 0) {
            clearInterval(AppState.activeSession.timerInterval);
            AppState.activeSession.timerInterval = null;
            triggerAlarm();
        }
    }, 1000);
}

function stopActiveTimer() {
    if (AppState.activeSession.timerInterval) {
        clearInterval(AppState.activeSession.timerInterval);
        AppState.activeSession.timerInterval = null;
    }
    $("timer-container").classList.remove("alarm-active");
}

function triggerAlarm() {
    const drinker = getCurrentDrinker();
    $("timer-container").classList.add("alarm-active");
    window.mateAudio.startAlarm();
    showToast(drinker && drinker.isCebador
        ? "⏰ ¡Alarma! ¡Cebador, te estás durmiendo con el mate!"
        : `⏰ ¡Alarma! ${drinker ? drinker.name : "Alguien"} se durmió con el mate`);
}

function resetTimerDisplay() {
    stopActiveTimer();
    window.mateAudio.stopAlarm();
    const totalTime = AppState.currentGroup.holdingTimeSeconds;
    updateTimerDisplay(totalTime, totalTime);
}

function updateTimerDisplay(remaining, total) {
    const safe = Math.max(0, remaining);
    $("timer-digits").textContent =
        `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;

    const fillEl = $("timer-progress-fill");
    if (total > 0) {
        const percent = Math.max(0, Math.min(100, (remaining / total) * 100));
        fillEl.style.width = `${percent}%`;
        fillEl.classList.remove("warning", "danger");
        if (percent <= 25) {
            fillEl.classList.add("danger");
        } else if (percent <= 50) {
            fillEl.classList.add("warning");
        }
    }
}

// ---------------- FINALIZAR MATEADA Y RESUMEN ----------------
function finishMateada() {
    stopActiveTimer();
    window.mateAudio.stopAlarm();

    const { totalMates, roundNumber, startTime, termoRefillCount } = AppState.activeSession;
    const durationSeconds = startTime ? Math.round((new Date() - startTime) / 1000) : 0;
    const cebador = AppState.currentGroup.participants.find(p => p.isCebador);

    api("/api/history", {
        method: "POST",
        body: {
            group_name: AppState.currentGroup.name,
            cebador_name: cebador ? cebador.name : "Cebador",
            total_rounds: roundNumber,
            total_mates: totalMates,
            duration_seconds: durationSeconds,
            participants_data: AppState.currentGroup.participants
        }
    }).catch(err => console.error("Error al registrar historial:", err));

    $("summary-total-mates").textContent = totalMates;
    $("summary-total-rounds").textContent = roundNumber;
    $("summary-duration").textContent = `${Math.round(durationSeconds / 60)} min`;

    const ranking = $("summary-ranking-list");
    ranking.innerHTML = "";
    [...AppState.currentGroup.participants]
        .sort((a, b) => b.matesTaken - a.matesTaken)
        .forEach((p, idx) => {
            const item = document.createElement("div");
            item.className = "ranking-row";
            item.innerHTML = `
                <span><strong>#${idx + 1}</strong> ${escapeHtml(p.name)} ${p.isCebador ? "(Cebador 🧉)" : ""} ${p.optedOut ? "<small>(se bajó)</small>" : ""}</span>
                <span class="ranking-row-count">${p.matesTaken} mates</span>
            `;
            ranking.appendChild(item);
        });

    if (termoRefillCount > 0) {
        const note = document.createElement("div");
        note.style.fontSize = "0.85rem";
        note.style.color = "var(--text-muted)";
        note.style.marginTop = "8px";
        note.textContent = `🫖 Termos recargados durante la sesión: ${termoRefillCount}`;
        ranking.appendChild(note);
    }

    AppState.activeSession.isActive = false;
    SessionCache.clear();
    $("modal-summary").classList.add("active");
}
