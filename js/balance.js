// 数值平衡表（集中管理，来自 tools/simulate.js 三轮实测验证）
// 单位：金额=万元，面积=㎡，房价=元/晚，月薪=万元
window.BALANCE = {
  startMoney: 100,          // 初始资金（万）
  unitCost: 0.05,           // 造价 万/㎡（毛坯 500 元/㎡）
  areaPerFloor: 200,        // 每层面积 ㎡
  roomsPerFloor: 4,         // 每层房间数
  maxFloors: 8,             // 最高层数

  // 装修 4 档：costCoef 造价系数 / expAdd 体验加成 / rateMul 房价加成
  decor: [
    { label: "毛坯", costCoef: 1.0,  expAdd: 0,  rateMul: 1.0 },
    { label: "简装", costCoef: 1.35, expAdd: 25, rateMul: 1.2 },
    { label: "精装", costCoef: 1.8,  expAdd: 50, rateMul: 1.45 },
    { label: "豪华", costCoef: 2.4,  expAdd: 75, rateMul: 1.8 },
  ],

  // 员工：salary 月薪(万) / unlock 资金解锁门槛(万) / 加成
  staff: {
    housekeeper: { name: "保洁", salary: 0.4, exp: 15, unlock: 0,  desc: "打扫房间（需保洁间），体验+15" },
    reception:   { name: "前台", salary: 0.6, wait: 25, unlock: 5,  desc: "接待客人（需公共区），等待+25" },
    chef:        { name: "厨师", salary: 1.0, exp: 20, dine: 0.30, unlock: 20, desc: "饭堂烧饭（需饭堂），餐饮+30%，体验+20" },
    butler:      { name: "管家", salary: 1.5, premium: 0.25, exp: 10, unlock: 50, desc: "解决客户问题/维修，客单价+25%，体验+10" },
    driver:      { name: "司机", salary: 0.8, trans: 15, unlock: 8,  desc: "接送客人（需先买车），交通+15" },
  },

  maintainPerRoom: 0.005,    // 每间房每天维护费（万）：0.02 时低线城无法回本，改回 0.005 对齐目标回本周期
  utility: 0.03,            // 每天水电（万）

  // 评分四维权重
  w: { exp: 0.35, wait: 0.20, scenic: 0.25, trans: 0.20 },

  eventProb: 0.12,          // 每日随机事件概率（利好 58% / 灾害 42%，节假日另算）
  // 淡旺季（按公历月）：1-3、11-12 淡季；7-8、10 旺季；年均≈1.02
  season: { low: 0.9, high: 1.25, lowMonths: [1, 2, 3, 11, 12], highMonths: [7, 8, 10] },

  // 风景加成客单价系数（修复前 1/300，低线城市风景优势名存实亡）
  scenicRateCoef: 1 / 150,

  // 通关目标
  goal: { payback: true, score: 4.5, assetMul: 2 },  // 回本 + 评分4.5 + 资产翻倍
};

// ================= 车辆（接送服务用，需司机） =================
window.VEHICLES = [
  { id: 'sedan',   name: '轿车',   cost: 5,  capacity: 4,  comfort: 80, desc: '容量4人·舒适高' },
  { id: 'van',     name: '商务车', cost: 9,  capacity: 7,  comfort: 60, desc: '容量7人·均衡' },
  { id: 'minibus', name: '中巴车', cost: 18, capacity: 20, comfort: 45, desc: '容量20人·走量' },
];
// 接送目的地类型（真实周边 POI 用百度地图搜索）
window.POI_TYPES = [
  { kw: '机场', icon: '✈️' },
  { kw: '火车站', icon: '🚄' },
  { kw: '世界文化遗产', icon: '🛕' },
  { kw: '5A景区', icon: '🏔️' },
  { kw: '博物馆', icon: '🏛️' },
  { kw: '游乐园', icon: '🎢' },
  { kw: '景区', icon: '🏞️' },
];
window.FACILITIES = [
  { id: 'play',       name: '游乐项目', cost: 4,  expAdd: 15, outdoor: true, desc: '体验 +15/㎡（上限40，院子拖拽画）', icon: '🎡' },
  { id: 'garden',     name: '景观花园', cost: 3,  scenicAdd: 10, outdoor: true, desc: '风景 +10/㎡（上限40，院子拖拽画）', icon: '🌳' },
  { id: 'parking',    name: '停车场',   cost: 4,  transAdd: 10, outdoor: true, desc: '交通 +10/㎡（上限40，院子拖拽画）', icon: '🅿️' },
];
window.CALENDAR = {
  start: "2026-01-01",   // 游戏内起始日期
  forecastDays: 7,       // 提前预报天数
  // 国内法定节假日（公历近似；春节/端午/中秋按 2026 年实际公历）
  holidays: [
    { name: "元旦", m: 1, d: 1, len: 3, boost: 1.5 },
    { name: "春节", m: 2, d: 17, len: 7, boost: 1.9 },
    { name: "清明", m: 4, d: 5, len: 3, boost: 1.3 },
    { name: "五一", m: 5, d: 1, len: 5, boost: 1.6 },
    { name: "端午", m: 6, d: 19, len: 3, boost: 1.3 },
    { name: "中秋", m: 9, d: 25, len: 3, boost: 1.4 },
    { name: "国庆", m: 10, d: 1, len: 7, boost: 1.7 },
  ],
  // 大型活动（随机，利好客流）
  events: [
    { name: "城市音乐节", boost: 1.45 },
    { name: "国际马拉松", boost: 1.35 },
    { name: "美食文化节", boost: 1.3 },
    { name: "旅游博览会", boost: 1.4 },
    { name: "明星演唱会", boost: 1.5 },
  ],
  // 气象灾害（随机，利空客流）
  disasters: [
    { name: "台风过境", impact: 0.5, desc: "客源锐减" },
    { name: "暴雨天气", impact: 0.7, desc: "出行受阻" },
    { name: "高温酷暑", impact: 0.85, desc: "客流略降" },
    { name: "寒潮来袭", impact: 0.75, desc: "客流下降" },
  ],
};
