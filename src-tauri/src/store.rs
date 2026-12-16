//! Session state machine. Tool-agnostic: it only sees normalized events.

use crate::adapters::base_name;
use crate::model::{Activity, AgentEvent, AttentionKind, EventKind, Host, PlanChange, PlanStep, ProcessInfo, SessionView, Status, StepStatus, SubagentView, ToolKind};
use std::collections::{BTreeMap, HashMap};

/// How long an ended session stays on screen (leaving animation).
pub const ENDED_LINGER_MS: u64 = 7_000;
/// Sessions without a known process disappear after this long without events.
pub const ORPHAN_TIMEOUT_MS: u64 = 6 * 60 * 60 * 1000;
/// A new session from the same process may take the desk of one that ended this recently.
const SLOT_INHERIT_MS: u64 = 15_000;

struct Session {
    view: SessionView,
    subagents: BTreeMap<String, SubagentView>,
    process: Option<ProcessInfo>,
    prev_status: Option<Status>,
    /// A PermissionRequest hook already announced the pending permission dialog.
    pending_permission: bool,
    /// The agent's task list and the step it is on.
    plan: Vec<PlanStep>,
    active: Option<usize>,
    /// We saw this session begin, so tasks added one by one are numbered from
    /// the first. Otherwise earlier ones are missing and numbers can't be trusted.
    seen_from_start: bool,
    transcript: Option<std::path::PathBuf>,
}

#[derive(Default)]
pub struct Store {
    sessions: HashMap<String, Session>,
}

pub fn session_key(source: &str, session_id: &str) -> String {
    format!("{source}:{session_id}")
}

impl Store {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn snapshot(&self) -> Vec<SessionView> {
        let mut out: Vec<SessionView> = self
            .sessions
            .values()
            .map(|s| {
                let mut v = s.view.clone();
                let mut subs: Vec<SubagentView> = s.subagents.values().cloned().collect();
                subs.sort_by(|a, b| a.started_ms.cmp(&b.started_ms).then(a.id.cmp(&b.id)));
                v.subagents = subs;
                v
            })
            .collect();
        out.sort_by(|a, b| a.slot.cmp(&b.slot).then(a.key.cmp(&b.key)));
        out
    }

    pub fn process_of(&self, key: &str) -> Option<ProcessInfo> {
        self.sessions.get(key).and_then(|s| s.process.clone())
    }

    pub fn view(&self, key: &str) -> Option<SessionView> {
        self.sessions.get(key).map(|s| s.view.clone())
    }

    /// The person sent this character home. It walks out and stays away
    /// until its session does something new. Returns false if unknown.
    pub fn dismiss(&mut self, key: &str) -> bool {
        match self.sessions.get_mut(key) {
            Some(s) => {
                s.view.dismissed = true;
                true
            }
            None => false,
        }
    }

    /// Apply one event. Returns true when what the overlay shows may have changed.
    pub fn apply(&mut self, ev: AgentEvent, host: Host, source_name: &str) -> bool {
        let key = session_key(&ev.source, &ev.session_id);
        let exists = self.sessions.contains_key(&key);
        if !exists {
            // Never create a character just to make it leave or for noise.
            if matches!(ev.kind, EventKind::Ignored { .. } | EventKind::SessionEnded { .. }) {
                return false;
            }
            let slot = self.pick_slot(&ev);
            self.sessions.insert(key.clone(), Session::new(&key, &ev, source_name, slot));
        }
        let s = self.sessions.get_mut(&key).expect("session exists");
        let stale = exists && ev.ts_ms < s.view.last_event_ms;
        s.view.last_event_ms = s.view.last_event_ms.max(ev.ts_ms);

        // Metadata.
        if ev.agent_id.is_none() {
            if let Some(cwd) = &ev.cwd {
                s.view.name = base_name(cwd);
                s.view.cwd = Some(cwd.clone());
            }
        }
        if ev.agent_id.is_none() && ev.transcript.is_some() {
            s.transcript = ev.transcript.clone();
        }
        if let Some(t) = &ev.title {
            s.view.title = Some(t.clone());
        }
        if let Some(p) = &ev.process {
            if p.agent.is_some() || s.process.is_none() {
                s.process = Some(p.clone());
            }
        }
        if host != Host::Unknown {
            s.view.host = host;
        }
        // A late event from before the end (hooks run in parallel) must not revive it.
        if !stale && s.view.status == Status::Ended && !matches!(ev.kind, EventKind::SessionEnded { .. } | EventKind::Ignored { .. }) {
            // Same session came back (for example resumed by id).
            s.view.ended_ms = None;
            s.set_status(Status::Ready, ev.ts_ms);
        }

        if !stale && s.view.dismissed && brings_back(&ev.kind) {
            s.view.dismissed = false;
        }

        if let Some(agent_id) = ev.agent_id.clone() {
            // A late event from a helper that already finished must not bring it back.
            if !stale {
                s.apply_in_subagent(agent_id, ev.agent_type.clone(), &ev);
            }
            return true;
        }
        if stale && !matches!(ev.kind, EventKind::SessionEnded { .. } | EventKind::SubagentFinished { .. }) {
            return true;
        }
        if let Some(n) = &ev.narration {
            s.view.narration = Some(n.clone());
        }
        if let Some(change) = ev.plan.clone() {
            s.apply_plan(change);
        }
        s.apply_main(ev, exists);
        s.refresh_task();
        true
    }

    /// Sessions that look busy or waiting, with the transcript that tells
    /// whether the person interrupted them: (key, source, transcript).
    pub fn watched_transcripts(&self) -> Vec<(String, String, std::path::PathBuf)> {
        let watched = |s: &Session| matches!(s.view.status, Status::Thinking | Status::Working | Status::NeedsPermission | Status::NeedsAnswer);
        self.sessions.values().filter(|s| watched(s)).filter_map(|s| Some((s.view.key.clone(), s.view.source.clone(), s.transcript.clone()?))).collect()
    }

    /// The person interrupted this session at `ts` (from its transcript).
    /// Returns true if that is news: nothing newer happened since.
    pub fn interrupted(&mut self, key: &str, ts: u64) -> bool {
        match self.sessions.get_mut(key) {
            Some(s) if ts >= s.view.status_since_ms && !matches!(s.view.status, Status::Done | Status::Ended) => {
                s.view.last_event_ms = s.view.last_event_ms.max(ts);
                s.interrupt(ts);
                s.refresh_task();
                true
            }
            _ => false,
        }
    }

    /// Periodic housekeeping. `alive(pid, created)` says whether a process still runs.
    pub fn sweep(&mut self, now: u64, alive: &dyn Fn(u32, u64) -> bool) -> bool {
        let mut changed = false;
        self.sessions.retain(|_, s| {
            let keep = !(s.view.status == Status::Ended && now.saturating_sub(s.view.ended_ms.unwrap_or(now)) >= ENDED_LINGER_MS);
            changed |= !keep;
            keep
        });
        for s in self.sessions.values_mut() {
            if s.view.status == Status::Ended {
                continue;
            }
            let gone = match s.process.as_ref().and_then(|p| p.agent.as_ref()) {
                Some(agent) => !alive(agent.pid, agent.created),
                None => now.saturating_sub(s.view.last_event_ms) >= ORPHAN_TIMEOUT_MS,
            };
            if gone {
                s.end(now);
                changed = true;
            }
        }
        changed
    }

    fn pick_slot(&mut self, ev: &AgentEvent) -> u32 {
        // After /clear or /resume the same process starts a new session id:
        // keep the character at the same desk.
        let agent_pid = ev.process.as_ref().and_then(|p| p.agent.as_ref()).map(|a| (a.pid, a.created));
        if let Some(pid) = agent_pid {
            let heir = self
                .sessions
                .iter()
                .filter(|(_, s)| {
                    s.view.status == Status::Ended
                        && ev.ts_ms.saturating_sub(s.view.ended_ms.unwrap_or(0)) <= SLOT_INHERIT_MS
                        && s.process.as_ref().and_then(|p| p.agent.as_ref()).map(|a| (a.pid, a.created)) == Some(pid)
                })
                .map(|(k, s)| (k.clone(), s.view.slot))
                .next();
            if let Some((old_key, slot)) = heir {
                self.sessions.remove(&old_key);
                return slot;
            }
        }
        let mut slot = 0;
        while self.sessions.values().any(|s| s.view.slot == slot) {
            slot += 1;
        }
        slot
    }
}

impl Session {
    fn new(key: &str, ev: &AgentEvent, source_name: &str, slot: u32) -> Self {
        let name = ev.cwd.as_deref().map(base_name).unwrap_or_else(|| short_id(&ev.session_id));
        Session {
            view: SessionView {
                key: key.to_string(),
                source: ev.source.clone(),
                source_name: source_name.to_string(),
                session_id: ev.session_id.clone(),
                name,
                cwd: ev.cwd.clone(),
                title: None,
                slot,
                status: Status::Ready,
                status_since_ms: ev.ts_ms,
                activity: None,
                subagents: Vec::new(),
                attention_message: None,
                last_error: None,
                mishap_ms: None,
                interrupted_ms: None,
                idle: false,
                narration: None,
                task: None,
                task_index: 0,
                task_total: 0,
                dismissed: false,
                background_tasks: 0,
                open_tasks: 0,
                host: Host::Unknown,
                last_event_ms: ev.ts_ms,
                ended_ms: None,
            },
            subagents: BTreeMap::new(),
            process: None,
            prev_status: None,
            pending_permission: false,
            transcript: None,
            seen_from_start: matches!(&ev.kind, EventKind::SessionStarted { reason } if reason == "startup" || reason == "clear"),
            plan: Vec::new(),
            active: None,
        }
    }

    fn set_status(&mut self, status: Status, ts: u64) {
        if self.view.status != status {
            self.view.status = status;
            self.view.status_since_ms = ts;
        }
    }

    fn end(&mut self, ts: u64) {
        self.set_status(Status::Ended, ts);
        self.view.ended_ms = Some(ts);
        self.view.activity = None;
        self.subagents.clear();
        self.pending_permission = false;
    }

    fn apply_plan(&mut self, change: PlanChange) {
        let set = |plan: &mut Vec<PlanStep>, i: usize, st: StepStatus| {
            if let Some(step) = plan.get_mut(i) {
                step.status = st;
            }
        };
        if !self.seen_from_start && matches!(change, PlanChange::Append(_) | PlanChange::Update { .. }) {
            return; // Better no step than the wrong one.
        }
        match change {
            PlanChange::Replace(steps) => {
                self.active = steps.iter().position(|s| s.status == StepStatus::InProgress);
                self.plan = steps;
            }
            PlanChange::Advance => {
                let from = match self.active {
                    Some(i) => {
                        set(&mut self.plan, i, StepStatus::Completed);
                        i + 1
                    }
                    None => 0,
                };
                self.active = (from..self.plan.len()).find(|&i| self.plan[i].status == StepStatus::Pending);
                if let Some(i) = self.active {
                    set(&mut self.plan, i, StepStatus::InProgress);
                }
            }
            PlanChange::Mark { done, start } => {
                for i in done {
                    set(&mut self.plan, i, StepStatus::Completed);
                    if self.active == Some(i) {
                        self.active = None;
                    }
                }
                if let Some(i) = start.filter(|&i| i < self.plan.len()) {
                    set(&mut self.plan, i, StepStatus::InProgress);
                    self.active = Some(i);
                }
            }
            PlanChange::Append(step) => self.plan.push(step),
            PlanChange::Update { index, status } => {
                set(&mut self.plan, index, status);
                if status == StepStatus::InProgress && index < self.plan.len() {
                    self.active = Some(index);
                } else if self.active == Some(index) {
                    self.active = None;
                }
            }
        }
    }

    /// The step shown in the bubble: the active one, if it is still in progress.
    fn refresh_task(&mut self) {
        let current = self.active.filter(|&i| self.plan.get(i).map(|s| s.status == StepStatus::InProgress).unwrap_or(false));
        self.view.task = current.map(|i| self.plan[i].text.clone());
        self.view.task_index = current.map(|i| i as u32 + 1).unwrap_or(0);
        self.view.task_total = if current.is_some() { self.plan.len() as u32 } else { 0 };
    }

    fn interrupt(&mut self, ts: u64) {
        self.view.activity = None;
        self.clear_attention();
        self.view.interrupted_ms = Some(ts);
        self.set_status(Status::Done, ts);
    }

    fn clear_attention(&mut self) {
        self.pending_permission = false;
        self.view.attention_message = None;
    }

    fn apply_in_subagent(&mut self, id: String, agent_type: Option<String>, ev: &AgentEvent) {
        let ts = ev.ts_ms;
        if !self.subagents.contains_key(&id) && matches!(ev.kind, EventKind::ToolFinished { .. } | EventKind::Ignored { .. }) {
            return;
        }
        let sub = self.subagents.entry(id.clone()).or_insert_with(|| SubagentView { id, agent_type: agent_type.clone(), activity: None, started_ms: ts });
        if sub.agent_type.is_none() {
            sub.agent_type = agent_type;
        }
        match &ev.kind {
            EventKind::ToolStarted { tool, name, detail } => {
                sub.activity = Some(Activity { tool: *tool, name: name.clone(), detail: detail.clone(), since_ms: ts });
            }
            EventKind::ToolFinished { .. } | EventKind::PermissionDenied { .. } => {
                sub.activity = None;
                // The helper's permission was answered: the session works on.
                if self.view.status == Status::NeedsPermission {
                    self.clear_attention();
                    let back = if self.view.activity.is_some() { Status::Working } else { Status::Thinking };
                    self.set_status(back, ts);
                }
            }
            EventKind::PermissionRequested { tool_name } => {
                self.pending_permission = true;
                self.view.attention_message = tool_name.clone();
                self.set_status(Status::NeedsPermission, ts);
            }
            EventKind::NeedsAttention { kind: AttentionKind::Permission, message } if !self.pending_permission => {
                self.view.attention_message = message.clone();
                self.set_status(Status::NeedsPermission, ts);
            }
            _ => {}
        }
    }

    fn apply_main(&mut self, ev: AgentEvent, existed: bool) {
        let ts = ev.ts_ms;
        match ev.kind {
            EventKind::SessionStarted { reason } => {
                if existed && reason != "compact" {
                    self.view.activity = None;
                    self.view.last_error = None;
                    self.subagents.clear();
                    self.clear_attention();
                    self.set_status(Status::Ready, ts);
                } else if reason == "compact" && self.view.status == Status::Compacting {
                    let prev = self.prev_status.take().filter(|p| *p != Status::Compacting).unwrap_or(Status::Thinking);
                    self.set_status(prev, ts);
                }
            }
            EventKind::SessionEnded { .. } => self.end(ts),
            EventKind::PromptSubmitted => {
                self.view.activity = None;
                self.view.narration = None;
                self.view.idle = false;
                self.view.last_error = None;
                self.clear_attention();
                self.set_status(Status::Thinking, ts);
            }
            EventKind::ToolStarted { tool, name, detail } => {
                let asks = tool == ToolKind::Question || name == "ExitPlanMode";
                self.view.activity = Some(Activity { tool, name, detail, since_ms: ts });
                self.view.idle = false;
                self.set_status(if asks { Status::NeedsAnswer } else { Status::Working }, ts);
            }
            EventKind::ToolFinished { ok, error, .. } => {
                self.view.activity = None;
                self.clear_attention();
                if !ok {
                    self.view.mishap_ms = Some(ts);
                    self.view.last_error = error;
                }
                if matches!(self.view.status, Status::Working | Status::NeedsPermission | Status::NeedsAnswer | Status::Ready | Status::Done) {
                    self.set_status(Status::Thinking, ts);
                }
            }
            EventKind::PermissionRequested { tool_name } => {
                self.pending_permission = true;
                self.view.attention_message = tool_name;
                self.set_status(Status::NeedsPermission, ts);
            }
            EventKind::PermissionDenied { .. } => {
                self.clear_attention();
                self.view.mishap_ms = Some(ts);
                self.set_status(Status::Thinking, ts);
            }
            EventKind::NeedsAttention { kind, message } => match kind {
                // The permission notification may arrive late, after a PermissionRequest
                // hook already showed it; then there is nothing new to show.
                AttentionKind::Permission => {
                    if !self.pending_permission {
                        self.view.attention_message = message;
                        self.set_status(Status::NeedsPermission, ts);
                    }
                }
                AttentionKind::Question => {
                    self.view.attention_message = message;
                    self.set_status(Status::NeedsAnswer, ts);
                }
                AttentionKind::Auth => {
                    self.view.last_error = message;
                    self.set_status(Status::Failed, ts);
                }
            },
            EventKind::AttentionResolved => {
                if self.view.status == Status::NeedsAnswer {
                    self.view.attention_message = None;
                    self.set_status(Status::Thinking, ts);
                }
            }
            EventKind::Idle => {
                self.view.idle = true;
                if matches!(self.view.status, Status::Thinking | Status::Working | Status::Ready) {
                    self.view.activity = None;
                    self.set_status(Status::Done, ts);
                }
            }
            EventKind::TurnFinished { asked_question, background_tasks } => {
                // A finished turn leaves no step in progress.
                if let Some(i) = self.active.take() {
                    if let Some(step) = self.plan.get_mut(i) {
                        step.status = StepStatus::Completed;
                    }
                }
                self.view.activity = None;
                self.view.background_tasks = background_tasks;
                self.clear_attention();
                self.set_status(if asked_question { Status::NeedsAnswer } else { Status::Done }, ts);
            }
            EventKind::TurnFailed { error } => {
                self.view.activity = None;
                self.clear_attention();
                self.view.last_error = error;
                self.set_status(Status::Failed, ts);
            }
            EventKind::Interrupted => self.interrupt(ts),
            EventKind::SubagentStarted { id, agent_type } => {
                let sub = self.subagents.entry(id.clone()).or_insert_with(|| SubagentView { id, agent_type: None, activity: None, started_ms: ts });
                if agent_type.is_some() {
                    sub.agent_type = agent_type;
                }
            }
            EventKind::SubagentFinished { id } => {
                self.subagents.remove(&id);
            }
            EventKind::CompactStarted => {
                if self.view.status != Status::Compacting {
                    self.prev_status = Some(self.view.status);
                }
                self.set_status(Status::Compacting, ts);
            }
            EventKind::CompactFinished => {
                if self.view.status == Status::Compacting {
                    let prev = self.prev_status.take().filter(|p| *p != Status::Compacting).unwrap_or(Status::Thinking);
                    self.set_status(prev, ts);
                }
            }
            EventKind::TaskCreated => self.view.open_tasks += 1,
            EventKind::TaskCompleted => self.view.open_tasks = self.view.open_tasks.saturating_sub(1),
            EventKind::CwdChanged | EventKind::Ignored { .. } => {}
        }
    }
}

/// Events that mean the session is busy again, so a character that was sent
/// home comes back to its desk.
fn brings_back(kind: &EventKind) -> bool {
    matches!(
        kind,
        EventKind::PromptSubmitted
            | EventKind::ToolStarted { .. }
            | EventKind::PermissionRequested { .. }
            | EventKind::NeedsAttention { .. }
            | EventKind::SubagentStarted { .. }
            | EventKind::CompactStarted
    ) || matches!(kind, EventKind::SessionStarted { reason } if reason != "compact")
}

fn short_id(id: &str) -> String {
    id.chars().take(8).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::ProcEntry;

    const SRC: &str = "claude-code";

    fn event(session: &str, ts: u64, kind: EventKind) -> AgentEvent {
        AgentEvent {
            source: SRC.into(),
            session_id: session.into(),
            ts_ms: ts,
            transcript: None,
            cwd: Some("C:\\work\\web-app".into()),
            title: None,
            agent_id: None,
            agent_type: None,
            process: None,
            narration: None,
            plan: None,
            kind,
        }
    }

    fn with_pid(mut e: AgentEvent, pid: u32) -> AgentEvent {
        e.process = Some(ProcessInfo { agent: Some(ProcEntry { pid, name: "claude.exe".into(), created: 5 }), ancestors: vec![], env: Default::default() });
        e
    }

    fn tool(name: &str, kind: ToolKind) -> EventKind {
        EventKind::ToolStarted { tool: kind, name: name.into(), detail: None }
    }

    fn status(store: &Store, session: &str) -> Status {
        store.view(&session_key(SRC, session)).unwrap().status
    }

    fn apply(store: &mut Store, e: AgentEvent) -> bool {
        store.apply(e, Host::Terminal, "Claude Code")
    }

    #[test]
    fn full_turn_lifecycle() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::SessionStarted { reason: "startup".into() }));
        assert_eq!(status(&st, "s"), Status::Ready);
        let v = st.view("claude-code:s").unwrap();
        assert_eq!(v.name, "web-app");
        assert_eq!(v.host, Host::Terminal);

        apply(&mut st, event("s", 2, EventKind::PromptSubmitted));
        assert_eq!(status(&st, "s"), Status::Thinking);
        apply(&mut st, event("s", 3, tool("Edit", ToolKind::Edit)));
        assert_eq!(status(&st, "s"), Status::Working);
        assert_eq!(st.view("claude-code:s").unwrap().activity.unwrap().tool, ToolKind::Edit);
        apply(&mut st, event("s", 4, EventKind::ToolFinished { name: "Edit".into(), ok: true, error: None }));
        assert_eq!(status(&st, "s"), Status::Thinking);
        apply(&mut st, event("s", 5, EventKind::TurnFinished { asked_question: false, background_tasks: 0 }));
        assert_eq!(status(&st, "s"), Status::Done);
        apply(&mut st, event("s", 6, EventKind::Idle));
        assert!(st.view("claude-code:s").unwrap().idle);
        apply(&mut st, event("s", 7, EventKind::SessionEnded { reason: "prompt_input_exit".into() }));
        assert_eq!(status(&st, "s"), Status::Ended);
    }

    #[test]
    fn first_event_can_be_anything() {
        // App started while a session was already running.
        let mut st = Store::new();
        apply(&mut st, event("s", 10, tool("Bash", ToolKind::Shell)));
        assert_eq!(status(&st, "s"), Status::Working);
    }

    #[test]
    fn noise_and_end_do_not_create_sessions() {
        let mut st = Store::new();
        assert!(!apply(&mut st, event("s", 1, EventKind::Ignored { name: "X".into() })));
        assert!(!apply(&mut st, event("s", 1, EventKind::SessionEnded { reason: "other".into() })));
        assert!(st.snapshot().is_empty());
    }

    #[test]
    fn permission_flow_and_late_notification() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::PromptSubmitted));
        apply(&mut st, event("s", 2, tool("Bash", ToolKind::Shell)));
        apply(&mut st, event("s", 3, EventKind::PermissionRequested { tool_name: Some("Bash".into()) }));
        assert_eq!(status(&st, "s"), Status::NeedsPermission);
        // Notification for the same dialog: nothing changes.
        apply(&mut st, event("s", 4, EventKind::NeedsAttention { kind: AttentionKind::Permission, message: Some("m".into()) }));
        assert_eq!(st.view("claude-code:s").unwrap().attention_message.as_deref(), Some("Bash"));
        apply(&mut st, event("s", 5, EventKind::ToolFinished { name: "Bash".into(), ok: true, error: None }));
        assert_eq!(status(&st, "s"), Status::Thinking);
    }

    #[test]
    fn permission_notification_alone_shows_permission() {
        // Hosts where only the notification fires.
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::PromptSubmitted));
        apply(&mut st, event("s", 2, EventKind::NeedsAttention { kind: AttentionKind::Permission, message: Some("Claude needs your permission".into()) }));
        assert_eq!(status(&st, "s"), Status::NeedsPermission);
    }

    #[test]
    fn questions_show_needs_answer() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, tool("AskUserQuestion", ToolKind::Question)));
        assert_eq!(status(&st, "s"), Status::NeedsAnswer);
        apply(&mut st, event("s", 2, EventKind::ToolFinished { name: "AskUserQuestion".into(), ok: true, error: None }));
        assert_eq!(status(&st, "s"), Status::Thinking);
        apply(&mut st, event("s", 3, tool("ExitPlanMode", ToolKind::Plan)));
        assert_eq!(status(&st, "s"), Status::NeedsAnswer);
        apply(&mut st, event("s", 4, EventKind::TurnFinished { asked_question: true, background_tasks: 0 }));
        assert_eq!(status(&st, "s"), Status::NeedsAnswer);
        apply(&mut st, event("s", 5, EventKind::PromptSubmitted));
        assert_eq!(status(&st, "s"), Status::Thinking);
        apply(&mut st, event("s", 6, EventKind::NeedsAttention { kind: AttentionKind::Question, message: None }));
        assert_eq!(status(&st, "s"), Status::NeedsAnswer);
        apply(&mut st, event("s", 7, EventKind::AttentionResolved));
        assert_eq!(status(&st, "s"), Status::Thinking);
    }

    #[test]
    fn failures_interrupts_and_auth() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, tool("Bash", ToolKind::Shell)));
        apply(&mut st, event("s", 2, EventKind::ToolFinished { name: "Bash".into(), ok: false, error: Some("exit 1".into()) }));
        let v = st.view("claude-code:s").unwrap();
        assert_eq!(v.mishap_ms, Some(2));
        assert_eq!(v.last_error.as_deref(), Some("exit 1"));
        assert_eq!(v.status, Status::Thinking);
        apply(&mut st, event("s", 3, EventKind::Interrupted));
        assert_eq!(status(&st, "s"), Status::Done);
        assert_eq!(st.view("claude-code:s").unwrap().interrupted_ms, Some(3));
        apply(&mut st, event("s", 4, EventKind::TurnFailed { error: Some("rate limit".into()) }));
        assert_eq!(status(&st, "s"), Status::Failed);
        apply(&mut st, event("s", 5, EventKind::PromptSubmitted));
        assert_eq!(st.view("claude-code:s").unwrap().last_error, None);
        apply(&mut st, event("s", 6, EventKind::NeedsAttention { kind: AttentionKind::Auth, message: Some("login".into()) }));
        assert_eq!(status(&st, "s"), Status::Failed);
    }

    #[test]
    fn subagents_come_and_go() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::PromptSubmitted));
        apply(&mut st, event("s", 2, EventKind::SubagentStarted { id: "a1".into(), agent_type: Some("Explore".into()) }));
        apply(&mut st, event("s", 3, EventKind::SubagentStarted { id: "a2".into(), agent_type: Some("Plan".into()) }));
        let mut inner = event("s", 4, tool("Grep", ToolKind::Search));
        inner.agent_id = Some("a1".into());
        inner.cwd = Some("C:\\elsewhere".into());
        apply(&mut st, inner);
        let v = st.view("claude-code:s").unwrap();
        assert_eq!(v.name, "web-app", "subagent cwd must not rename the session");
        assert_eq!(v.status, Status::Thinking, "subagent tools do not change the boss");
        let snap = st.snapshot();
        assert_eq!(snap[0].subagents.len(), 2);
        assert_eq!(snap[0].subagents[0].id, "a1");
        assert_eq!(snap[0].subagents[0].activity.as_ref().unwrap().tool, ToolKind::Search);
        apply(&mut st, event("s", 5, EventKind::SubagentFinished { id: "a1".into() }));
        assert_eq!(st.snapshot()[0].subagents.len(), 1);
    }

    #[test]
    fn subagent_permission_bubbles_up() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::PromptSubmitted));
        let mut inner = event("s", 2, EventKind::PermissionRequested { tool_name: Some("Bash".into()) });
        inner.agent_id = Some("a1".into());
        apply(&mut st, inner);
        assert_eq!(status(&st, "s"), Status::NeedsPermission);
        assert_eq!(st.snapshot()[0].subagents.len(), 1);
    }

    #[test]
    fn compaction_restores_previous_status() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, tool("Read", ToolKind::Read)));
        apply(&mut st, event("s", 2, EventKind::CompactStarted));
        assert_eq!(status(&st, "s"), Status::Compacting);
        apply(&mut st, event("s", 3, EventKind::SessionStarted { reason: "compact".into() }));
        assert_eq!(status(&st, "s"), Status::Working);
        apply(&mut st, event("s", 4, EventKind::CompactStarted));
        apply(&mut st, event("s", 5, EventKind::CompactFinished));
        assert_eq!(status(&st, "s"), Status::Working);
    }

    #[test]
    fn stale_events_do_not_override_newer_state() {
        let mut st = Store::new();
        apply(&mut st, event("s", 10, EventKind::TurnFinished { asked_question: false, background_tasks: 0 }));
        apply(&mut st, event("s", 9, tool("Edit", ToolKind::Edit)));
        assert_eq!(status(&st, "s"), Status::Done);
    }

    #[test]
    fn slots_are_stable_and_reused() {
        let mut st = Store::new();
        apply(&mut st, event("a", 1, EventKind::PromptSubmitted));
        apply(&mut st, event("b", 2, EventKind::PromptSubmitted));
        apply(&mut st, event("c", 3, EventKind::PromptSubmitted));
        let slots: Vec<u32> = st.snapshot().iter().map(|s| s.slot).collect();
        assert_eq!(slots, vec![0, 1, 2]);
        apply(&mut st, event("b", 4, EventKind::SessionEnded { reason: "other".into() }));
        st.sweep(4 + ENDED_LINGER_MS, &|_, _| true);
        apply(&mut st, event("d", 20_000, EventKind::PromptSubmitted));
        assert_eq!(st.view("claude-code:d").unwrap().slot, 1);
    }

    #[test]
    fn clear_keeps_the_same_desk() {
        let mut st = Store::new();
        apply(&mut st, with_pid(event("old", 1, EventKind::PromptSubmitted), 77));
        apply(&mut st, event("other", 2, EventKind::PromptSubmitted));
        apply(&mut st, with_pid(event("old", 3, EventKind::SessionEnded { reason: "clear".into() }), 77));
        apply(&mut st, with_pid(event("new", 4, EventKind::SessionStarted { reason: "clear".into() }), 77));
        assert_eq!(st.view("claude-code:new").unwrap().slot, 0);
        assert!(st.view("claude-code:old").is_none());
    }

    #[test]
    fn sweep_ends_dead_processes_and_removes_after_linger() {
        let mut st = Store::new();
        apply(&mut st, with_pid(event("s", 1, EventKind::PromptSubmitted), 42));
        assert!(!st.sweep(100, &|_, _| true));
        assert!(st.sweep(200, &|pid, created| !(pid == 42 && created == 5)));
        assert_eq!(status(&st, "s"), Status::Ended);
        assert!(!st.sweep(200 + ENDED_LINGER_MS - 1, &|_, _| true));
        assert!(st.sweep(200 + ENDED_LINGER_MS, &|_, _| true));
        assert!(st.snapshot().is_empty());
    }

    #[test]
    fn sweep_drops_orphans_without_process_info() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::PromptSubmitted));
        assert!(!st.sweep(ORPHAN_TIMEOUT_MS, &|_, _| false));
        assert!(st.sweep(1 + ORPHAN_TIMEOUT_MS, &|_, _| false));
        assert_eq!(status(&st, "s"), Status::Ended);
    }

    #[test]
    fn resumed_session_revives() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::SessionEnded { reason: "x".into() }));
        apply(&mut st, event("s", 2, EventKind::PromptSubmitted));
        apply(&mut st, event("s", 3, EventKind::SessionEnded { reason: "other".into() }));
        assert_eq!(status(&st, "s"), Status::Ended);
        apply(&mut st, event("s", 4, EventKind::SessionStarted { reason: "resume".into() }));
        assert_eq!(status(&st, "s"), Status::Ready);
        assert_eq!(st.view("claude-code:s").unwrap().ended_ms, None);
    }

    #[test]
    fn narration_follows_the_turn() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::PromptSubmitted));
        let mut e = event("s", 2, tool("Bash", ToolKind::Shell));
        e.narration = Some("Running the tests.".into());
        apply(&mut st, e);
        apply(&mut st, event("s", 3, tool("Read", ToolKind::Read)));
        assert_eq!(st.view("claude-code:s").unwrap().narration.as_deref(), Some("Running the tests."));
        apply(&mut st, event("s", 4, EventKind::PromptSubmitted));
        assert_eq!(st.view("claude-code:s").unwrap().narration, None);
    }

    fn with_plan(mut e: AgentEvent, change: PlanChange) -> AgentEvent {
        e.plan = Some(change);
        e
    }

    fn step(text: &str, status: StepStatus) -> PlanStep {
        PlanStep { text: text.into(), status }
    }

    fn task(st: &Store) -> (Option<String>, u32, u32) {
        let v = st.view("claude-code:s").unwrap();
        (v.task, v.task_index, v.task_total)
    }

    #[test]
    fn the_current_step_of_the_task_list_is_shown() {
        let mut st = Store::new();
        let plan = vec![step("Answer", StepStatus::Completed), step("Fix the form", StepStatus::InProgress), step("Test", StepStatus::Pending), step("Report", StepStatus::Pending)];
        apply(&mut st, with_plan(event("s", 1, tool("update_plan", ToolKind::Mcp)), PlanChange::Replace(plan)));
        assert_eq!(task(&st), (Some("Fix the form".into()), 2, 4));
        apply(&mut st, with_plan(event("s", 2, tool("update_plan", ToolKind::Mcp)), PlanChange::Advance));
        assert_eq!(task(&st), (Some("Test".into()), 3, 4));
        apply(&mut st, with_plan(event("s", 3, tool("update_plan", ToolKind::Mcp)), PlanChange::Mark { done: vec![2], start: Some(3) }));
        assert_eq!(task(&st), (Some("Report".into()), 4, 4));
        apply(&mut st, event("s", 4, EventKind::TurnFinished { asked_question: false, background_tasks: 0 }));
        assert_eq!(task(&st), (None, 0, 0), "the turn ended: nothing in progress");
        apply(&mut st, with_plan(event("s", 5, tool("update_plan", ToolKind::Mcp)), PlanChange::Advance));
        assert_eq!(task(&st), (None, 0, 0), "nothing left to start");
    }

    #[test]
    fn task_numbers_are_not_trusted_when_the_app_opened_mid_session() {
        let mut st = Store::new();
        apply(&mut st, with_plan(event("s", 1, tool("TaskCreate", ToolKind::Todo)), PlanChange::Append(step("Fourth task", StepStatus::Pending))));
        apply(&mut st, with_plan(event("s", 2, tool("TaskUpdate", ToolKind::Todo)), PlanChange::Update { index: 0, status: StepStatus::InProgress }));
        assert_eq!(task(&st), (None, 0, 0));
        // Whole lists are always right.
        apply(&mut st, with_plan(event("s", 3, tool("TodoWrite", ToolKind::Todo)), PlanChange::Replace(vec![step("Ship", StepStatus::InProgress)])));
        assert_eq!(task(&st), (Some("Ship".into()), 1, 1));
    }

    #[test]
    fn cli_task_tools_build_the_list_step_by_step() {
        let mut st = Store::new();
        apply(&mut st, event("s", 0, EventKind::SessionStarted { reason: "startup".into() }));
        apply(&mut st, with_plan(event("s", 1, tool("TaskCreate", ToolKind::Todo)), PlanChange::Append(step("Write docs", StepStatus::Pending))));
        apply(&mut st, with_plan(event("s", 2, tool("TaskCreate", ToolKind::Todo)), PlanChange::Append(step("Ship", StepStatus::Pending))));
        assert_eq!(task(&st), (None, 0, 0));
        apply(&mut st, with_plan(event("s", 3, tool("TaskUpdate", ToolKind::Todo)), PlanChange::Update { index: 1, status: StepStatus::InProgress }));
        assert_eq!(task(&st), (Some("Ship".into()), 2, 2));
        apply(&mut st, with_plan(event("s", 4, tool("TaskUpdate", ToolKind::Todo)), PlanChange::Update { index: 1, status: StepStatus::Completed }));
        assert_eq!(task(&st), (None, 0, 0));
        apply(&mut st, with_plan(event("s", 5, tool("TaskUpdate", ToolKind::Todo)), PlanChange::Update { index: 9, status: StepStatus::InProgress }));
        assert_eq!(task(&st), (None, 0, 0), "unknown steps are ignored");
    }

    #[test]
    fn dismissed_characters_come_back_on_new_work() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::TurnFinished { asked_question: false, background_tasks: 0 }));
        assert!(st.dismiss("claude-code:s"));
        assert!(!st.dismiss("claude-code:nope"));
        apply(&mut st, event("s", 2, EventKind::Idle));
        assert!(st.view("claude-code:s").unwrap().dismissed, "idle does not bring it back");
        apply(&mut st, event("s", 3, EventKind::PromptSubmitted));
        assert!(!st.view("claude-code:s").unwrap().dismissed);
    }

    #[test]
    fn tasks_counter_never_underflows() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::TaskCompleted));
        apply(&mut st, event("s", 2, EventKind::TaskCreated));
        apply(&mut st, event("s", 3, EventKind::TaskCreated));
        apply(&mut st, event("s", 4, EventKind::TaskCompleted));
        assert_eq!(st.view("claude-code:s").unwrap().open_tasks, 1);
    }

    fn in_helper(mut e: AgentEvent) -> AgentEvent {
        e.agent_id = Some("a1".into());
        e
    }

    fn done_tool() -> EventKind {
        EventKind::ToolFinished { name: "Bash".into(), ok: true, error: None }
    }

    #[test]
    fn a_helpers_answered_permission_does_not_stick() {
        let mut st = Store::new();
        apply(&mut st, event("s", 1, EventKind::PromptSubmitted));
        apply(&mut st, event("s", 2, tool("Agent", ToolKind::Agent)));
        apply(&mut st, event("s", 3, EventKind::SubagentStarted { id: "a1".into(), agent_type: None }));
        apply(&mut st, in_helper(event("s", 4, tool("Bash", ToolKind::Shell))));
        apply(&mut st, in_helper(event("s", 5, EventKind::PermissionRequested { tool_name: Some("Bash".into()) })));
        assert_eq!(status(&st, "s"), Status::NeedsPermission);
        apply(&mut st, in_helper(event("s", 6, done_tool())));
        assert_eq!(status(&st, "s"), Status::Working);
        assert!(st.view("claude-code:s").unwrap().attention_message.is_none());
    }

    #[test]
    fn an_interruption_without_a_hook_ends_the_turn() {
        let mut st = Store::new();
        let key = "claude-code:s";
        let mut e = event("s", 10, EventKind::PromptSubmitted);
        e.transcript = Some("C:\\t.jsonl".into());
        apply(&mut st, e);
        apply(&mut st, event("s", 20, EventKind::PermissionRequested { tool_name: Some("Bash".into()) }));
        assert_eq!(st.watched_transcripts().len(), 1);
        assert!(!st.interrupted(key, 15), "an older interruption is not this one");
        assert_eq!(status(&st, "s"), Status::NeedsPermission);
        assert!(st.interrupted(key, 30));
        assert_eq!(status(&st, "s"), Status::Done);
        assert!(st.view(key).unwrap().attention_message.is_none());
        assert!(st.watched_transcripts().is_empty());
        apply(&mut st, event("s", 40, EventKind::PromptSubmitted));
        assert!(!st.interrupted(key, 30), "the new turn goes on");
        assert_eq!(status(&st, "s"), Status::Thinking);
    }

    #[test]
    fn late_events_do_not_revive_an_ended_session_or_a_finished_helper() {
        let mut st = Store::new();
        apply(&mut st, event("s", 5, EventKind::PromptSubmitted));
        apply(&mut st, event("s", 6, EventKind::SubagentStarted { id: "a1".into(), agent_type: None }));
        apply(&mut st, event("s", 8, EventKind::SubagentFinished { id: "a1".into() }));
        apply(&mut st, in_helper(event("s", 7, done_tool())));
        assert!(st.view("claude-code:s").unwrap().subagents.is_empty());
        apply(&mut st, event("s", 10, EventKind::SessionEnded { reason: "clear".into() }));
        apply(&mut st, event("s", 9, done_tool()));
        assert_eq!(status(&st, "s"), Status::Ended);
        // A newer event does bring it back (resumed by id).
        apply(&mut st, event("s", 11, EventKind::PromptSubmitted));
        assert_ne!(status(&st, "s"), Status::Ended);
    }
}
