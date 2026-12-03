/* ========================================
   FOCUSWALLET — CONFIGURATION
======================================== */

const SUPABASE_URL = "https://rwfxpoulzcchypeikzfc.supabase.co";

const SUPABASE_KEY =
    "sb_publishable_IR4L7c1rwFe-jB30GfsxHw_b4lPJamg";

const db = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_KEY
);


/* ========================================
   APPLICATION STATE
======================================== */

let currentUser = null;
let devices = [];
let apps = [];
let selectedDeviceId = null;
let refreshTimer = null;
let appLoadVersion = 0;
let deviceLoadVersion = 0;

const pendingRules = new Set();

const $ = id => document.getElementById(id);


/* ========================================
   HELPERS
======================================== */

function showMessage(id, message, error = false) {
    const element = $(id);

    element.textContent = message;
    element.className = error
        ? "message-error"
        : "message-success";
}

function createElement(tag, className, text) {
    const element = document.createElement(tag);

    if (className) {
        element.className = className;
    }

    if (text !== undefined) {
        element.textContent = text;
    }

    return element;
}

async function callFunction(name, body) {
    const { data, error } = await db.functions.invoke(
        name,
        { body }
    );

    if (error) {
        let message = error.message;

        try {
            const details = await error.context.json();
            message = details.error || message;
        } catch (_) {}

        throw new Error(message);
    }

    if (!data?.success) {
        throw new Error(data?.error || "Onbekende serverfout");
    }

    return data;
}


/* ========================================
   AUTHENTICATION
======================================== */

$("authForm").addEventListener("submit", async event => {
    event.preventDefault();

    const button = event.target.querySelector(
        'button[type="submit"]'
    );

    button.disabled = true;

    showMessage("authMessage", "Bezig met inloggen...");

    try {
        const { error } = await db.auth.signInWithPassword({
            email: $("email").value.trim(),
            password: $("password").value
        });

        if (error) throw error;

        $("password").value = "";

    } catch (error) {
        showMessage("authMessage", error.message, true);
    } finally {
        button.disabled = false;
    }
});


$("registerButton").addEventListener("click", async () => {

    const email = $("email").value.trim();
    const password = $("password").value;

    if (!$("email").checkValidity() || password.length < 8) {
        showMessage(
            "authMessage",
            "Gebruik een geldig e-mailadres en minimaal 8 tekens als wachtwoord.",
            true
        );
        return;
    }

    $("registerButton").disabled = true;

    try {
        const { data, error } = await db.auth.signUp({
            email,
            password,
            options: {
                emailRedirectTo: "https://mvanospriority-alt.github.io/focuswallet/"
            }
        });

        if (error) throw error;

        showMessage(
            "authMessage",
            data.session
                ? "Account aangemaakt."
                : "Controleer je e-mail om je account te bevestigen."
        );

        $("password").value = "";

    } catch (error) {
        showMessage("authMessage", error.message, true);
    } finally {
        $("registerButton").disabled = false;
    }
});


$("logoutButton").addEventListener("click", async () => {

    const { error } = await db.auth.signOut();

    if (error) {
        showMessage("dashboardMessage", error.message, true);
    }

});


/* ========================================
   SESSION MANAGEMENT
======================================== */

function showLogin() {

    clearInterval(refreshTimer);
    refreshTimer = null;

    appLoadVersion++;
    deviceLoadVersion++;

    currentUser = null;
    selectedDeviceId = null;
    devices = [];
    apps = [];

    pendingRules.clear();

    $("accountEmail").textContent = "";
    $("deviceList").replaceChildren();
    $("appList").replaceChildren();
    $("pairingCode").textContent = "";

    $("pairingResult").hidden = true;

    if ($("pairingModal").open) {
        $("pairingModal").close();
    }

    $("dashboardScreen").hidden = true;
    $("authScreen").hidden = false;

    showMessage("authMessage", "");
    showMessage("dashboardMessage", "");

}


async function showDashboard(user) {

    clearInterval(refreshTimer);

    currentUser = user;

    $("authScreen").hidden = true;
    $("dashboardScreen").hidden = false;

    $("accountEmail").textContent = user.email || "";

    showPage("overview");

    await loadDevices();

    refreshTimer = setInterval(async () => {

        if (currentUser && pendingRules.size === 0) {
            await loadDevices();
        }

    }, 15000);

}


db.auth.onAuthStateChange((event, session) => {

    setTimeout(() => {

        if (!session?.user) {
            showLogin();
            return;
        }

        if (currentUser?.id !== session.user.id) {

            showLogin();

            showDashboard(session.user).catch(error => {
                showMessage(
                    "dashboardMessage",
                    error.message,
                    true
                );
            });

        }

    }, 0);

});


/* ========================================
   NAVIGATION
======================================== */

const pageTitles = {
    overview: "Overzicht",
    devices: "Apparaten",
    apps: "Applicaties"
};


function showPage(page) {

    if (!pageTitles[page]) return;

    document.querySelectorAll(".page").forEach(element => {
        element.hidden = true;
    });

    $(`${page}Page`).hidden = false;
    $("pageTitle").textContent = pageTitles[page];

    document.querySelectorAll(".nav-item[data-page]")
        .forEach(button => {

            button.classList.toggle(
                "active",
                button.dataset.page === page
            );

        });

}


document.querySelectorAll(".nav-item[data-page]")
    .forEach(button => {

        button.addEventListener("click", () => {
            showPage(button.dataset.page);
        });

    });


/* ========================================
   DEVICES
======================================== */

async function loadDevices() {

    if (!currentUser) return;

    const userId = currentUser.id;
    const version = ++deviceLoadVersion;

    const { data, error } = await db
        .from("devices")
        .select("id, device_name, is_active, last_seen, created_at, unpaired_at, unpair_method, supports_schedule_exceptions, supports_content_blocking")
        .eq("owner_id", userId)
        .order("created_at", { ascending: true });

    if (
        currentUser?.id !== userId ||
        version !== deviceLoadVersion
    ) return;

    if (error) {
        showMessage("dashboardMessage", error.message, true);
        return;
    }

    devices = data || [];

    const activeDevices = devices.filter(
        device => device.is_active === true
    );

    if (!activeDevices.some(device => device.id === selectedDeviceId)) {

        const preferredDevice = activeDevices.find(
            device => device.last_seen
        );

        apps = [];

        selectedDeviceId =
            preferredDevice?.id ||
            activeDevices[0]?.id ||
            null;

        renderApps();
        updateStats();
    }

    renderDeviceSelector();
    renderDeviceList();
    updateConnectionStatus();

    await loadApps();

}


function renderDeviceSelector() {

    const select = $("deviceSelect");

    select.replaceChildren();

    const activeDevices = devices.filter(
        device => device.is_active === true
    );

    select.disabled = activeDevices.length === 0;

    if (activeDevices.length === 0) {

        const option = createElement(
            "option",
            "",
            "Geen actieve apparaten"
        );

        option.value = "";

        select.appendChild(option);

        return;
    }

    activeDevices.forEach(device => {

        const option = createElement(
            "option",
            "",
            device.device_name
        );

        option.value = device.id;

        select.appendChild(option);
    });

    select.value = selectedDeviceId || "";
}


$("deviceSelect").addEventListener("change", async event => {

    selectedDeviceId = event.target.value || null;

    apps = [];

    renderApps();
    updateStats();
    updateConnectionStatus();

    await loadApps();

});


function updateConnectionStatus() {

    const device = devices.find(
        item => item.id === selectedDeviceId
    );

    const element = $("connectionStatus");

    element.className = "connection-status";

    if (!device) {

        element.textContent = "Geen apparaat";

        return;

    }

    if (!device.is_active) {

        element.textContent = "● Uitgeschakeld";
        element.classList.add("offline");

        return;

    }

    const lastSeen = device.last_seen
        ? new Date(device.last_seen).getTime()
        : 0;

    const recent =
        lastSeen > 0 &&
        Date.now() - lastSeen < 180000;

    if (recent) {

        element.textContent = "● Recent verbonden";
        element.classList.add("online");

    } else {

        element.textContent = "● Geen recente synchronisatie";
        element.classList.add("offline");

    }

}


function renderDeviceList() {

    const container = $("deviceList");
    container.replaceChildren();

    if (devices.length === 0) {
        container.appendChild(
            createElement(
                "div",
                "empty-state",
                "Je hebt nog geen telefoons gekoppeld."
            )
        );
        return;
    }

    devices.forEach(device => {

        const card = createElement("article", "device-card");
        const info = createElement("div");

        info.appendChild(
            createElement("h3", "", device.device_name)
        );

        const lastSeen = device.last_seen
            ? new Date(device.last_seen).toLocaleString("nl-NL")
            : "Nog niet gesynchroniseerd";

        info.appendChild(
            createElement("p", "", `Laatste contact: ${lastSeen}`)
        );

        const emergency = device.unpair_method === "emergency";

        const status = createElement(
            "span",
            device.is_active
                ? "status-badge allowed"
                : "status-badge blocked",
            device.is_active
                ? "Koppeling actief"
                : emergency
                    ? "NOODONTKOPPELING"
                    : "Ontkoppeld"
        );

        info.appendChild(status);

        if (!device.is_active && device.unpaired_at) {

            const date = new Date(
                device.unpaired_at
            ).toLocaleString("nl-NL");

            info.appendChild(
                createElement("p", "", `Ontkoppeld: ${date}`)
            );

            const method = emergency
                ? "Noodontkoppeling zonder PIN"
                : device.unpair_method === "pin"
                    ? "Ontkoppeld met geldige PIN"
                    : "Onbekende methode";

            info.appendChild(
                createElement("p", "", method)
            );
        }

        const actions = createElement("div");

        actions.style.display = "flex";
        actions.style.gap = "8px";
        actions.style.flexWrap = "wrap";

        if (device.is_active) {

            const manageButton = createElement(
                "button",
                "secondary-button",
                "Beheren"
            );

            manageButton.addEventListener("click", async () => {

                selectedDeviceId = device.id;
                $("deviceSelect").value = device.id;

                apps = [];

                renderApps();
                updateStats();
                updateConnectionStatus();

                showPage("apps");

                await loadApps();
            });

            const pinButton = createElement(
                "button",
                "primary-button",
                "PIN instellen / wijzigen"
            );

            pinButton.addEventListener("click", () => {
                openDevicePinDialog(device);
            });

            actions.append(manageButton, pinButton);
        } else if (device.is_active === false) {

            const deleteButton = createElement(
                "button",
                "secondary-button",
                "Definitief verwijderen"
            );

            deleteButton.style.color = "#dc2626";
            deleteButton.style.borderColor = "#dc2626";

            deleteButton.addEventListener("click", async () => {

                if (!currentUser) return;

                const confirmed = window.confirm(
                    `Wil je "${device.device_name}" definitief verwijderen? Alle bijbehorende instellingen en gegevens worden verwijderd. Dit kan niet ongedaan worden gemaakt.`
                );

                if (!confirmed) return;

                const userId = currentUser.id;
                deleteButton.disabled = true;

                try {
                    const { data, error } = await db
                        .from("devices")
                        .delete()
                        .eq("id", device.id)
                        .eq("owner_id", userId)
                        .eq("is_active", false)
                        .select("id");

                    if (error) throw error;

                    if (data?.length !== 1) {
                        throw new Error("Apparaat niet verwijderd.");
                    }

                    if (currentUser?.id === userId) {
                        await loadDevices();
                    }

                } catch (error) {
                    window.alert(error.message);
                } finally {
                    deleteButton.disabled = false;
                }
            });

            const reconnectButton = createElement(
                "button",
                "primary-button",
                "Opnieuw koppelen"
            );

            reconnectButton.type = "button";

            reconnectButton.addEventListener("click", async () => {
                const userId = currentUser?.id;

                if (!userId || reconnectBusy) return;

                const current = devices.find(item =>
                    item.id === device.id &&
                    item.is_active === false
                );

                if (!current) return;

                if (!window.confirm(
                    `Wil je "${device.device_name}" opnieuw koppelen met de eerder opgeslagen instellingen?`
                )) return;

                reconnectBusy = true;
                reconnectButton.disabled = true;

                try {
                    const data = await callFunction(
                        "create-pairing-code-",
                        {
                            device_name: device.device_name,
                            restore_device_id: device.id
                        }
                    );

                    if (currentUser?.id !== userId) return;

                    if (data.restore_device_id !== device.id) {
                        throw new Error("Ongeldige herstelkoppelcode.");
                    }

                    window.alert(
                        `Opnieuw koppelen: ${device.device_name}\n\n` +
                        `Koppelcode: ${data.pairing_code}\n\n` +
                        "Voer deze code in op de telefoon.\n" +
                        "De code is 10 minuten geldig."
                    );

                } catch (error) {
                    if (currentUser?.id === userId) {
                        window.alert(error.message);
                    }
                } finally {
                    reconnectBusy = false;
                    reconnectButton.disabled = false;
                }
            });

            actions.appendChild(reconnectButton);
            actions.appendChild(deleteButton);
        }

        card.append(info, actions);
        container.appendChild(card);
    });
}


function openDevicePinDialog(device) {

    const userId = currentUser?.id;

    if (!userId || !device.is_active) return;

    if (document.getElementById("devicePinDialog")) return;

    const dialog = document.createElement("dialog");

    dialog.id = "devicePinDialog";
    dialog.style.border = "none";
    dialog.style.borderRadius = "18px";
    dialog.style.padding = "28px";
    dialog.style.width = "min(420px, 90vw)";
    dialog.style.boxSizing = "border-box";

    const title = createElement(
        "h2",
        "",
        "Ontkoppel-PIN instellen"
    );

    const description = createElement(
        "p",
        "",
        `Apparaat: ${device.device_name}`
    );

    const explanation = createElement(
        "p",
        "",
        "Deze PIN is nodig voor een normale ontkoppeling. " +
        "Noodontkoppeling blijft altijd mogelijk."
    );

    const form = document.createElement("form");

    const pin = document.createElement("input");

    pin.type = "password";
    pin.inputMode = "numeric";
    pin.autocomplete = "new-password";
    pin.maxLength = 6;
    pin.placeholder = "Nieuwe 6-cijferige PIN";
    pin.setAttribute("aria-label", "Nieuwe PIN");
    pin.style.width = "100%";
    pin.style.padding = "12px";
    pin.style.marginBottom = "12px";
    pin.style.boxSizing = "border-box";

    const repeat = pin.cloneNode();

    repeat.placeholder = "Herhaal de PIN";
    repeat.setAttribute("aria-label", "Herhaal de PIN");

    const message = createElement("p");

    message.style.color = "#b91c1c";
    message.setAttribute("role", "alert");

    const actions = createElement("div");

    actions.style.display = "flex";
    actions.style.gap = "10px";
    actions.style.justifyContent = "flex-end";

    const cancel = createElement(
        "button",
        "secondary-button",
        "Annuleren"
    );

    cancel.type = "button";

    cancel.addEventListener("click", () => dialog.close());

    const save = createElement(
        "button",
        "primary-button",
        "PIN opslaan"
    );

    save.type = "submit";

    actions.append(cancel, save);

    form.append(pin, repeat, message, actions);

    dialog.append(title, description, explanation, form);

    document.body.appendChild(dialog);

    dialog.addEventListener("close", () => {

        pin.value = "";
        repeat.value = "";
        dialog.remove();
    });

    form.addEventListener("submit", async event => {

        event.preventDefault();

        if (currentUser?.id !== userId) {
            dialog.close();
            return;
        }

        if (!/^[0-9]{6}$/.test(pin.value)) {
            message.textContent = "Gebruik precies 6 cijfers.";
            return;
        }

        if (pin.value !== repeat.value) {
            message.textContent = "De PIN-codes komen niet overeen.";
            return;
        }

        save.disabled = true;
        cancel.disabled = true;
        message.textContent = "";

        try {

            const { data, error } = await db.rpc(
                "set_device_unpair_pin",
                {
                    p_device_id: device.id,
                    p_pin: pin.value
                }
            );

            if (error) throw error;

            if (data?.success !== true) {
                throw new Error(
                    data?.error || "PIN opslaan mislukt."
                );
            }

            if (currentUser?.id !== userId) {
                dialog.close();
                return;
            }

            dialog.close();

            showMessage(
                "dashboardMessage",
                `Ontkoppel-PIN opgeslagen voor ${device.device_name}.`
            );

        } catch (error) {

            message.textContent =
                "PIN opslaan mislukt. " + error.message;

        } finally {

            save.disabled = false;
            cancel.disabled = false;
        }
    });

    dialog.showModal();
    pin.focus();
}


/* ========================================
   PAIRING
======================================== */

$("pairDeviceButton").addEventListener("click", () => {

    $("newDeviceName").value = "";
    $("pairingResult").hidden = true;
    $("pairingCode").textContent = "";

    showMessage("pairingMessage", "");

    $("pairingModal").showModal();

});


$("closePairingModal").addEventListener("click", () => {

    $("pairingModal").close();

});


$("generateCodeButton").addEventListener("click", async () => {

    const deviceName = $("newDeviceName").value.trim();

    if (!deviceName) {

        showMessage(
            "pairingMessage",
            "Vul eerst een apparaatnaam in.",
            true
        );

        return;

    }

    const userId = currentUser?.id;

    $("generateCodeButton").disabled = true;
    $("pairingResult").hidden = true;

    try {

        const data = await callFunction(
            "create-pairing-code-",
            { device_name: deviceName }
        );

        if (currentUser?.id !== userId) return;

        $("pairingCode").textContent = data.pairing_code;
        $("pairingResult").hidden = false;

        showMessage("pairingMessage", "Koppelcode aangemaakt.");

    } catch (error) {

        showMessage("pairingMessage", error.message, true);

    } finally {

        $("generateCodeButton").disabled = false;

    }

});


/* ========================================
   APPLICATIONS
======================================== */

async function loadApps() {

    const version = ++appLoadVersion;

    if (!currentUser || !selectedDeviceId) {

        apps = [];

        renderApps();
        updateStats();

        return;

    }

    const userId = currentUser.id;
    const deviceId = selectedDeviceId;

    const { data, error } = await db
        .from("app_rules")
        .select("id, package_name, app_name, is_blockable, is_blocked, unlocked_until, blocked_features")
        .eq("owner_id", userId)
        .eq("device_id", deviceId)
        .order("app_name", { ascending: true });

    if (
        currentUser?.id !== userId ||
        selectedDeviceId !== deviceId ||
        version !== appLoadVersion
    ) return;

    if (error) {

        apps = [];
        renderApps();
        updateStats();

        showMessage("dashboardMessage", error.message, true);

        return;

    }

    apps = data || [];

    renderApps();
    updateStats();

}


function updateStats() {

    const blocked = apps.filter(app => app.is_blocked).length;

    $("totalApps").textContent = apps.length;
    $("blockedApps").textContent = blocked;
    $("allowedApps").textContent = apps.length - blocked;
    $("totalDevices").textContent = devices.filter(device => device.is_active === true).length;

}


function renderApps() {

    const container = $("appList");

    const search = $("appSearch").value.trim().toLowerCase();
    const filter = $("appFilter").value;

    container.replaceChildren();

    const filteredApps = apps.filter(app => {

        const matchesSearch =
            (app.app_name || "").toLowerCase().includes(search) ||
            app.package_name.toLowerCase().includes(search);

        const matchesFilter =
            filter === "all" ||
            (filter === "blocked" && app.is_blocked) ||
            (filter === "allowed" && !app.is_blocked);

        return matchesSearch && matchesFilter;

    });

    if (filteredApps.length === 0) {

        container.appendChild(
            createElement(
                "div",
                "empty-state",
                "Geen applicaties gevonden."
            )
        );

        return;

    }

    filteredApps.forEach(app => {

        const name = app.app_name || app.package_name;

        const row = createElement("div", "app-row");

        const icon = createElement(
            "div",
            "app-icon",
            name.charAt(0).toUpperCase()
        );

        const info = createElement("div", "app-info");

        info.append(
            createElement("div", "app-name", name),
            createElement("div", "app-package", app.package_name)
        );

        const status = createElement(
            "span",
            `status-badge ${app.is_blocked ? "blocked" : "allowed"}`,
            app.is_blocked ? "Geblokkeerd" : "Toegestaan"
        );

        const toggle = createElement(
            "button",
            `toggle ${app.is_blocked ? "blocked" : ""}`
        );

        toggle.type = "button";

        toggle.setAttribute("role", "switch");

        toggle.setAttribute(
            "aria-checked",
            String(app.is_blocked)
        );

        toggle.setAttribute(
            "aria-label",
            `${name} blokkeren`
        );

        toggle.disabled = pendingRules.has(app.id);

        toggle.addEventListener("click", () => {

            updateAppRule(app, !app.is_blocked);

        });

        row.append(icon, info, status, toggle);

        container.appendChild(row);

    });

}


/* ========================================
   BLOCK / UNBLOCK
======================================== */

async function updateAppRule(app, blocked) {

    if (!currentUser || !selectedDeviceId) return;

    if (pendingRules.has(app.id) || bulkBusy) return;

    const current = apps.find(item => item.id === app.id);

    if (!current || (blocked && isProtectedApp(current))) return;

    const userId = currentUser.id;
    const deviceId = selectedDeviceId;

    pendingRules.add(app.id);

    renderApps();

    showMessage("dashboardMessage", "Regel opslaan...");

    try {

        const { data, error } = await db
            .from("app_rules")
            .update({
                is_blocked: blocked,
                unlocked_until: null,
                updated_at: new Date().toISOString()
            })
            .eq("id", app.id)
            .eq("owner_id", userId)
            .eq("device_id", deviceId)
            .select("id, is_blocked");

        if (error) throw error;

        if (data?.length !== 1) {
            throw new Error("De regel kon niet worden aangepast.");
        }

        if (currentUser?.id !== userId) return;

        try {

            await callFunction("send-focus-push", {
                device_id: deviceId,
                action: "sync_rules"
            });

            showMessage(
                "dashboardMessage",
                `${app.app_name}: regel opgeslagen en push verstuurd.`
            );

        } catch (pushError) {

            showMessage(
                "dashboardMessage",
                `Regel opgeslagen, maar push mislukt: ${pushError.message}`,
                true
            );

        }

    } catch (error) {

        showMessage(
            "dashboardMessage",
            error.message,
            true
        );

    } finally {

        pendingRules.delete(app.id);

        if (currentUser?.id === userId) {
            await loadApps();
            renderApps();
        }

    }

}


/* ========================================
   FILTERS AND REFRESH
======================================== */

$("appSearch").addEventListener("input", renderApps);

$("appFilter").addEventListener("change", renderApps);

$("refreshAppsButton").addEventListener("click", loadApps);
/* ========================================
   FOCUSWALLET — BULK CONTROLS
======================================== */

const selectedApps = new Set();

let selectionDeviceId = null;
let bulkBusy = false;

const protectedPackages = new Set([
    "android",
    "com.focuswallet.app",
    "com.android.systemui",
    "com.android.settings",
    "com.android.permissioncontroller",
    "com.google.android.permissioncontroller",
    "com.android.phone",
    "com.android.server.telecom",
    "com.android.dialer",
    "com.google.android.dialer",
    "com.samsung.android.dialer",
    "com.samsung.android.incallui",
    "com.android.incallui",
    "com.android.emergency",
    "com.google.android.apps.safetyhub",
    "com.android.providers.telephony",
    "com.android.packageinstaller",
    "com.google.android.packageinstaller",
    "com.android.cellbroadcastreceiver",
    "com.google.android.cellbroadcastreceiver",
    "com.sec.android.app.launcher",
    "com.android.launcher3",
    "com.google.android.apps.nexuslauncher"
]);

function isProtectedApp(app) {

    return !app || app.is_blockable !== true || protectedPackages.has(app.package_name);

}

function isBulkSafeApp(app) {
    return !isProtectedApp(app) &&
        quickAppDefinitions.some(
            def => def.packages.includes(app.package_name)
        );
}

function isTemporarilyUnlocked(app) {

    return app.is_blocked &&
        app.unlocked_until &&
        new Date(app.unlocked_until).getTime() > Date.now();

}

function getUnlockMinutes() {

    const value = $("unlockDuration").value;

    const minutes = Number(
        value === "custom"
            ? $("customUnlockMinutes").value
            : value
    );

    if (
        !Number.isInteger(minutes) ||
        minutes < 1 ||
        minutes > 1440
    ) {
        throw new Error(
            "Kies een vrijgaveduur tussen 1 en 1440 minuten."
        );
    }

    return minutes;

}

function updateSelectionControls() {

    const count = selectedApps.size;

    $("selectedAppsCount").textContent =
        `${count} apps geselecteerd`;

    const unavailable =
        bulkBusy ||
        pendingRules.size > 0 ||
        !currentUser ||
        !selectedDeviceId;

    [
        "blockAllButton",
        "unblockAllButton",
        "selectAllButton",
        "clearSelectionButton"
    ].forEach(id => {
        $(id).disabled = unavailable;
    });

    [
        "blockSelectedButton",
        "unblockSelectedButton",
        "temporaryUnlockButton"
    ].forEach(id => {
        $(id).disabled = unavailable || count === 0;
    });

}

$("unlockDuration").addEventListener("change", () => {

    $("customUnlockMinutes").hidden =
        $("unlockDuration").value !== "custom";

});


/* ========================================
   BULK RULE UPDATES
======================================== */

async function updateMultipleApps(targetApps, action) {

    if (
        !currentUser ||
        !selectedDeviceId ||
        bulkBusy ||
        pendingRules.size > 0
    ) return;

    const userId = currentUser.id;
    const deviceId = selectedDeviceId;

    const eligibleApps = targetApps
        .map(app => apps.find(item => item.id === app.id))
        .filter(Boolean)
        .filter(app => {

        if (action === "unblock") return true;

        if (isProtectedApp(app)) return false;

        if (
            action === "block" &&
            !isBulkSafeApp(app) &&
            targetApps.length > 1
        ) return false;

        if (action === "temporary") {
            return app.is_blocked;
        }

        return true;

    });

    if (eligibleApps.length === 0) {

        showMessage(
            "dashboardMessage",
            "Geen geschikte applicaties geselecteerd.",
            true
        );

        return;

    }

    let changes;
    let minutes = 0;

    try {

        if (action === "temporary") {

            minutes = getUnlockMinutes();

            changes = {
                unlocked_until: new Date(
                    Date.now() + minutes * 60000
                ).toISOString()
            };

        } else {

            changes = {
                is_blocked: action === "block",
                unlocked_until: null
            };

        }

    } catch (error) {

        showMessage(
            "dashboardMessage",
            error.message,
            true
        );

        return;

    }

    const deviceName = devices.find(
        device => device.id === deviceId
    )?.device_name || "Geselecteerd apparaat";

    const actionText = action === "block"
        ? "blokkeren"
        : action === "unblock"
            ? "vrijgeven"
            : `${minutes} minuten vrijgeven`;

    if (!confirm(
        `${eligibleApps.length} apps ${actionText} op ${deviceName}?`
    )) return;

    bulkBusy = true;

    eligibleApps.forEach(app => pendingRules.add(app.id));

    renderApps();

    showMessage(
        "dashboardMessage",
        "Applicatieregels opslaan..."
    );

    let savedCount = 0;

    try {

        const ids = eligibleApps.map(app => app.id);

        changes.updated_at = new Date().toISOString();

        let query = db
            .from("app_rules")
            .update(changes)
            .eq("owner_id", userId)
            .eq("device_id", deviceId)
            .in("id", ids);

        if (action === "temporary") {
            query = query.eq("is_blocked", true);
        }

        const { data, error } = await query.select("id");

        if (error) throw error;

        savedCount = data?.length || 0;

        if (savedCount === 0) {
            throw new Error("Geen regels aangepast.");
        }

        if (currentUser?.id !== userId) return;

        try {

            await callFunction("send-focus-push", {
                device_id: deviceId,
                action: "sync_rules"
            });

            showMessage(
                "dashboardMessage",
                `${savedCount} van ${ids.length} regels opgeslagen op ${deviceName}. Push verstuurd.`
            );

        } catch (pushError) {

            showMessage(
                "dashboardMessage",
                `${savedCount} regels opgeslagen, maar push mislukt: ${pushError.message}`,
                true
            );

        }

    } catch (error) {

        if (currentUser?.id === userId) {

            showMessage(
                "dashboardMessage",
                error.message,
                true
            );

        }

    } finally {

        eligibleApps.forEach(
            app => pendingRules.delete(app.id)
        );

        bulkBusy = false;

        if (currentUser?.id === userId) {

            await loadApps();
            renderApps();

        }

        updateSelectionControls();

    }

}


/* ========================================
   BUTTON ACTIONS
======================================== */

$("blockAllButton").addEventListener("click", () => {

    updateMultipleApps(apps.filter(isBulkSafeApp), "block");

});

$("unblockAllButton").addEventListener("click", () => {

    updateMultipleApps(apps, "unblock");

});

$("selectAllButton").addEventListener("click", () => {

    apps.forEach(app => {

        if (isBulkSafeApp(app)) {
            selectedApps.add(app.id);
        }

    });

    renderApps();

});

$("clearSelectionButton").addEventListener("click", () => {

    selectedApps.clear();

    renderApps();

});

function getSelectedApps() {

    return apps.filter(
        app => selectedApps.has(app.id)
    );

}

$("blockSelectedButton").addEventListener("click", () => {

    updateMultipleApps(
        getSelectedApps(),
        "block"
    );

});

$("unblockSelectedButton").addEventListener("click", () => {

    updateMultipleApps(
        getSelectedApps(),
        "unblock"
    );

});

$("temporaryUnlockButton").addEventListener("click", () => {

    updateMultipleApps(
        getSelectedApps(),
        "temporary"
    );

});


/* ========================================
   EXTENDED APPLICATION RENDERING
======================================== */

const originalRenderApps = renderApps;

renderApps = function () {

    if (selectionDeviceId !== selectedDeviceId) {

        selectedApps.clear();
        selectionDeviceId = selectedDeviceId;

    }

    const validIds = new Set(
        apps.map(app => app.id)
    );

    selectedApps.forEach(id => {

        if (!validIds.has(id)) {
            selectedApps.delete(id);
        }

    });

    originalRenderApps();

    const appMap = new Map(
        apps.map(app => [app.package_name, app])
    );

    $("appList")
        .querySelectorAll(".app-row")
        .forEach(row => {

            const packageName =
                row.querySelector(".app-package")
                    ?.textContent;

            const app = appMap.get(packageName);

            if (!app) return;

            const protectedApp = isProtectedApp(app);

            const toggle = row.querySelector(".toggle");

            const badge = row.querySelector(".status-badge");

            if (protectedApp) {

                toggle.disabled =
                    !app.is_blocked ||
                    bulkBusy ||
                    pendingRules.has(app.id);

                badge.className =
                    "status-badge protected";

                badge.textContent = "Beschermd";

                return;

            }

            toggle.disabled =
                bulkBusy || pendingRules.has(app.id);

            const checkbox =
                document.createElement("input");

            checkbox.type = "checkbox";

            checkbox.className = "app-checkbox";

            checkbox.checked =
                selectedApps.has(app.id);

            checkbox.disabled =
                bulkBusy || pendingRules.size > 0;

            checkbox.setAttribute(
                "aria-label",
                `${app.app_name} selecteren`
            );

            checkbox.addEventListener("change", () => {

                if (checkbox.checked) {

                    selectedApps.add(app.id);

                } else {

                    selectedApps.delete(app.id);

                }

                row.classList.toggle(
                    "selected",
                    checkbox.checked
                );

                updateSelectionControls();

            });

            row.prepend(checkbox);

            row.classList.toggle(
                "selected",
                checkbox.checked
            );

            if (isTemporarilyUnlocked(app)) {

                badge.className =
                    "status-badge temporary";

                badge.textContent =
                    "Tijdelijk vrij";

                const countdown =
                    createElement(
                        "span",
                        "unlock-countdown"
                    );

                countdown.dataset.until =
                    app.unlocked_until;

                row.querySelector(".app-info")
                    .appendChild(countdown);

            }

            if (app.is_blocked) {

                const button = createElement(
                    "button",
                    "temporary-button",
                    isTemporarilyUnlocked(app)
                        ? "Vrijgavetijd wijzigen"
                        : "Tijdelijk vrijgeven"
                );

                button.disabled =
                    bulkBusy || pendingRules.size > 0;

                button.addEventListener("click", () => {

                    updateMultipleApps(
                        [app],
                        "temporary"
                    );

                });

                row.insertBefore(button, toggle);

            }

        });

    updateSelectionControls();
    updateCountdowns();

};


/* ========================================
   LIVE COUNTDOWN
======================================== */

function updateCountdowns() {

    let expired = false;

    document
        .querySelectorAll(".unlock-countdown")
        .forEach(element => {

            const remaining = Math.max(
                0,
                new Date(element.dataset.until).getTime()
                    - Date.now()
            );

            if (remaining === 0) {

                element.textContent =
                    "Vrijgavetijd verstreken";

                expired = true;

                return;

            }

            const seconds = Math.ceil(
                remaining / 1000
            );

            const hours = Math.floor(
                seconds / 3600
            );

            const minutes = Math.floor(
                (seconds % 3600) / 60
            );

            const secs = seconds % 60;

            element.textContent =
                `Nog ${hours}u ${minutes}m ${secs}s vrij`;

        });

    if (expired && !bulkBusy) {

        renderApps();

    }

}

setInterval(updateCountdowns, 1000);

renderApps();
/* ========================================
   FOCUSWALLET — SCHEDULE MANAGEMENT
======================================== */

let schedules = [];
let scheduleBusy = false;
let scheduleLoadVersion = 0;

const scheduleDayNames = [
    "", "Ma", "Di", "Wo", "Do", "Vr", "Za", "Zo"
];

pageTitles.schedules = "Tijdschema's";


/* ========================================
   APPLICATION SELECTOR
======================================== */

function updateScheduleAppSelector() {

    const selector = $("scheduleApp");
    const previousValue = selector.value;

    selector.replaceChildren();

    const placeholder = new Option(
        "Selecteer een app",
        ""
    );

    selector.add(placeholder);

    apps
        .filter(app => !isProtectedApp(app))
        .sort((a, b) =>
            a.app_name.localeCompare(b.app_name)
        )
        .forEach(app => {

            selector.add(
                new Option(
                    app.app_name,
                    app.package_name
                )
            );

        });

    selector.value = previousValue;

    if (selector.selectedIndex < 0) {
        selector.selectedIndex = 0;
    }

}


/* ========================================
   LOAD SCHEDULES
======================================== */

async function loadSchedules() {

    const version = ++scheduleLoadVersion;

    schedules = [];
    renderSchedules();

    if (!currentUser || !selectedDeviceId) return;

    const userId = currentUser.id;
    const deviceId = selectedDeviceId;

    try {

        const { data, error } = await db
            .from("app_schedules")
            .select("*")
            .eq("owner_id", userId)
            .eq("device_id", deviceId)
            .order("created_at", {
                ascending: false
            });

        if (
            version !== scheduleLoadVersion ||
            currentUser?.id !== userId ||
            selectedDeviceId !== deviceId
        ) return;

        if (error) throw error;

        schedules = data || [];

        renderSchedules();

    } catch (error) {

        if (version !== scheduleLoadVersion) return;

        showMessage(
            "dashboardMessage",
            error.message,
            true
        );

    }

}


/* ========================================
   SAVE SCHEDULE
======================================== */

$("saveScheduleButton").addEventListener(
    "click",
    async () => {

        if (
            !currentUser ||
            !selectedDeviceId ||
            scheduleBusy
        ) return;

        const name = $("scheduleName").value.trim();

        const packageName = $("scheduleApp").value;

        const isGeneral = packageName === generalScheduleValue;

        if (isGeneral && !supportsGeneralSchedules()) {
            showMessage(
                "dashboardMessage",
                "Update Focus Buddy op deze telefoon.",
                true
            );
            return;
        }

        const excludedPackages = isGeneral
            ? Array.from(selectedScheduleExceptions)
            : [];

        const startTime = $("scheduleStart").value;
        const endTime = $("scheduleEnd").value;

        const days = Array.from(
            document.querySelectorAll(
                ".schedule-days input:checked"
            )
        ).map(input => Number(input.value));

        if (
            !name ||
            !packageName ||
            !startTime ||
            !endTime ||
            days.length === 0
        ) {

            showMessage(
                "dashboardMessage",
                "Vul alle velden in en selecteer minimaal één dag.",
                true
            );

            return;

        }

        if (startTime === endTime) {

            showMessage(
                "dashboardMessage",
                "Begin- en eindtijd mogen niet gelijk zijn.",
                true
            );

            return;

        }

        const app = apps.find(
            item => item.package_name === packageName
        );

        if (!isGeneral && (!app || isProtectedApp(app))) {

            showMessage(
                "dashboardMessage",
                "Deze applicatie kan niet worden ingepland.",
                true
            );

            return;

        }

        const userId = currentUser.id;
        const deviceId = selectedDeviceId;

        scheduleBusy = true;

        $("saveScheduleButton").disabled = true;

        try {

            const { error } = await db
                .from("app_schedules")
                .insert({

                    owner_id: userId,
                    device_id: deviceId,

                    name: name,
                    schedule_type: isGeneral ? "all_with_exceptions" : "app",
                    package_name: isGeneral ? null : packageName,
                    excluded_packages: excludedPackages,

                    days: days,

                    start_time: startTime,
                    end_time: endTime,

                    enabled: true

                });

            if (error) throw error;

            if (
                currentUser?.id === userId &&
                selectedDeviceId === deviceId
            ) {

                $("scheduleName").value = "";
                $("scheduleApp").value = "";
                selectedScheduleExceptions.clear();
                $("scheduleExceptionSearch").value = "";
                renderScheduleExceptions();

            }

            await pushScheduleChanges(deviceId);

        } catch (error) {

            showMessage(
                "dashboardMessage",
                error.message,
                true
            );

        } finally {

            scheduleBusy = false;

            $("saveScheduleButton").disabled = false;

            await loadSchedules();

        }

    }
);


/* ========================================
   PUSH SYNCHRONIZATION
======================================== */

async function pushScheduleChanges(deviceId) {

    try {

        await callFunction("send-focus-push", {

            device_id: deviceId,
            action: "sync_rules"

        });

        showMessage(
            "dashboardMessage",
            "Tijdschema opgeslagen en push verstuurd."
        );

    } catch (error) {

        showMessage(
            "dashboardMessage",
            "Wijziging opgeslagen, maar synchronisatie mislukt: "
                + error.message,
            true
        );

    }

}


/* ========================================
   RENDER SCHEDULES
======================================== */

function renderSchedules() {

    const list = $("scheduleList");

    list.replaceChildren();

    if (schedules.length === 0) {

        list.appendChild(
            createElement(
                "p",
                "",
                "Nog geen tijdschema's ingesteld."
            )
        );

        return;

    }

    schedules.forEach(schedule => {

        const card = createElement(
            "div",
            schedule.enabled
                ? "schedule-card"
                : "schedule-card inactive"
        );

        const header = createElement(
            "div",
            "schedule-card-header"
        );

        header.appendChild(
            createElement(
                "h3",
                "",
                schedule.name
            )
        );

        header.appendChild(
            createElement(
                "span",
                schedule.enabled
                    ? "status-badge allowed"
                    : "status-badge protected",
                schedule.enabled
                    ? "Ingeschakeld"
                    : "Uitgeschakeld"
            )
        );

        card.appendChild(header);

        if (
            schedule.schedule_type === "all_with_exceptions" &&
            !supportsGeneralSchedules()
        ) {
            card.appendChild(
                createElement(
                    "p",
                    "message-error",
                    "Update vereist: deze telefoon ondersteunt dit tijdschema momenteel niet."
                )
            );
        }

        const app = apps.find(
            item =>
                item.package_name === schedule.package_name
        );

        card.appendChild(
            createElement(
                "p",
                "",
                schedule.schedule_type === "all_with_exceptions"
                    ? `Alle apps - ${(schedule.excluded_packages || []).length} uitzonderingen`
                    : app?.app_name || schedule.package_name
            )
        );

        card.appendChild(
            createElement(
                "div",
                "schedule-card-time",
                `${schedule.start_time.slice(0, 5)} – ${schedule.end_time.slice(0, 5)}`
            )
        );

        const days = createElement(
            "div",
            "schedule-day-badges"
        );

        [...schedule.days]
            .sort((a, b) => a - b)
            .forEach(day => {

                days.appendChild(
                    createElement(
                        "span",
                        "schedule-day-badge",
                        scheduleDayNames[day]
                    )
                );

            });

        card.appendChild(days);

        const actions = createElement(
            "div",
            "schedule-card-actions"
        );

        const toggleButton = createElement(
            "button",
            "secondary-button",
            schedule.enabled
                ? "Uitschakelen"
                : "Inschakelen"
        );

        toggleButton.addEventListener(
            "click",
            () => toggleSchedule(schedule)
        );

        const deleteButton = createElement(
            "button",
            "danger-button",
            "Verwijderen"
        );

        deleteButton.addEventListener(
            "click",
            () => deleteSchedule(schedule)
        );

        actions.appendChild(toggleButton);
        actions.appendChild(deleteButton);

        card.appendChild(actions);

        list.appendChild(card);

    });

}


/* ========================================
   ENABLE / DISABLE / DELETE
======================================== */

async function changeSchedule(schedule, remove) {

    if (
        !remove &&
        !schedule.enabled &&
        schedule.schedule_type === "all_with_exceptions" &&
        !supportsGeneralSchedules()
    ) {
        showMessage(
            "dashboardMessage",
            "Update Focus Buddy om dit tijdschema in te schakelen.",
            true
        );
        return;
    }

    if (
        scheduleBusy ||
        !currentUser ||
        !selectedDeviceId ||
        schedule.device_id !== selectedDeviceId ||
        schedule.owner_id !== currentUser.id
    ) return;

    if (
        !remove &&
        !schedule.enabled &&
        (
            schedule.schedule_type !== "all_with_exceptions" &&
            (
                schedule.schedule_type !== "app" ||
                isProtectedApp(
                    apps.find(
                        app => app.package_name === schedule.package_name
                    )
                )
            )
        )
    ) {
        showMessage(
            "dashboardMessage",
            "Dit tijdschema kan niet worden ingeschakeld.",
            true
        );
        return;
    }

    const userId = currentUser.id;
    const deviceId = selectedDeviceId;

    if (
        remove &&
        !confirm(`Tijdschema "${schedule.name}" verwijderen?`)
    ) return;

    scheduleBusy = true;

    try {

        let query = db.from("app_schedules");

        if (remove) {

            query = query.delete();

        } else {

            query = query.update({

                enabled: !schedule.enabled,
                updated_at: new Date().toISOString()

            });

        }

        const { data, error } = await query

            .eq("id", schedule.id)
            .eq("owner_id", userId)
            .eq("device_id", deviceId)
            .select("id");

        if (error) throw error;

        if (data?.length !== 1) {

            throw new Error(
                "Tijdschema kon niet worden aangepast."
            );

        }

        await pushScheduleChanges(deviceId);

    } catch (error) {

        showMessage(
            "dashboardMessage",
            error.message,
            true
        );

    } finally {

        scheduleBusy = false;

        await loadSchedules();

    }

}

function toggleSchedule(schedule) {

    return changeSchedule(schedule, false);

}

function deleteSchedule(schedule) {

    return changeSchedule(schedule, true);

}


/* ========================================
   DASHBOARD INTEGRATION
======================================== */

const renderAppsBeforeSchedules = renderApps;

renderApps = function () {

    renderAppsBeforeSchedules();

    updateScheduleAppSelector();

};

const showPageBeforeSchedules = showPage;

showPage = function (page) {

    showPageBeforeSchedules(page);

    if (page === "schedules") {

        updateScheduleAppSelector();
        loadSchedules();

    }

};

const loadAppsBeforeSchedules = loadApps;

loadApps = async function () {

    await loadAppsBeforeSchedules();

    updateScheduleAppSelector();

    if (!$("schedulesPage").hidden) {

        await loadSchedules();

    }

};

$("deviceSelect").addEventListener("change", () => {

    ++scheduleLoadVersion;

    schedules = [];

    renderSchedules();

    updateScheduleAppSelector();

});

updateScheduleAppSelector();
/* ========================================
   FOCUSWALLET — QUICK APPS
======================================== */

const quickAppDefinitions = [
    {
        name: "YouTube",
        packages: ["com.google.android.youtube"],
        icon: "▶",
        color: "youtube"
    },
    {
        name: "TikTok",
        packages: [
            "com.zhiliaoapp.musically",
            "com.ss.android.ugc.trill"
        ],
        icon: "♪",
        color: "tiktok"
    },
    {
        name: "Instagram",
        packages: ["com.instagram.android"],
        icon: "◎",
        color: "instagram"
    },
    {
        name: "Snapchat",
        packages: ["com.snapchat.android"],
        icon: "👻",
        color: "snapchat"
    },
    {
        name: "Facebook",
        packages: [
            "com.facebook.katana",
            "com.facebook.lite"
        ],
        icon: "f",
        color: "facebook"
    }
];

function renderQuickApps() {

    const container = $("quickAppsList");

    container.replaceChildren();

    let visibleCount = 0;

    quickAppDefinitions.forEach(definition => {

        const app = apps.find(item =>
            definition.packages.includes(item.package_name)
        );

        if (!app || isProtectedApp(app)) return;

        visibleCount++;

        const temporary = isTemporarilyUnlocked(app);

        const state = temporary
            ? "temporary"
            : app.is_blocked
                ? "blocked"
                : "allowed";

        const card = createElement(
            "div",
            `quick-app-card ${state}`
        );

        const icon = createElement(
            "div",
            `quick-app-icon ${definition.color}`,
            definition.icon
        );

        card.appendChild(icon);

        card.appendChild(
            createElement(
                "div",
                "quick-app-name",
                definition.name
            )
        );

        const status = temporary
            ? "🟠 Tijdelijk vrij"
            : app.is_blocked
                ? "🔴 Geblokkeerd"
                : "🟢 Vrijgegeven";

        card.appendChild(
            createElement(
                "div",
                "quick-app-status",
                status
            )
        );

        if (temporary) {

            const countdown = createElement(
                "span",
                "unlock-countdown"
            );

            countdown.dataset.until =
                app.unlocked_until;

            card.appendChild(countdown);

        }

        const blockButton = createElement(
            "button",
            app.is_blocked && !temporary
                ? "success-button"
                : "danger-button",
            app.is_blocked && !temporary
                ? "🔓 Vrijgeven"
                : "🔒 Blokkeren"
        );

        blockButton.disabled =
            bulkBusy ||
            pendingRules.size > 0 ||
            !currentUser ||
            !selectedDeviceId;

        blockButton.addEventListener("click", () => {

            const action =
                app.is_blocked && !temporary
                    ? "unblock"
                    : "block";

            updateMultipleApps([app], action);

        });

        card.appendChild(blockButton);

        if (app.is_blocked) {

            const temporaryButton = createElement(
                "button",
                "temporary-button",
                temporary
                    ? "Tijd wijzigen"
                    : "⏳ Tijdelijk vrij"
            );

            temporaryButton.disabled =
                bulkBusy ||
                pendingRules.size > 0 ||
                !currentUser ||
                !selectedDeviceId;

            temporaryButton.addEventListener(
                "click",
                () => {

                    updateMultipleApps(
                        [app],
                        "temporary"
                    );

                }
            );

            card.appendChild(temporaryButton);

        }

        const shortsControl = createShortsControl(app);

        if (shortsControl) {
            card.appendChild(shortsControl);
        }

        container.appendChild(card);

    });

    if (visibleCount === 0) {

        container.appendChild(
            createElement(
                "p",
                "",
                "Geen standaard snelkoppelingen beschikbaar op dit apparaat."
            )
        );

    }

}


/* ========================================
   DASHBOARD INTEGRATION
======================================== */

const renderAppsBeforeQuickApps = renderApps;

renderApps = function () {

    $("quickAppsList").replaceChildren();

    renderAppsBeforeQuickApps();

    renderQuickApps();

    updateCountdowns();

};

renderQuickApps();
/* ========================================
   FOCUSWALLET — VISUAL WEEK PLANNER
======================================== */

const weekDayNames = [
    "Maandag",
    "Dinsdag",
    "Woensdag",
    "Donderdag",
    "Vrijdag",
    "Zaterdag",
    "Zondag"
];

const weekPlannerColors = [
    "#3975f6",
    "#7c3aed",
    "#db2777",
    "#0891b2",
    "#059669",
    "#ea580c",
    "#475569"
];

function timeToMinutes(time) {

    const [hours, minutes] =
        time.split(":").map(Number);

    return hours * 60 + minutes;

}

function minutesToTime(minutes) {

    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;

    return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;

}

function getScheduleColor(packageName) {

    let hash = 0;

    for (const char of packageName || "all") {

        hash = (hash * 31 + char.charCodeAt(0)) >>> 0;

    }

    return weekPlannerColors[
        hash % weekPlannerColors.length
    ];

}


/* ========================================
   APPLICATION FILTER
======================================== */

function updateWeekPlannerFilter() {

    const filter = $("weekPlannerAppFilter");
    const previousValue = filter.value;

    filter.replaceChildren();

    filter.add(
        new Option("Alle applicaties", "all")
    );

    if (schedules.some(schedule =>
        schedule.schedule_type === "all_with_exceptions" ||
        schedule.schedule_type === "all"
    )) {
        filter.add(
            new Option(
                "Algemene tijdschema's",
                "__general_schedules__"
            )
        );
    }

    const packages = new Set(
        schedules
            .map(schedule => schedule.package_name)
            .filter(Boolean)
    );

    packages.forEach(packageName => {

        const app = apps.find(
            item => item.package_name === packageName
        );

        filter.add(
            new Option(
                app?.app_name || packageName,
                packageName
            )
        );

    });

    filter.value = previousValue;

    if (filter.selectedIndex < 0) {

        filter.value = "all";

    }

}


/* ========================================
   BUILD CALENDAR
======================================== */

function renderWeekPlanner() {

    const planner = $("weekPlanner");

    planner.replaceChildren();

    const now = new Date();

    const today = (now.getDay() + 6) % 7;

    const filter = $("weekPlannerAppFilter").value;

    const dayColumns = [];

    planner.appendChild(
        createElement(
            "div",
            "week-day-header",
            "Tijd"
        )
    );

    weekDayNames.forEach((name, index) => {

        const header = createElement(
            "div",
            index === today
                ? "week-day-header today"
                : "week-day-header",
            name
        );

        planner.appendChild(header);

    });

    const timeColumn = createElement(
        "div",
        "week-time-column"
    );

    for (let hour = 0; hour < 24; hour++) {

        timeColumn.appendChild(
            createElement(
                "div",
                "week-time-label",
                `${String(hour).padStart(2, "0")}:00`
            )
        );

    }

    planner.appendChild(timeColumn);

    for (let day = 0; day < 7; day++) {

        const column = createElement(
            "div",
            day === today
                ? "week-day-column today"
                : "week-day-column"
        );

        dayColumns.push(column);

        planner.appendChild(column);

    }

    const dayBlocks = Array.from(
        { length: 7 },
        () => []
    );


    /* ====================================
       PREPARE SCHEDULE BLOCKS
    ==================================== */

    schedules.forEach(schedule => {

        if (filter === "__general_schedules__") {

            if (
                schedule.schedule_type !== "all_with_exceptions" &&
                schedule.schedule_type !== "all"
            ) return;

        } else if (
            filter !== "all" &&
            schedule.package_name !== filter
        ) return;

        const start = timeToMinutes(
            schedule.start_time
        );

        const end = timeToMinutes(
            schedule.end_time
        );

        schedule.days.forEach(day => {

            const index = Number(day) - 1;

            if (index < 0 || index > 6) return;

            if (end > start) {

                dayBlocks[index].push({
                    schedule,
                    start,
                    end
                });

            } else {

                // Schema loopt over middernacht.

                dayBlocks[index].push({
                    schedule,
                    start,
                    end: 1440
                });

                if (end > 0) {

                    dayBlocks[(index + 1) % 7].push({
                        schedule,
                        start: 0,
                        end
                    });

                }

            }

        });

    });


    /* ====================================
       OVERLAPPING SCHEDULES
    ==================================== */

    dayBlocks.forEach((blocks, dayIndex) => {

        blocks.sort(
            (a, b) => a.start - b.start
        );

        const groups = [];

        let currentGroup = [];
        let groupEnd = -1;

        blocks.forEach(block => {

            if (
                currentGroup.length > 0 &&
                block.start >= groupEnd
            ) {

                groups.push(currentGroup);

                currentGroup = [];
                groupEnd = -1;

            }

            currentGroup.push(block);

            groupEnd = Math.max(
                groupEnd,
                block.end
            );

        });

        if (currentGroup.length > 0) {

            groups.push(currentGroup);

        }

        groups.forEach(group => {

            const laneEnds = [];

            group.forEach(block => {

                let lane = laneEnds.findIndex(
                    end => end <= block.start
                );

                if (lane === -1) {

                    lane = laneEnds.length;

                }

                laneEnds[lane] = block.end;

                block.lane = lane;

            });

            const laneCount = laneEnds.length;

            group.forEach(block => {

                createWeekScheduleBlock(
                    dayColumns[dayIndex],
                    block,
                    laneCount
                );

            });

        });

    });

    const nowLine = createElement(
        "div",
        "week-now-line"
    );

    nowLine.id = "weekPlannerNowLine";

    dayColumns[today].appendChild(nowLine);

    updateWeekPlannerNowLine();

}


/* ========================================
   RENDER INDIVIDUAL BLOCK
======================================== */

function createWeekScheduleBlock(
    column,
    block,
    laneCount
) {

    const schedule = block.schedule;

    const app = apps.find(
        item =>
            item.package_name === schedule.package_name
    );

    const appName =
        schedule.schedule_type === "all_with_exceptions"
            ? `Alle apps (${(schedule.excluded_packages || []).length} uitzonderingen)`
            : schedule.schedule_type === "all"
                ? "Alle apps"
            : app?.app_name || schedule.package_name;

    const element = createElement(
        "div",
        schedule.enabled
            ? "week-schedule-block"
            : "week-schedule-block inactive"
    );

    const top = block.start / 1440 * 100;

    const height =
        (block.end - block.start) / 1440 * 100;

    const width = 100 / laneCount;

    element.style.top = `${top}%`;

    element.style.height = `${height}%`;

    element.style.left =
        `calc(${block.lane * width}% + 2px)`;

    element.style.width =
        `calc(${width}% - 4px)`;

    element.style.background =
        getScheduleColor(schedule.package_name);

    element.appendChild(
        createElement(
            "div",
            "week-block-name",
            appName
        )
    );

    element.appendChild(
        createElement(
            "div",
            "week-block-time",
            `${minutesToTime(block.start)} – ${minutesToTime(block.end)}`
        )
    );

    element.title =
        `${schedule.name}\n` +
        `${appName}\n` +
        `${minutesToTime(block.start)} – ${minutesToTime(block.end)}\n` +
        `${schedule.enabled ? "Ingeschakeld" : "Uitgeschakeld"}`;

    column.appendChild(element);

}


/* ========================================
   CURRENT TIME INDICATOR
======================================== */

function updateWeekPlannerNowLine() {

    const line = $("weekPlannerNowLine");

    if (!line) return;

    const now = new Date();

    const minutes =
        now.getHours() * 60 + now.getMinutes();

    line.style.top =
        `${minutes / 1440 * 100}%`;

}

setInterval(
    updateWeekPlannerNowLine,
    30000
);


/* ========================================
   DASHBOARD INTEGRATION
======================================== */

$("weekPlannerAppFilter").addEventListener(
    "change",
    renderWeekPlanner
);

const renderSchedulesBeforeWeekPlanner =
    renderSchedules;

renderSchedules = function () {

    renderSchedulesBeforeWeekPlanner();

    updateWeekPlannerFilter();

    renderWeekPlanner();

};

const showPageBeforeWeekPlanner = showPage;

showPage = function (page) {

    showPageBeforeWeekPlanner(page);

    if (page === "schedules") {

        renderWeekPlanner();

        const scrollContainer =
            document.querySelector(
                ".week-planner-scroll"
            );

        if (scrollContainer) {

            scrollContainer.scrollTop = 7 * 48;

        }

    }

};

updateWeekPlannerFilter();

renderWeekPlanner();
/* ========================================
   FOCUSWALLET — SCHEDULE EDITING
======================================== */

let editingSchedule = null;

function startScheduleEdit(schedule) {

    if (
        scheduleBusy ||
        !currentUser ||
        schedule.owner_id !== currentUser.id ||
        schedule.device_id !== selectedDeviceId
    ) return;

    if (
        schedule.schedule_type === "all_with_exceptions" &&
        !supportsGeneralSchedules()
    ) {
        showMessage(
            "dashboardMessage",
            "Update Focus Buddy om dit tijdschema te bewerken.",
            true
        );
        return;
    }

    editingSchedule = { ...schedule };

    $("scheduleName").value = schedule.name;

    updateScheduleAppSelector();

    selectedScheduleExceptions.clear();

    const isGeneral =
        schedule.schedule_type === "all_with_exceptions";

    $("scheduleApp").value = isGeneral
        ? generalScheduleValue
        : schedule.package_name;

    if (isGeneral) {
        (schedule.excluded_packages || []).forEach(
            pkg => selectedScheduleExceptions.add(pkg)
        );
    }

    $("scheduleExceptionSearch").value = "";
    renderScheduleExceptions();

    $("scheduleStart").value =
        schedule.start_time.slice(0, 5);

    $("scheduleEnd").value =
        schedule.end_time.slice(0, 5);

    document
        .querySelectorAll(".schedule-days input")
        .forEach(input => {

            input.checked = schedule.days
                .map(Number)
                .includes(Number(input.value));

        });

    $("scheduleEditNotice").hidden = false;

    $("cancelScheduleEditButton").hidden = false;

    $("deleteEditingScheduleButton").hidden = false;

    $("saveScheduleButton").textContent =
        "Wijzigingen opslaan";

    const form =
        document.querySelector("#schedulesPage .schedule-form");

    form.classList.add("editing");

    renderWeekPlanner();

    form.scrollIntoView({
        behavior: "smooth",
        block: "center"
    });

    $("scheduleName").focus({
        preventScroll: true
    });

}


/* ========================================
   CANCEL EDITING
======================================== */

function cancelScheduleEdit() {

    editingSchedule = null;

    $("scheduleEditNotice").hidden = true;

    $("cancelScheduleEditButton").hidden = true;

    $("deleteEditingScheduleButton").hidden = true;

    $("saveScheduleButton").textContent =
        "+ Tijdschema toevoegen";

    $("scheduleName").value = "";

    $("scheduleApp").value = "";
    selectedScheduleExceptions.clear();
    $("scheduleExceptionSearch").value = "";
    renderScheduleExceptions();

    $("scheduleStart").value = "09:00";

    $("scheduleEnd").value = "17:00";

    document
        .querySelectorAll(".schedule-days input")
        .forEach(input => {

            input.checked = Number(input.value) <= 5;

        });

    document
        .querySelector("#schedulesPage .schedule-form")
        .classList.remove("editing");

    renderWeekPlanner();

}

$("cancelScheduleEditButton")
    .addEventListener("click", () => {

        if (!scheduleBusy) {
            cancelScheduleEdit();
        }

    });


/* ========================================
   SAVE EXISTING SCHEDULE
======================================== */

$("saveScheduleButton").addEventListener(
    "click",
    async event => {

        if (!editingSchedule) return;

        // Voorkom dat de bestaande knop
        // een nieuw tijdschema aanmaakt.

        event.preventDefault();
        event.stopImmediatePropagation();

        if (scheduleBusy || !currentUser) return;

        const schedule = { ...editingSchedule };

        const userId = currentUser.id;
        const deviceId = selectedDeviceId;

        if (
            schedule.owner_id !== userId ||
            schedule.device_id !== deviceId
        ) {

            cancelScheduleEdit();
            return;

        }

        const name = $("scheduleName").value.trim();

        const packageName = $("scheduleApp").value;

        const isGeneral = packageName === generalScheduleValue;

        if (isGeneral && !supportsGeneralSchedules()) {
            showMessage(
                "dashboardMessage",
                "Update Focus Buddy op deze telefoon.",
                true
            );
            return;
        }

        const excludedPackages = isGeneral
            ? Array.from(selectedScheduleExceptions)
            : [];

        const startTime = $("scheduleStart").value;

        const endTime = $("scheduleEnd").value;

        const days = Array.from(
            document.querySelectorAll(
                ".schedule-days input:checked"
            )
        ).map(input => Number(input.value));

        const app = apps.find(
            item => item.package_name === packageName
        );

        if (
            !name ||
            (!isGeneral && (!app || isProtectedApp(app))) ||
            !startTime ||
            !endTime ||
            startTime === endTime ||
            days.length === 0
        ) {

            showMessage(
                "dashboardMessage",
                "Controleer alle velden en tijdstippen.",
                true
            );

            return;

        }

        scheduleBusy = true;

        $("saveScheduleButton").disabled = true;

        try {

            const { data, error } = await db
                .from("app_schedules")
                .update({

                    name: name,
                    schedule_type: isGeneral ? "all_with_exceptions" : "app",
                    package_name: isGeneral ? null : packageName,
                    excluded_packages: excludedPackages,
                    days: days,
                    start_time: startTime,
                    end_time: endTime,
                    updated_at: new Date().toISOString()

                })
                .eq("id", schedule.id)
                .eq("owner_id", userId)
                .eq("device_id", deviceId)
                .select("id");

            if (error) throw error;

            if (data?.length !== 1) {

                throw new Error(
                    "Tijdschema kon niet worden bijgewerkt."
                );

            }

            if (currentUser?.id === userId) {

                if (editingSchedule?.id === schedule.id) {
                    cancelScheduleEdit();
                }

                await pushScheduleChanges(deviceId);

            }

        } catch (error) {

            showMessage(
                "dashboardMessage",
                error.message,
                true
            );

        } finally {

            scheduleBusy = false;

            $("saveScheduleButton").disabled = false;

            await loadSchedules();

        }

    },
    true
);


/* ========================================
   CLICKABLE CALENDAR BLOCKS
======================================== */

const createWeekBlockBeforeEditing =
    createWeekScheduleBlock;

createWeekScheduleBlock = function (
    column,
    block,
    laneCount
) {

    createWeekBlockBeforeEditing(
        column,
        block,
        laneCount
    );

    const element = column.lastElementChild;

    if (!element) return;

    element.tabIndex = 0;

    element.setAttribute("role", "button");

    element.setAttribute(
        "aria-label",
        `${block.schedule.name} bewerken`
    );

    element.title += "\nKlik om te bewerken";

    if (editingSchedule?.id === block.schedule.id) {

        element.classList.add("editing");

    }

    element.addEventListener("click", () => {

        startScheduleEdit(block.schedule);

    });

    element.addEventListener("keydown", event => {

        if (
            event.key === "Enter" ||
            event.key === " "
        ) {

            event.preventDefault();

            startScheduleEdit(block.schedule);

        }

    });

};


/* ========================================
   EDIT BUTTON IN SCHEDULE LIST
======================================== */

const renderSchedulesBeforeEditing =
    renderSchedules;

renderSchedules = function () {

    renderSchedulesBeforeEditing();

    const cards = $("scheduleList")
        .querySelectorAll(".schedule-card");

    cards.forEach((card, index) => {

        const schedule = schedules[index];

        if (!schedule) return;

        const actions = card.querySelector(
            ".schedule-card-actions"
        );

        if (!actions) return;

        const editButton = createElement(
            "button",
            "primary-button",
            "✏️ Bewerken"
        );

        editButton.addEventListener("click", () => {

            startScheduleEdit(schedule);

        });

        actions.prepend(editButton);

    });

};


/* ========================================
   DELETE FROM EDITING FORM
======================================== */

$("deleteEditingScheduleButton")
    .addEventListener("click", async () => {

        if (!editingSchedule || scheduleBusy) return;

        const schedule = { ...editingSchedule };

        await deleteSchedule(schedule);

        if (
            !schedules.some(
                item => item.id === schedule.id
            ) &&
            editingSchedule?.id === schedule.id
        ) {

            cancelScheduleEdit();

        }

    });


/* ========================================
   RESET WHEN SWITCHING DEVICES OR ACCOUNT
======================================== */

$("deviceSelect").addEventListener("change", () => {

    cancelScheduleEdit();

});

const showLoginBeforeScheduleEditing = showLogin;

showLogin = function () {

    cancelScheduleEdit();

    showLoginBeforeScheduleEditing();

};

renderSchedules();
/* ========================================
   FOCUSWALLET — USAGE LIMITS
======================================== */

let usageLimits = [];
let usageLimitBusy = false;
let usageLimitLoadVersion = 0;
let usageLimitDeviceId = null;
let usageLimitAppsReady = false;

const usagePeriodNames = {
    hour: "Per uur",
    day: "Per dag",
    week: "Per week"
};

const usagePeriodMaximums = {
    hour: 60,
    day: 1440,
    week: 10080
};

pageTitles.usage = "Gebruikslimieten";


/* ========================================
   APPLICATION SELECTOR
======================================== */

function updateUsageLimitAppSelector() {

    const selector = $("usageLimitApp");

    const previousValue = selector.value;

    selector.replaceChildren();

    selector.add(
        new Option("Selecteer een app", "")
    );

    if (usageLimitAppsReady) {

        apps
            .filter(app => !isProtectedApp(app))
            .sort((a, b) =>
                (a.app_name || a.package_name)
                    .localeCompare(
                        b.app_name || b.package_name
                    )
            )
            .forEach(app => {

                selector.add(
                    new Option(
                        app.app_name || app.package_name,
                        app.package_name
                    )
                );

            });
    }

    selector.value = previousValue;

    if (selector.selectedIndex < 0) {
        selector.selectedIndex = 0;
    }

    $("saveUsageLimitButton").disabled =
        usageLimitBusy ||
        !usageLimitAppsReady ||
        !currentUser ||
        !selectedDeviceId;
}


/* ========================================
   PERIOD AND PRESETS
======================================== */

function updateUsageLimitPeriod() {

    const period = $("usageLimitPeriod").value;

    const maximum = usagePeriodMaximums[period];

    const input = $("usageLimitMinutes");

    input.max = maximum;

    if (Number(input.value) > maximum) {
        input.value = maximum;
    }

    document
        .querySelectorAll("[data-limit-minutes]")
        .forEach(button => {

            const minutes = Number(
                button.dataset.limitMinutes
            );

            button.disabled = minutes > maximum;

            button.classList.toggle(
                "active",
                minutes === Number(input.value)
            );

        });
}

$("usageLimitPeriod").addEventListener(
    "change",
    updateUsageLimitPeriod
);

$("usageLimitMinutes").addEventListener(
    "input",
    updateUsageLimitPeriod
);

document
    .querySelectorAll("[data-limit-minutes]")
    .forEach(button => {

        button.addEventListener("click", () => {

            $("usageLimitMinutes").value =
                button.dataset.limitMinutes;

            updateUsageLimitPeriod();

        });

    });


/* ========================================
   LOAD USAGE LIMITS
======================================== */

async function loadUsageLimits() {

    const version = ++usageLimitLoadVersion;

    const userId = currentUser?.id;

    const deviceId = selectedDeviceId;

    usageLimits = [];

    renderUsageLimits();

    if (!userId || !deviceId) return;

    try {

        const { data, error } = await db
            .from("app_limits")
            .select("*")
            .eq("owner_id", userId)
            .eq("device_id", deviceId)
            .eq("limit_type", "duration")
            .order("created_at", {
                ascending: false
            });

        if (
            version !== usageLimitLoadVersion ||
            currentUser?.id !== userId ||
            selectedDeviceId !== deviceId
        ) return;

        if (error) throw error;

        usageLimits = data || [];

        renderUsageLimits();

    } catch (error) {

        if (
            version !== usageLimitLoadVersion ||
            currentUser?.id !== userId ||
            selectedDeviceId !== deviceId
        ) return;

        showMessage(
            "dashboardMessage",
            error.message,
            true
        );

    }
}


/* ========================================
   PUSH SYNCHRONIZATION
======================================== */

async function pushUsageLimitChanges(
    userId,
    deviceId
) {

    if (currentUser?.id !== userId) return;

    try {

        await callFunction("send-focus-push", {

            device_id: deviceId,
            action: "sync_rules"

        });

        if (
            currentUser?.id === userId &&
            selectedDeviceId === deviceId
        ) {

            showMessage(
                "dashboardMessage",
                "Gebruikslimiet opgeslagen en push verstuurd."
            );

        }

    } catch (error) {

        if (
            currentUser?.id === userId &&
            selectedDeviceId === deviceId
        ) {

            showMessage(
                "dashboardMessage",
                "Wijziging opgeslagen, maar push mislukt: "
                    + error.message,
                true
            );

        }
    }
}


/* ========================================
   SAVE USAGE LIMIT
======================================== */

$("saveUsageLimitButton").addEventListener(
    "click",
    async () => {

        if (
            !currentUser ||
            !selectedDeviceId ||
            usageLimitBusy ||
            !usageLimitAppsReady
        ) return;

        const userId = currentUser.id;

        const deviceId = selectedDeviceId;

        const packageName = $("usageLimitApp").value;

        const period = $("usageLimitPeriod").value;

        const minutes = Number(
            $("usageLimitMinutes").value
        );

        const maximum = usagePeriodMaximums[period];

        const app = apps.find(
            item => item.package_name === packageName
        );

        if (!app || isProtectedApp(app)) {

            showMessage(
                "dashboardMessage",
                "Selecteer een geschikte applicatie.",
                true
            );

            return;
        }

        if (
            !maximum ||
            !Number.isInteger(minutes) ||
            minutes < 1 ||
            minutes > maximum
        ) {

            showMessage(
                "dashboardMessage",
                `Kies een duur tussen 1 en ${maximum || 0} minuten.`,
                true
            );

            return;
        }

        usageLimitBusy = true;

        updateUsageLimitAppSelector();

        renderUsageLimits();

        try {

            const { data: existing, error: readError } =
                await db
                    .from("app_limits")
                    .select("id")
                    .eq("owner_id", userId)
                    .eq("device_id", deviceId)
                    .eq("package_name", packageName)
                    .eq("limit_type", "duration")
                    .eq("period", period)
                    .maybeSingle();

            if (readError) throw readError;

            if (
                currentUser?.id !== userId ||
                selectedDeviceId !== deviceId
            ) return;

            if (existing && !confirm(
                "Er bestaat al een limiet voor deze app en periode. Overschrijven?"
            )) return;

            const { error } = await db
                .from("app_limits")
                .upsert({

                    owner_id: userId,
                    device_id: deviceId,
                    package_name: packageName,
                    limit_type: "duration",
                    period: period,
                    limit_value: minutes,
                    enabled: true,
                    updated_at: new Date().toISOString()

                }, {

                    onConflict:
                        "owner_id,device_id,package_name,limit_type,period"

                });

            if (error) throw error;

            await pushUsageLimitChanges(
                userId,
                deviceId
            );

        } catch (error) {

            if (
                currentUser?.id === userId &&
                selectedDeviceId === deviceId
            ) {

                showMessage(
                    "dashboardMessage",
                    error.message,
                    true
                );

            }

        } finally {

            usageLimitBusy = false;

            updateUsageLimitAppSelector();

            await loadUsageLimits();

        }

    }
);


/* ========================================
   FORMAT DURATION
======================================== */

function formatUsageLimit(minutes) {

    const hours = Math.floor(minutes / 60);

    const remainder = minutes % 60;

    if (hours === 0) {
        return `${minutes} min`;
    }

    if (remainder === 0) {
        return `${hours} uur`;
    }

    return `${hours}u ${remainder}m`;
}


/* ========================================
   RENDER USAGE LIMITS
======================================== */

function renderUsageLimits() {

    const list = $("usageLimitsList");

    list.replaceChildren();

    if (usageLimits.length === 0) {

        list.appendChild(
            createElement(
                "div",
                "usage-limit-empty",
                "Geen gebruikslimieten ingesteld."
            )
        );

        return;
    }

    usageLimits.forEach(limit => {

        const app = apps.find(
            item =>
                item.package_name === limit.package_name
        );

        const name =
            app?.app_name || limit.package_name;

        const card = createElement(
            "div",
            limit.enabled
                ? "usage-limit-card"
                : "usage-limit-card inactive"
        );

        const info = createElement(
            "div",
            "usage-limit-info"
        );

        info.appendChild(
            createElement(
                "div",
                "usage-limit-name",
                name
            )
        );

        info.appendChild(
            createElement(
                "div",
                "usage-limit-period",
                usagePeriodNames[limit.period]
                    || limit.period
            )
        );

        const value = createElement(
            "div",
            "usage-limit-value",
            formatUsageLimit(limit.limit_value)
        );

        const status = createElement(
            "span",
            limit.enabled
                ? "status-badge allowed"
                : "status-badge protected",
            limit.enabled
                ? "Actief"
                : "Uitgeschakeld"
        );

        const actions = createElement(
            "div",
            "usage-limit-actions"
        );

        const editButton = createElement(
            "button",
            "primary-button",
            "Bewerken"
        );

        editButton.addEventListener("click", () => {

            editUsageLimit(limit);

        });

        const toggleButton = createElement(
            "button",
            "secondary-button",
            limit.enabled
                ? "Uitschakelen"
                : "Inschakelen"
        );

        toggleButton.addEventListener("click", () => {

            changeUsageLimit(limit, "toggle");

        });

        const deleteButton = createElement(
            "button",
            "danger-button",
            "Verwijderen"
        );

        deleteButton.addEventListener("click", () => {

            changeUsageLimit(limit, "delete");

        });

        editButton.disabled = usageLimitBusy;

        toggleButton.disabled = usageLimitBusy;

        deleteButton.disabled = usageLimitBusy;

        actions.append(
            editButton,
            toggleButton,
            deleteButton
        );

        card.append(
            info,
            value,
            status,
            actions
        );

        list.appendChild(card);

    });
}


/* ========================================
   EDIT USAGE LIMIT
======================================== */

function editUsageLimit(limit) {

    if (
        usageLimitBusy ||
        limit.owner_id !== currentUser?.id ||
        limit.device_id !== selectedDeviceId
    ) return;

    const maximum =
        usagePeriodMaximums[limit.period];

    const input = prompt(
        `Nieuwe gebruikslimiet in minuten (1–${maximum}):`,
        String(limit.limit_value)
    );

    if (input === null) return;

    const minutes = Number(input);

    if (
        !Number.isInteger(minutes) ||
        minutes < 1 ||
        minutes > maximum
    ) {

        showMessage(
            "dashboardMessage",
            "Ongeldige gebruiksduur.",
            true
        );

        return;
    }

    changeUsageLimit(
        limit,
        "edit",
        minutes
    );
}


/* ========================================
   UPDATE / DELETE
======================================== */

async function changeUsageLimit(
    limit,
    action,
    minutes = null
) {

    if (
        usageLimitBusy ||
        !currentUser ||
        !selectedDeviceId ||
        limit.owner_id !== currentUser.id ||
        limit.device_id !== selectedDeviceId
    ) return;

    if (
        (
            action === "edit" ||
            (action === "toggle" && !limit.enabled)
        ) &&
        isProtectedApp(
            apps.find(
                app => app.package_name === limit.package_name
            )
        )
    ) {
        showMessage(
            "dashboardMessage",
            "Deze applicatie is beschermd.",
            true
        );
        return;
    }

    const userId = currentUser.id;

    const deviceId = selectedDeviceId;

    if (
        action === "delete" &&
        !confirm("Deze gebruikslimiet verwijderen?")
    ) return;

    usageLimitBusy = true;

    updateUsageLimitAppSelector();

    renderUsageLimits();

    try {

        let query = db.from("app_limits");

        if (action === "delete") {

            query = query.delete();

        } else {

            const changes = {

                updated_at: new Date().toISOString()

            };

            if (action === "toggle") {

                changes.enabled = !limit.enabled;

            } else if (action === "edit") {

                changes.limit_value = minutes;

            } else {

                throw new Error("Onbekende actie.");

            }

            query = query.update(changes);

        }

        const { data, error } = await query

            .eq("id", limit.id)
            .eq("owner_id", userId)
            .eq("device_id", deviceId)
            .select("id");

        if (error) throw error;

        if (data?.length !== 1) {

            throw new Error(
                "Gebruikslimiet kon niet worden aangepast."
            );

        }

        await pushUsageLimitChanges(
            userId,
            deviceId
        );

    } catch (error) {

        if (
            currentUser?.id === userId &&
            selectedDeviceId === deviceId
        ) {

            showMessage(
                "dashboardMessage",
                error.message,
                true
            );

        }

    } finally {

        usageLimitBusy = false;

        updateUsageLimitAppSelector();

        await loadUsageLimits();

    }
}


/* ========================================
   DASHBOARD INTEGRATION
======================================== */

const renderAppsBeforeUsageLimits = renderApps;

renderApps = function () {

    renderAppsBeforeUsageLimits();

    updateUsageLimitAppSelector();

};


const showPageBeforeUsageLimits = showPage;

showPage = function (page) {

    showPageBeforeUsageLimits(page);

    if (page === "usage") {

        updateUsageLimitAppSelector();

        loadUsageLimits();

    }

};


const loadAppsBeforeUsageLimits = loadApps;

loadApps = async function () {

    const userId = currentUser?.id;

    const deviceId = selectedDeviceId;

    if (usageLimitDeviceId !== deviceId) {

        usageLimitDeviceId = deviceId;

        usageLimitAppsReady = false;

        usageLimits = [];

        ++usageLimitLoadVersion;

        $("usageLimitApp").value = "";

        updateUsageLimitAppSelector();

        renderUsageLimits();

    }

    await loadAppsBeforeUsageLimits();

    if (
        currentUser?.id !== userId ||
        selectedDeviceId !== deviceId
    ) return;

    usageLimitAppsReady =
        Boolean(userId && deviceId);

    updateUsageLimitAppSelector();

    if (!$("usagePage").hidden) {

        await loadUsageLimits();

    }

};


$("deviceSelect").addEventListener("change", () => {

    ++usageLimitLoadVersion;

    usageLimits = [];

    renderUsageLimits();

});


const showLoginBeforeUsageLimits = showLogin;

showLogin = function () {

    ++usageLimitLoadVersion;

    usageLimits = [];

    usageLimitDeviceId = null;

    usageLimitAppsReady = false;

    showLoginBeforeUsageLimits();

    $("usageLimitApp").value = "";

    updateUsageLimitAppSelector();

    renderUsageLimits();

};


updateUsageLimitPeriod();

updateUsageLimitAppSelector();

renderUsageLimits();


// FOCUSWALLET - SAFE BULK CONTROLS

$("blockAllButton").textContent =
    "Sociale apps blokkeren";

$("selectAllButton").textContent =
    "Sociale apps selecteren";

/* ========================================
   ACCOUNT DELETION
======================================== */

$("deleteAccountButton").addEventListener("click", () => {

    $("deleteAccountPassword").value = "";
    showMessage("deleteAccountMessage", "");
    $("deleteAccountModal").showModal();
    $("deleteAccountPassword").focus();

});

$("cancelDeleteAccount").addEventListener("click", () => {

    $("deleteAccountModal").close();

});

$("deleteAccountModal").addEventListener("close", () => {

    $("deleteAccountPassword").value = "";
    showMessage("deleteAccountMessage", "");

});

$("deleteAccountModal").addEventListener("cancel", event => {

    if ($("confirmDeleteAccount").disabled) {
        event.preventDefault();
    }

});

$("deleteAccountForm").addEventListener("submit", async event => {

    event.preventDefault();

    const password = $("deleteAccountPassword").value;
    if (!password) return;

    const button = $("confirmDeleteAccount");
    const cancel = $("cancelDeleteAccount");

    if (button.disabled) return;

    button.disabled = true;
    cancel.disabled = true;

    $("deleteAccountPassword").value = "";

    showMessage(
        "deleteAccountMessage",
        "Bezig met verwijderen..."
    );

    try {

        await callFunction("delete-account", {
            confirmation: "DELETE",
            password: password
        });

        $("deleteAccountModal").close();

        await db.auth.signOut({ scope: "local" });

        showLogin();

        showMessage(
            "authMessage",
            "Je account is definitief verwijderd."
        );

    } catch (error) {

        showMessage(
            "deleteAccountMessage",
            error.message === "PASSWORD_VERIFICATION_FAILED"
                ? "Het wachtwoord is onjuist."
                : "Verwijderen mislukt: " + error.message,
            true
        );

    } finally {

        button.disabled = false;
        cancel.disabled = false;

    }

});


/* ========================================
   GENERAL SCHEDULE EXCEPTIONS
======================================== */

const generalScheduleValue = "__all_with_exceptions__";

function supportsGeneralSchedules() {
    return Boolean(
        currentUser &&
        selectedDeviceId &&
        devices.some(device =>
            device.id === selectedDeviceId &&
            device.is_active === true &&
            device.supports_schedule_exceptions === true
        )
    );
}

const selectedScheduleExceptions = new Set();

let exceptionDeviceId = null;

function renderScheduleExceptions() {

    const panel = $("scheduleExceptionsPanel");
    const list = $("scheduleExceptionsList");

    if (exceptionDeviceId !== selectedDeviceId) {
        selectedScheduleExceptions.clear();
        exceptionDeviceId = selectedDeviceId;
    }

    const general =
        $("scheduleApp").value === generalScheduleValue;

    panel.hidden = !general;

    list.replaceChildren();

    if (!general) return;

    const search = $("scheduleExceptionSearch")
        .value.trim().toLowerCase();

    apps
        .filter(app => !isProtectedApp(app))
        .filter(app =>
            (app.app_name || app.package_name)
                .toLowerCase().includes(search) ||
            app.package_name.toLowerCase().includes(search)
        )
        .sort((a, b) =>
            (a.app_name || a.package_name).localeCompare(
                b.app_name || b.package_name
            )
        )
        .forEach(app => {

            const row = document.createElement("label");

            row.style.display = "flex";
            row.style.alignItems = "center";
            row.style.gap = "10px";
            row.style.padding = "8px";

            const checkbox = document.createElement("input");

            checkbox.type = "checkbox";
            checkbox.style.width = "auto";

            checkbox.checked =
                selectedScheduleExceptions.has(app.package_name);

            checkbox.addEventListener("change", () => {

                if (checkbox.checked) {
                    selectedScheduleExceptions.add(app.package_name);
                } else {
                    selectedScheduleExceptions.delete(app.package_name);
                }

                updateScheduleExceptionsCount();

            });

            row.append(
                checkbox,
                document.createTextNode(
                    app.app_name || app.package_name
                )
            );

            list.appendChild(row);

        });

    updateScheduleExceptionsCount();
}

function updateScheduleExceptionsCount() {

    $("scheduleExceptionsCount").textContent =
        `${selectedScheduleExceptions.size} uitzonderingen geselecteerd`;

}

const updateScheduleSelectorBeforeGeneral =
    updateScheduleAppSelector;

updateScheduleAppSelector = function () {

    const deviceChanged = exceptionDeviceId !== selectedDeviceId;

    if (deviceChanged) {
        exceptionDeviceId = selectedDeviceId;
        cancelScheduleEdit();
    }

    const previousValue = $("scheduleApp").value;

    updateScheduleSelectorBeforeGeneral();

    if (supportsGeneralSchedules()) {

        $("scheduleApp").add(
            new Option(
                "Alle apps blokkeren",
                generalScheduleValue
            ),
            1
        );

        if (previousValue === generalScheduleValue) {
            $("scheduleApp").value = generalScheduleValue;
        }
    }

    renderScheduleExceptions();
};

$("scheduleApp").addEventListener(
    "change",
    renderScheduleExceptions
);

$("scheduleExceptionSearch").addEventListener(
    "input",
    renderScheduleExceptions
);

$("deviceSelect").addEventListener("change", () => {

    selectedScheduleExceptions.clear();
    $("scheduleExceptionSearch").value = "";

    renderScheduleExceptions();

});

updateScheduleAppSelector();


/* ========================================
   CONTENT BLOCKING
======================================== */

function supportsContentBlocking() {
    return Boolean(
        currentUser &&
        selectedDeviceId &&
        devices.some(device =>
            device.id === selectedDeviceId &&
            device.is_active === true &&
            device.supports_content_blocking === true
        )
    );
}

function isShortsBlocked(app) {
    return Array.isArray(app.blocked_features) &&
        app.blocked_features.includes("shorts");
}

async function updateShortsRule(app, blocked) {

    if (
        !currentUser ||
        !selectedDeviceId ||
        bulkBusy ||
        pendingRules.size > 0
    ) return;

    const current = apps.find(item => item.id === app.id);

    if (
        !current ||
        current.package_name !== "com.google.android.youtube" ||
        isProtectedApp(current)
    ) return;

    if (blocked && !supportsContentBlocking()) {
        showMessage(
            "dashboardMessage",
            "Update Focus Buddy op deze telefoon.",
            true
        );
        return;
    }

    const userId = currentUser.id;
    const deviceId = selectedDeviceId;

    pendingRules.add(current.id);
    renderApps();

    try {

        const { data, error } = await db
            .from("app_rules")
            .update({
                blocked_features: blocked ? ["shorts"] : [],
                updated_at: new Date().toISOString()
            })
            .eq("id", current.id)
            .eq("owner_id", userId)
            .eq("device_id", deviceId)
            .eq("package_name", "com.google.android.youtube")
            .select("id");

        if (error) throw error;

        if (data?.length !== 1) {
            throw new Error("Shorts-instelling niet opgeslagen.");
        }

        if (currentUser?.id !== userId) return;

        try {

            await callFunction("send-focus-push", {
                device_id: deviceId,
                action: "sync_rules"
            });

            if (selectedDeviceId === deviceId) {
                showMessage(
                    "dashboardMessage",
                    blocked
                        ? "Shorts-blokkade opgeslagen. Push verstuurd."
                        : "Shorts vrijgegeven. Push verstuurd."
                );
            }

        } catch (error) {

            if (selectedDeviceId === deviceId) {
                showMessage(
                    "dashboardMessage",
                    "Instelling opgeslagen, maar push mislukt: " +
                    error.message,
                    true
                );
            }
        }

    } catch (error) {

        if (
            currentUser?.id === userId &&
            selectedDeviceId === deviceId
        ) {
            showMessage(
                "dashboardMessage",
                error.message,
                true
            );
        }

    } finally {

        pendingRules.delete(current.id);

        if (currentUser?.id === userId) {
            await loadApps();
        }
    }
}


/* ========================================
   SHORTS CONTROLS
======================================== */

function createShortsControl(app) {

    if (
        app.package_name !== "com.google.android.youtube" ||
        isProtectedApp(app) ||
        !supportsContentBlocking()
    ) return null;

    const blocked = isShortsBlocked(app);

    const label = createElement("label", "shorts-control");

    label.style.display = "flex";
    label.style.alignItems = "center";
    label.style.gap = "8px";
    label.style.marginTop = "8px";
    label.style.fontSize = "13px";
    label.style.justifyContent = "center";
    label.style.whiteSpace = "nowrap";
    label.style.cursor = "pointer";

    const checkbox = document.createElement("input");

    checkbox.type = "checkbox";
    checkbox.style.width = "16px";
    checkbox.style.height = "16px";
    checkbox.style.flex = "0 0 16px";
    checkbox.style.margin = "0";
    label.style.width = "fit-content";
    label.style.maxWidth = "100%";
    checkbox.checked = blocked;

    checkbox.disabled =
        bulkBusy || pendingRules.size > 0;

    checkbox.setAttribute(
        "aria-label",
        "YouTube Shorts blokkeren"
    );

    checkbox.addEventListener("change", () => {
        updateShortsRule(app, checkbox.checked);
    });

    label.append(
        checkbox,
        createElement("span", "", "Shorts blokkeren")
    );

    return label;
}

const renderAppsBeforeShorts = renderApps;

renderApps = function () {

    renderAppsBeforeShorts();

    $("appList")
        .querySelectorAll(".app-row")
        .forEach(row => {

            const packageName =
                row.querySelector(".app-package")?.textContent;

            const app = apps.find(
                item => item.package_name === packageName
            );

            if (!app) return;

            const control = createShortsControl(app);

            if (control) {
                row.querySelector(".app-info")?.appendChild(control);
            }
        });
};

renderApps();

let reconnectBusy = false;

