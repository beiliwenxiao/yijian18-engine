# 联机、同步与社交（network.social）

> 层：引擎平台层｜WebSocket 客户端、玩家同步与社交系统的内存模型；仓库内没有服务端，多数模块尚未被任何入口使用

## 1. 领域定义

本上下文收纳五组代码，它们之间几乎没有接线：传输层、玩家同步、社交领域模型、声望账本、登录界面。后两组与联网无关，是按目录归入的。

**负责**

- 传输：[WebSocketClient](file:///d:/yijian18-engine/src/network/WebSocketClient.js) 管理一条到服务器的 WebSocket 连接，提供自动重连、心跳、离线消息队列和需要对方确认的消息；[NetworkManager](file:///d:/yijian18-engine/src/network/NetworkManager.js) 在连接之上提供认证、按固定节拍上报本地玩家状态、输入预测与服务器校正、远程玩家表。
- 玩家同步：[PlayerSyncSystem](file:///d:/yijian18-engine/src/systems/PlayerSyncSystem.js) 维护远程玩家表，按位置历史算出渲染位置，并清理超时玩家。
- 社交领域模型：聊天（ChatSystem）、好友（FriendSystem）、组队（TeamSystem）、公会（GuildSystem）、玩家对战（PVPSystem）五个系统，各自保存内存状态、执行各自的规则，并通过自身的事件监听器通知变化。
- 声望：[ReputationSystem](file:///d:/yijian18-engine/src/systems/ReputationSystem.js) 记录全局、势力、城池三层的声望值，换算态度档位和受态度影响的价格。
- 登录界面：[LoginMenuCore](file:///d:/yijian18-engine/src/platform/login/LoginMenuCore.js) 是示例游戏登录界面和游戏内系统菜单共用的逻辑；[LoginScene](file:///d:/yijian18-engine/src/scenes/LoginScene.js) 是引擎自带入口的标题场景。

**接入现状**

| 模块 | 引擎自带入口（GameEngine） | 示例游戏 |
|---|---|---|
| WebSocketClient、NetworkManager | 创建 NetworkManager 的代码被注释掉，未启用：[GameEngine.js](file:///d:/yijian18-engine/src/core/GameEngine.js#L181-L188) | 未使用 |
| MockWebSocket | 未使用 | 未使用 |
| PlayerSyncSystem | 未使用 | 未使用 |
| Chat、Friend、Team、Guild、PVP 五个系统 | 未使用，仅从 [index.js](file:///d:/yijian18-engine/src/systems/index.js#L41-L45) 导出其中四个（GuildSystem 除外） | 未使用 |
| ChatPanel、FriendPanel、PlayerListPanel | 没有创建它们的生产代码，ChatPanel 由 UI 框架入口再导出 | 未使用 |
| ReputationSystem | 不经过 GameEngine | 已接入：场景装配器创建它，触发器动作 `reputation.adjust` 写入它，状态随存档落盘 |
| LoginMenuCore | 不使用 | 已接入：index.html 导入后挂到 shell：[index.html](file:///d:/yijian18-engine/example/sanguo_zhangjiao/index.html#L1162-L1168) |
| LoginScene | 注册为初始场景：[GameEngine.js](file:///d:/yijian18-engine/src/core/GameEngine.js#L176-L197) | 未使用 |

**不负责**

- 服务端。仓库内没有 WebSocket 服务端，`package.json` 也没有相关依赖；代码中的消息类型（MessageType）只是客户端单方面的约定。
- 权威状态与命令通道。归「命令、事务与事件总线」上下文。该上下文 `src/integration` 下的战斗客户端（BattleClient、LocalMockTransport、JSON-RPC）与本上下文的 WebSocket 客户端没有代码关系；命令、快照、`src/systems` 三个目录被测试用例禁止引用本上下文的网络模块，见第 8 节。
- 远程玩家的实体与外观。PlayerSyncSystem 不创建 ECS 实体，只用圆形和方向线段占位绘制。
- 账号体系。本上下文没有账号、注册或登录界面，唯一与认证有关的调用是 `NetworkManager.authenticate(credentials)`。
- 登录界面的布局缩放、存档槽位、新档角色资料。分别归「UI 框架」「存档与快照」「角色、NPC 与实体生命周期」上下文，LoginMenuCore 通过 shell 上的方法使用它们。

**上游与下游**

- 上游（本上下文引用）：引擎内核的定时器边界 Timers 与 Logger；输入与平台适配的 GamepadManager、Xbox360Profile；资源与清单的 AssetManager 换肤方法；UI 框架的 `computeUiLayoutRect`；场景运行时的 Scene 基类。
- 下游（引用本上下文）：引擎内核的 GameEngine 引用 LoginScene 与 NetworkManager；场景运行时的 SceneGameplaySystemAssembler 创建 ReputationSystem；UI 框架的 [index.js](file:///d:/yijian18-engine/src/ui/index.js#L46) 再导出 ChatPanel。

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|
| 传输客户端（WebSocketClient） | 一条 WebSocket 连接，以及它的重连、心跳和消息队列 | [WebSocketClient.js](file:///d:/yijian18-engine/src/network/WebSocketClient.js#L68-L101) | 运行时对象 |
| 连接状态（ConnectionState） | `disconnected`、`connecting`、`connected`、`reconnecting`、`error` 五种 | [ConnectionState](file:///d:/yijian18-engine/src/network/WebSocketClient.js#L21-L27) | 运行时对象 |
| 消息类型（MessageType） | 传输协议中的类型常量，分系统、玩家、战斗、聊天、世界、错误六组 | [MessageType](file:///d:/yijian18-engine/src/network/WebSocketClient.js#L32-L63) | 线上消息的 `type` 字段 |
| 消息信封 | 发出的是 `{ type, data, timestamp }`，需要确认时再加自增的 `id`；收到的是 JSON 文本，解析出 `type`、`data`、`id` 三个字段 | [send](file:///d:/yijian18-engine/src/network/WebSocketClient.js#L311-L335)、[handleMessage](file:///d:/yijian18-engine/src/network/WebSocketClient.js#L247-L278) | 线上消息 |
| 可靠消息 | `send(type, data, true)`：收到同一 `id` 的回复才算完成，10 秒内没有回复则失败 | [send](file:///d:/yijian18-engine/src/network/WebSocketClient.js#L318-L332) | 运行时对象 |
| 网络管理器（NetworkManager） | 建在传输客户端之上的一层：认证、同步节拍、预测与校正、远程玩家表 | [NetworkManager.js](file:///d:/yijian18-engine/src/network/NetworkManager.js#L23-L45) | 运行时对象 |
| 状态同步（`player_sync`） | 每 100 毫秒上报一次本地玩家状态；收到关于自己的同步消息时执行校正 | [startSync](file:///d:/yijian18-engine/src/network/NetworkManager.js#L178-L185) | `localPlayerState` |
| 预测与校正（prediction、reconcile） | 发送移动时把输入记入 `pendingInputs`；服务器状态到达后丢弃已确认的输入，把剩余输入重新应用到服务器状态上 | [reconcileState](file:///d:/yijian18-engine/src/network/NetworkManager.js#L284-L299) | `pendingInputs` |
| 远程玩家（RemotePlayer） | PlayerSyncSystem 中另一位玩家的数据：位置、速度、朝向、状态、生命、法力、等级、外观、装备 | [RemotePlayer](file:///d:/yijian18-engine/src/systems/PlayerSyncSystem.js#L35-L71) | 运行时对象，不入档 |
| 插值（interpolation） | 渲染位置取「当前时间减 100 毫秒」这一时刻在位置历史中的线性插值；历史最多 10 条，不足两条时直接返回最新位置 | [getInterpolatedPosition](file:///d:/yijian18-engine/src/systems/PlayerSyncSystem.js#L91-L118) | `positionHistory` |
| 玩家状态（PlayerState） | `idle`、`moving`、`attacking`、`casting`、`dead`、`offline` | [PlayerState](file:///d:/yijian18-engine/src/systems/PlayerSyncSystem.js#L23-L30) | 运行时对象 |
| 模拟套接字（MockWebSocket） | 独立的模拟服务器：对 `login`、`move`、`attack` 等九种消息回复「原类型加 `_response`」的消息。它与 MessageType 不是同一套类型，NetworkManager 不使用它 | [generateMockResponse](file:///d:/yijian18-engine/src/network/MockWebSocket.js#L127-L228) | 运行时对象 |
| 社交系统 | ChatSystem、FriendSystem、TeamSystem、GuildSystem、PVPSystem 五个纯内存系统的合称。构造时不连接网络，由调用方直接调用方法 | 各自文件中的同名类 | 运行时对象；系统级的序列化只有 FriendSystem 提供 |
| 声望（reputation） | 玩家在全局、势力、城池三层的数值，范围负 100 到 100。读取时城池优先于势力，势力优先于全局 | [adjust](file:///d:/yijian18-engine/src/systems/ReputationSystem.js#L110-L141)、[getValue](file:///d:/yijian18-engine/src/systems/ReputationSystem.js#L144-L162) | 存档中的 `warState.logistics.reputation` |
| 态度档位（attitude tier） | 按声望值落入的五档之一：敬仰、友善、中立、冷淡、敌对。每档带有价格系数与招募系数 | [REPUTATION_TIERS](file:///d:/yijian18-engine/src/systems/ReputationSystem.js#L24-L30) | 定义，配置项 `tiers` |
| 登录菜单核心（LoginMenuCore） | 示例游戏登录界面与游戏内系统菜单共用的 DOM 逻辑，负责新档资料弹窗、菜单布局和手柄导航 | [createLoginMenuCore](file:///d:/yijian18-engine/src/platform/login/LoginMenuCore.js#L20) | `system.login` 配置、登录布局文件 |
| 登录场景（LoginScene） | 引擎自带入口用 Canvas 绘制的标题页，只有一个「开始游戏」按钮，不含账号登录 | [LoginScene.js](file:///d:/yijian18-engine/src/scenes/LoginScene.js#L20-L40) | 无 |

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|
| 连接 | WebSocketClient | 状态不是 `connected` 时发出的消息进入队列，队列上限 100 条，超出时丢弃最旧的，连接成功后按先后顺序补发 | [sendRaw、queueMessage、flushMessageQueue](file:///d:/yijian18-engine/src/network/WebSocketClient.js#L341-L374) |
| 网络会话 | NetworkManager | 只有认证成功且已有本地状态时才按节拍上报；关于本地玩家的同步与移动消息不进入远程玩家表 | [NetworkManager.js](file:///d:/yijian18-engine/src/network/NetworkManager.js#L50-L104) |
| 远程玩家表 | PlayerSyncSystem | 不收录本地玩家；人数上限 `maxPlayers`（默认 100）；超过 `playerTimeout`（默认 30 秒）没有更新的玩家被定时移除 | [PlayerSyncSystem.js](file:///d:/yijian18-engine/src/systems/PlayerSyncSystem.js#L226-L287) |
| 远程玩家 | RemotePlayer | 位置历史最多保留 10 条；不足两条时插值结果等于最新位置 | [PlayerSyncSystem.js](file:///d:/yijian18-engine/src/systems/PlayerSyncSystem.js#L76-L118) |
| 聊天频道 | ChatSystem | 每个频道最多保留 100 条消息；静音的频道拒绝发送；同一发送者两次发送间隔小于 1 秒被拒绝；被屏蔽用户发来的消息不入库 | [ChatSystem.js](file:///d:/yijian18-engine/src/systems/ChatSystem.js#L151-L228) |
| 好友名单 | FriendSystem | 好友上限 100，黑名单上限 50；黑名单中的玩家不能加为好友；拉黑时先删除好友；对同一目标只能有一条待处理的请求，请求 7 天后过期 | [FriendSystem.js](file:///d:/yijian18-engine/src/systems/FriendSystem.js#L200-L222) |
| 队伍 | Team，由 TeamSystem 操作 | 最多 5 人；第一名成员是队长；队长离开时把队长转给剩余成员；队伍空了即解散；邀请 60 秒后过期；已在队伍中的玩家不能接受邀请 | [TeamSystem.js](file:///d:/yijian18-engine/src/systems/TeamSystem.js#L173-L214) |
| 公会 | Guild，由 GuildSystem 操作 | 第一名成员是会长；人数上限初始为 50，获得经验后按 50 加等级乘 5 重算；会长不能直接退出或被踢，只能转让 | [GuildSystem.js](file:///d:/yijian18-engine/src/systems/GuildSystem.js#L148-L226) |
| 公会战 | GuildWar | 双方各是一个公会；得分高的一方获胜；击杀得 10 分，助攻得 5 分，目标点按配置加分 | [GuildSystem.js](file:///d:/yijian18-engine/src/systems/GuildSystem.js#L436-L709) |
| 竞技场战斗 | ArenaBattle，由 PVPSystem 操作 | 双方初始生命各为 100；一方生命归零即结束；超时时生命多的一方获胜；同一时间只有一场战斗 | [PVPSystem.js](file:///d:/yijian18-engine/src/systems/PVPSystem.js#L131-L177) |
| 声望账本 | ReputationSystem | 写入时先确定记哪本账：有 `cityId` 记城池账，否则有 `factionId` 记势力账，否则记全局账；写入值限制在配置的最小值与最大值之间；数值没有变化时不发事件 | [ReputationSystem.js](file:///d:/yijian18-engine/src/systems/ReputationSystem.js#L110-L141) |

## 4. 领域事件与命令

**发布的领域事件**

下列事件由各模块自带的监听器表分发（`on`、`off`、`emit`），不是场景的应用事件总线事件；声望事件例外，它经单个回调发出。

- WebSocketClient：`connected`、`disconnected`、`stateChange`、`reconnecting`、`heartbeatTimeout`、`latencyUpdate`、`message`、`error`。
- NetworkManager：`authenticated`、`authFailed`、`playerJoin`、`playerLeave`、`combatAction`、`combatResult`、`chatMessage`、`worldEvent`、`entitySpawn`、`entityDespawn`、`serverError`、`stateReconciled`；并把传输客户端的 `connected`、`disconnected`、`reconnecting`、`error`、`latencyUpdate` 原样转发。
- PlayerSyncSystem：`playerJoin`、`playerLeave`、`playerUpdate`、`playerMove`、`playerAction`。
- ChatSystem：`messageSent`、`messageReceived`、`channelCleared`、`channelMuted`、`channelUnmuted`、`userBlocked`、`userUnblocked`。
- FriendSystem：`friendAdded`、`friendRemoved`、`friendGroupChanged`、`friendNoteChanged`、`friendStatusChanged`、`friendInfoUpdated`、`intimacyChanged`、`requestSent`、`requestReceived`、`requestAccepted`、`requestRejected`、`requestExpired`、`playerBlocked`、`playerUnblocked`；规则不满足时发 `error`，参数为 `{ message }`。
- TeamSystem：`teamCreated`、`teamDisbanded`、`memberJoined`、`memberLeft`、`memberKicked`、`leaderChanged`、`assistantChanged`、`inviteSent`、`inviteReceived`、`inviteAccepted`、`inviteRejected`、`inviteExpired`、`applicationSent`、`teamSettingsChanged`、`memberUpdated`、`teamMessage`、`teleportRequest`、`summonRequest`、`lootDistributed`、`expDistributed`。
- GuildSystem：`guildCreated`、`guildDisbanded`、`memberLeft`、`memberKicked`、`roleChanged`、`leaderTransferred`、`announcementChanged`、`applicationSent`、`applicationAccepted`、`applicationRejected`、`donated`、`warSignup`、`warSignupCancelled`、`warMatched`、`warStarted`、`warParticipantJoined`、`warKill`、`warObjectiveCaptured`、`warScoreUpdated`、`warFinished`、`warRewardDistributed`。
- PVPSystem：`pvpEnabled`、`pvpDisabled`、`playerKilled`、`playerHostile`、`hostileCleared`、`matchStarted`、`matchTimeout`、`matchCancelled`、`matchFound`、`arenaDamage`、`arenaFinished`。
- ReputationSystem：`reputation.changed`，参数含 `scope`、`factionId`、`cityId`、`delta`、`changed`、`value`、`reason`。它经构造时传入的 `onEvent` 回调发出；示例游戏把回调接到应用事件总线，来源标记为 `reputation`。
- 面板：PlayerListPanel 发 `playerSelected`、`whisper`、`inviteTeam`、`addFriend`、`viewProfile`、`follow`；FriendPanel 在 document 上发 `friendPanel:startChat`、`friendPanel:inviteToTeam` 两个 DOM 事件。

**消费的领域事件**

- ChatPanel 订阅 ChatSystem 的 `messageReceived` 与 `messageSent`，收到后重绘当前频道：[bindEvents](file:///d:/yijian18-engine/src/ui/ChatPanel.js#L148-L153)。
- FriendPanel 订阅 FriendSystem 的 `friendAdded`、`friendRemoved`、`friendStatusChanged`、`requestReceived`、`requestAccepted`、`requestRejected`：[bindEvents](file:///d:/yijian18-engine/src/ui/FriendPanel.js#L296-L302)。
- 除此之外，生产代码中没有模块订阅本上下文各系统的事件。PlayerListPanel 不订阅 PlayerSyncSystem，而是定时读取玩家表。
- TeamSystem 留有接收服务器数据的入口 `handleServerSync(data)`，按 `data.type` 处理 `team_update`、`member_joined`、`member_left`、`team_disbanded`、`invite_received`、`leader_changed` 六种，目前没有调用方：[handleServerSync](file:///d:/yijian18-engine/src/systems/TeamSystem.js#L1069-L1124)。

**对外命令与入口方法**

| 入口 | 方法 | 说明 |
|---|---|---|
| 连接（WebSocketClient） | `connect(url)`、`disconnect()`、`send(type, data, reliable)`、`onMessage(type, handler)`、`getStats()` | 建立或关闭连接、收发消息；已连接时再次 `connect` 直接成功 |
| 会话（NetworkManager） | `connect(url)`、`authenticate(credentials)`、`startSync()`、`stopSync()`、`updateLocalPlayer(state)` | 连接、认证、启停状态上报；`authenticate` 是可靠消息，返回服务器的应答数据 |
| 发送（NetworkManager） | `sendMove(position, velocity)`、`sendAction(action, data)`、`sendCombatAction(action)`、`sendChatMessage(channel, message)` | 分别对应 `player_move`、`player_action`、`combat_action`、`chat_message` 四种消息 |
| 远程玩家（PlayerSyncSystem） | `initialize(localPlayerId)`、`addPlayer(data)`、`removePlayer(id, reason)`、`handlePlayerMove(data)`、`handlePlayerAction(data)`、`handlePlayerSync(data)`、`update(deltaTime)`、`render(ctx, camera)`、`getNearbyPlayers(x, y, count)` | 三个 `handle` 方法接收的数据与 NetworkManager 对应消息的 `data` 形状相同 |
| 聊天（ChatSystem） | `sendMessage({ channel, senderId, senderName, content, targetId, targetName, type })`、`receiveMessage(data)`、`sendSystemMessage(content, channel)`、`getMessages(channel, limit)`、`blockUser(id)`、`muteChannel(channel)` | 本地发消息、接收远端消息、系统消息；`sendMessage` 返回 `{ success, message, error }` |
| 好友（FriendSystem） | `setCurrentPlayer(id)`、`addFriend(data)`、`removeFriend(id)`、`sendFriendRequest(toId, toName, message)`、`receiveRequest(data)`、`acceptRequest(id)`、`rejectRequest(id)`、`blockPlayer(id)`、`toJSON()`、`fromJSON(data)` | 好友、请求、黑名单三组操作 |
| 队伍（TeamSystem） | `initialize(playerId)`、`createTeam(options)`、`disbandTeam()`、`leaveTeam()`、`kickMember(id)`、`sendInvite(toId, toName)`、`acceptInvite(id, playerData)`、`applyToTeam(teamId, playerData)`、`distributeLoot(items)`、`distributeExp(totalExp)` | 队伍与邀请的操作；分配掉落和经验只做计算并发事件，不修改背包或经验 |
| 公会（GuildSystem） | `initialize(playerId)`、`createGuild(name, leaderData)`、`applyToGuild(guildId, message)`、`acceptApplication(id)`、`donate(amount)`、`signupForWar(mapType)`、`challengeGuild(guildId, mapType)`、`joinWar()`、`recordWarKill(victimId, assistIds)`、`captureWarObjective(objectiveId)` | 公会管理、申请、贡献与公会战 |
| 玩家对战（PVPSystem） | `initialize(playerData)`、`enablePVP()`、`disablePVP()`、`canAttack(targetId)`、`handleKill(killerId, victimId)`、`startMatch()`、`cancelMatch()`、`addOpponentToQueue(data)`、`handleArenaDamage(attackerId, damage)`、`checkBattleTimeout()` | 开关 PVP、击杀结算、竞技场匹配与结算 |
| 声望（ReputationSystem） | `adjust({ factionId, cityId, delta, reason })`、`getValue({ factionId, cityId })`、`getAttitude(...)`、`quote({ kind, basePrice, factionId, cityId })`、`getRecruitMultiplier(...)`、`serialize()`、`restore(snapshot)` | 调整、读取、报价、存档与恢复 |
| 登录菜单（LoginMenuCore 返回给 shell 的方法） | `bootGameMenu()`、`openSystemMenu()`、`applyLoginLayout()`、`setLoginMessage(text)`、`pauseLoginGamepadPolling()` | 启动菜单、打开系统菜单、重排布局；另把 `openSystemMenu` 挂到 `globalThis.__openSystemMenu` |

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|
| command.transaction | 上游 / 下游 | 双向都没有代码依赖，并受测试用例的隔离门禁约束：命令、快照、`src/systems` 三个目录不得引用 `src/network`，NetworkManager 与 WebSocketClient 不得引用命令、快照和 `src/systems`。该上下文 `src/integration` 下的 JSON-RPC 战斗客户端是另一条独立通道，与 WebSocket 客户端无关 |
| scene.runtime | 宿主 | 场景装配器在传入 `config.reputation` 时创建 ReputationSystem，挂到 `scene.reputationSystem`，以 `gameplay.reputation` 登记（顺序号 516，不参与逐帧更新），并登记存档提供者 `gameplay.warLogistics`：[创建](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1281-L1288)、[登记](file:///d:/yijian18-engine/src/core/scene/SceneGameplaySystemAssembler.js#L1677-L1692)。LoginScene 继承该上下文的 Scene 基类 |
| engine.kernel | 上游 / 下游 | 本上下文使用 Timers 与 Logger；GameEngine 注册 LoginScene，并保留被注释掉的 NetworkManager 创建代码 |
| save | 上游 / 下游 | 声望账本的采集与恢复由场景运行时登记为存档提供者，数据写在黑板 `warState.logistics` 中，随存档落盘。LoginMenuCore 通过 shell 调用存档槽位选择与自动存档 |
| input.platform | 上游 / 下游 | LoginMenuCore 用 GamepadManager 与 Xbox360Profile 做菜单的手柄导航；LoginScene 用传入的输入管理器读取鼠标位置与点击 |
| asset | 上游 / 下游 | LoginMenuCore 用 AssetManager 的静态方法 `skinPath`、`resolveStartupSkin`、`activateSkin` 处理登录页背景图的换肤 |
| ui.framework | 上游 / 下游 | LoginMenuCore 用 `computeUiLayoutRect` 求登录页的缩放比；ChatPanel 由 UI 框架的入口再导出 |
| character | 上游 / 下游 | LoginMenuCore 把新档的昵称与性别写入 SelectedCharacterStore；LoginScene 点击「开始游戏」后切换到该上下文的 CharacterScene |
| game.story | 上游 / 下游 | 示例游戏的加载协调器配置 ReputationSystem，并注册触发器动作 `reputation.adjust`：[配置](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L425-L437)、[注册动作](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/SanguoGameLoaderCoordinator.js#L569-L586) |
| narrative | 上游 / 下游 | 任务内容通过触发器动作 `reputation.adjust` 写声望；示例任务 quests.json 在加入黄巾与自立两个分支中共调用它三次 |
| combat、logistics | 上游 / 下游 | 两者是声望的另外两个写入来源：战斗结算服务的洗刷回补增加势力声望（`army.redeem`）；军需的 `army.forage` 命令按 `renownCost` 扣全局声望 |

## 6. 数据契约

**定义**

- 本上下文没有规范模型，也没有内容库条目。
- 登录界面配置：示例工程 [game.project.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/game.project.json#L91-L107) 的 `system.login` 块，字段有 `title`、`subtitle`、`description`、`showDescription`、`backgroundColor`、`backgroundImage`、`textColor`、`titleColor`、`buttonColor`、`panelColor`、`menuAlign`（`vertical`、`horizontal`、`titleAlign`、`subtitleAlign`）。读取位置：[applyLoginConfig](file:///d:/yijian18-engine/src/platform/login/LoginMenuCore.js#L136-L162)、[getLoginMenuAlign](file:///d:/yijian18-engine/src/platform/login/LoginMenuCore.js#L229-L240)。
- 登录布局文件：`example/sanguo_zhangjiao/config/LoginLayout.desktop.json` 与 `LoginLayout.mobile.json`，旧文件名 `LoginLayout.json` 作为兼容回退。顶层结构为 `{ version, canvas: { width, height }, components: [{ id, kind, x, y, width, height, xPct, yPct, wPct, hPct }] }`。LoginMenuCore 只用 `canvas` 计算缩放比，以及 `login-title`、`login-subtitle`、`login-description`、`login-actions` 四个组件的 `width`：[loadLoginLayout](file:///d:/yijian18-engine/src/platform/login/LoginMenuCore.js#L195-L212)。
- 声望配置：ReputationSystem 的构造参数 `config`，代码读取其中的 `enabled`、`tiers`、`min`、`max`、`sellPriceCap`。示例游戏传入工程文件的顶层 `reputation` 块；示例工程没有这个块，系统按默认配置运行：`enabled` 为 true，范围负 100 到 100，`sellPriceCap` 为 3。
- 触发器动作 `reputation.adjust` 的参数：`delta`（必填，非零数字）、`factionId`、`cityId`、`reason`，定义在 [triggerCatalog.json](file:///d:/yijian18-engine/example/sanguo_zhangjiao/project/triggerCatalog.json#L656-L681)。

**运行时状态**

- 传输与同步：NetworkManager 的 `playerId`、`sessionId`、`isAuthenticated`、`localPlayerState`、`pendingInputs`、`remotePlayers`，以及 PlayerSyncSystem 的 `remotePlayers`。它们只在内存中，两个模块都没有序列化方法。
- 社交系统：ChatSystem 没有任何序列化代码。TeamSystem、GuildSystem、PVPSystem 这三个系统类没有序列化与恢复方法；它们用到的数据类（如 Team、Guild、PVPPlayerData）各自带有 `toJSON()`，但没有存档提供者调用。只有 FriendSystem 提供成对的 `toJSON()` 与 `fromJSON(data)`，内容为 `friends[]`、`requests[]`、`blocked[]`、`currentPlayerId`，同样没有存档提供者调用它。
- 声望：[serialize](file:///d:/yijian18-engine/src/systems/ReputationSystem.js#L227-L234) 产出 `{ schemaVersion: 1, global, byFaction: [{ factionId, value, updatedAt }], byCity: [{ cityId, value, factionId, updatedAt }] }`。它被放进黑板 `warState.logistics.reputation`，随 `checkpoint.warState` 落盘：[WarLogisticsSnapshot.js](file:///d:/yijian18-engine/src/core/scene/WarLogisticsSnapshot.js#L25-L70)。`restore` 对缺失字段按 0 或空处理，不报错。
- 声望的旧档兼容：新账本里没有某个势力或城池的条目时，通过构造参数 `legacyReader` 读旧键 `faction.reputation.*`。旧键只读，不再写入。
- 黑板变量 `reputation`（默认 50）是另一份数据：S09 难民流程直接读写它，与 ReputationSystem 的账本互不同步：[S09RefugeeFlow.js](file:///d:/yijian18-engine/example/sanguo_zhangjiao/systems/S09RefugeeFlow.js#L452-L484)。
- 登录：新档的昵称与性别写入 SelectedCharacterStore。启动时若 sessionStorage 中有 `yijian18:boot-command`（含 `mode`、`profile`、`selection`、`slotIndex`），按它直接开局并删除该键：[bootGameMenu](file:///d:/yijian18-engine/src/platform/login/LoginMenuCore.js#L652-L671)。

**创作文档**

没有。本上下文没有编辑器。登录布局文件由 UI 编辑器保存，登录界面的文案与配色直接在工程文件中修改。

## 7. 扩展点

新增一种网络消息：

1. 在 [MessageType](file:///d:/yijian18-engine/src/network/WebSocketClient.js#L32-L63) 中登记类型常量。类型字符串就是线上协议，服务端与客户端必须一致。
2. 接收：在 NetworkManager 的 [setupMessageHandlers](file:///d:/yijian18-engine/src/network/NetworkManager.js#L50-L137) 中用 `this.client.onMessage(类型, 处理函数)` 处理，再用 `this.emit` 转发给上层。
3. 发送：在 NetworkManager 中新增一个 `sendXxx` 方法，调用 `this.client.send(类型, 载荷)`；需要对方确认时传第三个参数 `true`，方法返回 Promise。[authenticate](file:///d:/yijian18-engine/src/network/NetworkManager.js#L171-L173) 是现成的例子。
4. 把收到的数据交给领域系统：PlayerSyncSystem 的 `handlePlayerMove`、`handlePlayerAction`、`handlePlayerSync` 与 TeamSystem 的 `handleServerSync` 都按消息数据的形状设计，但目前没有任何代码把 NetworkManager 的事件接到它们上面。这一步需要宿主（场景或示例游戏的协调器）订阅事件并调用；订阅代码不能写进 `src/systems`，否则违反第 8 节的隔离门禁。
5. 传输层不校验消息结构：`handleMessage` 只做 JSON 解析，新增的载荷要由处理函数自行判断字段是否存在。

新增一个社交系统：

1. 新建 `src/systems/XxxSystem.js`，写法参照 ChatSystem：用数据类承载一条记录（构造函数接收普通对象并补默认值），再用一个系统类持有若干 Map 或 Set，自带 `on`、`off`、`emit`，修改状态的方法返回 `{ success, error }` 或布尔值。
2. 需要定时清理的，参照 [TeamSystem 的构造函数](file:///d:/yijian18-engine/src/systems/TeamSystem.js#L386-L390)，从配置接收定时器函数，不直接调用全局定时器。
3. 需要统一导出时，在 [systems/index.js](file:///d:/yijian18-engine/src/systems/index.js#L41-L45) 登记一行。
4. 需要界面时新建 `src/ui/XxxPanel.js`，构造函数接收系统实例并订阅它的事件，写法参照 ChatPanel。
5. 这些系统没有自动注册的入口：场景装配器不创建它们，也没有配置项能启用它们，必须由宿主显式创建并调用 `initialize`。只有 ReputationSystem 有正式入口：宿主向场景装配器传入 `config.reputation` 即被创建。

调整声望：内容侧使用触发器动作 `reputation.adjust`，参数见第 6 节，它在动作目录中显示为「声望调整（唯一写入口）」。代码侧直接调用 `adjust`，现有的两处见第 5 节 combat、logistics 一行。

登录界面：文案与配色改工程文件的 `system.login`；整体位置改 `menuAlign`，宽度与缩放改 UI 编辑器的登录页布局。新增菜单按钮时，在 index.html 的 `login-actions` 容器内加入 class 为 `login-action` 的按钮，再编写点击处理；LoginMenuCore 只绑定「开始游戏」「回到游戏」「退出游戏」和关闭按钮，其余按钮的处理不在本模块。

## 8. 不变式与红线

- 隔离门禁由测试用例强制执行：[LocalAuthorityAdapterParity.test.js](file:///d:/yijian18-engine/src/core/command/LocalAuthorityAdapterParity.test.js#L240-L265) 规定，`src/core/command`、`src/core/snapshot`、`src/systems` 下的 JavaScript 文件不得引用 `src/network` 或 NetworkManager，不得出现 `PLAYER_SYNC` 或 `reconcileState(`；反过来，NetworkManager 与 WebSocketClient 不得引用命令、快照和 `src/systems`。联网时不能把 NetworkManager 的状态同步接进命令链、快照或 `src/systems`。
- 心跳的默认参数不可用：[startHeartbeat](file:///d:/yijian18-engine/src/network/WebSocketClient.js#L218-L231) 每隔 `heartbeatInterval`（默认 30 秒）检查一次「距上次收到 pong 是否超过 `heartbeatTimeout`（默认 10 秒）」，超过就关闭连接。按代码推算，连接建立 30 秒后第一次检查时必然超时，连接会被关闭并触发重连。启用前必须让间隔小于超时，或修改判定方式。此结论未运行验证。
- 调用过 `disconnect()` 的 WebSocketClient 再次用 `connect()` 连上后，断线时不会自动重连：`disconnect()` 把 `autoReconnect` 置为 false，之后没有代码把它改回来。
- 可靠消息等待回复的时限固定为 10 秒，超时后只让 Promise 失败，不重发。离线队列只保证连接后补发，队列满时丢弃最旧的消息，同样没有重发。
- NetworkManager 的 [interpolatePlayer](file:///d:/yijian18-engine/src/network/NetworkManager.js#L338-L362) 依赖的 `positionHistory` 在 NetworkManager 内没有任何写入，实际总是返回最新位置。可用的插值实现在 PlayerSyncSystem 中。
- 社交系统的规则只在本地内存中生效，没有服务器裁决。公会战匹配只在本进程的报名表中凑齐两个公会；竞技场匹配只在本进程的匹配队列中凑齐两个人，对手要靠 `addOpponentToQueue` 加入。
- 公会配置中的 `createCost`、`maxViceLeaders`、`maxElders` 只被读进配置对象，没有代码检查或扣减。公会战奖励只发出 `warRewardDistributed` 事件，没有真正发放经验与金币。
- 声望的报价 `quote` 与招募系数 `getRecruitMultiplier` 目前没有生产代码调用，声望还不影响商店、修理、锻造和招募。
- 面板用 innerHTML 拼接内容：ChatPanel 直接写入发送者名字与消息正文，FriendPanel 直接写入好友名、备注、位置和请求留言。这些文本现在来自本地输入，接入真实网络前必须转义，否则其他玩家可以注入脚本。ChatSystem 的敏感词过滤把词直接放进 `new RegExp`，没有转义正则特殊字符。
- `enabled` 为 false 时声望报价的系数全部为 1。敌对档位拒绝购买、修理、锻造和招募，但仍可卖出；卖价不超过基础价的 3 倍；报价最低为 1；事件回调抛出异常不影响账本。
- 项目规则要求支持至少 100 名同时在线玩家。与此对应的默认值是：远程玩家上限 100，每人的位置历史 10 条，每 5 秒清理一次超时玩家，本地状态每 100 毫秒上报一次。PlayerListPanel 每 1 秒重建一次列表，只在可见时执行。

## 9. 相关规格与规则文档

- [project_rules.md](file:///d:/yijian18-engine/.trae/rules/project_rules.md)：「网络通信」一节要求使用 WebSocket、JSON 消息、心跳和断线重连；「性能要求」要求支持至少 100 名同时在线玩家；「游戏特性」列出社交和组队功能。这些是对本上下文的要求，不等于已经实现的能力。
- [air-aim-jump-design.md](file:///d:/yijian18-engine/.trae/rules-archive/air-aim-jump-design.md)：第 7 节与第 8 节是网络版二期的方案，跳跃状态经 `PLAYER_SYNC` 同步，动作消息经 `PLAYER_ACTION` 发送，由服务器校验并提供时钟。方案里新增的跳跃状态字段在本上下文的代码中没有实现。
- [06-battle-plan-intervene.md](file:///d:/yijian18-engine/.trae/specs/military-supply-strategy/06-battle-plan-intervene.md)：第 11 节是声望系统方案，其中第 11.7 节说明民心、士气、声望三种参数各归谁，第 11.8 节定义城池内的价格入口和保护线；第 12 节洗刷污点包含声望回补。实现与方案有三处不同：配置键在方案中写作 `attitudeTiers` 与 `pricing.sellPriceCapRatio`，实现读取的是 `tiers` 与 `sellPriceCap`；方案要求由统一的 `PricingService.quote` 乘算，实现提供的是 `ReputationSystem.quote`；报价入口目前没有调用方。
- [battle-ending-controller/spec.md](file:///d:/yijian18-engine/.trae/specs/battle-ending-controller/spec.md)：第 7 节「联网维度」列出目前由客户端本地裁决的状态、已经具备的扩展点，以及现在和联网后各自要遵守的约束，例如控制器改用注入的时钟与随机数、状态进入快照提供者。

<!-- AUTO-INVENTORY:START -->
### 模块清单（16 个，9,013 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [index.js](file:///d:/yijian18-engine/src/network/index.js) | 18 |  |  | Network模块导出 |
| [MockWebSocket.js](file:///d:/yijian18-engine/src/network/MockWebSocket.js) | 351 | MockWebSocket |  | 模拟WebSocket客户端 |
| [NetworkManager.js](file:///d:/yijian18-engine/src/network/NetworkManager.js) | 429 | NetworkManager | setupMessageHandlers, connect, disconnect, authenticate, startSync, stopSync, updateLocalPlayer, sendPlayerState … | 网络管理器 - 管理游戏网络通信和状态同步 |
| [WebSocketClient.js](file:///d:/yijian18-engine/src/network/WebSocketClient.js) | 463 | WebSocketClient | connect, disconnect, handleDisconnect, scheduleReconnect, clearReconnectTimer, startHeartbeat, stopHeartbeat, handleMessage … | WebSocket客户端 - 管理与服务器的实时通信 |
| [LoginMenuCore.js](file:///d:/yijian18-engine/src/platform/login/LoginMenuCore.js) | 717 |  |  | 弹窗关闭兜底 |
| [LoginScene.js](file:///d:/yijian18-engine/src/scenes/LoginScene.js) | 240 | LoginScene<Scene> |  | 登录场景 |
| [ChatSystem.js](file:///d:/yijian18-engine/src/systems/ChatSystem.js) | 420 | ChatMessage, ChatSystem | format, getChannelLabel, sendMessage, addMessage, receiveMessage, sendSystemMessage, filterContent, getMessages … | 聊天系统 - 管理游戏内聊天功能 |
| [FriendSystem.js](file:///d:/yijian18-engine/src/systems/FriendSystem.js) | 657 | Friend, FriendRequest, FriendSystem | isOnline, getStatusText, toJSON, isExpired, isPending, initializeGroups, setCurrentPlayer, addFriend … | FriendSystem - 好友系统 |
| [GuildSystem.js](file:///d:/yijian18-engine/src/systems/GuildSystem.js) | 1460 | GuildMember, GuildApplication, Guild, GuildWarParticipant | getRoleText, toJSON, isExpired, isPending, getExpToNextLevel, addExp, addMember, removeMember … | 公会系统 - 管理公会创建、成员、等级和公会战 |
| [PlayerSyncSystem.js](file:///d:/yijian18-engine/src/systems/PlayerSyncSystem.js) | 622 | RemotePlayer, PlayerSyncSystem | addPositionHistory, getInterpolatedPosition, update, isTimedOut, initialize, destroy, startCleanup, stopCleanup … | 玩家同步系统 - 管理其他玩家实体的创建、同步和显示 |
| [PVPSystem.js](file:///d:/yijian18-engine/src/systems/PVPSystem.js) | 625 | PVPPlayerData, ArenaBattle, PVPSystem | getWinRate, getKDRatio, toJSON, start, isTimeout, getRemainingTime, finish, initialize … | PVP系统 - 管理玩家对战功能 |
| [ReputationSystem.js](file:///d:/yijian18-engine/src/systems/ReputationSystem.js) | 275 | ReputationSystem | enabled, adjust, getValue, getAttitude, quote, getRecruitMultiplier, serialize, restore … | ReputationSystem - 声望与城池态度（模块 6 · 6G，定稿 P25 做到 R3） |
| [TeamSystem.js](file:///d:/yijian18-engine/src/systems/TeamSystem.js) | 1147 | TeamMember, TeamInvite, Team, TeamSystem | isLeader, isAssistant, toJSON, isExpired, isPending, addMember, removeMember, getMember … | 组队系统 - 管理队伍创建、加入、离开和队伍功能 |
| [ChatPanel.js](file:///d:/yijian18-engine/src/ui/ChatPanel.js) | 267 | ChatPanel | init, createContainer, bindEvents, renderTabs, renderMessages, refresh, sendMessage, onMessageReceived … | 聊天面板UI组件 |
| [FriendPanel.js](file:///d:/yijian18-engine/src/ui/FriendPanel.js) | 602 | FriendPanel | init, createContainer, bindEvents, switchTab, render, updateStats, renderFriendList, renderFriendItem … | FriendPanel - 好友面板UI |
| [PlayerListPanel.js](file:///d:/yijian18-engine/src/ui/PlayerListPanel.js) | 720 | PlayerListPanel | initialize, destroy, createUI, applyStyles, bindEvents, startUpdate, stopUpdate, show … | 玩家列表面板 - 显示附近玩家和在线玩家列表 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(7)、「输入与平台适配」(2)、「资源与清单」(1)、「UI 框架」(1)、「场景运行时」(1)
- 下游：「场景运行时」(6)、「引擎内核与注册表」(2)、「UI 框架」(1)

### 事件字面量（启发式提取）

- 发布：`addFriend`、`announcementChanged`、`applicationAccepted`、`applicationRejected`、`applicationSent`、`arenaDamage`、`arenaFinished`、`assistantChanged`、`authFailed`、`authenticated`、`channelCleared`、`channelMuted`、`channelUnmuted`、`chatMessage`、`combatAction`、`combatResult`、`connected`、`disconnected`、`donated`、`entityDespawn`、`entitySpawn`、`expDistributed`、`follow`、`friendAdded`、`friendGroupChanged`、`friendInfoUpdated`、`friendNoteChanged`、`friendRemoved`、`friendStatusChanged`、`guildCreated`、`guildDisbanded`、`heartbeatTimeout`、`hostileCleared`、`intimacyChanged`、`inviteAccepted`、`inviteExpired`、`inviteReceived`、`inviteRejected`、`inviteSent`、`inviteTeam`、`inviteToTeam`、`latencyUpdate`、`leaderChanged`、`leaderTransferred`、`lootDistributed`、`matchCancelled`、`matchFound`、`matchStarted`、`matchTimeout`、`memberJoined`、`memberKicked`、`memberLeft`、`memberUpdated`、`messageReceived`、`messageSent`、`playerAction`、`playerBlocked`、`playerHostile`、`playerJoin`、`playerKilled`、`playerLeave`、`playerMove`、`playerSelected`、`playerUnblocked`、`playerUpdate`、`pvpDisabled`、`pvpEnabled`、`reconnecting`、`requestAccepted`、`requestExpired`、`requestReceived`、`requestRejected`、`requestSent`、`roleChanged`、`serverError`、`startChat`、`stateChange`、`stateReconciled`、`summonRequest`、`teamCreated`、`teamDisbanded`、`teamMessage`、`teamSettingsChanged`、`teleportRequest`、`userBlocked`、`userUnblocked`、`viewProfile`、`warFinished`、`warKill`、`warMatched`、`warObjectiveCaptured`、`warParticipantJoined`、`warRewardDistributed`、`warScoreUpdated`、`warSignup`、`warSignupCancelled`、`warStarted`、`whisper`、`worldEvent`
- 监听：`connected`、`disconnected`、`friendAdded`、`friendRemoved`、`friendStatusChanged`、`latencyUpdate`、`messageReceived`、`messageSent`、`reconnecting`、`requestAccepted`、`requestReceived`、`requestRejected`
<!-- AUTO-INVENTORY:END -->
