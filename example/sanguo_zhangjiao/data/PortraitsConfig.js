/**
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 */

/**
 * PortraitsConfig - 对话头像配置
 *
 * 定义所有对话中使用的头像 key 与图片路径的映射。
 * DialogueBox 会根据对话节点的 portrait 字段查找此配置加载图片。
 *
 * 路径相对于 index.html 所在目录（example/sanguo_zhangjiao/）。
 */
export const PortraitsConfig = {
  zhangjiao:  'assets/images/zhangjiao.png',
  player:     'assets/images/zhujiao-dialogue.jpg',   // 主角对话半身像
  huangjin_messenger: 'assets/images/huangjin-messenger.png',   // 黄巾信使
  huangjin_scout:     'assets/images/huangjin-scout.png',       // 黄巾斥候
  huangjin_soldier:   'assets/images/huangjin-soldier.png',     // 黄巾残兵
  refugee_woman:      'assets/images/refugee-mother-portrait.png', // 孩童母亲（女性正脸头像）
  refugee_child:      'assets/images/refugee-child-portrait.png',  // 被救的男童（孩童正脸头像）
  one_armed_refugee:  'assets/images/one-armed-refugee.png',    // 断臂饥民
  county_lieutenant:   'assets/images/county-lieutenant.png',     // S02 广宗县尉（问罪官军）
};

export default PortraitsConfig;
