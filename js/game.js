const B = window.BALANCE, CITIES = window.CITIES;
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ================= 方格网格规划 =================
let gridCanvas, gridCtx;
let offCanvas, offCtx;
let CELL = 34; const MARGIN = 40;
let currentTool = 'room';
const ELEMENT_COLORS = { corridor: '#bdbdbd', stair: '#5b8dd9', balcony: '#a8d8ea', public: '#e8a84c', canteen: '#d98c5f', cleaning: '#7fa8c9', garden: '#8fbf6a', parking: '#8a97a8', play: '#e8b84c' };
const ELEMENT_LABELS = { corridor: '走廊', stair: '楼梯', balcony: '阳台', public: '公共区', canteen: '饭堂', cleaning: '保洁间', garden: '景观', parking: '停车', play: '游乐' };
const OUTDOOR_TYPES = ['garden', 'parking', 'play'];
const TOOL_TIPS = {
  room: '🛏️ 房间：拖拽画客房（小6-10㎡ / 中10-16㎡ / 大>16㎡）',
  corridor: '🚪 走廊：拖拽画通道，连通房间到出口/楼梯',
  stair: '🪜 楼梯间：面积≥楼层数（1格宽×N格长），连通上下楼',
  balcony: '🌅 阳台：可选，拖拽给房间加阳台',
  public: '🏛️ 公共区：一楼必备（大厅/前台），有公共区才能招前台',
  canteen: '🍜 饭堂：拖拽画饭堂，有饭堂 + 厨师才能卖餐收入',
  cleaning: '🧹 保洁间：拖拽画保洁间，每格可服务 6 间房，有保洁间才能招保洁',
  garden: '🌳 景观：拖拽画花园（仅一楼院子，风景+10/㎡，上限40）',
  parking: '🅿️ 停车场：拖拽画车位区（仅一楼院子，交通+10/㎡，上限40）；有停车位才能买车',
  play: '🎡 游乐：拖拽画游乐区（仅一楼院子，体验+15/㎡，上限40）',
  eraser: '🧹 橡皮擦：点击某个方块，删除它',
};
function updateToolTip() {
  const tip = document.querySelector('.scene-tip');
  if (!tip) return;
  const outdoor = OUTDOOR_TYPES.includes(currentTool);
  const floorLimit = outdoor && state.currentFloor > 0;
  tip.textContent = (TOOL_TIPS[currentTool] || '') + (floorLimit ? '（⚠️ 仅一楼地面可放）' : '');
}
let gridInited = false;
function initGrid() {
  gridCanvas = $('sceneCanvas');
  gridCtx = gridCanvas.getContext('2d');
  if (!gridInited) {
    gridInited = true;
    gridCanvas.addEventListener('mousedown', onGridDown);
    gridCanvas.addEventListener('mousemove', onGridMove);
    gridCanvas.addEventListener('mouseup', onGridUp);
    gridCanvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      CELL = Math.max(17, Math.min(68, CELL + (e.deltaY > 0 ? -4 : 4)));
      drawGrid();
    }, { passive: false });
  }
  offCanvas = document.createElement('canvas');
  offCtx = offCanvas.getContext('2d');
  updateToolTip();
  drawGrid();
}
function currentPlot() { return state.plots[0]; }
function currentFloor() { return state.floors[state.currentFloor]; }
function currentRooms() { return currentFloor().rooms; }
// 支出记账：资本性支出(建房/设施/车辆)计入投资并冲减累计利润，费用性支出(招聘/营销)冲减累计利润
// 使「回本」= 累计净利≥0 反映真实全部投入
function spendCapEx(v) { state.money -= v; state.totalInvest += v; state.cumProfit -= v; }
function spendExpense(v) { state.money -= v; state.cumProfit -= v; }
// 某栋楼的一楼包围盒（外轮廓）
// 连通聚类：把相邻的室内元素聚成一栋房子
function clusterElements(elements) {
  if (!elements.length) return [];
  const owner = {};
  elements.forEach((el, idx) => {
    for (let x = el.x; x < el.x + el.w; x++)
      for (let y = el.y; y < el.y + el.h; y++) owner[x + ',' + y] = idx;
  });
  const visited = new Set();
  const clusters = [];
  elements.forEach((el, idx) => {
    if (visited.has(idx)) return;
    const cluster = []; const queue = [idx]; visited.add(idx);
    while (queue.length) {
      const cur = queue.shift(); cluster.push(cur);
      const ce = elements[cur];
      for (let x = ce.x; x < ce.x + ce.w; x++)
        for (let y = ce.y; y < ce.y + ce.h; y++)
          [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].forEach(([nx, ny]) => {
            const o = owner[nx + ',' + ny];
            if (o !== undefined && !visited.has(o)) { visited.add(o); queue.push(o); }
          });
    }
    const els = cluster.map((i) => elements[i]);
    clusters.push({ els, bounds: {
      x1: Math.min(...els.map((e) => e.x)), y1: Math.min(...els.map((e) => e.y)),
      x2: Math.max(...els.map((e) => e.x + e.w)), y2: Math.max(...els.map((e) => e.y + e.h)),
    }});
  });
  return clusters;
}
// 自动识别房子：一楼（第 0 层）的室内元素按连通性聚类
function detectBuildings() {
  const f0 = state.floors[0];
  // 户外设施(花园/停车/游乐)不属于房子主体，不计入外轮廓
  return clusterElements([...f0.rooms.map((r) => ({ ...r, type: 'room' })), ...f0.elements.filter((el) => !OUTDOOR_TYPES.includes(el.type))]);
}
function roomTypeOf(area) { return area <= 10 ? '小房间' : area <= 16 ? '中房间' : '大房间(套房)'; }
// 房间入住价格：与房型大小成正比（面积/10 为系数）
function roomRate(r) {
  return Math.round(curRate() * (r.w * r.h) / 10);
}
function randomGuestName() { return randomName(); }
// 房间名：楼层 + 房号（2位），如 101、201
function roomName(fIdx, rIdx) {
  return String(fIdx + 1) + String(rIdx + 1).padStart(2, '0');
}
const ROOM_COLORS = { vacant: '#8fd09a', occupied: '#e87474', booked: '#f2c14e', dirty: '#8a7663' };
// 静态层（地块/网格/房间/元素/设施/外轮廓）画到离屏，拖拽时只画预览
function renderStatic() {
  const plot = currentPlot();
  const W = plot.w * CELL + MARGIN * 2, H = plot.h * CELL + MARGIN * 2;
  const dpr = window.devicePixelRatio || 1;
  offCanvas.width = W * dpr; offCanvas.height = H * dpr;
  const saved = gridCtx;
  gridCtx = offCtx;
  gridCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  gridCtx.clearRect(0, 0, W, H);
  gridCtx.fillStyle = '#f3ecd8';
  gridCtx.fillRect(0, 0, W, H);
  gridCtx.fillStyle = '#f0e6d0';
  gridCtx.fillRect(MARGIN - 4, MARGIN - 4, plot.w * CELL + 8, plot.h * CELL + 8);
  gridCtx.strokeStyle = '#c9b98e';
  gridCtx.lineWidth = 2;
  gridCtx.strokeRect(MARGIN - 4, MARGIN - 4, plot.w * CELL + 8, plot.h * CELL + 8);
  for (let x = 0; x <= plot.w; x++) {
    for (let y = 0; y <= plot.h; y++) {
      gridCtx.strokeStyle = '#d8cba5';
      gridCtx.lineWidth = 1;
      gridCtx.strokeRect(MARGIN + x * CELL, MARGIN + y * CELL, CELL, CELL);
    }
  }
  // 上层时先画下层外墙轮廓（虚线参考线）
  if (state.currentFloor > 0) drawFloorBoundary(state.currentFloor - 1, '#a55f33', 2.5, true);
  currentRooms().forEach((r, i) => drawRoom(r, i));
  currentFloor().elements.forEach(drawElement);
  state.facilities.forEach(drawFacility);
  drawOuterBoundary();
  gridCtx = saved;
}
function drawGrid(staticRender = true) {
  if (!gridCtx) return;
  if (staticRender) renderStatic();
  const plot = currentPlot();
  const W = plot.w * CELL + MARGIN * 2, H = plot.h * CELL + MARGIN * 2;
  const dpr = window.devicePixelRatio || 1;
  gridCanvas.width = W * dpr; gridCanvas.height = H * dpr;
  gridCanvas.style.width = W + 'px'; gridCanvas.style.height = H + 'px';
  gridCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  gridCtx.clearRect(0, 0, W, H);
  gridCtx.drawImage(offCanvas, 0, 0, W, H);
  if (dragStart && dragCur) {
    const r = rectOf(dragStart, dragCur);
    gridCtx.fillStyle = 'rgba(74,144,217,0.35)';
    gridCtx.fillRect(MARGIN + r.x * CELL, MARGIN + r.y * CELL, r.w * CELL, r.h * CELL);
    gridCtx.fillStyle = '#3d2b1f';
    gridCtx.font = 'bold 13px sans-serif';
    gridCtx.textAlign = 'center';
    gridCtx.fillText(r.w + '×' + r.h + ' = ' + (r.w * r.h) + '㎡', MARGIN + (r.x + r.w / 2) * CELL, MARGIN + (r.y + r.h / 2) * CELL);
  }
}
function drawRoom(r, rIdx) {
  const x = MARGIN + r.x * CELL, y = MARGIN + r.y * CELL;
  const w = r.w * CELL, h = r.h * CELL;
  const c = ROOM_COLORS[r.status] || ROOM_COLORS.vacant;
  gridCtx.fillStyle = c;
  gridCtx.fillRect(x, y, w, h);
  gridCtx.strokeStyle = '#8a8a8a';
  gridCtx.lineWidth = 1;
  gridCtx.strokeRect(x, y, w, h);
  gridCtx.fillStyle = '#fff';
  gridCtx.font = 'bold 12px sans-serif';
  gridCtx.textAlign = 'center';
  gridCtx.fillText(roomName(state.currentFloor, rIdx), x + w / 2, y + h / 2 - 5);
  gridCtx.fillText(r.w * r.h + '㎡', x + w / 2, y + h / 2 + 12);
}
function drawElement(el) {
  const x = MARGIN + el.x * CELL, y = MARGIN + el.y * CELL;
  const w = el.w * CELL, h = el.h * CELL;
  gridCtx.fillStyle = ELEMENT_COLORS[el.type] || '#ccc';
  gridCtx.fillRect(x, y, w, h);
  // 走廊不画边框/文字（相邻走廊自动融合，无内部墙），其他元素保持边框
  if (el.type !== 'corridor') {
    gridCtx.strokeStyle = '#8a8a8a';
    gridCtx.lineWidth = 1;
    gridCtx.strokeRect(x, y, w, h);
    gridCtx.fillStyle = '#fff';
    gridCtx.font = 'bold 11px sans-serif';
    gridCtx.textAlign = 'center';
    gridCtx.fillText(ELEMENT_LABELS[el.type] || el.type, x + w / 2, y + h / 2 + 4);
  }
}
// 画指定楼层的房子外轮廓（上层时用虚线画下层参考线）
function drawFloorBoundary(floorIdx, color, lineWidth, dash) {
  const floor = state.floors[floorIdx];
  if (!floor) return;
  const plot = currentPlot();
  const grid = Array(plot.h).fill(null).map(() => Array(plot.w).fill(false));
  floor.rooms.forEach((r) => { for (let x = r.x; x < r.x + r.w; x++) for (let y = r.y; y < r.y + r.h; y++) if (y < plot.h && x < plot.w) grid[y][x] = true; });
  floor.elements.forEach((el) => {
    if (OUTDOOR_TYPES.includes(el.type)) return;   // 户外设施不画进房子外轮廓
    for (let x = el.x; x < el.x + el.w; x++) for (let y = el.y; y < el.y + el.h; y++) if (y < plot.h && x < plot.w) grid[y][x] = true;
  });
  gridCtx.strokeStyle = color;
  gridCtx.lineWidth = lineWidth;
  if (dash) gridCtx.setLineDash([6, 4]);
  gridCtx.beginPath();
  for (let y = 0; y < plot.h; y++) for (let x = 0; x < plot.w; x++) {
    if (!grid[y][x]) continue;
    const px = MARGIN + x * CELL, py = MARGIN + y * CELL;
    if (y === 0 || !grid[y - 1][x]) { gridCtx.moveTo(px, py); gridCtx.lineTo(px + CELL, py); }
    if (y === plot.h - 1 || !grid[y + 1][x]) { gridCtx.moveTo(px, py + CELL); gridCtx.lineTo(px + CELL, py + CELL); }
    if (x === 0 || !grid[y][x - 1]) { gridCtx.moveTo(px, py); gridCtx.lineTo(px, py + CELL); }
    if (x === plot.w - 1 || !grid[y][x + 1]) { gridCtx.moveTo(px + CELL, py); gridCtx.lineTo(px + CELL, py + CELL); }
  }
  gridCtx.stroke();
  gridCtx.setLineDash([]);
}
// 当前层房子外轮廓：黑色实线
function drawOuterBoundary() {
  drawFloorBoundary(state.currentFloor, '#1a1a1a', 4, false);
}
function drawFacility(f) {
  const x = MARGIN + f.x * CELL, y = MARGIN + f.y * CELL;
  const def = facilityDef(f.type) || {};
  gridCtx.fillStyle = 'rgba(255,255,255,0.82)';
  gridCtx.fillRect(x + 2, y + 2, CELL - 4, CELL - 4);
  gridCtx.strokeStyle = '#8b5e34';
  gridCtx.lineWidth = 1.5;
  gridCtx.strokeRect(x + 2, y + 2, CELL - 4, CELL - 4);
  gridCtx.font = '20px sans-serif';
  gridCtx.textAlign = 'center';
  gridCtx.fillText(def.icon || '🏠', x + CELL / 2, y + CELL / 2 + 7);
}
function eventToCell(e) {
  const rect = gridCanvas.getBoundingClientRect();
  const plot = currentPlot();
  const W = plot.w * CELL + MARGIN * 2, H = plot.h * CELL + MARGIN * 2;
  const px = (e.clientX - rect.left) / rect.width * W;   // 用 CSS 像素宽，不用物理像素（DPR 会导致错位）
  const py = (e.clientY - rect.top) / rect.height * H;
  return { x: Math.floor((px - MARGIN) / CELL), y: Math.floor((py - MARGIN) / CELL) };
}
// 橡皮擦：点击删除某个方块（房间/走廊/楼梯/阳台/公共区/设施）
function eraseAt(x, y) {
  const f = currentFloor();
  const roomIdx = f.rooms.findIndex((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
  if (roomIdx >= 0) { f.rooms.splice(roomIdx, 1); drawGrid(); render(); saveGame(); return; }
  const elIdx = f.elements.findIndex((el) => x >= el.x && x < el.x + el.w && y >= el.y && y < el.y + el.h);
  if (elIdx >= 0) { f.elements.splice(elIdx, 1); drawGrid(); render(); saveGame(); return; }
  const facIdx = state.facilities.findIndex((fc) => fc.x === x && fc.y === y);
  if (facIdx >= 0) { state.facilities.splice(facIdx, 1); drawGrid(); render(); saveGame(); }
}
function rectOf(a, b) { return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 }; }
let dragStart = null, dragCur = null;
let drawQueued = false;
function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; drawGrid(false); });
}
function onGridDown(e) {
  const c = eventToCell(e);
  const plot = currentPlot();
  if (c.x < 0 || c.y < 0 || c.x >= plot.w || c.y >= plot.h) return;
  if (placingFacility) { onSceneClick(e); return; }   // 点击放置模式（室内设施）
  if (currentTool === 'eraser') { eraseAt(c.x, c.y); return; }
  dragStart = c; dragCur = c;
}
function onGridMove(e) { if (dragStart) { dragCur = eventToCell(e); requestDraw(); } }
function onGridUp(e) {
  if (!dragStart) return;
  const c = eventToCell(e);
  const plot = currentPlot();
  dragCur = { x: Math.max(0, Math.min(c.x, plot.w - 1)), y: Math.max(0, Math.min(c.y, plot.h - 1)) };
  const r = rectOf(dragStart, dragCur);
  dragStart = null; dragCur = null;
  if (r.w * r.h < 6 && currentTool === 'room') { alert('房间面积至少 6㎡'); drawGrid(); return; }
  addElement(r.x, r.y, r.w, r.h);
}
function addElement(x, y, w, h) {
  const area = w * h;
  const outdoor = OUTDOOR_TYPES.includes(currentTool);
  // 同层重叠校验：房间/室内元素/户外设施互不重叠
  const f = currentFloor();
  const overlaps = (a) => x < a.x + a.w && x + w > a.x && y < a.y + a.h && y + h > a.y;
  if (f.rooms.some(overlaps) || f.elements.some(overlaps)) { alert('与已有建筑重叠，请选择空白区域'); drawGrid(); return; }
  // 上层不能超出某栋房子的一楼外轮廓（自动识别，仅室内元素）
  if (state.currentFloor > 0 && !outdoor) {
    const buildings = detectBuildings();
    if (!buildings.length) { alert('请先在一楼规划，再规划上层'); drawGrid(); return; }
    const within = buildings.some((b) => x >= b.bounds.x1 && y >= b.bounds.y1 && x + w <= b.bounds.x2 && y + h <= b.bounds.y2);
    if (!within) { alert('上层不能超出一楼外轮廓'); drawGrid(); return; }
  }
  // 户外设施（景观/停车/游乐）：只能放在一楼，按面积计费，按面积计入评分（每类上限40）
  if (outdoor) {
    if (state.currentFloor > 0) { alert('周边设施只能放在一楼的院子（地面层）'); drawGrid(); return; }
    const cost = +(area * 0.2).toFixed(1);
    if (state.money < cost) { alert('资金不足（需 ' + cost + ' 万）'); drawGrid(); return; }
    spendCapEx(cost);
    currentFloor().elements.push({ id: Date.now() + Math.random(), x, y, w, h, type: currentTool });
    drawGrid(); render(); saveGame();
    return;
  }
  if (currentTool === 'room') {
    if (area < 6) { alert('房间面积至少 6㎡'); drawGrid(); return; }
    const cost = +(area * 0.5).toFixed(1);
    if (state.money < cost) { alert('资金不足（需 ' + cost + ' 万）'); drawGrid(); return; }
    spendCapEx(cost);
    currentRooms().push({ id: Date.now() + Math.random(), x, y, w, h, status: 'vacant' });
  } else {
    // 楼梯间：面积 ≥ 楼层数（1格宽 × 层数格长）
    if (currentTool === 'stair') {
      const need = state.floors.length;
      if (area < need) { alert('楼梯间面积需 ≥ ' + need + '㎡（1格宽 × ' + need + '格长，随楼层增加）'); drawGrid(); return; }
    }
    const cost = +(area * 0.3).toFixed(1);
    if (state.money < cost) { alert('资金不足（需 ' + cost + ' 万）'); drawGrid(); return; }
    spendCapEx(cost);
    currentFloor().elements.push({ id: Date.now() + Math.random(), x, y, w, h, type: currentTool });
  }
  drawGrid();
  render();
  saveGame();
}
// 房间一览表
function renderRoomList() {
  const box = $('roomList');
  if (!box) return;
  const rooms = state.floors.reduce((s, f) => s.concat(f.rooms), []);
  if (!rooms.length) { box.innerHTML = '<p class="rp-empty">暂无房间，在网格上拖拽画房间</p>'; return; }
  const statusText = { occupied: '入住', booked: '预定', vacant: '空房', dirty: '很脏' };
  const items = [];
  state.floors.forEach((f, fIdx) => {
    f.rooms.forEach((r, rIdx) => {
      items.push({ name: roomName(fIdx, rIdx), r });
    });
  });
  box.innerHTML = items.map(({ name, r }) => {
    const area = r.w * r.h;
    return `<div class="room-item ${r.status}"><span>${name} ${r.w}×${r.h}(${area}㎡)${roomTypeOf(area)}</span><b>${statusText[r.status]}</b></div>`;
  }).join('');
}
// 房间大表（行=楼层，列=房间，每格显示入住人数/顾客/状态/房型/价格）
function renderRoomTable() {
  const box = $('roomTable');
  if (!box) return;
  const statusText = { occupied: '入住', booked: '预定', vacant: '空房', dirty: '很脏' };
  const maxRooms = Math.max(...state.floors.map((f) => f.rooms.length), 0);
  if (!maxRooms) { box.innerHTML = '<p class="rp-empty">暂无房间</p>'; return; }
  let html = '<table class="rt-table"><thead><tr><th>楼层</th>';
  for (let i = 0; i < maxRooms; i++) html += `<th>房间${i + 1}</th>`;
  html += '</tr></thead><tbody>';
  state.floors.forEach((f, fIdx) => {
    html += `<tr><td class="rt-floor">${fIdx + 1}F</td>`;
    for (let i = 0; i < maxRooms; i++) {
      const r = f.rooms[i];
      if (!r) { html += '<td class="rt-empty">—</td>'; continue; }
      const guests = r.guests || [];
      const names = guests.length ? guests.join('、') : '—';
      html += `<td class="rt-cell ${r.status}">
        <div class="rt-room">${roomName(fIdx, i)}</div>
        <div class="rt-line">${guests.length}人 · ${names}</div>
        <div class="rt-line">${statusText[r.status]} · ${roomTypeOf(r.w * r.h)}</div>
        <div class="rt-rate">¥${r.rate || 0}</div>
      </td>`;
    }
    html += '</tr>';
  });
  html += '</tbody></table>';
  box.innerHTML = html;
}
// 楼层切换
function renderFloorTabs() {
  const box = $('floorTabs');
  if (!box) return;
  box.innerHTML = state.floors.map((f, i) => `<button class="${i === state.currentFloor ? 'active' : ''}" data-f="${i}" type="button">${i + 1}F</button>`).join('');
  box.querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => { state.currentFloor = +btn.dataset.f; renderFloorTabs(); drawGrid(); renderRoomList(); updateToolTip(); };
  });
}
function addFloor() {
  if (state.floors.length >= B.maxFloors) { alert('已达最高 ' + B.maxFloors + ' 层'); return; }
  if (state.money < 30) { alert('加盖一层需 30 万'); return; }
  spendCapEx(30);
  state.builtFloors++;
  const newFloor = { rooms: [], elements: [] };
  // 自动复制一楼楼梯间到新楼层（楼梯垂直贯通，位置一致；面积不足时自动延长）
  state.floors[0].elements.filter((el) => el.type === 'stair').forEach((st) => {
    const need = state.floors.length + 1;   // 新楼层的层数
    newFloor.elements.push({ ...st, h: Math.max(st.h, need), id: Date.now() + Math.random(), auto: true });
  });
  state.floors.push(newFloor);
  state.currentFloor = state.floors.length - 1;
  renderFloorTabs();
  drawGrid();
  renderRoomList();
  render();
  saveGame();
}
// 建筑合规校验（一楼需公共区、多层需楼梯间）
function checkBuildingRules() {
  const msgs = [];
  const f0 = state.floors[0];
  if (f0 && !f0.elements.some((el) => el.type === 'public')) msgs.push('一楼缺公共区域');
  if (state.floors.length > 1 && !state.floors.some((f) => f.elements.some((el) => el.type === 'stair'))) msgs.push('多层缺楼梯间');
  return msgs;
}
function buyPlot() {
  if (state.money < 50) { alert('扩建地块需 50 万'); return; }
  spendCapEx(50);
  // 扩建当前地块：长宽各 +5 格（原「买新地块」地块从未被使用，属扣钱陷阱，已改为扩地）
  const p = currentPlot();
  p.w += 5; p.h += 5;
  render();
  drawGrid();
  saveGame();
}
// 每日更新房间状态（入住红/预定黄/空房绿/脏房褐）；脏房需保洁打扫，保洁不足会越积越多
function updateRoomStatus(guests) {
  const stairOk = state.floors.length <= 1 || state.floors.some((f) => f.elements.some((el) => el.type === 'stair'));
  const allRooms = state.floors.reduce((s, f) => s.concat(f.rooms), []);
  const usable = stairOk ? allRooms : state.floors[0].rooms;
  if (!usable.length) { allRooms.forEach((r) => { r.status = 'vacant'; r.guests = []; }); return; }
  // 保洁强度：没有保洁 → 100（最忙）；有保洁按人手算
  const hkBusy = staffBusynessByRole('housekeeper');
  const hasHK = hasRole('housekeeper');
  // 1) 昨天脏的房间：保洁有空就清理，忙不过来就继续脏着
  usable.forEach((r) => {
    if (r.status !== 'dirty') return;
    if (r.cleaned) { r.cleaned = false; }
    const cleanChance = hasHK ? clamp(1.2 - hkBusy / 100, 0.15, 1) : 0.12;
    if (Math.random() < cleanChance) { r.status = 'vacant'; r.cleaned = true; }
  });
  // 2) 剩下的房间（非脏房）重新分配入住/预定/空房
  const clean = usable.filter((r) => r.status !== 'dirty');
  const occRate = Math.min(guests / Math.max(clean.length, 1), 1);
  clean.forEach((r) => {
    if (r.cleaned) { r.cleaned = false; return; }   // 刚打扫完的房间当天不再分配
    const roll = Math.random();
    if (roll < occRate) {
      r.status = 'occupied';
      const n = Math.min(1 + Math.floor(r.w * r.h / 6), 4);   // 按面积定入住人数
      r.guests = Array.from({ length: n }, () => randomGuestName());
      r.rate = roomRate(r);
    } else if (roll < occRate + 0.2) {
      r.status = 'booked';
      r.guests = [];
    } else {
      r.status = 'vacant';
      r.guests = [];
    }
  });
  // 3) 退房后变脏：没保洁 / 保洁间容量不够（x 格只服务 6x 间房）/ 忙碌>80 → 脏房越积越多
  const overCap = rooms() > cleaningCapacity();
  const dirtyChance = !hasHK ? 0.35 : overCap ? 0.30 : hkBusy > 80 ? 0.30 : hkBusy > 50 ? 0.14 : 0.03;
  clean.forEach((r) => {
    if ((r.status === 'vacant' || r.status === 'booked') && Math.random() < dirtyChance) { r.status = 'dirty'; r.guests = []; }
  });
  // 缺楼梯时上层房间不可出租
  allRooms.forEach((r) => { if (!usable.includes(r)) { r.status = 'vacant'; r.guests = []; } });
}
// 脏房不可出租（次日结算从可用房中扣除）
function dirtyRoomCount() {
  const stairOk = state.floors.length <= 1 || state.floors.some((f) => f.elements.some((el) => el.type === 'stair'));
  const usable = stairOk ? state.floors.reduce((s, f) => s.concat(f.rooms), []) : state.floors[0].rooms;
  return usable.filter((r) => r.status === 'dirty').length;
}

// ================= 游戏状态 =================
const state = {
  money: B.startMoney,
  innName: null,
  city: null,
  builtFloors: 1,
  builtDecor: 0,
  style: 'xinjie',
  priceMul: 1.0,
  day: 0,
  totalInvest: 0,
  cumProfit: 0,
  paybackDay: null,
  won: false,
  selectedCity: null,
  forecast: [],
  records: [],
  reviews: [],
  staff: [],
  activeMarketing: null,
  facilities: [],
  vehicles: [],
  nearbyPOIs: [],
  plots: [{ x: 0, y: 0, w: 10, h: 10 }],
  floors: [{ rooms: [], elements: [] }],
  currentFloor: 0,
};
// 重置为全新开局（开新档时调用，避免继承上一档的资金/员工/记录）
function resetState() {
  state.money = B.startMoney;
  state.innName = '';
  state.city = null;
  state.builtFloors = 1;
  state.builtDecor = 0;
  state.style = 'xinjie';
  state.priceMul = 1.0;
  state.day = 0;
  state.totalInvest = 0;
  state.cumProfit = 0;
  state.paybackDay = null;
  state.won = false;
  state.selectedCity = null;
  state.forecast = [];
  state.records = [];
  state.reviews = [];
  state.staff = [];
  state.activeMarketing = null;
  state.facilities = [];
  state.vehicles = [];
  state.nearbyPOIs = [];
  state.plots = [{ x: 0, y: 0, w: 10, h: 10 }];
  state.floors = [{ rooms: [], elements: [] }];
  state.currentFloor = 0;
}

// ================= 营销活动 =================
const MARKETING = [
  { id: 'ad', name: '线上广告投放', cost: 2, days: 7, boost: 1.3, desc: '7 天客流 +30%' },
  { id: 'discount', name: '限时打折', cost: 0.5, days: 3, boost: 1.5, rateMul: 0.85, desc: '3 天房价 85 折，客流 +50%（营收约 +27%）' },
  { id: 'promo', name: '平台首页推广', cost: 5, days: 14, boost: 1.5, desc: '14 天客流 +50%' },
];
function marketingBoost() {
  const m = state.activeMarketing;
  return m && m.remaining > 0 ? m.boost : 1;
}
function marketingRateMul() {
  const m = state.activeMarketing;
  return m && m.remaining > 0 && m.rateMul ? m.rateMul : 1;
}

// ================= 周边设施效果 =================
const facilityDef = (type) => window.FACILITIES.find((f) => f.id === type) || {};
const facRooms = () => state.facilities.reduce((s, f) => s + (facilityDef(f.type).rooms || 0), 0);
// 户外设施(拖拽绘制,存于楼层 elements)按已绘面积计分,每类上限40分
function outdoorArea(type) {
  const f0 = state.floors[0];
  if (!f0) return 0;
  return f0.elements.filter((el) => el.type === type).reduce((s, el) => s + el.w * el.h, 0);
}
const facExp = () => state.facilities.reduce((s, f) => s + (facilityDef(f.type).expAdd || 0), 0) + Math.min(outdoorArea('play') * 15, 40);
const facScenic = () => state.facilities.reduce((s, f) => s + (facilityDef(f.type).scenicAdd || 0), 0) + Math.min(outdoorArea('garden') * 10, 40);
const facTrans = () => state.facilities.reduce((s, f) => s + (facilityDef(f.type).transAdd || 0), 0) + Math.min(outdoorArea('parking') * 10, 40);
const hasFac = (id) => state.facilities.some((f) => f.type === id);
// 室内功能区面积（饭堂/保洁间/公共区等拖拽画在楼层 elements 里）
function elementArea(type) {
  return state.floors.reduce((s, f) => s + f.elements.filter((el) => el.type === type).reduce((a, el) => a + el.w * el.h, 0), 0);
}
const hasCanteen = () => elementArea('canteen') > 0;
const hasPublicArea = () => state.floors[0] && state.floors[0].elements.some((el) => el.type === 'public');
const hasCleaningRoom = () => elementArea('cleaning') > 0;
// 保洁间容量：x 格可服务 6x 个房间
const cleaningCapacity = () => elementArea('cleaning') * 6;
const hasParking = () => elementArea('parking') > 0;
// 岗位前置条件（设施/车辆）；返回缺什么，满足返回 null
function roleRequirement(role) {
  if (role === 'housekeeper' && !hasCleaningRoom()) return '需要先画一间「保洁间」';
  if (role === 'reception' && !hasPublicArea()) return '需要一楼有「公共区」';
  if (role === 'chef' && !hasCanteen()) return '需要先画一间「饭堂」';
  if (role === 'driver' && state.vehicles.length === 0) return '需要先买一辆车';
  return null;
}
const vehicleDef = (type) => window.VEHICLES.find((v) => v.id === type) || {};
// 接送收入（需司机 + 有车 + 周边有 POI）
function transportIncome(guests) {
  if (!hasRole('driver') || state.vehicles.length === 0 || state.nearbyPOIs.length === 0) return 0;
  const demand = guests * 0.3;   // 30% 旅客有接送需求
  const capacity = state.vehicles.reduce((s, v) => s + (vehicleDef(v.type).capacity || 0), 0);
  const served = Math.min(demand, capacity);
  return served * 0.06;          // 每人接送收入 0.06 万（修复前 0.025 万，车辆永远回不了本）
}

// ================= 日历与预报 =================
const CAL = window.CALENDAR;
const START_TS = new Date(CAL.start + 'T00:00:00').getTime();
function dateOf(day) { return new Date(START_TS + day * 86400000); }
function fmtDate(d) { return `${d.getMonth() + 1}月${d.getDate()}日`; }
function holidayOn(day) {
  const d = dateOf(day);
  for (const h of CAL.holidays) {
    if (d.getMonth() + 1 === h.m && d.getDate() >= h.d && d.getDate() < h.d + h.len) return h;
  }
  return null;
}
// 预生成未来 60 天事件表（节假日固定 + 活动/灾害随机）
// 给某一天生成预报事件（节假日固定；其余按 eventProb 随机：利好多、灾害少）
function pushDayEvent(day) {
  const h = holidayOn(day);
  if (h) { state.forecast.push({ day, type: 'holiday', name: h.name, boost: h.boost }); return; }
  const p = B.eventProb ?? 0.12;
  if (Math.random() < p * 0.58) {
    const e = CAL.events[Math.floor(Math.random() * CAL.events.length)];
    state.forecast.push({ day, type: 'event', name: e.name, boost: e.boost });
  } else if (Math.random() < p * 0.42) {
    const d = CAL.disasters[Math.floor(Math.random() * CAL.disasters.length)];
    state.forecast.push({ day, type: 'disaster', name: d.name, impact: d.impact, desc: d.desc });
  }
}
function generateForecast() {
  state.forecast = [];
  // 修复：只生成 60 天导致清明/五一/端午/中秋/国庆全部失效，改为整年 365 天
  for (let day = 1; day <= 365; day++) pushDayEvent(day);
}
// 经营超过已生成范围时继续补充预报（次年节假日按公历月日重复，春节/端午/中秋为近似）
function ensureForecast() {
  let maxDay = 0;
  for (const ev of state.forecast) maxDay = Math.max(maxDay, ev.day);
  const target = Math.max(state.day + CAL.forecastDays, 365);
  for (let day = maxDay + 1; day <= target; day++) pushDayEvent(day);
}
// 当天事件对客流的系数
function dayEventFactor(day) {
  let f = 1.0;
  for (const ev of state.forecast) {
    if (ev.day === day) f *= (ev.boost || ev.impact || 1.0);
  }
  return f;
}
function dayEventText(day) {
  const evs = state.forecast.filter((ev) => ev.day === day);
  if (!evs.length) return '';
  return evs.map((ev) => ev.type === 'disaster' ? `⚠️${ev.name}（${ev.desc}）` : `🎉${ev.name}`).join(' ');
}

// 当日天气（灾害优先，否则确定性伪随机）
const WEATHERS = ['晴', '多云', '阴', '小雨'];
// 天气对客流的小幅影响（灾害日的扣减由 forecast 的 impact 负责，不重复乘）
const WEATHER_MUL = { '晴': 1.05, '多云': 1.0, '阴': 0.97, '小雨': 0.92 };
function weatherOf(day) {
  const dis = state.forecast.find((ev) => ev.day === day && ev.type === 'disaster');
  if (dis) return dis.name;
  return WEATHERS[Math.abs(day * 2654435761) % WEATHERS.length];
}
function weatherFactor(day) {
  const m = WEATHER_MUL[weatherOf(day)];
  return m == null ? 1 : m;
}
// 民宿星级（0-5：评分 50% + 环境装修 30% + 容客 15% + 资金 5%）
function innStar(score) {
  const s = score ?? calcScore();
  const scoreStar = clamp(s / 20, 0, 5);
  const envStar = state.builtDecor / 3 * 5;   // 装修 4 档（0-3）映射到 0-5 星
  const capStar = clamp(rooms() / 16, 0, 2);
  const moneyStar = state.money > 0 ? clamp(Math.log10(state.money + 1) / 2, 0, 1) : 0;
  return clamp(scoreStar * 0.5 + envStar * 0.3 + capStar * 0.15 + moneyStar * 0.05, 0, 5);
}
function starLabel() {
  const s = innStar();
  return '★'.repeat(Math.floor(s)) + (s - Math.floor(s) >= 0.5 ? '☆' : '');
}

// ================= 招聘系统（简历 + 随机人物） =================
const SURNAMES = ['王','李','张','刘','陈','杨','黄','赵','吴','周','徐','孙','马','朱','胡','郭','何','林','罗','高','郑','梁','谢','宋','唐','许','韩','冯','邓','曹','彭','曾','肖','田','董','袁','潘','蒋','蔡','余','杜','叶','程','苏','魏','吕','丁','任','沈','姚'];
const GIVEN_CHARS = ['伟','芳','娜','敏','静','丽','强','磊','军','洋','勇','艳','杰','娟','涛','明','超','秀','霞','平','刚','桂','英','华','玉','萍','红','鹏','俊','辉','婷','雪','丹','玲','梅','海','燕','坤','飞','晨','浩','宇','欣','悦','佳','琪','雨','晴'];
function randomName() {
  const s = SURNAMES[Math.floor(Math.random() * SURNAMES.length)];
  const len = Math.random() < 0.65 ? 1 : 2;
  let g = '';
  for (let i = 0; i < len; i++) g += GIVEN_CHARS[Math.floor(Math.random() * GIVEN_CHARS.length)];
  return s + g;
}
// 住客评价：随机生成（分数受评分影响 + 随机波动）
const REVIEW_CITIES = ['北京','上海','广州','深圳','杭州','成都','南京','苏州','武汉','重庆','西安','长沙','青岛','厦门','昆明','丽江','桂林','三亚','哈尔滨','沈阳','天津','宁波','温州','绍兴','嘉兴','金华'];
const REVIEW_GOOD = ['环境超棒，服务贴心，下次还来！', '风景绝了，住得很舒服', '房间干净整洁，老板很热情', '位置好找，接送方便，好评！', '体验满分，性价比很高', '庭院漂亮，拍照很出片'];
const REVIEW_MID = ['性价比还行，就是房间略小', '整体不错，隔音一般', '服务可以，设施有点旧', '位置还行，停车不太方便'];
const REVIEW_BAD = ['隔音有点差，晚上吵', '卫生一般，需要改进', '服务响应慢，等了好久', '价格偏高，不太值'];
function randomRoomNo() {
  const occ = [];
  state.floors.forEach((f, fi) => f.rooms.forEach((r, ri) => { if (r.status === 'occupied') occ.push(roomName(fi, ri)); }));
  const all = state.floors.reduce((s, f, fi) => s.concat(f.rooms.map((r, ri) => roomName(fi, ri))), []);
  const pool = occ.length ? occ : all;
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : '—';
}
function generateReview(guests) {
  // 没房或当天无入住就不生成评价（修复：之前没房间也会刷出「—房」评价）
  const hasOccupied = state.floors.some((f) => f.rooms.some((r) => r.status === 'occupied'));
  if (guests < 1 || !hasOccupied) return null;
  const base = calcScore() / 20;   // 当前评分对应基础分（0-5）
  const score = Math.max(1, Math.min(5, +(base + (Math.random() - 0.5) * 0.8).toFixed(1)));
  const text = score >= 4 ? REVIEW_GOOD[Math.floor(Math.random() * REVIEW_GOOD.length)]
    : score >= 3 ? REVIEW_MID[Math.floor(Math.random() * REVIEW_MID.length)]
    : REVIEW_BAD[Math.floor(Math.random() * REVIEW_BAD.length)];
  return {
    name: randomName(),
    gender: Math.random() < 0.5 ? '先生' : '女士',
    from: REVIEW_CITIES[Math.floor(Math.random() * REVIEW_CITIES.length)],
    roomNo: randomRoomNo(),
    date: fmtDate(dateOf(state.day)),
    score, text,
  };
}
function randomPerson(role) {
  // 口碑越高、简历平均质量越高（需求：服务水平→招聘质量）
  const starLv = state.city ? clamp(calcScore() / 20, 0, 5) : 0;
  const ability = Math.round(clamp(42 + Math.random() * 40 + starLv * 5, 20, 100));
  const enthusiasm = Math.round(clamp(45 + Math.random() * 40 + starLv * 4, 20, 100));
  const age = 20 + Math.floor(Math.random() * 36);
  const education = ['高中', '大专', '本科', '硕士'][Math.floor(Math.random() * 4)];
  const eduCoef = { '高中': 0.85, '大专': 0.95, '本科': 1.1, '硕士': 1.3 }[education];
  const salary = +(B.staff[role].salary * (0.6 + ability / 100 * 0.7) * eduCoef).toFixed(1);
  return { id: Date.now() + Math.random(), role, name: randomName(), gender: Math.random() < 0.5 ? '男' : '女', age, ability, enthusiasm, education, salary };
}
function generateResumes(role, count) {
  const list = [];
  for (let i = 0; i < count; i++) list.push(randomPerson(role));
  return list.sort((a, b) => b.ability - a.ability);
}
const hasRole = (role) => state.staff.some((s) => s.role === role);
const bestAbility = (role) => state.staff.filter((s) => s.role === role).reduce((m, s) => Math.max(m, s.ability), 0);

// ================= 自动时序时钟 =================
const CLOCK = { speed: 1, running: false, baseInterval: 1600, timer: null };
function startClock() {
  stopClock();
  CLOCK.running = true;
  CLOCK.timer = setInterval(() => { if (CLOCK.running) nextDay(); }, CLOCK.baseInterval / CLOCK.speed);
}
function stopClock() {
  if (CLOCK.timer) { clearInterval(CLOCK.timer); CLOCK.timer = null; }
  CLOCK.running = false;
}
function setSpeed(n) {
  CLOCK.speed = n;
  if (CLOCK.running) startClock();
}

// ================= 计算 =================
const buildCost = (floors, decorLevel) => floors * B.areaPerFloor * B.unitCost * B.decor[decorLevel].costCoef;
const rooms = () => state.floors.reduce((s, f) => s + f.rooms.length, 0) + facRooms();
const curRate = () => {
  const c = state.city, d = B.decor[state.builtDecor];
  return c.rate * state.priceMul * d.rateMul * (1 + c.scenic * B.scenicRateCoef) * marketingRateMul();
};
function calcScore() {
  const c = state.city, d = B.decor[state.builtDecor];
  const exp = clamp(d.expAdd + bestAbility('chef') * 0.2 + bestAbility('butler') * 0.1 + bestAbility('housekeeper') * 0.15 + facExp(), 0, 100);
  const wait = clamp(bestAbility('reception') * 0.25 + 55 - Math.max(0, rooms() - 12) * 1.5, 0, 100);
  const scenic = clamp(c.scenic + 10 + facScenic(), 0, 100);
  const trans = clamp(c.transport + bestAbility('driver') * 0.15 + facTrans(), 0, 100);
  return B.w.exp * exp + B.w.wait * wait + B.w.scenic * scenic + B.w.trans * trans; // 0-100
}
const star = () => (calcScore() / 20).toFixed(1);
// 需求价格弹性：价格高于基准 → 客流下降；低于基准 → 客流上升（甜点区在 1.1 倍左右）
function priceElasticity(p) {
  return clamp(1 - (p - 1) * 0.8, 0.3, 1.5);
}
// 淡旺季（按公历月）：1-3、11-12 月淡季；7-8、10 月旺季（年均≈1.02，不改变总平衡）
function seasonFactor(day) {
  const s = B.season;
  if (!s || !s.lowMonths) return 1;
  const m = dateOf(day).getMonth() + 1;
  if (s.highMonths.includes(m)) return s.high;
  if (s.lowMonths.includes(m)) return s.low;
  return 1;
}
function calcGuests(score) {
  const c = state.city;
  const trans = clamp(c.transport + (hasRole('driver') ? 15 : 0) + facTrans(), 0, 100);
  const factor = dayEventFactor(state.day);
  const fame = 1 + innStar(score) * 0.08;   // 星级→知名度→客流
  const guests = c.base * (0.5 + trans / 200) * (0.4 + score / 60) * factor * fame * marketingBoost() * priceElasticity(state.priceMul) * seasonFactor(state.day) * weatherFactor(state.day);
  return { guests, occupancy: rooms() > 0 ? clamp(guests / rooms(), 0, 1) : 0 };
}

// ================= 每日结算 =================
function nextDay() {
  state.day++;
  ensureForecast();
  const score = calcScore();
  // 合规规则生效：一楼缺公共区 → 客流×0.6；多层缺楼梯 → 仅一楼房间可出租
  const ruleMsgs = checkBuildingRules();
  let guestMul = 1, usableRooms = rooms();
  if (ruleMsgs.some((m) => m.includes('公共区'))) guestMul = 0.6;
  if (ruleMsgs.some((m) => m.includes('楼梯'))) usableRooms = state.floors[0].rooms.length + facRooms();

  const { guests: rawGuests } = calcGuests(score);
  const guests = rawGuests * guestMul;
  const occupancy = usableRooms > 0 ? clamp(guests / usableRooms, 0, 1) : 0;
  const rate = curRate();
  // 房间按面积计价：用全部房间的平均挂牌价结算（修复前大房间贵但收益与面积无关）
  const allRooms = state.floors.reduce((s, f) => s.concat(f.rooms), []);
  const hasStair = state.floors.length <= 1 || state.floors.some((f) => f.elements.some((el) => el.type === 'stair'));
  const rateRooms = hasStair ? allRooms : state.floors[0].rooms;
  const avgRate = rateRooms.length ? rateRooms.reduce((s, r) => s + roomRate(r), 0) / rateRooms.length : rate;
  const baseIncome = usableRooms * occupancy * avgRate / 10000;   // 房费
  const tIncome = transportIncome(guests);
  const dineIncome = (hasRole('chef') && (hasCanteen() || hasFac('restaurant'))) ? baseIncome * B.staff.chef.dine : 0;
  const butlerIncome = hasRole('butler') ? (baseIncome + dineIncome) * B.staff.butler.premium : 0;
  const income = baseIncome + dineIncome + butlerIncome + tIncome;

  let salary = 0;
  for (const e of state.staff) salary += e.salary / 30;
  const maintain = usableRooms * B.maintainPerRoom * (1 + usableRooms / 24);
  const expense = salary + maintain + B.utility;
  const net = income - expense;

  state.money += net;
  state.cumProfit += net;
  if (state.paybackDay === null && state.cumProfit >= 0) state.paybackDay = state.day;

  // 当天事件文案 + 记录明细
  const eventText = dayEventText(state.day);
  const rec = {
    day: state.day, date: fmtDate(dateOf(state.day)),
    guests: +guests.toFixed(1), rooms: usableRooms, occupancy,
    income: { room: +baseIncome.toFixed(2), dine: +dineIncome.toFixed(2), butler: +butlerIncome.toFixed(2), transport: +tIncome.toFixed(2) },
    expense: { salary: +salary.toFixed(2), maintain: +maintain.toFixed(2), utility: +B.utility.toFixed(2) },
    weather: weatherOf(state.day), score: +score.toFixed(0), net: +net.toFixed(2), money: +state.money.toFixed(1),
    rate: +avgRate.toFixed(0), eventText,
  };
  state.records.push(rec);
  if (state.records.length > 90) state.records.shift();

  addLog(state.day, net, eventText);
  staffRiskCheck();
  updateRoomStatus(guests);
  const rev = generateReview(guests);
  if (rev) { state.reviews.unshift(rev); if (state.reviews.length > 30) state.reviews.pop(); }
  ruleMsgs.forEach((m) => addLog(state.day, 0, '⚠️' + m));
  // 营销活动天数递减
  if (state.activeMarketing) {
    state.activeMarketing.remaining--;
    if (state.activeMarketing.remaining <= 0) { addLog(state.day, 0, `📣「${state.activeMarketing.name}」活动结束`); state.activeMarketing = null; }
  }
  render();
  saveGame();

  // 通关判定
  if (!state.won && state.paybackDay !== null && star() >= 4.5 && state.money >= B.startMoney * B.goal.assetMul) {
    state.won = true;
    stopClock();
    $('winText').textContent = `你用了 ${state.day} 天，在第 ${state.paybackDay} 天回本，评分 ${star()} 星，资产 ${state.money.toFixed(0)} 万，成为了当地民宿标杆！`;
    $('winModal').hidden = false;
    return;
  }
  if (state.money < -60) {
    stopClock();
    $('winText').textContent = '资金链断裂，民宿倒闭了……';
    $('winModal').hidden = false;
    return;
  }
  // 月末结算弹窗：每月结算一次，1x 速度下弹出并暂停
  if (CLOCK.speed <= 1 && isMonthEnd(state.day)) {
    stopClock();
    $('playBtn').textContent = '▶ 继续经营';
    showMonthReport();
  }
}

// ================= UI 渲染 =================
function render() {
  $('hudCity').textContent = state.innName || (state.city ? state.city.name : '—');
  $('hudDay').textContent = fmtDate(dateOf(state.day));
  $('hudMoney').textContent = state.money.toFixed(1);
  $('hudScore').textContent = star();
  $('hudNet').textContent = state.cumProfit.toFixed(0);
  $('valPrice').textContent = curRate().toFixed(0);
  renderStaff();
  renderStat();
  renderForecast();
  renderCornerPanel();
  renderRoomList();
  renderFloorTabs();
  drawGrid();
}
// 天气图标（预报面板用）
const WEATHER_ICON = { '晴': '☀️', '多云': '⛅', '阴': '☁️', '小雨': '🌧️' };
function weatherLabel(day) {
  const w = weatherOf(day);
  const ic = WEATHER_ICON[w];
  return ic ? ic + w : '';   // 灾害日的天气名就是灾害名，不重复展示
}
function renderForecast() {
  const box = $('forecast');
  if (!box) return;
  const items = [];
  for (let d = state.day + 1; d <= state.day + CAL.forecastDays; d++) {
    const evs = state.forecast.filter((ev) => ev.day === d);
    const label = evs.length ? evs.map((ev) => (ev.type === 'disaster' ? '⚠️' + ev.name : '🎉' + ev.name)).join('、') : '—';
    const wl = weatherLabel(d);
    items.push(`<div class="fc-item"><span>${fmtDate(dateOf(d))}${wl ? ' ' + wl : ''}</span><em>${label}</em></div>`);
  }
  box.innerHTML = items.join('');
}
function renderStaff() {
  const list = $('staffList');
  list.innerHTML = '';
  Object.entries(B.staff).forEach(([role, cfg]) => {
    const hiredList = state.staff.filter((s) => s.role === role);
    const need = roleRequirement(role);                       // 岗位前置设施/车辆
    const locked = state.money < (cfg.unlock || 0);
    const blocked = !!need || locked;
    const item = document.createElement('div');
    item.className = 'staff-item' + (hiredList.length ? ' hired' : '') + (blocked ? ' locked' : '');
    const status = hiredList.length ? hiredList.length + '人在职 · 忙碌' + staffBusynessByRole(role) + '%'
      : need ? '🔒 ' + need : locked ? '需 ' + cfg.unlock + ' 万解锁' : '缺人 · 忙碌100%';
    item.innerHTML = `<div class="staff-name">${cfg.name}<span>${status}</span></div><div class="staff-desc">${cfg.desc} · 基础月薪${cfg.salary}万${cfg.unlock ? ' · 解锁' + cfg.unlock + '万' : ''}</div>`;
    hiredList.forEach((e) => {
      const sub = document.createElement('div');
      sub.className = 'staff-person';
      sub.innerHTML = `${e.name} ${e.gender}${e.age}岁 ${e.education} · 能力${e.ability} · 月薪${e.salary}万`;
      item.appendChild(sub);
    });
    const btn = document.createElement('button');
    btn.className = 'btn-mini';
    btn.textContent = need ? need : locked ? `需 ${cfg.unlock} 万` : '发布招聘';
    btn.disabled = blocked;
    btn.onclick = () => openRecruit(role);
    item.appendChild(btn);
    list.appendChild(item);
  });
}
// 招聘面板
let recruitRole = null, recruitResumes = [];
function openRecruit(role) {
  const need = roleRequirement(role);
  if (need) { alert(B.staff[role].name + '：' + need); return; }
  recruitRole = role;
  recruitResumes = [];
  $('recruitTitle').textContent = '招聘 · ' + B.staff[role].name;
  $('resumeList').innerHTML = '<p class="rp-empty">选择招聘范围，发布招聘信息</p>';
  $('recruitModal').hidden = false;
}
function publishRecruit(count) {
  recruitResumes = generateResumes(recruitRole, count);
  renderResumes();
}
function renderResumes() {
  const box = $('resumeList');
  box.innerHTML = recruitResumes.map((e) => `
    <div class="resume ${e.hired ? 'hired' : ''}">
      <div class="resume-head"><b>${e.name}</b><span>${e.gender} · ${e.age}岁 · ${e.education}</span></div>
      <div class="resume-body">能力 ${e.ability} · 热情 ${e.enthusiasm} · 期望月薪 ${e.salary}万</div>
      <button class="btn-mini hire-btn" data-id="${e.id}" type="button" ${e.hired ? 'disabled' : ''}>${e.hired ? '已录用' : '录用'}</button>
    </div>
  `).join('');
  box.querySelectorAll('.hire-btn:not([disabled])').forEach((btn) => {
    btn.onclick = () => hirePerson(btn.dataset.id);
  });
}
function hirePerson(id) {
  const e = recruitResumes.find((r) => String(r.id) === String(id));
  if (!e || e.hired) return;
  const need = roleRequirement(e.role);
  if (need) { alert(B.staff[e.role].name + '：' + need); return; }
  if (state.money < e.salary) { alert('资金不足，无法支付招聘费用'); return; }
  spendExpense(e.salary);
  state.staff.push(e);
  e.hired = true;
  renderResumes();
  render();
  saveGame();
}
// 各岗位繁忙度 = 入住客源 ÷ 该岗位人手服务能力（缺人=100）
function staffBusynessByRole(role) {
  const last = state.records[state.records.length - 1];
  if (!last) return 0;
  const count = state.staff.filter((s) => s.role === role).length;
  if (count === 0) return 100;
  if (role === 'housekeeper') {
    // 保洁：看保洁间容量（x 格 = 6x 间房）够不够力；刚好满容 = 60%，超容 1/3 才到 80%
    const cap = cleaningCapacity();
    if (cap <= 0) return 100;
    return Math.round(clamp(rooms() / cap * 60, 0, 100));
  }
  return Math.round(clamp(last.guests / (count * 20) * 100, 0, 100));   // 每人服务能力 6→20，避免中后期员工天天过劳离职
}
function avgBusyness() {
  const roles = ['housekeeper', 'reception', 'chef', 'butler', 'driver'];
  return Math.round(roles.reduce((s, r) => s + staffBusynessByRole(r), 0) / roles.length);
}
// 员工风险：过忙（>80）时提高生病/摆烂/离职概率
function staffRiskCheck() {
  const toRemove = [];
  state.staff.forEach((e, idx) => {
    if (staffBusynessByRole(e.role) > 80 && Math.random() < 0.06) {
      const kind = Math.random();
      if (kind < 0.35) { toRemove.push(idx); addLog(state.day, 0, `⚠️${e.name}（${B.staff[e.role].name}）因过劳主动离职`); }
      else if (kind < 0.65) addLog(state.day, 0, `⚠️${e.name}（${B.staff[e.role].name}）生病请假`);
      else addLog(state.day, 0, `⚠️${e.name}（${B.staff[e.role].name}）开始摆烂`);
    }
  });
  toRemove.sort((a, b) => b - a).forEach((i) => state.staff.splice(i, 1));
}
// 左下角实时面板
// 经营小助手：按当前经营状态给出建议
function getTips() {
  const tips = [];
  const last = state.records[state.records.length - 1];
  const occ = last ? last.occupancy : 0;
  const guests = last ? last.guests : 0;
  const priceMul = state.priceMul;
  // 脏房提示
  const dirtyN = dirtyRoomCount();
  if (dirtyN > 0) tips.push({ icon: '🧹', text: `有 ${dirtyN} 间房很脏没人打扫，脏房不能出租。` + (hasRole('housekeeper') ? '忙碌过高，可多画保洁间或增加保洁人手' : '花 1 格画个保洁间就能招保洁') });
  // 招聘前提提醒
  if (!hasCleaningRoom()) tips.push({ icon: '🧽', text: '还没有保洁间：画一间保洁间才能招保洁（每格可服务 6 间房）' });
  else if (rooms() > cleaningCapacity()) {
    const needCells = Math.ceil((rooms() - cleaningCapacity()) / 6);
    tips.push({ icon: '🧽', text: `保洁间容量不够：现有 ${elementArea('cleaning')} 格（服务 ${cleaningCapacity()} 间），但已有 ${rooms()} 间房 → 再画 ${needCells} 格保洁间，否则房间会变脏` });
  }
  if (!hasCanteen() && state.money > 15) tips.push({ icon: '🍜', text: '还没有饭堂：画一间饭堂再招厨师，能多赚餐饮收入（+30%）' });
  if (hasPublicArea() && !hasRole('reception') && state.money > 5) tips.push({ icon: '🏛️', text: '有公共区了，可以招个前台提升接待体验' });
  if (hasParking() && state.vehicles.length === 0 && state.money > 12) tips.push({ icon: '🅿️', text: '有停车位了，可以买辆车，再招司机跑接送' });
  if (state.vehicles.length > 0 && !hasRole('driver')) tips.push({ icon: '🚗', text: '买了车但没司机，招个司机才能开展接送服务' });
  // 客房饱满/闲置
  if (occ > 0.9) tips.push({ icon: '🛏️', text: '客房接近满员！可加盖楼层增加客房，或适当提高房价多赚点' });
  else if (occ < 0.3 && guests > 0) tips.push({ icon: '📉', text: '入住率偏低，可降价或投放营销活动吸引客流' });
  // 员工不足（各岗位忙碌超 80%）
  const busyRoles = Object.keys(B.staff).filter((r) => staffBusynessByRole(r) > 80);
  if (busyRoles.length) tips.push({ icon: '👥', text: busyRoles.map((r) => B.staff[r].name).join('、') + '人手不足（忙碌超 80%），建议招聘' });
  // 房价
  if (priceMul > 1.2 && occ < 0.6) tips.push({ icon: '💰', text: '房价偏高（×' + priceMul + '）吓跑了不少客人，建议降到 1.0~1.2 倍' });
  else if (priceMul < 0.8 && occ > 0.85) tips.push({ icon: '💰', text: '入住率高但房价偏低，可提价到 1.0~1.2 倍增加收入' });
  // 建筑合规
  checkBuildingRules().forEach((m) => {
    if (m.includes('公共区')) tips.push({ icon: '🏛️', text: '一楼缺公共区，客流会减 40%，拖拽画一块公共区吧' });
    if (m.includes('楼梯')) tips.push({ icon: '🪜', text: '多层缺楼梯间，上层房间无法出租' });
  });
  // 营销
  if (!state.activeMarketing && state.money > 5 && occ < 0.7 && guests > 0) tips.push({ icon: '📣', text: '可投放营销活动提升客流（平台推广 14 天 +50%）' });
  // 扩张
  if (state.money > 80 && occ > 0.8) tips.push({ icon: '🏗️', text: '资金充裕且入住率高，可加盖楼层或买地扩张' });
  // 接送商机
  if (hasRole('driver') && state.vehicles.length === 0 && state.money > 10) tips.push({ icon: '🚗', text: '有司机但还没车，买辆车做接送可增加收入' });
  if (!hasRole('driver') && state.vehicles.length > 0) tips.push({ icon: '🚗', text: '买了车但没司机，招聘司机才能开展接送服务' });
  return tips;
}
let cpTab = 'today';
function renderCornerPanel() {
  const body = $('cpBody'), chart = $('cpChart');
  const recs = state.records;
  if (cpTab === 'review') {
    chart.style.display = 'none';
    if (!state.reviews.length) { body.innerHTML = '<p class="cp-empty">还没有评价，好好经营攒口碑吧</p>'; return; }
    body.innerHTML = state.reviews.map((rv) => `
      <div class="review-item">
        <div class="review-head"><b>${'★'.repeat(Math.floor(rv.score))}${rv.score}</b><span>来自${rv.from}的${rv.name}${rv.gender}</span></div>
        <div class="review-meta">订购 ${rv.date} · ${rv.roomNo}房</div>
        <div class="review-text">“${rv.text}”</div>
      </div>
    `).join('');
    return;
  }
  if (cpTab === 'tip') {
    chart.style.display = 'none';
    const tips = getTips();
    if (!tips.length) { body.innerHTML = '<p class="cp-empty">经营一切正常，暂无建议 🎉</p>'; return; }
    body.innerHTML = tips.map((t) => `
      <div class="tip-item"><span class="tip-icon">${t.icon}</span><div class="tip-text">${t.text}</div></div>
    `).join('');
    return;
  }
  if (cpTab === 'today') {
    const r = recs[recs.length - 1];
    if (!r) { body.innerHTML = '<p class="cp-empty">经营几天后这里会显示当日详情</p>'; chart.style.display = 'none'; return; }
    chart.style.display = 'none';
    const inc = r.income.room + r.income.dine + r.income.butler + (r.income.transport || 0);
    const exp = r.expense.salary + r.expense.maintain + r.expense.utility;
    body.innerHTML = `
      <div class="cp-today">
        <div class="cp-row"><span>${r.date} · ${r.weather} · 忙碌${avgBusyness()}%</span><b>${r.guests}人/${r.rooms}间（${(r.occupancy * 100).toFixed(0)}%）</b></div>
        <div class="cp-line">收 +${inc.toFixed(2)}万 · 房${r.income.room}/餐${r.income.dine}/管家${r.income.butler}/接送${(r.income.transport || 0).toFixed(2)}</div>
        <div class="cp-line">支 -${exp.toFixed(2)}万 · 薪${r.expense.salary}/维${r.expense.maintain}/水${r.expense.utility}</div>
        <div class="cp-line cp-net ${r.net >= 0 ? 'pos' : 'neg'}">净利 ${r.net >= 0 ? '+' : ''}${r.net}万</div>
      </div>
      <div class="cp-history">${recs.slice(-5).reverse().map((h) => `<div class="cp-h-item ${h.net >= 0 ? '' : 'neg'}"><span>${h.date}</span><b>${h.net >= 0 ? '+' : ''}${h.net}万</b></div>`).join('')}</div>
    `;
  } else {
    const n = cpTab === 'week' ? 7 : 30;
    const slice = recs.slice(-n);
    if (!slice.length) { body.innerHTML = '<p class="cp-empty">暂无数据</p>'; chart.style.display = 'none'; return; }
    const sum = (fn) => slice.reduce((s, r) => s + fn(r), 0);
    const income = sum((r) => r.income.room + r.income.dine + r.income.butler + (r.income.transport || 0));
    const expense = sum((r) => r.expense.salary + r.expense.maintain + r.expense.utility);
    const net = sum((r) => r.net);
    body.innerHTML = `
      <div class="cp-summary">
        <div>收入<b class="pos">+${income.toFixed(1)}万</b></div>
        <div>支出<b class="neg">-${expense.toFixed(1)}万</b></div>
        <div>净利<b class="${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '+' : ''}${net.toFixed(1)}万</b></div>
        <div>资金<b>${state.money.toFixed(1)}万</b></div>
        <div>均评分<b>${(sum((r) => r.score) / slice.length / 20).toFixed(1)}星</b></div>
      </div>
    `;
    drawChart(slice);
    chart.style.display = 'block';
  }
}
function drawChart(slice) {
  const canvas = $('cpChart');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const nets = slice.map((r) => r.net);
  const maxN = Math.max(...nets, 1), minN = Math.min(...nets, 0);
  const range = maxN - minN || 1;
  const L = 30, R = 6, T = 8, B = 16;
  const X = (i) => L + (W - L - R) * (slice.length > 1 ? i / (slice.length - 1) : 0.5);   // 单条记录时避免 0/0=NaN
  const Y = (v) => T + (H - T - B) * (1 - (v - minN) / range);
  ctx.strokeStyle = 'rgba(61,43,31,.12)'; ctx.fillStyle = 'rgba(61,43,31,.55)'; ctx.font = '9px sans-serif'; ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) { const v = minN + range * i / 3, yy = Y(v); ctx.beginPath(); ctx.moveTo(L, yy); ctx.lineTo(W - R, yy); ctx.stroke(); ctx.fillText(v.toFixed(1), 2, yy + 3); }
  ctx.strokeStyle = '#6f9350'; ctx.lineWidth = 2; ctx.beginPath();
  slice.forEach((r, i) => { const xx = X(i), yy = Y(r.net); i === 0 ? ctx.moveTo(xx, yy) : ctx.lineTo(xx, yy); });
  ctx.stroke();
  ctx.strokeStyle = '#c97c4a'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1.5; ctx.beginPath();
  slice.forEach((r, i) => { const xx = X(i), yy = Y(r.score / 20 * (maxN - minN) * 0.2); i === 0 ? ctx.moveTo(xx, yy) : ctx.lineTo(xx, yy); });
  ctx.stroke(); ctx.setLineDash([]);
}
function renderStat() {
  const c = state.city;
  $('statGrid').innerHTML = `
    <div>民宿星级<b>${starLabel()}</b></div>
    <div>房数<b>${rooms()}</b>间</div>
    <div>层数<b>${state.builtFloors}</b>层</div>
    <div>装修<b>${B.decor[state.builtDecor].label}</b></div>
    <div>客源<b>${c.base}</b>人/天</div>
    <div>风景<b>${c.scenic}</b></div>
    <div>交通<b>${c.transport}</b></div>
    <div>回本<b>${state.paybackDay ? state.paybackDay + '天' : '未回本'}</b></div>
  `;
}
function renderReport(tab) {
  const body = $('reportBody');
  const recs = state.records;
  if (tab === 'today') {
    const r = recs[recs.length - 1];
    if (!r) { body.innerHTML = '<p class="rp-empty">暂无数据，先经营几天吧</p>'; return; }
    const inc = r.income.room + r.income.dine + r.income.butler + (r.income.transport || 0);
    body.innerHTML = `
      <div class="rp-row"><span>日期</span><b>${r.date} · ${r.weather}</b></div>
      <div class="rp-row"><span>入住</span><b>${r.guests} 人 / ${r.rooms} 间（${(r.occupancy * 100).toFixed(0)}%）</b></div>
      <div class="rp-section">收入明细</div>
      <div class="rp-row"><span>房费</span><b class="pos">+${r.income.room} 万</b></div>
      <div class="rp-row"><span>餐饮</span><b class="pos">+${r.income.dine} 万</b></div>
      <div class="rp-row"><span>管家服务</span><b class="pos">+${r.income.butler} 万</b></div>
      <div class="rp-row"><span>接送</span><b class="pos">+${r.income.transport || 0} 万</b></div>
      <div class="rp-row"><span>合计收入</span><b class="pos">+${inc.toFixed(2)} 万</b></div>
      <div class="rp-section">支出明细</div>
      <div class="rp-row"><span>工资</span><b class="neg">-${r.expense.salary} 万</b></div>
      <div class="rp-row"><span>维护</span><b class="neg">-${r.expense.maintain} 万</b></div>
      <div class="rp-row"><span>水电</span><b class="neg">-${r.expense.utility} 万</b></div>
      <div class="rp-row total"><span>当日净利</span><b class="${r.net >= 0 ? 'pos' : 'neg'}">${r.net >= 0 ? '+' : ''}${r.net} 万</b></div>
    `;
  } else {
    const n = tab === 'week' ? 7 : 30;
    const slice = recs.slice(-n);
    if (!slice.length) { body.innerHTML = '<p class="rp-empty">暂无数据</p>'; return; }
    const sum = (fn) => slice.reduce((s, r) => s + fn(r), 0);
    const income = sum((r) => r.income.room + r.income.dine + r.income.butler + (r.income.transport || 0));
    const expense = sum((r) => r.expense.salary + r.expense.maintain + r.expense.utility);
    const net = sum((r) => r.net);
    const avgOcc = sum((r) => r.occupancy) / slice.length;
    const avgScore = sum((r) => r.score) / slice.length;
    body.innerHTML = `
      <div class="rp-row"><span>统计区间</span><b>${slice[0].date} ~ ${slice[slice.length - 1].date}（${slice.length} 天）</b></div>
      <div class="rp-row"><span>总收入</span><b class="pos">+${income.toFixed(2)} 万</b></div>
      <div class="rp-row"><span>总支出</span><b class="neg">-${expense.toFixed(2)} 万</b></div>
      <div class="rp-row total"><span>净利</span><b class="${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '+' : ''}${net.toFixed(2)} 万</b></div>
      <div class="rp-row"><span>平均入住率</span><b>${(avgOcc * 100).toFixed(0)}%</b></div>
      <div class="rp-row"><span>平均评分</span><b>${(avgScore / 20).toFixed(1)} 星</b></div>
      <div class="rp-row"><span>当前资金</span><b>${state.money.toFixed(1)} 万</b></div>
    `;
  }
}
function addLog(day, net, eventText) {
  const log = $('log');
  const div = document.createElement('div');
  div.className = 'log-item' + (net < 0 ? ' neg' : '');
  div.innerHTML = `<span>第${day}天</span><b>${net >= 0 ? '+' : ''}${net.toFixed(2)}万</b>${eventText ? '<em>' + eventText + '</em>' : ''}`;
  log.prepend(div);
  while (log.children.length > 40) log.removeChild(log.lastChild);
}
function isMonthEnd(day) {
  const d = dateOf(day);
  return dateOf(day + 1).getMonth() !== d.getMonth();
}
function showMonthReport() {
  const d = dateOf(state.day);
  const recs = state.records.filter((r) => {
    const rd = dateOf(r.day);
    return rd.getMonth() === d.getMonth() && rd.getFullYear() === d.getFullYear();
  });
  const sum = (fn) => recs.reduce((s, r) => s + fn(r), 0);
  const income = sum((r) => r.income.room + r.income.dine + r.income.butler + (r.income.transport || 0));
  const expense = sum((r) => r.expense.salary + r.expense.maintain + r.expense.utility);
  const net = sum((r) => r.net);
  const avgOcc = recs.length ? sum((r) => r.occupancy) / recs.length : 0;
  $('reportTitle').textContent = `${d.getMonth() + 1} 月结算`;
  let html = `
    <div class="rp-row"><span>区间</span><b>${recs.length ? recs[0].date + ' ~ ' + recs[recs.length - 1].date : '—'}（${recs.length} 天）</b></div>
    <div class="rp-row"><span>总收入</span><b class="pos">+${income.toFixed(2)} 万</b></div>
    <div class="rp-row"><span>总支出</span><b class="neg">-${expense.toFixed(2)} 万</b></div>
    <div class="rp-row total"><span>月净利</span><b class="${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '+' : ''}${net.toFixed(2)} 万</b></div>
    <div class="rp-row"><span>平均入住率</span><b>${(avgOcc * 100).toFixed(0)}%</b></div>
    <div class="rp-row"><span>当前资金</span><b>${state.money.toFixed(1)} 万</b></div>
    <div class="rp-section">每日明细</div>
  `;
  recs.forEach((r) => {
    html += `<div class="rp-row"><span>${r.date}</span><b class="${r.net >= 0 ? 'pos' : 'neg'}">${r.net >= 0 ? '+' : ''}${r.net.toFixed(2)} 万 · ${r.guests}人</b></div>`;
  });
  $('dayReportBody').innerHTML = html;
  $('dayModal').hidden = false;
}

// ================= 存档 =================
const SAVE_KEY = 'homestay_save_v1';
function saveGame() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ ...state }));
  } catch (e) {}
}
function loadGame() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    const d = JSON.parse(raw);
    // 修复：完整恢复全部经营数据（此前不恢复 floors/plots/facilities/vehicles/records，
    // 导致「继续上次经营」后房子全部消失、收入归零）
    state.money = d.money ?? B.startMoney;
    state.innName = d.innName ?? '';
    state.city = d.city ?? null;
    state.builtFloors = d.builtFloors ?? 1;
    state.builtDecor = d.builtDecor ?? 0;
    state.style = d.style ?? 'xinjie';
    state.staff = d.staff || [];
    state.priceMul = d.priceMul ?? 1.0;
    state.day = d.day ?? 0;
    state.totalInvest = d.totalInvest ?? 0;
    state.cumProfit = d.cumProfit ?? 0;
    state.paybackDay = d.paybackDay ?? null;
    state.won = d.won ?? false;
    state.forecast = d.forecast || [];
    state.records = d.records || [];
    state.reviews = d.reviews || [];
    state.activeMarketing = d.activeMarketing || null;
    state.facilities = d.facilities || [];
    state.vehicles = d.vehicles || [];
    state.nearbyPOIs = d.nearbyPOIs || [];
    state.plots = (d.plots && d.plots.length) ? d.plots : [{ x: 0, y: 0, w: 10, h: 10 }];
    state.floors = (d.floors && d.floors.length) ? d.floors : [{ rooms: [], elements: [] }];
    state.currentFloor = Math.min(d.currentFloor ?? 0, state.floors.length - 1);
    state.selectedCity = d.selectedCity ?? null;
    return true;
  } catch (e) { return false; }
}
function enterGame() {
  $('startOverlay').classList.remove('show');
  $('gameUI').hidden = false;
  initGrid();   // gameUI 显示后再初始化网格（否则容器尺寸为 0）
  $('inDecor').value = state.builtDecor;
  $('valDecor').textContent = B.decor[state.builtDecor].label;
  $('inPrice').value = state.priceMul;
  document.querySelectorAll('#styleBtns button').forEach((b) => b.classList.toggle('active', b.dataset.style === state.style));
  renderFloorTabs();
  renderRoomList();
  render();
}

// ================= 地图选址 =================
let bmap = null;
let pickMarker = null;
const PIN_SVG = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26">' +
  '<circle cx="13" cy="13" r="12" fill="#4a90d9" opacity="0.22"/>' +
  '<defs><radialGradient id="g" cx="35%" cy="32%" r="75%"><stop offset="0%" stop-color="#8fc0ff"/><stop offset="100%" stop-color="#3a7bd5"/></radialGradient></defs>' +
  '<circle cx="13" cy="13" r="6.5" fill="url(#g)" stroke="#ffffff" stroke-width="2"/>' +
  '</svg>'
);
function initMap(cb) {
  if (bmap) { if (cb) cb(); return; }   // 修复：重复调用不再对同一容器重复 new BMap.Map
  if (!window.BMap) { $('selectInfo').innerHTML = '<span class="warn">地图加载失败，请检查网络后刷新重试</span>'; return; }
  let tries = 0;
  const t = setInterval(() => {
    if (window.BMap) {
      clearInterval(t);
      try {
        window.BMap.coordType = window.BMAP_COORD_GCJ02 || "BMAP_COORD_GCJ02";
        bmap = new window.BMap.Map("mapContainer");
        const cfg = window.APP_CONFIG;
        bmap.centerAndZoom(new window.BMap.Point(cfg.center.lng, cfg.center.lat), cfg.zoom);
        bmap.enableScrollWheelZoom(true);
        bmap.addEventListener("click", (e) => {
          const p = e.latlng || e.point;
          if (p) handleMapClick({ lng: p.lng, lat: p.lat });
        });
        if (cb) cb();
      } catch (err) { console.error("地图初始化失败", err); }
    } else if (++tries > 50) clearInterval(t);
  }, 200);
}
function handleMapClick(point) {
  const city = window.findCityAt([point.lng, point.lat]);
  if (!city) {
    $('selectInfo').innerHTML = '<span class="warn">此处未识别到城市，请点击城市范围内（可先滚轮放大）</span>';
    return;
  }
  const tier = window.cityTier(city.name);
  const cfg = CITIES[tier];
  // 先设置选点（核心逻辑，不受标记影响）
  state.selectedCity = {
    name: city.name, province: city.province, tier,
    land: cfg.land, base: cfg.base, rate: cfg.rate, scenic: cfg.scenic, transport: cfg.transport,
    lng: +point.lng.toFixed(4), lat: +point.lat.toFixed(4),
  };
  $('selectInfo').innerHTML = `<b>${city.province} · ${city.name}</b><br>📍 坐标 ${point.lng.toFixed(4)}, ${point.lat.toFixed(4)}<br>地价 ${cfg.land} 万 · 房价 ${cfg.rate} 元/晚 · 客源 ${cfg.base} 人/天<br>风景 ${cfg.scenic} · 交通 ${cfg.transport} · ${cfg.name}`;
  // 再显示选点标记（圆点球，try-catch 不影响选点）
  try {
    const p = new window.BMap.Point(point.lng, point.lat);
    if (pickMarker) { pickMarker.setPosition(p); return; }
    const icon = new window.BMap.Icon(PIN_SVG, new window.BMap.Size(26, 26), { anchor: new window.BMap.Size(13, 13) });
    pickMarker = new window.BMap.Marker(p, { icon });
    bmap.addOverlay(pickMarker);
  } catch (e) {}
}

// ================= 设施放置（点击格子） =================
let placingFacility = null;
function onSceneClick(event) {
  if (!placingFacility) return;
  const cell = eventToCell(event);
  const plot = currentPlot();
  if (cell.x < 0 || cell.y < 0 || cell.x >= plot.w || cell.y >= plot.h) return;
  placeFacility(placingFacility, cell.x, cell.y);
  placingFacility = null;
  const tip = document.querySelector('.scene-tip');
  if (tip) tip.textContent = '点击网格放置设施';
}
function startPlaceFacility(type) {
  const def = facilityDef(type);
  $('facilityModal').hidden = true;
  if (def.outdoor) {
    // 户外设施：像室内一样拖拽画区域
    currentTool = type;
    document.querySelectorAll('#toolBtns button').forEach((b) => b.classList.toggle('active', b.dataset.tool === type));
    updateToolTip();
  } else {
    // 室内设施（饭店）：点击室内区域放置
    placingFacility = type;
    const tip = document.querySelector('.scene-tip');
    if (tip) tip.textContent = '点击室内区域放置「' + def.name + '」';
  }
}
function placeFacility(type, x, y) {
  const def = facilityDef(type);
  const indoor = isIndoorCell(x, y);
  if (def.outdoor && indoor) { alert(def.name + '只能放在院子（地面，非室内）'); return; }
  if (def.indoor && !indoor) { alert(def.name + '需放在室内区域'); return; }
  if (state.money < def.cost) { alert('资金不足，无法购买'); return; }
  spendCapEx(def.cost);
  state.facilities.push({ type, x, y });
  drawGrid();
  render();
  saveGame();
}
// 某格是否在室内（被房间/走廊/楼梯/公共区/阳台占用）
function isIndoorCell(x, y) {
  const f = currentFloor();
  return f.rooms.some((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) ||
    f.elements.some((el) => x >= el.x && x < el.x + el.w && y >= el.y && y < el.y + el.h);
}
function renderFacilities() {
  const box = $('facilityList');
  box.innerHTML = window.FACILITIES.map((f) => `
    <div class="facility">
      <div class="facility-head">${f.icon} ${f.name} <span>${f.outdoor ? '0.2万/㎡' : f.cost + '万'}</span></div>
      <div class="facility-desc">${f.desc}</div>
      <button class="btn-mini" data-fac="${f.id}" type="button">${f.outdoor ? '拖拽规划' : '放置'}</button>
    </div>
  `).join('');
  box.querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => startPlaceFacility(btn.dataset.fac);
  });
}

// ================= 营销面板 =================
function renderMarketing() {
  const box = $('marketingList');
  box.innerHTML = MARKETING.map((m) => `
    <div class="mk-item">
      <div class="mk-head">${m.name} <span>${m.cost}万</span></div>
      <div class="mk-desc">${m.desc}</div>
      <button class="btn-mini" data-mk="${m.id}" type="button">投放</button>
    </div>
  `).join('');
  box.querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => startMarketing(btn.dataset.mk);
  });
  const am = state.activeMarketing;
  $('activeMk').innerHTML = am ? `当前活动：${am.name}（剩余 ${am.remaining} 天）` : '暂无进行中的活动';
}
function startMarketing(id) {
  const m = MARKETING.find((x) => x.id === id);
  if (!m) return;
  if (state.money < m.cost) { alert('资金不足'); return; }
  spendExpense(m.cost);
  state.activeMarketing = { ...m, remaining: m.days };
  addLog(state.day, 0, `📣投放「${m.name}」`);
  renderMarketing();
  render();
  saveGame();
}

// ================= 地图模式 =================
function showMapView() {
  $('selectOverlay').hidden = false;
  const c = state.city;
  const poiText = state.nearbyPOIs.length
    ? state.nearbyPOIs.slice(0, 8).map((p) => `${p.icon}${p.name}（${p.distance}km）${p.desc ? '· ' + p.desc : ''}`).join('<br>')
    : '（首次打开自动搜索周边）';
  $('selectInfo').innerHTML = c ? `
    <b>${c.province} · ${c.name}</b><br>
    📍 ${c.lng}, ${c.lat}<br>
    交通 ${c.transport} · 风景 ${c.scenic} · 客源 ${c.base}人/天<br>
    天气 ${weatherOf(state.day)} · 评分 ${star()}星<br>
    🚗 车辆 ${state.vehicles.length}辆（容量 ${state.vehicles.reduce((s, v) => s + vehicleDef(v.type).capacity, 0)} 人）<br>
    <span class="driver-status" id="driverStatus">🚕 暂无接送任务</span><br>
    周边：${poiText}
  ` : '尚未开店';
  $('confirmSelectBtn').hidden = true;
  $('cancelSelectBtn').textContent = '返回房子';
  if (bmap && c) bmap.centerAndZoom(new window.BMap.Point(c.lng, c.lat), 12);
  showVehicleTrip();
}
function backToHouse() {
  $('selectOverlay').hidden = true;
  $('confirmSelectBtn').hidden = false;
  $('cancelSelectBtn').textContent = '返回';
  stopVehicleTrip();
}
// 车辆接送可视化：真实道路路线 + 车辆移动（起终点图钉、车辆小圆点、司机状态）
let tripOverlays = [], routePolyline = null, vehicleDot = null, tripRoute = [], tripAnim = null, tripGuest = null, tripDest = null, tripPhase = 'out';
function nearestPOI() {
  const pois = state.nearbyPOIs.filter((p) => p.type === '机场' || p.type === '火车站');
  if (!pois.length) return null;
  return pois.sort((a, b) => a.distance - b.distance)[0];
}
function stopVehicleTrip() {
  if (tripAnim) { cancelAnimationFrame(tripAnim); tripAnim = null; }
  if (bmap) { tripOverlays.forEach((m) => bmap.removeOverlay(m)); }
  tripOverlays = []; routePolyline = vehicleDot = null; tripRoute = [];
  const el = $('driverStatus'); if (el) el.textContent = '🚕 暂无接送任务';
}
const labelStyle = { background: 'rgba(255,255,255,0.94)', border: '1px solid #d8cba5', borderRadius: '6px', padding: '2px 8px', fontSize: '12px', color: '#3d2b1f', whiteSpace: 'nowrap' };
function showVehicleTrip() {
  if (!bmap || !state.city || state.vehicles.length === 0) { stopVehicleTrip(); return; }
  const dest = nearestPOI();
  if (!dest) { stopVehicleTrip(); return; }
  tripDest = dest;
  const start = new window.BMap.Point(state.city.lng, state.city.lat);
  const end = new window.BMap.Point(dest.lng, dest.lat);
  const driving = new window.BMap.DrivingRoute(bmap, {
    onSearchComplete: () => {
      if (driving.getStatus() !== window.BMAP_STATUS_SUCCESS) return;
      const plan = driving.getResults().getPlan(0);
      tripRoute = plan.getRoute(0).getPath();
      // 路线（真实道路）
      routePolyline = new window.BMap.Polyline(tripRoute, { strokeColor: '#4a90d9', strokeWeight: 5, strokeOpacity: 0.85 });
      bmap.addOverlay(routePolyline); tripOverlays.push(routePolyline);
      // 起点：🏠 民宿（图钉）
      const hm = new window.BMap.Marker(start);
      bmap.addOverlay(hm); tripOverlays.push(hm);
      const hl = new window.BMap.Label('🏠 民宿', { position: start, offset: new window.BMap.Size(16, -36) });
      hl.setStyle(labelStyle); bmap.addOverlay(hl); tripOverlays.push(hl);
      // 终点：目的地（图钉）
      const dm = new window.BMap.Marker(end);
      bmap.addOverlay(dm); tripOverlays.push(dm);
      const dl = new window.BMap.Label(dest.icon + ' ' + dest.name, { position: end, offset: new window.BMap.Size(16, -36) });
      dl.setStyle(labelStyle); bmap.addOverlay(dl); tripOverlays.push(dl);
      // 车辆：小圆点（红色）
      vehicleDot = new window.BMap.Circle(start, 9, { fillColor: '#ff5a5f', fillOpacity: 0.95, strokeColor: '#fff', strokeWeight: 2 });
      bmap.addOverlay(vehicleDot); tripOverlays.push(vehicleDot);
      tripGuest = randomGuestName();
      animateVehicle(0, 1);
    }
  });
  driving.search(start, end);
}
function animateVehicle(idx, dir) {
  if (!vehicleDot || !tripRoute.length) return;
  if (idx >= tripRoute.length) { dir = -1; idx = tripRoute.length - 1; tripPhase = 'back'; }
  if (idx < 0) { dir = 1; idx = 0; tripPhase = 'out'; }
  vehicleDot.setCenter(tripRoute[idx]);
  updateDriverStatus(dir);
  tripAnim = requestAnimationFrame(() => animateVehicle(idx + dir * 2, dir));
}
function updateDriverStatus(dir) {
  const el = $('driverStatus');
  if (!el) return;
  const action = dir > 0 ? '送客' : '接客';
  const arrow = dir > 0 ? '→' : '←';
  el.textContent = `🚕 司机${action}：${tripGuest || '—'} ${arrow} ${tripDest ? tripDest.name : '—'}（${dir > 0 ? '去程' : '返程'}）`;
}
function switchView(view) {
  if (view === 'house') backToHouse();
  else if (view === 'map') {
    searchNearbyPOIs();
    showMapView();
    // 修复：续档后直接打开地图页时懒初始化地图（此前 bmap 为空，地图页空白）
    if (!bmap) initMap(() => { if (state.city) bmap.centerAndZoom(new window.BMap.Point(state.city.lng, state.city.lat), 12); });
  }
  else if (view === 'marketing') { renderMarketing(); $('marketingModal').hidden = false; }
}

// ================= 周边 POI + 车辆 =================
function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371, rad = (x) => x * Math.PI / 180;
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
let poiMarkers = [];
function clearPOIMarkers() {
  if (!bmap) return;
  poiMarkers.forEach((m) => bmap.removeOverlay(m));
  poiMarkers = [];
}
function addPOIMarker(poi) {
  if (!bmap) return;
  const pt = poi.point || new window.BMap.Point(poi.lng, poi.lat);
  const marker = new window.BMap.Marker(pt);
  bmap.addOverlay(marker);
  poiMarkers.push(marker);
  const desc = poi.desc ? ' · ' + (poi.desc.length > 12 ? poi.desc.slice(0, 12) + '…' : poi.desc) : '';
  const label = new window.BMap.Label(poi.icon + ' ' + poi.name + desc, { position: pt, offset: new window.BMap.Size(14, -34) });
  label.setStyle({ background: 'rgba(255,255,255,0.94)', border: '1px solid #d8cba5', borderRadius: '6px', padding: '2px 8px', fontSize: '12px', color: '#3d2b1f', whiteSpace: 'nowrap' });
  bmap.addOverlay(label);
  poiMarkers.push(label);
}
function searchNearbyPOIs() {
  if (!state.city) return;
  state.nearbyPOIs = [];
  clearPOIMarkers();
  const c = state.city;
  const near = (list, icon, type, n) => (list || [])
    .map((p) => ({ ...p, icon, type, distance: haversine(c.lat, c.lng, p.lat, p.lng) }))
    .sort((a, b) => a.distance - b.distance).slice(0, n)
    .forEach((p) => { state.nearbyPOIs.push({ ...p, distance: Math.round(p.distance) }); addPOIMarker(p); });
  // 机场/车站（民航 + 铁路官方数据）
  (window.AIRPORTS || []).map(([name, lng, lat]) => ({ name, lng, lat, icon: '✈️', type: '机场', distance: haversine(c.lat, c.lng, lat, lng) }))
    .sort((a, b) => a.distance - b.distance).slice(0, 3).forEach((p) => { state.nearbyPOIs.push({ ...p, distance: Math.round(p.distance) }); addPOIMarker(p); });
  (window.STATIONS || []).map(([name, lng, lat]) => ({ name, lng, lat, icon: '🚄', type: '火车站', distance: haversine(c.lat, c.lng, lat, lng) }))
    .sort((a, b) => a.distance - b.distance).slice(0, 3).forEach((p) => { state.nearbyPOIs.push({ ...p, distance: Math.round(p.distance) }); addPOIMarker(p); });
  // 世界文化遗产 / 5A / 4A（内置官方数据，带简要介绍）
  near(window.WORLD_HERITAGE, '🛕', '世界文化遗产', 3);
  near(window.SCENIC_5A, '🏔️', '5A景区', 3);
  near(window.SCENIC_4A, '🏞️', '4A景区', 3);
  // 博物馆/游乐园用百度 LocalSearch
  if (bmap && window.BMap && window.BMap.LocalSearch) {
    const center = new window.BMap.Point(c.lng, c.lat);
    window.POI_TYPES.filter((p) => ['博物馆', '游乐园'].includes(p.kw)).forEach(({ kw, icon }) => {
      const local = new window.BMap.LocalSearch(bmap, {
        onSearchComplete: () => {
          const rs = local.getResults();
          if (rs && rs.getCurrentNumPois) {
            for (let i = 0; i < Math.min(rs.getCurrentNumPois(), 2); i++) {
              const poi = rs.getPoi(i);
              const p = { name: poi.title, type: kw, icon, distance: Math.round((poi.distance || 0) / 1000), point: poi.point };
              state.nearbyPOIs.push(p); addPOIMarker(p);
            }
          }
          render();
        }
      });
      local.searchNearby(kw, center, 50000);
    });
  }
  render();
}
function renderVehicles() {
  const box = $('vehicleList');
  box.innerHTML = window.VEHICLES.map((v) => {
    const owned = state.vehicles.filter((x) => x.type === v.id).length;
    return `
      <div class="vehicle">
        <div class="vehicle-head">🚗 ${v.name} <span>${v.cost}万</span></div>
        <div class="vehicle-desc">${v.desc}${owned ? ' · 已购 ' + owned + ' 辆' : ''}</div>
        <button class="btn-mini" data-veh="${v.id}" type="button">购买</button>
      </div>
    `;
  }).join('');
  box.querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => buyVehicle(btn.dataset.veh);
  });
}
function buyVehicle(id) {
  if (!hasParking()) { alert('买车前先画一个「停车场」（🅿️ 停车工具，一楼院子）'); return; }
  const v = vehicleDef(id);
  if (state.money < v.cost) { alert('资金不足'); return; }
  spendCapEx(v.cost);
  state.vehicles.push({ type: id });
  renderVehicles();
  render();
  saveGame();
}

// ================= 事件绑定 =================
function bind() {
  $('startBtn').onclick = () => {
    $('startOverlay').classList.remove('show');
    $('selectOverlay').hidden = false;
    state.selectedCity = null;
    $('selectInfo').innerHTML = '尚未选点';
    initMap();
  };
  $('cancelSelectBtn').onclick = () => {
    if (state.city) backToHouse();
    else { $('selectOverlay').hidden = true; $('startOverlay').classList.add('show'); }
  };
  $('confirmSelectBtn').onclick = () => {
    if (!state.selectedCity) { alert('请先在地图上点选位置'); return; }
    const sc = state.selectedCity;   // 先保存选点（resetState 会清空）
    resetState();
    state.selectedCity = sc;
    state.city = state.selectedCity;
    state.totalInvest = state.city.land + buildCost(1, 0);
    state.money = B.startMoney - state.totalInvest;
    state.cumProfit = -state.totalInvest;
    state.builtFloors = 1; state.builtDecor = 0;
    generateForecast();
    $('selectOverlay').hidden = true;
    // 弹命名弹窗
    $('innNameInput').value = '';
    $('nameModal').hidden = false;
    setTimeout(() => $('innNameInput').focus(), 100);
  };
  const startInn = () => {
    $('nameModal').hidden = true;
    enterGame();
    searchNearbyPOIs();
    saveGame();
    setTimeout(startTutorial, 400);
  };
  $('nameConfirm').onclick = () => {
    state.innName = $('innNameInput').value.trim() || (state.city ? state.city.name + '民宿' : '我的民宿');
    startInn();
  };
  $('nameSkip').onclick = () => {
    state.innName = state.city ? state.city.name + '民宿' : '我的民宿';
    startInn();
  };
  $('continueBtn').onclick = () => { enterGame(); };

  // 装修/风格（影响房价）
  $('inDecor').oninput = () => {
    const d = +$('inDecor').value;
    if (d === state.builtDecor) return;
    // 修复：装修切换按造价系数差额收费（升级全价，降级退一半防刷）
    const diff = B.decor[d].costCoef - B.decor[state.builtDecor].costCoef;
    const cost = +(state.floors.length * B.areaPerFloor * B.unitCost * Math.abs(diff)).toFixed(1);
    if (diff > 0) {
      if (state.money < cost) { alert('装修升级需 ' + cost + ' 万（按现有 ' + state.floors.length + ' 层计价）'); $('inDecor').value = state.builtDecor; return; }
      spendCapEx(cost);
    } else if (diff < 0) {
      const refund = +(cost * 0.5).toFixed(1);
      state.money += refund;
      state.totalInvest -= refund;
      state.cumProfit += refund;
      addLog(state.day, 0, `↩️ 装修降档，退还 ${refund} 万`);
    }
    state.builtDecor = d;
    $('valDecor').textContent = B.decor[d].label;
    render();
    saveGame();
  };
  document.querySelectorAll('#styleBtns button').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('#styleBtns button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.style = btn.dataset.style;
      render();
      saveGame();
    };
  });
  $('addFloorBtn').onclick = addFloor;
  $('buyPlotBtn').onclick = buyPlot;
  document.querySelectorAll('#toolBtns button').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('#toolBtns button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      currentTool = btn.dataset.tool;
      updateToolTip();
    };
  });
  $('inPrice').oninput = () => {
    state.priceMul = +$('inPrice').value;
    $('valPrice').textContent = curRate().toFixed(0);
    const el = priceElasticity(state.priceMul);
    $('priceHint').textContent = `客流 ×${el.toFixed(2)} · 期望收益 ${(state.priceMul * el * 100).toFixed(0)}%${state.priceMul > 1.2 ? '（偏高，客流下滑）' : state.priceMul < 0.8 ? '（偏低，薄利多销）' : '（适中）'}`;
  };
  $('playBtn').onclick = () => {
    if (CLOCK.running) { stopClock(); $('playBtn').textContent = '▶ 继续经营'; }
    else { startClock(); $('playBtn').textContent = '⏸ 暂停'; }
  };
  document.querySelectorAll('.speed-btns button').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.speed-btns button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      setSpeed(+btn.dataset.speed);
    };
  });
  $('reportClose').onclick = () => {
    $('dayModal').hidden = true;
    // 1x 速度下日报弹窗会暂停经营，关闭后自动继续
    if (!CLOCK.running && CLOCK.speed <= 1) { startClock(); $('playBtn').textContent = '⏸ 暂停'; }
  };
  $('winClose').onclick = () => { $('winModal').hidden = true; };
  $('tutNext').onclick = nextTutorial;
  $('tutSkip').onclick = endTutorial;
  $('reportBtn').onclick = () => { renderReport('today'); $('reportModal').hidden = false; };
  $('reportModalClose').onclick = () => { $('reportModal').hidden = true; };
  $('roomTableBtn').onclick = () => { renderRoomTable(); $('roomTableModal').hidden = false; };
  $('roomTableClose').onclick = () => { $('roomTableModal').hidden = true; };
  $('helpBtn').onclick = () => { $('helpModal').hidden = false; };
  $('helpClose').onclick = () => { $('helpModal').hidden = true; };
  $('facilityBtn').onclick = () => { renderFacilities(); $('facilityModal').hidden = false; };
  $('facilityClose').onclick = () => { $('facilityModal').hidden = true; };
  $('vehicleBtn').onclick = () => { renderVehicles(); $('vehicleModal').hidden = false; };
  $('vehicleClose').onclick = () => { $('vehicleModal').hidden = true; };
  $('marketingClose').onclick = () => { $('marketingModal').hidden = true; };
  document.querySelectorAll('.main-tabs button[data-view]').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.main-tabs button[data-view]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      switchView(btn.dataset.view);
    };
  });
  $('recruitSmall').onclick = () => publishRecruit(5);
  $('recruitLarge').onclick = () => publishRecruit(10);
  $('recruitClose').onclick = () => { $('recruitModal').hidden = true; };
  document.querySelectorAll('.tab-btns button').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.tab-btns button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      renderReport(btn.id.replace('tab', '').toLowerCase());
    };
  });
  document.querySelectorAll('.cp-tabs button').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.cp-tabs button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      cpTab = btn.dataset.cptab;
      renderCornerPanel();
    };
  });
}

// ================= 启动 =================
bind();
if (loadGame()) { $('continueBtn').hidden = false; }

// ================= 新手引导 =================
const TUTORIAL_STEPS = [
  { target: '#toolBtns button[data-tool="room"]', title: '画第一间房', text: '点「房间」工具，在中间网格拖拽画出第一间客房（面积至少 6㎡）。' },
  { target: '#toolBtns button[data-tool="corridor"]', title: '画走廊连通', text: '点「走廊」拖拽，把房间连到楼梯或出口，客人才能进出。' },
  { target: '#toolBtns button[data-tool="public"]', title: '一楼公共区', text: '点「公共区」画一块大厅。一楼缺公共区，客流会减 40%，也是招前台的前提。' },
  { target: '#toolBtns button[data-tool="cleaning"]', title: '保洁间与饭堂', text: '🧽 保洁间：每格可服务 6 间房，有保洁间才能招保洁；🍜 饭堂：有饭堂+厨师才能卖餐收入。' },
  { target: '#inDecor', title: '装修升级', text: '拖动装修滑块（毛坯→豪华），房价与体验评分都会提升。' },
  { target: '#staffList', title: '招聘员工', text: '招聘有前提：保洁需保洁间、前台需公共区、厨师需饭堂、司机需先买车（车需停车位）。' },
  { target: '#inPrice', title: '定价', text: '拖动房价滑块：1.0~1.2 倍最稳，太高吓跑客人、太低少赚。' },
  { target: '#addFloorBtn', title: '加盖楼层', text: '资金够时加盖一层（30万），楼梯会自动复制，上层不能超出下层轮廓。' },
  { target: '#roomTableBtn', title: '房间大表', text: '点「大表」查看每个房间的入住、顾客姓名与房价。' },
  { target: '#playBtn', title: '开始经营', text: '点「开始经营」，时间自动流逝，每天自动结算，月末弹月报。' },
];
let tutIndex = 0;
function startTutorial() {
  if (localStorage.getItem('homestay_tutorial_done')) return;
  tutIndex = 0;
  $('tutorialMask').hidden = false;
  showTutorialStep();
}
function showTutorialStep() {
  const s = TUTORIAL_STEPS[tutIndex];
  document.querySelectorAll('.tut-highlight').forEach((el) => el.classList.remove('tut-highlight'));
  const target = document.querySelector(s.target);
  if (target) target.classList.add('tut-highlight');
  $('tutStep').textContent = (tutIndex + 1) + ' / ' + TUTORIAL_STEPS.length;
  $('tutTitle').textContent = s.title;
  $('tutText').textContent = s.text;
  $('tutNext').textContent = tutIndex === TUTORIAL_STEPS.length - 1 ? '开始经营' : '下一步';
}
function nextTutorial() {
  tutIndex++;
  if (tutIndex >= TUTORIAL_STEPS.length) { endTutorial(); return; }
  showTutorialStep();
}
function endTutorial() {
  document.querySelectorAll('.tut-highlight').forEach((el) => el.classList.remove('tut-highlight'));
  $('tutorialMask').hidden = true;
  localStorage.setItem('homestay_tutorial_done', '1');
}
