// 城市等级映射：tier1一线 / tier2新一线 / tier3二线 / tier4三线 / tier5四线
// 覆盖主要城市，其余默认三线；自治州/地区/盟/林区按四线
window.CITY_TIER = {
  // 一线
  "北京市": "tier1", "上海市": "tier1", "广州市": "tier1", "深圳市": "tier1",
  // 新一线
  "成都市": "tier2", "杭州市": "tier2", "重庆市": "tier2", "武汉市": "tier2", "西安市": "tier2",
  "苏州市": "tier2", "天津市": "tier2", "南京市": "tier2", "郑州市": "tier2", "长沙市": "tier2",
  "东莞市": "tier2", "沈阳市": "tier2", "青岛市": "tier2", "合肥市": "tier2", "佛山市": "tier2",
  // 二线（省会 + 重点地级市）
  "济南市": "tier3", "福州市": "tier3", "厦门市": "tier3", "昆明市": "tier3", "南宁市": "tier3",
  "贵阳市": "tier3", "南昌市": "tier3", "太原市": "tier3", "石家庄市": "tier3", "哈尔滨市": "tier3",
  "长春市": "tier3", "大连市": "tier3", "宁波市": "tier3", "无锡市": "tier3", "温州市": "tier3",
  "泉州市": "tier3", "兰州市": "tier3", "乌鲁木齐市": "tier3", "银川市": "tier3", "西宁市": "tier3",
  "海口市": "tier3", "三亚市": "tier3", "呼和浩特市": "tier3", "拉萨市": "tier3", "南通市": "tier3",
  "常州市": "tier3", "徐州市": "tier3", "烟台市": "tier3", "潍坊市": "tier3", "绍兴市": "tier3",
  "嘉兴市": "tier3", "金华市": "tier3", "台州市": "tier3", "珠海市": "tier3", "惠州市": "tier3",
  "中山市": "tier3", "洛阳市": "tier3", "襄阳市": "tier3", "宜昌市": "tier3", "岳阳市": "tier3",
  "株洲市": "tier3", "湘潭市": "tier3", "绵阳市": "tier3", "唐山市": "tier3", "保定市": "tier3",
};
// 城市名 → 等级档位
window.cityTier = function (name) {
  if (window.CITY_TIER[name]) return window.CITY_TIER[name];
  if (/(?:自治州|地区|盟|林区)$/.test(name)) return "tier5";
  return "tier4";
};
