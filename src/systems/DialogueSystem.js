/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * 对话系统
 * 
 * 职责：
 * - 对话节点管理
 * - 打字机效果
 * - 对话选择分支
 * - 对话历史记录
 * 
 * 需求：6, 9, 35
 */

export class DialogueSystem {
  constructor() {
    // 对话注册表
    this.dialogues = new Map();
    
    // 当前对话
    this.currentDialogue = null;
    
    // 当前节点
    this.currentNode = null;
    
    // 打字机效果状态
    this.typewriterState = {
      isTyping: false,
      currentText: '',
      displayedText: '',
      currentIndex: 0,
      speed: 50, // 每个字符的显示时间（毫秒）
      timer: 0
    };
    
    // 对话历史
    this.history = [];
    
    // 最大历史记录数
    this.maxHistorySize = 50;
    
    // 已完整播完的对话 id（供 NPC 重复交互、触发器条件判定）
    this.completedDialogues = new Set();

    // 回调函数
    this.onStartCallback = null;
    this.onNodeChangeCallback = null;
    this.onEndCallback = null;
    this.onChoiceCallback = null;
    // 选项编排失败（dialogueChoice Trigger 动作失败）的可见化出口；由场景注入屏幕提示。
    this.onChoiceDispatchFailed = null;
    this._choiceListeners = [];
    this._choiceDispatcher = null;
    this._pendingChoice = null;
    
    // 是否启用打字机效果
    this.enableTypewriter = true;
    
    // 是否可以跳过打字机效果
    this.canSkipTypewriter = true;

    // 跳过会话窗口（毫秒时间戳）：skipDialogue 置位——窗口内 startDialogue 全部
    // 「开始即结束」（对话链整链秒过）；遇含选项节点的对话或窗口过期自动关闭
    this._skipAllUntil = 0;
  }

  /**
   * 注册对话
   * @param {string} dialogueId - 对话ID
   * @param {Object} dialogueData - 对话数据
   * @returns {boolean} 是否注册成功
   */
  registerDialogue(dialogueId, dialogueData) {
    if (!dialogueId || !dialogueData) {
      console.error('DialogueSystem: 无效的对话ID或数据');
      return false;
    }

    const dialogue = {
      id: dialogueId,
      title: dialogueData.title || '',
      startNode: dialogueData.startNode || 'start',
      nodes: new Map(),
      variables: dialogueData.variables || {},
      metadata: dialogueData.metadata || {},
      // 对话框演出配置：{ boxType: narration|portrait|halfBody|fullBody, portraitImage, halfBodyImage, fullBodyImage }
      presentation: dialogueData.presentation || null,
      // FlowGroup 外键（双轨兼容：flowGroupId 优先，sceneEventId 回退；两者同值双写）
      flowGroupId: dialogueData.flowGroupId || dialogueData.sceneEventId || null,
      sceneEventId: dialogueData.flowGroupId || dialogueData.sceneEventId || null
    };

    // 转换节点为Map
    if (dialogueData.nodes) {
      if (dialogueData.nodes instanceof Map) {
        dialogue.nodes = dialogueData.nodes;
      } else if (typeof dialogueData.nodes === 'object') {
        Object.entries(dialogueData.nodes).forEach(([nodeId, nodeData]) => {
          dialogue.nodes.set(nodeId, nodeData);
        });
      }
    }

    this.dialogues.set(dialogueId, dialogue);
    return true;
  }

  /**
   * 开始对话
   * @param {string} dialogueId - 对话ID
   * @param {Object} context - 上下文数据
   * @returns {boolean} 是否开始成功
   */
  startDialogue(dialogueId, context = {}) {
    // 获取对话
    const dialogue = this.dialogues.get(dialogueId);
    if (!dialogue) {
      console.warn(`DialogueSystem: 对话不存在: ${dialogueId}`);
      return false;
    }

    // 检查是否有对话正在进行（同一场对话重复启动幂等成功——场景代码与任务触发器双路编排收敛为单场播放）
    if (this.currentDialogue) {
      if (this.currentDialogue.id === dialogueId) return true;
      console.warn('DialogueSystem: 已有对话正在进行');
      return false;
    }

    // 跳过会话窗口（2026-12-06 用户裁定「跳过键应跳过全部对话，而不是一句两句」）：
    // 开场对话链逐段编排（一段 dialogueEnd 后触发器接下一段），单次 skipDialogue 只能
    // 跳一段——跳过后开 6 秒窗口，窗口内后续 startDialogue 全部「开始即结束」（onEnd
    // 照常触发，触发器/任务链秒推、fact/生成副作用不丢，UI 不弹）。
    // 链上含**选项节点**的对话不秒过（抉择必须玩家做——绕过会卡死分支链），且窗口就此关闭。
    if (this._skipAllUntil > Date.now()) {
      const hasChoice = [...dialogue.nodes.values()].some(node => node?.choices?.length > 0);
      if (hasChoice) {
        this._skipAllUntil = 0;
      } else {
        this.currentDialogue = dialogue;
        this.addToHistory({ type: 'start', dialogueId, timestamp: Date.now() });
        // 延迟到微任务再结束：触发器/场景的 onEnd 监听在 startDialogue 返回后才注册，
        // 同步 endDialogue 会抢在注册前跑完监听（等待方永挂、链卡死）。
        Promise.resolve().then(() => this.endDialogue());
        return true;
      }
    }

    // 设置当前对话
    this.currentDialogue = dialogue;
    
    // 跳转到起始节点
    this.goToNode(dialogue.startNode, context);

    // 触发开始回调
    if (this.onStartCallback) {
      this.onStartCallback(dialogue, context);
    }

    // 记录历史
    this.addToHistory({
      type: 'start',
      dialogueId,
      timestamp: Date.now()
    });

    return true;
  }

  /**
   * 跳转到指定节点
   * @param {string} nodeId - 节点ID
   * @param {Object} context - 上下文数据
   * @returns {boolean} 是否跳转成功
   */
  goToNode(nodeId, context = {}) {
    if (!this.currentDialogue) {
      return false;
    }

    // 获取节点
    const node = this.currentDialogue.nodes.get(nodeId);
    if (!node) {
      console.warn(`DialogueSystem: 节点不存在: ${nodeId}`);
      return false;
    }

    // 设置当前节点
    this.currentNode = {
      id: nodeId,
      speaker: node.speaker || '',
      text: node.text || '',
      portrait: node.portrait || null,
      emotion: node.emotion || 'neutral',
      choices: node.choices || [],
      nextNode: node.nextNode || null,
      condition: node.condition || null,
      action: node.action || null,
      delay: node.delay || 0
    };

    // 检查条件
    if (this.currentNode.condition && !this.currentNode.condition(context)) {
      // 条件不满足，跳过此节点
      if (this.currentNode.nextNode) {
        return this.goToNode(this.currentNode.nextNode, context);
      } else {
        this.endDialogue();
        return false;
      }
    }

    // 执行节点动作
    if (this.currentNode.action) {
      this.currentNode.action(context);
    }

    // 开始打字机效果
    if (this.enableTypewriter) {
      this.startTypewriter(this.currentNode.text);
    }

    // 触发节点变化回调
    // 回调异常不得中断对话状态机：否则 currentDialogue 停在 active 而 UI 未渲染，
    // 上层「对话激活即吞掉一切点击」的守卫会把玩家锁进全局无响应。
    if (this.onNodeChangeCallback) {
      try {
        this.onNodeChangeCallback(this.currentNode, context);
      } catch (error) {
        console.warn('DialogueSystem: onNodeChange 回调出错', nodeId, error);
      }
    }

    // 记录历史
    this.addToHistory({
      type: 'node',
      dialogueId: this.currentDialogue.id,
      nodeId,
      timestamp: Date.now()
    });

    return true;
  }

  /**
   * 选择对话选项
   * @param {number} choiceIndex - 选项索引
   * @param {Object} context - 上下文数据
   * @returns {boolean} 是否选择成功
   */
  selectChoice(choiceIndex, context = {}) {
    if (!this.currentNode || !this.currentNode.choices || this._pendingChoice) return false;
    const choice = this.currentNode.choices[choiceIndex];
    if (!choice) {
      console.warn(`DialogueSystem: 选项不存在: ${choiceIndex}`);
      return false;
    }
    if (choice.condition && !choice.condition(context)) {
      console.warn('DialogueSystem: 选项条件不满足');
      return false;
    }

    const pending = {
      dialogue: this.currentDialogue,
      node: this.currentNode,
      dialogueId: this.currentDialogue.id,
      choiceId: choice.id || null,
      choiceIndex
    };
    this._pendingChoice = pending;

    const commit = () => {
      if (this._pendingChoice !== pending
        || this.currentDialogue !== pending.dialogue
        || this.currentNode !== pending.node) return false;
      this.addToHistory({
        type: 'choice',
        dialogueId: pending.dialogueId,
        nodeId: pending.node.id,
        choiceIndex,
        choiceId: choice.id || null,
        timestamp: Date.now()
      });
      for (const callback of [...this._choiceListeners]) {
        try { callback(choice, choiceIndex, context); } catch (error) {
          console.warn('DialogueSystem: onChoice 监听器出错', error);
        }
      }
      if (!this._choiceListeners.length && this.onChoiceCallback) {
        this.onChoiceCallback(choice, choiceIndex, context);
      }
      return choice.nextNode ? this.goToNode(choice.nextNode, context) : (this.endDialogue(), true);
    };

    let dispatch;
    try {
      dispatch = this._choiceDispatcher?.({
        type: 'dialogueChoice', id: pending.dialogueId, dialogueId: pending.dialogueId,
        choiceId: pending.choiceId, index: choiceIndex,
        nextNode: choice.nextNode || null
      }, context);
    } catch (error) {
      if (this._pendingChoice === pending) this._pendingChoice = null;
      this._notifyChoiceDispatchFailed(error?.code || 'choiceDispatchError', error, pending);
      return false;
    }

    if (!dispatch || typeof dispatch.then !== 'function') {
      const accepted = dispatch !== false && dispatch?.ok !== false;
      const result = accepted ? commit() : false;
      if (this._pendingChoice === pending) this._pendingChoice = null;
      if (!accepted) {
        this._notifyChoiceDispatchFailed(dispatch?.code || 'choiceDispatchRejected', dispatch, pending);
      }
      return result;
    }
    return Promise.resolve(dispatch)
      .then(result => {
        if (result === false || result?.ok === false) {
          this._notifyChoiceDispatchFailed(result?.code || 'choiceOrchestrationFailed', result, pending);
          return false;
        }
        return commit();
      })
      .catch(error => {
        console.warn('DialogueSystem: dialogueChoice 编排失败', error);
        this._notifyChoiceDispatchFailed(error?.code || 'choiceOrchestrationError', error, pending);
        return false;
      })
      .finally(() => {
        if (this._pendingChoice === pending) this._pendingChoice = null;
      });
  }

  /**
   * 选项编排失败的唯一出口：不再静默吞掉，回调给场景做可见提示
   * （dialogueChoice Trigger 任一动作失败都会走到这里）。
   * @private
   */
  _notifyChoiceDispatchFailed(code, detail, pending) {
    console.warn('DialogueSystem: 选项编排未提交（dialogueChoice 编排失败）', {
      code,
      dialogueId: pending?.dialogueId || null,
      choiceId: pending?.choiceId || null,
      detail
    });
    try {
      this.onChoiceDispatchFailed?.({ code, detail, dialogueId: pending?.dialogueId || null, choiceId: pending?.choiceId || null });
    } catch (error) {
      console.warn('DialogueSystem: onChoiceDispatchFailed 回调出错', error);
    }
  }

  /**
   * 继续到下一个节点（无选择时）
   * @param {Object} context - 上下文数据
   * @returns {boolean} 是否继续成功
   */
  continue(context = {}) {
    if (!this.currentNode) {
      return false;
    }

    // 如果正在打字，跳过打字机效果
    if (this.typewriterState.isTyping && this.canSkipTypewriter) {
      this.skipTypewriter();
      return true;
    }

    // 如果有选项，不能直接继续
    if (this.currentNode.choices && this.currentNode.choices.length > 0) {
      return false;
    }

    // 跳转到下一个节点
    if (this.currentNode.nextNode) {
      return this.goToNode(this.currentNode.nextNode, context);
    } else {
      // 没有下一个节点，结束对话
      this.endDialogue();
      return true;
    }
  }

  /**
   * 是否可跳过整段对话（跳过按钮的可用态查询）：无抉择选项在途且无在途 choice 编排。
   * 抉择节点不可跳过——跳过会绕过 dialogueChoice 编排，任务分支链会卡死。
   * @returns {boolean}
   */
  canSkipDialogue() {
    if (!this.currentDialogue) return false;
    if (this.currentNode?.choices?.length > 0) return false;
    return !this._pendingChoice;
  }

  /**
   * 跳过整段对话（2026-12-05 用户裁定：任务对话加跳过按钮）：立即结束当前对话并
   * 触发 dialogueEnd——任务链 next 步骤照常推进（跳过的只是文本播放）。
   * 带选项的抉择节点禁跳（canSkipDialogue 为 false 时返回 false）。
   * @returns {boolean} 是否跳过成功
   */
  skipDialogue() {
    if (!this.canSkipDialogue()) return false;
    // 跳过会话窗口（2026-12-06 用户裁定「跳过键应跳过全部对话」）：对话链逐段编排，
    // 窗口内后续 startDialogue 全部「开始即结束」——整链秒过，链的副作用照常推进。
    this._skipAllUntil = Date.now() + 6000;
    this.endDialogue();
    return true;
  }

  /**
   * 结束对话
   */
  endDialogue() {
    if (!this.currentDialogue) {
      return;
    }

    const dialogue = this.currentDialogue;

    // 任何外部结束都会使在途 choice 失效，迟到的 Trigger 结果不得推进旧会话。
    this._pendingChoice = null;

    // 清除状态
    this.currentDialogue = null;
    this.currentNode = null;
    this.stopTypewriter();

    // 标记为已完成（在回调之前置位，监听器里查 hasCompleted 才拿得到正确结果）
    if (dialogue.id) this.completedDialogues.add(dialogue.id);

    // 触发所有结束监听器（多监听器：场景 fire dialogueEnd + 动作 await 等各自独立）
    if (this._endListeners && this._endListeners.length) {
      // 复制一份，避免监听器在回调中取消订阅导致遍历错乱
      for (const cb of [...this._endListeners]) {
        try { cb(dialogue); } catch (e) { console.warn('DialogueSystem: onEnd 监听器出错', e); }
      }
    } else if (this.onEndCallback) {
      this.onEndCallback(dialogue);
    }

    // 记录历史
    this.addToHistory({
      type: 'end',
      dialogueId: dialogue.id,
      timestamp: Date.now()
    });
  }

  /**
   * 开始打字机效果
   * @param {string} text - 要显示的文本
   */
  startTypewriter(text) {
    this.typewriterState.isTyping = true;
    this.typewriterState.currentText = text;
    this.typewriterState.displayedText = '';
    this.typewriterState.currentIndex = 0;
    this.typewriterState.timer = 0;
  }

  /**
   * 停止打字机效果
   */
  stopTypewriter() {
    this.typewriterState.isTyping = false;
    this.typewriterState.currentText = '';
    this.typewriterState.displayedText = '';
    this.typewriterState.currentIndex = 0;
    this.typewriterState.timer = 0;
  }

  /**
   * 跳过打字机效果
   */
  skipTypewriter() {
    if (!this.typewriterState.isTyping) {
      return;
    }

    this.typewriterState.displayedText = this.typewriterState.currentText;
    this.typewriterState.currentIndex = this.typewriterState.currentText.length;
    this.typewriterState.isTyping = false;
  }

  /**
   * 更新打字机效果
   * @param {number} deltaTime - 时间增量（毫秒）
   */
  updateTypewriter(deltaTime) {
    if (!this.typewriterState.isTyping) {
      return;
    }

    this.typewriterState.timer += deltaTime;

    while (this.typewriterState.timer >= this.typewriterState.speed) {
      this.typewriterState.timer -= this.typewriterState.speed;

      if (this.typewriterState.currentIndex < this.typewriterState.currentText.length) {
        this.typewriterState.displayedText += 
          this.typewriterState.currentText[this.typewriterState.currentIndex];
        this.typewriterState.currentIndex++;
      } else {
        this.typewriterState.isTyping = false;
        break;
      }
    }
  }

  /**
   * 更新对话系统（每帧调用）
   * @param {number} deltaTime - 时间增量（秒）
   */
  update(deltaTime) {
    if (this.enableTypewriter) {
      // 转换为毫秒传递给 updateTypewriter
      this.updateTypewriter(deltaTime * 1000);
    }
  }

  /**
   * 渲染对话系统（每帧调用）
   * @param {CanvasRenderingContext2D} ctx - Canvas渲染上下文
   */
  render(ctx) {
    // 对话系统的渲染由 UI 组件（DialogueBox）负责
    // 这个方法保留用于未来可能的扩展
  }

  /**
   * 获取当前显示的文本
   * @returns {string} 当前显示的文本
   */
  getDisplayedText() {
    if (this.enableTypewriter && this.typewriterState.isTyping) {
      return this.typewriterState.displayedText;
    }
    return this.currentNode ? this.currentNode.text : '';
  }

  /**
   * 检查是否有对话正在进行
   * @returns {boolean} 是否有对话正在进行
   */
  isDialogueActive() {
    return this.currentDialogue !== null;
  }

  /**
   * 该对话是否已完整播完过
   * @param {string} dialogueId - 对话ID
   * @returns {boolean}
   */
  hasCompleted(dialogueId) {
    return !!dialogueId && this.completedDialogues.has(dialogueId);
  }

  /**
   * 清除某段对话的完成标记（供"可重复对话"或调试重播）
   * @param {string} [dialogueId] - 省略则清除全部
   */
  clearCompleted(dialogueId = null) {
    if (dialogueId) this.completedDialogues.delete(dialogueId);
    else this.completedDialogues.clear();
  }

  /**
   * 检查是否正在打字
   * @returns {boolean} 是否正在打字
   */
  isTyping() {
    return this.typewriterState.isTyping;
  }

  /**
   * 获取当前对话
   * @returns {Object|null} 当前对话
   */
  getCurrentDialogue() {
    return this.currentDialogue;
  }

  /**
   * 获取当前节点
   * @returns {Object|null} 当前节点
   */
  getCurrentNode() {
    return this.currentNode;
  }

  /**
   * 获取对话
   * @param {string} dialogueId - 对话ID
   * @returns {Object|null} 对话对象
   */
  getDialogue(dialogueId) {
    return this.dialogues.get(dialogueId) || null;
  }

  /**
   * 设置打字机速度
   * @param {number} speed - 速度（毫秒/字符）
   */
  setTypewriterSpeed(speed) {
    this.typewriterState.speed = Math.max(1, speed);
  }

  /**
   * 启用/禁用打字机效果
   * @param {boolean} enabled - 是否启用
   */
  setTypewriterEnabled(enabled) {
    this.enableTypewriter = enabled;
    if (!enabled) {
      this.stopTypewriter();
    }
  }

  /**
   * 设置是否可以跳过打字机效果
   * @param {boolean} canSkip - 是否可以跳过
   */
  setCanSkipTypewriter(canSkip) {
    this.canSkipTypewriter = canSkip;
  }

  /**
   * 设置开始回调
   * @param {Function} callback - 回调函数
   */
  onStart(callback) {
    this.onStartCallback = callback;
  }

  /**
   * 设置节点变化回调
   * @param {Function} callback - 回调函数
   */
  onNodeChange(callback) {
    this.onNodeChangeCallback = callback;
  }

  /**
   * 注册对话结束监听器（支持多个）。
   * @param {Function} callback - 回调 (dialogue) => void
   * @returns {Function} 取消订阅函数（调用后移除该监听器）
   */
  onEnd(callback) {
    if (typeof callback !== 'function') return () => {};
    if (!this._endListeners) this._endListeners = [];
    this._endListeners.push(callback);
    // 兼容旧代码：保留 onEndCallback 指向最近一个（不影响多监听器）
    this.onEndCallback = callback;
    return () => {
      const i = this._endListeners.indexOf(callback);
      if (i !== -1) this._endListeners.splice(i, 1);
      if (this.onEndCallback === callback) this.onEndCallback = null;
    };
  }

  setChoiceDispatcher(dispatcher) {
    const previous = this._choiceDispatcher;
    this._choiceDispatcher = typeof dispatcher === 'function' ? dispatcher : null;
    return () => {
      if (this._choiceDispatcher === dispatcher) this._choiceDispatcher = previous || null;
    };
  }

  /**
   * 注册选择监听器（仅在 dialogueChoice 编排成功并提交节点后触发）。
   * @param {Function} callback - (choice, choiceIndex, context) => void
   * @returns {Function} 取消订阅函数
   */
  onChoice(callback) {
    if (typeof callback !== 'function') return () => {};
    this._choiceListeners.push(callback);
    this.onChoiceCallback = callback;
    return () => {
      const index = this._choiceListeners.indexOf(callback);
      if (index !== -1) this._choiceListeners.splice(index, 1);
      if (this.onChoiceCallback === callback) {
        this.onChoiceCallback = this._choiceListeners[this._choiceListeners.length - 1] || null;
      }
    };
  }

  /**
   * 历史只记录内容资源的稳定 ID，不复制 speaker/text/choiceText。
   * 任务状态由 quests 权威段保存；questId/taskId 仅在启动上下文显式提供时作为关联记录。
   */
  normalizeHistoryEntry(entry = {}) {
    return {
      type: entry.type,
      ...(entry.dialogueId !== undefined ? { dialogueId: entry.dialogueId } : {}),
      ...(entry.nodeId !== undefined ? { nodeId: entry.nodeId } : {}),
      ...(entry.choiceIndex !== undefined ? { choiceIndex: entry.choiceIndex } : {}),
      ...(entry.choiceId !== undefined ? { choiceId: entry.choiceId } : {}),
      timestamp: entry.timestamp
    };
  }

  /**
   * 添加到历史记录
   * @param {Object} entry - 历史记录条目
   */
  addToHistory(entry) {
    this.history.push(this.normalizeHistoryEntry(entry));

    // 限制历史记录大小
    if (this.history.length > this.maxHistorySize) {
      this.history.shift();
    }
  }

  /**
   * 获取对话历史
   * @param {number} limit - 限制数量
   * @returns {Array} 历史记录
   */
  getHistory(limit = 10) {
    return this.history.slice(-limit);
  }

  /**
   * 清除历史记录
   */
  clearHistory() {
    this.history = [];
  }

  /**
   * 获取对话变量
   * @param {string} key - 变量键
   * @returns {*} 变量值
   */
  getVariable(key) {
    return this.currentDialogue ? this.currentDialogue.variables[key] : undefined;
  }

  /**
   * 设置对话变量
   * @param {string} key - 变量键
   * @param {*} value - 变量值
   */
  setVariable(key, value) {
    if (this.currentDialogue) {
      this.currentDialogue.variables[key] = value;
    }
  }

  /**
   * 历史正文来自曾经播放的对话定义：定义修复/更新后，旧 speaker/text/choiceText
   * 既会过时，也可能把历史编码污染永久复制进存档。因此写入、保存、读档统一只保留
   * 内容资源 ID；需要台词正文时按 dialogueId/nodeId 从当前对话定义查询。
   */
  serializeHistoryForSave(history = this.history) {
    return history.map(entry => this.normalizeHistoryEntry(entry));
  }

  /**
   * 保存对话状态
   * @returns {Object} 状态数据
   */
  saveState() {
    return {
      currentDialogueId: this.currentDialogue ? this.currentDialogue.id : null,
      currentNodeId: this.currentNode ? this.currentNode.id : null,
      variables: this.currentDialogue ? { ...this.currentDialogue.variables } : {},
      history: this.serializeHistoryForSave(),
      completedDialogues: [...this.completedDialogues]
    };
  }

  /**
   * 加载对话状态
   * @param {Object} stateData - 状态数据
   * @param {Object} context - 上下文数据
   */
  loadState(stateData, context = {}) {
    if (!stateData) {
      return;
    }

    // 读档会替换当前会话投影；在途 choice 的迟到结果不得写入恢复后的会话。
    this._pendingChoice = null;
    this.currentDialogue = null;
    this.currentNode = null;
    this.stopTypewriter();

    // 旧档可能保存了完整台词副本；恢复时同样剥离正文，避免污染继续驻留并在下次保存复发。
    if (stateData.history) {
      this.history = this.serializeHistoryForSave(stateData.history);
    }

    // 恢复已完成对话（决定 NPC 是否还会重复讲同一段剧情）
    if (Array.isArray(stateData.completedDialogues)) {
      this.completedDialogues = new Set(stateData.completedDialogues);
    }

    // 恢复对话
    if (stateData.currentDialogueId) {
      const dialogue = this.dialogues.get(stateData.currentDialogueId);
      if (dialogue) {
        this.currentDialogue = dialogue;

        // 恢复变量
        if (stateData.variables) {
          this.currentDialogue.variables = { ...stateData.variables };
        }

        // 恢复节点
        if (stateData.currentNodeId) {
          this.goToNode(stateData.currentNodeId, context);
        }
      }
    }
  }

  /**
   * 重置对话系统
   */
  reset() {
    this.currentDialogue = null;
    this.currentNode = null;
    this._pendingChoice = null;
    this.stopTypewriter();
    this.clearHistory();
  }

  /**
   * 清除所有对话
   */
  clearAllDialogues() {
    this.dialogues.clear();
    this.reset();
  }
}

export default DialogueSystem;
