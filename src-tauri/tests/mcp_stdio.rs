use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

#[cfg(unix)]
use kodade_lib::memory::{run_mcp_health_with_discovery, McpDiscoveryProcess, Workspace};
use kodade_lib::memory::{
    MemoryKind, MemorySource, MemoryStore, NewCheckpoint, NewMemory, WorkingMemoryMode,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tempfile::TempDir;

struct McpProcess {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: u64,
    protocol_version: Option<String>,
}

impl McpProcess {
    fn spawn_uninitialized(db: &Path, read_only: bool, workspace: Option<&Path>) -> Self {
        let mut command = mcp_command(db, read_only, workspace);
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        let mut child = command.spawn().expect("spawn kodade-mcp");
        let stdin = child.stdin.take().expect("capture MCP stdin");
        let stdout = BufReader::new(child.stdout.take().expect("capture MCP stdout"));
        Self {
            child,
            stdin,
            stdout,
            next_id: 1,
            protocol_version: None,
        }
    }

    fn spawn(db: &Path, read_only: bool, protocol_version: &str) -> Self {
        Self::spawn_scoped(db, read_only, protocol_version, None)
    }

    fn spawn_scoped(
        db: &Path,
        read_only: bool,
        protocol_version: &str,
        workspace: Option<&Path>,
    ) -> Self {
        let mut process = Self::spawn_uninitialized(db, read_only, workspace);
        process.protocol_version = Some(protocol_version.to_owned());
        let result = if protocol_version == "2026-07-28" {
            let discovered = process.request("server/discover", json!({}));
            assert!(discovered["result"]["supportedVersions"]
                .as_array()
                .expect("supported MCP protocol versions")
                .iter()
                .any(|version| version == protocol_version));
            discovered["result"].clone()
        } else {
            let initialized = process.request(
                "initialize",
                json!({
                    "protocolVersion": protocol_version,
                    "capabilities": {},
                    "clientInfo": { "name": "kodade-integration-test", "version": "1" }
                }),
            );
            assert_eq!(
                initialized["result"]["protocolVersion"], protocol_version,
                "server should negotiate the client's supported protocol version"
            );
            process.notify("notifications/initialized", None);
            initialized["result"].clone()
        };
        let instructions = result["instructions"]
            .as_str()
            .expect("KödMCP should provide automatic workflow instructions");
        assert!(instructions.contains("call get_context"));
        assert!(instructions.contains("call checkpoint"));
        process
    }

    fn request(&mut self, method: &str, mut params: Value) -> Value {
        if self.protocol_version.as_deref() == Some("2026-07-28") {
            let params = params
                .as_object_mut()
                .expect("MCP request params should be an object");
            let meta = params.entry("_meta").or_insert_with(|| json!({}));
            let meta = meta
                .as_object_mut()
                .expect("MCP request metadata should be an object");
            meta.insert(
                "io.modelcontextprotocol/protocolVersion".into(),
                json!("2026-07-28"),
            );
            meta.insert(
                "io.modelcontextprotocol/clientCapabilities".into(),
                json!({}),
            );
            meta.insert(
                "io.modelcontextprotocol/clientInfo".into(),
                json!({ "name": "kodade-integration-test", "version": "1" }),
            );
        }
        self.request_raw(method, params)
    }

    fn request_raw(&mut self, method: &str, params: Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        self.write(json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        }));
        let mut line = String::new();
        self.stdout.read_line(&mut line).expect("read MCP response");
        assert!(
            !line.is_empty(),
            "kodade-mcp closed stdout before responding"
        );
        let response: Value = serde_json::from_str(&line).expect("valid JSON-RPC response");
        assert_eq!(response["id"], id, "response id should match request id");
        response
    }

    fn notify(&mut self, method: &str, params: Option<Value>) {
        let mut message = json!({ "jsonrpc": "2.0", "method": method });
        if let Some(params) = params {
            message["params"] = params;
        }
        self.write(message);
    }

    fn call_tool(&mut self, name: &str, arguments: Value) -> Value {
        self.request(
            "tools/call",
            json!({ "name": name, "arguments": arguments }),
        )
    }

    fn write(&mut self, message: Value) {
        writeln!(self.stdin, "{message}").expect("write MCP message");
        self.stdin.flush().expect("flush MCP message");
    }
}

fn mcp_command(db: &Path, read_only: bool, workspace: Option<&Path>) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_kodade-mcp"));
    command
        .arg("--db")
        .arg(db)
        .arg("--client")
        .arg("mcp-stdio-test");
    if let Some(workspace) = workspace {
        command.arg("--workspace").arg(workspace);
    }
    if read_only {
        command.arg("--read-only");
    }
    command
}

impl Drop for McpProcess {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn registered_store() -> (TempDir, std::path::PathBuf, std::path::PathBuf) {
    let temp = tempfile::tempdir().expect("create MCP fixture");
    let workspace = temp.path().join("workspace");
    std::fs::create_dir(&workspace).expect("create registered workspace");
    let workspace = std::fs::canonicalize(workspace).expect("canonicalize registered workspace");
    let db = temp.path().join("kodade-memory.sqlite3");
    MemoryStore::open(&db)
        .expect("open MCP fixture store")
        .register_workspace(&workspace, "MCP Fixture", None)
        .expect("register MCP fixture workspace");
    (temp, db, workspace)
}

#[cfg(unix)]
fn discovery_script(temp: &TempDir, name: &str, body: &str) -> std::path::PathBuf {
    use std::os::unix::fs::PermissionsExt;

    let script = temp.path().join(name);
    std::fs::write(&script, format!("#!/bin/sh\n{body}\n")).expect("write discovery client");
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755))
        .expect("make discovery client executable");
    script
}

#[cfg(unix)]
fn authority_health(
    temp: &TempDir,
    db: &Path,
    workspace: &Workspace,
    project_id: &str,
    read_only: bool,
) -> Value {
    let client = discovery_script(temp, "authority-agent-client", "exit 0");
    serde_json::to_value(run_mcp_health_with_discovery(
        env!("CARGO_BIN_EXE_kodade-mcp").into(),
        db.into(),
        workspace.clone(),
        project_id.into(),
        "claude".into(),
        read_only,
        McpDiscoveryProcess {
            executable: client,
            path: None,
            timeout: std::time::Duration::from_secs(2),
        },
    ))
    .expect("serialize authority health")
}

#[cfg(unix)]
#[test]
fn onboarding_health_allows_legacy_reads_without_claiming_writable_authority() {
    let temp = tempfile::tempdir().expect("create health fixture");
    let workspace_root = temp.path().join("workspace");
    std::fs::create_dir(&workspace_root).expect("create workspace");
    let workspace_root = std::fs::canonicalize(workspace_root).expect("canonicalize workspace");
    let vault = temp.path().join("projects-vault");
    std::fs::create_dir_all(vault.join(".obsidian")).expect("create Obsidian config");
    std::fs::create_dir(vault.join("10-Projects")).expect("create projects directory");
    let project = vault.join("10-Projects/health-project");
    std::fs::create_dir_all(&project).expect("create mapped project");
    std::fs::write(project.join("Project.md"), "# Health project\n").expect("write project hub");
    std::fs::write(
        project.join("STATE.md"),
        "# State\n\nReady for health verification.\n",
    )
    .expect("write state");
    let db = temp.path().join("kodade-memory.sqlite3");
    let store = MemoryStore::open(&db).expect("open health store");
    store
        .register_projects_vault(&vault)
        .expect("register projects vault");
    let registered = store
        .register_workspace(&workspace_root, "Health fixture", None)
        .expect("register workspace");
    store
        .map_workspace_to_project(&registered.id, None, "health-project", "Health project")
        .expect("map workspace");
    let workspace = store
        .workspace(&registered.id)
        .expect("load registered workspace");
    drop(store);

    let arguments = temp.path().join("discovery-arguments");
    let current_dir = temp.path().join("discovery-current-dir");
    let observed_path = temp.path().join("discovery-path");
    let client = discovery_script(
        &temp,
        "fake-agent-client",
        &format!(
            "printf '%s\\n' \"$@\" > '{}'\npwd > '{}'\nprintf '%s' \"$PATH\" > '{}'\nexit 0",
            arguments.display(),
            current_dir.display(),
            observed_path.display(),
        ),
    );
    let controlled_path = temp.path().join("controlled-path");

    for agent_client in ["claude", "codex"] {
        for read_only in [true, false] {
            let health = run_mcp_health_with_discovery(
                env!("CARGO_BIN_EXE_kodade-mcp").into(),
                db.clone(),
                workspace.clone(),
                "health-project".into(),
                agent_client.into(),
                read_only,
                McpDiscoveryProcess {
                    executable: client.clone(),
                    path: Some(controlled_path.clone().into_os_string()),
                    timeout: std::time::Duration::from_secs(2),
                },
            );
            let actual_arguments = std::fs::read_to_string(&arguments)
                .expect("read discovery arguments")
                .lines()
                .map(str::to_owned)
                .collect::<Vec<_>>();
            let mut expected_arguments = vec![
                "mcp".to_owned(),
                "get".to_owned(),
                if agent_client == "claude" {
                    "kodade-mem".to_owned()
                } else {
                    format!("kodade-mem-{}", workspace.id)
                },
            ];
            if agent_client == "codex" {
                expected_arguments.push("--json".to_owned());
            }
            assert_eq!(actual_arguments, expected_arguments);
            assert_eq!(
                std::fs::read_to_string(&current_dir)
                    .expect("read discovery current directory")
                    .trim(),
                workspace_root.to_string_lossy(),
            );
            assert_eq!(
                std::fs::read_to_string(&observed_path).expect("read discovery PATH"),
                controlled_path.to_string_lossy(),
            );
            let health = serde_json::to_value(health).expect("serialize health");
            let serialized = health.to_string();
            assert!(!serialized.contains(&workspace_root.to_string_lossy().to_string()));
            assert!(!serialized.contains(&vault.to_string_lossy().to_string()));
            assert_eq!(health["ok"], read_only, "{agent_client} authority result");
            assert_eq!(health["client"], agent_client);
            assert_eq!(
                health["access"],
                if read_only { "read-only" } else { "read-write" }
            );
            assert_eq!(health["action"], "setupProjectKnowledge");
            if read_only {
                assert_eq!(health["projectId"], "health-project");
                assert_eq!(health["stateHash"].as_str().map(str::len), Some(64));
                assert_eq!(health["stage"], "ready");
                assert!(health["message"]
                    .as_str()
                    .expect("read-only health message")
                    .contains("read-only"));
            } else {
                assert_eq!(health["stage"], "authority");
                assert_eq!(health["projectId"], "health-project");
                assert!(health["message"]
                    .as_str()
                    .expect("writable authority message")
                    .contains("Set up project knowledge"));
            }
        }
    }
}

#[cfg(unix)]
#[test]
fn onboarding_writable_health_requires_migration_then_passes_after_cutover() {
    let temp = tempfile::tempdir().expect("create migration health fixture");
    let workspace_root = temp.path().join("workspace");
    std::fs::create_dir(&workspace_root).expect("create workspace");
    let workspace_root = std::fs::canonicalize(workspace_root).expect("canonicalize workspace");
    let vault = temp.path().join("projects-vault");
    std::fs::create_dir_all(vault.join(".obsidian")).expect("create Obsidian config");
    std::fs::create_dir(vault.join("10-Projects")).expect("create projects directory");
    let db = temp.path().join("kodade-memory.sqlite3");
    let store = MemoryStore::open(&db).expect("open migration health store");
    store
        .register_projects_vault(&vault)
        .expect("register projects vault");
    let workspace = store
        .register_workspace(&workspace_root, "Migration health", None)
        .expect("register workspace");
    store
        .map_workspace_to_project(&workspace.id, None, "migration-health", "Migration health")
        .expect("map workspace");
    store
        .remember(NewMemory {
            workspace_id: workspace.id.clone(),
            kind: MemoryKind::Summary,
            title: "Legacy context".into(),
            body: "This record must migrate before writable agent access.".into(),
            source: MemorySource::Agent,
            source_client: "migration-health-test".into(),
            session_id: None,
            pinned: false,
            idempotency_key: Some("migration-health-legacy".into()),
            links: Vec::new(),
        })
        .expect("write eligible legacy memory");
    let scaffold = store
        .preview_project_scaffold(&workspace.id)
        .expect("preview project scaffold");
    store
        .apply_project_scaffold(&workspace.id, &scaffold.fingerprint)
        .expect("apply project scaffold");
    drop(store);

    let before = authority_health(&temp, &db, &workspace, "migration-health", false);
    assert_eq!(before["ok"], false);
    assert_eq!(before["stage"], "authority");
    assert_eq!(before["action"], "migrateLegacyMemory");
    assert!(before["message"]
        .as_str()
        .expect("migration-required message")
        .contains("Migrate legacy project memory"));

    let store = MemoryStore::open(&db).expect("reopen migration health store");
    let migration = store
        .preview_legacy_migration(&workspace.id)
        .expect("preview legacy migration");
    store
        .apply_legacy_migration(&workspace.id, &migration.fingerprint)
        .expect("apply legacy migration");
    drop(store);

    let after = authority_health(&temp, &db, &workspace, "migration-health", false);
    assert_eq!(after["ok"], true);
    assert_eq!(after["stage"], "ready");
    assert_eq!(after["action"], Value::Null);
    assert_eq!(after["projectId"], "migration-health");
    assert_eq!(after["stateHash"].as_str().map(str::len), Some(64));
}

#[cfg(unix)]
#[test]
fn onboarding_writable_health_passes_for_active_greenfield_authority() {
    let temp = tempfile::tempdir().expect("create greenfield health fixture");
    let workspace_root = temp.path().join("workspace");
    std::fs::create_dir(&workspace_root).expect("create workspace");
    let workspace_root = std::fs::canonicalize(workspace_root).expect("canonicalize workspace");
    let vault = temp.path().join("projects-vault");
    std::fs::create_dir_all(vault.join(".obsidian")).expect("create Obsidian config");
    std::fs::create_dir(vault.join("10-Projects")).expect("create projects directory");
    let db = temp.path().join("kodade-memory.sqlite3");
    let store = MemoryStore::open(&db).expect("open greenfield health store");
    store
        .register_projects_vault(&vault)
        .expect("register projects vault");
    let workspace = store
        .register_workspace(&workspace_root, "Greenfield health", None)
        .expect("register workspace");
    store
        .map_workspace_to_project(
            &workspace.id,
            None,
            "greenfield-health",
            "Greenfield health",
        )
        .expect("map workspace");
    let scaffold = store
        .preview_project_scaffold(&workspace.id)
        .expect("preview project scaffold");
    store
        .apply_project_scaffold(&workspace.id, &scaffold.fingerprint)
        .expect("apply project scaffold");
    drop(store);

    let health = authority_health(&temp, &db, &workspace, "greenfield-health", false);
    assert_eq!(health["ok"], true);
    assert_eq!(health["stage"], "ready");
    assert_eq!(health["action"], Value::Null);
    assert_eq!(health["projectId"], "greenfield-health");
    assert_eq!(health["stateHash"].as_str().map(str::len), Some(64));
}

#[cfg(unix)]
#[test]
fn onboarding_health_directs_blocked_pending_and_rolling_migrations_to_recovery() {
    let temp = tempfile::tempdir().expect("create recovery health fixture");
    let workspace_root = temp.path().join("workspace");
    std::fs::create_dir(&workspace_root).expect("create workspace");
    let workspace_root = std::fs::canonicalize(workspace_root).expect("canonicalize workspace");
    let vault = temp.path().join("projects-vault");
    std::fs::create_dir_all(vault.join(".obsidian")).expect("create Obsidian config");
    std::fs::create_dir(vault.join("10-Projects")).expect("create projects directory");
    let db = temp.path().join("kodade-memory.sqlite3");
    let store = MemoryStore::open(&db).expect("open recovery health store");
    store
        .register_projects_vault(&vault)
        .expect("register projects vault");
    let workspace = store
        .register_workspace(&workspace_root, "Recovery health", None)
        .expect("register workspace");
    store
        .map_workspace_to_project(&workspace.id, None, "recovery-health", "Recovery health")
        .expect("map workspace");
    store
        .activate_working_memory(&workspace.id, WorkingMemoryMode::Commit, false)
        .expect("activate legacy working memory");
    std::fs::write(
        workspace_root.join(".kodade/memory/STATE.md"),
        "# State\n\nLegacy state must be migrated.\n",
    )
    .expect("write legacy state");
    let scaffold = store
        .preview_project_scaffold(&workspace.id)
        .expect("preview project scaffold");
    store
        .apply_project_scaffold(&workspace.id, &scaffold.fingerprint)
        .expect("apply project scaffold");
    drop(store);

    let project_path = vault.join("10-Projects/recovery-health/Project.md");
    let state_path = vault.join("10-Projects/recovery-health/STATE.md");
    let scaffold_state = std::fs::read_to_string(&state_path).expect("read scaffold STATE.md");
    std::fs::write(&state_path, "# Human state\n\nThis blocks migration.\n")
        .expect("write conflicting STATE.md");
    let blocked_store = MemoryStore::open(&db).expect("open blocked health store");
    let blocked = blocked_store
        .preview_legacy_migration(&workspace.id)
        .expect("preview blocked migration");
    assert_eq!(
        blocked.status,
        kodade_lib::memory::LegacyMigrationStatus::Blocked
    );
    drop(blocked_store);
    for read_only in [true, false] {
        let health = authority_health(&temp, &db, &workspace, "recovery-health", read_only);
        assert_eq!(health["ok"], false, "blocked read_only={read_only}");
        assert_eq!(
            health["stage"], "authority",
            "blocked read_only={read_only}"
        );
        assert_eq!(
            health["action"], "recoverMigration",
            "blocked read_only={read_only}"
        );
    }
    std::fs::write(&state_path, scaffold_state).expect("restore scaffold STATE.md");

    let active = std::fs::read_to_string(&project_path).expect("read active Project.md");
    for phase in ["applying", "rollingBack"] {
        let pending = format!(
            "<!-- kodmem-migration-pending {{\"schema\":1,\"projectId\":\"recovery-health\",\"migrationId\":\"kmig_{}\",\"manifestSha256\":\"{}\",\"recoveryAnchorSha256\":\"{}\",\"phase\":\"{phase}\"}} -->",
            "1".repeat(32),
            "2".repeat(64),
            "3".repeat(64),
        );
        let mut injected = String::new();
        for line in active.lines() {
            injected.push_str(line);
            injected.push('\n');
            if line.starts_with("<!-- kodmem-project ") {
                injected.push_str(&pending);
                injected.push('\n');
            }
        }
        std::fs::write(&project_path, injected).expect("write pending Project.md");

        for read_only in [true, false] {
            let health = authority_health(&temp, &db, &workspace, "recovery-health", read_only);
            assert_eq!(health["ok"], false, "{phase} read_only={read_only}");
            assert_eq!(
                health["stage"], "authority",
                "{phase} read_only={read_only}"
            );
            assert_eq!(
                health["action"], "recoverMigration",
                "{phase} read_only={read_only}"
            );
            assert!(health["message"]
                .as_str()
                .expect("recovery-required message")
                .contains("Recover or roll back"));
        }
    }
}

#[cfg(unix)]
#[test]
fn onboarding_discovery_requires_a_zero_exit_and_enforces_its_timeout() {
    let (temp, db, workspace_root) = registered_store();
    let store = MemoryStore::open(&db).expect("open discovery fixture");
    let workspace = store
        .resolve_workspace(&workspace_root)
        .expect("resolve discovery workspace");
    drop(store);
    let binary = std::path::PathBuf::from(env!("CARGO_BIN_EXE_kodade-mcp"));

    let failing = discovery_script(&temp, "failing-client", "exit 9");
    let health = run_mcp_health_with_discovery(
        binary.clone(),
        db.clone(),
        workspace.clone(),
        "unused-project".into(),
        "claude".into(),
        false,
        McpDiscoveryProcess {
            executable: failing,
            path: None,
            timeout: std::time::Duration::from_secs(2),
        },
    );
    let health = serde_json::to_value(health).expect("serialize failed discovery");
    assert_eq!(health["ok"], false);
    assert_eq!(health["stage"], "discovery");
    assert!(health["message"]
        .as_str()
        .expect("failed discovery message")
        .contains("did not discover"));

    let hanging = discovery_script(&temp, "hanging-client", "while :; do :; done");
    let started = std::time::Instant::now();
    let health = run_mcp_health_with_discovery(
        binary,
        db,
        workspace,
        "unused-project".into(),
        "codex".into(),
        true,
        McpDiscoveryProcess {
            executable: hanging,
            path: None,
            timeout: std::time::Duration::from_millis(100),
        },
    );
    assert!(started.elapsed() < std::time::Duration::from_secs(2));
    let health = serde_json::to_value(health).expect("serialize timed out discovery");
    assert_eq!(health["ok"], false);
    assert_eq!(health["stage"], "discovery");
    assert!(health["message"]
        .as_str()
        .expect("timed out discovery message")
        .contains("timed out"));
}

fn file_hash(path: &Path) -> Vec<u8> {
    Sha256::digest(std::fs::read(path).expect("read database bytes")).to_vec()
}

fn tree_hash(root: &Path) -> Vec<u8> {
    fn visit(root: &Path, path: &Path, hasher: &mut Sha256) {
        let mut entries = std::fs::read_dir(path)
            .expect("read tree")
            .map(|entry| entry.expect("tree entry").path())
            .collect::<Vec<_>>();
        entries.sort();
        for entry in entries {
            let relative = entry.strip_prefix(root).expect("relative tree path");
            hasher.update(relative.to_string_lossy().as_bytes());
            if entry.is_dir() {
                visit(root, &entry, hasher);
            } else {
                hasher.update(std::fs::read(entry).expect("read tree file"));
            }
        }
    }
    let mut hasher = Sha256::new();
    visit(root, root, &mut hasher);
    hasher.finalize().to_vec()
}

fn tool_names(response: &Value) -> Vec<&str> {
    response["result"]["tools"]
        .as_array()
        .expect("tools/list result")
        .iter()
        .map(|tool| tool["name"].as_str().expect("tool name"))
        .collect()
}

#[test]
fn stdio_supports_final_2026_discovery_and_cache_metadata() {
    let (_temp, db, workspace) = registered_store();
    let mut process = McpProcess::spawn_uninitialized(&db, false, None);
    process.protocol_version = Some("2026-07-28".into());

    let discovery = process.request("server/discover", json!({}));
    let result = &discovery["result"];
    assert!(result["supportedVersions"]
        .as_array()
        .expect("supported MCP protocol versions")
        .iter()
        .any(|version| version == "2026-07-28"));
    assert_eq!(
        result["capabilities"],
        json!({ "prompts": {}, "tools": {} })
    );
    assert_eq!(result["resultType"], "complete");
    assert_eq!(result["ttlMs"], 0);
    assert_eq!(result["cacheScope"], "private");
    assert_eq!(
        result["_meta"]["io.modelcontextprotocol/serverInfo"]["name"],
        "kodade-mcp"
    );
    let instructions = result["instructions"]
        .as_str()
        .expect("KödMCP should provide automatic workflow instructions");
    assert!(instructions.contains("call get_context"));
    assert!(instructions.contains("call checkpoint"));

    let missing_metadata = process.request_raw("tools/list", json!({}));
    assert_eq!(missing_metadata["error"]["code"], -32602);

    for method in ["tools/list", "prompts/list"] {
        let response = process.request(method, json!({}));
        assert_eq!(response["result"]["resultType"], "complete");
        assert_eq!(response["result"]["ttlMs"], 0);
        assert_eq!(response["result"]["cacheScope"], "private");
    }

    let context = process.call_tool(
        "get_context",
        json!({ "workspaceRoot": workspace.to_string_lossy() }),
    );
    assert_eq!(context["result"]["resultType"], "complete");
    assert!(context["result"]["ttlMs"].is_null());
    assert!(context["result"]["cacheScope"].is_null());

    let prompt = process.request("prompts/get", json!({ "name": "kodade_workflow" }));
    assert_eq!(prompt["result"]["resultType"], "complete");
    assert!(prompt["result"]["ttlMs"].is_null());
    assert!(prompt["result"]["cacheScope"].is_null());
}

#[test]
fn stdio_keeps_legacy_lifecycle_and_result_shape() {
    let (_temp, db, _workspace) = registered_store();
    for protocol_version in ["2025-06-18", "2025-11-25"] {
        let mut process = McpProcess::spawn(&db, false, protocol_version);

        let tools = process.request("tools/list", json!({}));
        assert!(tools["result"]["tools"].is_array());
        assert!(tools["result"]["resultType"].is_null());
        assert!(tools["result"]["ttlMs"].is_null());
        assert!(tools["result"]["cacheScope"].is_null());

        let prompt = process.request("prompts/get", json!({ "name": "kodade_workflow" }));
        assert!(prompt["result"]["messages"].is_array());
        assert!(prompt["result"]["resultType"].is_null());
    }
}

#[test]
fn stdio_advertises_write_tools_only_when_writable() {
    let (_temp, db, _workspace) = registered_store();

    {
        let mut process = McpProcess::spawn(&db, false, "2026-07-28");
        let tools = process.request("tools/list", json!({}));
        assert_eq!(
            tool_names(&tools),
            [
                "get_context",
                "search_memories",
                "get_memory",
                "remember",
                "revise_memory",
                "forget_memory",
                "checkpoint",
            ]
        );
        let forget_schema = tools["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .find(|tool| tool["name"] == "forget_memory")
            .unwrap();
        let forget_properties = &forget_schema["inputSchema"]["properties"];
        assert!(forget_properties["expectedVersion"].is_object());
        assert!(
            forget_properties.get("reason").is_none(),
            "forget_memory must not advertise a reason it cannot store"
        );
        assert!(tool_names(&tools).iter().all(|name| {
            !name.contains("legacy_migration")
                && !name.contains("migration_preview")
                && !name.contains("migration_rollback")
        }));
    }

    let mut process = McpProcess::spawn(&db, true, "2025-11-25");
    let tools = process.request("tools/list", json!({}));
    assert_eq!(
        tool_names(&tools),
        ["get_context", "search_memories", "get_memory"]
    );
    let rejected = process.call_tool(
        "remember",
        json!({
            "workspaceRoot": "/not/used",
            "kind": "fact",
            "title": "Not stored",
            "body": "Read-only mode blocks this call."
        }),
    );
    assert_eq!(rejected["result"]["isError"], true);
    assert_eq!(rejected["result"]["structuredContent"]["type"], "read_only");
}

#[test]
fn stdio_drives_the_registered_workspace_memory_workflow() {
    let (temp, db, workspace) = registered_store();
    let unregistered = temp.path().join("unregistered");
    let root = workspace.to_string_lossy();
    let mut process = McpProcess::spawn(&db, false, "2026-07-28");

    let context = process.call_tool("get_context", json!({ "workspaceRoot": root }));
    assert_eq!(context["result"]["isError"], false);
    assert!(context["result"]["structuredContent"]["workspace"]["canonicalRoot"].is_null());
    assert!(!context.to_string().contains(root.as_ref()));
    assert!(
        context["result"]["structuredContent"]["projection"].is_null()
            || context["result"]["structuredContent"]["projection"]["truncated"] == false,
        "ordinary context must not claim that provider projection removed data"
    );

    let missing = process.call_tool(
        "get_context",
        json!({ "workspaceRoot": unregistered.to_string_lossy() }),
    );
    assert_eq!(missing["result"]["isError"], true);
    assert_eq!(
        missing["result"]["structuredContent"]["type"],
        "workspace_not_registered"
    );
    assert!(missing["result"]["structuredContent"]["message"]
        .as_str()
        .expect("workspace error message")
        .contains("workspace is not registered"));
    assert!(!missing
        .to_string()
        .contains(&unregistered.to_string_lossy().to_string()));

    let remember_args = json!({
        "workspaceRoot": root,
        "kind": "decision",
        "title": "MCP integration decision",
        "body": "Use the real stdio protocol boundary.",
        "idempotencyKey": "mcp-integration-decision"
    });
    let created = process.call_tool("remember", remember_args.clone());
    assert_eq!(created["result"]["isError"], false);
    let created_record = &created["result"]["structuredContent"];
    assert_eq!(created_record["version"], 1);
    assert_eq!(created_record["source"], "agent");
    assert_eq!(created_record["sourceClient"], "mcp-stdio-test");

    let retry = process.call_tool("remember", remember_args);
    assert_eq!(
        retry["result"]["structuredContent"]["id"], created_record["id"],
        "an idempotent retry should return the original record"
    );

    let search = process.call_tool(
        "search_memories",
        json!({
            "workspaceRoot": root,
            "query": "MCP integration decision",
            "limit": 500
        }),
    );
    assert_eq!(search["result"]["isError"], false);
    assert_eq!(search["result"]["structuredContent"]["limit"], 50);
    assert_eq!(search["result"]["structuredContent"]["total"], 1);
    assert_eq!(
        search["result"]["structuredContent"]["items"][0]["id"],
        created_record["id"]
    );

    let id = created_record["id"].as_str().expect("created memory id");
    let loaded = process.call_tool("get_memory", json!({ "workspaceRoot": root, "id": id }));
    assert_eq!(loaded["result"]["isError"], false);
    assert_eq!(loaded["result"]["structuredContent"]["id"], id);
    let revised = process.call_tool(
        "revise_memory",
        json!({
            "id": id,
            "expectedVersion": 1,
            "body": "Use raw JSON-RPC over the real stdio protocol boundary.",
            "pinned": true
        }),
    );
    assert_eq!(revised["result"]["isError"], false);
    assert_eq!(revised["result"]["structuredContent"]["version"], 2);
    assert_eq!(revised["result"]["structuredContent"]["pinned"], true);

    let stale = process.call_tool(
        "revise_memory",
        json!({
            "id": id,
            "expectedVersion": 1,
            "title": "Stale overwrite"
        }),
    );
    assert_eq!(stale["result"]["isError"], true);
    assert_eq!(
        stale["result"]["structuredContent"]["type"],
        "version_conflict"
    );
    assert_eq!(stale["result"]["structuredContent"]["currentVersion"], 2);
    assert!(stale["result"]["structuredContent"]["message"]
        .as_str()
        .expect("version conflict message")
        .contains("current version is 2"));

    let oversized_title = process.call_tool(
        "remember",
        json!({
            "workspaceRoot": root,
            "kind": "fact",
            "title": "O".repeat(201),
            "body": "This record must be rejected by the MCP layer."
        }),
    );
    assert_eq!(oversized_title["result"]["isError"], true);
    assert_eq!(
        oversized_title["result"]["structuredContent"]["type"],
        "size_limit"
    );
    assert_eq!(
        oversized_title["result"]["structuredContent"]["maxCharacters"],
        200
    );
    assert!(oversized_title["result"]["structuredContent"]["message"]
        .as_str()
        .expect("title limit message")
        .contains("200 characters"));

    let stale_forget = process.call_tool(
        "forget_memory",
        json!({
            "id": id,
            "expectedVersion": 1
        }),
    );
    assert_eq!(stale_forget["result"]["isError"], true);
    assert_eq!(
        stale_forget["result"]["structuredContent"]["type"],
        "version_conflict"
    );
    assert_eq!(
        stale_forget["result"]["structuredContent"]["expectedVersion"],
        1
    );
    assert_eq!(
        stale_forget["result"]["structuredContent"]["currentVersion"],
        2
    );

    let checkpoint = process.call_tool(
        "checkpoint",
        json!({
            "workspaceRoot": root,
            "summary": "The MCP integration workflow is covered.",
            "nextActions": ["Run the full Rust suite."],
            "sessionId": "mcp-integration-session",
            "idempotencyKey": "mcp-integration-checkpoint"
        }),
    );
    assert_eq!(checkpoint["result"]["isError"], false);
    assert_eq!(checkpoint["result"]["structuredContent"]["source"], "agent");
    assert_eq!(
        checkpoint["result"]["structuredContent"]["sourceClient"],
        "mcp-stdio-test"
    );

    let context = process.call_tool("get_context", json!({ "workspaceRoot": root }));
    assert_eq!(
        context["result"]["structuredContent"]["latestCheckpoint"]["summary"],
        "The MCP integration workflow is covered."
    );

    let secret_body = format!(
        "Never persist {}{} in project memory.",
        "AKIA", "0123456789ABCDEF"
    );
    let secret = process.call_tool(
        "remember",
        json!({
            "workspaceRoot": root,
            "kind": "fact",
            "title": "Rejected credential fixture",
            "body": secret_body
        }),
    );
    assert_eq!(secret["result"]["isError"], true);
    assert_eq!(
        secret["result"]["structuredContent"]["type"],
        "secret_detected"
    );

    let residue = process.call_tool(
        "search_memories",
        json!({
            "workspaceRoot": root,
            "query": "Rejected credential fixture"
        }),
    );
    assert_eq!(residue["result"]["structuredContent"]["total"], 0);

    let prompt = process.request(
        "prompts/get",
        json!({ "name": "kodade_workflow", "arguments": {} }),
    );
    let prompt_text = prompt["result"]["messages"][0]["content"]["text"]
        .as_str()
        .expect("workflow prompt text");
    assert!(prompt_text.contains("get_context"));
    assert!(prompt_text.contains("checkpoint"));
    assert!(prompt_text.split_whitespace().count() < 200);
}

#[test]
fn read_only_stdio_serves_fresh_mapped_project_markdown_with_provenance() {
    let temp = tempfile::tempdir().expect("create mapped MCP fixture");
    let workspace = temp.path().join("workspace");
    std::fs::create_dir(&workspace).expect("create workspace");
    let workspace = std::fs::canonicalize(workspace).expect("canonicalize workspace");
    let vault = temp.path().join("projects-vault");
    std::fs::create_dir_all(vault.join(".obsidian")).expect("create Obsidian config");
    let project = vault.join("10-Projects/mcp-project");
    std::fs::create_dir_all(&project).expect("create mapped project");
    std::fs::write(
        project.join("Project.md"),
        "# MCP project\n\nStable charter.\n",
    )
    .expect("write project hub");
    std::fs::write(
        project.join("STATE.md"),
        "# State\n\nInitial mapped state.\n",
    )
    .expect("write state");
    let db = temp.path().join("kodade-memory.sqlite3");
    let store = MemoryStore::open(&db).expect("open mapped MCP store");
    store
        .register_projects_vault(&vault)
        .expect("register vault");
    let registered = store
        .register_workspace(&workspace, "Mapped MCP", None)
        .expect("register workspace");
    store
        .map_workspace_to_project(&registered.id, None, "mcp-project", "MCP project")
        .expect("map workspace");
    drop(store);

    let root = workspace.to_string_lossy();
    let mut process = McpProcess::spawn(&db, true, "2026-07-28");
    let context = process.call_tool("get_context", json!({ "workspaceRoot": root }));
    assert_eq!(
        context["result"]["structuredContent"]["projectKnowledge"]["projectId"],
        "mcp-project"
    );
    assert!(
        context["result"]["structuredContent"]["projectKnowledge"]["origin"].is_null(),
        "standalone KödMCP must not expose the machine-local vault origin to providers"
    );
    assert_eq!(
        context["result"]["structuredContent"]["projectKnowledge"]["sync"]["status"],
        "current"
    );
    assert!(
        context["result"]["structuredContent"]["projection"].is_null(),
        "ordinary mapped context must not claim provider truncation"
    );
    assert_eq!(
        context["result"]["structuredContent"]["projectKnowledge"]["sources"][1]["relativePath"],
        "STATE.md"
    );

    std::fs::write(
        project.join("STATE.md"),
        "# State\n\nExternal mcp-refresh-nebula edit.\n",
    )
    .expect("edit mapped state externally");
    let search = process.call_tool(
        "search_memories",
        json!({ "workspaceRoot": root, "query": "mcp-refresh-nebula" }),
    );
    assert_eq!(search["result"]["structuredContent"]["total"], 1);
    assert_eq!(
        search["result"]["structuredContent"]["items"][0]["projectSource"]["relativePath"],
        "STATE.md"
    );
    assert_eq!(
        search["result"]["structuredContent"]["items"][0]["projectSource"]["sha256"]
            .as_str()
            .expect("bounded source hash")
            .len(),
        64
    );

    std::fs::remove_file(project.join("STATE.md")).expect("break mapped state externally");
    let failed = process.call_tool("get_context", json!({ "workspaceRoot": root }));
    assert_eq!(
        failed["result"]["structuredContent"]["projectKnowledge"]["sync"]["status"],
        "error"
    );
    assert_eq!(
        failed["result"]["structuredContent"]["projectKnowledge"]["sync"]["error"],
        "Refresh failed. Repair the mapped project in the local Memory pane, then retry."
    );
    assert!(
        !failed
            .to_string()
            .contains(vault.to_string_lossy().as_ref()),
        "provider-facing sync errors must not reveal the machine-local vault origin"
    );
}

#[test]
fn read_only_stdio_serves_canonical_records_from_a_distinct_fresh_database() {
    let temp = tempfile::tempdir().expect("create portable MCP fixture");
    let vault = temp.path().join("projects-vault");
    std::fs::create_dir_all(vault.join(".obsidian")).unwrap();
    std::fs::create_dir_all(vault.join("10-Projects")).unwrap();
    let writer_root = temp.path().join("writer-checkout");
    let reader_root = temp.path().join("reader-checkout");
    std::fs::create_dir(&writer_root).unwrap();
    std::fs::create_dir(&reader_root).unwrap();
    let writer_root = std::fs::canonicalize(writer_root).unwrap();
    let reader_root = std::fs::canonicalize(reader_root).unwrap();
    let writer_db = temp.path().join("writer.sqlite3");
    let writer = MemoryStore::open(&writer_db).unwrap();
    writer.register_projects_vault(&vault).unwrap();
    let writer_workspace = writer
        .register_workspace(&writer_root, "Portable writer", None)
        .unwrap();
    writer
        .map_workspace_to_project(&writer_workspace.id, None, "portable-mcp", "Portable MCP")
        .unwrap();
    let plan = writer
        .preview_project_scaffold(&writer_workspace.id)
        .unwrap();
    writer
        .apply_project_scaffold(&writer_workspace.id, &plan.fingerprint)
        .unwrap();
    let fact = writer
        .remember(NewMemory {
            workspace_id: writer_workspace.id.clone(),
            kind: MemoryKind::Fact,
            title: "Fresh portable fact".into(),
            body: "fresh-portable-fact-token".into(),
            source: MemorySource::User,
            source_client: "mcp-stdio-test".into(),
            session_id: Some("fresh-read".into()),
            pinned: false,
            idempotency_key: Some("fresh-fact".into()),
            links: Vec::new(),
        })
        .unwrap();
    writer
        .remember(NewMemory {
            workspace_id: writer_workspace.id.clone(),
            kind: MemoryKind::Task,
            title: "Fresh portable task".into(),
            body: "fresh-portable-task-token".into(),
            source: MemorySource::Agent,
            source_client: "mcp-stdio-test".into(),
            session_id: Some("fresh-read".into()),
            pinned: false,
            idempotency_key: Some("fresh-task".into()),
            links: Vec::new(),
        })
        .unwrap();
    let decision = writer
        .remember(NewMemory {
            workspace_id: writer_workspace.id.clone(),
            kind: MemoryKind::Decision,
            title: "Fresh portable decision".into(),
            body: "fresh-portable-decision-token".into(),
            source: MemorySource::Agent,
            source_client: "mcp-stdio-test".into(),
            session_id: Some("fresh-read".into()),
            pinned: true,
            idempotency_key: Some("fresh-decision".into()),
            links: vec![kodade_lib::memory::MemoryLink {
                target_id: fact.id,
                relation: "supports".into(),
            }],
        })
        .unwrap();
    let state = vault.join("10-Projects/portable-mcp/STATE.md");
    let expected_state = format!("{:x}", Sha256::digest(std::fs::read(&state).unwrap()));
    writer
        .checkpoint_with_state_hash(
            NewCheckpoint {
                workspace_id: writer_workspace.id,
                summary: "Fresh portable checkpoint".into(),
                decisions: Vec::new(),
                next_actions: vec!["Continue from a fresh DB".into()],
                changed_paths: Vec::new(),
                source: MemorySource::Agent,
                source_client: "mcp-stdio-test".into(),
                session_id: Some("fresh-read".into()),
                idempotency_key: Some("fresh-checkpoint".into()),
            },
            Some(&expected_state),
        )
        .unwrap();
    drop(writer);

    let reader_db = temp.path().join("reader.sqlite3");
    let reader = MemoryStore::open(&reader_db).unwrap();
    reader.register_projects_vault(&vault).unwrap();
    let reader_workspace = reader
        .register_workspace(&reader_root, "Portable reader", None)
        .unwrap();
    reader
        .map_workspace_to_project(&reader_workspace.id, None, "portable-mcp", "Portable MCP")
        .unwrap();
    drop(reader);
    let db_before = file_hash(&reader_db);
    let vault_before = tree_hash(&vault);

    let root = reader_root.to_string_lossy();
    let mut process = McpProcess::spawn(&reader_db, true, "2026-07-28");
    let context = process.call_tool("get_context", json!({ "workspaceRoot": root }));
    let structured = &context["result"]["structuredContent"];
    assert_eq!(
        structured["latestCheckpoint"]["summary"],
        "Fresh portable checkpoint"
    );
    assert_eq!(structured["pinnedDecisions"][0]["kind"], "decision");
    assert_eq!(structured["openTasks"][0]["kind"], "task");
    assert!(structured["recentMemories"]
        .as_array()
        .unwrap()
        .iter()
        .any(|record| record["kind"] == "fact"));

    let search = process.call_tool(
        "search_memories",
        json!({
            "workspaceRoot": root,
            "query": "fresh-portable-decision-token",
            "sources": ["agent"]
        }),
    );
    assert_eq!(search["result"]["structuredContent"]["total"], 1);
    let search_hit = &search["result"]["structuredContent"]["items"][0];
    assert_eq!(search_hit["source"], "agent");
    assert_eq!(search_hit["pinned"], true);
    assert_eq!(search_hit["version"], decision.version);
    assert_eq!(search_hit["updatedAt"], decision.updated_at);
    let id = search_hit["id"].as_str().unwrap();
    let wrong_source = process.call_tool(
        "search_memories",
        json!({
            "workspaceRoot": root,
            "query": "fresh-portable-decision-token",
            "sources": ["user"]
        }),
    );
    assert_eq!(wrong_source["result"]["structuredContent"]["total"], 0);
    let user_source = process.call_tool(
        "search_memories",
        json!({
            "workspaceRoot": root,
            "query": "fresh-portable-fact-token",
            "sources": ["user"]
        }),
    );
    let user_hit = &user_source["result"]["structuredContent"]["items"][0];
    assert_eq!(user_source["result"]["structuredContent"]["total"], 1);
    assert_eq!(user_hit["source"], "user");
    assert_eq!(user_hit["updatedAt"], fact.updated_at);
    let loaded = process.call_tool("get_memory", json!({ "workspaceRoot": root, "id": id }));
    let record = &loaded["result"]["structuredContent"];
    assert_eq!(record["kind"], "decision");
    assert_eq!(record["version"], 1);
    assert_eq!(record["links"][0]["relation"], "supports");
    assert_eq!(record["projectSource"]["projectId"], "portable-mcp");
    drop(process);
    assert_eq!(file_hash(&reader_db), db_before);
    assert_eq!(tree_hash(&vault), vault_before);
}

#[test]
fn mapped_stdio_requires_state_cas_supports_fallback_and_rebuilds_exact_markdown() {
    let temp = tempfile::tempdir().expect("create mapped write MCP fixture");
    let workspace = temp.path().join("workspace");
    std::fs::create_dir(&workspace).unwrap();
    let workspace = std::fs::canonicalize(workspace).unwrap();
    let vault = temp.path().join("projects-vault");
    std::fs::create_dir_all(vault.join(".obsidian")).unwrap();
    std::fs::create_dir(vault.join("10-Projects")).unwrap();
    let db = temp.path().join("kodade-memory.sqlite3");
    let store = MemoryStore::open(&db).unwrap();
    store.register_projects_vault(&vault).unwrap();
    let registered = store
        .register_workspace(&workspace, "Mapped writer", None)
        .unwrap();
    store
        .map_workspace_to_project(&registered.id, None, "mapped-writer", "Mapped writer")
        .unwrap();
    let plan = store.preview_project_scaffold(&registered.id).unwrap();
    store
        .apply_project_scaffold(&registered.id, &plan.fingerprint)
        .unwrap();
    drop(store);

    let root = workspace.to_string_lossy();
    let mut process = McpProcess::spawn_scoped(&db, false, "2026-07-28", Some(&workspace));
    let tools = process.request("tools/list", json!({}));
    let checkpoint_schema = tools["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|tool| tool["name"] == "checkpoint")
        .unwrap();
    let checkpoint_description = checkpoint_schema["description"].as_str().unwrap();
    assert!(checkpoint_description.contains("expectedStateHash"));
    assert!(checkpoint_description.contains("updateState false"));
    assert!(checkpoint_description.contains("content_conflict"));
    assert!(checkpoint_schema["inputSchema"]["properties"]["expectedStateHash"].is_object());
    assert!(checkpoint_schema["inputSchema"]["properties"]["updateState"].is_object());

    let context = process.call_tool("get_context", json!({ "workspaceRoot": root }));
    let state_hash = context["result"]["structuredContent"]["projectKnowledge"]["sources"]
        .as_array()
        .unwrap()
        .iter()
        .find(|source| source["kind"] == "state")
        .unwrap()["sha256"]
        .as_str()
        .unwrap()
        .to_string();
    let missing_hash = process.call_tool(
        "checkpoint",
        json!({
            "workspaceRoot": root,
            "summary": "Must not bypass state CAS",
            "idempotencyKey": "mapped-missing-hash"
        }),
    );
    assert_eq!(
        missing_hash["result"]["structuredContent"]["type"],
        "invalid_input"
    );

    let fallback = process.call_tool(
        "checkpoint",
        json!({
            "workspaceRoot": root,
            "summary": "Append-only local fallback",
            "idempotencyKey": "mapped-fallback",
            "updateState": false
        }),
    );
    assert_eq!(
        fallback["result"]["structuredContent"]["summary"],
        "Append-only local fallback"
    );
    let state_path = vault.join("10-Projects/mapped-writer/STATE.md");
    assert_eq!(
        format!("{:x}", Sha256::digest(std::fs::read(&state_path).unwrap())),
        state_hash
    );

    let summary = "Exact summary\n### Decisions\n- not a decoded section";
    let decisions = vec!["First\n- nested-looking item", "### Next actions"];
    let next_actions = vec!["- literal list prefix\nsecond line"];
    let changed_paths = vec!["docs/# heading.md", "src/- list.rs"];
    let explicit = process.call_tool(
        "checkpoint",
        json!({
            "workspaceRoot": root,
            "summary": summary,
            "decisions": decisions,
            "nextActions": next_actions,
            "changedPaths": changed_paths,
            "idempotencyKey": "mapped-exact-codec",
            "expectedStateHash": state_hash
        }),
    );
    let checkpoint = explicit["result"]["structuredContent"].clone();
    assert_eq!(checkpoint["summary"], summary);

    let created_memory = process.call_tool(
        "remember",
        json!({
            "workspaceRoot": root,
            "kind": "fact",
            "title": "One canonical search hit",
            "body": "portable-unique-search-token",
            "idempotencyKey": "mapped-record-stdio"
        }),
    );
    let created_memory = created_memory["result"]["structuredContent"].clone();
    let created_hash = created_memory["projectSource"]["sha256"].as_str().unwrap();
    let search = process.call_tool(
        "search_memories",
        json!({ "workspaceRoot": root, "query": "portable-unique-search-token" }),
    );
    assert_eq!(search["result"]["structuredContent"]["total"], 1);
    assert_eq!(
        search["result"]["structuredContent"]["items"][0]["kind"],
        "fact"
    );
    assert!(search["result"]["structuredContent"]["items"][0]["projectSource"].is_object());
    let missing_content_hash = process.call_tool(
        "revise_memory",
        json!({
            "id": created_memory["id"],
            "expectedVersion": 1,
            "body": "portable revised body"
        }),
    );
    assert_eq!(
        missing_content_hash["result"]["structuredContent"]["type"],
        "invalid_input"
    );
    let revised_memory = process.call_tool(
        "revise_memory",
        json!({
            "id": created_memory["id"],
            "expectedVersion": 1,
            "expectedContentHash": created_hash,
            "body": "portable revised body"
        }),
    );
    let revised_memory = revised_memory["result"]["structuredContent"].clone();
    let forgotten = process.call_tool(
        "forget_memory",
        json!({
            "id": revised_memory["id"],
            "expectedVersion": 2,
            "expectedContentHash": revised_memory["projectSource"]["sha256"]
        }),
    );
    assert_eq!(forgotten["result"]["structuredContent"]["version"], 3);
    drop(process);

    let store = MemoryStore::open(&db).unwrap();
    let connection = rusqlite::Connection::open(&db).unwrap();
    connection
        .execute(
            "DELETE FROM checkpoints WHERE canonical_project_id = 'mapped-writer'",
            [],
        )
        .unwrap();
    connection
        .execute(
            "DELETE FROM project_documents WHERE project_id = 'mapped-writer'",
            [],
        )
        .unwrap();
    drop(connection);
    store.rebuild_project_from_markdown(&registered.id).unwrap();
    let rebuilt = store
        .checkpoint_by_id(checkpoint["id"].as_str().unwrap())
        .unwrap();
    assert_eq!(rebuilt.summary, summary);
    assert_eq!(rebuilt.decisions, decisions);
    assert_eq!(rebuilt.next_actions, next_actions);
    assert_eq!(rebuilt.changed_paths, changed_paths);
    let retried = store
        .checkpoint_with_authority(
            NewCheckpoint {
                workspace_id: registered.id,
                summary: summary.into(),
                decisions: rebuilt.decisions.clone(),
                next_actions: rebuilt.next_actions.clone(),
                changed_paths: rebuilt.changed_paths.clone(),
                source: MemorySource::Agent,
                source_client: "mcp-stdio-test".into(),
                session_id: None,
                idempotency_key: Some("mapped-exact-codec".into()),
            },
            true,
            None,
        )
        .expect("same-key retry is exact and does not need a stale state hash");
    assert_eq!(retried.id, rebuilt.id);
}

#[test]
fn stdio_get_context_bounds_the_complete_worst_case_response() {
    let temp = tempfile::tempdir().expect("create bounded MCP fixture");
    let workspace = temp.path().join("workspace");
    std::fs::create_dir(&workspace).expect("create workspace");
    let workspace = std::fs::canonicalize(workspace).expect("canonicalize workspace");
    let vault = temp.path().join("projects-vault");
    std::fs::create_dir_all(vault.join(".obsidian")).expect("create Obsidian config");
    let project = vault.join("10-Projects/bounded-project");
    std::fs::create_dir_all(&project).expect("create mapped project");
    let mapped_body = "m".repeat(255 * 1024);
    std::fs::write(
        project.join("Project.md"),
        format!("# Bounded project\n\n{mapped_body}"),
    )
    .expect("write large project hub");
    std::fs::write(
        project.join("STATE.md"),
        format!("# State\n\n{mapped_body}"),
    )
    .expect("write large mapped state");

    let db = temp.path().join("kodade-memory.sqlite3");
    let store = MemoryStore::open(&db).expect("open bounded MCP store");
    store
        .register_projects_vault(&vault)
        .expect("register projects vault");
    let registered = store
        .register_workspace(&workspace, "Bounded MCP", None)
        .expect("register workspace");
    store
        .map_workspace_to_project(&registered.id, None, "bounded-project", "Bounded project")
        .expect("map workspace");

    let memory_body = "\"".repeat(256 * 1024);
    for (kind, count, pinned, label) in [
        (MemoryKind::Decision, 20, true, "decision"),
        (MemoryKind::Task, 50, false, "task"),
        (MemoryKind::Fact, 30, false, "recent"),
    ] {
        for index in 0..count {
            store
                .remember(NewMemory {
                    workspace_id: registered.id.clone(),
                    kind,
                    title: format!("Worst-case {label} {index:02}"),
                    body: memory_body.clone(),
                    source: MemorySource::Agent,
                    source_client: "bounded-mcp-fixture".into(),
                    session_id: Some("worst-case-session".into()),
                    pinned,
                    idempotency_key: None,
                    links: Vec::new(),
                })
                .expect("remember worst-case record");
        }
    }
    store
        .checkpoint(NewCheckpoint {
            workspace_id: registered.id,
            summary: "c".repeat(64 * 1024),
            decisions: (0..100)
                .map(|index| format!("decision-{index:03}-{}", "d".repeat(1_000)))
                .collect(),
            next_actions: (0..100)
                .map(|index| format!("action-{index:03}-{}", "a".repeat(1_000)))
                .collect(),
            changed_paths: (0..100)
                .map(|index| format!("path-{index:03}-{}", "p".repeat(1_000)))
                .collect(),
            source: MemorySource::Agent,
            source_client: "bounded-mcp-fixture".into(),
            session_id: Some("worst-case-session".into()),
            idempotency_key: None,
        })
        .expect("checkpoint worst-case context");
    drop(store);

    let mut process = McpProcess::spawn(&db, true, "2026-07-28");
    let response = process.call_tool(
        "get_context",
        json!({ "workspaceRoot": workspace.to_string_lossy() }),
    );
    let serialized = serde_json::to_vec(&response).expect("serialize actual MCP response");

    assert!(
        serialized.len() <= 64 * 1024,
        "the complete MCP get_context response was {} bytes",
        serialized.len()
    );
    let context = &response["result"]["structuredContent"];
    let projection = &context["projection"];
    assert_eq!(projection["truncated"], true);
    assert_eq!(projection["affectedLanesTruncated"], false);
    let text_context: Value = serde_json::from_str(
        response["result"]["content"][0]["text"]
            .as_str()
            .expect("provider text context"),
    )
    .expect("parse provider text context");
    assert_eq!(&text_context["projection"], projection);
    assert_eq!(projection["originalCounts"]["pinnedDecisions"], 20);
    assert_eq!(projection["originalCounts"]["openTasks"], 50);
    assert_eq!(projection["originalCounts"]["recentMemories"], 30);
    assert_eq!(projection["originalCounts"]["checkpointDecisions"], 100);
    assert_eq!(projection["originalCounts"]["checkpointNextActions"], 100);
    assert_eq!(projection["originalCounts"]["checkpointChangedPaths"], 100);
    assert_eq!(projection["originalCounts"]["projectSources"], 2);
    assert_eq!(projection["returnedCounts"]["pinnedDecisions"], 3);
    assert_eq!(projection["returnedCounts"]["openTasks"], 5);
    assert_eq!(projection["returnedCounts"]["recentMemories"], 5);
    assert_eq!(projection["returnedCounts"]["checkpointDecisions"], 3);
    assert_eq!(projection["returnedCounts"]["checkpointNextActions"], 3);
    assert_eq!(projection["returnedCounts"]["checkpointChangedPaths"], 3);
    assert_eq!(projection["returnedCounts"]["projectSources"], 2);
    let affected_lanes = projection["affectedLanes"]
        .as_array()
        .expect("bounded projection lanes")
        .iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>();
    assert!(affected_lanes.windows(2).all(|pair| pair[0] < pair[1]));
    for lane in [
        "latestCheckpoint.summary",
        "latestCheckpoint.decisions",
        "latestCheckpoint.decisions.items",
        "pinnedDecisions",
        "pinnedDecisions.body",
        "openTasks",
        "openTasks.body",
        "recentMemories",
        "recentMemories.body",
        "projectKnowledge.sources.content",
    ] {
        assert!(
            affected_lanes.contains(&lane),
            "missing affected projection lane {lane}"
        );
    }
    assert!(context["latestCheckpoint"]["summary"]
        .as_str()
        .is_some_and(|summary| summary.ends_with('…')));
    for (field, expected_items) in [
        ("pinnedDecisions", 3),
        ("openTasks", 5),
        ("recentMemories", 5),
    ] {
        let memories = context[field].as_array().expect("bounded memory lane");
        assert_eq!(memories.len(), expected_items);
        assert!(memories[0]["body"]
            .as_str()
            .is_some_and(|body| body.ends_with('…')));
        assert!(memories[0]["id"]
            .as_str()
            .is_some_and(|id| id.starts_with("mem_")));
        assert_eq!(memories[0]["source"], "agent");
        assert_eq!(memories[0]["sourceClient"], "bounded-mcp-fixture");
    }
    assert_eq!(
        context["latestCheckpoint"]["decisions"]
            .as_array()
            .expect("bounded checkpoint decisions")
            .len(),
        3
    );
    assert_eq!(
        context["projectKnowledge"]["sources"][0]["relativePath"],
        "Project.md"
    );
    assert_eq!(
        context["projectKnowledge"]["sources"][0]["sha256"]
            .as_str()
            .expect("mapped source provenance")
            .len(),
        64
    );
}

#[test]
fn stdio_context_search_and_checkpoint_round_trip_project_working_files() {
    let (_temp, db, workspace_root) = registered_store();
    let store = MemoryStore::open(&db).expect("open fixture store");
    let workspace = store
        .resolve_workspace(&workspace_root)
        .expect("resolve fixture workspace");
    store
        .activate_working_memory(&workspace.id, WorkingMemoryMode::Commit, false)
        .expect("activate working memory");
    std::fs::write(
        workspace_root.join(".kodade/memory/STATE.md"),
        "# Project state\n\nThe orbital renderer is ready for integration.\n",
    )
    .expect("edit readable state");

    let root = workspace_root.to_string_lossy();
    let mut process = McpProcess::spawn(&db, false, "2026-07-28");
    let context = process.call_tool("get_context", json!({ "workspaceRoot": root }));
    assert!(
        context["result"]["structuredContent"]["workingMemory"]["state"]
            .as_str()
            .expect("working state")
            .contains("orbital renderer")
    );
    assert!(context["result"]["structuredContent"]["workingMemory"]["directory"].is_null());
    assert!(!context
        .to_string()
        .contains(&workspace_root.to_string_lossy().to_string()));
    let search = process.call_tool(
        "search_memories",
        json!({ "workspaceRoot": root, "query": "orbital renderer" }),
    );
    assert_eq!(search["result"]["structuredContent"]["total"], 1);
    assert_eq!(
        search["result"]["structuredContent"]["items"][0]["filePath"],
        ".kodade/memory/STATE.md"
    );

    let checkpoint = process.call_tool(
        "checkpoint",
        json!({
            "workspaceRoot": root,
            "summary": "Integrated the orbital renderer.",
            "decisions": ["Keep the renderer streaming."],
            "nextActions": ["Run the visual regression suite."],
            "changedPaths": ["src/renderer.ts"],
            "sessionId": "mcp-working-files",
            "idempotencyKey": "mcp-working-files:handoff"
        }),
    );
    assert_eq!(checkpoint["result"]["isError"], false);
    assert_eq!(
        checkpoint["result"]["structuredContent"]["decisions"][0],
        "Keep the renderer streaming."
    );
    assert_eq!(
        checkpoint["result"]["structuredContent"]["changedPaths"][0],
        "src/renderer.ts"
    );
    let state = std::fs::read_to_string(workspace_root.join(".kodade/memory/STATE.md"))
        .expect("read checkpointed state");
    assert!(state.contains("Integrated the orbital renderer"));
    assert!(state.contains("Run the visual regression suite"));
    assert!(state.contains("src/renderer.ts"));
    let decisions = std::fs::read_to_string(workspace_root.join(".kodade/memory/decisions.md"))
        .expect("read checkpoint decisions");
    assert!(decisions.contains("Keep the renderer streaming"));
}

#[test]
fn read_only_stdio_never_changes_or_creates_the_database() {
    let (temp, db, workspace) = registered_store();
    let recovery_lock = std::path::PathBuf::from(format!("{}.recovery.lock", db.display()));
    std::fs::remove_file(&recovery_lock).expect("remove writable fixture recovery lock");
    let before = file_hash(&db);

    {
        let mut process = McpProcess::spawn(&db, true, "2026-07-28");
        let context = process.call_tool(
            "get_context",
            json!({ "workspaceRoot": workspace.to_string_lossy() }),
        );
        assert_eq!(context["result"]["isError"], false);

        for name in ["remember", "revise_memory", "forget_memory", "checkpoint"] {
            let rejected = process.call_tool(name, json!({}));
            assert_eq!(rejected["result"]["isError"], true, "tool: {name}");
            assert_eq!(
                rejected["result"]["structuredContent"]["type"], "read_only",
                "tool: {name}"
            );
        }
    }

    assert_eq!(file_hash(&db), before, "read-only calls changed DB bytes");
    assert!(
        !recovery_lock.exists(),
        "read-only calls recreated the recovery lock"
    );

    let missing_parent = temp.path().join("missing-parent");
    let missing_db = missing_parent.join("missing.sqlite3");
    let output = mcp_command(&missing_db, true, None)
        .output()
        .expect("run read-only server with a missing database");
    assert!(!output.status.success());
    assert!(
        String::from_utf8_lossy(&output.stderr)
            .contains("read-only memory database does not exist"),
        "stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(!missing_db.exists(), "read-only open created the database");
    assert!(
        !missing_parent.exists(),
        "read-only open created parent directories"
    );
}

#[test]
fn read_only_stdio_rejects_an_older_schema_without_migrating() {
    let temp = tempfile::tempdir().expect("create old-schema fixture");
    let db = temp.path().join("kodade-memory.sqlite3");
    let connection = rusqlite::Connection::open(&db).expect("create old-schema database");
    connection
        .execute_batch(
            "CREATE TABLE schema_migrations (
                version INTEGER PRIMARY KEY,
                applied_at INTEGER NOT NULL
             );
             INSERT INTO schema_migrations(version, applied_at) VALUES (6, 0);",
        )
        .expect("mark old schema version");
    drop(connection);
    let before = file_hash(&db);

    let output = mcp_command(&db, true, None)
        .output()
        .expect("run read-only server with an old schema");
    assert!(!output.status.success());
    assert!(
        String::from_utf8_lossy(&output.stderr)
            .contains("schema 6 is older than current version 13"),
        "stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(file_hash(&db), before, "read-only startup migrated the DB");
}

#[test]
fn workspace_restriction_denies_other_workspace_roots_and_raw_ids() {
    let temp = tempfile::tempdir().expect("create restricted MCP fixture");
    let workspace_a = temp.path().join("workspace-a");
    let workspace_b = temp.path().join("workspace-b");
    std::fs::create_dir(&workspace_a).expect("create workspace A");
    std::fs::create_dir(&workspace_b).expect("create workspace B");
    let workspace_a = std::fs::canonicalize(workspace_a).expect("canonicalize workspace A");
    let workspace_b = std::fs::canonicalize(workspace_b).expect("canonicalize workspace B");
    let db = temp.path().join("kodade-memory.sqlite3");
    let store = MemoryStore::open(&db).expect("open restricted MCP fixture store");
    let registered_a = store
        .register_workspace(&workspace_a, "Workspace A", None)
        .expect("register workspace A");
    let registered_b = store
        .register_workspace(&workspace_b, "Workspace B", None)
        .expect("register workspace B");
    let memory_b = store
        .remember(NewMemory {
            workspace_id: registered_b.id,
            kind: MemoryKind::Fact,
            title: "Workspace B memory".into(),
            body: "This record must stay outside workspace A's scope.".into(),
            source: MemorySource::Agent,
            source_client: "mcp-stdio-test".into(),
            session_id: None,
            pinned: false,
            idempotency_key: None,
            links: Vec::new(),
        })
        .expect("seed workspace B memory");
    assert_ne!(registered_a.id, memory_b.workspace_id);

    let mut process =
        McpProcess::spawn_scoped(&db, false, "2026-07-28", Some(workspace_a.as_path()));
    for (tool, arguments) in [
        (
            "get_context",
            json!({ "workspaceRoot": workspace_b.to_string_lossy() }),
        ),
        (
            "search_memories",
            json!({
                "workspaceRoot": workspace_b.to_string_lossy(),
                "query": "Workspace B memory"
            }),
        ),
        (
            "get_memory",
            json!({
                "workspaceRoot": workspace_b.to_string_lossy(),
                "id": memory_b.id
            }),
        ),
        (
            "revise_memory",
            json!({
                "id": memory_b.id,
                "expectedVersion": 1,
                "title": "Out-of-scope revision"
            }),
        ),
        (
            "forget_memory",
            json!({ "id": memory_b.id, "expectedVersion": 1 }),
        ),
    ] {
        let denied = process.call_tool(tool, arguments);
        assert_eq!(denied["result"]["isError"], true, "tool: {tool}");
        assert_eq!(
            denied["result"]["structuredContent"]["type"], "workspace_restricted",
            "tool: {tool}"
        );
    }
}

#[test]
fn unscoped_get_memory_refuses_cross_workspace_id() {
    let temp = tempfile::tempdir().expect("create unscoped MCP fixture");
    let workspace_a = temp.path().join("workspace-a");
    let workspace_b = temp.path().join("workspace-b");
    std::fs::create_dir(&workspace_a).expect("create workspace A");
    std::fs::create_dir(&workspace_b).expect("create workspace B");
    let workspace_a = std::fs::canonicalize(workspace_a).expect("canonicalize workspace A");
    let workspace_b = std::fs::canonicalize(workspace_b).expect("canonicalize workspace B");
    let db = temp.path().join("kodade-memory.sqlite3");
    let store = MemoryStore::open(&db).expect("open unscoped MCP fixture store");
    store
        .register_workspace(&workspace_a, "Workspace A", None)
        .expect("register workspace A");
    let registered_b = store
        .register_workspace(&workspace_b, "Workspace B", None)
        .expect("register workspace B");
    let memory_b = store
        .remember(NewMemory {
            workspace_id: registered_b.id,
            kind: MemoryKind::Fact,
            title: "Workspace B memory".into(),
            body: "This record must stay outside workspace A's scope.".into(),
            source: MemorySource::Agent,
            source_client: "mcp-stdio-test".into(),
            session_id: None,
            pinned: false,
            idempotency_key: None,
            links: Vec::new(),
        })
        .expect("seed workspace B memory");

    let mut process = McpProcess::spawn(&db, false, "2026-07-28");
    let denied = process.call_tool(
        "get_memory",
        json!({
            "workspaceRoot": workspace_a.to_string_lossy(),
            "id": memory_b.id
        }),
    );
    assert_eq!(denied["result"]["isError"], true);
    assert_eq!(
        denied["result"]["structuredContent"]["type"],
        "memory_not_found"
    );
}

#[test]
fn checkpoint_rejects_next_action_item_and_aggregate_size_breaches() {
    let (_temp, db, workspace) = registered_store();
    let root = workspace.to_string_lossy();
    let mut process = McpProcess::spawn(&db, false, "2026-07-28");

    let oversized_item = process.call_tool(
        "checkpoint",
        json!({
            "workspaceRoot": root,
            "summary": "Reject one oversized next action.",
            "nextActions": ["x".repeat(3_000)]
        }),
    );
    assert_eq!(oversized_item["result"]["isError"], true);
    assert_eq!(
        oversized_item["result"]["structuredContent"]["type"],
        "size_limit"
    );
    assert_eq!(
        oversized_item["result"]["structuredContent"]["maxCharactersPerItem"],
        2_000
    );

    let aggregate_breach = process.call_tool(
        "checkpoint",
        json!({
            "workspaceRoot": root,
            "summary": "Reject an oversized next action aggregate.",
            "nextActions": vec!["y".repeat(2_000); 9]
        }),
    );
    assert_eq!(aggregate_breach["result"]["isError"], true);
    assert_eq!(
        aggregate_breach["result"]["structuredContent"]["type"],
        "size_limit"
    );
    assert_eq!(
        aggregate_breach["result"]["structuredContent"]["maxBytes"],
        16 * 1024
    );

    for (field, value, expected_limit) in [
        ("decisions", "d".repeat(2_001), 2_000),
        ("changedPaths", "p".repeat(4_097), 4_096),
    ] {
        let rejected = process.call_tool(
            "checkpoint",
            json!({
                "workspaceRoot": root,
                "summary": format!("Reject oversized {field}."),
                (field): [value]
            }),
        );
        assert_eq!(rejected["result"]["isError"], true);
        assert_eq!(rejected["result"]["structuredContent"]["field"], field);
        assert_eq!(
            rejected["result"]["structuredContent"]["maxCharactersPerItem"],
            expected_limit
        );
    }
}

#[test]
fn secret_split_across_fields_in_one_call_is_rejected() {
    let (_temp, db, workspace) = registered_store();
    let mut process = McpProcess::spawn(&db, false, "2026-07-28");

    let rejected = process.call_tool(
        "remember",
        json!({
            "workspaceRoot": workspace.to_string_lossy(),
            "kind": "fact",
            "title": "api_key=",
            "body": "abcdefghijklmnop"
        }),
    );
    assert_eq!(rejected["result"]["isError"], true);
    assert_eq!(
        rejected["result"]["structuredContent"]["type"],
        "secret_detected"
    );
}

#[test]
fn search_memories_offset_walks_past_the_first_page() {
    let (_temp, db, workspace) = registered_store();
    let root = workspace.to_string_lossy();
    let mut process = McpProcess::spawn(&db, false, "2026-07-28");
    for index in 1..=3 {
        let created = process.call_tool(
            "remember",
            json!({
                "workspaceRoot": root,
                "kind": "fact",
                "title": format!("Offset fixture {index}"),
                "body": "Shared offset pagination marker."
            }),
        );
        assert_eq!(created["result"]["isError"], false);
    }

    let first_page = process.call_tool(
        "search_memories",
        json!({
            "workspaceRoot": root,
            "query": "offset pagination marker",
            "limit": 2
        }),
    );
    let third = process.call_tool(
        "search_memories",
        json!({
            "workspaceRoot": root,
            "query": "offset pagination marker",
            "limit": 2,
            "offset": 2
        }),
    );
    assert_eq!(third["result"]["isError"], false);
    assert_eq!(third["result"]["structuredContent"]["total"], 3);
    assert_eq!(third["result"]["structuredContent"]["offset"], 2);
    assert_eq!(
        third["result"]["structuredContent"]["items"]
            .as_array()
            .expect("offset page items")
            .len(),
        1
    );
    let third_id = &third["result"]["structuredContent"]["items"][0]["id"];
    assert!(first_page["result"]["structuredContent"]["items"]
        .as_array()
        .expect("first page items")
        .iter()
        .all(|item| &item["id"] != third_id));
}
