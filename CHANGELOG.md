# [15.1.0](https://github.com/cubicecho/telos/compare/v15.0.0...v15.1.0) (2026-12-11)


### Features

* tidy AI settings and fold the sidebar ([3a60f82](https://github.com/cubicecho/telos/commit/3a60f82a8c901b16ce8a5204a2bd2f852f3ab0ad))

# [15.0.0](https://github.com/cubicecho/telos/compare/v14.0.0...v15.0.0) (2026-12-11)


* feat!: replace agents with one AI config and lane prompts ([d366ded](https://github.com/cubicecho/telos/commit/d366dedadb2302a1e2f87b05e2a4492b3fbe6770))


### BREAKING CHANGES

* the agents and agent_defaults tables and their API are gone (Agent, agents,
agentDefaults, setAgentDefaults*, setAgentApiKey, agentRoster, Lane.agentId, Run.agent,
Agent.enabled), as is the MCP door's agents tool. Use aiConfig, setAiConfig, setAiConfigApiKey and
Lane.promptId. agentInstructions and setAgentInstructions are now basePrompt and setBasePrompt; the
claim carries ai { config prompt mcpServers mcpNotices } and assignment.basePrompt; accountSpend
groups byModel instead of byAgent. Settings -> Agents links open Settings -> AI.

# [14.0.0](https://github.com/cubicecho/telos/compare/v13.1.0...v14.0.0) (2026-12-11)


* feat!: remove following GitHub projects ([b7878d6](https://github.com/cubicecho/telos/commit/b7878d683f6d421ace4cd1826e0a3f1d9c9fd367))


### BREAKING CHANGES

* setGithubToken, removeGithubConnection, followGithubProject, syncProject,
githubConnection, githubProjects and githubFields are gone, as are the github* fields on Project, Lane
and Todo, Lane.retiredAt, and the GITHUB_API_URL setting. Followed projects become ordinary projects.

# [13.1.0](https://github.com/cubicecho/telos/compare/v13.0.0...v13.1.0) (2026-12-10)


### Bug Fixes

* load the GitHub client without generated code at runtime ([7462a71](https://github.com/cubicecho/telos/commit/7462a71a57ec1cf984c20456e6af0eacbe691b7e))


### Features

* follow a GitHub project from the app (F8) ([7be34e8](https://github.com/cubicecho/telos/commit/7be34e8e10b03f05f92375eaba0907486b5db4a5))
* follow a GitHub project, and pull it into lanes and todos (F5) ([2924f02](https://github.com/cubicecho/telos/commit/2924f027ba55e47fc2a339cbd5a98d8efa3f8ac9))
* keep a followed project's board GitHub's alone, for now (F7) ([f5677db](https://github.com/cubicecho/telos/commit/f5677db0b1ab3e6dc78aabffe70df514447cffc9))
* keep followed projects in step with GitHub (F6) ([24253e5](https://github.com/cubicecho/telos/commit/24253e5c019f50ca9d51568e574d556eb6311dd4))
* let an account connect to GitHub with a classic token (A9) ([f5390e7](https://github.com/cubicecho/telos/commit/f5390e7e5cb97c5e179e5619270cacac0bd97ebe))
* name GitHub as the actor of changes pulled from it (A11) ([6a47645](https://github.com/cubicecho/telos/commit/6a4764526f85232a32a08bc9432c73dba1afd101))
* offer nothing GitHub owns in the list and the todo dialog (F9) ([1a9ce98](https://github.com/cubicecho/telos/commit/1a9ce98804b589c3b044e7be812cb3d1ac725a9c))
* read GitHub projects through typed operations (F4) ([5dafd08](https://github.com/cubicecho/telos/commit/5dafd08dd912b800d718d149d09fa5731884f791))
* tie projects, lanes and todos to GitHub, and list what to follow (A10) ([8a9df8f](https://github.com/cubicecho/telos/commit/8a9df8f1b34f5a688bf3b850ebc34660e89e755d))

# [13.0.0](https://github.com/cubicecho/telos/compare/v12.2.0...v13.0.0) (2026-12-09)


* feat!: drop the oidc_settings table and its boot move ([73f0601](https://github.com/cubicecho/telos/commit/73f0601d667afb6b2f4f54bedf7b2b5869d9c780))


### BREAKING CHANGES

* an instance upgrading from before 12.0.0 must start a
12.x release once first, or pair its provider again after upgrading.
Providers set by OIDC_* are not affected.

# [12.2.0](https://github.com/cubicecho/telos/compare/v12.1.1...v12.2.0) (2026-12-05)


### Features

* move MCP onto the SDK v2 through cubicecho's MCP libs ([8bc963c](https://github.com/cubicecho/telos/commit/8bc963cef1a3d3cdc3da9faa1701f7672ea3f36c))

## [12.1.1](https://github.com/cubicecho/telos/compare/v12.1.0...v12.1.1) (2026-12-04)


### Bug Fixes

* **runner:** tell a run its todo's id ([fd05b36](https://github.com/cubicecho/telos/commit/fd05b36e1d7d834ef1097fadff8989caae77beab))

# [12.1.0](https://github.com/cubicecho/telos/compare/v12.0.0...v12.1.0) (2026-12-04)


### Bug Fixes

* **runner:** offer a remote agent no record_artifact of the runner's ([129e6ef](https://github.com/cubicecho/telos/commit/129e6ef8a3bfe52339972ea9d73b2337888eecef))


### Features

* **app:** mark a run's unseen claims as its agent's word ([4fac3b9](https://github.com/cubicecho/telos/commit/4fac3b9a677c9ca0dbb1b6337fd0b3b6d692943b))
* **runner:** point the loop at the door's record_artifact ([644ed67](https://github.com/cubicecho/telos/commit/644ed67268b9543d8452814e519207b52309df20))
* **server:** let a run record what it made through the door's record_artifact ([ce0c1bb](https://github.com/cubicecho/telos/commit/ce0c1bb8527e609c05d0fd7c86dd84542918d8bf))

# [12.0.0](https://github.com/cubicecho/telos/compare/v11.4.0...v12.0.0) (2026-11-29)


* feat!: sign in through providers kept by the OIDC pairing plugin ([17ca82b](https://github.com/cubicecho/telos/commit/17ca82b321d564769891d0f4e3c1271d758bff6d))


### BREAKING CHANGES

* an OIDC_ISSUER provider's redirect URI is now
<SERVER_URL>/api/auth/sso/callback/oidc instead of
<SERVER_URL>/api/auth/callback/oidc: register the new one at the provider.
OIDC_CLIENT_SECRET is now required with OIDC_ISSUER, since @better-auth/sso
has no public clients, and preflight refuses to start without it.

# [11.4.0](https://github.com/cubicecho/telos/compare/v11.3.2...v11.4.0) (2026-11-20)


### Bug Fixes

* **deps:** update to agent-core 7.1.0 ([b2740c9](https://github.com/cubicecho/telos/commit/b2740c916b5fbc9ce9434bd4a1f65c2c4f57fe58))


### Features

* **agents:** fill an agent from ai-router's model card ([f1fa17d](https://github.com/cubicecho/telos/commit/f1fa17dfe4c0671655ec52d02d28785c25e4fb8a))
* **agents:** inherit the remote agent flag from the account's defaults ([46e0a95](https://github.com/cubicecho/telos/commit/46e0a954f23614d94dfcfbaff21a5d87cb9f2da1))

## [11.3.2](https://github.com/cubicecho/telos/compare/v11.3.1...v11.3.2) (2026-11-20)


### Bug Fixes

* **deps:** update to agent-core 7 and agent-mcp-pool 4 ([ed529eb](https://github.com/cubicecho/telos/commit/ed529eb7bd28d34e00e3ce94b192de6b1157b850))

## [11.3.1](https://github.com/cubicecho/telos/compare/v11.3.0...v11.3.1) (2026-11-11)


### Bug Fixes

* **runner:** end an asked run through its answer, and name tools by the pool ([4955e27](https://github.com/cubicecho/telos/commit/4955e271298415f971752e7618325d2e979e7d1b)), closes [#142](https://github.com/cubicecho/telos/issues/142)
* **server:** list an endpoint's models with agent-core's probeEndpoint ([3ae4b7f](https://github.com/cubicecho/telos/commit/3ae4b7f5ff31d45e7f76b6655e41dffb1e66233d)), closes [#142](https://github.com/cubicecho/telos/issues/142)

# [11.3.0](https://github.com/cubicecho/telos/compare/v11.2.0...v11.3.0) (2026-11-11)


### Features

* **runner:** turn an MCP server's elicitation into the run's question ([4dcf8c5](https://github.com/cubicecho/telos/commit/4dcf8c5188db41275afed1982d64b0bee1b0f373)), closes [#140](https://github.com/cubicecho/telos/issues/140)

# [11.2.0](https://github.com/cubicecho/telos/compare/v11.1.5...v11.2.0) (2026-11-11)


### Features

* let agents and their defaults say whether thinking goes back ([5613b55](https://github.com/cubicecho/telos/commit/5613b55bfa7c9977e75233ff10be0d1d03f22507))

## [11.1.5](https://github.com/cubicecho/telos/compare/v11.1.4...v11.1.5) (2026-11-11)


### Bug Fixes

* **runner:** take a run's artifacts from agent-core's shared collection ([c073f79](https://github.com/cubicecho/telos/commit/c073f79e2f7f2d906a568feeb3b99f42d1e8eb03)), closes [#141](https://github.com/cubicecho/telos/issues/141)

## [11.1.4](https://github.com/cubicecho/telos/compare/v11.1.3...v11.1.4) (2026-11-09)


### Bug Fixes

* **app:** reinstall cubeui tabs for the 40px strip, and drop the touchTarget workaround ([9e52559](https://github.com/cubicecho/telos/commit/9e52559471d0bf3367453942a8cff70a9e449d91)), closes [cubeui#540](https://github.com/cubeui/issues/540) [cubeui#541](https://github.com/cubeui/issues/541)

## [11.1.3](https://github.com/cubicecho/telos/compare/v11.1.2...v11.1.3) (2026-11-07)


### Bug Fixes

* **app:** patch react-native-css so opacity classes resolve on device ([c7bcd3d](https://github.com/cubicecho/telos/commit/c7bcd3ddadea137904cd2d6924589bfd8ed6985b)), closes [cubicecho/cubeui#404](https://github.com/cubicecho/cubeui/issues/404)

## [11.1.2](https://github.com/cubicecho/telos/compare/v11.1.1...v11.1.2) (2026-11-06)


### Bug Fixes

* **app:** use cubeui's meaning tokens for the last two alias colours ([609c9a1](https://github.com/cubicecho/telos/commit/609c9a1be38f8e3d8257ca5906112ca03586ebe9))

## [11.1.1](https://github.com/cubicecho/telos/compare/v11.1.0...v11.1.1) (2026-11-06)


### Bug Fixes

* **app:** draw settings cards as CardLayout with ruled list rows ([fed72f2](https://github.com/cubicecho/telos/commit/fed72f2dcb06a5c10cc665d9ac63b00b43bec6b9))

# [11.1.0](https://github.com/cubicecho/telos/compare/v11.0.0...v11.1.0) (2026-10-29)


### Features

* **app:** mark blocked cards with a red left edge ([057de10](https://github.com/cubicecho/telos/commit/057de1019c45df9e269aa47ef6036f4310c7ba7c))
* **app:** scroll the project body and draw split progress as a bar ([0cae31f](https://github.com/cubicecho/telos/commit/0cae31f851c49e48e83d2ec481769e03df3b4206))

# [11.0.0](https://github.com/cubicecho/telos/compare/v10.1.1...v11.0.0) (2026-10-29)


* feat!: a project's AI is one of four modes ([7689105](https://github.com/cubicecho/telos/commit/76891054eb388184ea24b9c898d08478a26c0cc0))


### BREAKING CHANGES

* setProjectAutoRun and Project.autoRun are gone. Use
setProjectAiMode(projectId, mode: AiMode!) and Project.runMode.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

## [10.1.1](https://github.com/cubicecho/telos/compare/v10.1.0...v10.1.1) (2026-10-28)


### Bug Fixes

* move to drizzle-graphql 19 and drizzle-orm rc.5 ([51b76cf](https://github.com/cubicecho/telos/commit/51b76cf90249846c4f42b0267145283fd9ca7880))

# [10.1.0](https://github.com/cubicecho/telos/compare/v10.0.0...v10.1.0) (2026-10-27)


### Features

* collapse a todo row's actions into one menu ([b541911](https://github.com/cubicecho/telos/commit/b5419114c40bd568aa00b14eba90a9f57f849e5d))

# [10.0.0](https://github.com/cubicecho/telos/compare/v9.1.0...v10.0.0) (2026-10-23)


* feat!: prompts an agent names, under the account's agent instructions ([444f1d2](https://github.com/cubicecho/telos/commit/444f1d25712f57c3c0e037ce7d1dee1fe7c500b8))
* feat(app)!: prompts, and agent instructions in place of context ([2b74bab](https://github.com/cubicecho/telos/commit/2b74bab50ee0371e06a3f8520ab4a84a2c56d92b))
* feat(mcp)!: take context off the door and document prompts ([28c8763](https://github.com/cubicecho/telos/commit/28c87638603c4fcb91aee373cad88a0ce8c450a6))
* feat(runner)!: build a run's system prompt from what people wrote ([317cbee](https://github.com/cubicecho/telos/commit/317cbee18775980ebc1d97a0bebad115cbe31f3b))


### Bug Fixes

* bring the prompts parts together ([03f020a](https://github.com/cubicecho/telos/commit/03f020a507d89dfeac05ca83993d79d83d2c225c))


### Features

* **db:** seed text for agent instructions and prompts ([e28bff1](https://github.com/cubicecho/telos/commit/e28bff1bcd942d06b2133d9dfc5e72dcded1a3c9))


### BREAKING CHANGES

* `User.globalContext`, `globalContext`, `setGlobalContext`,
`Project.context` (and `context` on project inputs), `Agent.systemPrompt`,
and the run assignment's `globalContext` and `projectContext` are removed.
`RunnerAgent.systemPrompt` is now `prompt`.
* the app no longer reads or writes User.globalContext,
setGlobalContext, Project.context or Agent.systemPrompt; it needs the
server's Prompt CRUD, Agent.promptId, User.agentInstructions,
defaultAgentInstructions and setAgentInstructions.
* the MCP tools global_context and set_global_context are
removed, and create_project, update_project and projects no longer take
or return context.
* the runner asks claimRun for `RunAssignment.agentInstructions`
and `RunnerAgent.prompt`, and no longer for `globalContext`, `projectContext`
or `systemPrompt`. It needs a server with the prompts change.

# [9.1.0](https://github.com/cubicecho/telos/compare/v9.0.0...v9.1.0) (2026-10-23)


### Features

* **ai:** let an agent ask a person and wait for the answer ([0e3c30c](https://github.com/cubicecho/telos/commit/0e3c30c868c7486f026ab58aa619ec8139e35ab5)), closes [#115](https://github.com/cubicecho/telos/issues/115)

# [9.0.0](https://github.com/cubicecho/telos/compare/v8.4.0...v9.0.0) (2026-10-23)


* feat!: remove check lanes ([a5089f1](https://github.com/cubicecho/telos/commit/a5089f11988d06858de302d4edb7a4e74bc381d3)), closes [#111](https://github.com/cubicecho/telos/issues/111) [#114](https://github.com/cubicecho/telos/issues/114) [112-#114](https://github.com/112-/issues/114)


### BREAKING CHANGES

* Lane.checkCommand, Lane.checkTimeoutSeconds,
Run.checkCommand, ClaimRun.check, RunnerCheck, CheckResultInput and
RunResultInput.check are removed from the API, and RUNNER_ALLOW_CHECKS is no
longer read. Existing check lanes become lanes with no agent.

# [8.4.0](https://github.com/cubicecho/telos/compare/v8.3.0...v8.4.0) (2026-10-23)


### Features

* **ai:** move the runner's concurrency into an instance run limit ([70b8b52](https://github.com/cubicecho/telos/commit/70b8b52404d5ad4090592404d672e41d8545459d))

# [8.3.0](https://github.com/cubicecho/telos/compare/v8.2.1...v8.3.0) (2026-10-22)


### Features

* **ai:** add a global context and let people edit project context ([9d4e50a](https://github.com/cubicecho/telos/commit/9d4e50a1c3cb352131f3a76fe645a81a8fd1cdea))
* **projects:** add a project prompt handed to agents ([c660f73](https://github.com/cubicecho/telos/commit/c660f7383d635c1f9e87672c73ac739c55f32059))

## [8.2.1](https://github.com/cubicecho/telos/compare/v8.2.0...v8.2.1) (2026-10-21)


### Bug Fixes

* **app:** draw find-a-todo as cubeui's CommandDialog ([5dfc3ea](https://github.com/cubicecho/telos/commit/5dfc3ea36ea777915ea712fc88b0e6c8fd25ad4a)), closes [#120](https://github.com/cubicecho/telos/issues/120)

# [8.2.0](https://github.com/cubicecho/telos/compare/v8.1.0...v8.2.0) (2026-10-20)


### Features

* **sso:** register a device client when pairing with a provider ([edec955](https://github.com/cubicecho/telos/commit/edec955c984d8fd356870240e67c247766bf674d))

# [8.1.0](https://github.com/cubicecho/telos/compare/v8.0.0...v8.1.0) (2026-10-20)


### Features

* **auth:** accept OIDC provider access tokens as a person's bearer ([e674a92](https://github.com/cubicecho/telos/commit/e674a92bf6a26f64bea8587c2ed123ed95e1f5d5))

# [8.0.0](https://github.com/cubicecho/telos/compare/v7.5.0...v8.0.0) (2026-10-19)


* feat!: drop stdio MCP servers; give check lanes RUNNER_ALLOW_CHECKS ([b4821c3](https://github.com/cubicecho/telos/commit/b4821c3052f0391fbf3587dbd5f1cadbc5439c71))


### BREAKING CHANGES

* stdio MCP servers are removed. McpServer.command, args,
cwd and envNames, the matching create/update input fields, and the ENV
McpSecretKind are gone, and url is required. Existing servers without a
URL are deleted by the migration. RUNNER_ALLOW_STDIO is no longer read:
set RUNNER_ALLOW_CHECKS=true to let check lanes run.

# [7.5.0](https://github.com/cubicecho/telos/compare/v7.4.0...v7.5.0) (2026-10-19)


### Features

* **runner:** keep the front of a run's requests the same from todo to todo ([27766c7](https://github.com/cubicecho/telos/commit/27766c71257a15884e82c03bc8d2d693452d4876))
* **runs:** record how much of a run's prompt came from the endpoint's cache ([0d70c74](https://github.com/cubicecho/telos/commit/0d70c74c531af4712db41e65272c768f9a026cd3))

# [7.4.0](https://github.com/cubicecho/telos/compare/v7.3.0...v7.4.0) (2026-10-19)


### Features

* **app:** warn when a lane's reviewer uses the model of the lane it reviews ([3ce5c72](https://github.com/cubicecho/telos/commit/3ce5c72b36fd47c97fa25d7b6c7706a00234bab2))
* **runs:** a lane that reviews work rules on the work, not the worker's report ([459f525](https://github.com/cubicecho/telos/commit/459f52532d4385a598019931677190885be20e90))

# [7.3.0](https://github.com/cubicecho/telos/compare/v7.2.0...v7.3.0) (2026-10-19)


### Bug Fixes

* **runs:** hand a todo sent back the ruling that sent it, not the fixed reason ([36ce225](https://github.com/cubicecho/telos/commit/36ce2254381d9098e1125cb1328f89985f8584ce))


### Features

* **runner:** ask for a structured work report and a ruling per acceptance criterion ([8c0c3f1](https://github.com/cubicecho/telos/commit/8c0c3f112cf6174fb40f47bf3e83ffd75d2536a5))

# [7.2.0](https://github.com/cubicecho/telos/compare/v7.1.0...v7.2.0) (2026-10-19)


### Features

* check lanes that pass or fail on a command's exit code ([c01d21b](https://github.com/cubicecho/telos/commit/c01d21b2720dba2152d4eab42217e9f68f203192)), closes [#106](https://github.com/cubicecho/telos/issues/106)

# [7.1.0](https://github.com/cubicecho/telos/compare/v7.0.0...v7.1.0) (2026-10-18)


### Features

* **app:** add MCP servers from a pasted .mcp.json ([cc1dd83](https://github.com/cubicecho/telos/commit/cc1dd837747ea1ba822288373f8efc18e40c7e03)), closes [#96](https://github.com/cubicecho/telos/issues/96)

# [7.0.0](https://github.com/cubicecho/telos/compare/v6.0.0...v7.0.0) (2026-10-18)


* feat(server)!: serve /graphql with GraphQL Yoga, and live boards over SSE ([80e79dd](https://github.com/cubicecho/telos/commit/80e79ddee643093204d756c35c6050c26b4c4033))


### BREAKING CHANGES

* subscriptions are no longer served over WebSocket
(graphql-transport-ws). A client that subscribes must use GraphQL over SSE on
/graphql (graphql-sse, distinct-connections mode). Unexpected errors now read
"Unexpected error." instead of their original message.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

# [6.0.0](https://github.com/cubicecho/telos/compare/v5.2.0...v6.0.0) (2026-10-18)


* feat(auth)!: sign in by emailed link, provider or local net, as the backend skill says ([a40b65f](https://github.com/cubicecho/telos/commit/a40b65fac93c307c251ff5ca282ede32ab05ba29))


### BREAKING CHANGES

* AUTH_SECRET and JWT_SECRET are now BETTER_AUTH_SECRET.
AUTH_MAGIC_LINK=false is now SECURE_LOCAL_NET=true. EXPOSE_MAGIC_LINK is
gone, and links are no longer written to the server log: set SMTP_URL, pair
an OIDC provider, or use SECURE_LOCAL_NET on a private network. The server
refuses to start while an old name is set. signInMagicLink no longer has a
magicLink field.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

# [5.2.0](https://github.com/cubicecho/telos/compare/v5.1.1...v5.2.0) (2026-10-17)


### Features

* pair with an OIDC provider by pasting a setup URL ([f4bccb4](https://github.com/cubicecho/telos/commit/f4bccb43ffbd4d1c739d67f474cd1755a00ce588)), closes [#90](https://github.com/cubicecho/telos/issues/90)

## [5.1.1](https://github.com/cubicecho/telos/compare/v5.1.0...v5.1.1) (2026-10-17)


### Bug Fixes

* ship the better-auth-graphql workspace in the Docker image ([664e40d](https://github.com/cubicecho/telos/commit/664e40dbc5bddf1008bac5b03443ea0a56f37257))

# [5.1.0](https://github.com/cubicecho/telos/compare/v5.0.0...v5.1.0) (2026-10-17)


### Features

* sign in through an OIDC provider such as heautou ([1f542a8](https://github.com/cubicecho/telos/commit/1f542a833a994fe5f6c0b9345bba1332e50824dd))

# [5.0.0](https://github.com/cubicecho/telos/compare/v4.0.0...v5.0.0) (2026-10-16)


* feat!: better-auth's own endpoints, served as GraphQL ([fff3ba2](https://github.com/cubicecho/telos/commit/fff3ba2faa82606e5042c90763d8da39d1b9554c)), closes [#85](https://github.com/cubicecho/telos/issues/85)
* feat!: drafts are gone ([8e402ad](https://github.com/cubicecho/telos/commit/8e402ad2f247bc62262b048b4043b531bdea2fd5))


### BREAKING CHANGES

* requestMagicLink is signInMagicLink (`ok` is `status`),
verifyMagicLink is magicLinkVerify (`userId` is `user { id }`).
createApiKey takes `expiresIn` in seconds instead of `expiresInDays` and
returns the key's fields directly. deleteApiKey takes `keyId` and returns
`{ success }`; someone else's key is NOT_FOUND rather than false.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
* the drafts, draft_messages tables and runs.kind, runs.draft_id
are dropped, and every draft's runs deleted with them (migration
20261016201228_drop_drafts); a run's todo_id is not null. The API loses
drafts/draft, startDraft, sayToDraft, stopDraft, makeTodoFromDraft,
discardDraft, runnerDrafts, claimDraft, finishDraft and SpendLine.draftReplies,
and the MCP door loses the draft tools. The runner no longer answers drafts,
and the Refiner starter goes with them.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

# [4.0.0](https://github.com/cubicecho/telos/compare/v3.0.0...v4.0.0) (2026-10-16)


* refactor(server)!: hand-written API enums live in GraphQL, SCREAMING_CASE on the wire ([bb4dd5d](https://github.com/cubicecho/telos/commit/bb4dd5deff5df3ef99818958bb02d4a8154fff3a))
* refactor(server)!: RunEventInput.kind is a RunEventKind enum ([59e4a5f](https://github.com/cubicecho/telos/commit/59e4a5fd0842d4b87958ecb874559fe066d40fea))


### BREAKING CHANGES

* a client sending run events must send SCREAMING_CASE kinds.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
* clients must send and compare the SCREAMING_CASE values.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

# [3.0.0](https://github.com/cubicecho/telos/compare/v2.5.2...v3.0.0) (2026-10-16)


* feat!: one rule for handed back, on the board, the sidebar and the activity page ([6252383](https://github.com/cubicecho/telos/commit/6252383d773e6d4734fe15f91af53996ae16b80b))


### Bug Fixes

* **app:** use the glossary's words: description, handed back, agent template ([afb45c6](https://github.com/cubicecho/telos/commit/afb45c60ecdc942986d83d4133bc0ea17b4fa2e2))


### Features

* a split todo is an umbrella its pieces complete ([6b7bb52](https://github.com/cubicecho/telos/commit/6b7bb521335554c6da554ac4d534b52a174e90a7))


### BREAKING CHANGES

* aiStatus's state "attention" is now "handedBack", and
StationTodo gains handedBack ("gaveUp" or "finished"). LaneTally.attention is
now handedBack. accountAttention is now accountHandedBack, returning
HandedBackTodo, with handedBack in place of outOfAttempts and errored; its
lane and maxAttempts are never null.

## [2.5.2](https://github.com/cubicecho/telos/compare/v2.5.1...v2.5.2) (2026-10-15)


### Bug Fixes

* **runs:** let a planner refine its todo, and stop edits re-queuing work ([73bc289](https://github.com/cubicecho/telos/commit/73bc2896b75473e57854f1e1ae9a8083b28fb695))

## [2.5.1](https://github.com/cubicecho/telos/compare/v2.5.0...v2.5.1) (2026-10-15)


### Bug Fixes

* **runner:** let the standing protocol defer to the agent's instructions ([57ca543](https://github.com/cubicecho/telos/commit/57ca543f590c1e25db0194b1eca7e83c54af6674))

# [2.5.0](https://github.com/cubicecho/telos/compare/v2.4.0...v2.5.0) (2026-10-15)


### Features

* **app:** fold the agent defaults' fields behind a disclosure ([ed09d36](https://github.com/cubicecho/telos/commit/ed09d364c8bf1178594c327f0b399c0a597e1eb1))

# [2.4.0](https://github.com/cubicecho/telos/compare/v2.3.1...v2.4.0) (2026-10-15)


### Features

* **app:** show the agent working a todo in the project's list ([63cf1b1](https://github.com/cubicecho/telos/commit/63cf1b1b8c22dba3db18733dd52bc4e299e41e00))

## [2.3.1](https://github.com/cubicecho/telos/compare/v2.3.0...v2.3.1) (2026-10-15)


### Bug Fixes

* **app:** hide "AI ignores this" when the project has AI off ([d5d2889](https://github.com/cubicecho/telos/commit/d5d28895686d3e7dd304a5808fcee59aaf752666))

# [2.3.0](https://github.com/cubicecho/telos/compare/v2.2.0...v2.3.0) (2026-10-14)


### Features

* **app:** an "All projects" overview of every project's todos ([3ff7ec7](https://github.com/cubicecho/telos/commit/3ff7ec7c76788d228b01e1c119017d4a36d5d902))

# [2.2.0](https://github.com/cubicecho/telos/compare/v2.1.0...v2.2.0) (2026-10-14)


### Features

* **app:** a Refactoring UI pass over the app ([9265204](https://github.com/cubicecho/telos/commit/9265204eb6de135a3a11d8f4936a0476e044b390))

# [2.1.0](https://github.com/cubicecho/telos/compare/v2.0.2...v2.1.0) (2026-10-12)


### Features

* **app:** lay the project page out like kanban-server's board ([f0b3f88](https://github.com/cubicecho/telos/commit/f0b3f88e030db28de9c1ba2824945f066e5ea73a))

## [2.0.2](https://github.com/cubicecho/telos/compare/v2.0.1...v2.0.2) (2026-10-10)


### Bug Fixes

* **app:** stop the label filter's trigger reading [object Object] ([74d92c4](https://github.com/cubicecho/telos/commit/74d92c437ec33c8716cbea7670fa4fbd5a302901))

## [2.0.1](https://github.com/cubicecho/telos/compare/v2.0.0...v2.0.1) (2026-10-06)


### Bug Fixes

* **app:** give the icon-only menu triggers a hover tooltip ([b831be6](https://github.com/cubicecho/telos/commit/b831be6b5a9d8516c7e922867e8579e7d34a96a6))

# [2.0.0](https://github.com/cubicecho/telos/compare/v1.23.1...v2.0.0) (2026-10-04)


* feat!: read every run the same way, and let the agent own its job ([60462ef](https://github.com/cubicecho/telos/commit/60462efc96a81bb35ad972e0191241e5d133b3f7))
* refactor!: call what a run is handed its assignment ([c2bc94b](https://github.com/cubicecho/telos/commit/c2bc94bb3ebcc613ff1005a4ec176929d0ac0ea8))


### Features

* **app:** start a new agent from starter text that says its job ([8975ca8](https://github.com/cubicecho/telos/commit/8975ca856a72783c507bef734436eea63ddd004e))


### BREAKING CHANGES

* RunClaim.brief (RunBrief) is RunClaim.assignment
(RunAssignment). A runner on another host must upgrade with the server,
as it must already for this release.

Refs: R3
* Lane.contract, Lane.prompt, presetId, presetOverrides,
Run.contract, the lane preset queries and mutations, and the claim's
contract and lanePrompt are removed; a runner on another host must
upgrade with the server. The MCP agent roster's `stations` is now
`lanes`. Existing contracts, lane prompts and presets are dropped, not
carried over.

Refs: A1, A2, A3, F1, T1, T2

## [1.23.1](https://github.com/cubicecho/telos/compare/v1.23.0...v1.23.1) (2026-10-03)


### Bug Fixes

* **app:** hide the AI setup checklist on a project with AI switched off ([27384cf](https://github.com/cubicecho/telos/commit/27384cf83178076207c73a4b78300fdcf1a475c4))

# [1.23.0](https://github.com/cubicecho/telos/compare/v1.22.0...v1.23.0) (2026-10-03)


### Features

* **app:** set an agent up endpoint first, picking its model from what the endpoint lists ([9b12e09](https://github.com/cubicecho/telos/commit/9b12e0976b4edf7d69b59d8c4239f65d399dab50))
* give agents and their defaults a reasoning effort ([bf71afa](https://github.com/cubicecho/telos/commit/bf71afa53cc880e928cb27c93315e831981980e2))
* **server:** list an endpoint's models with a key typed but not yet saved ([384d9e4](https://github.com/cubicecho/telos/commit/384d9e4bb5c4806a4451b18eea22b7752f2a07fb))

# [1.22.0](https://github.com/cubicecho/telos/compare/v1.21.1...v1.22.0) (2026-10-03)


### Features

* **app:** give agents and MCP servers their own settings tabs once AI is on ([2c575e3](https://github.com/cubicecho/telos/commit/2c575e3b524df3d07b34c9c983a5d3c77264fcfa))
* **app:** start a new agent from one of four templates ([efe8740](https://github.com/cubicecho/telos/commit/efe8740f0dae38b53c22585de8de313c0a1e9d1f))

## [1.21.1](https://github.com/cubicecho/telos/compare/v1.21.0...v1.21.1) (2026-10-03)


### Bug Fixes

* **app:** export History from the web icons, so the sidebar renders on web ([af74277](https://github.com/cubicecho/telos/commit/af74277024745d0f31b35ed139acc90bc45d2df7))

# [1.21.0](https://github.com/cubicecho/telos/compare/v1.20.0...v1.21.0) (2026-10-03)


### Features

* **db:** change_log table and triggers for the change feed ([ea308f4](https://github.com/cubicecho/telos/commit/ea308f43f1553d887b8da8b922c0e9ad0bcfb071))
* **server:** changes(since:) query and MCP tool ([4617f06](https://github.com/cubicecho/telos/commit/4617f064b2a4d43fba214e355d41b1d31eab9f66))

# [1.20.0](https://github.com/cubicecho/telos/compare/v1.19.0...v1.20.0) (2026-10-03)


### Features

* **app:** /todos/<id> opens a todo in its project ([c83459e](https://github.com/cubicecho/telos/commit/c83459ea392b49528bd387c0eae1dd7e925f4309))
* **server:** a url on every todo and project, for links back into the app ([31ced29](https://github.com/cubicecho/telos/commit/31ced29459cf3bc68c3465e5ef1cbd826a8e58e5))

# [1.19.0](https://github.com/cubicecho/telos/compare/v1.18.0...v1.19.0) (2026-10-03)


### Bug Fixes

* **db:** regenerate the agent defaults migration after main's agent tools_off ([6fb99c1](https://github.com/cubicecho/telos/commit/6fb99c15f8447aeca6698c4ab2ca931abdeaebbd))
* **db:** regenerate the agent defaults migration after main's MCP server timeouts ([91cd801](https://github.com/cubicecho/telos/commit/91cd801dee954091c2605f1e8abeef863b059def))


### Features

* **app:** agent defaults in Settings, and agents that inherit them ([abf319d](https://github.com/cubicecho/telos/commit/abf319d4b34f43fb6e2c004d8a74128d701d5686))
* **db:** account agent defaults, optional endpoint and model, and an enabled switch on agents ([11c8ab4](https://github.com/cubicecho/telos/commit/11c8ab4c3f3e071c0b0772122922ceffce0c789d))
* **runner:** resolve an agent over its account's defaults with the agent spec ([feaaead](https://github.com/cubicecho/telos/commit/feaaead7b9cf640384fa449052ff1332c4f417b7))
* **server:** account agent defaults, handed to the runner with each claim, and an agent's enabled switch ([0bcb56b](https://github.com/cubicecho/telos/commit/0bcb56b2402cce11c01b6e4b485b5802b997127e))

# [1.18.0](https://github.com/cubicecho/telos/compare/v1.17.0...v1.18.0) (2026-10-03)


### Features

* **app:** switch a run's tools in the agent form ([6e2bf1a](https://github.com/cubicecho/telos/commit/6e2bf1aab5b759b57f94def3caf089e350946ed8)), closes [#20](https://github.com/cubicecho/telos/issues/20)
* **server:** a run's tools are its agent's, and its writes stay in its todo's tree ([3cfe3c4](https://github.com/cubicecho/telos/commit/3cfe3c40319534b2c49c13ea679c26945432ca49)), closes [#20](https://github.com/cubicecho/telos/issues/20)

# [1.17.0](https://github.com/cubicecho/telos/compare/v1.16.0...v1.17.0) (2026-10-03)


### Features

* **app:** working directory and timeouts in the MCP server form ([58c65a6](https://github.com/cubicecho/telos/commit/58c65a6292d84459261419e3b15281dced750284))
* **db:** an MCP server's working directory and timeouts ([1e94f4a](https://github.com/cubicecho/telos/commit/1e94f4a00048321090e07c2f817bec5a0562144f))
* **runner:** hand a server's limits and working directory to the pool and its test ([bb051a1](https://github.com/cubicecho/telos/commit/bb051a1991db4d15e681d3d07eaf6c8c718ad589))
* **server:** pass a server's working directory and timeouts to the runner ([34d9590](https://github.com/cubicecho/telos/commit/34d959022001bda21b488d848a7f4ae934979ad4))

# [1.16.0](https://github.com/cubicecho/telos/compare/v1.15.0...v1.16.0) (2026-10-03)


### Features

* **app:** switch a key's MCP tools on and off in Settings ([e23310d](https://github.com/cubicecho/telos/commit/e23310dcd51d1fdb7cdcf426494a387c0ebe45ce))
* **db:** per-key switches for the MCP door's tools ([ae461ff](https://github.com/cubicecho/telos/commit/ae461ff3df34a5b2356456ff43cf6626ba60de0b))
* **server:** the MCP door works the board, with a switch per tool per key ([2982b6b](https://github.com/cubicecho/telos/commit/2982b6bd834f805d28a2ab7c165377cc64e332cf)), closes [#18](https://github.com/cubicecho/telos/issues/18)

# [1.15.0](https://github.com/cubicecho/telos/compare/v1.14.0...v1.15.0) (2026-10-02)


### Features

* **app:** lane presets in Settings, and a station that follows one ([c4c97b9](https://github.com/cubicecho/telos/commit/c4c97b9e817b41c9a827593e8c3a7632c0a0a07a))
* **db:** add lane presets a lane follows, with its own overrides ([de303ef](https://github.com/cubicecho/telos/commit/de303ef40da30e44589e86a049ded84db6f8619e))
* **server:** lane presets, followed by lanes and named by board templates ([7adfefc](https://github.com/cubicecho/telos/commit/7adfefcc6202a8e1f75e2fa143925f46d3f1b525))

# [1.14.0](https://github.com/cubicecho/telos/compare/v1.13.0...v1.14.0) (2026-10-02)


### Features

* **app:** MCP servers in Settings, and the ones each agent reaches ([1bea965](https://github.com/cubicecho/telos/commit/1bea9650b2e62b42fb2135c1ae263542c6176e7b))
* **db:** MCP servers kept once per account, and named by agents by slug ([0ff993a](https://github.com/cubicecho/telos/commit/0ff993a23e3a80de6f1a1e097c3a783d1bafc7cb))
* **runner:** say on the run when an agent names an MCP server that is gone ([3c5a802](https://github.com/cubicecho/telos/commit/3c5a80227aed8cf4480efc52c337ca106da5d7bd))
* **server:** the account's MCP servers, their secrets, and the ones an agent reaches ([9835b2a](https://github.com/cubicecho/telos/commit/9835b2a9ad5e8ceda5699bff106ff308dd777b48))

# [1.13.0](https://github.com/cubicecho/telos/compare/v1.12.0...v1.13.0) (2026-10-02)


### Features

* **app:** an Activity page for runs, spend, artifacts and archive across projects ([3328e5f](https://github.com/cubicecho/telos/commit/3328e5f9e7bb539c132a7e2dbcc5ceca0e16e7ff)), closes [#15](https://github.com/cubicecho/telos/issues/15)
* **app:** name a deleted todo on the account's artifacts, as a project's list does ([64a9252](https://github.com/cubicecho/telos/commit/64a9252f74ad3f29d6aa2475ede9d0a6a1a648f4))
* **server:** account-wide spend and needs-attention queries ([e1745bb](https://github.com/cubicecho/telos/commit/e1745bbc5cfd48e5d10e542e757e4592349ba039)), closes [#15](https://github.com/cubicecho/telos/issues/15)

# [1.12.0](https://github.com/cubicecho/telos/compare/v1.11.0...v1.12.0) (2026-10-02)


### Features

* **app:** mark a client's artifacts unverified and keep a deleted todo's ([68cb9c9](https://github.com/cubicecho/telos/commit/68cb9c9ff5d468522e171e7d9a17c9ee6aba7d5b))
* **db:** let an artifact outlive its todo and come from a client ([0699fac](https://github.com/cubicecho/telos/commit/0699fac603bc04d94512ac7b6dab366b9eed0955))
* **server:** record_artifact for MCP clients, kept as the client's word ([4807554](https://github.com/cubicecho/telos/commit/4807554212f41f44cb82fd14c48a734cf34a6e04))

# [1.11.0](https://github.com/cubicecho/telos/compare/v1.10.0...v1.11.0) (2026-10-02)


### Features

* **db:** record a todo's hook session per agent, and mark it when the todo is deleted ([d6a31ce](https://github.com/cubicecho/telos/commit/d6a31ceae8f4ff1d8c89897ed3cc417118a4f237))
* **runner:** fire sessionDelete for deleted todos, and say that beforeCompact never fires ([7cbe62a](https://github.com/cubicecho/telos/commit/7cbe62a86c016864ff2f5a731c780afbb5d01c21))
* **server:** hand the runner the sessionDeletes a deleted todo owes ([564448e](https://github.com/cubicecho/telos/commit/564448ecddc852eeca5437c025f2236224111a20))

# [1.10.0](https://github.com/cubicecho/telos/compare/v1.9.0...v1.10.0) (2026-10-02)


### Features

* **app:** show a draft's replies as runs, in the draft and the project ([a1105ce](https://github.com/cubicecho/telos/commit/a1105ceb3b6370615d4a91cadaf61b57e7662820))
* **db:** a run can belong to a draft ([2653052](https://github.com/cubicecho/telos/commit/265305232ab88815af42e479a5a390a19a6aac53))
* **runner:** report a draft reply's prompt, usage and events ([8abe838](https://github.com/cubicecho/telos/commit/8abe8386f99beb81f09a0ce050403078a01b301d))
* **server:** record a draft's replies as runs ([bd47f50](https://github.com/cubicecho/telos/commit/bd47f509805b1e34320e467af3e22e6384484fa3))

# [1.9.0](https://github.com/cubicecho/telos/compare/v1.8.0...v1.9.0) (2026-10-02)


### Features

* **app:** the thread edits and deletes a person's own notes ([9fbcfd0](https://github.com/cubicecho/telos/commit/9fbcfd0179a84d55a4e7b6d8999f5a0ba20bb81a))
* **server:** a note can be edited or deleted by whoever signed it ([0345397](https://github.com/cubicecho/telos/commit/03453973b92ede8b289e9281155588fa440d72f0))
* **server:** set a todo's dependencies in one call ([15a115d](https://github.com/cubicecho/telos/commit/15a115dbb1c751968b5bc68fe8dfd878c42ca154))

# [1.8.0](https://github.com/cubicecho/telos/compare/v1.7.0...v1.8.0) (2026-10-02)


### Features

* **app:** the station form offers archiving as an answer to success ([b6afa91](https://github.com/cubicecho/telos/commit/b6afa9189ae452937ea974177fc1106764e00cf0))
* **scripts:** the kanban import carries archive-on-success across ([463c99d](https://github.com/cubicecho/telos/commit/463c99df74f79e1382a2fded2c104d5e5d4e80a2))
* **server:** a station can archive a todo on success ([629822c](https://github.com/cubicecho/telos/commit/629822cef4decace47cacb2f7830f9b26f5d283e))

# [1.7.0](https://github.com/cubicecho/telos/compare/v1.6.0...v1.7.0) (2026-10-02)


### Features

* **app:** board cards show notes and how the last run went ([fee3a5d](https://github.com/cubicecho/telos/commit/fee3a5d665650e6fd5c4cbcd1178a9260b9240e6)), closes [#26](https://github.com/cubicecho/telos/issues/26)
* **server:** cardMarks says what a board's cards have to show ([6c190c5](https://github.com/cubicecho/telos/commit/6c190c5fb35a45cd196e7830a7f6ed6428b9b2d8)), closes [#26](https://github.com/cubicecho/telos/issues/26)

# [1.6.0](https://github.com/cubicecho/telos/compare/v1.5.0...v1.6.0) (2026-10-02)


### Features

* **app:** a setup checklist for getting AI running ([a34f94e](https://github.com/cubicecho/telos/commit/a34f94e15cff2f13e7c64fd78a5ef4c7a3ef163e)), closes [#27](https://github.com/cubicecho/telos/issues/27)
* **server:** aiSetup says what is in place for a first run ([e058b5e](https://github.com/cubicecho/telos/commit/e058b5ee97ea77aeebf933752434978c68fc65e1)), closes [#27](https://github.com/cubicecho/telos/issues/27)

# [1.5.0](https://github.com/cubicecho/telos/compare/v1.4.0...v1.5.0) (2026-10-02)


### Bug Fixes

* **app:** the board follows the auto-run switch at once ([a04e09a](https://github.com/cubicecho/telos/commit/a04e09a3d08bf8e445154847c973816253a2c578))


### Features

* **app:** an auto-run switch, and Run now on a todo ([7464fec](https://github.com/cubicecho/telos/commit/7464fec40011442502ca98da8d1bad880fc0ec22)), closes [#13](https://github.com/cubicecho/telos/issues/13)
* **server:** a project's auto-run switch, apart from its AI switch ([be76d8b](https://github.com/cubicecho/telos/commit/be76d8b08a57930aa0a189c8928116dfa17c4440)), closes [#13](https://github.com/cubicecho/telos/issues/13)
* **server:** aiStatus says which todos wait to be asked for ([3b41a68](https://github.com/cubicecho/telos/commit/3b41a6821738a14369c267d635b4f730d4adbac4)), closes [#13](https://github.com/cubicecho/telos/issues/13)
* **server:** run one todo now, on a board that does not run by itself ([7cdbfd9](https://github.com/cubicecho/telos/commit/7cdbfd9d2cfe740c7c4cbcdf01b3f30224a8789b)), closes [#13](https://github.com/cubicecho/telos/issues/13)

# [1.4.0](https://github.com/cubicecho/telos/compare/v1.3.0...v1.4.0) (2026-10-02)


### Features

* **runner:** fire sessionStart on a todo's first run ([81b89bb](https://github.com/cubicecho/telos/commit/81b89bb792fec7d1ca16fee310016ac19d23334c))

# [1.3.0](https://github.com/cubicecho/telos/compare/v1.2.0...v1.3.0) (2026-09-26)


### Features

* **app:** pick a palette in Settings ([823b1e7](https://github.com/cubicecho/telos/commit/823b1e78ca280433ff816c9a4dfc8fd281bc8847))

# [1.2.0](https://github.com/cubicecho/telos/compare/v1.1.0...v1.2.0) (2026-09-25)


### Bug Fixes

* a long thread keeps the todo dialog's title and Save on screen ([362eae2](https://github.com/cubicecho/telos/commit/362eae245ffc2d0270d6d420d755ff68f1f2fe16))
* a moved lane or card keeps its place after a refetch ([7d714e5](https://github.com/cubicecho/telos/commit/7d714e57c38d8baefc3dc04e59a2d8a87909b8d0))
* an agent records only what its tools stored, and its notes link to the thread ([1e47750](https://github.com/cubicecho/telos/commit/1e477504904c725d4e17829840031e6e83d0c337))
* **app:** room for focus rings in the agent form's scroll area ([4c923fa](https://github.com/cubicecho/telos/commit/4c923fa7a0d64c9dc97cad357ef8677b7dd15b04))
* quiet Apollo's list warnings, and stop refetching a tab that isn't open ([90b161c](https://github.com/cubicecho/telos/commit/90b161cbfb19eb858ea2e1821763a646b6c36cda))


### Features

* a project with AI off shows none of its runs or artifacts ([b60b4ce](https://github.com/cubicecho/telos/commit/b60b4ce833b4a46abb2b5ebd5cd8c7caa9391009))
* a stations page, and retry and stop from the board ([bef3a36](https://github.com/cubicecho/telos/commit/bef3a360116e5505ff1665aa7eca4d5429c1d1f5))
* an admin's instance AI switch in Settings ([22a7fd7](https://github.com/cubicecho/telos/commit/22a7fd71a2441f6b917d588cc74607c9781e0d09))
* **app:** a todo's history shows its runs, and notes and moves open the run that made them ([e0eea18](https://github.com/cubicecho/telos/commit/e0eea1878f139e646c7bae1871bcad855edaf74c))
* **app:** agents, stations, and a todo's runs and artifacts ([26e7faf](https://github.com/cubicecho/telos/commit/26e7fafa6ec706ff1c490395986ef761afddba45))
* **app:** AI settings in their own tab ([23270b5](https://github.com/cubicecho/telos/commit/23270b538417a443632c64d10530a98650f0f72f))
* **app:** keep the project header and list in the reading column, the board full width ([bb332ef](https://github.com/cubicecho/telos/commit/bb332efa05a034bcd970092a4bda4815a179f52f))
* **app:** todo notes, history and acceptance; AI switches and API keys ([832fedf](https://github.com/cubicecho/telos/commit/832fedf50ecca8fca4fbe894f7cf0c06f8aa9ea4))
* archive todos, restore them, or delete them for good ([1d0ae59](https://github.com/cubicecho/telos/commit/1d0ae5924cb0f9b5360d218fbd436f1dbe0edfd7))
* boards update live as their todos and lanes change ([37da2e4](https://github.com/cubicecho/telos/commit/37da2e4e26ebf1a09fce96a91ae3b471078f0732))
* find any todo with Ctrl+K ([e75509e](https://github.com/cubicecho/telos/commit/e75509e0646f4010137161de71ccfc415f2b8b55))
* MCP prompts that explain the board and walk through handing it work ([c8ec603](https://github.com/cubicecho/telos/commit/c8ec6032cfdd19728c3c69fcceccddbf7a6eca85))
* pick an agent's model from what its endpoint lists ([4f8d016](https://github.com/cubicecho/telos/commit/4f8d01666e31e43ec779e598fcc2506868dc518e))
* prune old runs after the account's retention ([62e2e1a](https://github.com/cubicecho/telos/commit/62e2e1ad8bc6f1dcd384f0ac5fc78cc29da01226))
* **runner:** hooks, artifacts and a live event feed ([764f880](https://github.com/cubicecho/telos/commit/764f8800ea7bd6bc1b8b6a00aaf1d8ae82348641))
* **runner:** the runner that works the stations ([3d44779](https://github.com/cubicecho/telos/commit/3d44779b88fff92d795ee85de6bdd4f7f7ffe017))
* save a board's lanes as a template and start projects from it ([618ecfe](https://github.com/cubicecho/telos/commit/618ecfe751ce9d16555da774afc1ea108149533f))
* **scripts:** import a kanban_server board ([bccde1e](https://github.com/cubicecho/telos/commit/bccde1ebe7b92048467195fd4119b9c5b4c9f129))
* **scripts:** make an account an admin ([2f129bb](https://github.com/cubicecho/telos/commit/2f129bbc498b945c69add327f1311dbb6fdded96))
* **server:** agents, lanes as stations, and runs ([24a06fc](https://github.com/cubicecho/telos/commit/24a06fcf1d40cc9ebed33dbbaab7c280099a1dba))
* **server:** better-auth sessions, API keys and the AI switches ([6d9bd28](https://github.com/cubicecho/telos/commit/6d9bd28eaf399c6dfea921ece553e013b1d8d14f))
* **server:** run events and artifacts ([eeb3b3d](https://github.com/cubicecho/telos/commit/eeb3b3d41fca321435d5a49f9073f79cd170b3bc))
* **server:** the MCP door, where AI hands work to the board ([5f3a007](https://github.com/cubicecho/telos/commit/5f3a0070c440c1a562e0d9a7656371cac9e1184f))
* **server:** todo history, notes, acceptance, parents and project AI switch ([d99e768](https://github.com/cubicecho/telos/commit/d99e7684066cac40bc0b9ef2bc143ffd4d17817a))
* stopping a run tells AI to ignore its todo ([12a7424](https://github.com/cubicecho/telos/commit/12a742416892579333ba62bfd01af45595195e9c))
* take an artifact off the board, leaving what it points at ([ae465a4](https://github.com/cubicecho/telos/commit/ae465a4d4d1db7eaff7cc94e73bad5c9cbeedbc3))
* talk a request over with an agent before it becomes a todo ([406861b](https://github.com/cubicecho/telos/commit/406861be42d17b7347df0d23029b69d4371e5af4))
* test an agent's MCP server from its form ([455e8dd](https://github.com/cubicecho/telos/commit/455e8dd034997fc022fd79b678eaa4d31e9e3e0f))
* the runner comes with the server, no key to set ([73c919e](https://github.com/cubicecho/telos/commit/73c919e6a81dea0b5531326c6ca874c8698f8cd9))
* watch what the AI is doing ([c4a1a82](https://github.com/cubicecho/telos/commit/c4a1a820eadf88cbc7ba2eebdd244bb37ae01a98))

# [1.1.0](https://github.com/cubicecho/telos/compare/v1.0.0...v1.1.0) (2026-09-25)


### Bug Fixes

* **app:** keep the picked date in the due-date trigger's name ([0cc81bd](https://github.com/cubicecho/telos/commit/0cc81bdba3a25e41df934cca761bc48522e47391)), closes [#112](https://github.com/cubicecho/telos/issues/112)


### Features

* **app:** build the UI on cubeui's native registry ([7d54a97](https://github.com/cubicecho/telos/commit/7d54a97ac097cec1e1660246f9c2220b023b54bb))
* **app:** drop the last local cubeui patches ([cc83187](https://github.com/cubicecho/telos/commit/cc831877399ad795f2fff4ffd9e755c6d8bf4198)), closes [cubeui#101](https://github.com/cubeui/issues/101) [#102](https://github.com/cubicecho/telos/issues/102) [#103](https://github.com/cubicecho/telos/issues/103) [cubeui#101](https://github.com/cubeui/issues/101) [cubeui#102](https://github.com/cubeui/issues/102) [cubeui#103](https://github.com/cubeui/issues/103) [cubeui#111](https://github.com/cubeui/issues/111)
* **app:** form dialogs use cubeui's native Form ([922125a](https://github.com/cubicecho/telos/commit/922125af1c4eee0b410e859cf8f47b195a953e02)), closes [cubicecho/cubeui#115](https://github.com/cubicecho/cubeui/issues/115)
* **app:** lists take cubeui's QueryState rungs ([ca13521](https://github.com/cubicecho/telos/commit/ca13521d3abc57893c4af1491b088eaa33930884)), closes [cubicecho/cubeui#113](https://github.com/cubicecho/cubeui/issues/113) [#114](https://github.com/cubicecho/telos/issues/114)
* **app:** move onto cubeui's Menu, Badge onRemove and createAppForm ([4b283f6](https://github.com/cubicecho/telos/commit/4b283f6b7f5feb1727bebbc943911183088165dd)), closes [cubicecho/cubeui#116](https://github.com/cubicecho/cubeui/issues/116) [#117](https://github.com/cubicecho/telos/issues/117) [#118](https://github.com/cubicecho/telos/issues/118) [cubicecho/cubeui#119](https://github.com/cubicecho/cubeui/issues/119)
* **app:** pick up cubeui's fixes, and edit due dates with its date picker ([a2ba2f0](https://github.com/cubicecho/telos/commit/a2ba2f020367615fc45642db13b9193a4d4bec14)), closes [cubeui#95](https://github.com/cubeui/issues/95) [cubeui#96](https://github.com/cubeui/issues/96) [cubeui#97](https://github.com/cubeui/issues/97) [cubeui#87](https://github.com/cubeui/issues/87) [cubeui#88](https://github.com/cubeui/issues/88)
* **app:** screens on cubeui's PageLayout and friends ([e439ee4](https://github.com/cubicecho/telos/commit/e439ee4172120ca654e0b0ff00ecde0d00cb3931))
* **app:** take cubeui's tabs and QueryError, and drop the fixed local patches ([9bec86f](https://github.com/cubicecho/telos/commit/9bec86f83bab607eb5be265bb5607bd635becadf)), closes [#84](https://github.com/cubicecho/telos/issues/84) [#89](https://github.com/cubicecho/telos/issues/89) [#90](https://github.com/cubicecho/telos/issues/90) [cubeui#82](https://github.com/cubeui/issues/82) [#83](https://github.com/cubicecho/telos/issues/83) [#85](https://github.com/cubicecho/telos/issues/85) [cubeui#96](https://github.com/cubeui/issues/96) [#86](https://github.com/cubicecho/telos/issues/86)
* **app:** take the theme picker from cubeui, and pick up its border fix ([cce2b14](https://github.com/cubicecho/telos/commit/cce2b1403a3ddaa3933a1818f07124f95209e1b9)), closes [cubeui#80](https://github.com/cubeui/issues/80)


### Reverts

* **app:** put sidebar.tsx back to the registry's copy ([d036185](https://github.com/cubicecho/telos/commit/d036185d1b1b8be8dbab1c3937d2dc3ba950342e))

# 1.0.0 (2026-09-13)


### Bug Fixes

* **app:** declare relation lists as replaced, not merged ([6c9e69b](https://github.com/cubicecho/telos/commit/6c9e69b17046eafe872e9c0ac5ac37b71fe6df44))
* let the dev client reach the API over the network ([6844cd0](https://github.com/cubicecho/telos/commit/6844cd0b8cc1e76889f4986526a4b70f459efae1))
* make the dev database reachable from a remote Docker daemon ([3b40e11](https://github.com/cubicecho/telos/commit/3b40e118be8b59766dd1fd9104a61b84df580587))
* make the todo checkbox a square with a hover preview tick ([935b389](https://github.com/cubicecho/telos/commit/935b389d9af71459d6b745cd48e8178e9de9cdff))
* pick label badge text by contrast, not by the label colour ([cd7fe6a](https://github.com/cubicecho/telos/commit/cd7fe6acf948a41ecc7de284a8c092c650c4f42d))


### Features

* add a settings screen with a theme selector ([193c3ce](https://github.com/cubicecho/telos/commit/193c3ce723b363d5d57d10ac84fa4deced8ba1f2))
* **app:** complete and delete todos optimistically ([346cb95](https://github.com/cubicecho/telos/commit/346cb958442ca1af2f19e5a07dc6b5a7fa78bcc8))
* **app:** find a todo, and reach it from the keyboard ([68ada0f](https://github.com/cubicecho/telos/commit/68ada0f05e15929aace8ab1fc5f0eaa4858059d1))
* **app:** gather row actions into one icon cluster ([40d26ae](https://github.com/cubicecho/telos/commit/40d26aef887bdfb4b08f1da7d374bc9ca71103da))
* **app:** let a todo be edited ([c2c4d86](https://github.com/cubicecho/telos/commit/c2c4d86d18bd7d1d757cf02c99cb864e4c4dbb35))
* **app:** say what failed instead of showing an empty list ([a9850f0](https://github.com/cubicecho/telos/commit/a9850f0b37b69d56cd87bd614b666e3d1762784b))
* **board:** add a kanban view to the project screen ([c145532](https://github.com/cubicecho/telos/commit/c145532a5f6dcf3641f709c37768612ad11e9543))
* **board:** keep a blocked todo in the column it is in ([1bb8622](https://github.com/cubicecho/telos/commit/1bb8622b65fc300278100999fe11d694f0f6aa79))
* **db:** give a todo notes and a due date ([2034277](https://github.com/cubicecho/telos/commit/203427769ba6d4b5494fa5f48de3737059b05ea6))
* **db:** index todos by due date ([2c35c31](https://github.com/cubicecho/telos/commit/2c35c31b37bdc549da48073f630ce89b615d5114))
* default to port 3000 for the client and 3001 for the API ([78f15f8](https://github.com/cubicecho/telos/commit/78f15f8c1c8b23b32d40aff0610a77c2f20177e5))
* give the sidebar a labelled new-project button and a rule under the heading ([2bcb35e](https://github.com/cubicecho/telos/commit/2bcb35ee9817dee0a4a5cf404a82d6ad1a1a45df))
* initial Telos scaffold ([03521b9](https://github.com/cubicecho/telos/commit/03521b9224337514f64414e38c178e37549f7ccb))
* **lanes:** add user-defined lanes with one marking work done ([805c487](https://github.com/cubicecho/telos/commit/805c487c859d18241f07b35917671aa859192092))


### Performance Improvements

* write new rows to the cache before the request leaves ([c6c0969](https://github.com/cubicecho/telos/commit/c6c096920ad7b0c618b9e43df00cbfadb1832c4f))
