// AuraScan - AI Smart Attendance Client Logic

// State management
let modelsLoaded = false;
let scannerActive = false;
let scannerInterval = null;
let scannerStream = null;
let registerStream = null;
let registerInterval = null;
let detectedDescriptor = null;
let isProcessingAttendance = false;
let lastMarkedUserId = null;
let lastMarkedTime = 0;

// Cooldown period in ms to prevent double check-ins
const ATTENDANCE_COOLDOWN_MS = 5000;

// Initialize the application
document.addEventListener("DOMContentLoaded", async () => {
    // Initialize icons
    lucide.createIcons();

    // Start Clock
    updateClock();
    setInterval(updateClock, 1000);

    // Initialize Navigation Tabs
    setupNavigation();

    // Load initial data
    loadDashboardData();
    loadLogsData();
    loadUsersDirectory();

    // Set up form submission & camera buttons
    setupEventListeners();

    // Pre-load AI Face models
    await loadFaceModels();
});

// Clock widget helper
function updateClock() {
    const now = new Date();
    const timeOptions = { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true };
    const dateOptions = { month: 'long', day: 'numeric', year: 'numeric' };
    
    document.getElementById("live-clock").textContent = now.toLocaleTimeString('en-US', timeOptions);
    document.getElementById("live-date").textContent = now.toLocaleDateString('en-US', dateOptions);
}

// Navigation Tab Management
function setupNavigation() {
    const navButtons = document.querySelectorAll(".nav-btn");
    const panels = document.querySelectorAll(".tab-panel");
    const pageTitle = document.getElementById("page-title");

    navButtons.forEach(btn => {
        btn.addEventListener("click", () => {
            const tabId = btn.getAttribute("data-tab");

            // Clean up cameras when leaving pages
            if (tabId !== "scanner") stopScannerCamera();
            if (tabId !== "register") stopRegisterCamera();

            // Set active states
            navButtons.forEach(b => b.classList.remove("active"));
            panels.forEach(p => p.classList.remove("active"));

            btn.classList.add("active");
            document.getElementById(`tab-${tabId}`).classList.add("active");

            // Update title
            const tabNames = {
                dashboard: "Dashboard Overview",
                scanner: "Biometric Attendance Scanner",
                register: "Register New Biometric Profile",
                logs: "System Attendance Logs",
                users: "Enrolled Users Directory"
            };
            pageTitle.textContent = tabNames[tabId] || "Smart Attendance";
        });
    });
}

// Load face-api.js Models
async function loadFaceModels() {
    const scannerState = document.getElementById("scanner-state-label");
    try {
        console.log("Loading AI Models...");
        if (scannerState) scannerState.innerHTML = '<span class="pulse-indicator"></span> Loading AI Models...';

        // Load from locally hosted folder served via /static/models/
        await faceapi.nets.ssdMobilenetv1.loadFromUri('/static/models');
        await faceapi.nets.faceLandmark68Net.loadFromUri('/static/models');
        await faceapi.nets.faceRecognitionNet.loadFromUri('/static/models');
        
        modelsLoaded = true;
        console.log("AI Models loaded successfully.");
        if (scannerState) scannerState.innerHTML = '<span class="pulse-indicator active"></span> Camera Offline (Ready)';
    } catch (err) {
        console.error("Error loading face models:", err);
        if (scannerState) {
            scannerState.innerHTML = '<span class="pulse-indicator" style="background-color: var(--rose)"></span> Model Load Failed';
        }
    }
}

// Dashboard statistics loader
async function loadDashboardData() {
    try {
        const response = await fetch("/api/stats");
        if (!response.ok) throw new Error("Failed to fetch stats");
        const stats = await response.ok ? await response.json() : null;

        if (stats) {
            document.getElementById("stat-total-users").textContent = stats.total_users;
            document.getElementById("stat-present-today").textContent = stats.present_today;
            document.getElementById("stat-late-today").textContent = stats.late_today;
            document.getElementById("stat-attendance-rate").textContent = `${stats.attendance_rate}%`;

            // Calculate missing
            const missing = Math.max(0, stats.total_users - stats.scanned_today);
            
            // Update custom progress bar
            const barPresent = document.getElementById("bar-present");
            const barLate = document.getElementById("bar-late");
            const barAbsent = document.getElementById("bar-absent");
            
            if (stats.total_users > 0) {
                const presentPct = (stats.present_today / stats.total_users) * 100;
                const latePct = (stats.late_today / stats.total_users) * 100;
                const absentPct = (missing / stats.total_users) * 100;

                barPresent.style.width = `${presentPct}%`;
                barLate.style.width = `${latePct}%`;
                barAbsent.style.width = `${absentPct}%`;
            } else {
                barPresent.style.width = "0%";
                barLate.style.width = "0%";
                barAbsent.style.width = "100%";
            }

            // Render Recent Activity Feed
            const listContainer = document.getElementById("recent-activity-list");
            listContainer.innerHTML = "";
            
            if (stats.recent_activity && stats.recent_activity.length > 0) {
                stats.recent_activity.forEach(act => {
                    const initials = act.name.split(" ").map(n => n[0]).join("").substring(0, 2).toUpperCase();
                    const statusClass = act.status.toLowerCase() === "present" ? "tag present" : "tag late";
                    const badgeClass = act.type.toLowerCase() === "check-in" ? "badge check-in" : "badge check-out";
                    
                    const item = document.createElement("div");
                    item.className = "activity-item";
                    item.innerHTML = `
                        <div class="activity-user">
                            <div class="avatar-placeholder">${initials}</div>
                            <div class="user-details">
                                <h4>${act.name}</h4>
                                p>${act.user_id}</p>
                            </div>
                        </div>
                        <div class="activity-meta">
                            <span class="${badgeClass}">${act.type}</span>
                            <span class="${statusClass}" style="margin-top: 0.25rem;">${act.status}</span>
                            <span class="activity-time">${act.time}</span>
                        </div>
                    `;
                    listContainer.appendChild(item);
                });
            } else {
                listContainer.innerHTML = `
                    <div class="empty-state" style="padding: 2rem 1rem;">
                        <i data-lucide="info" style="width: 24px; height: 24px;"></i>
                        <p style="font-size: 0.85rem;">No scanner activity logged today.</p>
                    </div>
                `;
                lucide.createIcons();
            }
        }
    } catch (err) {
        console.error("Error loading dashboard data:", err);
    }
}

// Attendance Logs Loader
async function loadLogsData() {
    const userIdFilter = document.getElementById("filter-user-id").value;
    const dateFilter = document.getElementById("filter-date").value;
    
    let url = "/api/logs?limit=100";
    if (userIdFilter) url += `&user_id=${encodeURIComponent(userIdFilter)}`;
    if (dateFilter) url += `&date=${encodeURIComponent(dateFilter)}`;

    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error("Failed to fetch logs");
        const logs = await response.json();

        const tableBody = document.getElementById("logs-table-body");
        const emptyState = document.getElementById("logs-empty-state");
        tableBody.innerHTML = "";

        if (logs.length > 0) {
            emptyState.style.display = "none";
            logs.forEach(log => {
                const dateObj = new Date(log.timestamp);
                const formattedTime = dateObj.toLocaleDateString() + " " + dateObj.toLocaleTimeString();
                
                const typeClass = log.type.toLowerCase() === "check-in" ? "badge check-in" : "badge check-out";
                const statusClass = log.status.toLowerCase() === "present" ? "tag present" : "tag late";

                const row = document.createElement("tr");
                row.innerHTML = `
                    <td style="font-family: 'Space Grotesk', sans-serif; font-size: 0.8rem; color: var(--text-muted);">#${log.id}</td>
                    <td><strong>${log.name}</strong></td>
                    <td style="font-family: 'Space Grotesk', sans-serif;">${log.user_id}</td>
                    <td>${formattedTime}</td>
                    <td><span class="${typeClass}">${log.type}</span></td>
                    <td><span class="${statusClass}">${log.status}</span></td>
                `;
                tableBody.appendChild(row);
            });
        } else {
            emptyState.style.display = "flex";
        }
    } catch (err) {
        console.error("Error loading logs:", err);
    }
}

// User Directory Loader
async function loadUsersDirectory() {
    try {
        const response = await fetch("/api/users");
        if (!response.ok) throw new Error("Failed to fetch users");
        const users = await response.json();

        const grid = document.getElementById("users-directory-grid");
        const emptyState = document.getElementById("users-empty-state");
        const countBadge = document.getElementById("directory-count");
        
        grid.innerHTML = "";
        countBadge.textContent = `${users.length} Enrolled`;

        if (users.length > 0) {
            emptyState.style.display = "none";
            users.forEach(user => {
                const initials = user.name.split(" ").map(n => n[0]).join("").substring(0, 2).toUpperCase();
                
                const card = document.createElement("div");
                card.className = "user-card";
                card.innerHTML = `
                    <div class="avatar-large">${initials}</div>
                    <h3>${user.name}</h3>
                    <div class="user-id">${user.user_id}</div>
                    <div class="user-meta">${user.department}</div>
                    <div class="user-role">${user.role}</div>
                    <button class="btn-delete-user" data-id="${user.user_id}">
                        Delete Profile
                    </button>
                `;
                
                // Add delete event
                card.querySelector(".btn-delete-user").addEventListener("click", async () => {
                    if (confirm(`Are you sure you want to delete profile for ${user.name}? This will remove all associated logs.`)) {
                        await deleteUserProfile(user.user_id);
                    }
                });

                grid.appendChild(card);
            });
        } else {
            emptyState.style.display = "flex";
        }
    } catch (err) {
        console.error("Error loading user directory:", err);
    }
}

// Delete Profile API Helper
async function deleteUserProfile(userId) {
    try {
        const response = await fetch(`/api/users/${userId}`, { method: "DELETE" });
        if (!response.ok) throw new Error("Failed to delete user");
        
        // Reload all stats & views
        loadDashboardData();
        loadLogsData();
        loadUsersDirectory();
    } catch (err) {
        alert("Error deleting user: " + err.message);
    }
}

// Setup buttons and fields event listeners
function setupEventListeners() {
    // Filter change listeners
    document.getElementById("filter-user-id").addEventListener("input", loadLogsData);
    document.getElementById("filter-date").addEventListener("change", loadLogsData);
    
    // Clear filters
    document.getElementById("btn-clear-filters").addEventListener("click", () => {
        document.getElementById("filter-user-id").value = "";
        document.getElementById("filter-date").value = "";
        loadLogsData();
    });

    // CSV Export
    document.getElementById("btn-export-csv").addEventListener("click", exportLogsToCSV);

    // Smart Scanner buttons
    document.getElementById("btn-start-scanner").addEventListener("click", startScannerCamera);
    document.getElementById("btn-stop-scanner").addEventListener("click", stopScannerCamera);

    // Registration buttons
    document.getElementById("btn-start-reg-camera").addEventListener("click", startRegisterCamera);
    document.getElementById("btn-capture-face").addEventListener("click", handleRegisterFace);
}

// CSV Export Logic
function exportLogsToCSV() {
    const table = document.querySelector(".premium-table");
    if (!table) return;
    
    let csvContent = "data:text/csv;charset=utf-8,";
    
    // Headers
    const headers = Array.from(table.querySelectorAll("th")).map(th => `"${th.textContent}"`);
    csvContent += headers.join(",") + "\n";
    
    // Rows
    const rows = Array.from(table.querySelectorAll("tbody tr"));
    if (rows.length === 0) return alert("No logs to export!");

    rows.forEach(tr => {
        const cells = Array.from(tr.querySelectorAll("td")).map(td => `"${td.textContent.trim()}"`);
        csvContent += cells.join(",") + "\n";
    });

    // Create download element
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `attendance_logs_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// -----------------------------------------------------------------
// SMART SCANNER LOGIC (FACE DETECTION & ATTENDANCE LOGGING)
// -----------------------------------------------------------------

async function startScannerCamera() {
    if (!modelsLoaded) return alert("AI Models are still loading. Please wait.");

    const video = document.getElementById("scanner-video");
    const canvas = document.getElementById("scanner-canvas");
    const startBtn = document.getElementById("btn-start-scanner");
    const stopBtn = document.getElementById("btn-stop-scanner");
    const laserLine = document.getElementById("scan-line");
    const stateLabel = document.getElementById("scanner-state-label");

    try {
        scannerStream = await navigator.mediaDevices.getUserMedia({
            video: { width: 640, height: 480, facingMode: "user" }
        });
        
        video.srcObject = scannerStream;
        scannerActive = true;
        
        startBtn.disabled = true;
        stopBtn.disabled = false;
        laserLine.style.display = "block";
        stateLabel.innerHTML = '<span class="pulse-indicator active"></span> Scanner Running...';

        // Wait for video metadata to load
        video.onloadedmetadata = () => {
            // Align canvas size
            const displaySize = { width: video.width, height: video.height };
            faceapi.matchDimensions(canvas, displaySize);
            
            // Loop face detection
            scannerInterval = setInterval(async () => {
                if (!scannerActive) return;

                const detections = await faceapi.detectAllFaces(
                    video, 
                    new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 })
                ).withFaceLandmarks().withFaceDescriptors();

                // Clear canvas
                const ctx = canvas.getContext("2d");
                ctx.clearRect(0, 0, canvas.width, canvas.height);

                if (detections.length > 0) {
                    const resizedDetections = faceapi.resizeResults(detections, displaySize);

                    resizedDetections.forEach(det => {
                        const { x, y, width, height } = det.detection.box;
                        
                        // Draw a premium custom square around face
                        ctx.strokeStyle = '#06b6d4'; // Cyan
                        ctx.lineWidth = 3;
                        ctx.shadowColor = '#06b6d4';
                        ctx.shadowBlur = 8;
                        ctx.strokeRect(x, y, width, height);
                        
                        // Reset shadow for text drawing
                        ctx.shadowBlur = 0;

                        // Retrieve the 128-float face descriptor vector
                        const descriptor = Array.from(det.descriptor);
                        
                        // Attempt to log attendance
                        processAttendanceMark(descriptor);
                    });
                }
            }, 600); // Scan interval
        };

    } catch (err) {
        console.error("Camera access failed:", err);
        alert("Could not access webcam. Make sure camera permissions are enabled.");
        stopScannerCamera();
    }
}

async function processAttendanceMark(descriptor) {
    if (isProcessingAttendance) return;
    
    // Prevent double scanning the same user inside cooldown period
    const now = Date.now();
    
    isProcessingAttendance = true;

    try {
        const response = await fetch("/api/attendance/mark", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ face_descriptor: descriptor })
        });
        
        if (!response.ok) throw new Error("API error");
        const res = await response.json();
        
        if (res.success) {
            // Check cooldown for the same user
            if (res.user_id === lastMarkedUserId && (now - lastMarkedTime) < ATTENDANCE_COOLDOWN_MS) {
                // Same user within cooldown, do not flash toast again
                isProcessingAttendance = false;
                return;
            }

            // Record last marked info
            lastMarkedUserId = res.user_id;
            lastMarkedTime = now;
            
            // Successful log! Flash success notification widget
            showToastWidget(res.name, res.user_id, res.type, res.timestamp);
            
            // Reload logs and stats
            loadDashboardData();
            loadLogsData();
        } else {
            console.log("Scan Result:", res.message);
        }
    } catch (err) {
        console.error("Failed to mark attendance:", err);
    } finally {
        // Cooldown processing a bit to prevent UI thread lock
        setTimeout(() => {
            isProcessingAttendance = false;
        }, 1500);
    }
}

function showToastWidget(name, userId, type, timeStr) {
    const toast = document.getElementById("scanner-success-toast");
    const toastName = document.getElementById("toast-user-name");
    const toastMeta = document.getElementById("toast-user-meta");
    const toastBadge = document.getElementById("toast-log-type");

    toastName.textContent = name;
    toastMeta.textContent = `${userId} | ${timeStr.split(" ")[1]}`;
    toastBadge.textContent = type;

    if (type === "Check-In") {
        toastBadge.className = "toast-badge";
        toastBadge.style.backgroundColor = "var(--emerald)";
    } else {
        toastBadge.className = "toast-badge";
        toastBadge.style.backgroundColor = "var(--primary)";
    }

    toast.classList.add("show");
    
    // Auto-hide toast after 4 seconds
    setTimeout(() => {
        toast.classList.remove("show");
    }, 4000);
}

function stopScannerCamera() {
    scannerActive = false;
    
    if (scannerInterval) {
        clearInterval(scannerInterval);
        scannerInterval = null;
    }
    
    if (scannerStream) {
        scannerStream.getTracks().forEach(track => track.stop());
        scannerStream = null;
    }

    const video = document.getElementById("scanner-video");
    if (video) video.srcObject = null;

    const canvas = document.getElementById("scanner-canvas");
    if (canvas) {
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    const startBtn = document.getElementById("btn-start-scanner");
    const stopBtn = document.getElementById("btn-stop-scanner");
    const laserLine = document.getElementById("scan-line");
    const stateLabel = document.getElementById("scanner-state-label");

    if (startBtn) startBtn.disabled = false;
    if (stopBtn) stopBtn.disabled = true;
    if (laserLine) laserLine.style.display = "none";
    if (stateLabel) {
        stateLabel.innerHTML = '<span class="pulse-indicator"></span> Camera Offline (Ready)';
    }
}

// -----------------------------------------------------------------
// FACE ENROLLMENT & REGISTRATION LOGIC
// -----------------------------------------------------------------

async function startRegisterCamera() {
    if (!modelsLoaded) return alert("AI Models are still loading. Please wait.");

    const video = document.getElementById("register-video");
    const canvas = document.getElementById("register-canvas");
    const placeholder = document.getElementById("camera-placeholder");
    const guide = document.getElementById("face-guide");
    const captureBtn = document.getElementById("btn-capture-face");
    const openBtn = document.getElementById("btn-start-reg-camera");
    const statusMsg = document.getElementById("reg-status-msg");

    try {
        registerStream = await navigator.mediaDevices.getUserMedia({
            video: { width: 400, height: 300, facingMode: "user" }
        });

        video.srcObject = registerStream;
        video.style.display = "block";
        placeholder.style.display = "none";
        guide.style.display = "block";
        openBtn.disabled = true;
        
        statusMsg.textContent = "Adjust face in circle guide. Detecting...";
        statusMsg.className = "status-msg";

        video.onloadedmetadata = () => {
            const displaySize = { width: video.width, height: video.height };
            faceapi.matchDimensions(canvas, displaySize);

            registerInterval = setInterval(async () => {
                const detections = await faceapi.detectSingleFace(
                    video, 
                    new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 })
                ).withFaceLandmarks().withFaceDescriptor();

                const ctx = canvas.getContext("2d");
                ctx.clearRect(0, 0, canvas.width, canvas.height);

                if (detections) {
                    const resizedDet = faceapi.resizeResults(detections, displaySize);
                    const { x, y, width, height } = resizedDet.detection.box;

                    // Draw guide box
                    ctx.strokeStyle = 'rgba(139, 92, 246, 0.7)'; // Purple
                    ctx.lineWidth = 2;
                    ctx.strokeRect(x, y, width, height);

                    // Save descriptor to register
                    detectedDescriptor = Array.from(resizedDet.descriptor);
                    captureBtn.disabled = false;
                    
                    statusMsg.textContent = "Face detected! Click 'Register Profile' to submit.";
                    statusMsg.className = "status-msg success";
                } else {
                    detectedDescriptor = null;
                    captureBtn.disabled = true;
                    statusMsg.textContent = "Adjust face position. No face detected.";
                    statusMsg.className = "status-msg";
                }
            }, 500);
        };

    } catch (err) {
        console.error("Registration camera error:", err);
        alert("Failed to load camera feed: " + err.message);
        stopRegisterCamera();
    }
}

function stopRegisterCamera() {
    if (registerInterval) {
        clearInterval(registerInterval);
        registerInterval = null;
    }

    if (registerStream) {
        registerStream.getTracks().forEach(track => track.stop());
        registerStream = null;
    }

    const video = document.getElementById("register-video");
    const placeholder = document.getElementById("camera-placeholder");
    const guide = document.getElementById("face-guide");
    const canvas = document.getElementById("register-canvas");
    const captureBtn = document.getElementById("btn-capture-face");
    const openBtn = document.getElementById("btn-start-reg-camera");

    if (video) {
        video.srcObject = null;
        video.style.display = "none";
    }
    if (placeholder) placeholder.style.display = "flex";
    if (guide) guide.style.display = "none";
    if (openBtn) openBtn.disabled = false;
    if (captureBtn) captureBtn.disabled = true;

    if (canvas) {
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    
    detectedDescriptor = null;
}

async function handleRegisterFace() {
    const form = document.getElementById("register-user-form");
    const userIdInput = document.getElementById("reg-user-id");
    const nameInput = document.getElementById("reg-name");
    const deptSelect = document.getElementById("reg-dept");
    const roleSelect = document.getElementById("reg-role");
    const statusMsg = document.getElementById("reg-status-msg");

    // Validate form inputs
    if (!form.checkValidity()) {
        statusMsg.textContent = "Please fill in all details first.";
        statusMsg.className = "status-msg error";
        return;
    }

    if (!detectedDescriptor) {
        statusMsg.textContent = "Please place your face inside the camera guide first.";
        statusMsg.className = "status-msg error";
        return;
    }

    // Capture registration payload
    const payload = {
        user_id: userIdInput.value.trim(),
        name: nameInput.value.trim(),
        department: deptSelect.value,
        role: roleSelect.value,
        face_descriptor: detectedDescriptor
    };

    statusMsg.textContent = "Submitting biometric record to database...";
    statusMsg.className = "status-msg";

    try {
        const response = await fetch("/api/users", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const data = await response.json();
            throw new Error(data.detail || "Database error");
        }

        // Successfully created!
        statusMsg.textContent = "Biometric record created successfully!";
        statusMsg.className = "status-msg success";

        // Reset details
        form.reset();
        
        // Stop registration camera
        stopRegisterCamera();

        // Reload lists & dashboard
        loadDashboardData();
        loadLogsData();
        loadUsersDirectory();

    } catch (err) {
        console.error("Failed to register face:", err);
        statusMsg.textContent = `Registration failed: ${err.message}`;
        statusMsg.className = "status-msg error";
    }
}
