// 城市五档（客源基数 / 地价万 / 基准房价元 / 风景 / 交通）
window.CITIES = {
  tier1: { name: "一线城市",   base: 14, land: 40, rate: 1000, scenic: 55, transport: 85, tag: "客源多·地贵·赚钱快" },
  tier2: { name: "新一线城市", base: 12, land: 28, rate: 720,  scenic: 60, transport: 75, tag: "均衡稳健" },
  tier3: { name: "二线城市",   base: 10, land: 18, rate: 500,  scenic: 65, transport: 65, tag: "性价比之选" },
  tier4: { name: "三线城市",   base: 8,  land: 11, rate: 350,  scenic: 70, transport: 55, tag: "风景渐佳·客流少" },
  tier5: { name: "四线/县城",  base: 7,  land: 6,   rate: 300,  scenic: 75, transport: 45, tag: "地极便宜·风景绝佳" },
};
