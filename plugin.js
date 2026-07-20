/**
 * Pomodoro plugin for Thymer.
 *
 * - Sidebar widget with a countdown ring, task input, and start/pause/reset/skip controls.
 * - Status bar item showing the current phase and remaining time (click to start/pause).
 * - Command palette actions: "Pomodoro: Start / Pause", "Pomodoro: Reset Timer", "Pomodoro: Skip to Next Phase".
 * - Every completed Work phase is logged as a record in this collection (Type / Duration / Started At / Task),
 *   so the collection's table & board views act as a session history.
 *
 * Timings and behavior are configurable via plugin.json's "custom" block:
 *   work_minutes, short_break_minutes, long_break_minutes, sessions_before_long_break, auto_start_next
 */
class Plugin extends CollectionPlugin {

    onLoad() {
        const config = this.getConfiguration();
        const custom = config.custom || {};

        this.settings = {
            workMinutes: custom.work_minutes ?? 25,
            shortBreakMinutes: custom.short_break_minutes ?? 5,
            longBreakMinutes: custom.long_break_minutes ?? 15,
            sessionsBeforeLongBreak: custom.sessions_before_long_break ?? 4,
            autoStartNext: custom.auto_start_next ?? true,
        };

        this.timer = {
            phase: 'work',
            remainingSeconds: this.settings.workMinutes * 60,
            running: false,
            completedWorkSessions: 0,
            phaseStartedAt: null,
        };

        this.currentTask = '';
        this.widgetContainer = null;
        this.widgetRefresh = null;

        this.injectStyles();

        this.statusBarItem = this.ui.addStatusBarItem({
            icon: 'clock',
            label: this.formatTime(this.timer.remainingSeconds),
            tooltip: 'Pomodoro Timer (click to start/pause)',
            onClick: () => this.toggleTimer(),
        });

        this.sidebarWidgetHandle = this.setSidebarWidget((container, ctx) => this.renderWidget(container, ctx));

        this.commands = [
            this.ui.addCommandPaletteCommand({
                label: 'Pomodoro: Start / Pause',
                icon: 'clock',
                onSelected: () => this.toggleTimer(),
            }),
            this.ui.addCommandPaletteCommand({
                label: 'Pomodoro: Reset Timer',
                icon: 'refresh',
                onSelected: () => this.resetTimer(),
            }),
            this.ui.addCommandPaletteCommand({
                label: 'Pomodoro: Skip to Next Phase',
                icon: 'bolt',
                onSelected: () => this.completePhase(true),
            }),
        ];

        this.intervalId = setInterval(() => this.tick(), 1000);

        this.updateDisplay();
    }

    onUnload() {
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
        if (this.statusBarItem) {
            this.statusBarItem.remove();
        }
        if (this.commands) {
            this.commands.forEach((cmd) => cmd.remove());
        }
        if (this.sidebarWidgetHandle) {
            this.sidebarWidgetHandle.remove();
        }
    }

    // ---------- Timer core ----------

    tick() {
        if (!this.timer.running) return;
        this.timer.remainingSeconds -= 1;
        if (this.timer.remainingSeconds <= 0) {
            this.completePhase(false);
        } else {
            this.updateDisplay();
        }
    }

    toggleTimer() {
        if (this.timer.running) {
            this.pauseTimer();
        } else {
            this.startTimer();
        }
    }

    startTimer() {
        if (this.timer.running) return;
        this.timer.running = true;
        if (!this.timer.phaseStartedAt) {
            this.timer.phaseStartedAt = new Date();
        }
        this.updateDisplay();
    }

    pauseTimer() {
        this.timer.running = false;
        this.updateDisplay();
    }

    resetTimer() {
        this.timer.running = false;
        this.timer.remainingSeconds = this.getPhaseDuration(this.timer.phase) * 60;
        this.timer.phaseStartedAt = null;
        this.updateDisplay();
    }

    completePhase(manualSkip) {
        const finishedPhase = this.timer.phase;
        const wasRunning = this.timer.running;
        this.timer.running = false;

        if (finishedPhase === 'work') {
            this.logSession();
            this.timer.completedWorkSessions += 1;
        }

        const nextPhase = this.getNextPhase(finishedPhase);
        this.timer.phase = nextPhase;
        this.timer.remainingSeconds = this.getPhaseDuration(nextPhase) * 60;
        this.timer.phaseStartedAt = null;

        this.notifyPhaseChange(finishedPhase, nextPhase);

        if (this.settings.autoStartNext && wasRunning) {
            this.timer.running = true;
            this.timer.phaseStartedAt = new Date();
        }

        this.updateDisplay();
    }

    getNextPhase(finishedPhase) {
        if (finishedPhase === 'work') {
            const isLongBreak = this.timer.completedWorkSessions > 0 &&
                this.timer.completedWorkSessions % this.settings.sessionsBeforeLongBreak === 0;
            return isLongBreak ? 'long_break' : 'short_break';
        }
        return 'work';
    }

    getPhaseDuration(phase) {
        if (phase === 'work') return this.settings.workMinutes;
        if (phase === 'short_break') return this.settings.shortBreakMinutes;
        return this.settings.longBreakMinutes;
    }

    getPhaseLabel(phase) {
        return { work: 'Focus', short_break: 'Short Break', long_break: 'Long Break' }[phase] || phase;
    }

    // ---------- Logging completed sessions ----------

    logSession() {
        const title = this.currentTask ? `Focus: ${this.currentTask}` : 'Pomodoro Session';
        const guid = this.collection.createRecord(title);
        if (!guid) return;

        const record = this.data.getRecord(guid);
        if (!record) return;

        record.prop('Type').setChoice('Work');
        record.prop('Duration').set(this.settings.workMinutes);

        const dt = new DateTime(this.timer.phaseStartedAt || new Date());
        record.prop('Started At').set(dt.value());

        if (this.currentTask) {
            record.prop('Task').set(this.currentTask);
        }

        if (this.widgetRefresh) this.widgetRefresh();
    }

    notifyPhaseChange(finishedPhase, nextPhase) {
        const finishedLabel = this.getPhaseLabel(finishedPhase);
        const nextLabel = this.getPhaseLabel(nextPhase);
        this.ui.addToaster({
            title: `${finishedLabel} complete!`,
            message: `Time for a ${nextLabel.toLowerCase()}.`,
            dismissible: true,
            autoDestroyTime: 8000,
        });
    }

    countTodaySessions(records) {
        if (!records) return 0;
        const today = new Date();
        const isSameDay = (d) => d
            && d.getFullYear() === today.getFullYear()
            && d.getMonth() === today.getMonth()
            && d.getDate() === today.getDate();

        return records.filter((r) => {
            const type = r.choice('Type');
            const started = r.date('Started At');
            return type === 'work' && isSameDay(started);
        }).length;
    }

    // ---------- Sidebar widget ----------

    renderWidget(container, { records, refresh }) {
        this.widgetContainer = container;
        this.widgetRefresh = refresh;

        this.timer.completedWorkSessions = this.countTodaySessions(records);

        container.innerHTML = `
            <div class="pomodoro-widget" data-plugin="Pomodoro">
                <div class="pomodoro-ring-wrap">
                    <svg viewBox="0 0 120 120" class="pomodoro-ring">
                        <circle cx="60" cy="60" r="54" class="pomodoro-ring-bg"></circle>
                        <circle cx="60" cy="60" r="54" class="pomodoro-ring-progress"></circle>
                    </svg>
                    <div class="pomodoro-ring-center">
                        <div class="pomodoro-phase"></div>
                        <div class="pomodoro-time"></div>
                    </div>
                </div>
                <input type="text" class="pomodoro-task-input" placeholder="What are you working on?" value="${this.escapeHtml(this.currentTask)}" />
                <div class="pomodoro-controls">
                    <button class="pomodoro-toggle"></button>
                    <button class="pomodoro-reset">Reset</button>
                    <button class="pomodoro-skip">Skip</button>
                </div>
                <div class="pomodoro-sessions"></div>
            </div>
        `;

        container.querySelector('.pomodoro-toggle').addEventListener('click', () => this.toggleTimer());
        container.querySelector('.pomodoro-reset').addEventListener('click', () => this.resetTimer());
        container.querySelector('.pomodoro-skip').addEventListener('click', () => this.completePhase(true));
        container.querySelector('.pomodoro-task-input').addEventListener('input', (e) => {
            this.currentTask = e.target.value;
        });

        this.updateDisplay();

        return () => {
            if (this.widgetContainer === container) {
                this.widgetContainer = null;
                this.widgetRefresh = null;
            }
        };
    }

    updateDisplay() {
        const timeStr = this.formatTime(this.timer.remainingSeconds);
        const phaseLabel = this.getPhaseLabel(this.timer.phase);

        if (this.statusBarItem) {
            this.statusBarItem.setLabel(`${phaseLabel} · ${timeStr}`);
        }

        if (!this.widgetContainer) return;

        const timeEl = this.widgetContainer.querySelector('.pomodoro-time');
        if (timeEl) timeEl.textContent = timeStr;

        const phaseEl = this.widgetContainer.querySelector('.pomodoro-phase');
        if (phaseEl) phaseEl.textContent = phaseLabel;

        const toggleBtn = this.widgetContainer.querySelector('.pomodoro-toggle');
        if (toggleBtn) toggleBtn.textContent = this.timer.running ? 'Pause' : 'Start';

        const sessionsEl = this.widgetContainer.querySelector('.pomodoro-sessions');
        if (sessionsEl) sessionsEl.textContent = `${this.timer.completedWorkSessions} focus session${this.timer.completedWorkSessions === 1 ? '' : 's'} today`;

        const ring = this.widgetContainer.querySelector('.pomodoro-ring-progress');
        if (ring) {
            const totalSeconds = this.getPhaseDuration(this.timer.phase) * 60;
            const pct = totalSeconds > 0 ? (totalSeconds - this.timer.remainingSeconds) / totalSeconds : 0;
            const circumference = 2 * Math.PI * 54;
            ring.style.strokeDashoffset = String(circumference * (1 - pct));
        }
    }

    formatTime(totalSeconds) {
        const s = Math.max(0, Math.floor(totalSeconds));
        const m = Math.floor(s / 60);
        const sec = s % 60;
        return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    }

    escapeHtml(str) {
        return this.ui.htmlEscape(str || '');
    }

    injectStyles() {
        this.ui.injectCSS(`
            [data-plugin="Pomodoro"] {
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 10px;
                padding: 14px 12px;
            }
            [data-plugin="Pomodoro"] .pomodoro-ring-wrap {
                position: relative;
                width: 120px;
                height: 120px;
            }
            [data-plugin="Pomodoro"] .pomodoro-ring {
                width: 100%;
                height: 100%;
                transform: rotate(-90deg);
            }
            [data-plugin="Pomodoro"] .pomodoro-ring-bg {
                fill: none;
                stroke: rgba(128, 128, 128, 0.2);
                stroke-width: 8;
            }
            [data-plugin="Pomodoro"] .pomodoro-ring-progress {
                fill: none;
                stroke: #e05d44;
                stroke-width: 8;
                stroke-linecap: round;
                stroke-dasharray: 339.292;
                stroke-dashoffset: 339.292;
                transition: stroke-dashoffset 1s linear;
            }
            [data-plugin="Pomodoro"] .pomodoro-ring-center {
                position: absolute;
                inset: 0;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
            }
            [data-plugin="Pomodoro"] .pomodoro-phase {
                font-size: 11px;
                text-transform: uppercase;
                letter-spacing: 0.06em;
                opacity: 0.7;
            }
            [data-plugin="Pomodoro"] .pomodoro-time {
                font-size: 24px;
                font-weight: 600;
                font-variant-numeric: tabular-nums;
            }
            [data-plugin="Pomodoro"] .pomodoro-task-input {
                width: 100%;
                box-sizing: border-box;
                padding: 6px 8px;
                border-radius: 6px;
                border: 1px solid rgba(128, 128, 128, 0.3);
                font-size: 12px;
                background: transparent;
                color: inherit;
            }
            [data-plugin="Pomodoro"] .pomodoro-controls {
                display: flex;
                gap: 6px;
                width: 100%;
            }
            [data-plugin="Pomodoro"] .pomodoro-controls button {
                flex: 1;
                padding: 6px 0;
                border-radius: 6px;
                border: none;
                cursor: pointer;
                font-size: 12px;
                font-weight: 500;
            }
            [data-plugin="Pomodoro"] .pomodoro-toggle {
                background: #e05d44;
                color: white;
            }
            [data-plugin="Pomodoro"] .pomodoro-reset,
            [data-plugin="Pomodoro"] .pomodoro-skip {
                background: rgba(128, 128, 128, 0.15);
                color: inherit;
            }
            [data-plugin="Pomodoro"] .pomodoro-sessions {
                font-size: 11px;
                opacity: 0.6;
            }
        `);
    }
}
