/**
 * Pomodoro plugin for Thymer.
 *
 * - Sidebar widget with a countdown ring, an editable session length, a task input,
 *   and Start/Pause/Stop/Skip controls.
 * - Status bar item showing the current phase and remaining time (click to start/pause).
 * - Command palette actions: "Pomodoro: Start / Pause", "Pomodoro: Stop & Log", "Pomodoro: Skip to Next Phase".
 * - Every Work phase that ends -- naturally, via Skip, or via Stop -- is logged as a record
 *   with the ACTUAL time worked (not necessarily the full configured length), so stopping
 *   early still gives you credit for the time you put in.
 *
 * Default timings live in plugin.json's "custom" block, but each phase's length can also be
 * changed on the fly from the widget -- doing so updates the saved default too.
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
                label: 'Pomodoro: Stop & Log',
                icon: 'refresh',
                onSelected: () => this.stopTimer(),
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
        // Temporary pause only -- does NOT log. Progress is kept so resuming continues
        // counting elapsed time correctly. Use "Stop" to end the session early and log it.
        this.timer.running = false;
        this.updateDisplay();
    }

    /**
     * Ends the current phase early and, if any time was worked on a Work phase,
     * logs a session record for the actual elapsed time (not the full configured length).
     * Then resets the phase back to its full configured length, ready to start again.
     */
    stopTimer() {
        const phase = this.timer.phase;
        const elapsedMinutes = this.getElapsedMinutes();
        const startedAt = this.timer.phaseStartedAt;

        if (phase === 'work' && elapsedMinutes > 0) {
            this.timer.completedWorkSessions += 1;
            this.logSession(phase, elapsedMinutes, startedAt); // async; shows its own toast on completion
        }

        this.timer.running = false;
        this.timer.remainingSeconds = this.getPhaseDuration(phase) * 60;
        this.timer.phaseStartedAt = null;

        this.updateDisplay();
    }

    completePhase(manualSkip) {
        const finishedPhase = this.timer.phase;
        const wasRunning = this.timer.running;
        const elapsedMinutes = this.getElapsedMinutes();
        const startedAt = this.timer.phaseStartedAt;
        this.timer.running = false;

        if (finishedPhase === 'work' && elapsedMinutes > 0) {
            this.logSession(finishedPhase, elapsedMinutes, startedAt);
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

    /** Minutes elapsed in the current phase since it was started (0 if never started). */
    getElapsedMinutes() {
        if (!this.timer.phaseStartedAt) return 0;
        const totalSeconds = this.getPhaseDuration(this.timer.phase) * 60;
        const elapsedSeconds = totalSeconds - this.timer.remainingSeconds;
        return elapsedSeconds / 60;
    }

    /**
     * Change the length (in minutes) of the CURRENT phase, and remember it as the new
     * default for that phase going forward (persisted into the collection's configuration).
     */
    setPhaseDuration(minutes) {
        const clamped = Math.max(1, Math.min(180, Math.round(minutes)));
        const phase = this.timer.phase;

        if (phase === 'work') this.settings.workMinutes = clamped;
        else if (phase === 'short_break') this.settings.shortBreakMinutes = clamped;
        else this.settings.longBreakMinutes = clamped;

        // If the phase hasn't been started yet, update the countdown immediately.
        if (!this.timer.phaseStartedAt) {
            this.timer.remainingSeconds = clamped * 60;
        }

        // Persist as the new default for this phase.
        const config = this.getConfiguration();
        config.custom = config.custom || {};
        if (phase === 'work') config.custom.work_minutes = clamped;
        else if (phase === 'short_break') config.custom.short_break_minutes = clamped;
        else config.custom.long_break_minutes = clamped;
        this.collection.saveConfiguration(config);

        this.updateDisplay();
    }

    // ---------- Logging completed / stopped sessions ----------

    /**
     * Poll for a just-created record to become queryable. createRecord() returns its guid
     * synchronously, but the record itself can take a moment to actually commit -- writing
     * properties before it exists silently no-ops, which is why sessions were being created
     * (title only) but never picking up Type/Duration/Started At/Task.
     */
    async waitForRecord(guid, attempts = 20, delayMs = 50) {
        for (let i = 0; i < attempts; i++) {
            const record = this.data.getRecord(guid);
            if (record) return record;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        return null;
    }

    async logSession(phaseType, elapsedMinutes, startedAt) {
        if (phaseType !== 'work') return; // only Work sessions are logged
        if (!elapsedMinutes || elapsedMinutes <= 0) return;

        const title = this.currentTask ? `Focus: ${this.currentTask}` : 'Pomodoro Session';
        const guid = this.collection.createRecord(title);
        if (!guid) {
            this.ui.addToaster({
                title: 'Pomodoro',
                message: 'Could not create the session record.',
                dismissible: true,
                autoDestroyTime: 6000,
            });
            return;
        }

        const record = await this.waitForRecord(guid);
        if (!record) {
            console.error(`Pomodoro: timed out waiting for record ${guid} to become available`);
            this.ui.addToaster({
                title: 'Pomodoro',
                message: 'Session was created but details could not be saved. Open the record to fill them in manually.',
                dismissible: true,
                autoDestroyTime: 8000,
            });
            return;
        }

        const typeProp = record.prop('Type');
        const durationProp = record.prop('Duration');
        const startedProp = record.prop('Started At');
        const taskProp = record.prop('Task');

        if (typeProp) typeProp.setChoice('Work');
        else console.warn('Pomodoro: "Type" property not found on session record');

        if (durationProp) durationProp.set(Math.round(elapsedMinutes * 10) / 10);
        else console.warn('Pomodoro: "Duration" property not found on session record');

        if (startedProp) startedProp.set(new DateTime(startedAt || new Date()).value());
        else console.warn('Pomodoro: "Started At" property not found on session record');

        if (this.currentTask && taskProp) taskProp.set(this.currentTask);

        this.ui.addToaster({
            title: 'Session logged',
            message: `Logged ${this.formatMinutes(elapsedMinutes)} of focus time.`,
            dismissible: true,
            autoDestroyTime: 5000,
        });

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

    formatMinutes(minutes) {
        const rounded = Math.round(minutes * 10) / 10;
        return `${rounded} minute${rounded === 1 ? '' : 's'}`;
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
            <div class="pomodoro-widget">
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
                <div class="pomodoro-duration-row">
                    <label for="pomodoro-duration-input">Length</label>
                    <input id="pomodoro-duration-input" type="number" min="1" max="180" step="1" class="pomodoro-duration-input" />
                    <span>min</span>
                </div>
                <input type="text" class="pomodoro-task-input" placeholder="What are you working on?" value="${this.escapeHtml(this.currentTask)}" />
                <div class="pomodoro-controls">
                    <button class="pomodoro-toggle"></button>
                    <button class="pomodoro-stop">Stop</button>
                    <button class="pomodoro-skip">Skip</button>
                </div>
                <div class="pomodoro-sessions"></div>
            </div>
        `;

        container.querySelector('.pomodoro-toggle').addEventListener('click', () => this.toggleTimer());
        container.querySelector('.pomodoro-stop').addEventListener('click', () => this.stopTimer());
        container.querySelector('.pomodoro-skip').addEventListener('click', () => this.completePhase(true));
        container.querySelector('.pomodoro-task-input').addEventListener('input', (e) => {
            this.currentTask = e.target.value;
        });
        container.querySelector('.pomodoro-duration-input').addEventListener('change', (e) => {
            const minutes = parseInt(e.target.value, 10);
            if (!isNaN(minutes) && minutes > 0) {
                this.setPhaseDuration(minutes);
            } else {
                e.target.value = this.getPhaseDuration(this.timer.phase);
            }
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
            this.statusBarItem.setLabel(`${phaseLabel} \u00b7 ${timeStr}`);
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

        const durationInput = this.widgetContainer.querySelector('.pomodoro-duration-input');
        if (durationInput) {
            durationInput.disabled = this.timer.running;
            if (document.activeElement !== durationInput) {
                durationInput.value = this.getPhaseDuration(this.timer.phase);
            }
        }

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
            .pomodoro-widget {
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 10px;
                padding: 14px 12px;
            }
            .pomodoro-widget .pomodoro-ring-wrap {
                position: relative;
                width: 120px;
                height: 120px;
            }
            .pomodoro-widget .pomodoro-ring {
                width: 100%;
                height: 100%;
                transform: rotate(-90deg);
            }
            .pomodoro-widget .pomodoro-ring-bg {
                fill: none;
                stroke: rgba(128, 128, 128, 0.2);
                stroke-width: 8;
            }
            .pomodoro-widget .pomodoro-ring-progress {
                fill: none;
                stroke: #e05d44;
                stroke-width: 8;
                stroke-linecap: round;
                stroke-dasharray: 339.292;
                stroke-dashoffset: 339.292;
                transition: stroke-dashoffset 1s linear;
            }
            .pomodoro-widget .pomodoro-ring-center {
                position: absolute;
                inset: 0;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
            }
            .pomodoro-widget .pomodoro-phase {
                font-size: 11px;
                text-transform: uppercase;
                letter-spacing: 0.06em;
                opacity: 0.7;
            }
            .pomodoro-widget .pomodoro-time {
                font-size: 24px;
                font-weight: 600;
                font-variant-numeric: tabular-nums;
            }
            .pomodoro-widget .pomodoro-duration-row {
                display: flex;
                align-items: center;
                gap: 6px;
                font-size: 11px;
                opacity: 0.8;
            }
            .pomodoro-widget .pomodoro-duration-input {
                width: 48px;
                padding: 3px 4px;
                border-radius: 4px;
                border: 1px solid rgba(128, 128, 128, 0.3);
                background: transparent;
                color: inherit;
                font-size: 12px;
                text-align: center;
            }
            .pomodoro-widget .pomodoro-duration-input:disabled {
                opacity: 0.5;
            }
            .pomodoro-widget .pomodoro-task-input {
                width: 100%;
                box-sizing: border-box;
                padding: 6px 8px;
                border-radius: 6px;
                border: 1px solid rgba(128, 128, 128, 0.3);
                font-size: 12px;
                background: transparent;
                color: inherit;
            }
            .pomodoro-widget .pomodoro-controls {
                display: flex;
                gap: 6px;
                width: 100%;
            }
            .pomodoro-widget .pomodoro-controls button {
                flex: 1;
                padding: 6px 0;
                border-radius: 6px;
                border: none;
                cursor: pointer;
                font-size: 12px;
                font-weight: 500;
            }
            .pomodoro-widget .pomodoro-toggle {
                background: #e05d44;
                color: white;
            }
            .pomodoro-widget .pomodoro-stop,
            .pomodoro-widget .pomodoro-skip {
                background: rgba(128, 128, 128, 0.15);
                color: inherit;
            }
            .pomodoro-widget .pomodoro-sessions {
                font-size: 11px;
                opacity: 0.6;
            }
        `);
    }
}
