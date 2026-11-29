# Architecture decision records

Decisions that the code cannot show on its own. Code carries no comments
(ADR 0001); the reason for a non-obvious choice lives here.

| ADR | Title |
|---|---|
| [0001](0001-no-code-comments.md) | No code comments |
| [0010](0010-rust-ipc-boundary.md) | Rust IPC boundary and process execution |
| [0011](0011-kodlocal-daemon-lifecycle.md) | KödLocal daemon lifecycle |
| [0012](0012-harness-config-guard.md) | KödHarness config guard |
| [0013](0013-filesystem-writes-and-watcher.md) | Filesystem writes, renames, and the project watcher |
| [0014](0014-browser-and-document-isolation.md) | Embedded browser isolation and viewer document serving |
| [0015](0015-cargo-features-and-dependencies.md) | Cargo features and dependency choices |
| [0016](0016-ci-and-build-staging.md) | CI workflows and build staging |
| [0017](0017-kodlocal-cli-boundaries.md) | KödLocal CLI boundaries |
| [0020](0020-pty-sessions-and-process-tree-teardown.md) | PTY sessions and process-tree teardown |
| [0021](0021-shell-probes-ssh-and-unsafe-ffi.md) | Shell probes, SSH access, and unsafe FFI |
| [0022](0022-filesystem-confinement-and-native-boundaries.md) | Filesystem confinement, atomic persistence, and native boundaries |
| [0023](0023-kodmem-store-concurrency-recovery-and-credential-guard.md) | KödMem store concurrency, recovery, and credential guard |
| [0024](0024-kodmem-knowledge-surfaces-and-portable-migration.md) | KödMem knowledge surfaces and portable migration |
| [0025](0025-modeld-inference-daemon.md) | KödLocal inference daemon (modeld) |
| [0026](0026-kodwhisper-vox-capture-and-streaming.md) | KödWhisper capture, streaming partials, and model storage |
| [0027](0027-activity-model-agents-store-and-cli-dialects.md) | Activity model, agents store, and CLI dialect tests |
| [0030](0030-agent-stream-dialects.md) | Agent stream dialects and the shared engine |
| [0031](0031-persisted-agent-documents.md) | Persisted agent documents never overwrite what they cannot read |
| [0032](0032-agent-config-review-flow.md) | Agent connections and skills change CLI config only through review |
| [0033](0033-kodchat-store-and-transcripts.md) | KödChat transcripts, run ownership, and the privacy boundary |
| [0034](0034-shell-layout-and-embedded-browser.md) | App shell layout and the archived embedded browser |
| [0040](0040-kodchat-pane-and-sign-in.md) | KödChat pane, thread ownership, and sign-in |
| [0041](0041-editor-diff-and-review-panes.md) | Editor, diff, and review panes |
| [0042](0042-code-tab-and-pane-layout.md) | Code tab and pane layout |
| [0043](0043-kodwork-tasks-and-persona-runs.md) | KödWork tasks and persona runs |
| [0044](0044-kodssh-remote-panes-and-pro-gating.md) | KödSSH remote panes and Pro gating |
| [0045](0045-settings-and-knowledge-surface.md) | Settings pages and the KödMem knowledge surface |
| [0046](0046-component-test-conventions.md) | Component test conventions |
| [0050](0050-v2-shell-tab-host.md) | v2 shell tab host and Editor-tab activation |
| [0051](0051-v2-shell-layout-persistence.md) | v2 shell layout persistence |
| [0052](0052-sidebar-and-terminal-pane-rules.md) | Sidebar and terminal pane rules |
| [0053](0053-harness-config-mutation.md) | KödHarness config mutation and safe merge |
| [0054](0054-background-prompt.md) | Ködade background prompt (ambient) |
| [0060](0060-harness-scan-model.md) | KödHarness scan model |
| [0061](0061-ipc-contract.md) | IPC contract between the frontend and Rust |
| [0062](0062-ipc-mocks.md) | IPC mocks mirror native behavior |
| [0063](0063-kodwork-task-store.md) | KödWork task store and persisted documents |
| [0064](0064-license-verification.md) | License verification and entitlements |
| [0065](0065-local-inference-and-context.md) | Inference transport and KödLocal context |
| [0070](0070-kodlocal-catalog-and-toolcalls.md) | KödLocal catalog, endpoints, and tool calls |
| [0071](0071-markdown-and-link-trust.md) | Markdown and link trust boundaries |
| [0072](0072-kodmem-capture-store-onboarding.md) | KödMem capture, store, and onboarding |
| [0073](0073-provider-catalog-headless.md) | Provider catalog and headless runs |
| [0074](0074-keyboard-shortcuts.md) | Keyboard shortcuts and shell focus |
| [0075](0075-review-engine.md) | Review engine parsing and ranking |
| [0076](0076-kodssh-quoting-and-tree.md) | KödSSH quoting, host validation, and remote tree |
| [0077](0077-release-platform-paths-colors.md) | Release manifest, platform capabilities, paths, and colors |
| [0078](0078-app-store-wiring.md) | App store wiring |
| [0080](0080-files-store-editor-state-machine.md) | Files store editor state machine |
| [0081](0081-files-store-async-guards-and-path-bookkeeping.md) | Files store async guards and path bookkeeping |
| [0082](0082-drop-routing-priority.md) | Drop routing priority |
| [0083](0083-harness-store-scan-and-mutation.md) | KödHarness store scan and mutation rules |
| [0084](0084-project-and-session-persistence-contracts.md) | Project and session persistence contracts |
| [0090](0090-persisted-app-document.md) | The persisted app document |
| [0091](0091-sessions-and-selection.md) | Sessions, workspaces, and selection |
| [0092](0092-remote-file-store.md) | Remote file tree and preview store |
| [0093](0093-review-store.md) | The KödPR review store |
| [0100](0100-terminal-session-lifecycle.md) | Terminal sessions, registry, and PTY input |
| [0101](0101-tab-encoding-and-settings-view.md) | Persisted tab encoding, tab labels, and the settings view |
| [0102](0102-kodssh-remote-detection.md) | KödSSH host list and remote CLI detection |
| [0103](0103-theme-tokens-and-css.md) | Theme tokens, the applier, and CSS fallbacks |
| [0104](0104-voice-commands-and-confirm-guard.md) | KödWhisper voice commands and the confirm guard |
| [0105](0105-voice-dictation-models-and-cleanup.md) | KödWhisper dictation, models, vocabulary, and cleanup |
| [0106](0106-in-app-updater.md) | In-app updater |
| [0107](0107-test-environment.md) | Frontend test environment |
| [0110](0110-retire-the-classic-shell.md) | Retire the classic shell |
| [0111](0111-changed-this-session-flags.md) | Changed-this-session flags for pre-hydration settings |
| [0115](0115-workspace-row-plus-is-chat-only.md) | The workspace row's + creates a chat |
| [0116](0116-one-terminal-pane-per-workspace.md) | A workspace opens in one terminal pane |
| [0125](0125-kodssh-pro-gate-reads-the-license.md) | The KödSSH Pro gate reads the signed license |
| [0130](0130-kodlocal-token-estimate.md) | KödLocal token budget is a conservative class-weighted estimate |
| [0131](0131-saved-endpoints-have-no-api-key.md) | Saved KödLocal endpoints stay key-free |
| [0135](0135-release-license-public-key.md) | Release builds embed the production license public key |
| [0140](0140-modeld-launch-token.md) | modeld launch token |
| [0141](0141-chat-template-fix-registry.md) | Chat-template fix registry |
| [0142](0142-mlx-sidecar-supervisor-and-advisory-context.md) | MLX sidecar supervisor and advisory context |
| [0145](0145-kodmcp-forget-reason-and-per-call-secret-scan.md) | KödMCP forget reason and per-call secret scan |
| [0146](0146-file-tree-hidden-directories-follow-git.md) | File tree hidden directories follow git |
