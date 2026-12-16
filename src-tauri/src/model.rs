//! Tool-agnostic event model.
//!
//! Every integration (Claude Code today, Codex or others later) translates its
//! own raw events into [`AgentEvent`]. The session store and the overlay only
//! ever see these normalized types, so adding a new tool never touches them.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// One process in the chain of parents of the hook helper.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcEntry {
    pub pid: u32,
    pub name: String,
    /// Process creation time (Windows FILETIME), 0 when unknown.
    #[serde(default)]
    pub created: u64,
}

/// What we know about the process that runs a session.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessInfo {
    /// The agent process itself (for example `claude.exe`), when identified.
    pub agent: Option<ProcEntry>,
    /// Parent chain of the hook helper, nearest first.
    pub ancestors: Vec<ProcEntry>,
    /// Whitelisted environment hints (entrypoint, terminal program...).
    pub env: BTreeMap<String, String>,
}

/// Broad family of a tool call, used to pick the animation and bubble.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ToolKind {
    Edit,
    Read,
    Search,
    Shell,
    Web,
    Agent,
    Plan,
    Todo,
    Question,
    Mcp,
    Skill,
    Other,
}

/// Why a session needs the person in front of the computer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AttentionKind {
    Permission,
    Question,
    Auth,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EventKind {
    SessionStarted { reason: String },
    SessionEnded { reason: String },
    PromptSubmitted,
    ToolStarted { tool: ToolKind, name: String, detail: Option<String> },
    ToolFinished { name: String, ok: bool, error: Option<String> },
    PermissionRequested { tool_name: Option<String> },
    PermissionDenied { tool_name: Option<String> },
    NeedsAttention { kind: AttentionKind, message: Option<String> },
    AttentionResolved,
    /// The agent has been waiting for a new prompt for a while.
    Idle,
    TurnFinished { asked_question: bool, background_tasks: u32 },
    TurnFailed { error: Option<String> },
    Interrupted,
    SubagentStarted { id: String, agent_type: Option<String> },
    SubagentFinished { id: String },
    CompactStarted,
    CompactFinished,
    TaskCreated,
    TaskCompleted,
    CwdChanged,
    /// Known event that does not change what the overlay shows.
    Ignored { name: String },
}

/// State of one step of a session's task list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StepStatus {
    Pending,
    InProgress,
    Completed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanStep {
    pub text: String,
    pub status: StepStatus,
}

/// A change to the session's task list ("what I'm doing, step by step").
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlanChange {
    /// The whole list, as the agent wrote it.
    Replace(Vec<PlanStep>),
    /// The current step is done; the next one starts.
    Advance,
    /// Steps (0-based) marked done, and the one that starts now.
    Mark { done: Vec<usize>, start: Option<usize> },
    /// One more step at the end.
    Append(PlanStep),
    /// Step `index` (0-based) changed state.
    Update { index: usize, status: StepStatus },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentEvent {
    /// Integration id, for example `claude-code`.
    pub source: String,
    pub session_id: String,
    /// When the hook fired (ms since epoch), taken by the hook helper.
    pub ts_ms: u64,
    /// Local file where the tool records the session, when it has one.
    pub transcript: Option<std::path::PathBuf>,
    pub cwd: Option<String>,
    pub title: Option<String>,
    /// Set when the event happened inside a subagent.
    pub agent_id: Option<String>,
    pub agent_type: Option<String>,
    pub process: Option<ProcessInfo>,
    /// What the agent says it is doing, in its own words (short).
    pub narration: Option<String>,
    /// The agent changed its task list.
    pub plan: Option<PlanChange>,
    pub kind: EventKind,
}

/// What a session's main character is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    /// Session open, no prompt yet.
    Ready,
    /// Working between tool calls (the model is thinking).
    Thinking,
    /// Running a tool.
    Working,
    NeedsPermission,
    NeedsAnswer,
    /// Turn finished, waiting for the next prompt.
    Done,
    Failed,
    Compacting,
    /// Session closed; the character leaves.
    Ended,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub tool: ToolKind,
    pub name: String,
    pub detail: Option<String>,
    pub since_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentView {
    pub id: String,
    pub agent_type: Option<String>,
    pub activity: Option<Activity>,
    pub started_ms: u64,
}

/// Everything the overlay needs to draw one character.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub key: String,
    pub source: String,
    pub source_name: String,
    pub session_id: String,
    pub name: String,
    pub cwd: Option<String>,
    pub title: Option<String>,
    pub slot: u32,
    pub status: Status,
    pub status_since_ms: u64,
    pub activity: Option<Activity>,
    pub subagents: Vec<SubagentView>,
    pub attention_message: Option<String>,
    pub last_error: Option<String>,
    /// Last time a tool failed (for a short "oops" animation).
    pub mishap_ms: Option<u64>,
    pub interrupted_ms: Option<u64>,
    /// Waiting for a prompt for a long time (sleeping deeper).
    pub idle: bool,
    /// Latest thing the agent said it is doing, for the speech bubble.
    pub narration: Option<String>,
    /// The step of its task list it is on right now.
    pub task: Option<String>,
    /// Position of that step (1-based) and length of the list; 0 when there is none.
    pub task_index: u32,
    pub task_total: u32,
    /// Sent home from the office by the person; comes back on new activity.
    pub dismissed: bool,
    pub background_tasks: u32,
    pub open_tasks: u32,
    pub host: Host,
    pub last_event_ms: u64,
    pub ended_ms: Option<u64>,
}

/// Where the session runs, which decides what a click can do.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Host {
    Terminal,
    Ide,
    DesktopApp,
    Unknown,
}
