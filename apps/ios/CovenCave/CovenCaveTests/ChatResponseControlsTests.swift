import XCTest
@testable import CovenCave

final class ChatResponseControlsTests: XCTestCase {
    func testSelectableModelsRequireRuntimeInventoryEvidence() {
        let latest = ChatModelOption(id: "openai/gpt-6.1-sol", label: "Sol")
        let legacy = ChatModelOption(id: "openai/gpt-5.6-sol", label: "Older Sol")
        let state = ChatModelState(familiarId: "cody", harness: "codex", effectiveModel: legacy.id, source: "session")
        for provenance in ["live", "cached", "fallback", "unavailable", "runtime-managed", "future"] {
            let response = ChatModelStateResponse(ok: true, state: state, options: [legacy], inventory: ChatModelInventory(
                runtime: "codex", models: [latest], provenance: provenance, defaultOwner: "runtime", allowCustom: false
            ))
            XCTAssertEqual(response.selectableOptions, ["live", "cached"].contains(provenance) ? [latest] : [])
            XCTAssertEqual(response.state.effectiveModel, legacy.id, "Historical selection survives without becoming a selectable menu item")
        }
        XCTAssertTrue(ChatModelStateResponse(ok: true, state: state, options: [legacy]).selectableOptions.isEmpty)
    }

    func testRuntimePresentationKeepsConfigurationContextConcise() {
        XCTAssertEqual(ChatRuntimePresentation.harnessLabel("codex"), "Codex")
        XCTAssertEqual(ChatRuntimePresentation.harnessLabel("opencode"), "OpenCode")
        XCTAssertEqual(ChatRuntimePresentation.runtimeLabel("local:/Users/person/repo"), "Local")
        XCTAssertEqual(ChatRuntimePresentation.runtimeLabel("ssh:builder:/srv/cave"), "SSH · builder")
        XCTAssertEqual(ChatRuntimePresentation.runtimeLabel(nil), "Default")
    }

    func testInventoryProvenanceOnlySurfacesActionableNotices() {
        XCTAssertNil(ChatModelInventoryProvenancePresentation.notice(for: "live"))
        XCTAssertNil(ChatModelInventoryProvenancePresentation.notice(for: "runtime-managed"))
        XCTAssertEqual(
            ChatModelInventoryProvenancePresentation.notice(for: "cached"),
            "Model choices may be out of date."
        )
        XCTAssertEqual(
            ChatModelInventoryProvenancePresentation.notice(for: "fallback"),
            "Couldn’t refresh model choices."
        )
        XCTAssertEqual(
            ChatModelInventoryProvenancePresentation.notice(for: "unavailable"),
            "Couldn’t refresh model choices."
        )
    }

    func testActivityAvailabilitySurvivesLiveHistoryAndMalformedOptionalReports() throws {
        for state in ["supported", "partial", "unsupported", "unknown", "disabled"] {
            let activity = ChatRuntimeActivity(schemaVersion: 1, path: "ssh", tools: state, reasoning: state)
            let identity = ChatRuntimeIdentity(schemaVersion: 1, harness: "claude", version: nil, model: nil, activity: activity)
            let metadata = ChatTurnResponseMetadata(harness: "claude", runtimeIdentity: identity)
            let restored = try JSONDecoder().decode(ChatTurnResponseMetadata.self, from: JSONEncoder().encode(metadata))
            XCTAssertEqual(restored.runtimeIdentity?.activity, activity)
            XCTAssertEqual(activity.statusLines.count, 3)
            XCTAssertEqual(activity.statusLines[0], "Runtime path: SSH relay")
            if state == "supported" { XCTAssertEqual(activity.statusLines[1], "Tool details: available") }
            if state == "unknown" { XCTAssertEqual(activity.statusLines[2], "Reasoning summaries: not verified on this path") }
            let wire = try JSONSerialization.jsonObject(with: JSONEncoder().encode(identity))
            let frame = try JSONSerialization.data(withJSONObject: ["kind": "response_metadata", "responseMetadata": ["harness": "claude", "runtimeIdentity": wire]])
            guard case .runtimeIdentity(let live)? = StreamEvent.decode(String(decoding: frame, as: UTF8.self)) else {
                return XCTFail("Missing live availability")
            }
            XCTAssertEqual(live, identity)
        }
        for malformed in [42, ["schemaVersion": 99], ["schemaVersion": 1, "path": "PRIVATE", "tools": "supported", "reasoning": "unknown"]] as [Any] {
            let identity = ChatRuntimeIdentity.decode(["schemaVersion": 1, "harness": "claude", "activity": malformed])
            XCTAssertNotNil(identity, "An optional capability report cannot hide runtime identity")
            XCTAssertNil(identity?.activity)
        }
    }

    func testRunDetailsLinesMirrorTheWebBuilder() {
        // The case that opened #6026 on the web: saved but unconfirmed, on the
        // Coven relay with reasoning support unverified. One Model row, no
        // reason sentence restating the pending state.
        let pending = ChatRuntimeIdentity(
            schemaVersion: 1, harness: "claude", version: "2.1.289", model: nil,
            activity: ChatRuntimeActivity(schemaVersion: 1, path: "coven", tools: "supported", reasoning: "unknown"))
        XCTAssertEqual(ChatRunDetails.lines(
            identity: pending, requested: nil, desired: "anthropic/claude-fable-5-1", forwarded: nil, confirmed: nil,
            state: "pending", source: "familiar-default", reason: "Cave saved the model intent and is waiting for runtime confirmation."), [
            "Runtime: claude 2.1.289",
            "Model: anthropic/claude-fable-5-1 · pending confirmation · familiar default",
            "Runtime path: Coven relay",
            "Tool details: available",
            "Reasoning summaries: not verified on this path",
        ])
        // A reported model: no state or source noise; the request shows only
        // because it differs from the selection.
        let reported = ChatRuntimeIdentity(
            schemaVersion: 1, harness: "claude", version: "2.1.288", model: "claude-opus-5-5",
            activity: ChatRuntimeActivity(schemaVersion: 1, path: "direct", tools: "supported", reasoning: "supported"))
        XCTAssertEqual(ChatRunDetails.lines(
            identity: reported, requested: "claude-sonnet-5", desired: nil, forwarded: nil, confirmed: nil,
            state: "applied", source: "session", reason: nil), [
            "Runtime: claude 2.1.288",
            "Model: claude-opus-5-5 · reported by the runtime",
            "Requested model: claude-sonnet-5",
            "Runtime path: Direct runtime",
            "Tool details: available",
            "Reasoning summaries: available",
        ])
        // A legacy transcript keeps its recorded model without promoting it,
        // and an unsupported model keeps its reason.
        XCTAssertEqual(ChatRunDetails.lines(
            identity: nil, requested: "", desired: "openai/gpt-6-astra", forwarded: "gpt-6-astra", confirmed: nil,
            state: "unsupported", source: nil, reason: "Runtime rejected the selected model."), [
            "Runtime: Identity not recorded in this response",
            "Model: openai/gpt-6-astra · not supported by the runtime",
            "Requested model: Runtime default",
            "Forwarded model: gpt-6-astra",
            "Runtime rejected the selected model.",
            "Activity: not recorded for this turn",
        ])
        XCTAssertEqual(ChatRunDetails.lines(
            identity: nil, requested: nil, desired: "anthropic/claude-fable-5-1", forwarded: nil, confirmed: "legacy-inferred-model",
            state: "applied", source: nil, reason: nil), [
            "Runtime: Identity not recorded in this response",
            "Recorded model: legacy-inferred-model",
            "Selected model: anthropic/claude-fable-5-1",
            "Activity: not recorded for this turn",
        ])
        XCTAssertEqual(ChatRunDetails.lines(identity: nil, requested: nil, desired: nil, forwarded: nil, confirmed: nil,
                                            state: nil, source: nil, reason: nil),
                       ["Runtime: Identity not recorded in this response", "Model: not reported", "Activity: not recorded for this turn"])
    }

    func testRunDetailsSummaryCountsTheGapsLikeTheWeb() {
        // The web's summary rules (#6026, #6045): the runtime, the model state
        // when it is not applied, then the unverified and rejected counts.
        // Unverified: the unconfirmed Model row and the unverified reasoning.
        let pending = ChatRuntimeIdentity(
            schemaVersion: 1, harness: "claude", version: "2.1.289", model: nil,
            activity: ChatRuntimeActivity(schemaVersion: 1, path: "coven", tools: "supported", reasoning: "unknown"))
        let saved = ChatRunDetails.build(
            identity: pending, requested: nil, desired: "anthropic/claude-fable-5-1", forwarded: nil, confirmed: nil,
            state: "pending", source: "familiar-default", reason: nil)
        XCTAssertEqual(saved.summary, "Run details · claude 2.1.289 · model pending · 2 unverified")
        XCTAssertEqual(saved.lines.filter(\.gap).map(\.label), ["Model", "Reasoning summaries"])
        XCTAssertEqual(saved.lines.first, ChatRunDetailLine(label: "Runtime", value: "claude 2.1.289"))

        // A reported model with an applied state adds no state fact.
        let reported = ChatRuntimeIdentity(
            schemaVersion: 1, harness: "claude", version: "2.1.288", model: "claude-opus-5-5",
            activity: ChatRuntimeActivity(schemaVersion: 1, path: "coven", tools: "supported", reasoning: "unknown"))
        XCTAssertEqual(ChatRunDetails.build(
            identity: reported, requested: "claude-sonnet-5", desired: nil, forwarded: nil, confirmed: nil,
            state: "applied", source: "session", reason: nil).summary, "Run details · claude 2.1.288 · 1 unverified")

        // Legacy history: nothing recorded, every row is a gap.
        let legacy = ChatRunDetails.build(identity: nil, requested: nil, desired: nil, forwarded: nil, confirmed: nil,
                                          state: nil, source: nil, reason: nil)
        XCTAssertEqual(legacy.summary, "Run details · runtime not recorded · 3 unverified")
        XCTAssertEqual(legacy.unverified, 3)
        XCTAssertNil(legacy.attention, "missing evidence is not a problem with the reply (#7362)")
        XCTAssertNil(saved.attention, "a choice still waiting is not a refused one")

        // Controls sit between the model rows and the activity rows, sorted by
        // family; rejected ones count, forwarded or requested ones are gaps,
        // and a note keeps its colon.
        let controls = ChatRunDetails.build(
            identity: nil, requested: nil, desired: "openai/gpt-6-astra", forwarded: nil, confirmed: nil,
            state: "unsupported", source: nil, reason: "Runtime rejected: the model is not enabled.",
            requestedControls: ["effort": "high", "speed": "fast", "verbosity": "low", "tone": "warm"],
            rejectedControlFamilies: ["effort", "format"], promptGuidanceControls: ["tone": "warm"],
            forwardedControls: ["speed": "fast"], appliedControls: ["verbosity": "low"])
        XCTAssertEqual(controls.lineTexts, [
            "Runtime: Identity not recorded in this response",
            "Model: openai/gpt-6-astra · not supported by the runtime",
            "Runtime rejected: the model is not enabled.",
            "Rejected: effort high",
            "Forwarded — not confirmed: speed fast",
            "Prompt guidance: tone warm",
            "Applied: verbosity low",
            "Rejected: format",
            "Activity: not recorded for this turn",
        ])
        XCTAssertNil(controls.lines[2].label, "the reason is a note, not a labeled row")
        XCTAssertEqual(controls.summary, "Run details · runtime not recorded · model unsupported · 4 unverified · 2 rejected")
        XCTAssertEqual(controls.attention, "Model not supported · 2 settings not used", "one problem never hides another")
        func attention(state: String?, rejected: [String]) -> String? {
            ChatRunDetails.build(identity: nil, requested: nil, desired: "openai/gpt-6-astra", forwarded: nil, confirmed: nil,
                                 state: state, source: nil, reason: nil, rejectedControlFamilies: rejected).attention
        }
        XCTAssertEqual(attention(state: "failed", rejected: []), "Model not applied")
        XCTAssertEqual(attention(state: "applied", rejected: ["effort"]), "1 setting not used")
        XCTAssertEqual(attention(state: "applied", rejected: ["effort", "speed"]), "2 settings not used")
    }

    func testRuntimeIdentitySeparatesReportsFromSelectedModelsAndSurvivesHistory() throws {
        let identity = ChatRuntimeIdentity(schemaVersion: 1, harness: "claude", version: "2.1.280", model: "claude-opus-5-5")
        let metadata = ChatTurnResponseMetadata(harness: "claude", desiredModel: "anthropic/opus", runtimeIdentity: identity)
        let restored = try JSONDecoder().decode(ChatTurnResponseMetadata.self, from: JSONEncoder().encode(metadata))
        XCTAssertEqual(restored.runtimeIdentity, identity)
        XCTAssertEqual(restored.desiredModel, "anthropic/opus")
        XCTAssertNil(ChatRuntimeIdentity.decode(["schemaVersion": 99, "harness": "claude", "model": "forged"]))
        let wire = #"{"kind":"done","responseMetadata":{"harness":"claude","desiredModel":"anthropic/opus","runtimeIdentity":{"schemaVersion":1,"harness":"claude","version":"2.1.280","model":"claude-opus-5-5"}}}"#
        guard case .done(_, _, _, _, _, _, _, _, _, _, _, _, _, _, _, let reported)? = StreamEvent.decode(wire) else {
            return XCTFail("Expected done identity")
        }
        XCTAssertEqual(reported, identity)
        guard case .runtimeIdentity(let live)? = StreamEvent.decode(wire.replacingOccurrences(of: "\"done\"", with: "\"response_metadata\"")) else {
            return XCTFail("Expected live runtime identity")
        }
        XCTAssertEqual(live, reported)
    }

    private actor Gate {
        private var opened = false
        private var waiters: [CheckedContinuation<Void, Never>] = []

        func open() {
            opened = true
            for waiter in waiters { waiter.resume() }
            waiters.removeAll()
        }

        func wait() async {
            if opened { return }
            await withCheckedContinuation { waiters.append($0) }
        }
    }

    private actor EventLog {
        private var events: [String] = []

        func append(_ event: String) {
            events.append(event)
        }

        func snapshot() -> [String] {
            events
        }
    }

    func testSupportedWireValuesStayStable() {
        XCTAssertEqual(ChatThinkingEffort.allCases.map(\.rawValue), ["low", "medium", "high"])
        XCTAssertEqual(ChatResponseSpeed.allCases.map(\.rawValue), ["fast", "balanced", "careful"])
        XCTAssertEqual(ChatModelOverrideScope.nextMessage.rawValue, "next-message")
        XCTAssertEqual(ChatModelOverrideScope.runtimeDefault.rawValue, "runtime-default")
    }

    func testInventoryProvenanceCopyCoversEveryContractState() {
        let expected = [
            "live": "Live inventory",
            "cached": "Cached inventory",
            "fallback": "Inventory unavailable",
            "runtime-managed": "Runtime-managed inventory",
            "unavailable": "Inventory unavailable",
        ]

        for (provenance, label) in expected {
            XCTAssertEqual(
                ChatModelInventoryProvenancePresentation.label(for: provenance),
                label
            )
        }
        XCTAssertEqual(
            ChatModelInventoryProvenancePresentation.label(for: nil),
            "Loading inventory…"
        )
        XCTAssertEqual(
            ChatModelInventoryProvenancePresentation.label(for: "future-state"),
            "Inventory unavailable"
        )
    }

    func testChangedModelScopeMasksPriorInventoryButSameScopeRefreshDoesNot() {
        let first = ChatModelRequestTarget(
            familiarId: "sage",
            sessionId: "session-1",
            runtimeIdentity: "harness:hermes|runtime:local:/repo",
            bindingScope: "hermes:local:bare"
        )
        let changedRuntime = ChatModelRequestTarget(
            familiarId: "sage",
            sessionId: "session-1",
            runtimeIdentity: "harness:hermes|runtime:ssh:build:/repo",
            bindingScope: "hermes:ssh:build:/repo:bare"
        )
        let second = ChatModelRequestTarget(
            familiarId: "sage",
            sessionId: "session-2",
            runtimeIdentity: "harness:hermes|runtime:ssh:build:/repo",
            bindingScope: "hermes:ssh:build:/repo:bare"
        )
        var presentation = ChatModelPresentationScope()

        XCTAssertFalse(presentation.isCurrent(for: first))
        XCTAssertTrue(presentation.beginLoading(for: first))
        XCTAssertTrue(presentation.isCurrent(for: first))
        XCTAssertTrue(presentation.canApplyResponse(for: first, currentTarget: first))
        XCTAssertFalse(
            presentation.beginLoading(for: first),
            "same-scope refresh should keep stable inventory while loading"
        )
        XCTAssertFalse(presentation.isCurrent(for: second))
        XCTAssertFalse(
            presentation.canApplyResponse(for: first, currentTarget: changedRuntime),
            "a late response from the prior runtime must not overwrite the new scope"
        )
        XCTAssertTrue(
            presentation.beginLoading(for: changedRuntime),
            "changed runtime scope must synchronously mask prior inventory"
        )
        XCTAssertFalse(presentation.isCurrent(for: second))
        XCTAssertFalse(
            presentation.canApplyResponse(for: changedRuntime, currentTarget: second),
            "a late response from the prior session must not overwrite the new scope"
        )
        XCTAssertTrue(
            presentation.beginLoading(for: second),
            "changed session scope must synchronously mask prior inventory"
        )
    }

    func testResponseBindingScopeRekeysSameFamiliarSessionHarnessForProfileChange() {
        let bareLocal = ChatModelRequestTarget(
            familiarId: "sage",
            sessionId: "session-1",
            runtimeIdentity: "harness:hermes|runtime:local:/repo",
            bindingScope: "hermes:local:bare"
        )
        let profileLocal = bareLocal.withBindingScope("hermes:local:profile:research")
        var presentation = ChatModelPresentationScope()

        XCTAssertTrue(presentation.beginLoading(for: bareLocal))
        let responseTarget = presentation.rekeyForResponse(
            for: bareLocal,
            currentTarget: bareLocal,
            bindingScope: "hermes:local:profile:research"
        )

        XCTAssertEqual(responseTarget, profileLocal)
        XCTAssertFalse(presentation.isCurrent(for: bareLocal))
        XCTAssertTrue(presentation.isCurrent(for: profileLocal))
        XCTAssertFalse(
            presentation.canApplyResponse(for: bareLocal, currentTarget: profileLocal),
            "a late bare-local response must not overwrite a profile-scoped inventory"
        )
    }

    func testSessionAndModelStateDecodeConcreteRuntimeBindingIdentity() throws {
        let sessionData = try XCTUnwrap(
            #"""
            {"id":"session-1","title":"Chat","harness":"hermes","runtime":"ssh:build:/repo"}
            """#.data(using: .utf8)
        )
        let session = try JSONDecoder().decode(SessionRow.self, from: sessionData)
        XCTAssertEqual(session.runtime, "ssh:build:/repo")

        let responseData = try XCTUnwrap(
            #"""
            {
              "ok": true,
              "state": {
                "familiarId": "sage",
                "harness": "hermes",
                "runtime": "local:/repo",
                "effectiveModel": "",
                "source": "runtime-default"
              },
              "bindingScope": "[\"hermes\",\"local\",\"local:/repo\",\"profile:research\"]"
            }
            """#.data(using: .utf8)
        )
        let response = try JSONDecoder().decode(ChatModelStateResponse.self, from: responseData)
        XCTAssertEqual(
            response.presentationBindingScope,
            "[\"hermes\",\"local\",\"local:/repo\",\"profile:research\"]"
        )
    }

    func testSendBodyEncodesResponseControls() throws {
        let body = CaveClient.SendBody(
            familiarId: "nyx",
            prompt: "Review the branch",
            sessionId: nil,
            projectRoot: "/repos/cave",
            attachments: nil,
            runId: "run-1",
            reasoningEffort: .medium,
            responseSpeed: .careful,
            modelControls: ["reasoning": "medium"],
            modelOverride: "anthropic/claude-opus-4-6",
            modelOverrideScope: .session
        )

        let data = try JSONEncoder().encode(body)
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])

        XCTAssertEqual(json["reasoningEffort"] as? String, "medium")
        XCTAssertEqual(json["responseSpeed"] as? String, "careful")
        XCTAssertEqual(json["modelControls"] as? [String: String], ["reasoning": "medium"])
        XCTAssertEqual(json["projectRoot"] as? String, "/repos/cave")
        XCTAssertNil(json["sessionId"])
        XCTAssertEqual(json["modelOverride"] as? String, "anthropic/claude-opus-4-6")
        XCTAssertEqual(json["modelOverrideScope"] as? String, "session")
    }

    @MainActor
    func testPendingModelOverridePersistsWithItsThread() {
        let thread = ChatThread(title: "New Nyx chat", familiarIds: ["nyx"])
        thread.pendingModelOverride = "anthropic/claude-opus-4-6"

        let restored = ChatThread(snapshot: thread.snapshot)

        XCTAssertEqual(restored.pendingModelOverride, "anthropic/claude-opus-4-6")
    }

    @MainActor
    func testQueuedTurnPersistsItsModelScope() throws {
        let thread = ChatThread(
            title: "Nyx chat",
            familiarIds: ["nyx"],
            sessionIds: ["nyx": "session-1"]
        )
        thread.enqueue(
            "Review the branch",
            modelOverride: "anthropic/claude-opus-4-6",
            modelOverrideScope: .nextMessage
        )

        let restored = ChatThread(snapshot: thread.snapshot)
        let queued = try XCTUnwrap(restored.messages.first)

        XCTAssertEqual(queued.modelOverride, "anthropic/claude-opus-4-6")
        XCTAssertEqual(queued.modelOverrideScope, .nextMessage)
    }

    @MainActor
    func testQueuedRuntimeDefaultIntentPersistsWithoutAModelOverride() throws {
        let thread = ChatThread(
            title: "Grok chat",
            familiarIds: ["grok"],
            sessionIds: ["grok": "session-1"]
        )
        thread.enqueue(
            "Review the branch",
            modelOverrideScope: .runtimeDefault
        )

        let restored = ChatThread(snapshot: thread.snapshot)
        let queued = try XCTUnwrap(restored.messages.first)

        XCTAssertNil(queued.modelOverride)
        XCTAssertEqual(queued.modelOverrideScope, .runtimeDefault)
    }

    func testServerReloadRestoresTurnControlsForRetry() throws {
        let data = try XCTUnwrap(
            """
            {
              "id": "turn-1",
              "role": "user",
              "text": "Review the branch",
              "reasoningEffort": "medium",
              "responseSpeed": "careful",
              "modelControls": {"reasoning":"medium"},
              "modelOverride": "anthropic/claude-opus-4-6",
              "responseMetadata": {
                "retryModel": "anthropic/claude-sonnet-4-6",
                "requestedControls": {"reasoning":"medium"},
                "appliedControls": {"reasoning":"medium"}
              }
            }
            """.data(using: .utf8)
        )
        let turn = try JSONDecoder().decode(ChatTurn.self, from: data)

        let restored = DisplayMessage.restored(from: turn, familiarId: "nyx")

        XCTAssertEqual(restored.reasoningEffort, .medium)
        XCTAssertEqual(restored.responseSpeed, .careful)
        XCTAssertEqual(restored.modelControls, ["reasoning": "medium"])
        XCTAssertEqual(restored.requestedControls, ["reasoning": "medium"])
        XCTAssertEqual(restored.appliedControls, ["reasoning": "medium"])
        XCTAssertEqual(restored.modelOverride, "anthropic/claude-sonnet-4-6")
        XCTAssertEqual(restored.retryModel(for: "nyx"), "anthropic/claude-sonnet-4-6")
    }

    func testHistoryRestorationBindsAssistantRetryModelToPrecedingUserTurn() throws {
        let data = try XCTUnwrap(
            """
            [
              {"id":"user-1","role":"user","text":"Review the branch","modelControls":{"reasoning":"high"}},
              {"id":"assistant-1","role":"assistant","text":"Done","responseMetadata":{"retryModel":"openai/gpt-5.6-sol","requestedControls":{"reasoning":"high"},"promptGuidanceControls":{"reasoning":"high"},"rejectedControlFamilies":["verbosity"]}}
            ]
            """.data(using: .utf8)
        )
        let turns = try JSONDecoder().decode([ChatTurn].self, from: data)
        let messages = DisplayMessage.restoredTranscript(from: turns, familiarId: "nyx")

        XCTAssertEqual(messages[0].retryModel(for: "nyx"), "openai/gpt-5.6-sol")
        XCTAssertEqual(messages[1].requestedControls, ["reasoning": "high"])
        XCTAssertEqual(messages[1].promptGuidanceControls, ["reasoning": "high"])
        XCTAssertEqual(messages[1].rejectedControlFamilies, ["verbosity"])
    }

    func testServerReloadRestoresRuntimeDefaultScopeForRetry() throws {
        let data = try XCTUnwrap(
            """
            {
              "id": "turn-1",
              "role": "user",
              "text": "Review the branch",
              "modelControls": {"reasoning":"high"},
              "modelOverrideScope": "runtime-default"
            }
            """.data(using: .utf8)
        )
        let turn = try JSONDecoder().decode(ChatTurn.self, from: data)
        let restored = DisplayMessage.restored(from: turn, familiarId: "grok")
        let binding = ChatModelTurnBinding.resolveRetry(
            retryModel: restored.retryModel(for: "grok"),
            originalScope: restored.modelOverrideScope
        )

        XCTAssertEqual(restored.modelControls, ["reasoning": "high"])
        XCTAssertEqual(binding.modelOverride, "")
        XCTAssertEqual(binding.scope, .nextMessage)
    }

    func testDuplicatingTurnPreservesRetryControls() {
        let original = DisplayMessage(
            role: .user,
            familiarId: nil,
            text: "Review the branch",
            attachmentDataUrls: ["data:image/png;base64,AAAA"],
            reasoningEffort: .medium,
            responseSpeed: .careful,
            modelOverride: "anthropic/claude-opus-4-6",
            modelOverridesByFamiliar: [
                "nyx": "anthropic/claude-opus-4-6",
                "milo": "openai/gpt-5.6-sol",
            ],
            modelOverrideScope: .nextMessage
        )

        let copied = DisplayMessage.duplicate(of: original)

        XCTAssertNotEqual(copied.id, original.id)
        XCTAssertEqual(copied.reasoningEffort, .medium)
        XCTAssertEqual(copied.responseSpeed, .careful)
        XCTAssertEqual(copied.modelOverride, "anthropic/claude-opus-4-6")
        XCTAssertEqual(copied.retryModel(for: "milo"), "openai/gpt-5.6-sol")
        XCTAssertEqual(copied.modelOverrideScope, .nextMessage)
    }

    func testDoneMetadataCarriesTheHonestRetryModel() throws {
        let event = try XCTUnwrap(StreamEvent.decode(
            """
            {"kind":"done","isError":false,"sessionId":"session-1",
             "responseMetadata":{"requestedModel":"","desiredModel":"","forwardedModel":"gpt-5.6-sol","modelSource":"runtime-default","modelApplicationState":"saved","modelApplicationReason":"Using the runtime default.","retryModel":"openai/gpt-5.6-sol","requestedControls":{"reasoning":"medium"},"forwardedControls":{"reasoning":"medium"},"appliedControls":{"reasoning":"medium"}}}
            """
        ))

        guard case .done(let isError, let sessionId, let requestedModel, let desiredModel, let forwardedModel, let confirmedModel, let modelSource, let modelApplicationState, let modelApplicationReason, let retryModel, let requestedControls, let forwardedControls, let promptGuidanceControls, let appliedControls, let rejectedControlFamilies, let runtimeIdentity) = event else {
            return XCTFail("expected done event")
        }
        XCTAssertFalse(isError)
        XCTAssertEqual(sessionId, "session-1")
        XCTAssertEqual(requestedModel, "")
        XCTAssertEqual(desiredModel, "")
        XCTAssertEqual(forwardedModel, "gpt-5.6-sol")
        XCTAssertNil(confirmedModel)
        XCTAssertNil(runtimeIdentity)
        XCTAssertEqual(modelSource, "runtime-default")
        XCTAssertEqual(modelApplicationState, "saved")
        XCTAssertEqual(modelApplicationReason, "Using the runtime default.")
        XCTAssertEqual(retryModel, "openai/gpt-5.6-sol")
        XCTAssertEqual(requestedControls, ["reasoning": "medium"])
        XCTAssertEqual(forwardedControls, ["reasoning": "medium"])
        XCTAssertNil(promptGuidanceControls)
        XCTAssertEqual(appliedControls, ["reasoning": "medium"])
        XCTAssertNil(rejectedControlFamilies)
    }

    func testGroupTurnRetainsOneRetryModelPerFamiliar() {
        var message = DisplayMessage(role: .user, familiarId: nil, text: "Review this")

        message.recordRetryModel("anthropic/claude-opus-4-6", for: "nyx")
        message.recordRetryModel("openai/gpt-5.6-sol", for: "milo")

        XCTAssertEqual(message.retryModel(for: "nyx"), "anthropic/claude-opus-4-6")
        XCTAssertEqual(message.retryModel(for: "milo"), "openai/gpt-5.6-sol")
    }

    func testDelayedExistingSessionPatchStillBindsImmediateTurn() {
        let confirmed = ChatModelState(
            familiarId: "nyx",
            harness: "claude",
            runtime: nil,
            effectiveModel: "anthropic/claude-sonnet-4-5",
            source: "session",
            applicationState: nil,
            reason: nil
        )

        let binding = ChatModelTurnBinding.resolve(
            pendingModel: "anthropic/claude-opus-4-6",
            confirmedState: confirmed,
            hasSession: true
        )

        XCTAssertEqual(binding.modelOverride, "anthropic/claude-opus-4-6")
        XCTAssertEqual(binding.scope, .nextMessage)
    }

    func testConfirmedSessionModelBindsSubsequentTurnsAndRetries() {
        let confirmed = ChatModelState(
            familiarId: "nyx",
            harness: "claude",
            runtime: nil,
            effectiveModel: "anthropic/claude-opus-4-6",
            source: "session",
            applicationState: nil,
            reason: nil
        )

        let binding = ChatModelTurnBinding.resolve(
            pendingModel: nil,
            confirmedState: confirmed,
            hasSession: true
        )

        XCTAssertEqual(binding.modelOverride, "anthropic/claude-opus-4-6")
        XCTAssertEqual(binding.scope, .nextMessage)
    }

    func testPreSessionModelPersistsAsSessionIntent() {
        let binding = ChatModelTurnBinding.resolve(
            pendingModel: "anthropic/claude-opus-4-6",
            confirmedState: nil,
            hasSession: false
        )

        XCTAssertEqual(binding.modelOverride, "anthropic/claude-opus-4-6")
        XCTAssertEqual(binding.scope, .session)
    }

    func testPendingModelClearsOnlyAfterMatchingSessionConfirmation() {
        let pending = "anthropic/claude-opus-4-6"
        let inherited = ChatModelState(
            familiarId: "nyx",
            harness: "claude",
            runtime: nil,
            effectiveModel: pending,
            source: "familiar-default",
            applicationState: nil,
            reason: nil
        )
        let staleSession = ChatModelState(
            familiarId: "nyx",
            harness: "claude",
            runtime: nil,
            effectiveModel: "anthropic/claude-sonnet-4-5",
            source: "session",
            applicationState: nil,
            reason: nil
        )
        let confirmedSession = ChatModelState(
            familiarId: "nyx",
            harness: "claude",
            runtime: nil,
            effectiveModel: pending,
            source: "session",
            applicationState: nil,
            reason: nil
        )

        XCTAssertFalse(ChatModelTurnBinding.shouldClearPending(
            pending,
            confirmedState: inherited,
            hasSession: true
        ))
        XCTAssertFalse(ChatModelTurnBinding.shouldClearPending(
            pending,
            confirmedState: staleSession,
            hasSession: true
        ))
        XCTAssertFalse(ChatModelTurnBinding.shouldClearPending(
            pending,
            confirmedState: confirmedSession,
            hasSession: false
        ))
        XCTAssertTrue(ChatModelTurnBinding.shouldClearPending(
            pending,
            confirmedState: confirmedSession,
            hasSession: true
        ))
    }

    func testRuntimeDefaultClearHasNoTurnOverrideAndClearsAfterConfirmation() {
        let confirmedRuntimeDefault = ChatModelState(
            familiarId: "grok",
            harness: "grok",
            runtime: nil,
            effectiveModel: "",
            source: "runtime-default",
            applicationState: nil,
            reason: nil
        )
        let staleSession = ChatModelState(
            familiarId: "grok",
            harness: "grok",
            runtime: nil,
            effectiveModel: "xai/grok-4",
            source: "session",
            applicationState: nil,
            reason: nil
        )

        let binding = ChatModelTurnBinding.resolve(
            pendingModel: "",
            confirmedState: staleSession,
            hasSession: true
        )

        XCTAssertNil(binding.modelOverride)
        XCTAssertEqual(binding.scope, .runtimeDefault,
                       "clear followed immediately by send must carry an explicit runtime-default intent")
        XCTAssertFalse(ChatModelTurnBinding.shouldClearPending(
            "",
            confirmedState: staleSession,
            hasSession: true
        ))
        XCTAssertTrue(ChatModelTurnBinding.shouldClearPending(
            "",
            confirmedState: confirmedRuntimeDefault,
            hasSession: true
        ))
    }

    func testForwardedPendingRuntimeDefaultKeepsExplicitTurnIntent() {
        let binding = ChatModelTurnBinding.resolve(
            pendingModel: "",
            confirmedState: nil,
            hasSession: false
        )

        XCTAssertNil(binding.modelOverride)
        XCTAssertEqual(binding.scope, .runtimeDefault)
    }

    func testRetryBindingUsesAnHonestModelWithoutChangingSessionIntent() {
        let binding = ChatModelTurnBinding.resolveRetry(
            retryModel: " openai/gpt-5.6-sol ",
            originalScope: .runtimeDefault
        )

        XCTAssertEqual(binding.modelOverride, "openai/gpt-5.6-sol")
        XCTAssertEqual(binding.scope, .nextMessage)
    }

    func testRetryBindingUsesOneTurnRuntimeDefaultWithoutChangingSessionIntent() {
        let binding = ChatModelTurnBinding.resolveRetry(
            retryModel: nil,
            originalScope: .runtimeDefault
        )

        XCTAssertEqual(binding.modelOverride, "")
        XCTAssertEqual(binding.scope, .nextMessage)
    }

    func testRetryBindingDoesNotInventIntentForAnUnselectedTurn() {
        let binding = ChatModelTurnBinding.resolveRetry(
            retryModel: nil,
            originalScope: nil
        )

        XCTAssertNil(binding.modelOverride)
        XCTAssertNil(binding.scope)
    }

    func testPluginReconciliationPermitsOnlyAnAppliedMatchingCatalog() {
        XCTAssertTrue(
            MarketplacePluginMutationReconciliation.isConfirmed(
                .applied, installed: true, expectedInstalled: true))
    }

    func testPluginReconciliationRejectsUnconfirmedCatalogStates() {
        XCTAssertFalse(
            MarketplacePluginMutationReconciliation.isConfirmed(
                .superseded, installed: true, expectedInstalled: true))
        XCTAssertFalse(
            MarketplacePluginMutationReconciliation.isConfirmed(
                .failed, installed: true, expectedInstalled: true))
        XCTAssertFalse(
            MarketplacePluginMutationReconciliation.isConfirmed(
                .applied, installed: nil, expectedInstalled: true))
        XCTAssertFalse(
            MarketplacePluginMutationReconciliation.isConfirmed(
                .applied, installed: false, expectedInstalled: true))
    }

    func testPluginTransportFailureCanBeConfirmedByMatchingCatalog() {
        XCTAssertEqual(
            MarketplacePluginMutationReconciliation.disposition(
                mutationFailed: true,
                catalogOutcome: .applied,
                installed: true,
                expectedInstalled: true
            ),
            .confirmed
        )
    }

    func testPluginTransportFailureWithUnchangedCatalogRemainsFailed() {
        XCTAssertEqual(
            MarketplacePluginMutationReconciliation.disposition(
                mutationFailed: true,
                catalogOutcome: .applied,
                installed: false,
                expectedInstalled: true
            ),
            .mutationFailed
        )
    }

    func testPluginRefreshFailureNeverConfirmsMutation() {
        XCTAssertEqual(
            MarketplacePluginMutationReconciliation.disposition(
                mutationFailed: false,
                catalogOutcome: .failed,
                installed: true,
                expectedInstalled: true
            ),
            .refreshFailed
        )
        XCTAssertEqual(
            MarketplacePluginMutationReconciliation.disposition(
                mutationFailed: true,
                catalogOutcome: .failed,
                installed: true,
                expectedInstalled: true
            ),
            .refreshFailed
        )
    }

    func testModelRequestCoordinatorRejectsOlderGetAfterMutationBegins() throws {
        var coordinator = ChatModelRequestCoordinator()
        let target = ChatModelRequestTarget(familiarId: "nyx", sessionId: "session-1")
        let get = try XCTUnwrap(coordinator.beginLoad(for: target))
        _ = coordinator.beginMutation(for: target)

        XCTAssertFalse(coordinator.canApplyLoad(get, for: target))
    }

    func testModelRequestCoordinatorRejectsGetWhileMutationIsInFlight() {
        var coordinator = ChatModelRequestCoordinator()
        let target = ChatModelRequestTarget(familiarId: "nyx", sessionId: "session-1")
        _ = coordinator.beginMutation(for: target)

        XCTAssertNil(coordinator.beginLoad(for: target))
    }

    func testModelRequestCoordinatorDrainsNewestSuppressedLoadAfterLatestMutation() throws {
        var coordinator = ChatModelRequestCoordinator()
        let target = ChatModelRequestTarget(familiarId: "nyx", sessionId: "session-1")
        let mutation = coordinator.beginMutation(for: target)
        let firstSuppressed = ChatModelRequestTarget(familiarId: "nyx", sessionId: "session-2")
        let newestSuppressed = ChatModelRequestTarget(familiarId: "nyx", sessionId: "session-3")

        XCTAssertNil(coordinator.beginLoad(for: firstSuppressed))
        XCTAssertNil(coordinator.beginLoad(for: newestSuppressed))

        let drained = try XCTUnwrap(coordinator.finishMutation(mutation))
        XCTAssertEqual(drained, newestSuppressed)
        let finalLoad = try XCTUnwrap(coordinator.beginLoad(for: drained))
        XCTAssertTrue(coordinator.canApplyLoad(finalLoad, for: drained))
        XCTAssertFalse(coordinator.canApplyLoad(finalLoad, for: target))
    }

    func testOlderMutationFinishCannotUnlockOrDrainNewerMutation() {
        var coordinator = ChatModelRequestCoordinator()
        let firstTarget = ChatModelRequestTarget(familiarId: "nyx", sessionId: "session-1")
        let latestTarget = ChatModelRequestTarget(familiarId: "nyx", sessionId: "session-2")
        let suppressedTarget = ChatModelRequestTarget(familiarId: "nyx", sessionId: "session-3")
        let first = coordinator.beginMutation(for: firstTarget)
        let latest = coordinator.beginMutation(for: latestTarget)
        XCTAssertNil(coordinator.beginLoad(for: suppressedTarget))

        XCTAssertNil(coordinator.finishMutation(first))
        XCTAssertTrue(coordinator.canApplyMutation(latest, for: latestTarget))
        XCTAssertEqual(coordinator.finishMutation(latest), suppressedTarget)
    }

    func testNewerOfflineIntentSilencesOlderMutationFinish() {
        var coordinator = ChatModelRequestCoordinator()
        let target = ChatModelRequestTarget(familiarId: "nyx", sessionId: "session-1")
        let mutation = coordinator.beginMutation(for: target)

        coordinator.beginIntent(for: target)

        XCTAssertNil(coordinator.finishMutation(mutation))
        XCTAssertNotNil(coordinator.beginLoad(for: target))
    }

    func testSupersededFinalReconciliationIsSilent() throws {
        let target = ChatModelRequestTarget(familiarId: "nyx", sessionId: "session-1")

        var supersededByLoad = ChatModelRequestCoordinator()
        let staleLoad = try XCTUnwrap(supersededByLoad.beginLoad(for: target))
        _ = try XCTUnwrap(supersededByLoad.beginLoad(for: target))
        XCTAssertEqual(
            supersededByLoad.reconciliationOutcome(for: staleLoad, currentTarget: target, failed: false),
            .superseded)

        var supersededByMutation = ChatModelRequestCoordinator()
        let finalLoad = try XCTUnwrap(supersededByMutation.beginLoad(for: target))
        _ = supersededByMutation.beginMutation(for: target)
        XCTAssertEqual(
            supersededByMutation.reconciliationOutcome(
                for: finalLoad, currentTarget: target, failed: false),
            .superseded)
        XCTAssertEqual(ChatModelReconciliationOutcome.superseded.messageDisposition, .none)
    }

    @MainActor
    func testModelMutationQueueRunsSelectionsInNetworkOrder() async {
        let queue = ChatModelMutationQueue()
        let log = EventLog()
        let firstStarted = Gate()
        let releaseFirst = Gate()

        let first = queue.enqueue {
            await log.append("A started")
            await firstStarted.open()
            await releaseFirst.wait()
            await log.append("A completed")
        }
        await firstStarted.wait()

        let second = queue.enqueue {
            await log.append("B started")
            await log.append("B completed")
        }
        let whileFirstRuns = await log.snapshot()
        XCTAssertEqual(whileFirstRuns, ["A started"])

        await releaseFirst.open()
        await first.value
        await second.value
        let completionOrder = await log.snapshot()
        XCTAssertEqual(completionOrder, ["A started", "A completed", "B started", "B completed"])
    }
}
