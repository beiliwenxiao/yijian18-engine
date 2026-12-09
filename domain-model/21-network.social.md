# 联机、同步与社交（network.social）

> 层：引擎平台层｜WebSocket 传输、玩家同步，以及好友、公会、队伍、聊天、PVP、声望

> 状态：语义层待编写，推进顺序见 00-overview.md 第 7 节；文末的清单段已由脚本生成。

## 1. 领域定义

（待编写）

## 2. 统一语言

| 术语 | 含义 | 代码落点 | 数据落点 |
|---|---|---|---|

## 3. 实体、值对象与聚合

| 聚合 | 聚合根 | 关键不变式 | 落点 |
|---|---|---|---|

## 4. 领域事件与命令

（待编写）

## 5. 领域关联

| 对方上下文 | 关系类型 | 说明 |
|---|---|---|

## 6. 数据契约

（待编写）

## 7. 扩展点

（待编写）

## 8. 不变式与红线

（待编写）

## 9. 相关规格与规则文档

（待编写）

<!-- AUTO-INVENTORY:START -->
### 模块清单（16 个，9,006 行）

| 模块 | 行数 | 类型 | 公开方法 | 说明 |
|---|---:|---|---|---|
| [index.js](file:///D:/yijian18-engine/src/network/index.js) | 18 |  |  | Network模块导出 |
| [MockWebSocket.js](file:///D:/yijian18-engine/src/network/MockWebSocket.js) | 351 | MockWebSocket |  | 模拟WebSocket客户端 |
| [NetworkManager.js](file:///D:/yijian18-engine/src/network/NetworkManager.js) | 429 | NetworkManager | setupMessageHandlers, connect, disconnect, authenticate, startSync, stopSync, updateLocalPlayer, sendPlayerState … | 网络管理器 - 管理游戏网络通信和状态同步 |
| [WebSocketClient.js](file:///D:/yijian18-engine/src/network/WebSocketClient.js) | 463 | WebSocketClient | connect, disconnect, handleDisconnect, scheduleReconnect, clearReconnectTimer, startHeartbeat, stopHeartbeat, handleMessage … | WebSocket客户端 - 管理与服务器的实时通信 |
| [LoginMenuCore.js](file:///D:/yijian18-engine/src/platform/login/LoginMenuCore.js) | 710 |  |  | 弹窗关闭兜底 |
| [LoginScene.js](file:///D:/yijian18-engine/src/scenes/LoginScene.js) | 240 | LoginScene<Scene> |  | 登录场景 |
| [ChatSystem.js](file:///D:/yijian18-engine/src/systems/ChatSystem.js) | 420 | ChatMessage, ChatSystem | format, getChannelLabel, sendMessage, addMessage, receiveMessage, sendSystemMessage, filterContent, getMessages … | 聊天系统 - 管理游戏内聊天功能 |
| [FriendSystem.js](file:///D:/yijian18-engine/src/systems/FriendSystem.js) | 657 | Friend, FriendRequest, FriendSystem | isOnline, getStatusText, toJSON, isExpired, isPending, initializeGroups, setCurrentPlayer, addFriend … | FriendSystem - 好友系统 |
| [GuildSystem.js](file:///D:/yijian18-engine/src/systems/GuildSystem.js) | 1460 | GuildMember, GuildApplication, Guild, GuildWarParticipant | getRoleText, toJSON, isExpired, isPending, getExpToNextLevel, addExp, addMember, removeMember … | 公会系统 - 管理公会创建、成员、等级和公会战 |
| [PlayerSyncSystem.js](file:///D:/yijian18-engine/src/systems/PlayerSyncSystem.js) | 622 | RemotePlayer, PlayerSyncSystem | addPositionHistory, getInterpolatedPosition, update, isTimedOut, initialize, destroy, startCleanup, stopCleanup … | 玩家同步系统 - 管理其他玩家实体的创建、同步和显示 |
| [PVPSystem.js](file:///D:/yijian18-engine/src/systems/PVPSystem.js) | 625 | PVPPlayerData, ArenaBattle, PVPSystem | getWinRate, getKDRatio, toJSON, start, isTimeout, getRemainingTime, finish, initialize … | PVP系统 - 管理玩家对战功能 |
| [ReputationSystem.js](file:///D:/yijian18-engine/src/systems/ReputationSystem.js) | 275 | ReputationSystem | enabled, adjust, getValue, getAttitude, quote, getRecruitMultiplier, serialize, restore … | ReputationSystem - 声望与城池态度（模块 6 · 6G，定稿 P25 做到 R3） |
| [TeamSystem.js](file:///D:/yijian18-engine/src/systems/TeamSystem.js) | 1147 | TeamMember, TeamInvite, Team, TeamSystem | isLeader, isAssistant, toJSON, isExpired, isPending, addMember, removeMember, getMember … | 组队系统 - 管理队伍创建、加入、离开和队伍功能 |
| [ChatPanel.js](file:///D:/yijian18-engine/src/ui/ChatPanel.js) | 267 | ChatPanel | init, createContainer, bindEvents, renderTabs, renderMessages, refresh, sendMessage, onMessageReceived … | 聊天面板UI组件 |
| [FriendPanel.js](file:///D:/yijian18-engine/src/ui/FriendPanel.js) | 602 | FriendPanel | init, createContainer, bindEvents, switchTab, render, updateStats, renderFriendList, renderFriendItem … | FriendPanel - 好友面板UI |
| [PlayerListPanel.js](file:///D:/yijian18-engine/src/ui/PlayerListPanel.js) | 720 | PlayerListPanel | initialize, destroy, createUI, applyStyles, bindEvents, startUpdate, stopUpdate, show … | 玩家列表面板 - 显示附近玩家和在线玩家列表 |

### 代码依赖（按 import 计数）

- 上游：「引擎内核与注册表」(7)、「输入与平台适配」(2)、「资源与清单」(1)、「UI 框架」(1)、「场景运行时」(1)
- 下游：「场景运行时」(6)、「引擎内核与注册表」(2)、「UI 框架」(1)

### 事件字面量（启发式提取）

- 发布：`addFriend`、`announcementChanged`、`applicationAccepted`、`applicationRejected`、`applicationSent`、`arenaDamage`、`arenaFinished`、`assistantChanged`、`authFailed`、`authenticated`、`channelCleared`、`channelMuted`、`channelUnmuted`、`chatMessage`、`combatAction`、`combatResult`、`connected`、`disconnected`、`donated`、`entityDespawn`、`entitySpawn`、`expDistributed`、`follow`、`friendAdded`、`friendGroupChanged`、`friendInfoUpdated`、`friendNoteChanged`、`friendRemoved`、`friendStatusChanged`、`guildCreated`、`guildDisbanded`、`heartbeatTimeout`、`hostileCleared`、`intimacyChanged`、`inviteAccepted`、`inviteExpired`、`inviteReceived`、`inviteRejected`、`inviteSent`、`inviteTeam`、`inviteToTeam`、`latencyUpdate`、`leaderChanged`、`leaderTransferred`、`lootDistributed`、`matchCancelled`、`matchFound`、`matchStarted`、`matchTimeout`、`memberJoined`、`memberKicked`、`memberLeft`、`memberUpdated`、`messageReceived`、`messageSent`、`playerAction`、`playerBlocked`、`playerHostile`、`playerJoin`、`playerKilled`、`playerLeave`、`playerMove`、`playerSelected`、`playerUnblocked`、`playerUpdate`、`pvpDisabled`、`pvpEnabled`、`reconnecting`、`requestAccepted`、`requestExpired`、`requestReceived`、`requestRejected`、`requestSent`、`roleChanged`、`serverError`、`startChat`、`stateChange`、`stateReconciled`、`summonRequest`、`teamCreated`、`teamDisbanded`、`teamMessage`、`teamSettingsChanged`、`teleportRequest`、`userBlocked`、`userUnblocked`、`viewProfile`、`warFinished`、`warKill`、`warMatched`、`warObjectiveCaptured`、`warParticipantJoined`、`warRewardDistributed`、`warScoreUpdated`、`warSignup`、`warSignupCancelled`、`warStarted`、`whisper`、`worldEvent`
- 监听：`connected`、`disconnected`、`friendAdded`、`friendRemoved`、`friendStatusChanged`、`latencyUpdate`、`messageReceived`、`messageSent`、`reconnecting`、`requestAccepted`、`requestReceived`、`requestRejected`
<!-- AUTO-INVENTORY:END -->
