"use strict";

const { Plugin, TextFileView, Notice, Modal, Setting, TFolder, Menu } = require("obsidian");

const VIEW_TYPE_RL_GRAPH = "rl-training-graph-view";
const FILE_EXTENSION = "rlgraph";

const CATEGORIES = [
  { id: "baseline", label: "Baseline" },
  { id: "reward", label: "Reward" },
  { id: "hyperparam", label: "超参" },
  { id: "algo", label: "算法/网络" },
  { id: "env", label: "环境/课程" },
  { id: "obs", label: "观测/动作" },
  { id: "issue", label: "问题/Bug" },
  { id: "idea", label: "想法/待测" }
];

const STATUSES = [
  { id: "pending", label: "待验证" },
  { id: "improved", label: "有效 ↑" },
  { id: "regressed", label: "无效/退化 ↓" },
  { id: "neutral", label: "无明显变化" },
  { id: "baseline", label: "基线" }
];

const EDGE_TYPES = [
  { id: "derived", label: "衍生/改进" },
  { id: "combine", label: "叠加/组合" },
  { id: "fix", label: "修复/解决" },
  { id: "causal", label: "导致问题" },
  { id: "compare", label: "消融/对比" }
];

const EDGE_PRESET_LABELS = [
  "改进自",
  "Reward叠加",
  "调参衍生",
  "修复",
  "导致",
  "消融对比",
  "替代"
];

const EDGE_DIRECTIONS = [
  { id: "forward", label: "单向 →" },
  { id: "both", label: "双向 ↔" },
  { id: "none", label: "无箭头 —" }
];

function genId(prefix) {
  return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
}

function pad2(n) {
  return n < 10 ? "0" + n : String(n);
}

function formatFullTime(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return (
    d.getFullYear() +
    "-" +
    pad2(d.getMonth() + 1) +
    "-" +
    pad2(d.getDate()) +
    " " +
    pad2(d.getHours()) +
    ":" +
    pad2(d.getMinutes()) +
    ":" +
    pad2(d.getSeconds())
  );
}

function formatShortTime(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const now = new Date();
  const hhmm = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return "今天 " + hhmm;
  }
  if (d.getFullYear() === now.getFullYear()) {
    return pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + hhmm;
  }
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

function createEmptyGraph(title) {
  const now = new Date().toISOString();
  const baseId = genId("n");
  return {
    version: 1,
    title: title || "RL 训练改进记录",
    viewport: { x: 80, y: 80, zoom: 1 },
    nodes: [
      {
        id: baseId,
        title: "Baseline 实验",
        category: "baseline",
        status: "baseline",
        weight: "",
        metric: "ep_rew: -- | SR: --",
        notes: "双击空白处新建节点；选中节点按 Tab 建子节点、Enter 建同级节点；拖拽节点边缘圆点连线；Ctrl+V 直接粘贴训练曲线图。",
        images: [],
        x: 60,
        y: 80,
        createdAt: now,
        updatedAt: now
      }
    ],
    edges: []
  };
}

function normalizeGraphData(raw) {
  if (!raw || typeof raw !== "object") {
    return createEmptyGraph();
  }
  const vp = raw.viewport && typeof raw.viewport === "object" ? raw.viewport : {};
  const nodes = Array.isArray(raw.nodes)
    ? raw.nodes.map((n) => {
        const now = new Date().toISOString();
        return {
          id: typeof n.id === "string" && n.id ? n.id : genId("n"),
          title: typeof n.title === "string" ? n.title : "",
          category: typeof n.category === "string" ? n.category : "reward",
          status: typeof n.status === "string" ? n.status : "pending",
          weight:
            n.weight === null || n.weight === undefined
              ? ""
              : String(n.weight),
          metric: typeof n.metric === "string" ? n.metric : "",
          notes: typeof n.notes === "string" ? n.notes : "",
          images: Array.isArray(n.images) ? n.images.filter((p) => typeof p === "string" && p) : [],
          x: Number.isFinite(Number(n.x)) ? Number(n.x) : 80,
          y: Number.isFinite(Number(n.y)) ? Number(n.y) : 80,
          createdAt: typeof n.createdAt === "string" ? n.createdAt : now,
          updatedAt: typeof n.updatedAt === "string" ? n.updatedAt : now
        };
      })
    : [];
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges = Array.isArray(raw.edges)
    ? raw.edges
        .filter((e) => e && nodeIds.has(e.from) && nodeIds.has(e.to) && e.from !== e.to)
        .map((e) => ({
          id: typeof e.id === "string" && e.id ? e.id : genId("e"),
          from: e.from,
          to: e.to,
          label: typeof e.label === "string" ? e.label : "",
          type: typeof e.type === "string" ? e.type : "derived",
          direction: typeof e.direction === "string" ? e.direction : "forward"
        }))
    : [];

  return {
    version: 1,
    title: typeof raw.title === "string" ? raw.title : "RL 训练改进记录",
    viewport: {
      x: Number.isFinite(Number(vp.x)) ? Number(vp.x) : 80,
      y: Number.isFinite(Number(vp.y)) ? Number(vp.y) : 80,
      zoom: Number.isFinite(Number(vp.zoom)) ? Math.min(2.5, Math.max(0.25, Number(vp.zoom))) : 1
    },
    nodes,
    edges
  };
}

class CreateGraphModal extends Modal {
  constructor(app, folderPath, onSubmit) {
    super(app);
    this.folderPath = folderPath || "";
    this.onSubmit = onSubmit;
    const now = new Date();
    const dateStr = now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());
    this.fileName = "RL-训练记录-" + dateStr;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "新建强化学习训练图谱" });

    new Setting(contentEl)
      .setName("文件名称")
      .setDesc("将保存为 ." + FILE_EXTENSION + "（纯 JSON 格式，不会污染 Markdown 笔记）")
      .addText((text) => {
        text.setValue(this.fileName).onChange((val) => {
          this.fileName = val.trim();
        });
        text.inputEl.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter") {
            evt.preventDefault();
            this.submit();
          }
        });
        setTimeout(() => {
          text.inputEl.focus();
          text.inputEl.select();
        }, 20);
      });

    new Setting(contentEl).addButton((btn) =>
      btn
        .setButtonText("创建并打开")
        .setCta()
        .onClick(() => this.submit())
    );
  }

  submit() {
    const cleanName = (this.fileName || "RL-训练记录").replace(/[\\/:*?"<>|]/g, "-");
    this.close();
    this.onSubmit(cleanName, this.folderPath);
  }

  onClose() {
    this.contentEl.empty();
  }
}

class RLTrainingGraphView extends TextFileView {
  constructor(leaf) {
    super(leaf);
    this.viewUid = genId("v");
    this.graphData = createEmptyGraph();
    this.selectedNodeId = null;
    this.selectedEdgeId = null;
    this.selectedImage = null;
    this.searchQuery = "";
    this.statusFilter = "all";

    // Interaction state
    this.isPanning = false;
    this.panStart = { x: 0, y: 0, vx: 0, vy: 0 };
    this.draggingNode = null; // { id, startClientX, startClientY, origX, origY, moved }
    this.connecting = null; // { fromId, startX, startY, curX, curY, mode: 'drag'|'click' }
    this.hoveredTargetNodeId = null;

    // DOM caches
    this.nodeElMap = new Map();
    this.boundMouseMove = this.onWindowMouseMove.bind(this);
    this.boundMouseUp = this.onWindowMouseUp.bind(this);
    this.boundKeyDown = this.onWindowKeyDown.bind(this);
    this.boundPaste = this.onWindowPaste.bind(this);
  }

  getViewType() {
    return VIEW_TYPE_RL_GRAPH;
  }

  getDisplayText() {
    return this.file ? this.file.basename : "RL Training Graph";
  }

  getIcon() {
    return "git-fork";
  }

  getViewData() {
    return JSON.stringify(this.graphData, null, 2);
  }

  setViewData(data, clear) {
    if (clear) {
      this.selectedNodeId = null;
      this.selectedEdgeId = null;
    }
    if (!data || !data.trim()) {
      this.graphData = createEmptyGraph(this.file ? this.file.basename : undefined);
    } else {
      try {
        this.graphData = normalizeGraphData(JSON.parse(data));
      } catch (err) {
        console.error("RL Training Graph: JSON parse error", err);
        new Notice("图谱 JSON 解析失败，已保留空画布视图（未覆盖原文件）");
        this.graphData = createEmptyGraph();
      }
    }
    this.renderAll();
  }

  clear() {
    this.graphData = createEmptyGraph();
    this.selectedNodeId = null;
    this.selectedEdgeId = null;
    if (this.nodesLayerEl) {
      this.nodesLayerEl.empty();
    }
    if (this.edgesSvgEl) {
      this.edgesSvgEl.innerHTML = "";
    }
  }

  async onOpen() {
    this.buildShell();
    window.addEventListener("mousemove", this.boundMouseMove);
    window.addEventListener("mouseup", this.boundMouseUp);
    window.addEventListener("keydown", this.boundKeyDown);
    window.addEventListener("paste", this.boundPaste);
  }

  async onClose() {
    window.removeEventListener("mousemove", this.boundMouseMove);
    window.removeEventListener("mouseup", this.boundMouseUp);
    window.removeEventListener("keydown", this.boundKeyDown);
    window.removeEventListener("paste", this.boundPaste);
  }

  buildShell() {
    const container = this.contentEl;
    container.empty();
    container.addClass("rlg-root");

    // 1. Toolbar
    const toolbar = container.createDiv({ cls: "rlg-toolbar" });

    const leftGroup = toolbar.createDiv({ cls: "rlg-toolbar-group" });
    const addBtn = leftGroup.createEl("button", {
      cls: "rlg-btn rlg-btn-primary",
      text: "+ 新建节点"
    });
    addBtn.title = "在画布中央新建节点（或双击画布空白处）";
    addBtn.addEventListener("click", () => {
      const center = this.getViewportCenterWorld();
      const node = this.addNode({ x: center.x - 136, y: center.y - 70 });
      this.focusNodeTitle(node.id);
    });

    const childBtn = leftGroup.createEl("button", {
      cls: "rlg-btn",
      text: "+ 子节点 (Tab)"
    });
    childBtn.title = "基于当前选中节点创建衍生子节点";
    childBtn.addEventListener("click", () => this.createChildFromSelected());

    toolbar.createDiv({ cls: "rlg-toolbar-sep" });

    const viewGroup = toolbar.createDiv({ cls: "rlg-toolbar-group" });
    const layoutBtn = viewGroup.createEl("button", { cls: "rlg-btn", text: "自动整理" });
    layoutBtn.title = "按节点关系层级自动排列布局";
    layoutBtn.addEventListener("click", () => this.autoLayout());

    const fitBtn = viewGroup.createEl("button", { cls: "rlg-btn", text: "适应画布" });
    fitBtn.addEventListener("click", () => this.fitView());

    const zoomOutBtn = viewGroup.createEl("button", { cls: "rlg-btn", text: "−" });
    zoomOutBtn.title = "缩小";
    zoomOutBtn.addEventListener("click", () => this.zoomBy(0.85));

    const zoomInBtn = viewGroup.createEl("button", { cls: "rlg-btn", text: "+" });
    zoomInBtn.title = "放大";
    zoomInBtn.addEventListener("click", () => this.zoomBy(1.18));

    const exportBtn = viewGroup.createEl("button", { cls: "rlg-btn", text: "复制MD总结" });
    exportBtn.title = "将当前图谱整理为 Markdown 摘要并复制到剪贴板";
    exportBtn.addEventListener("click", () => this.exportMarkdownSummary());

    toolbar.createDiv({ cls: "rlg-toolbar-sep" });

    const filterGroup = toolbar.createDiv({ cls: "rlg-toolbar-group" });
    this.searchInputEl = filterGroup.createEl("input", {
      cls: "rlg-search-input",
      attr: { type: "text", placeholder: "搜索标题/指标/备注..." }
    });
    this.searchInputEl.addEventListener("input", () => {
      this.searchQuery = this.searchInputEl.value.trim().toLowerCase();
      this.applyFilterHighlight();
      this.updateStats();
    });

    this.statusFilterEl = filterGroup.createEl("select", { cls: "rlg-filter-select" });
    this.statusFilterEl.createEl("option", { value: "all", text: "全部状态" });
    STATUSES.forEach((s) => {
      this.statusFilterEl.createEl("option", { value: s.id, text: s.label });
    });
    this.statusFilterEl.addEventListener("change", () => {
      this.statusFilter = this.statusFilterEl.value;
      this.applyFilterHighlight();
      this.updateStats();
    });

    this.statsEl = toolbar.createDiv({ cls: "rlg-stats" });

    // 2. Canvas Wrap
    this.canvasWrapEl = container.createDiv({ cls: "rlg-canvas-wrap" });
    this.stageEl = this.canvasWrapEl.createDiv({ cls: "rlg-stage" });

    // SVG for edges
    this.edgesSvgEl = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.edgesSvgEl.setAttribute("class", "rlg-edges-svg");
    this.edgesSvgEl.setAttribute("width", "1");
    this.edgesSvgEl.setAttribute("height", "1");
    this.stageEl.appendChild(this.edgesSvgEl);

    // Edge labels layer (HTML so crisp text & easy click)
    this.edgeLabelsLayerEl = this.stageEl.createDiv({ cls: "rlg-edge-labels-layer" });

    // Nodes layer
    this.nodesLayerEl = this.stageEl.createDiv({ cls: "rlg-nodes-layer" });

    // Empty hint
    this.emptyHintEl = this.canvasWrapEl.createDiv({ cls: "rlg-empty-hint" });
    this.emptyHintEl.createEl("h3", { text: "双击空白处新建第一个训练节点" });
    this.emptyHintEl.createEl("p", {
      text: "Tab 建子节点 · Enter 建同级节点 · 拖拽节点边缘圆点建立关系"
    });

    // Edge editor bar (hidden by default)
    this.edgeEditorEl = container.createDiv({ cls: "rlg-edge-editor" });
    this.edgeEditorEl.style.display = "none";

    // Bottom shortcut hint
    this.hintBarEl = container.createDiv({
      cls: "rlg-hint-bar",
      text: "双击建节点 · Tab 子节点 · Enter 同级 · 拖边缘圆点连线 · Ctrl+V 贴图 · 滚轮缩放"
    });

    this.bindCanvasEvents();
  }

  bindCanvasEvents() {
    // Double-click blank canvas to create node immediately
    this.canvasWrapEl.addEventListener("dblclick", (e) => {
      if (e.target !== this.canvasWrapEl && e.target !== this.stageEl) return;
      const world = this.clientToWorld(e.clientX, e.clientY);
      const node = this.addNode({ x: Math.round(world.x - 136), y: Math.round(world.y - 50) });
      this.focusNodeTitle(node.id);
    });

    // Pan canvas on drag blank area or middle mouse
    this.canvasWrapEl.addEventListener("mousedown", (e) => {
      if (e.button === 1 || (e.button === 0 && (e.target === this.canvasWrapEl || e.target === this.stageEl))) {
        if (this.connecting && this.connecting.mode === "click") {
          this.cancelConnecting();
          return;
        }
        if (e.button === 0) {
          this.selectNode(null);
          this.selectEdge(null);
        }
        this.isPanning = true;
        this.panStart = {
          x: e.clientX,
          y: e.clientY,
          vx: this.graphData.viewport.x,
          vy: this.graphData.viewport.y
        };
        this.canvasWrapEl.addClass("rlg-panning");
        e.preventDefault();
      }
    });

    // Wheel zoom centered at pointer
    this.canvasWrapEl.addEventListener(
      "wheel",
      (e) => {
        // Allow scrolling inside textarea notes without zooming canvas
        if (e.target && e.target.tagName === "TEXTAREA") {
          const ta = e.target;
          if (ta.scrollHeight > ta.clientHeight) {
            return;
          }
        }
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        const rect = this.canvasWrapEl.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        this.zoomAt(factor, mx, my);
      },
      { passive: false }
    );
  }

  // --- Coordinate & Viewport Helpers ---

  clientToWorld(clientX, clientY) {
    const rect = this.canvasWrapEl.getBoundingClientRect();
    const vp = this.graphData.viewport;
    return {
      x: (clientX - rect.left - vp.x) / vp.zoom,
      y: (clientY - rect.top - vp.y) / vp.zoom
    };
  }

  getViewportCenterWorld() {
    const rect = this.canvasWrapEl.getBoundingClientRect();
    const vp = this.graphData.viewport;
    return {
      x: (rect.width / 2 - vp.x) / vp.zoom,
      y: (rect.height / 2 - vp.y) / vp.zoom
    };
  }

  applyViewportTransform() {
    const vp = this.graphData.viewport;
    this.stageEl.style.transform = `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`;
    const gridSize = 20 * vp.zoom;
    this.canvasWrapEl.style.backgroundSize = `${gridSize}px ${gridSize}px`;
    this.canvasWrapEl.style.backgroundPosition = `${vp.x}px ${vp.y}px`;
  }

  zoomAt(factor, screenX, screenY) {
    const vp = this.graphData.viewport;
    const oldZoom = vp.zoom;
    const newZoom = Math.min(2.4, Math.max(0.28, oldZoom * factor));
    const ratio = newZoom / oldZoom;
    vp.x = screenX - (screenX - vp.x) * ratio;
    vp.y = screenY - (screenY - vp.y) * ratio;
    vp.zoom = newZoom;
    this.applyViewportTransform();
    this.requestSave();
  }

  zoomBy(factor) {
    const rect = this.canvasWrapEl.getBoundingClientRect();
    this.zoomAt(factor, rect.width / 2, rect.height / 2);
  }

  fitView() {
    const nodes = this.graphData.nodes;
    if (!nodes.length) {
      this.graphData.viewport = { x: 80, y: 80, zoom: 1 };
      this.applyViewportTransform();
      this.requestSave();
      return;
    }
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    nodes.forEach((n) => {
      const size = this.getNodeRect(n.id);
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + size.w);
      maxY = Math.max(maxY, n.y + size.h);
    });
    const rect = this.canvasWrapEl.getBoundingClientRect();
    const pad = 60;
    const contentW = Math.max(100, maxX - minX);
    const contentH = Math.max(100, maxY - minY);
    const zoom = Math.min(1.2, Math.max(0.35, Math.min((rect.width - pad * 2) / contentW, (rect.height - pad * 2) / contentH)));
    this.graphData.viewport = {
      zoom,
      x: (rect.width - contentW * zoom) / 2 - minX * zoom,
      y: (rect.height - contentH * zoom) / 2 - minY * zoom
    };
    this.applyViewportTransform();
    this.requestSave();
  }

  // --- Data Mutations ---

  getNode(id) {
    return this.graphData.nodes.find((n) => n.id === id) || null;
  }

  getEdge(id) {
    return this.graphData.edges.find((e) => e.id === id) || null;
  }

  touchNode(node) {
    node.updatedAt = new Date().toISOString();
    const el = this.nodeElMap.get(node.id);
    if (el) {
      const timeEl = el.querySelector(".rlg-node-time");
      if (timeEl) {
        timeEl.textContent = "更新 " + formatShortTime(node.updatedAt);
        timeEl.title =
          "修改时间: " + formatFullTime(node.updatedAt) + "\n创建时间: " + formatFullTime(node.createdAt);
      }
    }
    this.requestSave();
  }

  addNode(opts) {
    const now = new Date().toISOString();
    const node = {
      id: genId("n"),
      title: opts && opts.title !== undefined ? opts.title : "",
      category: (opts && opts.category) || "reward",
      status: (opts && opts.status) || "pending",
      weight: opts && opts.weight !== undefined ? String(opts.weight) : "",
      metric: (opts && opts.metric) || "",
      notes: (opts && opts.notes) || "",
      images: opts && Array.isArray(opts.images) ? [...opts.images] : [],
      x: opts && Number.isFinite(opts.x) ? opts.x : 120,
      y: opts && Number.isFinite(opts.y) ? opts.y : 120,
      createdAt: now,
      updatedAt: now
    };
    this.graphData.nodes.push(node);
    this.renderNode(node);
    this.selectNode(node.id);
    this.updateEmptyState();
    this.updateStats();
    this.requestSave();
    return node;
  }

  deleteNode(nodeId) {
    this.graphData.nodes = this.graphData.nodes.filter((n) => n.id !== nodeId);
    this.graphData.edges = this.graphData.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);
    const el = this.nodeElMap.get(nodeId);
    if (el) {
      el.remove();
      this.nodeElMap.delete(nodeId);
    }
    if (this.selectedNodeId === nodeId) {
      this.selectedNodeId = null;
    }
    if (this.selectedEdgeId && !this.getEdge(this.selectedEdgeId)) {
      this.selectEdge(null);
    }
    this.renderEdges();
    this.updateEmptyState();
    this.updateStats();
    this.requestSave();
  }

  addEdge(fromId, toId, opts) {
    if (!fromId || !toId || fromId === toId) return null;
    const existing = this.graphData.edges.find((e) => e.from === fromId && e.to === toId);
    if (existing) {
      this.selectEdge(existing.id);
      return existing;
    }
    const edge = {
      id: genId("e"),
      from: fromId,
      to: toId,
      label: opts && opts.label !== undefined ? opts.label : "改进自",
      type: (opts && opts.type) || "derived",
      direction: (opts && opts.direction) || "forward"
    };
    this.graphData.edges.push(edge);
    this.renderEdges();
    this.requestSave();
    return edge;
  }

  deleteEdge(edgeId) {
    this.graphData.edges = this.graphData.edges.filter((e) => e.id !== edgeId);
    if (this.selectedEdgeId === edgeId) {
      this.selectEdge(null);
    }
    this.renderEdges();
    this.requestSave();
  }

  createChildFromNode(parentId) {
    const parent = this.getNode(parentId);
    if (!parent) return;
    // Offset vertically if parent already has children
    const existingChildren = this.graphData.edges
      .filter((e) => e.from === parentId)
      .map((e) => this.getNode(e.to))
      .filter(Boolean);
    let targetY = parent.y;
    if (existingChildren.length > 0) {
      const maxY = Math.max(...existingChildren.map((c) => c.y));
      targetY = maxY + 210;
    }
    const child = this.addNode({
      x: parent.x + 390,
      y: targetY,
      category: parent.category === "baseline" ? "reward" : parent.category,
      weight: ""
    });
    this.addEdge(parent.id, child.id, { label: "改进自", type: "derived", direction: "forward" });
    this.focusNodeTitle(child.id);
  }

  createChildFromSelected() {
    if (this.selectedNodeId) {
      this.createChildFromNode(this.selectedNodeId);
    } else if (this.graphData.nodes.length > 0) {
      this.createChildFromNode(this.graphData.nodes[this.graphData.nodes.length - 1].id);
    } else {
      const center = this.getViewportCenterWorld();
      const node = this.addNode({ x: center.x - 136, y: center.y - 70 });
      this.focusNodeTitle(node.id);
    }
  }

  createSiblingFromNode(nodeId) {
    const current = this.getNode(nodeId);
    if (!current) return;
    const incomingEdge = this.graphData.edges.find((e) => e.to === nodeId);
    const sibling = this.addNode({
      x: current.x,
      y: current.y + 210,
      category: current.category,
      weight: ""
    });
    if (incomingEdge) {
      this.addEdge(incomingEdge.from, sibling.id, {
        label: incomingEdge.label || "改进自",
        type: incomingEdge.type || "derived",
        direction: incomingEdge.direction || "forward"
      });
    }
    this.focusNodeTitle(sibling.id);
  }

  // --- Selection ---

  selectNode(nodeId) {
    if (this.selectedImage && this.selectedImage.nodeId !== nodeId) {
      this.selectImage(null);
    }
    if (this.selectedNodeId === nodeId && !this.selectedEdgeId) return;
    this.selectedNodeId = nodeId;
    if (nodeId) {
      this.selectedEdgeId = null;
      this.hideEdgeEditor();
    }
    this.nodeElMap.forEach((el, id) => {
      el.toggleClass("rlg-node-selected", id === nodeId);
    });
    this.updateEdgeSelectionClasses();
  }

  selectImage(info) {
    if (this.selectedImage && this.selectedImage.itemEl) {
      this.selectedImage.itemEl.removeClass("rlg-img-selected");
    }
    this.selectedImage = info || null;
    if (this.selectedImage && this.selectedImage.itemEl) {
      this.selectedImage.itemEl.addClass("rlg-img-selected");
      this.selectNode(this.selectedImage.nodeId);
      if (document.activeElement && document.activeElement.blur) {
        document.activeElement.blur();
      }
    }
  }

  selectEdge(edgeId) {
    this.selectedEdgeId = edgeId;
    if (edgeId) {
      this.selectedNodeId = null;
      this.nodeElMap.forEach((el) => el.removeClass("rlg-node-selected"));
      const edge = this.getEdge(edgeId);
      if (edge) {
        this.showEdgeEditor(edge);
      } else {
        this.hideEdgeEditor();
      }
    } else {
      this.hideEdgeEditor();
    }
    this.updateEdgeSelectionClasses();
  }

  focusNodeTitle(nodeId) {
    const el = this.nodeElMap.get(nodeId);
    if (!el) return;
    const titleInput = el.querySelector(".rlg-node-title");
    if (titleInput) {
      setTimeout(() => {
        titleInput.focus();
        titleInput.select();
      }, 15);
    }
  }

  // --- Rendering ---

  renderAll() {
    this.nodeElMap.clear();
    this.nodesLayerEl.empty();
    this.applyViewportTransform();

    this.graphData.nodes.forEach((node) => this.renderNode(node));
    // Wait a frame so node DOM heights are measured accurately before drawing edges
    requestAnimationFrame(() => {
      this.renderEdges();
      this.applyFilterHighlight();
      this.updateStats();
      this.updateEmptyState();
    });
  }

  renderNode(node) {
    const card = this.nodesLayerEl.createDiv({
      cls: "rlg-node rlg-status-" + (node.status || "pending")
    });
    card.dataset.nodeId = node.id;
    card.style.left = node.x + "px";
    card.style.top = node.y + "px";

    if (this.selectedNodeId === node.id) {
      card.addClass("rlg-node-selected");
    }

    // Clicking anywhere on card selects it (or finishes click-connect mode)
    card.addEventListener("mousedown", (e) => {
      if (this.connecting && this.connecting.mode === "click") {
        e.stopPropagation();
        e.preventDefault();
        if (this.connecting.fromId !== node.id) {
          const edge = this.addEdge(this.connecting.fromId, node.id, {
            label: "改进自",
            type: "derived",
            direction: "forward"
          });
          if (edge) this.selectEdge(edge.id);
        }
        this.cancelConnecting();
        return;
      }
      // Always stop propagation to canvas so text drag-selection inside inputs/textareas is never interfered with
      e.stopPropagation();
      this.selectNode(node.id);
    });

    // Header (drag handle + category + status + weight)
    const header = card.createDiv({ cls: "rlg-node-header" });
    header.addEventListener("mousedown", (e) => {
      if (
        e.button !== 0 ||
        e.target.tagName === "SELECT" ||
        e.target.tagName === "INPUT" ||
        e.target.tagName === "OPTION"
      ) {
        return;
      }
      e.stopPropagation();
      this.selectNode(node.id);
      this.draggingNode = {
        id: node.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: node.x,
        origY: node.y,
        moved: false
      };
    });

    const badges = header.createDiv({ cls: "rlg-node-badges" });

    // Category selector
    const catSelect = badges.createEl("select", { cls: "rlg-mini-select" });
    catSelect.title = "改进维度 / 类别";
    CATEGORIES.forEach((c) => {
      catSelect.createEl("option", { value: c.id, text: c.label });
    });
    catSelect.value = node.category || "reward";
    catSelect.addEventListener("change", () => {
      node.category = catSelect.value;
      this.touchNode(node);
    });

    // Status selector
    const statusSelect = badges.createEl("select", { cls: "rlg-mini-select" });
    statusSelect.title = "实验验证状态";
    STATUSES.forEach((s) => {
      statusSelect.createEl("option", { value: s.id, text: s.label });
    });
    statusSelect.value = node.status || "pending";
    statusSelect.addEventListener("change", () => {
      STATUSES.forEach((s) => card.removeClass("rlg-status-" + s.id));
      node.status = statusSelect.value;
      card.addClass("rlg-status-" + node.status);
      this.touchNode(node);
      this.applyFilterHighlight();
      this.updateStats();
    });

    // Body
    const body = card.createDiv({ cls: "rlg-node-body" });

    const autoResizeEl = (el, minH) => {
      el.style.height = "auto";
      el.style.height = Math.max(minH, el.scrollHeight) + "px";
    };

    // Full-width Weight / Checkpoint row
    const weightBox = body.createDiv({ cls: "rlg-weight-box" });
    weightBox.title = "模型权重 / Checkpoint 路径（如 2026-11-25_09-52-00 / model_12999.pt）";
    weightBox.createSpan({ cls: "rlg-weight-label", text: "权重" });
    const weightInput = weightBox.createEl("textarea", {
      cls: "rlg-weight-input",
      attr: {
        rows: "1",
        placeholder: "2026-11-25_09-52-00 / model_12999.pt"
      }
    });
    weightInput.value = node.weight === null || node.weight === undefined ? "" : String(node.weight);
    weightInput.addEventListener("input", () => {
      node.weight = weightInput.value;
      autoResizeEl(weightInput, 18);
      this.touchNode(node);
      this.updateStats();
      this.renderEdges();
    });

    const copyWeightBtn = weightBox.createEl("button", { cls: "rlg-weight-copy", text: "⧉" });
    copyWeightBtn.title = "复制权重路径";
    copyWeightBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const val = (node.weight || "").trim();
      if (!val) {
        new Notice("当前节点未填写权重");
        return;
      }
      try {
        await navigator.clipboard.writeText(val);
        new Notice("已复制权重: " + val, 1800);
      } catch (err) {
        new Notice("复制失败");
      }
    });

    const titleInput = body.createEl("textarea", {
      cls: "rlg-node-title",
      attr: { rows: "1", placeholder: "输入改进项 / 实验标题..." }
    });
    titleInput.value = node.title || "";
    titleInput.addEventListener("input", () => {
      node.title = titleInput.value;
      autoResizeEl(titleInput, 24);
      this.touchNode(node);
      this.renderEdges();
    });
    titleInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        titleInput.blur();
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.createChildFromNode(node.id);
      }
    });

    const metricInput = body.createEl("textarea", {
      cls: "rlg-node-metric",
      attr: { rows: "1", placeholder: "指标/超参 (如 reward +15%, lr=3e-4)..." }
    });
    metricInput.value = node.metric || "";
    metricInput.addEventListener("input", () => {
      node.metric = metricInput.value;
      autoResizeEl(metricInput, 24);
      this.touchNode(node);
      this.renderEdges();
    });

    const notesBox = body.createDiv({ cls: "rlg-notes-box" });
    const notesEl = notesBox.createEl("textarea", {
      cls: "rlg-node-notes",
      attr: { rows: "1", placeholder: "记录改动细节、现象观察或失败原因（支持直接 Ctrl+V 粘贴或拖入图片）..." }
    });
    notesEl.value = node.notes || "";
    requestAnimationFrame(() => {
      autoResizeEl(weightInput, 18);
      autoResizeEl(titleInput, 24);
      autoResizeEl(metricInput, 24);
      autoResizeEl(notesEl, 36);
      this.renderEdges();
    });
    notesEl.addEventListener("input", () => {
      node.notes = notesEl.value;
      autoResizeEl(notesEl, 36);
      this.touchNode(node);
      this.renderEdges();
    });
    // Direct paste handler inside the notes box (captures before bubbling)
    notesEl.addEventListener("paste", (e) => {
      const blobs = this.extractImageBlobsFromDataTransfer(e.clipboardData);
      if (blobs.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        this.attachImageBlobsToNode(node, blobs);
      }
    });

    // Drag & drop image files directly onto the notes box
    notesBox.addEventListener("dragover", (e) => {
      if (e.dataTransfer && e.dataTransfer.types && e.dataTransfer.types.includes("Files")) {
        e.preventDefault();
        e.stopPropagation();
        notesBox.addClass("rlg-drop-active");
      }
    });
    notesBox.addEventListener("dragleave", () => {
      notesBox.removeClass("rlg-drop-active");
    });
    notesBox.addEventListener("drop", (e) => {
      notesBox.removeClass("rlg-drop-active");
      const blobs = this.extractImageBlobsFromDataTransfer(e.dataTransfer);
      if (blobs.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        this.attachImageBlobsToNode(node, blobs);
      }
    });

    // Images gallery inside the same notes box
    const imagesEl = notesBox.createDiv({ cls: "rlg-node-images" });
    this.renderNodeImages(node, imagesEl);

    // Footer (Auto timestamp + quick action buttons)
    const footer = card.createDiv({ cls: "rlg-node-footer" });
    const timeEl = footer.createSpan({
      cls: "rlg-node-time",
      text: "更新 " + formatShortTime(node.updatedAt)
    });
    timeEl.title =
      "修改时间: " + formatFullTime(node.updatedAt) + "\n创建时间: " + formatFullTime(node.createdAt);

    const actions = footer.createDiv({ cls: "rlg-node-actions" });

    const addChildBtn = actions.createEl("button", { cls: "rlg-icon-btn", text: "+" });
    addChildBtn.title = "创建子节点 (Tab)";
    addChildBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.createChildFromNode(node.id);
    });

    const connectBtn = actions.createEl("button", { cls: "rlg-icon-btn", text: "↗" });
    connectBtn.title = "连线到另一个节点";
    connectBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.startClickConnect(node.id);
    });

    const delBtn = actions.createEl("button", { cls: "rlg-icon-btn rlg-danger", text: "×" });
    delBtn.title = "删除节点";
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.deleteNode(node.id);
    });

    // 4 Connection ports
    ["top", "right", "bottom", "left"].forEach((side) => {
      const port = card.createDiv({ cls: "rlg-port rlg-port-" + side });
      port.title = "按住拖拽到其他节点建立关系";
      port.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        const anchor = this.getPortAnchor(node.id, side);
        this.connecting = {
          fromId: node.id,
          startX: anchor.x,
          startY: anchor.y,
          curX: anchor.x,
          curY: anchor.y,
          mode: "drag"
        };
        this.canvasWrapEl.addClass("rlg-connecting");
        this.renderEdges();
      });
    });

    this.nodeElMap.set(node.id, card);
  }

  getVaultImageSrc(imgPath) {
    const file = this.app.vault.getAbstractFileByPath(imgPath);
    if (file) {
      return this.app.vault.getResourcePath(file);
    }
    return this.app.vault.adapter.getResourcePath(imgPath);
  }

  renderNodeImages(node, containerEl) {
    if (!containerEl) {
      const card = this.nodeElMap.get(node.id);
      if (!card) return;
      containerEl = card.querySelector(".rlg-node-images");
      if (!containerEl) return;
    }
    containerEl.empty();
    const list = Array.isArray(node.images) ? node.images : [];
    list.forEach((imgPath, idx) => {
      const item = containerEl.createDiv({ cls: "rlg-node-img-item" });
      if (
        this.selectedImage &&
        this.selectedImage.nodeId === node.id &&
        this.selectedImage.idx === idx
      ) {
        item.addClass("rlg-img-selected");
        this.selectedImage.itemEl = item;
      }
      const img = item.createEl("img", {
        attr: { src: this.getVaultImageSrc(imgPath), alt: imgPath }
      });
      img.title = "单击选中（右键复制 / Ctrl+C），双击放大预览";
      img.addEventListener("load", () => {
        this.renderEdges();
      });

      const selectThisImage = () => {
        this.selectImage({
          nodeId: node.id,
          idx,
          imgPath,
          imgEl: img,
          itemEl: item
        });
      };

      const removeThisImage = () => {
        if (this.selectedImage && this.selectedImage.nodeId === node.id) {
          this.selectImage(null);
        }
        node.images.splice(idx, 1);
        this.renderNodeImages(node, containerEl);
        this.touchNode(node);
        requestAnimationFrame(() => this.renderEdges());
      };

      item.addEventListener("click", (e) => {
        e.stopPropagation();
        selectThisImage();
      });

      item.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        selectThisImage();
        this.openImageLightbox(img.src, imgPath, img);
      });

      item.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        selectThisImage();
        const menu = new Menu();
        menu.addItem((mi) =>
          mi
            .setTitle("复制")
            .setIcon("copy")
            .onClick(() => this.copyVaultImageToClipboard(imgPath, img))
        );
        menu.addItem((mi) =>
          mi
            .setTitle("放大预览")
            .setIcon("maximize-2")
            .onClick(() => this.openImageLightbox(img.src, imgPath, img))
        );
        menu.addItem((mi) =>
          mi
            .setTitle("复制 Markdown 嵌入链接")
            .setIcon("link")
            .onClick(async () => {
              await navigator.clipboard.writeText(`![[${imgPath}]]`);
              new Notice("已复制图片链接", 1600);
            })
        );
        menu.addSeparator();
        menu.addItem((mi) =>
          mi
            .setTitle("从节点移除图片")
            .setIcon("trash")
            .onClick(removeThisImage)
        );
        menu.showAtMouseEvent(e);
      });

      const imgActions = item.createDiv({ cls: "rlg-node-img-actions" });

      const copyBtn = imgActions.createEl("button", { cls: "rlg-node-img-btn", text: "⧉" });
      copyBtn.title = "复制图片到剪贴板";
      copyBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.copyVaultImageToClipboard(imgPath, img);
      });

      const delBtn = imgActions.createEl("button", {
        cls: "rlg-node-img-btn rlg-node-img-del",
        text: "×"
      });
      delBtn.title = "从节点移除图片（保留原文件）";
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        removeThisImage();
      });
    });
  }

  async copyVaultImageToClipboard(imgPath, imgEl) {
    try {
      // 1. Prefer Electron native clipboard on desktop for instant lossless copy
      let electronMod = null;
      try {
        electronMod = require("electron");
      } catch (_) {
        electronMod = null;
      }
      if (electronMod && electronMod.clipboard && electronMod.nativeImage) {
        const file = this.app.vault.getAbstractFileByPath(imgPath);
        const buf = file
          ? await this.app.vault.readBinary(file)
          : await this.app.vault.adapter.readBinary(imgPath);
        const nativeImg = electronMod.nativeImage.createFromBuffer(Buffer.from(buf));
        if (nativeImg && !nativeImg.isEmpty()) {
          electronMod.clipboard.writeImage(nativeImg);
          new Notice("已复制图片到剪贴板", 1800);
          return;
        }
      }

      // 2. Fallback: Web Clipboard API (encode as PNG via offscreen canvas)
      const sourceImg = imgEl && imgEl.complete && imgEl.naturalWidth > 0 ? imgEl : await new Promise((resolve, reject) => {
        const tmp = new Image();
        tmp.crossOrigin = "anonymous";
        tmp.onload = () => resolve(tmp);
        tmp.onerror = reject;
        tmp.src = this.getVaultImageSrc(imgPath);
      });

      const canvas = document.createElement("canvas");
      canvas.width = sourceImg.naturalWidth;
      canvas.height = sourceImg.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(sourceImg, 0, 0);
      const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!pngBlob) throw new Error("Failed to encode PNG");

      await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
      new Notice("已复制图片到剪贴板", 1800);
    } catch (err) {
      console.error("RL Training Graph: copy image failed", err);
      new Notice("复制图片失败，请查看控制台日志");
    }
  }

  openImageLightbox(src, imgPath, imgEl) {
    const overlay = document.body.createDiv({ cls: "rlg-lightbox" });
    const fullImg = overlay.createEl("img", { attr: { src } });
    fullImg.addEventListener("click", (e) => e.stopPropagation());
    fullImg.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const menu = new Menu();
      menu.addItem((mi) =>
        mi
          .setTitle("复制")
          .setIcon("copy")
          .onClick(() => this.copyVaultImageToClipboard(imgPath, fullImg || imgEl))
      );
      menu.showAtMouseEvent(e);
    });

    const bar = overlay.createDiv({ cls: "rlg-lightbox-bar" });
    const copyBtn = bar.createEl("button", { cls: "rlg-lightbox-btn", text: "复制图片 (Ctrl+C)" });
    copyBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.copyVaultImageToClipboard(imgPath, fullImg || imgEl);
    });
    const closeBtn = bar.createEl("button", { cls: "rlg-lightbox-btn", text: "关闭 (Esc)" });

    const close = () => {
      overlay.remove();
      window.removeEventListener("keydown", onKeyDown);
    };
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      close();
    });

    const onKeyDown = (evt) => {
      if (evt.key === "Escape") {
        close();
      } else if ((evt.ctrlKey || evt.metaKey) && (evt.key === "c" || evt.key === "C")) {
        evt.preventDefault();
        this.copyVaultImageToClipboard(imgPath, fullImg || imgEl);
      }
    };
    overlay.addEventListener("click", close);
    window.addEventListener("keydown", onKeyDown);
  }

  async saveImageBlobToVault(blob) {
    const extMap = {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/webp": "webp",
      "image/gif": "gif",
      "image/bmp": "bmp"
    };
    const ext = extMap[blob.type] || "png";
    const now = new Date();
    const stamp =
      now.getFullYear() +
      pad2(now.getMonth() + 1) +
      pad2(now.getDate()) +
      "-" +
      pad2(now.getHours()) +
      pad2(now.getMinutes()) +
      pad2(now.getSeconds()) +
      "-" +
      Math.random().toString(36).slice(2, 5);
    const filename = `rlg-${stamp}.${ext}`;
    const sourcePath = this.file ? this.file.path : "";

    let targetPath = filename;
    if (this.app.fileManager && typeof this.app.fileManager.getAvailablePathForAttachment === "function") {
      targetPath = await this.app.fileManager.getAvailablePathForAttachment(filename, sourcePath);
    } else if (this.file && this.file.parent && this.file.parent.path) {
      targetPath = `${this.file.parent.path}/${filename}`;
    }

    const buffer = await blob.arrayBuffer();
    const created = await this.app.vault.createBinary(targetPath, buffer);
    return created.path;
  }

  extractImageBlobsFromDataTransfer(dt) {
    if (!dt) return [];
    const blobs = [];
    if (dt.items && dt.items.length > 0) {
      for (let i = 0; i < dt.items.length; i++) {
        const item = dt.items[i];
        if (item.kind === "file" && item.type && item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) blobs.push(blob);
        }
      }
    }
    if (blobs.length === 0 && dt.files && dt.files.length > 0) {
      for (let i = 0; i < dt.files.length; i++) {
        const file = dt.files[i];
        if (file && file.type && file.type.startsWith("image/")) {
          blobs.push(file);
        }
      }
    }
    return blobs;
  }

  async attachImageBlobsToNode(targetNode, imageBlobs, focusTitleAfter) {
    if (!targetNode || !imageBlobs || imageBlobs.length === 0) return;
    if (!Array.isArray(targetNode.images)) {
      targetNode.images = [];
    }
    try {
      for (const blob of imageBlobs) {
        const savedPath = await this.saveImageBlobToVault(blob);
        targetNode.images.push(savedPath);
      }
      this.renderNodeImages(targetNode);
      this.touchNode(targetNode);
      requestAnimationFrame(() => this.renderEdges());
      new Notice(`已粘贴 ${imageBlobs.length} 张图片到节点`);
      if (focusTitleAfter) {
        this.focusNodeTitle(targetNode.id);
      }
    } catch (err) {
      console.error("RL Training Graph: image paste failed", err);
      new Notice("粘贴图片失败，请查看控制台日志");
    }
  }

  async onWindowPaste(e) {
    if (this.app.workspace.getActiveViewOfType(RLTrainingGraphView) !== this) return;
    const imageBlobs = this.extractImageBlobsFromDataTransfer(e.clipboardData);
    if (imageBlobs.length === 0) return;

    e.preventDefault();

    // Determine target node: focused card -> selected node -> create new node
    let targetNodeId = this.selectedNodeId;
    const activeEl = document.activeElement;
    if (activeEl && activeEl.closest) {
      const activeCard = activeEl.closest(".rlg-node");
      if (activeCard && activeCard.dataset && activeCard.dataset.nodeId) {
        targetNodeId = activeCard.dataset.nodeId;
      }
    }

    let targetNode = targetNodeId ? this.getNode(targetNodeId) : null;
    let createdNew = false;
    if (!targetNode) {
      const center = this.getViewportCenterWorld();
      targetNode = this.addNode({
        x: Math.round(center.x - 136),
        y: Math.round(center.y - 80),
        title: "曲线/截图记录"
      });
      createdNew = true;
    }

    await this.attachImageBlobsToNode(targetNode, imageBlobs, createdNew);
  }

  getNodeRect(nodeId) {
    const node = this.getNode(nodeId);
    if (!node) return { x: 0, y: 0, w: 328, h: 190 };
    const el = this.nodeElMap.get(nodeId);
    const w = el ? el.offsetWidth || 328 : 328;
    const h = el ? el.offsetHeight || 190 : 190;
    return { x: node.x, y: node.y, w, h };
  }

  getPortAnchor(nodeId, side) {
    const r = this.getNodeRect(nodeId);
    if (side === "top") return { x: r.x + r.w / 2, y: r.y };
    if (side === "bottom") return { x: r.x + r.w / 2, y: r.y + r.h };
    if (side === "left") return { x: r.x, y: r.y + r.h / 2 };
    return { x: r.x + r.w, y: r.y + r.h / 2 };
  }

  computeBestAnchors(fromId, toId) {
    const a = this.getNodeRect(fromId);
    const b = this.getNodeRect(toId);
    const acx = a.x + a.w / 2;
    const acy = a.y + a.h / 2;
    const bcx = b.x + b.w / 2;
    const bcy = b.y + b.h / 2;
    const dx = bcx - acx;
    const dy = bcy - acy;

    let fromSide, toSide;
    if (Math.abs(dx) >= Math.abs(dy)) {
      if (dx >= 0) {
        fromSide = "right";
        toSide = "left";
      } else {
        fromSide = "left";
        toSide = "right";
      }
    } else {
      if (dy >= 0) {
        fromSide = "bottom";
        toSide = "top";
      } else {
        fromSide = "top";
        toSide = "bottom";
      }
    }
    const p1 = this.getPortAnchor(fromId, fromSide);
    const p2 = this.getPortAnchor(toId, toSide);
    return { p1, p2, fromSide, toSide };
  }

  buildBezierPath(p1, p2, fromSide, toSide) {
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const offset = Math.min(130, Math.max(40, dist * 0.38));

    const ctrl = (p, side) => {
      if (side === "right") return { x: p.x + offset, y: p.y };
      if (side === "left") return { x: p.x - offset, y: p.y };
      if (side === "bottom") return { x: p.x, y: p.y + offset };
      if (side === "top") return { x: p.x, y: p.y - offset };
      return { x: p.x, y: p.y };
    };

    const c1 = ctrl(p1, fromSide);
    const c2 = ctrl(p2, toSide);

    // Cubic bezier midpoint at t=0.5
    const midX = 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x;
    const midY = 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y;

    return {
      d: `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`,
      midX,
      midY
    };
  }

  renderEdges() {
    const svg = this.edgesSvgEl;
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    this.edgeLabelsLayerEl.empty();

    // SVG markers for arrowheads
    const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    const markerColors = {
      derived: "var(--text-muted)",
      combine: "#3b82f6",
      fix: "#10b981",
      causal: "#ef4444",
      compare: "#a855f7",
      selected: "var(--interactive-accent)"
    };

    Object.keys(markerColors).forEach((key) => {
      const endMarker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
      endMarker.setAttribute("id", `rlg-arrow-end-${this.viewUid}-${key}`);
      endMarker.setAttribute("viewBox", "0 0 10 10");
      endMarker.setAttribute("refX", "8");
      endMarker.setAttribute("refY", "5");
      endMarker.setAttribute("markerWidth", "6");
      endMarker.setAttribute("markerHeight", "6");
      endMarker.setAttribute("orient", "auto");
      const pEnd = document.createElementNS("http://www.w3.org/2000/svg", "path");
      pEnd.setAttribute("d", "M 0 1.5 L 8.5 5 L 0 8.5 z");
      pEnd.setAttribute("fill", markerColors[key]);
      endMarker.appendChild(pEnd);
      defs.appendChild(endMarker);

      const startMarker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
      startMarker.setAttribute("id", `rlg-arrow-start-${this.viewUid}-${key}`);
      startMarker.setAttribute("viewBox", "0 0 10 10");
      startMarker.setAttribute("refX", "2");
      startMarker.setAttribute("refY", "5");
      startMarker.setAttribute("markerWidth", "6");
      startMarker.setAttribute("markerHeight", "6");
      startMarker.setAttribute("orient", "auto");
      const pStart = document.createElementNS("http://www.w3.org/2000/svg", "path");
      pStart.setAttribute("d", "M 10 1.5 L 1.5 5 L 10 8.5 z");
      pStart.setAttribute("fill", markerColors[key]);
      startMarker.appendChild(pStart);
      defs.appendChild(startMarker);
    });
    svg.appendChild(defs);

    this.graphData.edges.forEach((edge) => {
      const { p1, p2, fromSide, toSide } = this.computeBestAnchors(edge.from, edge.to);
      const { d, midX, midY } = this.buildBezierPath(p1, p2, fromSide, toSide);
      const isSelected = this.selectedEdgeId === edge.id;
      const typeKey = isSelected ? "selected" : edge.type || "derived";

      const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      g.setAttribute(
        "class",
        "rlg-edge-group rlg-edge-type-" + (edge.type || "derived") + (isSelected ? " rlg-edge-selected" : "")
      );
      g.dataset.edgeId = edge.id;

      const hit = document.createElementNS("http://www.w3.org/2000/svg", "path");
      hit.setAttribute("class", "rlg-edge-hit");
      hit.setAttribute("d", d);
      hit.addEventListener("click", (e) => {
        e.stopPropagation();
        this.selectEdge(edge.id);
      });

      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("class", "rlg-edge-path");
      path.setAttribute("d", d);
      if (edge.direction === "forward" || edge.direction === "both") {
        path.setAttribute("marker-end", `url(#rlg-arrow-end-${this.viewUid}-${typeKey})`);
      }
      if (edge.direction === "both") {
        path.setAttribute("marker-start", `url(#rlg-arrow-start-${this.viewUid}-${typeKey})`);
      }

      g.appendChild(hit);
      g.appendChild(path);
      svg.appendChild(g);

      // Edge label pill
      const labelWrap = this.edgeLabelsLayerEl.createDiv({ cls: "rlg-edge-label-wrap" });
      labelWrap.style.left = midX + "px";
      labelWrap.style.top = midY + "px";
      const labelEl = labelWrap.createSpan({
        cls: "rlg-edge-label" + (isSelected ? " rlg-edge-selected" : ""),
        text: edge.label || "·"
      });
      labelEl.title = "点击编辑节点关系";
      labelWrap.addEventListener("click", (e) => {
        e.stopPropagation();
        this.selectEdge(edge.id);
      });
    });

    // Temporary connecting line
    if (this.connecting) {
      const tempPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
      tempPath.setAttribute("class", "rlg-edge-temp");
      const dx = this.connecting.curX - this.connecting.startX;
      const c1x = this.connecting.startX + dx * 0.4;
      const c2x = this.connecting.curX - dx * 0.4;
      tempPath.setAttribute(
        "d",
        `M ${this.connecting.startX} ${this.connecting.startY} C ${c1x} ${this.connecting.startY}, ${c2x} ${this.connecting.curY}, ${this.connecting.curX} ${this.connecting.curY}`
      );
      svg.appendChild(tempPath);
    }
  }

  updateEdgeSelectionClasses() {
    this.renderEdges();
  }

  // --- Edge Editor Bar ---

  showEdgeEditor(edge) {
    const bar = this.edgeEditorEl;
    bar.empty();
    bar.style.display = "flex";

    bar.createSpan({ text: "关系:" });

    const labelInput = bar.createEl("input", {
      cls: "rlg-edge-editor-input",
      attr: { type: "text", placeholder: "输入关系标签..." }
    });
    labelInput.value = edge.label || "";
    labelInput.addEventListener("input", () => {
      edge.label = labelInput.value;
      this.renderEdges();
      this.requestSave();
    });

    // Quick RL relation preset chips
    EDGE_PRESET_LABELS.forEach((preset) => {
      const chip = bar.createEl("button", { cls: "rlg-preset-chip", text: preset });
      chip.addEventListener("click", () => {
        edge.label = preset;
        labelInput.value = preset;
        if (preset === "修复") edge.type = "fix";
        else if (preset === "导致") edge.type = "causal";
        else if (preset === "消融对比") edge.type = "compare";
        else if (preset === "Reward叠加") edge.type = "combine";
        else edge.type = "derived";
        typeSelect.value = edge.type;
        this.renderEdges();
        this.requestSave();
      });
    });

    const typeSelect = bar.createEl("select", { cls: "rlg-filter-select" });
    EDGE_TYPES.forEach((t) => {
      typeSelect.createEl("option", { value: t.id, text: t.label });
    });
    typeSelect.value = edge.type || "derived";
    typeSelect.addEventListener("change", () => {
      edge.type = typeSelect.value;
      this.renderEdges();
      this.requestSave();
    });

    const dirSelect = bar.createEl("select", { cls: "rlg-filter-select" });
    EDGE_DIRECTIONS.forEach((d) => {
      dirSelect.createEl("option", { value: d.id, text: d.label });
    });
    dirSelect.value = edge.direction || "forward";
    dirSelect.addEventListener("change", () => {
      edge.direction = dirSelect.value;
      this.renderEdges();
      this.requestSave();
    });

    const reverseBtn = bar.createEl("button", { cls: "rlg-btn", text: "反转方向 ⇄" });
    reverseBtn.addEventListener("click", () => {
      const tmp = edge.from;
      edge.from = edge.to;
      edge.to = tmp;
      this.renderEdges();
      this.requestSave();
    });

    const delBtn = bar.createEl("button", { cls: "rlg-btn rlg-btn-danger", text: "删除连线" });
    delBtn.addEventListener("click", () => {
      this.deleteEdge(edge.id);
    });

    const closeBtn = bar.createEl("button", { cls: "rlg-btn", text: "完成" });
    closeBtn.addEventListener("click", () => {
      this.selectEdge(null);
    });
  }

  hideEdgeEditor() {
    if (this.edgeEditorEl) {
      this.edgeEditorEl.style.display = "none";
      this.edgeEditorEl.empty();
    }
  }

  // --- Connection Helpers ---

  startClickConnect(fromId) {
    const r = this.getNodeRect(fromId);
    this.connecting = {
      fromId,
      startX: r.x + r.w / 2,
      startY: r.y + r.h / 2,
      curX: r.x + r.w / 2,
      curY: r.y + r.h / 2,
      mode: "click"
    };
    this.canvasWrapEl.addClass("rlg-connecting");
    new Notice("请点击目标节点以建立连线（按 Esc 取消）", 2200);
    this.renderEdges();
  }

  cancelConnecting() {
    this.connecting = null;
    this.setHoveredConnectTarget(null);
    this.canvasWrapEl.removeClass("rlg-connecting");
    this.renderEdges();
  }

  setHoveredConnectTarget(nodeId) {
    if (this.hoveredTargetNodeId === nodeId) return;
    if (this.hoveredTargetNodeId) {
      const prevEl = this.nodeElMap.get(this.hoveredTargetNodeId);
      if (prevEl) prevEl.removeClass("rlg-node-connect-target");
    }
    this.hoveredTargetNodeId = nodeId;
    if (nodeId) {
      const nextEl = this.nodeElMap.get(nodeId);
      if (nextEl) nextEl.addClass("rlg-node-connect-target");
    }
  }

  findNodeIdAtClientPoint(clientX, clientY) {
    const els = document.elementsFromPoint(clientX, clientY);
    for (let i = 0; i < els.length; i++) {
      const card = els[i].closest ? els[i].closest(".rlg-node") : null;
      if (card && card.dataset && card.dataset.nodeId) {
        return card.dataset.nodeId;
      }
    }
    return null;
  }

  // --- Global Pointer & Keyboard Handlers ---

  onWindowMouseMove(e) {
    if (this.isPanning) {
      const dx = e.clientX - this.panStart.x;
      const dy = e.clientY - this.panStart.y;
      this.graphData.viewport.x = this.panStart.vx + dx;
      this.graphData.viewport.y = this.panStart.vy + dy;
      this.applyViewportTransform();
      return;
    }

    if (this.draggingNode) {
      const zoom = this.graphData.viewport.zoom;
      const dx = (e.clientX - this.draggingNode.startClientX) / zoom;
      const dy = (e.clientY - this.draggingNode.startClientY) / zoom;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        this.draggingNode.moved = true;
      }
      const node = this.getNode(this.draggingNode.id);
      if (node) {
        node.x = Math.round(this.draggingNode.origX + dx);
        node.y = Math.round(this.draggingNode.origY + dy);
        const el = this.nodeElMap.get(node.id);
        if (el) {
          el.style.left = node.x + "px";
          el.style.top = node.y + "px";
        }
        this.renderEdges();
      }
      return;
    }

    if (this.connecting) {
      const world = this.clientToWorld(e.clientX, e.clientY);
      this.connecting.curX = world.x;
      this.connecting.curY = world.y;
      const targetId = this.findNodeIdAtClientPoint(e.clientX, e.clientY);
      this.setHoveredConnectTarget(targetId && targetId !== this.connecting.fromId ? targetId : null);
      this.renderEdges();
    }
  }

  onWindowMouseUp(e) {
    if (this.isPanning) {
      this.isPanning = false;
      this.canvasWrapEl.removeClass("rlg-panning");
      this.requestSave();
    }

    if (this.draggingNode) {
      const moved = this.draggingNode.moved;
      this.draggingNode = null;
      if (moved) {
        // Position change saves layout WITHOUT modifying node.updatedAt
        this.requestSave();
      }
    }

    if (this.connecting && this.connecting.mode === "drag") {
      const targetId = this.findNodeIdAtClientPoint(e.clientX, e.clientY);
      const fromId = this.connecting.fromId;
      this.cancelConnecting();
      if (targetId && targetId !== fromId) {
        const edge = this.addEdge(fromId, targetId, {
          label: "改进自",
          type: "derived",
          direction: "forward"
        });
        if (edge) this.selectEdge(edge.id);
      }
    }
  }

  onWindowKeyDown(e) {
    // Only handle shortcuts when this view is active
    if (this.app.workspace.getActiveViewOfType(RLTrainingGraphView) !== this) return;

    if (e.key === "Escape") {
      if (this.connecting) {
        this.cancelConnecting();
        return;
      }
      if (this.selectedImage) {
        this.selectImage(null);
        return;
      }
      if (this.selectedEdgeId) {
        this.selectEdge(null);
        return;
      }
    }

    const active = document.activeElement;
    const isTyping =
      active &&
      (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.tagName === "SELECT" ||
        active.isContentEditable);
    if (isTyping) return;

    if ((e.ctrlKey || e.metaKey) && (e.key === "c" || e.key === "C") && this.selectedImage) {
      e.preventDefault();
      this.copyVaultImageToClipboard(this.selectedImage.imgPath, this.selectedImage.imgEl);
      return;
    }

    if ((e.key === "Delete" || e.key === "Backspace") && this.selectedImage) {
      e.preventDefault();
      const imgNode = this.getNode(this.selectedImage.nodeId);
      const delIdx = this.selectedImage.idx;
      this.selectImage(null);
      if (imgNode && Array.isArray(imgNode.images)) {
        imgNode.images.splice(delIdx, 1);
        this.renderNodeImages(imgNode);
        this.touchNode(imgNode);
        requestAnimationFrame(() => this.renderEdges());
      }
      return;
    }

    if (e.key === "Tab" && this.selectedNodeId) {
      e.preventDefault();
      this.createChildFromNode(this.selectedNodeId);
    } else if (e.key === "Enter" && this.selectedNodeId) {
      e.preventDefault();
      this.createSiblingFromNode(this.selectedNodeId);
    } else if ((e.key === "Delete" || e.key === "Backspace") && this.selectedEdgeId) {
      e.preventDefault();
      this.deleteEdge(this.selectedEdgeId);
    } else if ((e.key === "Delete" || e.key === "Backspace") && this.selectedNodeId) {
      e.preventDefault();
      this.deleteNode(this.selectedNodeId);
    } else if ((e.key === "n" || e.key === "N") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const center = this.getViewportCenterWorld();
      const node = this.addNode({ x: center.x - 136, y: center.y - 70 });
      this.focusNodeTitle(node.id);
    }
  }

  // --- Filtering, Stats, Auto Layout, Export ---

  nodeMatchesFilter(node) {
    if (this.statusFilter !== "all" && node.status !== this.statusFilter) {
      return false;
    }
    if (this.searchQuery) {
      const hay = (
        (node.title || "") +
        " " +
        (node.weight || "") +
        " " +
        (node.metric || "") +
        " " +
        (node.notes || "") +
        " " +
        (node.category || "")
      ).toLowerCase();
      if (!hay.includes(this.searchQuery)) return false;
    }
    return true;
  }

  applyFilterHighlight() {
    const hasFilter = this.statusFilter !== "all" || Boolean(this.searchQuery);
    this.graphData.nodes.forEach((node) => {
      const el = this.nodeElMap.get(node.id);
      if (!el) return;
      const match = !hasFilter || this.nodeMatchesFilter(node);
      el.toggleClass("rlg-node-dimmed", !match);
    });
  }

  updateEmptyState() {
    if (!this.emptyHintEl) return;
    this.emptyHintEl.style.display = this.graphData.nodes.length === 0 ? "block" : "none";
  }

  updateStats() {
    if (!this.statsEl) return;
    this.statsEl.empty();
    const visibleNodes = this.graphData.nodes.filter((n) => this.nodeMatchesFilter(n));
    const improvedCount = visibleNodes.filter((n) => n.status === "improved").length;
    const withWeightCount = visibleNodes.filter((n) => String(n.weight || "").trim() !== "").length;

    this.statsEl.createSpan({ cls: "rlg-stat-pill", text: `节点: ${visibleNodes.length}` });
    this.statsEl.createSpan({ cls: "rlg-stat-pill", text: `有效↑: ${improvedCount}` });
    this.statsEl.createSpan({ cls: "rlg-stat-pill", text: `已填权重: ${withWeightCount}` });
  }

  autoLayout() {
    const nodes = this.graphData.nodes;
    if (!nodes.length) return;

    const inDeg = new Map();
    const adj = new Map();
    nodes.forEach((n) => {
      inDeg.set(n.id, 0);
      adj.set(n.id, []);
    });
    this.graphData.edges.forEach((e) => {
      if (adj.has(e.from) && inDeg.has(e.to)) {
        adj.get(e.from).push(e.to);
        inDeg.set(e.to, inDeg.get(e.to) + 1);
      }
    });

    const layerOf = new Map();
    const queue = [];
    nodes.forEach((n) => {
      if (inDeg.get(n.id) === 0) {
        layerOf.set(n.id, 0);
        queue.push(n.id);
      }
    });

    // BFS topological layering (cycle-safe)
    const visited = new Set(queue);
    while (queue.length > 0) {
      const cur = queue.shift();
      const curLayer = layerOf.get(cur) || 0;
      const neighbors = adj.get(cur) || [];
      neighbors.forEach((nxt) => {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          layerOf.set(nxt, curLayer + 1);
          queue.push(nxt);
        }
      });
    }

    // Any remaining nodes in cycles
    nodes.forEach((n) => {
      if (!layerOf.has(n.id)) layerOf.set(n.id, 0);
    });

    const layers = new Map();
    nodes.forEach((n) => {
      const l = layerOf.get(n.id);
      if (!layers.has(l)) layers.set(l, []);
      layers.get(l).push(n);
    });

    const colGap = 390;
    const rowGap = 240;
    const sortedLayerKeys = Array.from(layers.keys()).sort((a, b) => a - b);
    sortedLayerKeys.forEach((l) => {
      const list = layers.get(l);
      list.forEach((node, idx) => {
        node.x = 60 + l * colGap;
        node.y = 60 + idx * rowGap;
        const el = this.nodeElMap.get(node.id);
        if (el) {
          el.style.left = node.x + "px";
          el.style.top = node.y + "px";
        }
      });
    });

    this.renderEdges();
    this.fitView();
    this.requestSave();
    new Notice("已自动整理节点布局");
  }

  async exportMarkdownSummary() {
    const title = this.file ? this.file.basename : this.graphData.title || "RL 训练改进记录";
    const catMap = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));
    const statusMap = Object.fromEntries(STATUSES.map((s) => [s.id, s.label]));
    const nodeMap = Object.fromEntries(this.graphData.nodes.map((n) => [n.id, n]));

    const lines = [];
    lines.push(`# ${title}`);
    lines.push("");
    lines.push(`> 导出时间: ${formatFullTime(new Date().toISOString())} | 节点总数: ${this.graphData.nodes.length}`);
    lines.push("");
    lines.push("| 节点 | 维度 | 状态 | 权重 | 指标/超参 | 最后修改 |");
    lines.push("| --- | --- | --- | ---: | --- | --- |");

    const sortedNodes = [...this.graphData.nodes].sort((a, b) =>
      (b.updatedAt || "").localeCompare(a.updatedAt || "")
    );

    sortedNodes.forEach((n) => {
      const esc = (s) => String(s || "").replace(/\|/g, "\\|").replace(/\n/g, " ");
      lines.push(
        `| ${esc(n.title || "(未命名)")} | ${esc(catMap[n.category] || n.category)} | ${esc(
          statusMap[n.status] || n.status
        )} | ${n.weight === "" ? "-" : n.weight} | ${esc(n.metric || "-")} | ${formatFullTime(
          n.updatedAt
        )} |`
      );
    });

    lines.push("");
    lines.push("## 详细记录与关系");
    lines.push("");

    sortedNodes.forEach((n) => {
      lines.push(`### ${n.title || "(未命名)"}`);
      lines.push(
        `- **维度**: ${catMap[n.category] || n.category} | **状态**: ${
          statusMap[n.status] || n.status
        } | **权重**: ${n.weight === "" ? "-" : n.weight} | **更新**: ${formatFullTime(n.updatedAt)}`
      );
      if (n.metric) lines.push(`- **指标/超参**: \`${n.metric}\``);
      if (n.notes) lines.push(`- **备注**: ${n.notes.replace(/\n/g, "\n  ")}`);
      if (Array.isArray(n.images) && n.images.length > 0) {
        lines.push(`- **图片**: ${n.images.map((p) => `![[${p}]]`).join(" ")}`);
      }
      const outEdges = this.graphData.edges.filter((e) => e.from === n.id);
      if (outEdges.length > 0) {
        const rels = outEdges.map((e) => {
          const target = nodeMap[e.to];
          const arrow = e.direction === "both" ? "↔" : e.direction === "none" ? "—" : "→";
          return `${arrow} [${e.label || "关联"}] **${target ? target.title || "(未命名)" : e.to}**`;
        });
        lines.push(`- **后续关系**: ${rels.join("；")}`);
      }
      lines.push("");
    });

    const md = lines.join("\n");
    try {
      await navigator.clipboard.writeText(md);
      new Notice("已复制 Markdown 训练总结到剪贴板");
    } catch (err) {
      console.error("Clipboard copy failed", err);
      new Notice("复制失败，请检查剪贴板权限");
    }
  }
}

class RLTrainingGraphPlugin extends Plugin {
  async onload() {
    this.registerView(VIEW_TYPE_RL_GRAPH, (leaf) => new RLTrainingGraphView(leaf));
    this.registerExtensions([FILE_EXTENSION], VIEW_TYPE_RL_GRAPH);

    // Ribbon icon to quickly create a new training graph
    this.addRibbonIcon("git-fork", "新建 RL 训练改进图谱", () => {
      this.openCreateModal("");
    });

    // Command palette: Create new graph
    this.addCommand({
      id: "create-rl-training-graph",
      name: "新建强化学习训练图谱 (.rlgraph)",
      callback: () => {
        this.openCreateModal("");
      }
    });

    // File explorer context menu on folders
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFolder) {
          menu.addItem((item) => {
            item
              .setTitle("新建 RL 训练图谱 (.rlgraph)")
              .setIcon("git-fork")
              .onClick(() => {
                this.openCreateModal(file.path);
              });
          });
        }
      })
    );
  }

  openCreateModal(folderPath) {
    new CreateGraphModal(this.app, folderPath, async (name, dir) => {
      await this.createAndOpenGraph(name, dir);
    }).open();
  }

  async createAndOpenGraph(baseName, folderPath) {
    const prefix = folderPath ? folderPath.replace(/\/+$/, "") + "/" : "";
    let fullPath = `${prefix}${baseName}.${FILE_EXTENSION}`;
    let counter = 1;
    while (this.app.vault.getAbstractFileByPath(fullPath)) {
      fullPath = `${prefix}${baseName}-${counter}.${FILE_EXTENSION}`;
      counter++;
    }
    const initial = createEmptyGraph(baseName);
    const file = await this.app.vault.create(fullPath, JSON.stringify(initial, null, 2));
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file);
    new Notice(`已创建训练图谱: ${file.basename}`);
  }

  onunload() {}
}

module.exports = RLTrainingGraphPlugin;
